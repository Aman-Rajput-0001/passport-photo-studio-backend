const nodeService = document.body.dataset.service === "node";
const B = (s, a, c = "") =>
    '<button type="button" class="' +
    c +
    '" data-action="' +
    a +
    '">' +
    s +
    "</button>",
  go = (s, i, c = "") => B(s, "step:" + i, c),
  row = (a, b, c = "") => '<div class="row ' + c + '">' + a + b + "</div>",
  hint = (s) => "<small>" + s + "</small>",
  title = (a, b) =>
    '<div class="intro"><h1>' + a + "</h1><p>" + b + "</p></div>",
  toggle = (k) =>
    B("", "toggle", switchValue(k) ? "switch on" : "switch").replace(
      "<button",
      '<button role="switch" aria-checked="' +
        switchValue(k) +
        '" aria-label="' +
        k +
        '" name="' +
        k +
        '"',
    ),
  mainBtn = (s, i) => go(s, i, "primary wide");
const logo =
  '<div class="brand"><svg viewBox="0 0 40 40"><rect width="40" height="40" rx="12" fill="#5936e9"/><path stroke="white" stroke-width="3" fill="none" d="M9 16V9H16M24 9H31V16M31 24V31H24M16 31H9V24"/><circle cx="20" cy="20" r="6" fill="#dbff67"/></svg>Passport Studio</div>';
function photo(style = "", sample = false) {
  return (
    '<svg class="photo" viewBox="0 0 240 308" preserveAspectRatio="xMidYMid slice" style="background:' +
    "#ffbc99" +
    ";" +
    style +
    '"><use href="#person"/></svg>'
  );
}
const topbar = document.getElementById("topbar"),
  app = document.getElementById("app"),
  notice = document.getElementById("notice");
const footer =
  '<footer>Passport Studio　·　By Aman Singh　·　<a href="/vision/notice.txt" target="_blank" rel="noopener">Local tools</a></footer>';
function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
function notify(text) {
  notice.textContent = text;
  notice.hidden = !text;
  if (text) window.scrollTo(0, 0);
}
async function api(path, data, headers = {}, signal, base = "/api/") {
  const file = data instanceof FormData;
  const response = await fetch(base + path, {
    method: data ? "POST" : "GET",
    cache: "no-store",
    headers: {
      ...headers,
      ...(data && !file ? { "Content-Type": "application/json" } : {}),
    },
    body: file ? data : JSON.stringify(data),
    signal,
  });
  if (file && response.ok) return response.blob();
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    let detail = result?.detail ?? result?.error;
    const error = new Error(
      typeof detail == "string"
        ? detail
        : Array.isArray(detail)
          ? detail[0].msg
          : "Request failed (" + response.status + "). Please try again.",
    );
    error.status = response.status;
    throw error;
  }
  return result;
}
function authView(mode) {
  const admin = mode === 10,
    signup = mode === 1;
  return (
    '<div class="layout auth"><div class="stage"><span class="micro">Passport Studio　/　' +
    (admin ? "Admin" : "Photo desk") +
    '</span><div class="art"><div class="frame">' +
    photo() +
    '<span class="pill tag">A4 ✦</span></div></div><h2>One portrait. A full sheet.</h2></div><form id="login" class="panel stack"><h1>' +
    (admin ? "Admin sign in" : signup ? "Create account" : "Welcome back.") +
    "</h1>" +
    (admin ? "" : '<div id="google"></div>') +
    (signup
      ? '<label>Full name<input name="name" required minlength="2" maxlength="60" autocomplete="name"></label>'
      : "") +
    "<label>" +
    (admin
      ? 'Username<input name="username"'
      : 'Email address<input type="email" name="email"') +
    ' required autocomplete="username"></label><label>Password<input type="password" name="password" required autocomplete="' +
    (signup ? "new" : "current") +
    '-password" ' +
    (signup ? 'minlength="6" maxlength="128"' : "") +
    '></label><button class="primary">' +
    (signup ? "Create account" : "Sign in　→") +
    "</button>" +
    (admin
      ? ""
      : go(
          signup ? "Already registered? Sign in" : "New here? Create account",
          signup ? 0 : 1,
          "flat purple",
        )) +
    "</form></div>"
  );
}
function hero(icon, t, s, buttons) {
  return (
    '<div class="single panel stack hero"><div><span class="big">' +
    icon +
    "</span></div><h1>" +
    esc(t) +
    "</h1><p>" +
    esc(s) +
    "</p>" +
    buttons +
    "</div>"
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

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (!button || button.disabled) return;
  const [action, param] = button.dataset.action.split(":");
  if (action === "step") show(Number(param));
  else if (action === "toggle") flip(button.name);
  else if (Object.hasOwn(actions, action)) actions[action](button, param);
});
