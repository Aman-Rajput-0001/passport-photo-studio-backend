"use strict";
const $ = (s) => document.querySelector(s),
  root = $("#root"),
  modal = $("#dialog");
const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const fmt = (v) => Number(v).toLocaleString("en-IN"),
  date = (v) =>
    v
      ? new Date(v).toLocaleString("en-IN", {
          dateStyle: "medium",
          timeStyle: "short",
        })
      : "—";
const day = (ms) => new Date(ms + 19800000).toISOString().slice(0, 10);
const local = (v) =>
  v
    ? new Date(Date.parse(v) - new Date(v).getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16)
    : "";
const iso = (v) => (v ? new Date(v).toISOString() : null);
const btn = (text, action, cls = "") =>
  '<button type="button" data-do="' +
  action +
  '" class="' +
  cls +
  '">' +
  text +
  "</button>";
const field = (label, name, type = "text", value = "", extra = "") =>
  "<label>" +
  label +
  '<input name="' +
  name +
  '" type="' +
  type +
  '" value="' +
  esc(value) +
  '" ' +
  extra +
  "></label>";
const brand =
  '<div class="brand"><svg width="34" height="34" viewBox="0 0 36 36"><rect width="36" height="36" rx="11" fill="#6745ed"/><path stroke="#fff" stroke-width="2" fill="none" d="M9 14V9h5m8 0h5v5m0 8v5h-5m-8 0H9v-5"/><circle cx="18" cy="18" r="5" fill="#dcff76"/></svg><b>Passport Studio</b></div>';
const fields =
  field(
    "Admin username",
    "username",
    "text",
    "",
    "required autocomplete=username",
  ) +
  field(
    "Password",
    "password",
    "password",
    "",
    "required autocomplete=current-password maxlength=128",
  );
const otp = field(
  "Authenticator or recovery code",
  "code",
  "text",
  "",
  "autocomplete=one-time-code maxlength=20",
);
let csrf,
  screen = "Overview",
  serial = 0,
  rows = [],
  state,
  offset = 0,
  search = "",
  filter = "all",
  sort = "recent",
  start = day(Date.now() - 29 * 86400000),
  end = day(Date.now()),
  period = "30",
  timer,
  expiry;
