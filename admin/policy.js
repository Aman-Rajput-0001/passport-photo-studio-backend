"use strict";
const defaults = {
  registration: true,
  ai: true,
  background: true,
  clarity: true,
  custom: true,
  download: true,
  maxMB: 15,
  maxCopies: 80,
  dailyAI: 5,
  start: null,
  end: null,
};
function validDate(v) {
  return typeof v === "string" && Number.isFinite(Date.parse(v));
}
function validControls(c) {
  return (
    c &&
    Object.keys(c).length === Object.keys(defaults).length &&
    Object.keys(defaults).every((k) => {
      const d = defaults[k];
      if (d === null) return c[k] === null || validDate(c[k]);
      if (typeof d === "boolean") return typeof c[k] === "boolean";
      return (
        Number.isInteger(c[k]) &&
        c[k] >= 1 &&
        c[k] <= (k === "dailyAI" ? 100 : d)
      );
    }) &&
    (!c.start || !c.end || Date.parse(c.end) > Date.parse(c.start))
  );
}
function isOwner(account) {
  return (
    !!process.env.ADMIN_OWNER_SUB &&
    account?.sub === process.env.ADMIN_OWNER_SUB
  );
}
function maintenancePhase(state, now = Date.now()) {
  if (!state.maintenance) return "online";
  const { start, end } = state.controls || {};
  if (end && Date.parse(end) <= now) return "expired";
  if (start && Date.parse(start) > now) return "scheduled";
  return "active";
}
function effective(state, account) {
  const c = { ...defaults, ...state.controls };
  const active = maintenancePhase(state) === "active";
  return {
    ...state,
    controls: c,
    maintenance: active && !isOwner(account),
    message:
      state.maintenance && (!active || isOwner(account)) ? "" : state.message,
  };
}
async function transaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
const audit = (db, action, target = null) =>
  db.query(
    "INSERT INTO passport_studio.admin_audit(action,target) VALUES ($1,$2)",
    [action, target],
  );
module.exports = {
  defaults,
  validDate,
  validControls,
  isOwner,
  maintenancePhase,
  effective,
  transaction,
  audit,
};
