"use strict";
const { PGlite } = require("@electric-sql/pglite");
module.exports = function () {
  const db = new PGlite();
  let tail = Promise.resolve();
  async function connect() {
    const prior = tail;
    let release;
    tail = new Promise((r) => {
      release = r;
    });
    await prior;
    return {
      async query(sql, args) {
        if (!args && sql.includes(";")) return db.exec(sql);
        const r = await db.query(sql, args);
        return { ...r, rowCount: r.rows.length || r.affectedRows };
      },
      release,
    };
  }
  return {
    connect,
    async query(...args) {
      const client = await connect();
      try {
        return await client.query(...args);
      } finally {
        client.release();
      }
    },
    end: () => db.close(),
  };
};
