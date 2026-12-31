"use strict";
const crypto = require("node:crypto"),
  express = require("express"),
  path = require("node:path");
const { TOTP, Secret } = require("otpauth"),
  QR = require("qrcode");
const { transaction, audit, isOwner } = require("./policy");
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
async function verifyPassword(password, encodedHash) {
  try {
    const parts = String(encodedHash || "").split("$");
    if (parts.length !== 6 || parts[0] !== "scrypt") return false;
    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    if (!Number.isInteger(N) || N < 16384 || N > 1048576 || (N & (N - 1)) !== 0)
      return false;
    if (
      !Number.isInteger(r) ||
      r < 1 ||
      r > 32 ||
      !Number.isInteger(p) ||
      p < 1 ||
      p > 8
    )
      return false;
    const salt = Buffer.from(parts[4], "base64");
    const expected = Buffer.from(parts[5], "base64");
    if (salt.length < 16 || expected.length < 32 || expected.length > 128)
      return false;
    const actual = await require("node:util").promisify(crypto.scrypt)(
      String(password || ""),
      salt,
      expected.length,
      {
        N,
        r,
        p,
        maxmem: Math.max(32 * 1024 * 1024, 128 * N * r + 2 * 1024 * 1024),
      },
    );
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

const random = () => crypto.randomBytes(32).toString("hex");
const digest = (v) => crypto.createHash("sha256").update(v).digest("hex");
const equal = (a, b) =>
  typeof a === "string" &&
  !!b &&
  crypto.timingSafeEqual(Buffer.from(digest(a)), Buffer.from(digest(b)));
const fail = (status, message) => {
  throw Object.assign(Error(message), { http: status });
};
const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);
const one = async (db, sql, args) => (await db.query(sql, args)).rows[0];
function createConsole({ basePath, store, secureCookies, enabled }) {
  const router = express.Router(),
    db = store.pool,
    owner = process.env.ADMIN_OWNER_SUB;
  const key = Buffer.from(process.env.ADMIN_MFA_KEY || "", "base64");
  const user = process.env.ADMIN_USERNAME,
    hash = process.env.ADMIN_PASSWORD_HASH;
  const cookie = "studio_admin";
  const opts = {
    path: basePath,
    httpOnly: true,
    sameSite: "strict",
    secure: secureCookies,
  };
  function protect(secret) {
    const iv = crypto.randomBytes(12),
      cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(owner));
    const body = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
  }
  function reveal(encoded) {
    const raw = Buffer.from(encoded, "base64"),
      cipher = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    cipher.setAAD(Buffer.from(owner));
    cipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([
      cipher.update(raw.subarray(28)),
      cipher.final(),
    ]).toString("utf8");
  }
  function otp(secret) {
    return new TOTP({
      issuer: "Passport Studio",
      label: user,
      secret: Secret.fromBase32(secret),
    });
  }
  function verifyCode(secret, token, last) {
    if (!/^\d{6}$/.test(token)) return null;
    const now = Date.now(),
      delta = otp(secret).validate({ token, window: 1, timestamp: now });
    const counter = Math.floor(now / 30000) + delta;
    return delta !== null && counter > Number(last) ? counter : null;
  }
  router.use((req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    if (!isOwner(req.account)) return res.sendStatus(404);
    if (!db || !user || !hash || key.length !== 32)
      return res
        .status(503)
        .json({ error: "Owner security configuration incomplete." });
    if (req.method === "POST" && !req.is("application/json"))
      return res.sendStatus(415);
    next();
  });
  router.get("/", (req, res, next) =>
    req.originalUrl.split("?")[0].endsWith("/")
      ? next()
      : res.redirect(basePath + "/"),
  );
  router.use((req, res, next) => {
    res.set(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://*.googleusercontent.com; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    );
    next();
  });
  router.use(express.json({ limit: "12kb" }));
  for (const f of ["index.html", "app.js", "style.css"]) {
    router.get(f === "index.html" ? "/" : "/" + f, (_, res) =>
      res.sendFile(path.join(__dirname, f)),
    );
  }
  const rate = new Map();
  function limit(req, res, next) {
    const now = Date.now();
    for (const [k, v] of rate) if (v.until <= now) rate.delete(k);
    const k = req.ip || "unknown",
      entry = rate.get(k) || { count: 0, until: now + LOGIN_WINDOW_MS };
    if (entry.count >= LOGIN_MAX_ATTEMPTS || rate.size >= 5000)
      return res
        .status(429)
        .json({ error: "Wait 15 minutes before retrying." });
    entry.count++;
    if (entry.count === LOGIN_MAX_ATTEMPTS) entry.until = now + LOCKOUT_MS;
    rate.set(k, entry);
    next();
  }
  async function authenticate(req, allowSetup) {
    const { username, password, code = "" } = req.body || {};
    const result = await transaction(db, async (c) => {
      await c.query(
        "INSERT INTO passport_studio.admin_mfa(owner) VALUES ($1) ON CONFLICT DO NOTHING",
        [owner],
      );
      const m = await one(
        c,
        "SELECT *,pending_until>now() AS fresh FROM passport_studio.admin_mfa WHERE owner=$1 FOR UPDATE",
        [owner],
      );
      const failures = await one(
        c,
        "SELECT count(*) n FROM passport_studio.admin_audit WHERE action='Access denied' AND created_at>now()-interval '15 minutes'",
      );
      if (+failures.n >= LOGIN_MAX_ATTEMPTS)
        fail(429, "Too many failures. Retry in 15 minutes.");
      const denied = async () => {
        await audit(c, "Access denied");
        return null;
      };
      if (
        !equal(username, user) ||
        typeof password !== "string" ||
        !(await verifyPassword(password, m.password_hash || hash)) ||
        typeof code !== "string"
      )
        return denied();
      if (!m.encrypted) {
        if (!allowSetup) return denied();
        if (!code) {
          const secret = new Secret({ size: 20 }).base32;
          await c.query(
            "UPDATE passport_studio.admin_mfa SET pending=$1,pending_session=$2,pending_until=now()+interval '10 minutes' WHERE owner=$3",
            [protect(secret), req.sessionDigest, owner],
          );
          return {
            setup: true,
            secret,
            qr: await QR.toDataURL(otp(secret).toString(), {
              width: 224,
              margin: 2,
            }),
          };
        }
        if (!m.fresh || m.pending_session !== req.sessionDigest)
          return denied();
        const ctr = verifyCode(reveal(m.pending), code, -1);
        if (ctr === null) return denied();
        const codes = Array.from({ length: 8 }, () =>
          crypto.randomBytes(10).toString("hex"),
        );
        await c.query(
          "UPDATE passport_studio.admin_mfa SET encrypted=pending,pending=NULL,pending_session=NULL,pending_until=NULL,counter=$1,recovery=$2 WHERE owner=$3",
          [ctr, JSON.stringify(codes.map(digest)), owner],
        );
        await audit(c, "Authenticator enrolled");
        return { codes, version: digest(m.password_hash || hash) };
      }
      const secret = reveal(m.encrypted);
      const ctr = verifyCode(secret, code, m.counter);
      if (
        ctr === null &&
        /^\d{6}$/.test(code) &&
        otp(secret).validate({ token: code, window: 1 }) !== null
      )
        fail(
          401,
          "That code was already used. Wait for a new Authenticator code and retry.",
        );
      if (ctr !== null)
        await c.query(
          "UPDATE passport_studio.admin_mfa SET counter=$1 WHERE owner=$2",
          [ctr, owner],
        );
      else {
        const idx = m.recovery.indexOf(digest(code));
        if (idx < 0) return denied();
        m.recovery.splice(idx, 1);
        await c.query(
          "UPDATE passport_studio.admin_mfa SET recovery=$1 WHERE owner=$2",
          [JSON.stringify(m.recovery), owner],
        );
        await audit(c, "Recovery code used");
      }
      return { version: digest(m.password_hash || hash) };
    });
    if (!result)
      fail(
        401,
        "Check admin credentials and use a fresh authenticator or recovery code.",
      );
    rate.delete(req.ip || "unknown");
    return result;
  }
  router.post(
    "/api/login",
    limit,
    wrap(async (req, res) => {
      const result = await authenticate(req, true);
      if (result.setup) return res.json(result);
      const id = random(),
        csrfToken = random();
      await transaction(db, async (c) => {
        await c.query(
          "DELETE FROM passport_studio.admin_sessions WHERE google_digest=$1 OR last_seen<now()-interval '15 minutes' OR created_at<now()-interval '8 hours'",
          [req.sessionDigest],
        );
        await c.query(
          "INSERT INTO passport_studio.admin_sessions(digest,owner,google_digest,csrf,device,version) VALUES($1,$2,$3,$4,$5,$6)",
          [
            digest(id),
            owner,
            req.sessionDigest,
            csrfToken,
            /Mobile|Android/i.test(req.get("user-agent"))
              ? "Mobile"
              : "Desktop",
            result.version,
          ],
        );
        await audit(c, "Admin signed in");
      });
      res
        .cookie(cookie, id, { ...opts, maxAge: SESSION_TTL_MS })
        .json({ csrfToken, codes: result.codes });
    }),
  );
  router.use(
    "/api",
    wrap(async (req, res, next) => {
      const raw = (req.headers.cookie || "")
        .split(";")
        .map((x) => x.trim())
        .find((x) => x.startsWith(cookie + "="))
        ?.slice(cookie.length + 1);
      if (!raw) fail(401, "Admin session required.");
      const id = digest(raw);
      const s = await one(
        db,
        `UPDATE passport_studio.admin_sessions s SET last_seen=now()
FROM passport_studio.admin_mfa m WHERE m.owner=s.owner AND s.owner=$1 AND s.digest=$2 AND s.google_digest=$3
AND s.last_seen>now()-interval '15 minutes' AND s.created_at>now()-interval '8 hours' RETURNING s.csrf,s.version,m.password_hash`,
        [owner, id, req.sessionDigest],
      );
      if (!s || s.version !== digest(s.password_hash || hash))
        fail(401, "Your admin session expired.");
      if (req.method !== "GET" && !equal(req.get("X-CSRF-Token"), s.csrf))
        fail(403, "Refresh the page and retry.");
      req.adminId = id;
      req.csrf = s.csrf;
      next();
    }),
  );
  router.get("/api/session", (req, res) => res.json({ csrfToken: req.csrf }));
  router.post(
    "/api/logout",
    wrap(async (req, res) => {
      await db.query(
        "DELETE FROM passport_studio.admin_sessions WHERE digest=$1",
        [req.adminId],
      );
      res.clearCookie(cookie, opts).json({ ok: true });
    }),
  );
  router.get(
    "/api/security",
    wrap(async (req, res) => {
      const sessions = (
        await db.query(
          "SELECT device,created_at,last_seen,digest=$1 AS current FROM passport_studio.admin_sessions WHERE owner=$2 AND last_seen>now()-interval '15 minutes' AND created_at>now()-interval '8 hours' ORDER BY last_seen DESC",
          [req.adminId, owner],
        )
      ).rows;
      const history = (
        await db.query(
          "SELECT action,created_at,target FROM passport_studio.admin_audit ORDER BY id DESC LIMIT 80",
        )
      ).rows;
      const m = await one(
        db,
        "SELECT jsonb_array_length(recovery) remaining FROM passport_studio.admin_mfa WHERE owner=$1",
        [owner],
      );
      res.json({ sessions, history, remaining: m.remaining });
    }),
  );
  router.use(
    "/api",
    (req, res, next) =>
      req.method === "POST" ? limit(req, res, next) : next(),
    wrap(async (req, res, next) => {
      if (req.method === "POST") {
        const checked = await authenticate(req, false);
        if (!checked.version) fail(401, "Verify credentials again.");
      }
      next();
    }),
  );
  router.post(
    "/api/security",
    wrap(async (req, res) => {
      const { action, newPassword } = req.body;
      if (!["password", "revoke", "reset"].includes(action))
        fail(400, "Invalid action");
      if (
        action === "password" &&
        (typeof newPassword !== "string" ||
          newPassword.length < 14 ||
          newPassword.length > 128)
      )
        fail(400, "Use 14 to 128 characters.");
      await transaction(db, async (c) => {
        if (action === "password") {
          const salt = crypto.randomBytes(16);
          const value = await require("node:util").promisify(crypto.scrypt)(
            newPassword,
            salt,
            64,
            { N: 32768, r: 8, p: 1, maxmem: 67108864 },
          );
          await c.query(
            "UPDATE passport_studio.admin_mfa SET password_hash=$1 WHERE owner=$2",
            [
              [
                "scrypt",
                32768,
                8,
                1,
                salt.toString("base64"),
                value.toString("base64"),
              ].join("$"),
              owner,
            ],
          );
        }
        if (action === "reset")
          await c.query(
            "UPDATE passport_studio.admin_mfa SET encrypted=NULL,recovery='[]',counter=-1,pending=NULL,pending_until=NULL WHERE owner=$1",
            [owner],
          );
        await c.query(
          "DELETE FROM passport_studio.admin_sessions WHERE owner=$1",
          [owner],
        );
        await audit(
          c,
          {
            password: "Password changed",
            reset: "Authenticator reset",
            revoke: "All admin sessions revoked",
          }[action],
        );
      });
      res.clearCookie(cookie, opts).json({ ok: true });
    }),
  );
  require("./reports")(router, { store, db, wrap, fail, owner, enabled });
  router.use((error, req, res, next) => {
    if (!error.http) return next(error);
    res.status(error.http).json({ error: error.message });
  });
  return router;
}
module.exports = { createConsole, verifyPassword };
