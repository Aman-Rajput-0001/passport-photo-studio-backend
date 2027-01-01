"use strict";
const crypto = require("node:crypto");
const express = require("express");
const sharp = require("sharp");
const { transaction } = require("./admin/policy");
const sessionTag = (req) =>
  crypto
    .createHash("sha256")
    .update("history:" + req.sessionDigest)
    .digest("hex");
function install(app, store, auth, settings) {
  const router = express.Router();
  app.use("/api/history", auth.guard, settings, router);
  router.use((req, res, next) => {
    if (req.siteSettings.maintenance) return res.sendStatus(503);
    if (req.get("X-History-Session") !== sessionTag(req))
      return res.sendStatus(401);

    next();
  });
  router.param("id", (req, res, next, id) =>
    /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
      ? next()
      : res.sendStatus(404),
  );
  const route = (handler) => (req, res) =>
    handler(req, res, req.account.sub).catch(() => res.sendStatus(503));
  router.get(
    "/",
    route(async (req, res, sub) => {
      const { rows } = await store.pool.query(
        "SELECT id,width,height,created_at FROM passport_studio.saved_photos WHERE google_sub=$1 ORDER BY created_at DESC,id DESC LIMIT 20",
        [sub],
      );
      res.json({ photos: rows });
    }),
  );
  router.get(
    "/:id",
    route(async (req, res, sub) => {
      if (!req.siteSettings.controls.download) return res.sendStatus(403);
      const { rows } = await store.pool.query(
        "SELECT image FROM passport_studio.saved_photos WHERE google_sub=$1 AND id=$2",
        [sub, req.params.id],
      );
      if (!rows.length) return res.sendStatus(404);
      res.type("png").send(Buffer.from(rows[0].image));
    }),
  );
  router.delete(
    "/:id",
    route(async (req, res, sub) => {
      const result = await store.pool.query(
        "DELETE FROM passport_studio.saved_photos WHERE google_sub=$1 AND id=$2",
        [sub, req.params.id],
      );
      res.sendStatus(result.rowCount ? 204 : 404);
    }),
  );
  router.post(
    "/",
    express.raw({ type: "image/png", limit: "6mb" }),
    route(async (req, res, sub) => {
      const width = Number(req.query.width),
        height = Number(req.query.height);
      if (
        !Buffer.isBuffer(req.body) ||
        !(width >= 10 && width <= 100 && height >= 10 && height <= 140) ||
        ![width, height].every((v) => Number.isInteger(v * 10))
      )
        return res.sendStatus(400);
      let image;
      try {
        const input = sharp(req.body, {
          limitInputPixels: 2000000,
          failOn: "warning",
        });
        const meta = await input.metadata();
        if (
          meta.format !== "png" ||
          meta.pages > 1 ||
          meta.width !== Math.round((width * 300) / 25.4) ||
          meta.height !== Math.round((height * 300) / 25.4)
        )
          return res.sendStatus(400);
        image = await input.flatten({ background: "#fff" }).png().toBuffer();
      } catch {
        return res.sendStatus(400);
      }
      const hash = crypto.createHash("sha256").update(image).digest("hex");
      const saved = await transaction(store.pool, async (db) => {
        await db.query(
          "SELECT google_sub FROM passport_studio.google_users WHERE google_sub=$1 FOR UPDATE",
          [sub],
        );
        const existing = await db.query(
          "SELECT id,digest FROM passport_studio.saved_photos WHERE google_sub=$1",
          [sub],
        );
        const duplicate = existing.rows.find((row) => row.digest === hash);
        if (duplicate) return duplicate.id;
        if (existing.rows.length >= 20) return null;
        const id = crypto.randomUUID();
        await db.query(
          "INSERT INTO passport_studio.saved_photos(id,google_sub,width,height,digest,image) VALUES($1,$2,$3,$4,$5,$6)",
          [id, sub, width, height, hash, image],
        );
        return id;
      });
      if (!saved) return res.sendStatus(409);
      res.json({ id: saved });
    }),
  );
}
module.exports = { install, sessionTag };
