const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const sharp = require("sharp");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "portrait-test-"));
const salt = crypto.randomBytes(16);
const password = crypto.randomBytes(18).toString("hex");
const code = crypto.randomBytes(24).toString("hex");
const key = "test-provider-credential";
Object.assign(process.env, {
  NODE_ENV: "test",
  STUDIO_RUNTIME_ONLY: "false",
  RENDER: "false",
  ADMIN_OWNER_SUB: "abc",
  ADMIN_MFA_KEY: crypto.randomBytes(32).toString("base64"),
  ADMIN_USERNAME: "desk",
  ADMIN_PATH_SECRET: "testadmin123",
  ADMIN_COOKIE_SECURE: "false",
  ADMIN_PASSWORD_HASH: [
    "scrypt",
    16384,
    8,
    1,
    salt.toString("base64"),
    crypto.scryptSync(password, salt, 64).toString("base64"),
  ].join("$"),
  STUDIO_AI_ACCESS_CODE: code,
  STUDIO_ENABLE_CLOUD_EDIT: "true",
  GEMINI_API_KEY: key,
  PHOTOROOM_API_KEY: "fake-photoroom-key-123",
  GEMINI_MODEL: "test-model",
  STUDIO_TEST_DIR: scratch,
});
process.env.GOOGLE_CLIENT_ID = "test.apps.googleusercontent.com";
const storeModule = require("./site-store");
const pool = require("./test-pool")();
const store = storeModule.createStore(process.env, pool);
storeModule.createStore = () => store;
const app = require("./server");
let accountCookie;

let server, url;
before(async () => {
  await store.initialize();
  await store.initialize();
  server = app.listen(0, "127.0.0.1");
  await require("node:events").once(server, "listening");
  url = "http://127.0.0.1:" + server.address().port;
});
after(async () => {
  server?.close();
  await pool.end();
});
const get = (route, opts = {}) =>
  fetch(url + route, {
    ...opts,
    headers: {
      ...opts.headers,
      cookie: [accountCookie, opts.headers?.cookie].filter(Boolean).join("; "),
    },
  });
async function loginWithMock(t, sub = "abc", expected = 200) {
  const config = await get("/api/auth/config");
  const { clientId, nonce } = await config.json();
  const cookie = config.headers.get("set-cookie").split(";")[0];
  const verify = t.mock.method(
    require("google-auth-library").OAuth2Client.prototype,
    "verifyIdToken",
    async ({ audience }) => {
      assert.equal(audience, clientId);
      return {
        getPayload: () => ({
          sub,
          email: "user@example.org",
          email_verified: true,
          iss: "https://accounts.google.com",
          nonce,
          aud: clientId,
          name: "Demo",
        }),
      };
    },
  );
  const result = await get("/api/auth/google", {
    method: "POST",
    headers: { cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ credential: "mock" }),
  });
  verify.mock.restore();
  assert.equal(result.status, expected);
  if (expected !== 200) return;
  return result.headers
    .getSetCookie()
    .find((s) => s.startsWith("studio_session="))
    .split(";")[0];
}
test("mandatory Google session, verification and revocation", async (t) => {
  for (const path of [
    "/",
    "/index.html",
    "/passport-photo-word-generator.html",
  ]) {
    const html = await (await get(path)).text();
    assert.match(html, /login.js/);
    assert.doesNotMatch(html, /studio.js/);
  }
  for (const path of [
    "/api/auth/me",
    "/studio-assets/studio.js",
    "/vision/tasks.mjs",
  ])
    assert.equal((await get(path)).status, 401);
  assert.equal((await get("/api/ai-enhance", { method: "POST" })).status, 401);
  assert.equal(
    (
      await get("/api/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: '{"email":"user@example.org"}',
      })
    ).status,
    400,
  );
  assert.equal((await get("/testadmin123/")).status, 404);
  accountCookie = await loginWithMock(t, "guest");
  for (const part of [
    "",
    "app.js",
    "api/session",
    "api/uploads",
    "api/users",
    "api/overview",
    "api/security",
  ])
    assert.equal((await get("/testadmin123/" + part)).status, 404);
  assert.doesNotMatch(await (await get("/")).text(), /testadmin123/);
  accountCookie = await loginWithMock(t);
  assert.equal((await get("/api/auth/me")).status, 200);
  const home = await get("/");
  assert.match(home.headers.get("cache-control"), /no-store/);
  const markup = await home.text();
  assert.match(markup, /data-account="Demo"/);
  assert.doesNotMatch(markup, /jszip\.min\.js|user@example\.org/);
  for (const asset of [
    "/vision/tasks.mjs",
    "/studio-assets/models/face.tflite",
    "/vision/opencv.js",
  ]) {
    const response = await get(asset, { method: "HEAD" });
    assert.equal(response.status, 200);
    assert.match(
      response.headers.get("cache-control"),
      /private, max-age=86400/,
    );
  }
  assert.equal((await get("/api/auth/logout", { method: "POST" })).status, 200);
  assert.equal(
    (await get("/vision/opencv.js", { method: "HEAD" })).status,
    401,
  );
  assert.equal((await get("/api/auth/me")).status, 401);
  accountCookie = await loginWithMock(t);
});

