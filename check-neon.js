"use strict";
require("dotenv").config({ path: [".env.local", ".env"] });
const { connect } = require("./site-store");
const assert = require("node:assert/strict");

async function check() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Missing configuration");
  const pool = connect(url);
  try {
    const { rows } = await pool.query("SELECT 1 AS connected");
    assert.equal(rows[0].connected, 1);
    console.log("Connected to PostgreSQL over TLS.");
    const store = require("./site-store").createStore();
    try {
      await store.initialize();
      await store.read();
    } finally {
      await store.close();
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const marker = require("node:crypto").randomUUID();
      const write = await client.query(
        "UPDATE passport_studio.site_settings SET message=$1 WHERE singleton RETURNING message",
        [marker],
      );
      assert.equal(write.rows[0].message, marker);
      const read = await client.query(
        "SELECT message FROM passport_studio.site_settings WHERE singleton",
      );
      assert.equal(read.rows[0].message, marker);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    console.log(
      "Verified studio settings schema and read/write access. Test changes rolled back.",
    );
  } finally {
    await pool.end();
  }
}
check().catch((error) => {
  const code = String(error.code || "");
  console.error(
    "Neon check failed.",
    /^[A-Z0-9_]{3,25}$/.test(code) ? code : "Check database configuration.",
  );
  process.exitCode = 1;
});
