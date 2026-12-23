import type { ConsentDescription } from "@cloudflare/workers-oauth-provider";

// The app chooses its own name, so it is untrusted.
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

export function consentPage(app: ConsentDescription, handle: string) {
  const name = escapeHtml(app.clientName);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Connect ${name}</title>
<style>
  :root { color-scheme: light dark }
  body { font: 1rem/1.5 system-ui, sans-serif; max-width: 32rem; margin: 3rem auto; padding: 0 1rem }
  button { font: inherit; padding: .5rem 1rem; margin-right: .5rem }
</style>
</head>
<body>
<main>
<h1>Connect ${name} to your notes?</h1>
<p>It will be able to read, change and delete all of them.</p>
<p>App published by <strong>${escapeHtml(app.clientDomain ?? "an unknown publisher")}</strong>.
Access will be sent to <strong>${escapeHtml(app.redirectHost)}</strong>${app.redirectIsLoopback ? ", an app on this computer" : ""}.</p>
<p><strong>Continue only if you just started this from that app.</strong> Next, GitHub confirms that it is you.</p>
<form method="post">
<input type="hidden" name="handle" value="${escapeHtml(handle)}">
<button name="decision" value="approve">Continue with GitHub</button>
<button name="decision" value="deny">Cancel</button>
</form>
</main>
</body>
</html>`;
}