test("normal processing needs no remote upload", async () => {
  const response = await get("/");
  assert.equal(response.status, 200);
  assert.match(
    response.headers.get("content-security-policy"),
    /script-src-attr 'none'/,
  );
  for (const path of [
    "/studio-assets/models/modnet.onnx",
    "/studio-assets/matte.js",
    "/vision/ort/ort.wasm.min.mjs",
  ])
    assert.equal((await get(path)).status, 404);
  assert.equal((await get("/api/remove-bg", { method: "POST" })).status, 410);
  assert.equal((await get("/api/ai-enhance", { method: "POST" })).status, 403);
  assert.equal(
    (
      await get("/api/ai-enhance", {
        method: "POST",
        headers: { origin: "https://other.invalid" },
      })
    ).status,
    403,
  );
  assert.equal((await get("/testadmin123/api/uploads")).status, 401);
});
test("admin cookies are scoped, CSRF required, logout revokes access", async () => {
  const enroll = await get("/testadmin123/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "desk", password }),
  });
  const enrollment = await enroll.json();
  assert.equal(enrollment.setup, true);
  const otp = new (require("otpauth").TOTP)({
    secret: enrollment.secret,
  }).generate();
  const login = await get("/testadmin123/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "desk", password, code: otp }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie");
  assert.match(
    cookie,
    /Path=\/testadmin123; Expires=[^;]+; HttpOnly; SameSite=Strict/,
  );
  const headers = {
    cookie: cookie.split(";")[0],
    "Content-Type": "application/json",
  };
  assert.equal((await get("/testadmin123/api/logs", { headers })).status, 404);
  for (const endpoint of [
    "overview?start=2026-01-01&end=2026-01-08",
    "users",
    "uploads",
    "security",
    "health",
    "site-state",
  ])
    assert.equal(
      (await get("/testadmin123/api/" + endpoint, { headers })).status,
      200,
      endpoint,
    );
  assert.equal(
    (
      await get("/testadmin123/api/logout", {
        method: "POST",
        headers,
        body: "{}",
      })
    ).status,
    403,
  );
  const proof = await login.json();
  headers["X-CSRF-Token"] = proof.csrfToken;
  assert.equal(proof.codes.length, 8);
  const post = (route, body) =>
    get("/testadmin123/api/" + route, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ username: "desk", password, ...body }),
    });
  const replay = await post("login", { code: otp });
  assert.equal(replay.status, 401);
  assert.match((await replay.json()).error, /already used/);
  assert.equal(
    (
      await post("users", {
        id: "guest",
        action: "block",
        code: proof.codes[1],
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int n FROM passport_studio.google_sessions WHERE google_sub='guest'",
      )
    ).rows[0].n,
    0,
  );
  assert.equal(
    (
      await pool.query(
        "SELECT blocked FROM passport_studio.google_users WHERE google_sub='guest'",
      )
    ).rows[0].blocked,
    true,
  );
  assert.equal(
    (
      await post("users", {
        id: "guest",
        action: "unblock",
        code: proof.codes[1],
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await post("announcements", {
        message: "Hi",
        kind: "Update",
        starts: new Date().toISOString(),
        ends: null,
        dismissible: true,
        code: proof.codes[2],
      })
    ).status,
    200,
  );

  const settings = "/testadmin123/api/site-state";
  assert.equal(
    (await post("users", { id: "abc", action: "block", code: proof.codes[3] }))
      .status,
    400,
  );
  const job = {
    id: crypto.randomUUID(),
    width: 35,
    height: 45,
    device: "Desktop",
    kind: "job",
    mode: "local",
    status: "completed",
    duration: 90,
    background: "#ffffff",
    format: "image/jpeg",
    bytes: 12000,
  };
  const report = (data) =>
    get("/api/activity", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  assert.equal((await report(job)).status, 200);
  assert.equal((await report(job)).status, 200);
  assert.equal(
    (
      await report({
        ...job,
        id: crypto.randomUUID(),
        kind: "export",
        copies: 12,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await report({
        ...job,
        id: crypto.randomUUID(),
        kind: "export",
        copies: 999,
      })
    ).status,
    400,
  );
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const info = await (
    await get("/testadmin123/api/overview?start=" + today + "&end=" + today, {
      headers,
    })
  ).json();
  assert.equal(info.daily.at(-1).photos, 1);
  assert.equal(info.daily.at(-1).copies, 12);
  assert.equal(info.daily.at(-1).exports, 1);
  assert.equal(info.total, 2);
  assert.equal(info.active, 2);
  const maintenanceControls = {
    ...require("./admin/policy").defaults,
    maxCopies: 17,
    start: new Date(Date.now() - 60000).toISOString(),
  };
  await store.write({
    maintenance: true,
    message: "Maintenance notice",
    controls: maintenanceControls,
  });
  const nextCode = new (require("otpauth").TOTP)({
    secret: enrollment.secret,
  }).generate({ timestamp: Date.now() + 30000 });
  assert.equal((await post("resume", { code: nextCode })).status, 200);
  const resumed = await store.read();
  assert.equal(resumed.maintenance, false);
  assert.equal(resumed.message, "");
  assert.equal(resumed.controls.maxCopies, 17);
  assert.ok(!resumed.controls.start && !resumed.controls.end);
  const saved = await get(settings, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({
      maintenance: false,
      message: "Test notice",
      controls: {
        ...require("./admin/policy").defaults,
        start: "2030-01-01",
        end: "2029-01-01",
      },
      username: "desk",
      password,
      code: proof.codes[0],
    }),
  });
  assert.equal(saved.status, 200);
  assert.equal(
    (await (await get("/api/status")).json()).message,
    "Test notice",
  );
  assert.equal(
    (await (await get(settings, { headers })).json()).message,
    "Test notice",
  );
  assert.equal(
    (
      await get("/testadmin123/api/logout", {
        method: "POST",
        headers,
        body: "{}",
      })
    ).status,
    200,
  );
  assert.equal((await get("/testadmin123/api/logs", { headers })).status, 401);
  const again = await post("login", { code: proof.codes[4] });
  assert.equal(again.status, 200);
  headers.cookie = again.headers.get("set-cookie").split(";")[0];
  headers["X-CSRF-Token"] = (await again.json()).csrfToken;
  await pool.query(
    "UPDATE passport_studio.admin_sessions SET last_seen=now()-interval '16 minutes'",
  );
  assert.equal(
    (await get("/testadmin123/api/session", { headers })).status,
    401,
  );
  const second = await post("login", { code: proof.codes[5] });
  headers.cookie = second.headers.get("set-cookie").split(";")[0];
  headers["X-CSRF-Token"] = (await second.json()).csrfToken;
  const next = crypto.randomBytes(18).toString("hex");
  assert.equal(
    (
      await post("security", {
        action: "password",
        newPassword: next,
        code: proof.codes[6],
      })
    ).status,
    200,
  );
  assert.equal(
    (await get("/testadmin123/api/session", { headers })).status,
    401,
  );
  assert.equal(
    (await post("login", { password: next, code: proof.codes[7] })).status,
    200,
  );
});
test("switching Google accounts invalidates admin access before any OTP check", async (t) => {
  const before = await pool.query(
    "SELECT counter FROM passport_studio.admin_mfa WHERE owner='abc'",
  );
  const sessionCount = async () =>
    Number(
      (
        await pool.query(
          "SELECT count(*) n FROM passport_studio.admin_sessions WHERE owner='abc'",
        )
      ).rows[0].n,
    );
  assert.ok(await sessionCount());
  await get("/api/auth/logout", { method: "POST" });
  assert.equal(await sessionCount(), 0);
  accountCookie = await loginWithMock(t, "switch-test");
  try {
    for (const action of ["resume", "site-state"]) {
      const response = await get("/testadmin123/api/" + action, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ maintenance: false, code: "000000" }),
      });
      assert.equal(response.status, 404);
    }
    assert.deepEqual(
      (
        await pool.query(
          "SELECT counter FROM passport_studio.admin_mfa WHERE owner='abc'",
        )
      ).rows,
      before.rows,
    );
  } finally {
    accountCookie = await loginWithMock(t);
  }
});
test("validates bytes, strips metadata and keeps provider errors private", async (t) => {
  const image = await sharp({
    create: { width: 80, height: 100, channels: 3, background: "white" },
  })
    .png()
    .withMetadata()
    .toBuffer();
  const send = (data, background = "original") => {
    const body = new FormData();
    body.append("background", background);
    body.append(
      "image",
      new Blob([data], { type: "image/png" }),
      "portrait.png",
    );
    return get("/api/ai-enhance", {
      method: "POST",
      headers: { "X-Studio-Code": code },
      body,
    });
  };
  const real = global.fetch;
  let calls = 0,
    removals = 0;
  const cutout = await sharp({
    create: { width: 80, height: 100, channels: 4, background: "#00000000" },
  })
    .composite([
      {
        input: await sharp({
          create: { width: 50, height: 60, channels: 3, background: "red" },
        })
          .png()
          .toBuffer(),
      },
    ])
    .png()
    .toBuffer();
  t.mock.method(global, "fetch", async (dest, options) => {
    if (dest.startsWith(url)) return real(dest, options);
    if (dest === "https://sdk.photoroom.com/v1/segment") {
      removals++;
      assert.equal(options.headers["x-api-key"], "fake-photoroom-key-123");
      assert.equal(options.redirect, "error");
      assert.equal(options.body.get("format"), "png");
      const file = options.body.get("image_file");
      assert.equal(file.type, "image/jpeg");
      const src = Buffer.from(await file.arrayBuffer());
      assert.equal((await sharp(src).metadata()).exif, undefined);
      if (removals === 4)
        return new Response("private provider message", { status: 403 });
      return new Response(removals === 5 ? image : cutout, {
        headers: { "Content-Type": "image/png" },
      });
    }
    calls++;
    assert.equal(calls, removals);
    assert.ok(dest.startsWith("https://generativelanguage.googleapis.com/"));
    assert.equal(options.headers["x-goog-api-key"], key);
    assert(!dest.includes(key));
    const buf = Buffer.from(
      JSON.parse(options.body).contents[0].parts[1].inlineData.data,
      "base64",
    );
    assert.equal((await sharp(buf).metadata()).exif, undefined);
    const prompt = JSON.parse(options.body).contents[0].parts[0].text;
    assert.match(prompt, /plain white/);
    const rgb = await sharp(buf).raw().toBuffer();
    assert.ok(rgb[0] > 245 && rgb[1] > 245 && rgb[2] > 245);
    assert.ok(
      rgb[(50 * 80 + 40) * 3 + 1] < 10,
      "Gemini must receive the red cutout, not the white original",
    );
    if (calls === 1) return new Response(key, { status: 429 });
    if (calls === 3)
      return Response.json({
        candidates: [{ content: { parts: [{ text: "no image" }] } }],
      });
    return Response.json({
      candidates: [
        {
          content: {
            parts: [
              {
                inlineData: {
                  mimeType: "image/png",
                  data: image.toString("base64"),
                },
              },
            ],
          },
        },
      ],
    });
  });
  assert.equal((await send("invalid")).status, 400);
  assert.equal(calls, 0);
  assert.equal(removals, 0);
  const error = await send(image);
  assert.equal(error.status, 200);
  assert.equal(error.headers.get("x-studio-result"), "photoroom-quota");
  const fallback = Buffer.from(await error.arrayBuffer());
  assert.equal((await sharp(fallback).metadata()).format, "jpeg");
  const ok = await send(image, "white");
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "image/jpeg");
  assert.equal(ok.headers.get("x-studio-result"), "photoroom-gemini");
  const empty = await send(image);
  assert.equal(empty.status, 200);
  assert.equal(empty.headers.get("x-studio-result"), "photoroom-only");
  assert.deepEqual(Buffer.from(await empty.arrayBuffer()), fallback);
  for (let i = 0; i < 2; i++) {
    const failed = await send(image);
    assert.equal(failed.status, 502);
    assert.match((await failed.json()).error, /Gemini was not called/);
  }
  assert.equal(removals, 5);
  assert.equal(calls, 3);
  assert.equal(fs.existsSync(path.join(scratch, "uploads")), false);
});
test("maintenance enforces server gates, closes registration and restores on schedule", async (t) => {
  const ownerCookie = accountCookie;
  accountCookie = undefined;
  await loginWithMock(t, "guest", 403);
  accountCookie = await loginWithMock(t, "regular");
  const { defaults } = require("./admin/policy");
  try {
    const set = (controls) =>
      store.write({
        maintenance: true,
        controls: { ...defaults, registration: false, ...controls },
        message: "Test",
      });
    await set({});
    assert.equal((await get("/")).status, 503);
    assert.equal(
      (
        await get("/api/activity", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        })
      ).status,
      503,
    );
    assert.equal(
      (
        await get("/api/ai-enhance", {
          method: "POST",
          headers: { "X-Studio-Code": code },
        })
      ).status,
      503,
    );
    await loginWithMock(t, "new", 403);
    accountCookie = ownerCookie;
    assert.equal((await get("/")).status, 200);
    assert.equal((await get("/testadmin123/")).status, 200);
    accountCookie = undefined;
    accountCookie = await loginWithMock(t, "regular");
    await set({ start: new Date(Date.now() + 60000).toISOString() });
    assert.equal((await get("/")).status, 200);
    await set({ end: new Date(Date.now() - 60000).toISOString() });
    assert.equal((await get("/")).status, 200);
  } finally {
    accountCookie = ownerCookie;
    await store.write({ maintenance: false, controls: defaults });
  }
});
test("existing SQLite metadata import is idempotent and excludes personal files", async () => {
  const filename = path.join(scratch, "legacy.sqlite");
  const db = new (require("node:sqlite").DatabaseSync)(filename);
  db.exec(
    "CREATE TABLE photo_uploads(id text,original_path text,original_name text,status text,created_at text,original_bytes int,mime_type text);INSERT INTO photo_uploads VALUES('old','private_path','private_name','completed','2025-01-01',12,'image/jpeg')",
  );
  db.close();
  const { importLegacy } = require("./database");
  assert.equal(await importLegacy(pool, filename), 1);
  assert.equal(await importLegacy(pool, filename), 0);
  assert.doesNotMatch(
    JSON.stringify(
      (
        await pool.query(
          "SELECT * FROM passport_studio.photo_jobs WHERE id='legacy:old'",
        )
      ).rows,
    ),
    /private_/,
  );
});
test("runtime permissions permit studio reads but deny schema and audit deletion", async () => {
  await pool.query("CREATE ROLE passport_runtime LOGIN;");
  await pool.query(
    fs.readFileSync(path.join(__dirname, "admin/runtime.sql"), "utf8"),
  );
  await pool.query("SET ROLE passport_runtime");
  try {
    await store.read();
    assert.equal((await get("/")).status, 200);
    await assert.rejects(
      pool.query("DELETE FROM passport_studio.admin_audit WHERE false"),
      /permission denied/,
    );
    await assert.rejects(
      pool.query("CREATE TABLE passport_studio.unwanted(id int)"),
      /permission denied/,
    );
  } finally {
    await pool.query("RESET ROLE");
  }
});

