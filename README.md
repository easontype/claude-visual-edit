# Claude Visual Edit

Point-and-edit visual workflow for frontend projects: click any element in a live
browser, describe the change — Claude reads React component names, CSS Modules
selectors, Tailwind class groups, and stack context, then makes a precise, minimal
source-code edit. After editing, Claude acks back and the panel shows ✅ with a
follow-up ("再調") button.

No browser extension. No `eval`. No console pasting. The overlay loads via a plain
`<script>` tag served by a local Python server (stdlib only).

## Quick start

**1. Start the receiver** (from the plugin directory):

```powershell
scripts\claude-visual-edit.ps1 start -RepoPath D:\your-frontend-repo
```

Binds `http://127.0.0.1:48820` by default (`-Port` / `-BindHost` to change).

**2. Add the overlay script tag** to your project's dev entry point — e.g. Next.js
App Router `app/layout.tsx`:

```jsx
<script src="http://127.0.0.1:48820/overlay.js" async />
```

This is safe to commit: when the server isn't running, the script simply fails to
load and nothing happens.

**Bookmarklet fallback** — if you'd rather not touch the entry file, drag this
into your bookmarks bar and click it on the target page:

```javascript
javascript:(()=>{const s=document.createElement('script');s.src='http://127.0.0.1:48820/overlay.js';document.body.appendChild(s)})()
```

**3. Reload the page** → the panel appears. Switch to **INSPECT**, click an
element (scroll wheel walks up the DOM tree, Ctrl+Click multi-selects), type the
change, press Enter.

**4. Claude reads and edits:**

```powershell
scripts\claude-visual-edit.ps1 read -RepoPath D:\your-frontend-repo
```

The payload includes `sourceHint` (React dev builds: exact `file:line` from
`_debugSource`), `reactChain`, `cssModules`, grouped Tailwind classes, and DOM
fallbacks — in that priority order.

**5. Claude acks back:**

```powershell
scripts\claude-visual-edit.ps1 ack -RepoPath D:\your-frontend-repo -Message "已改 button size" -Files src\components\Button.tsx
```

The panel (polling every 3 s) shows ✅ + changed files + a 再調 button to describe
the next tweak without re-selecting.

## Architecture

```
┌────────────────┐  <script src=".../overlay.js">   ┌──────────────────────┐
│  Browser page  │ ───────────────────────────────► │  server.py (stdlib)  │
│  overlay panel │  POST /selection   GET /state    │  127.0.0.1:48820     │
└────────────────┘ ◄─────────────────────────────── └──────────┬───────────┘
                                                               │ writes
                                              <repo>/.claude-visual-edit/
                                                selections.jsonl · last.json · acks.jsonl
                                                               ▲ reads / acks
                                                    ┌──────────┴───────────┐
                                                    │  Claude Code         │
                                                    │  read_selection.py   │
                                                    │  ps1 ack             │
                                                    └──────────────────────┘
```

- `assets/overlay.js` — the entire overlay UI, served as-is at `/overlay.js`
  (`/inject.js` kept as an alias). Reads the server origin from
  `document.currentScript.src`.
- `scripts/server.py` — Python stdlib HTTP receiver; no third-party packages.
- `scripts/read_selection.py` — Claude-optimized summary of the last selection.
- `scripts/claude-visual-edit.ps1` — start / read / read-all / clear / ack.
- `skills/claude-visual-edit/SKILL.md` — the Claude Code skill driving the loop.

## Security

- **Origin allowlist**: every endpoint checks the `Origin` header. Allowed:
  requests without an Origin (curl / same-machine scripts), `http(s)://localhost[:port]`,
  and `http(s)://127.0.0.1[:port]`. Anything else — e.g. a malicious public web
  page probing localhost — gets **403**, and CORS headers echo only the allowed
  origin (never `*`).
- `/health` exposes no filesystem paths.
- The server binds `127.0.0.1` by default and never executes code from the page;
  it only stores JSON payloads under `<repo>/.claude-visual-edit/` (gitignored).

## History

v0.1 shipped as a Chrome MV3 extension (MAIN-world content script) to dodge page
CSP. v0.2 replaced it with the script-tag flow above; `CSP-RULES.md` documents the
extension-era CSP pitfalls for reference.