const pages = [
  "Overview",
  "Analytics",
  "Users",
  "Upload records",
  "Website",
  "Announcements",
  "System health",
  "Security",
];
const icons = [
  "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  "M3 20V4M3 20h18M6 15l5-6 4 3 6-8",
  "M15 21v-2a6 6 0 0 0-12 0v2 M9 4a4 4 0 1 0 .1 0 M16 5a4 4 0 0 1 0 7m1 3q5 0 5 6",
  "M4 3h16v18H4z M4 17l5-5 4 4 3-3 4 4 M15 8h1",
  "M3 4h18v16H3zM3 9h18M9 9v11",
  "M3 9h6l11-5v16l-11-5H3zM6 15l2 6h4l-2-6",
  "M2 12h5l3-8 4 16 3-8h5",
  "M12 3l8 3v6q0 6-8 10-8-4-8-10V6zM9 12l2 2 4-5",
];
function toast(message) {
  const t = $("#toast");
  if (modal.open) {
    let alert = modal.querySelector(".error");
    if (!alert) {
      alert = document.createElement("p");
      alert.className = "error";
      modal.append(alert);
    }
    alert.textContent = message;
    return;
  }
  t.textContent = message;
  t.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (t.hidden = true), 4500);
}
function popup(html) {
  modal.innerHTML = html;
  if (!modal.open) modal.showModal();
}
function lock() {
  clearTimeout(expiry);
  csrf = null;
  serial++;
  rows = [];
  days = [];
  search = "";
  state = null;
  modal.close();
  modal.replaceChildren();
  root.innerHTML =
    '<main class="login"><section class="card">' +
    brand +
    '<p class="over">OWNER ACCESS</p><h1>Unlock console</h1><form id="login">' +
    fields +
    '<div id="setup"></div>' +
    otp +
    '<small>First visit? Leave the code blank to set up your authenticator.</small><button class="primary">Continue →</button></form><a href="/">Back to studio</a></section></main>';
}
function ownerRequired() {
  lock();
  root.innerHTML =
    '<main class="login"><section class="card">' +
    brand +
    '<h1>Owner sign-in required</h1><p role="alert">Your Google session ended or switched accounts. Sign in to the studio with the owner account, then open Admin again.</p>' +
    '<p>If another account is active, sign out of it first. No admin code is needed until you return.</p><a href="/">Open studio →</a></section></main>';
}
async function api(route, data) {
  const r = await fetch("./api/" + route, {
    cache: "no-store",
    method: data ? "POST" : "GET",
    headers: data
      ? { "Content-Type": "application/json", "X-CSRF-Token": csrf || "" }
      : {},
    body: data ? JSON.stringify(data) : undefined,
  });
  const out = await r.json().catch(() => null);
  if (!r.ok || !out) {
    if (r.status === 404) {
      ownerRequired();
      throw Error("Sign in with the owner Google account first.");
    }
    if (csrf && r.status === 401 && (!data || out?.error?.includes("session")))
      login();
    if (r.status === 403 && csrf) {
      login();
      throw Error("The admin session changed. Unlock the console again.");
    }
    throw Error(
      out?.error ||
        "Request failed (HTTP " +
          r.status +
          "). Refresh the console and retry.",
    );
  }
  if (csrf) {
    clearTimeout(expiry);
    expiry = setTimeout(login, 900000);
  }
  return out;
}
function secure(title, route, data, extra = "") {
  popup(
    "<h2>" +
      esc(title) +
      '</h2><p>Verify this change with a fresh code.</p><form id="verify">' +
      extra +
      fields +
      otp +
      '<button class="primary">Confirm change</button>' +
      btn("Cancel", "close") +
      "</form>",
  );
  $("#verify").elements.code.required = true;
  $("#verify").onsubmit = (e) =>
    submit(e, async (values) => {
      await api(route, {
        ...data,
        ...values,
        code: values.code.trim().replace(/\s/g, ""),
      });
      modal.close();
      modal.replaceChildren();
      toast(
        route === "resume"
          ? "Maintenance is off. Visitors can use the studio."
          : "Changes saved",
      );
      if (route === "security") login();
      else await load();
    });
}
async function submit(e, run) {
  e.preventDefault();
  const form = e.currentTarget,
    b = form.querySelector("button:not([type=button])");
  if (b.disabled) return;
  b.disabled = true;
  try {
    await run(Object.fromEntries(new FormData(form)));
  } catch (err) {
    toast(err.message);
    const code = form.elements.code;
    if (code) {
      code.value = "";
      code.focus();
    }
  } finally {
    b.disabled = false;
  }
}
function login() {
  lock();
  $("#login").onsubmit = (e) =>
    submit(e, async (data) => {
      data.code = data.code.trim().replace(/\s/g, "");
      const result = await api("login", data);
      if (result.setup) {
        $("#setup").innerHTML =
          '<p>Scan in Google Authenticator, then enter the six-digit code.</p><img alt="Authenticator setup" width="190" src="' +
          esc(result.qr) +
          '"><code>' +
          esc(result.secret) +
          "</code>";
        $("#login").elements.code.required = true;
        return;
      }
      csrf = result.csrfToken;
      await load();
      if (result.codes)
        popup(
          "<h2>Save your recovery codes</h2><p>Each works once. Store them privately. They will not be shown again.</p><pre>" +
            result.codes.map(esc).join("\n") +
            "</pre>" +
            btn("Saved securely", "close", "primary"),
        );
    });
}
function shell() {
  root.innerHTML =
    "<aside>" +
    brand +
    "<nav>" +
    pages
      .map(
        (p, i) =>
          ([0, 4, 7].includes(i)
            ? "<small>" +
              { 0: "Workspace", 4: "Management", 7: "Account" }[i] +
              "</small>"
            : "") +
          btn(
            '<svg viewBox="0 0 24 24"><path d="' +
              icons[i] +
              '"/></svg><span>' +
              p +
              "</span>",
            "page" + i,
            screen === p ? "on" : "",
          ).replace(
            "<button",
            '<button aria-label="' + p + '" title="' + p + '"',
          ),
      )
      .join("") +
    '</nav><div class="bottom"><a href="/">↗ Open studio</a>' +
    btn("Sign out", "logout") +
    '</div></aside><main class="desk"><header>' +
    btn("☰", "menu") +
    '<span>Owner console</span><div class="grow"></div><span class="badge" id="signal">Checking…</span>' +
    btn("◐ Theme", "theme") +
    btn("↻ Refresh", "refresh") +
    '</header><section id="content"><h1>' +
    screen +
    '</h1><div class="skeleton"></div></section></main>';
}
const select = (name, options, value) =>
  '<select aria-label="' +
  name +
  '" name="' +
  name +
  '">' +
  Object.entries(options)
    .map(
      ([k, v]) =>
        '<option value="' +
        k +
        '" ' +
        (k === value ? "selected" : "") +
        ">" +
        v +
        "</option>",
    )
    .join("") +
  "</select>";
