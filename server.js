"use strict";
const express = require("express");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const multer = require("multer");
const sharp = require("sharp");
require("dotenv").config({ path: [".env.local", ".env"] });
const { effective, isOwner } = require("./admin/policy");
const { createConsole } = require("./admin/router");
const app = express();
const adminPath = (process.env.ADMIN_PATH_SECRET || "")
  .trim()
  .replace(/^\/+|\/+$/g, "");
const key = process.env.GEMINI_API_KEY || "";
const access = process.env.STUDIO_AI_ACCESS_CODE || "";
const model = process.env.GEMINI_MODEL || "gemini-2.5-flash-image";
const removalKey = process.env.PHOTOROOM_API_KEY || "";
const enabled =
  process.env.STUDIO_ENABLE_CLOUD_EDIT !== "false" &&
  removalKey.length >= 16 &&
  key.length > 16 &&
  !key.startsWith("your_") &&
  access.length >= 16 &&
  /^[a-z0-9.-]{1,100}$/i.test(model);
const adminEnabled = /^[a-z0-9_-]{8,128}$/i.test(adminPath);
const store = require("./site-store").createStore();
async function withSettings(req, res, next) {
  try {
    req.siteSettings = effective(await store.read(), req.account);
  } catch {
    return res.status(503).json({ error: "Studio settings unavailable." });
  }
  next();
}
app.disable("x-powered-by");
if (process.env.RENDER === "true") app.set("trust proxy", 1);
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; script-src-attr 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  });
  if (req.method !== "GET" && req.method !== "HEAD") {
    const source = req.get("origin");
    const secure = process.env.RENDER === "true" || req.secure;
    if (
      (source &&
        source !== (secure ? "https://" : "http://") + req.get("host")) ||
      (req.get("sec-fetch-site") && req.get("sec-fetch-site") !== "same-origin")
    )
      return res.sendStatus(403);
  }
  if (req.path.startsWith("/api/") || req.path === "/health") {
    res.set("Cache-Control", "no-store");
  }
  next();
});
const auth = require("./google-login").install(
  app,
  store.identity,
  withSettings,
  enabled,
);
const history = require("./history");
history.install(app, store, auth, withSettings);
const signInPage = fs.readFileSync(path.join(__dirname, "login.html"), "utf8");
function gate(req, res, next) {
  if (req.account) return next();
  res.set({
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; frame-src https://accounts.google.com/gsi/; connect-src 'self' https://accounts.google.com/gsi/; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
  });
  res.type("html").send(signInPage);
}
const studio = fs
  .readFileSync(path.join(__dirname, "index.html"), "utf8")
  .replace("<body>", '<body data-service="node">');
app.get(
  ["/", "/index.html", "/passport-photo-word-generator.html"],
  auth.read,
  gate,
  withSettings,
  (req, res) => {
    if (req.siteSettings.maintenance)
      return res
        .status(503)
        .type("html")
        .send(
          '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>Passport Studio</title><link rel="stylesheet" href="/studio-assets/studio.css"><main id="app"></main><script src="/studio-assets/pause.js"></script>',
        );
    // auth.read already verified the session. Only embed the encoded display name.
    const name = encodeURIComponent(req.account.name);
    const link =
      adminEnabled && isOwner(req.account)
        ? ' data-console="/' + adminPath + '/"'
        : "";
    const settings = encodeURIComponent(
      JSON.stringify({
        ...req.siteSettings,
        gemini: enabled && req.siteSettings.controls.ai,
      }),
    );
    res
      .set("Cache-Control", "private, no-store")
      .type("html")
      .send(
        studio.replace(
          "<body ",
          '<body data-history="' +
            history.sessionTag(req) +
            '" data-account="' +
            name +
            '" data-settings="' +
            settings +
            '"' +
            link +
            " ",
        ),
      );
  },
);
app.use(
  "/studio-assets",
  (req, res, next) =>
    ["/studio.css", "/login.js", "/pause.js"].includes(req.path)
      ? next()
      : auth.guard(req, res, next),
  express.static(path.join(__dirname, "studio-assets"), {
    index: false,
    setHeaders(res, file) {
      if (file.endsWith(".tflite") || file.endsWith("jszip.min.js"))
        cacheLibrary(res);
    },
  }),
);
// Only cache generic library/model bytes. Session and account responses stay no-store.
const libraryHeaders = { "Cache-Control": "private, max-age=86400" };
function cacheLibrary(res) {
  res.set(libraryHeaders);
}
app.use("/vision", auth.guard);
const vision = path.join(
  __dirname,
  "node_modules",
  "@mediapipe",
  "tasks-vision",
);
app.get("/vision/notice.txt", (_, res) =>
  res.type("text/plain").sendFile(path.join(vision, "NOTICE")),
);
app.get("/vision/tasks.mjs", (_, res) =>
  res.sendFile(path.join(vision, "vision_bundle.mjs"), {
    headers: libraryHeaders,
  }),
);
app.use(
  "/vision/wasm",
  express.static(path.join(vision, "wasm"), {
    index: false,
    setHeaders: cacheLibrary,
  }),
);
// Only this fixed worker needs OpenCV's dynamic bindings. No fetch or nested workers.
app.get("/vision/cv-worker.js", (_, res) => {
  res.set(
    "Content-Security-Policy",
    "default-src 'none'; script-src 'self' 'unsafe-eval'; connect-src data:; worker-src 'none'",
  );
  res.sendFile(path.join(__dirname, "cv-worker.js"));
});
app.get("/favicon.ico", (_, res) => res.status(204).end());
app.get("/vision/opencv.js", (_, res) =>
  res.sendFile(
    path.join(__dirname, "node_modules/@techstark/opencv-js/dist/opencv.js"),
    { headers: libraryHeaders },
  ),
);
app.get("/health", (_, res) => res.json({ ok: true }));
require("./admin/events").track(app, store, auth, withSettings);
app.get("/api/status", auth.guard, withSettings, (req, res) =>
  res.json({
    historySession: history.sessionTag(req),
    ...req.siteSettings,
    gemini: enabled && req.siteSettings.controls.ai,
  }),
);
app.post("/api/remove-bg", (_, res) =>
  res.status(410).json({
    error: "Use the signed-in studio to process photos.",
  }),
);

