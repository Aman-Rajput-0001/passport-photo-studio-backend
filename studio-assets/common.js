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
function photo() {
  return '<svg class="photo" viewBox="0 0 240 308" preserveAspectRatio="xMidYMid slice" style="background:#ffbc99"><use href="#person"/></svg>';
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
  if (file && response.ok)
    return {
      blob: await response.blob(),
      processing: response.headers.get("X-Studio-Result"),
    };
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
document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (!button || button.disabled) return;
  const [action, param] = button.dataset.action.split(":");
  if (action === "step") show(Number(param));
  else if (action === "toggle") flip(button.name);
  else if (Object.hasOwn(actions, action)) actions[action](button, param);
});
