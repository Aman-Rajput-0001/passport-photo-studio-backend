"use strict";
const {
  validControls,
  maintenancePhase,
  validDate,
  defaults,
  audit,
  transaction,
} = require("./policy");
const fs = require("node:fs"),
  path = require("node:path");
function dates(req, fail) {
  const { start, end } = req.query;
  if (
    ![start, end].every(
      (v) =>
        typeof v === "string" &&
        /^\d{4}-\d\d-\d\d$/.test(v) &&
        validDate(v) &&
        new Date(v).toISOString().startsWith(v),
    ) ||
    start > end ||
    Date.parse(end) - Date.parse(start) > 365 * 86400000
  )
    fail(400, "Choose a range up to 366 days.");
  return [start, end];
}
module.exports = (router, { store, db, wrap, fail, owner, enabled }) => {
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
  router.get(
    "/api/overview",
    wrap(async (req, res) => {
      const args = dates(req, fail);
      const daily = await rows(
        `WITH bounds AS (SELECT $1::date-($2::date-$1::date+1) a,$2::date b),
days AS (SELECT a+i d FROM bounds,generate_series(0,b-a) i),
events AS (
SELECT (created_at AT TIME ZONE 'Asia/Kolkata')::date d, 'new' k, 0 copies FROM passport_studio.google_users CROSS JOIN bounds WHERE created_at >= a::timestamp AT TIME ZONE 'Asia/Kolkata'
UNION ALL SELECT (signed_in_at AT TIME ZONE 'Asia/Kolkata')::date,'login',0 FROM passport_studio.google_logins CROSS JOIN bounds WHERE signed_in_at >= a::timestamp AT TIME ZONE 'Asia/Kolkata'
UNION ALL SELECT (l.signed_in_at AT TIME ZONE 'Asia/Kolkata')::date,'returning',0
FROM passport_studio.google_logins l JOIN passport_studio.google_users u USING(google_sub)
CROSS JOIN bounds WHERE l.signed_in_at >= a::timestamp AT TIME ZONE 'Asia/Kolkata' AND (u.created_at AT TIME ZONE 'Asia/Kolkata')::date<(l.signed_in_at AT TIME ZONE 'Asia/Kolkata')::date
GROUP BY (l.signed_in_at AT TIME ZONE 'Asia/Kolkata')::date,l.google_sub
UNION ALL SELECT (created_at AT TIME ZONE 'Asia/Kolkata')::date,status,0 FROM passport_studio.photo_jobs CROSS JOIN bounds WHERE created_at >= a::timestamp AT TIME ZONE 'Asia/Kolkata'
UNION ALL SELECT (created_at AT TIME ZONE 'Asia/Kolkata')::date,'export',copies FROM passport_studio.photo_exports CROSS JOIN bounds WHERE created_at >= a::timestamp AT TIME ZONE 'Asia/Kolkata'
UNION ALL SELECT day,'ai',requests FROM passport_studio.ai_usage)
SELECT to_char(days.d,'YYYY-MM-DD') AS day,count(*) filter(where k='new')::int AS joined,
count(*) filter(where k='returning')::int AS returning_daily,count(*) filter(where k='login')::int AS logins,count(*) filter(where k='completed')::int photos,
count(*) filter(where k='failed')::int failed,count(*) filter(where k='export')::int exports,
coalesce(sum(copies) filter(where k='export'),0)::int copies,coalesce(sum(copies) filter(where k='ai'),0)::int ai
FROM days LEFT JOIN events USING(d) GROUP BY days.d ORDER BY days.d`,
        args,
      );
      const span =
        "created_at>=($1::date::timestamp AT TIME ZONE 'Asia/Kolkata') AND created_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Kolkata')";
      const segments = await rows(
        "SELECT width,height,mode,device,extract(hour FROM created_at AT TIME ZONE 'Asia/Kolkata')::int AS hour,count(*)::int n FROM passport_studio.photo_jobs WHERE status='completed' AND " +
          span +
          " GROUP BY 1,2,3,4,5",
        args,
      );
      const people = await rows(
        `WITH activity AS (
SELECT google_sub,signed_in_at created_at FROM passport_studio.google_logins
UNION ALL SELECT google_sub,created_at FROM passport_studio.photo_jobs
UNION ALL SELECT google_sub,created_at FROM passport_studio.photo_exports)
SELECT count(distinct a.google_sub)::int active,count(distinct a.google_sub) filter(where u.created_at<($1::date::timestamp AT TIME ZONE 'Asia/Kolkata'))::int returning_users,
(SELECT count(*)::int FROM passport_studio.google_users) total FROM (SELECT * FROM activity WHERE ` +
          span +
          ") a JOIN passport_studio.google_users u USING(google_sub)",
        args,
      );
      res.json({ daily, segments, ...people[0] });
    }),
  );
  router.get(
    "/api/users",
    wrap(async (req, res) => {
      const sort = {
        name: "display_name",
        recent: "active",
        newest: "created_at",
        photos: "photos",
      }[req.query.sort];
      const order = typeof sort === "string" ? sort : "active";
      const offset = Math.max(
        0,
        Math.min(1000000, parseInt(req.query.offset) || 0),
      );
      const data = await rows(
        `SELECT google_sub id,display_name name,email,picture_url picture,created_at,last_login_at,login_count,blocked,
greatest(last_active,last_login_at) active, google_sub=$1 AS owner,
(SELECT count(*) FROM passport_studio.photo_jobs j WHERE j.google_sub=u.google_sub AND j.status='completed') photos,
(SELECT count(*) FROM passport_studio.photo_exports x WHERE x.google_sub=u.google_sub) exports,count(*) OVER() AS total
FROM passport_studio.google_users u WHERE (display_name ILIKE $2 OR email ILIKE $2)
AND ($3='all' OR blocked=($3='blocked')) ORDER BY ` +
          order +
          (order === "display_name" ? " ASC" : " DESC") +
          ",google_sub LIMIT 30 OFFSET $4",
        [
          owner,
          "%" + String(req.query.search || "").slice(0, 100) + "%",
          req.query.state || "all",
          offset,
        ],
      );
      res.json({ data });
    }),
  );
  router.post(
    "/api/users",
    wrap(async (req, res) => {
      const { id, action } = req.body;
      if (
        typeof id !== "string" ||
        id === owner ||
        !["block", "unblock", "revoke"].includes(action)
      )
        fail(400, "Invalid user action.");
      await transaction(db, async (c) => {
        const result = await c.query(
          "UPDATE passport_studio.google_users SET blocked=CASE WHEN $2='revoke' THEN blocked ELSE $2='block' END WHERE google_sub=$1",
          [id, action],
        );
        if (!result.rowCount) fail(404, "User not found");
        if (action !== "unblock")
          await c.query(
            "DELETE FROM passport_studio.google_sessions WHERE google_sub=$1",
            [id],
          );
        await audit(c, "User " + action, id);
      });
      res.json({ ok: true });
    }),
  );
  router.get(
    "/api/uploads",
    wrap(async (req, res) => {
      const offset = Math.min(
        1000000,
        Math.max(0, parseInt(req.query.offset) || 0),
      );
      const data = await rows(
        `SELECT a.*,u.display_name name,count(*) OVER() AS total FROM (
SELECT id,google_sub,created_at,width,height,mode,status,bytes,format,background,duration,legacy_copies copies FROM passport_studio.photo_jobs
UNION ALL SELECT id,google_sub,created_at,width,height,'Word','exported',NULL,'docx',NULL,NULL,copies FROM passport_studio.photo_exports
) a LEFT JOIN passport_studio.google_users u USING(google_sub)
WHERE ($1='all' OR a.status=$1) AND (coalesce(display_name,'') ILIKE $2 OR a.id ILIKE $2 OR email ILIKE $2)
ORDER BY a.created_at DESC,a.id LIMIT 30 OFFSET $3`,
        [
          req.query.state || "all",
          "%" + String(req.query.search || "").slice(0, 100) + "%",
          offset,
        ],
      );
      res.json({ data });
    }),
  );
  router.get(
    "/api/site-state",
    wrap(async (req, res) => {
      const state = await store.read();
      res.json({
        ...state,
        phase: maintenancePhase(state),
        controls: { ...defaults, ...state.controls },
        announcements: await rows(
          "SELECT * FROM passport_studio.announcements ORDER BY id DESC LIMIT 60",
        ),
      });
    }),
  );
  // Owner session, CSRF and fresh MFA are enforced by the parent router.
  // Only remove maintenance fields. Unrelated feature controls stay intact.
  router.post(
    "/api/resume",
    wrap(async (req, res) => {
      const updated = await transaction(db, async (c) => {
        const r = await c.query(
          "UPDATE passport_studio.site_settings SET maintenance=false,message='',controls=controls - 'start' - 'end',updated_at=now() WHERE singleton AND maintenance RETURNING updated_at",
        );
        if (r.rowCount) await audit(c, "Maintenance disabled");
        return !!r.rowCount;
      });
      res.json({ ok: true, updated });
    }),
  );
  router.post(
    "/api/site-state",
    wrap(async (req, res) => {
      const { maintenance, message } = req.body;
      const controls = maintenance
        ? req.body.controls
        : { ...req.body.controls, start: null, end: null };
      if (
        typeof maintenance !== "boolean" ||
        typeof message !== "string" ||
        message.length > 500 ||
        !validControls(controls) ||
        (maintenance && controls.end && Date.parse(controls.end) <= Date.now())
      )
        fail(400, "Check dates and site limits.");
      await transaction(db, async (c) => {
        const {
          rows: [previous],
        } = await c.query(
          "SELECT maintenance,message,updated_at FROM passport_studio.site_settings WHERE singleton FOR UPDATE",
        );
        if (
          req.body.updatedAt &&
          Date.parse(req.body.updatedAt) !==
            new Date(previous.updated_at).getTime()
        )
          fail(409, "Settings changed in another tab. Refresh before saving.");
        const cleared =
          !maintenance && previous.maintenance && message === previous.message;
        await store.write(
          { maintenance, message: cleared ? "" : message, controls },
          c,
        );
        await audit(
          c,
          maintenance
            ? "Maintenance enabled or scheduled"
            : previous.maintenance
              ? "Maintenance disabled"
              : "Website settings saved",
        );
      });
      res.json({ ok: true });
    }),
  );
  router.post(
    "/api/announcements",
    wrap(async (req, res) => {
      const { id, message, kind, starts, ends, dismissible } = req.body;
      await transaction(db, async (c) => {
        if (id)
          await c.query(
            "UPDATE passport_studio.announcements SET published=false WHERE id=$1",
            [id],
          );
        else {
          if (
            !["Update", "Warning", "New feature"].includes(kind) ||
            !message?.trim() ||
            message.length > 360 ||
            !validDate(starts) ||
            (ends !== null &&
              (!validDate(ends) || Date.parse(ends) <= Date.parse(starts))) ||
            typeof dismissible !== "boolean"
          )
            fail(400, "Check message and schedule.");
          await c.query(
            "INSERT INTO passport_studio.announcements(message,kind,starts,ends,dismissible) VALUES($1,$2,$3,$4,$5)",
            [message.trim(), kind, starts, ends, dismissible],
          );
        }
        await audit(
          c,
          id ? "Announcement withdrawn" : "Announcement published",
        );
      });
      res.json({ ok: true });
    }),
  );
  router.get(
    "/api/health",
    wrap(async (req, res) => {
      const start = Date.now();
      await db.query("SELECT 1");
      const databaseMs = Date.now() - start;
      const failures = await rows(
        "SELECT mode,count(*)::int AS failures,max(created_at) AS latest FROM passport_studio.photo_jobs WHERE status='failed' AND created_at>now()-interval '24 hours' GROUP BY mode",
      );
      res.json({
        databaseMs,
        failures,
        models: [
          "face.tflite",
          "selfie.tflite",
          "multiclass.tflite",
          "modnet.onnx",
        ].every((k) =>
          fs.existsSync(path.join(__dirname, "../studio-assets/models", k)),
        ),
        gemini: enabled,
        google: !!process.env.GOOGLE_CLIENT_ID,
        checked: new Date(),
      });
    }),
  );
};
