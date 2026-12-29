"use strict";
const page = document.getElementById("app");
async function refresh() {
  try {
    const response = await fetch("/api/status", { cache: "no-store" });
    if (response.status === 401) return location.reload();
    if (!response.ok) throw Error();
    const state = await response.json();
    if (!state.maintenance) return location.reload();
    page.innerHTML =
      '<section class="single panel hero"><span class="big">✳</span><h1>Back soon.</h1><p></p><strong></strong></section>';
    page.querySelector("p").textContent =
      state.message || "Passport Studio is under maintenance.";
    const tick = () => {
      if (state.controls.end) {
        const seconds = Math.max(
          0,
          Math.ceil((Date.parse(state.controls.end) - Date.now()) / 1000),
        );
        page.querySelector("strong").textContent =
          "Scheduled return in " +
          Math.floor(seconds / 3600) +
          "h " +
          Math.floor((seconds / 60) % 60) +
          "m " +
          (seconds % 60) +
          "s";
      }
    };
    clearInterval(window.countdown);
    tick();
    if (state.controls.end) window.countdown = setInterval(tick, 1000);
  } catch {
    page.textContent = "Studio unavailable. Retrying shortly.";
  }
}
refresh();
setInterval(refresh, 15000);
