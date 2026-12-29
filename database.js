"use strict";
// Import only historical metadata. Never copy image files, paths, names or error text.
const fs = require("node:fs"),
  path = require("node:path");
async function importLegacy(
  client,
  filename = path.join(__dirname, "data", "passport-photo.sqlite"),
) {
  if (!fs.existsSync(filename)) return 0;
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(filename, { readOnly: true });
  let count = 0;
  try {
    if (
      !db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='photo_uploads'",
        )
        .get()
    )
      return 0;
    for (const row of db.prepare("SELECT * FROM photo_uploads").iterate()) {
      const r = await client.query(
        `INSERT INTO passport_studio.photo_jobs(id,google_sub,created_at,width,height,bytes,format,background,mode,status,legacy_copies)
VALUES($1,(SELECT min(google_sub) FROM passport_studio.google_users WHERE email=$2 AND email_verified HAVING count(*)=1),$3,$4,$5,$6,$7,$8,'legacy',$9,$10) ON CONFLICT DO NOTHING`,
        [
          "legacy:" + row.id,
          row.user_email,
          row.created_at,
          row.photo_width_mm ?? null,
          row.photo_height_mm ?? null,
          row.original_bytes,
          row.mime_type,
          row.background_color,
          row.status,
          row.quantity,
        ],
      );
      count += r.rowCount;
    }
    return count;
  } finally {
    db.close();
  }
}
module.exports = { importLegacy };