const card = (title, body) =>
  '<section class="card"><h2>' + title + "</h2>" + body + "</section>";
const table = (labels, body) =>
  '<div class="scroll"><table><thead><tr>' +
  labels.map((s) => "<th>" + s + "</th>").join("") +
  "</tr></thead><tbody>" +
  (body || '<tr><td colspan="12">No records for this view.</td></tr>') +
  "</tbody></table></div>";
const td = (...values) =>
  "<tr>" + values.map((v) => "<td>" + v + "</td>").join("") + "</tr>";
const badge = (v, warn = false) =>
  '<span class="badge ' + (warn ? "warn" : "") + '">' + esc(v) + "</span>";
function bars(entries) {
  const max = Math.max(1, ...entries.map((x) => x[1]));
  return entries.length
    ? entries
        .map(
          ([k, n]) =>
            '<div class="bar"><span>' +
            esc(k) +
            "</span><b>" +
            fmt(n) +
            '</b><i style="width:' +
            (100 * n) / max +
            '%"></i></div>',
        )
        .join("")
    : "<p>Waiting for processed photos.</p>";
}
function mix(entries) {
  const total = entries.reduce((sum, x) => sum + x[1], 0);
  if (!total) return bars(entries);
  const palette = [
    "#7654ef",
    "#23ac94",
    "#ffab62",
    "#ef768b",
    "#6287ee",
    "#969baa",
  ];
  let point = 0;
  const slices = entries
    .map(([label, n], i) => {
      const from = point;
      point += (100 * n) / total;
      return palette[i % palette.length] + " " + from + "% " + point + "%";
    })
    .join(",");
  return (
    '<div class="donut" style="background:conic-gradient(' +
    slices +
    ')"><strong>' +
    fmt(total) +
    "<small>Photos</small></strong></div>" +
    entries
      .map(
        ([label, n], i) =>
          '<div class="row legend"><span><i style="background:' +
          palette[i % palette.length] +
          '"></i>' +
          esc(label) +
          "</span><b>" +
          fmt(n) +
          "</b></div>",
      )
      .join("")
  );
}
function chart(days, k) {
  const max = Math.max(1, ...days.map((x) => x[k]));
  const xy = days.map((d, i) => [
    days.length === 1 ? 300 : 10 + (580 * i) / (days.length - 1),
    165 - (150 * d[k]) / max,
  ]);
  const line = xy.map((p) => p.join(",")).join(" ");
  return (
    '<div class="plot"><small>' +
    fmt(max) +
    '</small><svg viewBox="0 0 600 175" role="img" aria-label="' +
    k +
    ' by day"><defs><linearGradient id="fade" x2="0" y2="1"><stop stop-color="#886af6" stop-opacity=".38"/><stop offset="1" stop-color="#886af6" stop-opacity=".02"/></linearGradient></defs>' +
    [15, 65, 115, 165]
      .map((y) => '<path stroke="var(--line)" d="M10 ' + y + 'H590"/>')
      .join("") +
    '<polygon points="10,165 ' +
    line +
    ' 590,165" fill="url(#fade)"/><polyline stroke="var(--accent)" stroke-width="3" stroke-linejoin="round" fill="none" points="' +
    line +
    '"/>' +
    xy
      .map(
        ([x, y], i) =>
          '<circle cx="' +
          x +
          '" cy="' +
          y +
          '" r="' +
          (days.length < 40 ? 4 : 1.7) +
          '" fill="var(--accent)" stroke="transparent" stroke-width="6"><title>' +
          days[i].day +
          " · " +
          fmt(days[i][k]) +
          "</title></circle>",
      )
      .join("") +
    '</svg><div class="row"><small>' +
    start +
    "</small><small>" +
    end +
    "</small></div></div>"
  );
}
let series = "photos",
  days = [];
