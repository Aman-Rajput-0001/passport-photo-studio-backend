"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");

function connect(url) {
  const address = new URL(url);
  if (!["postgresql:", "postgres:"].includes(address.protocol)) {
    throw new Error("Expected a PostgreSQL URL");
  }
  // Always verify the server certificate and hostname.
  address.searchParams.set("sslmode", "verify-full");
  const pool = new Pool({
    connectionString: address.href,
    enableChannelBinding: true,
    stream:
      process.env.NEON_DNS_FALLBACK === "true"
        ? () => new (require("./neon-socket"))()
        : undefined,
    max: 4,
    idleTimeoutMillis: 15000,
    connectionTimeoutMillis: 10000,
    query_timeout: 15000,
    allowExitOnIdle: true,
  });
  pool.on("error", () => console.error("Idle database connection closed."));
  return pool;
}

function initialState(filename) {
  if (!fs.existsSync(filename)) return { maintenance: false, message: "" };
  const saved = JSON.parse(fs.readFileSync(filename, "utf8"));
  return {
    maintenance: saved.maintenance === true,
    message: String(saved.message || "").slice(0, 500),
    updatedAt: saved.updatedAt || null,
  };
}

const columns = 'maintenance, message, updated_at AS "updatedAt"';
async function migrate(pool, seed) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("CREATE SCHEMA IF NOT EXISTS passport_studio");
    await client.query(`CREATE TABLE IF NOT EXISTS passport_studio.site_settings (
      singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
      maintenance boolean NOT NULL DEFAULT false,
      message varchar(500) NOT NULL DEFAULT '',
      updated_at timestamptz NOT NULL DEFAULT now()
    )`);
    await client.query(
      `INSERT INTO passport_studio.site_settings (maintenance, message)
       VALUES ($1,$2) ON CONFLICT (singleton) DO NOTHING`,
      [seed.maintenance, seed.message],
    );
    await client.query(require("./google-login").schema);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

function createStore(env = process.env) {
  const test = env.NODE_ENV === "test";
  const filename = path.join(
    (test && env.STUDIO_TEST_DIR) || path.join(__dirname, "data"),
    "site-state.json",
  );
  // Tests never touch the real project, even if dotenv is loaded.
  const url = !test && env.DATABASE_URL;
  const pool = url ? connect(url) : null;
  async function read() {
    if (!pool) return initialState(filename);
    const result = await pool.query(
      "SELECT " +
        columns +
        " FROM passport_studio.site_settings WHERE singleton",
    );
    if (result.rowCount !== 1) throw new Error("Missing settings row");
    return result.rows[0];
  }
  async function write(next) {
    const maintenance = next.maintenance === true;
    const message = String(next.message || "").slice(0, 500);
    if (pool) {
      const result = await pool.query(
        `UPDATE passport_studio.site_settings SET maintenance=$1, message=$2,
         updated_at=now() WHERE singleton RETURNING ${columns}`,
        [maintenance, message],
      );
      if (result.rowCount !== 1) throw new Error("Missing settings row");
      return result.rows[0];
    }
    const value = { maintenance, message, updatedAt: new Date().toISOString() };
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, JSON.stringify(value), { mode: 0o600 });
    return value;
  }
  return {
    identity: pool ? require("./google-login").identityStore(pool) : null,
    read,
    write,
    async initialize() {
      if (pool) await migrate(pool, initialState(filename));
      return read();
    },
    close: () => pool?.end(),
  };
}
module.exports = { createStore, connect, migrate };
