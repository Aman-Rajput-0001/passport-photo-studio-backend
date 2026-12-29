const errorBox = document.getElementById("notice");
function fail(text) {
  errorBox.hidden = false;
  errorBox.textContent = text;
}
async function login({ credential }) {
  try {
    const r = await fetch("/api/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credential }),
    });
    if (r.status === 403)
      return fail(
        "Account restricted or registration closed. Contact the studio owner.",
      );
    if (!r.ok) throw Error();
    location.reload();
  } catch {
    fail("Sign-in failed. Reload this page and try again.");
  }
}
async function init() {
  const r = await fetch("/api/auth/config", { cache: "no-store" });
  if (!r.ok) return fail("Google Sign-In is not configured yet.");
  const { clientId, nonce } = await r.json();
  const script = document.createElement("script");
  script.src = "https://accounts.google.com/gsi/client";
  script.onerror = () =>
    fail("Google could not load. Check your connection and reload.");
  script.onload = () => {
    google.accounts.id.initialize({
      client_id: clientId,
      nonce,
      callback: login,
      auto_select: false,
    });
    google.accounts.id.renderButton(document.getElementById("google"), {
      theme: "outline",
      size: "large",
      shape: "pill",
      text: "signin_with",
    });
  };
  document.head.append(script);
}
init().catch(() => fail("Could not load sign-in. Reload to retry."));