const metrics = {
  joined: "New users",
  logins: "Sign-ins",
  returning_daily: "Returning sign-ins",
  photos: "Photos",
  exports: "Word files",
  copies: "Copies",
  ai: "AI requests",
  failed: "Failed jobs",
};
function overview(info, recent) {
  const mid = info.daily.length / 2;
  days = info.daily.slice(mid);
  const sum = (key, previous = false) =>
    (previous ? info.daily.slice(0, mid) : days).reduce(
      (n, d) => n + d[key],
      0,
    );
  const success = sum("photos"),
    all = success + sum("failed");
  const stats = [
    ["Registered users", info.total],
    ["Active users", info.active],
    ["Returning", info.returning_users],
    ["Success rate", all ? ((100 * success) / all).toFixed(1) + "%" : "—"],
    ...Object.keys(metrics)
      .filter((k) => k !== "logins" && k !== "returning_daily")
      .map((k) => [metrics[k], sum(k), sum(k, true)]),
  ];
  const group = (fn) => {
    const counts = new Map();
    for (const v of info.segments) {
      const label = fn(v);
      counts.set(label, (counts.get(label) || 0) + v.n);
    }
    return [...counts].sort((a, b) => b[1] - a[1]);
  };
  const sizes = group((v) =>
    v.width ? v.width + " × " + v.height + " mm" : "Unknown",
  );
  const controls =
    '<form class="row" id="period">' +
    select(
      "period",
      {
        1: "Today",
        7: "Last 7 days",
        30: "Last 30 days",
        90: "Last 90 days",
        custom: "Custom",
      },
      period,
    ) +
    '<input aria-label="Start" type="date" required name="start" value="' +
    start +
    '"><input aria-label="End" required type="date" name="end" value="' +
    end +
    '"><button>Apply</button></form>';
  return (
    '<div class="row"><h1>' +
    screen +
    "</h1>" +
    controls +
    '</div><p>India time · Active users signed in, processed a photo or exported a file. Changes compare the previous equal period.</p><div class="metrics">' +
    stats
      .map(
        ([label, n, prev]) =>
          '<section class="card"><small>' +
          label +
          "</small><strong>" +
          (typeof n === "number" ? fmt(n) : n) +
          "</strong>" +
          (prev === undefined
            ? ""
            : "<em>" +
              ((n >= prev ? "+" : "") + fmt(n - prev)) +
              " vs prior</em>") +
          "</section>",
      )
      .join("") +
    '</div><div class="grid">' +
    card(
      "Daily activity",
      select("series", metrics, series) +
        '<div id="trend">' +
        chart(days, series) +
        "</div>",
    ) +
    card(
      "Popular sizes",
      mix(
        sizes.length > 5
          ? [
              ...sizes.slice(0, 5),
              ["Other", sizes.slice(5).reduce((n, x) => n + x[1], 0)],
            ]
          : sizes,
      ),
    ) +
    "</div>" +
    (screen === "Analytics"
      ? '<div class="equal">' +
        card("Device mix", bars(group((v) => v.device || "Legacy"))) +
        card("Processing", bars(group((v) => v.mode))) +
        card(
          "Peak hours · IST",
          bars(group((v) => v.hour + ":00").slice(0, 6)),
        ) +
        "</div>" +
        card(
          "Daily totals",
          table(
            ["Date", ...Object.values(metrics)],
            days
              .slice()
              .reverse()
              .map((d) =>
                td(d.day, ...Object.keys(metrics).map((k) => fmt(d[k]))),
              )
              .join(""),
          ),
        )
      : '<div class="equal">' +
        card(
          "Recent users",
          table(
            ["Name", "Last active"],
            recent[0].data
              .slice(0, 5)
              .map((u) => td(esc(u.name), date(u.active)))
              .join(""),
          ),
        ) +
        card(
          "Recent activity",
          table(
            ["Type", "Status", "Time"],
            recent[1].data
              .slice(0, 5)
              .map((a) =>
                td(
                  esc(a.mode),
                  badge(a.status, a.status === "failed"),
                  date(a.created_at),
                ),
              )
              .join(""),
          ),
        ) +
        "</div>") +
    "<p>Processing and exports are browser-reported. Historical totals include available records only.</p>"
  );
}

