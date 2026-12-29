"use strict";
// Operator-only release step. Use the direct URL, never the application login.
require("dotenv").config({ path: [".env.local", ".env"] });
const fs = require("node:fs"),
  path = require("node:path");
const { connect, migrate } = require("../site-store");
const { transaction } = require("./policy");
async function run() {
  if (
    !process.env.DATABASE_URL_UNPOOLED ||
    !process.env.STUDIO_BACKUP_ID ||
    !process.env.ADMIN_OWNER_SUB
  )
    throw Error("Missing restore point, database or owner");
  const pool = connect(process.env.DATABASE_URL_UNPOOLED);
  try {
    const owner = await pool.query(
      "SELECT 1 FROM passport_studio.google_users WHERE google_sub=$1 AND email_verified AND email=$2",
      [process.env.ADMIN_OWNER_SUB, process.env.STUDIO_OWNER_EMAIL],
    );
    if (owner.rowCount !== 1) throw Error("Owner verification required");
    await migrate(pool, { maintenance: false, message: "" });
    await transaction(pool, async (c) => {
      const role = await c.query(
        "SELECT 1 FROM pg_roles WHERE rolname='passport_runtime' AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolbypassrls AND rolcanlogin AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member=pg_roles.oid)",
      );
      if (!role.rowCount)
        throw Error("Provision the dedicated restricted login first");
      await c.query(
        fs.readFileSync(path.join(__dirname, "runtime.sql"), "utf8"),
      );
    });
    console.log(
      "Migration and grants complete. Validate the runtime connection before switching.",
    );
  } finally {
    await pool.end();
  }
}
run().catch((e) => {
  console.error(
    "Release migration failed",
    e.code || "check role, backup and owner configuration",
  );
  process.exitCode = 1;
});
