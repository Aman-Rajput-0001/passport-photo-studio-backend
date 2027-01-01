"use strict";
const { OAuth2Client } = require("google-auth-library");
const express = require("express");
const crypto = require("node:crypto");
const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");
const random = () => crypto.randomBytes(32).toString("base64url");
const ttl = 7 * 86400000;
const schema = `
CREATE TABLE IF NOT EXISTS passport_studio.google_users (
 google_sub text PRIMARY KEY, email text NOT NULL, email_verified boolean NOT NULL,
 display_name text NOT NULL, given_name text, family_name text, picture_url text,
 locale text, hosted_domain text, created_at timestamptz NOT NULL DEFAULT now(),
 last_login_at timestamptz NOT NULL DEFAULT now(), login_count bigint NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS passport_studio.google_logins (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 google_sub text NOT NULL REFERENCES passport_studio.google_users ON DELETE CASCADE,
 signed_in_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS passport_studio.google_sessions (
 digest text PRIMARY KEY, google_sub text NOT NULL REFERENCES passport_studio.google_users ON DELETE CASCADE,
 expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS session_expiry ON passport_studio.google_sessions(expires_at);
`;
function identityStore(pool) {
  return {
    async login(p, digest, prior) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const check = await client.query(
          `SELECT (SELECT blocked FROM passport_studio.google_users WHERE google_sub=$1) blocked,controls->>'registration' registration FROM passport_studio.site_settings WHERE singleton`,
          [p.sub],
        );
        const row = check.rows[0];
        if (
          !row ||
          row.blocked ||
          (row.blocked === null &&
            row.registration === "false" &&
            p.sub !== process.env.ADMIN_OWNER_SUB)
        )
          throw Object.assign(Error(), { denied: true });
        const upsert = await client.query(
          `INSERT INTO passport_studio.google_users AS u
 (google_sub,email,email_verified,display_name,given_name,family_name,picture_url,locale,hosted_domain)
 VALUES ($1,$2,true,$3,$4,$5,$6,$7,$8) ON CONFLICT (google_sub) DO UPDATE SET
 email=excluded.email,email_verified=true,display_name=excluded.display_name,
 given_name=excluded.given_name,family_name=excluded.family_name,picture_url=excluded.picture_url,
 locale=excluded.locale,hosted_domain=excluded.hosted_domain,last_login_at=now(),login_count=u.login_count+1 WHERE NOT u.blocked RETURNING google_sub`,
          [
            p.sub,
            p.email,
            p.name || p.email,
            p.given_name,
            p.family_name,
            p.picture,
            p.locale,
            p.hd,
          ],
        );
        if (!upsert.rowCount) throw Object.assign(Error(), { denied: true });
        await client.query(
          "INSERT INTO passport_studio.google_logins(google_sub) VALUES ($1)",
          [p.sub],
        );
        await client.query(
          "DELETE FROM passport_studio.google_sessions WHERE expires_at<=now() OR digest=$1",
          [prior],
        );
        await client.query(
          "INSERT INTO passport_studio.google_sessions VALUES ($1,$2,now()+interval '7 days')",
          [digest, p.sub],
        );
        await client.query("COMMIT");
      } catch (e) {
        await client.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    async lookup(digest) {
      const result = await pool.query(
        `SELECT display_name AS name,email,google_sub AS sub FROM passport_studio.google_users
 JOIN passport_studio.google_sessions USING (google_sub) WHERE digest=$1 AND expires_at>now() AND NOT blocked`,
        [digest],
      );
      return result.rows[0];
    },
    logout: (digest) =>
      pool.query(
        "DELETE FROM passport_studio.google_sessions WHERE digest=$1",
        [digest],
      ),
  };
}
function install(app, store, withSettings, enabled) {
  const clientId = (process.env.GOOGLE_CLIENT_ID || "").trim();
  const google = new OAuth2Client(clientId);
  const secure =
    process.env.RENDER === "true" || process.env.NODE_ENV === "production";
  const prefix = secure ? "__Host-" : "";
  const session = prefix + "studio_session",
    challenge = prefix + "studio_nonce";
  const options = { secure, httpOnly: true, sameSite: "lax", path: "/" };
  const cookie = (req, name) =>
    (req.headers.cookie || "")
      .split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith(name + "="))
      ?.slice(name.length + 1) || "";
  const digest = (req) => hash(cookie(req, session));
  const unavailable = (res) =>
    res.status(503).json({ error: "Sign-in unavailable. Please retry." });
  const challenges = new Map();
  app.get("/api/auth/config", (req, res) => {
    if (!clientId || !store) return unavailable(res);
    const now = Date.now();
    for (const [key, end] of challenges) if (end <= now) challenges.delete(key);
    if (challenges.size >= 5000) return res.sendStatus(429);
    const nonce = random();
    challenges.set(nonce, now + 600000);
    res.cookie(challenge, nonce, { ...options, maxAge: 600000 });
    res.json({ clientId, nonce });
  });
  app.post(
    "/api/auth/google",
    express.json({ limit: "12kb" }),
    async (req, res) => {
      if (!clientId || !store) return unavailable(res);
      const nonce = cookie(req, challenge);
      const credential = req.body?.credential;
      if (
        !nonce ||
        typeof credential !== "string" ||
        !credential ||
        !req.is("application/json")
      )
        return res.sendStatus(400);
      const expires = challenges.get(nonce);
      challenges.delete(nonce);
      if (!expires || expires <= Date.now()) return res.sendStatus(401);
      let p;
      try {
        const ticket = await google.verifyIdToken({
          idToken: credential,
          audience: clientId,
        });
        p = ticket.getPayload();
        if (
          !p?.sub ||
          p.email_verified !== true ||
          !p.email ||
          p.nonce !== nonce ||
          p.aud !== clientId ||
          !["accounts.google.com", "https://accounts.google.com"].includes(
            p.iss,
          )
        )
          throw Error();
      } catch {
        return res
          .status(401)
          .json({ error: "Google verification failed. Reload and try again." });
      }
      const token = random();
      try {
        await store.login(p, hash(token), digest(req));
      } catch (e) {
        if (e.denied)
          return res
            .status(403)
            .json({ error: "Access restricted or registration closed." });
        return unavailable(res);
      }
      res.clearCookie(challenge, options);
      res
        .cookie(session, token, { ...options, maxAge: ttl })
        .json({ ok: true });
    },
  );
  app.post("/api/auth/logout", async (req, res) => {
    try {
      if (cookie(req, session)) await store.logout(digest(req));
    } catch {
      return unavailable(res);
    }
    res.clearCookie(session, options).json({ ok: true });
  });
  async function read(req, res, next) {
    res.set("Cache-Control", "private, no-store");
    try {
      if (store && cookie(req, session)) {
        req.sessionDigest = digest(req);
        req.account = await store.lookup(req.sessionDigest);
      }
    } catch {
      return unavailable(res);
    }
    next();
  }
  function guard(req, res, next) {
    read(req, res, () => (req.account ? next() : res.sendStatus(401)));
  }
  app.get("/api/auth/me", guard, withSettings, (req, res) =>
    res.json({
      name: req.account.name,
      email: req.account.email,
      settings: {
        historySession: require("./history").sessionTag(req),
        ...req.siteSettings,
        gemini: enabled && req.siteSettings.controls.ai,
      },
    }),
  );
  return { guard, read };
}
module.exports = { schema, identityStore, install };
