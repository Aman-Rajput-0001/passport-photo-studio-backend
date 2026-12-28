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
  RENDER: "false",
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
  GEMINI_API_KEY: key,
  GEMINI_MODEL: "test-model",
  STUDIO_TEST_DIR: scratch,
});
const app = require("./server");
let server, url;
before(async () => {
  server = app.listen(0, "127.0.0.1");
  await require("node:events").once(server, "listening");
  url = "http://127.0.0.1:" + server.address().port;
});
after(() => {
  server.close();
});
const get = (route, opts = {}) => fetch(url + route, opts);
test("normal processing needs no remote upload", async () => {
  const response = await get("/");
  assert.equal(response.status, 200);
  assert.match(
    response.headers.get("content-security-policy"),
    /script-src-attr 'none'/,
  );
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
  const login = await get("/testadmin123/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "desk", password }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie");
  assert.match(cookie, /Path=\/testadmin123; HttpOnly; SameSite=Strict/);
  const headers = { cookie: cookie.split(";")[0] };
  assert.equal((await get("/testadmin123/api/logs", { headers })).status, 200);
  assert.equal(
    (await get("/testadmin123/api/logout", { method: "POST", headers })).status,
    403,
  );
  headers["X-CSRF-Token"] = (await login.json()).csrfToken;
  const settings = "/testadmin123/api/site-state";
  const saved = await get(settings, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ maintenance: false, message: "Test notice" }),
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
    (await get("/testadmin123/api/logout", { method: "POST", headers })).status,
    200,
  );
  assert.equal((await get("/testadmin123/api/logs", { headers })).status, 401);
});
test("validates bytes, strips metadata and keeps provider errors private", async (t) => {
  const image = await sharp({
    create: { width: 80, height: 100, channels: 3, background: "white" },
  })
    .png()
    .withMetadata()
    .toBuffer();
  const send = (data) => {
    const body = new FormData();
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
  let calls = 0;
  t.mock.method(global, "fetch", async (dest, options) => {
    if (dest.startsWith(url)) return real(dest, options);
    calls++;
    assert.equal(options.headers["x-goog-api-key"], key);
    assert(!dest.includes(key));
    const buf = Buffer.from(
      JSON.parse(options.body).contents[0].parts[1].inlineData.data,
      "base64",
    );
    assert.equal((await sharp(buf).metadata()).exif, undefined);
    if (calls === 1) return new Response(key, { status: 429 });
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
  const error = await send(image);
  assert.equal(error.status, 429);
  assert(!(await error.text()).includes(key));
  const ok = await send(image);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(fs.readdirSync(path.join(scratch, "uploads")), []);
});