test("scheduled states, owner bypass and resume rejection without an admin session", async (t) => {
  const { defaults, effective, maintenancePhase } = require("./admin/policy");
  const t0 = Date.now();
  assert.equal(
    maintenancePhase(
      { maintenance: true, controls: { start: new Date(t0 + 1000) } },
      t0,
    ),
    "scheduled",
  );
  assert.equal(
    maintenancePhase(
      { maintenance: true, controls: { end: new Date(t0) } },
      t0,
    ),
    "expired",
  );
  await store.write({
    maintenance: true,
    message: "Closed for updates",
    controls: { ...defaults, maxCopies: 17, start: null, end: null },
  });
  const state = await store.read();
  assert.equal(effective(state, { sub: "other" }).maintenance, true);
  assert.equal(effective(state, { sub: "abc" }).message, "");
  assert.equal(
    (
      await get("/testadmin123/api/resume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      })
    ).status,
    401,
  );
  assert.equal((await store.read()).maintenance, true);
  await store.write({ maintenance: false, controls: defaults });
});

test("private photo history across Google sessions", async (t) => {
  accountCookie = undefined;
  assert.equal((await get("/api/history")).status, 401);
  const login = async (sub) => {
    accountCookie = await loginWithMock(t, sub);
    return (await (await get("/")).text()).match(/data-history="([^"]+)"/)[1];
  };
  const first = await login("saved-one");
  const call = (tag, path = "", method = "GET", body) =>
    get("/api/history" + path, {
      method,
      headers: { "X-History-Session": tag, "Content-Type": "image/png" },
      body,
    });
  const png = await sharp({
    create: { width: 413, height: 531, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const save = (data) => call(first, "?width=35&height=45", "POST", data);
  assert.equal((await save(Buffer.from("fake png"))).status, 400);
  assert.equal(
    (await call(first, "?width=30&height=45", "POST", png)).status,
    400,
  );
  const result = await save(png);
  assert.equal(result.status, 200);
  const { id } = await result.json();
  assert.ok(id);
  assert.equal((await (await save(png)).json()).id, id);
  const second = await login("saved-two");
  assert.equal((await save(png)).status, 401);
  assert.deepEqual((await (await call(second)).json()).photos, []);
  for (const method of ["GET", "DELETE"])
    assert.equal((await call(second, "/" + id, method)).status, 404);
  const again = await login("saved-one");
  const photos = (await (await call(again)).json()).photos;
  assert.equal(photos.length, 1);
  assert.equal(photos[0].width, 35);
  assert.equal(photos[0].id, id);
  const file = await call(again, "/" + id);
  assert.equal(file.headers.get("cache-control"), "private, no-store");
  assert.equal(file.headers.get("content-type"), "image/png");
  assert.equal(
    (await sharp(Buffer.from(await file.arrayBuffer())).metadata()).height,
    531,
  );
  assert.equal((await call(again, "/" + id, "DELETE")).status, 204);
  assert.equal((await call(again, "/" + id)).status, 404);
});
