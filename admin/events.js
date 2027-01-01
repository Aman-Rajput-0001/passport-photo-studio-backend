"use strict";
const { transaction } = require("./policy");
function track(app, store, auth, settings) {
  const counters = new Map();
  app.post(
    "/api/activity",
    auth.guard,
    settings,
    require("express").json({ limit: "2kb" }),
    async (req, res) => {
      const sub = req.account.sub,
        now = Date.now();
      let counter = counters.get(sub);
      if (!counter || now >= counter.until) {
        if (counters.size >= 1000)
          for (const [k, v] of counters) if (v.until <= now) counters.delete(k);
        if (counters.size >= 5000) return res.sendStatus(429);
        counter = { until: now + 60000, n: 0 };
        counters.set(sub, counter);
      }
      if (++counter.n > 50) return res.sendStatus(429);
      const {
        id,
        width,
        height,
        kind,
        copies,
        mode,
        status,
        bytes,
        format,
        background,
        duration,
        device,
      } = req.body || {};
      const c = req.siteSettings.controls;
      if (req.siteSettings.maintenance) return res.sendStatus(503);
      if (
        typeof id !== "string" ||
        !/^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(
          id,
        ) ||
        !Number.isFinite(width) ||
        width < 10 ||
        width > 100 ||
        !Number.isFinite(height) ||
        height < 10 ||
        height > 140 ||
        !["Mobile", "Desktop"].includes(device)
      )
        return res.sendStatus(400);
      try {
        await transaction(store.pool, async (db) => {
          if (
            kind === "export" &&
            c.download &&
            Number.isInteger(copies) &&
            copies > 0 &&
            copies <= c.maxCopies
          )
            await db.query(
              "INSERT INTO passport_studio.photo_exports(id,google_sub,width,height,copies,device) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",
              [id, sub, width, height, copies, device],
            );
          else if (
            kind === "job" &&
            ["local", "Gemini", "PhotoRoom"].includes(mode) &&
            ["completed", "failed"].includes(status) &&
            ["image/png", "image/jpeg", "image/webp", "other"].includes(
              format,
            ) &&
            Number.isInteger(bytes) &&
            bytes >= 0 &&
            bytes <= 2147483647 &&
            Number.isInteger(duration) &&
            duration >= 0 &&
            duration <= 86400000 &&
            typeof background === "string" &&
            /^(#[a-f0-9]{6}|original)$/i.test(background)
          )
            await db.query(
              "INSERT INTO passport_studio.photo_jobs(id,google_sub,width,height,bytes,format,background,device,mode,status,duration) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING",
              [
                id,
                sub,
                width,
                height,
                bytes,
                format,
                background,
                device,
                mode,
                status,
                duration,
              ],
            );
          else throw Object.assign(Error(), { bad: true });
          await db.query(
            "UPDATE passport_studio.google_users SET last_active=now() WHERE google_sub=$1",
            [sub],
          );
        });
        res.json({ ok: true });
      } catch (e) {
        res.sendStatus(e.bad ? 400 : 503);
      }
    },
  );
}
module.exports = { track };