// Only the optional, explicitly authorized enhancement accepts an image.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    files: 1,
    fields: 3,
    parts: 5,
    fieldSize: 128,
    fileSize: 15 * 1024 * 1024,
  },
  fileFilter: (_, file, done) =>
    done(
      null,
      ["image/png", "image/jpeg", "image/webp"].includes(file.mimetype),
    ),
});
const hash = (s) => crypto.createHash("sha256").update(s).digest();
let reset = 0,
  attempts = 0,
  requests = 0,
  inflight = 0;
function guard(req, res, next) {
  if (!enabled)
    return res
      .status(503)
      .json({ error: "Gemini unavailable. Use local clarity." });
  if (Date.now() >= reset) {
    reset = Date.now() + 60000;
    attempts = requests = 0;
  }
  if (++attempts > 30 || requests >= 6 || inflight >= 2)
    return res.status(429).json({ error: "Try again in one minute." });
  if (
    !crypto.timingSafeEqual(hash(req.get("x-studio-code") || ""), hash(access))
  )
    return res.status(403).json({ error: "Check your studio access code." });
  requests++;
  inflight++;
  let done = false;
  const release = () => {
    if (!done) {
      done = true;
      inflight--;
    }
  };
  res.once("finish", release);
  res.once("close", release);
  next();
}
async function readProviderBytes(response) {
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > 24000000) throw Error();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function clean(buffer, mime) {
  const input = sharp(buffer, { limitInputPixels: 24000000, failOn: "error" });
  const info = await input.metadata();
  if (
    !["jpeg", "png", "webp"].includes(info.format) ||
    mime !== "image/" + info.format ||
    (info.pages || 1) > 1
  )
    throw Error();
  return input
    .rotate()
    .resize({
      width: 1800,
      height: 1800,
      fit: "inside",
      withoutEnlargement: true,
    })
    .flatten({ background: "#fff" })
    .jpeg({ quality: 95 })
    .toBuffer();
}
app.post(
  "/api/ai-enhance",
  auth.guard,
  withSettings,
  (req, res, next) => {
    if (!req.siteSettings.controls.ai || !req.siteSettings.controls.background)
      return res.status(403).json({ error: "AI editing disabled." });
    if (req.siteSettings.maintenance)
      return res.status(503).json({ error: "Studio is under maintenance." });
    next();
  },
  guard,
  upload.single("image"),
  async (req, res) => {
    const limits = req.siteSettings.controls;
    if (req.file?.size > limits.maxMB * 1024 * 1024)
      return res.status(413).json({ error: "File too large." });
    let image;
    try {
      image = await clean(req.file.buffer, req.file.mimetype);
    } catch {
      return res.status(400).json({
        error: "Choose a valid single JPEG, PNG or WebP up to 24 megapixels.",
      });
    }
    try {
      const quota = await store.pool.query(
        "INSERT INTO passport_studio.ai_usage(google_sub,day,requests) VALUES($1,(now() AT TIME ZONE 'Asia/Kolkata')::date,1) ON CONFLICT(google_sub,day) DO UPDATE SET requests=passport_studio.ai_usage.requests+1 WHERE passport_studio.ai_usage.requests<$2 RETURNING requests",
        [req.account.sub, limits.dailyAI],
      );
      if (!quota.rows.length)
        return res.status(429).json({ error: "Daily AI limit reached." });
    } catch {
      return res.status(503).json({ error: "AI quota unavailable." });
    }
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    let cutout;
    try {
      const form = new FormData();
      form.append(
        "image_file",
        new Blob([image], { type: "image/jpeg" }),
        "portrait.jpg",
      );
      form.append("format", "png");
      const removed = await fetch("https://sdk.photoroom.com/v1/segment", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(35000)]),
        headers: { "x-api-key": removalKey, Accept: "image/png" },
        body: form,
      });
      if (!removed.ok) {
        const reason = [401, 403].includes(removed.status)
          ? "Check PhotoRoom API access."
          : [402, 429].includes(removed.status)
            ? "Check PhotoRoom credits or quota."
            : "Try a clearer portrait.";
        return res.status(removed.status === 429 ? 429 : 502).json({
          error:
            "Background removal failed. " + reason + " Gemini was not called.",
        });
      }
      const bytes = await readProviderBytes(removed);
      const png = sharp(bytes, { limitInputPixels: 16000000, failOn: "error" });
      const info = await png.metadata();
      if (info.format !== "png" || !info.hasAlpha || (info.pages || 1) > 1)
        throw Error();
      const alpha = await png.clone().extractChannel("alpha").raw().toBuffer();
      if (!alpha.some((a) => a < 32) || !alpha.some((a) => a > 224))
        throw Error();
      // Flatten only the returned cutout. No path sends the input to Gemini.
      cutout = await clean(bytes, "image/png");
    } catch {
      if (!res.destroyed)
        res.status(502).json({
          error: "PhotoRoom returned no usable cutout. Gemini was not called.",
        });
      return;
    }
    if (res.destroyed || abort.signal.aborted) return;
    const keepCutout = (reason) =>
      res.set("X-Studio-Result", reason).type("image/jpeg").send(cutout);
    try {
      const response = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/" +
          model +
          ":generateContent",
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(60000)]),
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": key,
          },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text:
                      "Edit only the provided photograph. Balance uneven facial lighting, soften harsh shadows under the nose and chin, recover highlights and reduce noise while retaining skin texture. Preserve identity, pose, expression, skin tone, facial geometry, ears, hair, clothing and original framing. No beautification, redrawing or invented details. Return one image. " +
                      "Keep the plain white background unchanged. Do not crop or change the subject.",
                  },
                  {
                    inlineData: {
                      mimeType: "image/jpeg",
                      data: cutout.toString("base64"),
                    },
                  },
                ],
              },
            ],
            generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
          }),
        },
      );
      if (response.status === 429) return keepCutout("photoroom-quota");
      if (!response.ok) return keepCutout("photoroom-only");
      const parts = JSON.parse(await readProviderBytes(response))
        .candidates?.[0]?.content?.parts;
      const result = parts?.find(
        (p) => p.inlineData?.data && !p.thought,
      )?.inlineData;
      if (!result) return keepCutout("photoroom-only");
      const output = await clean(
        Buffer.from(result.data, "base64"),
        result.mimeType,
      );
      res
        .set("X-Studio-Result", "photoroom-gemini")
        .type("image/jpeg")
        .send(output);
    } catch {
      if (!res.destroyed) keepCutout("photoroom-only");
    }
  },
);
if (adminEnabled) {
  app.use(
    "/" + adminPath,
    auth.read,
    createConsole({
      basePath: "/" + adminPath,
      store,
      enabled,
      secureCookies:
        process.env.RENDER === "true" ||
        process.env.NODE_ENV === "production" ||
        process.env.ADMIN_COOKIE_SECURE === "true",
    }),
  );
}
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const invalid =
    err instanceof multer.MulterError ||
    err.status === 400 ||
    err.status === 413;
  res.status(invalid ? 400 : 500).json({
    error: invalid ? "Invalid request or file too large." : "Request failed.",
  });
});
if (require.main === module) {
  store
    .initialize()
    .then(() => {
      const server = app.listen(process.env.PORT || 8787);
      process.once("SIGTERM", () => server.close(() => store.close()));
    })
    .catch(() => {
      console.error(
        "Studio database initialization failed. Check DATABASE_URL and schema permissions.",
      );
      process.exitCode = 1;
      store.close();
    });
}
module.exports = app;
