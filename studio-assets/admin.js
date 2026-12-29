function authView() {
  return (
    '<div class="layout auth"><div class="stage"><span class="micro">Passport Studio　/　Admin</span><div class="art"><div class="frame">' +
    photo() +
    '<span class="pill tag">A4 ✦</span></div></div><h2>One portrait. A full sheet.</h2></div>' +
    '<form id="login" class="panel stack"><h1>Admin sign in</h1>' +
    '<label>Username<input name="username" required autocomplete="username"></label>' +
    '<label>Password<input type="password" name="password" required autocomplete="current-password"></label>' +
    '<button class="primary">Sign in　→</button></form></div>'
  );
}
function bindLogin(handler) {
  const form = document.getElementById("login");
  form.onsubmit = async (event) => {
    event.preventDefault();
    const button = event.submitter || form.querySelector(".primary");
    button.disabled = true;
    try {
      await handler(Object.fromEntries(new FormData(form)));
    } catch (e) {
      notify(e.message);
    } finally {
      button.disabled = false;
    }
  };
}

let n = 10,
  token = nodeService ? null : sessionStorage.getItem("studio_admin"),
  uploads = [],
  logs = [],
  maintenance = false,
  message = "",
  pending = false;
const labels = ["Overview", "Upload records", "Request logs", "Website status"];
const adminBase = location.pathname.replace(/\/+$/, "") + "/api/";
function request(path, data) {
  if (nodeService) {
    const headers = data && token ? { "X-CSRF-Token": token } : {};
    return api(path, data, headers, undefined, adminBase);
  }
  return api(
    "admin/" + path,
    data,
    token ? { Authorization: "Bearer " + token } : {},
  );
}
function switchValue() {
  return maintenance;
}
function flip() {
  maintenance = !maintenance;
  render();
}
function show(i) {
  n = i;
  notify("");
  if (i === 10) render();
  else refresh();
}
async function login(data) {
  const result = await request("login", data);
  token = nodeService ? result.csrfToken : result.token;
  if (!nodeService) sessionStorage.setItem("studio_admin", token);
  show(11);
}
async function logout() {
  try {
    await request("logout", {});
  } catch {}
  token = null;
  sessionStorage.removeItem("studio_admin");
  uploads = [];
  logs = [];
  show(10);
}
function failed(e) {
  if (e.status === 401) {
    sessionStorage.removeItem("studio_admin");
    token = null;
    show(10);
  }
  notify(e.message);
}
async function refresh() {
  if (pending || !token) return;
  pending = true;
  try {
    const [records, requests, state] = await Promise.all([
      request("uploads?limit=200"),
      request("logs"),
      request("site-state"),
    ]);
    if (!token) return;
    uploads = nodeService
      ? records.uploads.map((row) => ({
          created: row.created_at,
          name: row.original_name,
          type: row.mime_type,
          original: row.original_bytes,
          processed: row.processed_bytes,
          status: row.status,
        }))
      : records.uploads;
    logs = requests.logs;
    maintenance = state.maintenance;
    message = state.message;
    render();
  } catch (e) {
    failed(e);
  } finally {
    pending = false;
  }
}
async function save(button) {
  button.disabled = true;
  try {
    await request("site-state", { message, maintenance });
    notify("Website status saved.");
  } catch (e) {
    failed(e);
  } finally {
    button.disabled = false;
  }
}
function render() {
  topbar.innerHTML = logo + (n === 10 ? "" : B("Sign out", "logout", "flat"));
  if (n === 10) {
    app.innerHTML = authView();
    bindLogin(login);
    return;
  }
  const tabs =
    '<div class="steps admin-tabs scroll">' +
    labels
      .map((label, i) => go(label, i + 11, n === i + 11 ? "on" : ""))
      .join("") +
    "</div>";
  const overview =
    n === 11
      ? '<div class="duo" style="margin-bottom:20px">' +
        go(
          "Website · " + (maintenance ? "Maintenance" : "Online") + " →",
          14,
          "selected",
        ) +
        go(
          uploads.length +
            " recent uploads · " +
            uploads.filter((u) => u.status === "failed").length +
            " failed →",
          12,
        ) +
        "</div>"
      : "";
  const records = n !== 13;
  const headings = records
    ? ["Created", "Name", "Type", "Original bytes", "Processed bytes", "Status"]
    : ["Time", "Method", "Path", "Status", "Duration", "IP"];
  const rows = records
    ? uploads.map((u) => [
        new Date(u.created).toLocaleString(),
        u.name,
        u.type,
        u.original,
        u.processed,
        u.status,
      ])
    : logs.map((r) => [
        new Date(r.time).toLocaleString(),
        r.method,
        r.path,
        r.status,
        (r.ms ?? r.durationMs) + " ms",
        r.ip,
      ]);
  const table =
    row("<h2>" + labels[records ? 1 : 2] + "</h2>", B("Refresh", "refresh")) +
    '<div class="scroll"><table><thead><tr>' +
    headings.map((v) => "<th>" + v + "</th>").join("") +
    "</tr></thead><tbody>" +
    rows
      .slice(0, n === 11 ? 5 : 200)
      .map(
        (r) =>
          "<tr>" +
          r.map((v) => "<td>" + esc(v ?? "—") + "</td>").join("") +
          "</tr>",
      )
      .join("") +
    "</tbody></table></div>" +
    (rows.length ? "" : hint("No records yet."));
  const status =
    row(
      "<b>Maintenance mode</b>" +
        hint("Temporarily pause access for visitors."),
      toggle("maintenance"),
    ) +
    '<label>Visitor message<textarea maxlength=500 rows=4 data-message placeholder="Tell visitors when to return">' +
    esc(message) +
    "</textarea></label>" +
    hint("When online, the message appears as a banner. ") +
    B("Preview maintenance screen", "previewStatus") +
    B("Save status", "save", "primary wide");
  app.innerHTML =
    title(
      labels[n - 11],
      "Admin workspace · Standard local edits are not uploaded or recorded.",
    ) +
    tabs +
    overview +
    '<div class="panel stack">' +
    (n === 14 ? status : table) +
    "</div>" +
    footer;
}
function previewStatus() {
  app.innerHTML = hero(
    "✳",
    "Back soon.",
    message || "The studio is undergoing maintenance.",
    B("Back to settings", "render"),
  );
}
const actions = { logout, previewStatus, refresh, render, save };
app.addEventListener("input", ({ target }) => {
  if (target.matches("[data-message]")) message = target.value;
});
if (nodeService) {
  request("session")
    .then((session) => {
      token = session.csrfToken;
      show(11);
    })
    .catch(() => render());
} else if (token) show(11);
else render();
setInterval(() => {
  if (n === 13 && !document.hidden) refresh();
}, 10000);
