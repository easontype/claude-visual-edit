# CSP Rules — Pitfalls When Developing This Extension

> **Historical note (v0.2+):** as of v0.2 this project no longer uses a Chrome
> extension — the overlay is injected via a plain `<script src="http://127.0.0.1:48820/overlay.js">`
> tag (or a bookmarklet), served directly by `server.py`. No `eval()`, no MAIN-world
> content script, no extension CSP layer. The extension/eval pitfalls documented below
> are no longer applicable to the current architecture; this file is kept as a pitfall
> reference for anyone building a similar browser-injection tool.

## Root Cause

Browsers enforce Content Security Policy (CSP) at two independent layers:

| Layer | CSP Source | Scope |
|---|---|---|
| **Page CSP** | Target site's HTTP headers | How scripts execute inside the page |
| **Extension CSP** | Chrome MV3 built-in rules | Extension's own HTML pages (popup, options, etc.) |

This file documents every CSP pitfall hit during development.

---

## Pitfall 1: No inline scripts in popup.html

**Error:**
```
Executing inline script violates the following Content Security Policy directive 'script-src 'self''
```

**Reason:** Chrome MV3 popup pages default to `script-src 'self'` — no inline `<script>` tags allowed.

**Never do this:**
```html
<!-- popup.html -->
<script>
  document.getElementById('foo').textContent = 'bar'; // ❌ violates MV3 CSP
</script>
```

**Correct — always use an external JS file:**
```html
<!-- popup.html -->
<script src="popup.js"></script>  <!-- ✅ -->
```

---

## Pitfall 2: No eval or dynamic string execution in content scripts

**Error:**
```
EvalError: Evaluating a string as JavaScript violates the following Content Security Policy directive
```

**Reason:** Both page CSP and extension CSP block `eval()` and `new Function(string)` unless `unsafe-eval` is explicitly allowed — modern apps almost never allow it.

**Never do this:**
```javascript
// content-script.js
const js = await fetch(url).then(r => r.text());
eval(js);           // ❌
new Function(js)()  // ❌
```

**Correct — bundle all overlay logic directly inside content-script.js. Never fetch-then-eval.**

---

## Pitfall 3: No `<script src>` injection of external JS from a content script

**Reason:** Even though the content script itself runs fine, any `<script src="http://...">` tag it creates is still governed by the *page's* CSP. If the page uses `script-src 'self'`, any localhost URL is blocked.

**Never do this:**
```javascript
// content-script.js
const s = document.createElement('script');
s.src = 'http://127.0.0.1:48820/inject.js'; // ❌ blocked by page CSP
document.head.appendChild(s);
```

**Correct:** Set `"world": "MAIN"` in the manifest and bundle all logic inside content-script.js — no script tags created at runtime.

---

## Correct Architecture (current)

```
manifest.json
  content_scripts:
    - js: [content-script.js]
      world: MAIN          ← runs in the page's JS environment; Chrome injects directly, bypassing page CSP
      run_at: document_idle
```

```
extension/
  content-script.js   ← all overlay UI logic lives here; no eval, no script tags
  popup.html          ← HTML + <style> only; no inline <script>
  popup.js            ← popup logic in a separate JS file
  manifest.json
```

**What `world: "MAIN"` means:**
- ✅ Runs in the page's JS context (can read React fiber, `window.__NEXT_DATA__`, etc.)
- ✅ Chrome injects directly — not subject to the page's `script-src` allowlist
- ❌ No access to `chrome.*` APIs (those require the ISOLATED world)

---

## Checklist for New Features

- [ ] No `eval()` or `new Function(string)`
- [ ] No dynamically created `<script src="...">` tags
- [ ] No inline `<script>` blocks in popup.html / options.html — all logic in `.js` files
- [ ] All content-script.js logic is statically bundled — never fetch-then-eval
- [ ] `host_permissions` in manifest only lists ports actually needed
