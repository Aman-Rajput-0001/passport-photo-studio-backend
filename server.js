"use strict";
const express = require("express");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const multer = require("multer");
const sharp = require("sharp");
require("dotenv").config({ path: [".env.local", ".env"] });
const { listUploads } = require("./database");
const { createAdminRouter } = require("./admin/router");
const app = express();
const adminPath = (process.env.ADMIN_PATH_SECRET || "")
  .trim()
  .replace(/^\/+|\/+$/g, "");
const key = process.env.GEMINI_API_KEY || "";
const access = process.env.STUDIO_AI_ACCESS_CODE || "";
const model = process.env.GEMINI_MODEL || "gemini-2.5-flash-image";
const enabled =
  key.length > 16 &&
  !key.startsWith("your_") &&
  access.length >= 16 &&
  /^[a-z0-9.-]{1,100}$/i.test(model);
const logs = [];
const store = require("./site-store").createStore();
async function withSettings(req, res, next) {
  try {
    req.siteSettings = await store.read();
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
  const start = Date.now();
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
    res.on("finish", () => {
      logs.push({
        method: req.method,
        path: req.route?.path || "/api",
        status: res.statusCode,
        time: new Date().toISOString(),
        durationMs: Date.now() - start,
        ip: req.ip,
      });
      if (logs.length > 500) logs.shift();
    });
  }
  next();
});
const auth = require("./google-login").install(app, store.identity);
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
  (req, res) => {
    // auth.read already verified the session. Only embed the encoded display name.
    const name = encodeURIComponent(req.account.name);
    res.set("Cache-Control", "private, no-store").type("html")
      .send(studio.replace("<body ", '<body data-account="' + name + '" '));
  },
);
app.use(
  "/studio-assets",
  (req, res, next) =>
    ["/studio.css", "/login.js"].includes(req.path)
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
  res.sendFile(path.join(vision, "vision_bundle.mjs"), { headers: libraryHeaders }),
);
app.use(
  "/vision/wasm",
  express.static(path.join(vision, "wasm"), { index: false, setHeaders: cacheLibrary }),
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
app.get("/api/status", withSettings, (req, res) =>
  res.json({ ...req.siteSettings, gemini: enabled }),
);
app.post("/api/remove-bg", (_, res) =>
  res.status(410).json({
    error: "Background removal now runs on your device. Reload the studio.",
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
  guard,
  withSettings,
  (req, res, next) => {
    if (req.siteSettings.maintenance)
      return res.status(503).json({ error: "Studio is under maintenance." });
    next();
  },
  upload.single("image"),
  async (req, res) => {
    let image;
    try {
      image = await clean(req.file.buffer, req.file.mimetype);
    } catch {
      return res.status(400).json({
        error: "Choose a valid single JPEG, PNG or WebP up to 24 megapixels.",
      });
    }
    const abort = new AbortController();
    res.on("close", () => abort.abort());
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
                    text: "Correct light and white balance gently. Preserve identity, natural skin, facial geometry, expression, hair, clothing, pose and composition. No beauty edits. Return one image.",
                  },
                  {
                    inlineData: {
                      mimeType: "image/jpeg",
                      data: image.toString("base64"),
                    },
                  },
                ],
              },
            ],
            generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
          }),
        },
      );
      if (response.status === 429)
        return res
          .status(429)
          .json({ error: "Gemini quota unavailable. Local photo retained." });
      if (!response.ok) throw Error();
      const chunks = [];
      let length = 0;
      for await (const chunk of response.body) {
        length += chunk.length;
        if (length > 24000000) throw Error();
        chunks.push(chunk);
      }
      const parts = JSON.parse(Buffer.concat(chunks)).candidates[0].content
        .parts;
      const result = parts.find((p) => p.inlineData?.data).inlineData;
      const output = await clean(
        Buffer.from(result.data, "base64"),
        result.mimeType,
      );
      res.type("image/jpeg").send(output);
    } catch {
      if (!res.destroyed)
        res
          .status(502)
          .json({ error: "Gemini unavailable. Local photo retained." });
    }
  },
);
if (/^[a-z0-9_-]{8,128}$/i.test(adminPath)) {
  app.use(
    "/" + adminPath,
    auth.read,
    (req, res, next) =>
      req.path === "/"
        ? gate(req, res, next)
        : req.account
          ? next()
          : res.sendStatus(401),
    createAdminRouter({
      basePath: "/" + adminPath,
      listUploads,
      getLogs: (limit) => logs.slice(-limit).reverse(),
      getSiteState: store.read,
      setSiteState: store.write,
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