function records(result) {
  rows = result.data;
  const users = screen === "Users";
  const toolbar =
    '<form id="search" class="row"><input placeholder="Search name or email" aria-label="Search" name="search" value="' +
    esc(search) +
    '">' +
    select(
      "filter",
      users
        ? { all: "All users", enabled: "Enabled", blocked: "Blocked" }
        : {
            all: "All records",
            completed: "Completed",
            failed: "Failed",
            exported: "Exports",
          },
      filter,
    ) +
    (users
      ? select(
          "sort",
          {
            recent: "Latest activity",
            photos: "Most photos",
            name: "Name",
            newest: "Newest",
          },
          sort,
        )
      : "") +
    "<button>Search</button>" +
    (users ? btn("Export CSV", "csv") : "") +
    "</form>";
  const items = rows
    .map((r, i) =>
      users
        ? td(
            btn(esc(r.name), "detail" + i, "link") +
              "<small>" +
              esc(r.email) +
              "</small>",
            date(r.created_at),
            date(r.active),
            fmt(r.photos),
            fmt(r.exports),
            badge(
              r.owner ? "Owner" : r.blocked ? "Blocked" : "Enabled",
              r.blocked,
            ),
          )
        : td(
            btn(esc(r.id.slice(0, 9)), "detail" + i, "link"),
            esc(r.name || "Legacy"),
            date(r.created_at),
            esc(r.mode),
            r.width ? Number(r.width) + " × " + Number(r.height) : "—",
            r.copies || "—",
            badge(r.status, r.status === "failed"),
          ),
    )
    .join("");
  return (
    "<h1>" +
    screen +
    "</h1>" +
    card(
      "Directory",
      toolbar +
        table(
          users
            ? ["User", "Joined", "Last active", "Photos", "Exports", "Status"]
            : [
                "Record",
                "User",
                "Time",
                "Mode",
                "Size · mm",
                "Copies",
                "Status",
              ],
          items,
        ) +
        '<div class="row"><small>' +
        fmt(rows[0]?.total || 0) +
        " records · Page " +
        (offset / 30 + 1) +
        "</small><div>" +
        (offset ? btn("Previous", "prev") : "") +
        (offset + 30 < Number(rows[0]?.total) ? btn("Next", "next") : "") +
        "</div></div>",
    )
  );
}
function detail(i) {
  const r = rows[i];
  if (screen === "Users") {
    let pic = "";
    try {
      const u = new URL(r.picture);
      if (
        u.protocol === "https:" &&
        /^lh[0-9]+\.googleusercontent\.com$/.test(u.hostname)
      )
        pic =
          '<img width="52" height="52" referrerpolicy="no-referrer" src="' +
          esc(u.href) +
          '" alt="">';
    } catch {}
    popup(
      pic +
        "<h2>" +
        esc(r.name) +
        "</h2><p>" +
        esc(r.email) +
        "</p>" +
        table(
          ["Activity", "Value"],
          td("Joined", date(r.created_at)) +
            td("Last login", date(r.last_login_at)) +
            td("Sign-ins", fmt(r.login_count)) +
            td("Photos", fmt(r.photos)) +
            td("Exports", fmt(r.exports)),
        ) +
        (r.owner
          ? badge("Owner")
          : btn(
              r.blocked ? "Unblock" : "Block",
              (r.blocked ? "unblock" : "block") + i,
              "danger",
            ) + btn("Force sign-out", "force" + i)) +
        btn("Close", "close"),
    );
    return;
  }
  popup(
    "<h2>Record details</h2>" +
      table(
        ["Field", "Value"],
        Object.entries(r)
          .filter(([k]) => !["total", "google_sub"].includes(k))
          .map(([k, v]) => td(esc(k), esc(v ?? "—")))
          .join(""),
      ) +
      btn("Close", "close"),
  );
}
async function csv() {
  let all = [];
  for (let i = 0; i < 1000000; i += 30) {
    const page = await api("users?" + query(i));
    all.push(...page.data);
    if (page.data.length < 30 || all.length >= +page.data[0].total) break;
  }
  const quote = (v) =>
    '"' +
    String(v ?? "")
      .replace(/^[\s]*[=+@-]/, "'$&")
      .replaceAll('"', '""') +
    '"';
  const link = document.createElement("a");
  const content = [
    "Name,Email,Joined,Active,Photos,Exports,Blocked",
    ...all.map((r) =>
      [r.name, r.email, r.created_at, r.active, r.photos, r.exports, r.blocked]
        .map(quote)
        .join(","),
    ),
  ].join("\r\n");
  link.href = URL.createObjectURL(
    new Blob([content], { type: "text/csv;charset=utf-8" }),
  );
  link.download = "studio-users.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
const check = (label, name, value) =>
  '<label class="row check">' +
  label +
  '<input type="checkbox" name="' +
  name +
  '" ' +
  (value ? "checked" : "") +
  "></label>";
const toggles = {
  registration: "Allow new registrations",
  ai: "Gemini enhancements",
  background: "Replace backgrounds",
  clarity: "Auto clarity",
  custom: "Custom photo sizes",
  download: "Word downloads",
};
const limits = {
  maxMB: ["Upload limit · MB", 15],
  maxCopies: ["Copies per sheet order", 80],
  dailyAI: ["Daily AI requests per user", 100],
};
function settings(data) {
  state = data;
  const c =
    data.phase === "expired"
      ? { ...data.controls, start: null, end: null }
      : data.controls;
  const schedule = (a, b) =>
    field("Start · local time", "start", "datetime-local", local(a)) +
    field("End · local time", "end", "datetime-local", local(b));
  if (screen === "Announcements")
    return (
      '<h1>Announcements</h1><div class="equal">' +
      card(
        "Compose",
        '<form id="announce">' +
          select(
            "kind",
            {
              Update: "Update",
              Warning: "Warning",
              "New feature": "New feature",
            },
            "Update",
          ) +
          '<textarea required name="message" maxlength="360" placeholder="Message to studio visitors"></textarea>' +
          schedule(null, null) +
          check("Allow dismissal", "dismissible", true) +
          btn("Preview", "preview") +
          '<button class="primary">Publish</button></form>',
      ) +
      card(
        "Publishing history",
        data.announcements
          .map(
            (a) =>
              "<article>" +
              badge(
                !a.published
                  ? "Withdrawn"
                  : Date.parse(a.starts) > Date.now()
                    ? "Scheduled"
                    : Date.parse(a.ends) < Date.now()
                      ? "Expired"
                      : a.kind,
              ) +
              "<p>" +
              esc(a.message) +
              "</p><small>" +
              date(a.starts) +
              " → " +
              date(a.ends) +
              "</small>" +
              (a.published ? btn("Withdraw", "withdraw" + a.id) : "") +
              "</article>",
          )
          .join("") || "<p>No announcements yet.</p>",
      ) +
      "</div>"
    );
  return (
    '<h1>Website controls</h1><form id="settings"><div class="equal">' +
    card(
      "Maintenance",
      check(
        "Enable maintenance",
        "maintenance",
        data.maintenance && data.phase !== "expired",
      ) +
        (data.maintenance
          ? btn(
              data.phase === "scheduled"
                ? "Cancel scheduled maintenance"
                : data.phase === "expired"
                  ? "Clear expired schedule"
                  : "Bring site online now",
              "resume",
              "primary",
            )
          : "") +
        '<p>For manual maintenance leave both dates empty. The owner keeps access. Switch off to clear the schedule. Times are local.</p><label>Maintenance message or public notice<textarea name="message" maxlength="500">' +
        esc(data.phase === "expired" ? "" : data.message) +
        "</textarea></label>" +
        schedule(c.start, c.end) +
        btn("Preview", "preview"),
    ) +
    card(
      "Studio features",
      Object.entries(toggles)
        .map(([k, label]) => check(label, k, c[k]))
        .join(""),
    ) +
    "</div>" +
    card(
      "Usage limits",
      '<div class="limits">' +
        Object.entries(limits)
          .map(([k, [label, max]]) =>
            field(
              label,
              k,
              "number",
              c[k],
              'required min="1" max="' + max + '"',
            ),
          )
          .join("") +
        "</div>",
    ) +
    '<button class="primary">Save website settings</button></form>'
  );
}
function security(s) {
  return (
    '<h1>Security</h1><div class="equal">' +
    card(
      "Owner protection",
      badge("Authenticator enabled") +
        "<p>" +
        s.remaining +
        " recovery codes remaining. Admin access expires after 15 minutes of inactivity or 8 hours total.</p>" +
        btn("Change password", "password") +
        btn("Reset authenticator", "reset", "danger"),
    ) +
    card(
      "Admin sessions",
      table(
        ["Device", "Last activity"],
        s.sessions
          .map((x) =>
            td(
              esc(x.device) + (x.current ? " · This device" : ""),
              date(x.last_seen),
            ),
          )
          .join(""),
      ) + btn("Sign out everywhere", "revoke", "danger"),
    ) +
    "</div>" +
    card(
      "Security history",
      table(
        ["When", "Event", "Target"],
        s.history
          .map((h) =>
            td(date(h.created_at), esc(h.action), esc(h.target || "—")),
          )
          .join(""),
      ),
    )
  );
}
function health(s) {
  return (
    "<h1>System health</h1>" +
    card(
      "Service checks",
      table(
        ["Service", "Status"],
        td("Website", badge("Online")) +
          td("Backend", badge("Responding")) +
          td("Neon PostgreSQL", badge(s.databaseMs + " ms")) +
          td(
            "Google Sign-In",
            badge(s.google ? "Configured" : "Missing", !s.google),
          ) +
          td(
            "Gemini",
            badge(s.gemini ? "Configured" : "Unavailable", !s.gemini),
          ) +
          td(
            "Local models",
            badge(s.models ? "Files present" : "Missing", !s.models),
          ),
      ) +
        card(
          "Failed jobs · Last 24 hours",
          s.failures.length
            ? table(
                ["Mode", "Count", "Latest"],
                s.failures
                  .map((r) => td(esc(r.mode), fmt(r.failures), date(r.latest)))
                  .join(""),
              )
            : "<p>No reported failures.</p>",
        ) +
        "<p>Checked " +
        date(s.checked) +
        ". Configuration checks do not send photos or run paid requests.</p>",
    )
  );
}
function query(at = offset) {
  return new URLSearchParams({ search, state: filter, offset: at, sort });
}
async function load() {
  const id = ++serial;
  shell();
  try {
    const status = await api("site-state");
    if (id !== serial) return;
    const live = status.phase === "active";
    $("#signal").textContent = live
      ? "Maintenance"
      : status.phase === "scheduled"
        ? "Scheduled"
        : "Studio online";
    $("#signal").classList.toggle("warn", live);
    let build;
    if (screen === "Overview" || screen === "Analytics") {
      const [info, ...recent] = await Promise.all([
        api("overview?" + new URLSearchParams({ start, end })),
        ...(screen === "Overview" ? [api("users"), api("uploads")] : []),
      ]);
      build = () => overview(info, recent);
    } else if (screen === "Users" || screen === "Upload records") {
      const result = await api(
        (screen === "Users" ? "users?" : "uploads?") + query(),
      );
      build = () => records(result);
    } else if (screen === "Security" || screen === "System health") {
      const isSecure = screen === "Security",
        result = await api(isSecure ? "security" : "health");
      build = () => (isSecure ? security(result) : health(result));
    } else build = () => settings(status);
    if (id !== serial) return;
    $("#content").innerHTML = build();
    wire();
    if (matchMedia("(prefers-reduced-motion: no-preference)").matches) {
      const items = [...document.querySelectorAll(".metrics strong")]
        .filter((t) => !/[—%]/.test(t.textContent))
        .map((t) => [t, Number(t.textContent.replaceAll(",", ""))]);
      if (items.length) {
        const t0 = performance.now();
        requestAnimationFrame(function tick(now) {
          if (id !== serial) return;
          const p = Math.min(1, Math.max(0, (now - t0) / 360));
          for (const [t, n] of items)
            t.textContent = fmt(Math.round(n * (1 - (1 - p) ** 3)));
          if (p < 1) requestAnimationFrame(tick);
        });
      }
    }
  } catch (e) {
    if (id === serial && $("#content"))
      $("#content").innerHTML = card(
        "Unable to load",
        esc(e.message) + btn("Retry", "refresh"),
      );
    else toast(e.message);
  }
}

function wire() {
  if ($("#period")) {
    const f = $("#period");
    f.elements.period.onchange = () => {
      const v = f.elements.period.value;
      if (v !== "custom") {
        f.elements.end.value = day(Date.now());
        f.elements.start.value = day(Date.now() - (Number(v) - 1) * 86400000);
      }
    };
    for (const key of ["start", "end"])
      f.elements[key].onchange = () => (f.elements.period.value = "custom");
    f.onsubmit = (e) =>
      submit(e, (v) => {
        if (
          v.start > v.end ||
          Date.parse(v.end) - Date.parse(v.start) > 365 * 86400000
        )
          throw Error("Choose 1 to 366 days.");
        period = v.period;
        start = v.start;
        end = v.end;
        return load();
      });
    $("select[name=series]").onchange = (e) => {
      $("#trend").innerHTML = chart(days, (series = e.target.value));
    };
  }
  if ($("#search"))
    $("#search").onsubmit = (e) =>
      submit(e, (v) => {
        search = v.search;
        filter = v.filter;
        sort = v.sort || "recent";
        offset = 0;
        return load();
      });
  if ($("#settings")) {
    const form = $("#settings"),
      toggle = form.elements.maintenance;
    const dates = () => {
      form.elements.start.disabled = form.elements.end.disabled =
        !toggle.checked;
    };
    toggle.onchange = dates;
    dates();
    $("#settings").onsubmit = (e) =>
      submit(e, (v) => {
        const controls = { start: iso(v.start), end: iso(v.end) };
        if (
          controls.end &&
          (Date.parse(controls.end) <= Date.now() ||
            (controls.start && controls.end <= controls.start))
        )
          throw Error(
            "End time must be in the future and after the start time.",
          );
        for (const k in toggles) controls[k] = !!v[k];
        for (const k in limits) controls[k] = Number(v[k]);
        secure("Save website controls?", "site-state", {
          updatedAt: state.updatedAt,
          maintenance: !!v.maintenance,
          message: v.message,
          controls,
        });
      });
  }
  if ($("#announce"))
    $("#announce").onsubmit = (e) =>
      submit(e, (v) =>
        secure("Publish announcement?", "announcements", {
          kind: v.kind,
          message: v.message,
          starts: iso(v.start) || new Date().toISOString(),
          ends: iso(v.end),
          dismissible: !!v.dismissible,
        }),
      );
}
document.addEventListener("click", async (e) => {
  const action = e.target.closest("[data-do]")?.dataset.do;
  if (!action) return;
  const i = Number(action.match(/\d+$/)?.[0]);
  try {
    if (action === "resume")
      secure(
        "End maintenance and clear its message and schedule?",
        "resume",
        {},
      );
    else if (action.startsWith("page")) {
      screen = pages[i];
      filter = "all";
      offset = 0;
      search = "";
      document.body.classList.remove("open");
      await load();
    } else if (action === "theme") {
      document.body.classList.toggle("dark");
      localStorage.studioTheme = document.body.classList.contains("dark")
        ? "dark"
        : "light";
    } else if (action === "menu")
      document.body.classList.toggle(innerWidth < 900 ? "open" : "compact");
    else if (action === "logout") {
      await api("logout", {});
      login();
    } else if (action === "refresh") await load();
    else if (action === "close") {
      modal.close();
      modal.replaceChildren();
    } else if (action === "csv") await csv();
    else if (action === "prev" || action === "next") {
      offset += action === "next" ? 30 : -30;
      await load();
    } else if (action.startsWith("detail")) detail(i);
    else if (/^(block|unblock|force)/.test(action)) {
      const op = action.replace(/\d/g, "").replace("force", "revoke");
      secure(
        (op === "revoke" ? "Sign out" : op) + " " + rows[i].email + "?",
        "users",
        { id: rows[i].id, action: op },
      );
    } else if (action === "preview") {
      const v = new FormData($("#settings") || $("#announce"));
      popup(
        "<h2>" +
          esc(
            v.get("kind") ||
              (v.get("maintenance") ? "Back soon" : "Studio notice"),
          ) +
          "</h2><p>" +
          esc(v.get("message") || "Passport Studio") +
          "</p>" +
          btn("Close", "close"),
      );
    } else if (action.startsWith("withdraw"))
      secure("Withdraw announcement?", "announcements", {
        id: action.slice(8),
      });
    else if (["reset", "password", "revoke"].includes(action))
      secure(
        {
          reset: "Reset authenticator and sign out?",
          password: "Change password and sign out?",
          revoke: "End all admin sessions?",
        }[action],
        "security",
        { action },
        action === "password"
          ? field(
              "New password",
              "newPassword",
              "password",
              "",
              "required minlength=14 maxlength=128 autocomplete=new-password",
            )
          : "",
      );
  } catch (err) {
    toast(err.message);
  }
});
modal.addEventListener("close", () => modal.replaceChildren());
// A Google sign-out or account change in a second tab invalidates this console.
document.addEventListener("visibilitychange", async () => {
  if (document.hidden || !csrf) return;
  const previous = csrf;
  try {
    const session = await api("session");
    if (previous === csrf && session.csrfToken !== previous) {
      login();
      toast("Admin session changed. Unlock again.");
    }
  } catch (error) {
    if (csrf) toast(error.message);
  }
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
try {
  if (localStorage.studioTheme === "dark") document.body.classList.add("dark");
} catch {}
api("session")
  .then((s) => {
    csrf = s.csrfToken;
    load();
  })
  .catch((error) => {
    if ($("#root .login")) return;
    login();
    if (!error.message.includes("session required")) toast(error.message);
  });
