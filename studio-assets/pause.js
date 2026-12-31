"use strict";
const page = document.getElementById("app");
page.innerHTML =
  '<section class="single panel stack hero"><span class="big">✳</span><h1>Back soon.</h1><p></p><strong></strong><small role="status"></small><button class="primary">Check again</button><button type="button" class="flat" id="signout">Sign out to switch Google accounts</button></section>';
const button = page.querySelector("button"),
  statusText = page.querySelector("small"),
  timer = page.querySelector("strong");
let until = 0,
  next;
function tick() {
  if (!until) return;
  const seconds = Math.max(0, Math.ceil((until - Date.now()) / 1000));
  timer.textContent = seconds
    ? "Scheduled return in " +
      Math.floor(seconds / 3600) +
      "h " +
      Math.floor((seconds / 60) % 60) +
      "m " +
      (seconds % 60) +
      "s"
    : "Checking availability…";
  if (!seconds) {
    until = 0;
    refresh();
  }
}
async function refresh() {
  if (button.disabled) return;
  clearTimeout(next);
  button.disabled = true;
  try {
    const response = await fetch("/api/status", {
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (response.status === 401) return location.reload();
    if (!response.ok) throw Error();
    const state = await response.json();
    if (state.maintenance === false) return location.reload();
    if (state.maintenance !== true) throw Error();
    page.querySelector("p").textContent =
      state.message || "Passport Studio is under maintenance.";
    statusText.textContent = "This page will reopen automatically.";
    until = Date.parse(state.controls?.end) || 0;
    timer.textContent = "";
    tick();
  } catch {
    statusText.textContent = "Connection interrupted. Retrying automatically.";
  } finally {
    button.disabled = false;
    next = setTimeout(refresh, document.hidden ? 30000 : 5000);
  }
}
button.onclick = refresh;
const signout = document.getElementById("signout");
signout.onclick = async () => {
  signout.disabled = true;
  try {
    const response = await fetch("/api/auth/logout", {
      method: "POST",
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error();
    location.replace("/");
  } catch {
    signout.disabled = false;
    statusText.textContent =
      "Could not sign out. Check your connection and retry.";
  }
};
window.addEventListener("online", refresh);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refresh();
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) refresh();
});
setInterval(tick, 1000);
refresh();
