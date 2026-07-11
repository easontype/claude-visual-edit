---
name: vedit
description: One-command Visual UI Edit session (entry point for the claude-visual-edit plugin). Starts the local receiver, verifies the overlay script tag and the project dev server, then enters a watch loop — the user clicks elements in the browser and describes changes, Claude edits the source code directly and acks back. Triggers - /vedit, visual edit, click-to-edit UI, point and edit.
---

# /vedit — Visual UI Edit Session

## Resolve paths first

- `$PLUGIN` = the plugin root directory. Resolution order:
  1. `${CLAUDE_PLUGIN_ROOT}` if that environment variable is set (plugin install).
  2. Otherwise: this SKILL.md lives at `<root>/skills/vedit/SKILL.md` — `$PLUGIN` is
     that `<root>` (must contain `scripts/server.py`; verify).
  3. If neither works, ask the user where they cloned claude-visual-edit.
- `$REPO` = target frontend project path, from `$ARGUMENTS`.
  If not given: use the current working directory when it looks like a frontend
  project (has `package.json`); otherwise ask the user which project to edit.
- Receiver default: `http://127.0.0.1:48820`.
- All `python` commands below: use `python3` if `python` is not on PATH.

## Step 1 — Start the receiver

First hit `http://127.0.0.1:48820/health` (3 s timeout):
- 200 → already running, skip.
- No response → start in the background (`run_in_background: true`):

```
python $PLUGIN/scripts/server.py --repo-path $REPO
```

(Windows equivalent: `powershell -ExecutionPolicy Bypass -File $PLUGIN\scripts\claude-visual-edit.ps1 start -RepoPath $REPO`)

Then hit `/health` again to confirm.

## Step 2 — Verify the overlay script tag

Look for the entry file in `$REPO`, in order: `app/layout.tsx` → `src/app/layout.tsx`
→ `index.html` → `public/index.html`. Grep for `48820/overlay.js`:
- Present → skip.
- Missing → add it (dev-safe: when the server is down the script fails to load
  with no side effects, safe to commit):
  - JSX entry: `<script src="http://127.0.0.1:48820/overlay.js" async />` (last child of `<body>`)
  - HTML entry: `<script src="http://127.0.0.1:48820/overlay.js" async></script>`

## Step 3 — Verify the project dev server

Check whether the project's usual port responds (prefer reading the project's
start script / `package.json` dev script to find the port). If not running,
start it in the background using the project's own start method.
**Never kill processes by image name (e.g. all of node/python) — only ever by port or PID.**

## Step 4 — Tell the user, then watch

Output one line (with the real URL):

> Open the browser → http://localhost:&lt;port&gt; → reload → switch the panel to
> **INSPECT (選取)** → click an element, type the change, press Enter. I'm
> watching — I'll edit as soon as it arrives.

## Step 5 — Watch loop (core)

State file: `$REPO/.claude-visual-edit/last.json` (written by the server on each
new selection). Repeat until the user says stop:

1. **Wait for a new selection** (blocking; check every 2 s, up to 9 min; set the
   shell tool timeout to 600000). Bash:

```bash
f="$REPO/.claude-visual-edit/last.json"; t0=$(date +%s)
while [ $(( $(date +%s) - t0 )) -lt 540 ]; do [ -f "$f" ] && break; sleep 2; done
[ -f "$f" ] && echo SELECTION || echo TIMEOUT
```

   PowerShell:

```powershell
$f = "$REPO\.claude-visual-edit\last.json"; $t0 = Get-Date
while (((Get-Date) - $t0).TotalSeconds -lt 540) { if (Test-Path $f) { break }; Start-Sleep 2 }
if (Test-Path $f) { "SELECTION" } else { "TIMEOUT" }
```

   - `TIMEOUT` → ask the user: keep watching or end the session?
2. **Read**: `python $PLUGIN/scripts/read_selection.py --repo-path $REPO`
3. **Edit the code:**

   **Check `type` first** — if the payload is `type: "undoRequest"` (sent by the
   panel's undo button; shape: `{ type, undoAckId, files, message }`), this is a
   **revert signal**, not a new selection: restore the listed `files` to their
   pre-edit state (prefer a targeted edit using the original values you know;
   only use `git checkout` when the file has no unrelated later changes), then
   ack "reverted <original summary>" (summary from `message`). Do **not** treat
   an undoRequest as a new request. Then jump to step 6.

   **Check `visualDiff` (authoritative intent from ADJUST mode)** — when present,
   the user adjusted the element directly in the browser. Translate it as
   authoritative intent; **never copy raw px/rgb into source**:
   - `visualDiff.styles`: each entry is a CSS property's `{ before, after }`.
     Tailwind project → nearest utility step (`24px` padding → `p-6`, `12px`
     radius → `rounded-xl`, colors → nearest palette token, e.g. `#1d4ed8 →
     bg-blue-700`); CSS Modules → edit the matching selector; otherwise → the
     minimal inline/CSS change using `after`.
   - `visualDiff.text`: replace the exact `before` string with `after` in the
     located JSX/HTML.
   - Only translate properties present in `visualDiff`; when a scale step /
     token is reasonably close, use it instead of the raw value, and name the
     mapping in the ack (e.g. "24px → `p-6`"). The browser preview is inline
     styles that vanish on HMR/reload — **no page cleanup needed**, only edit source.
   - The payload may still carry an `instruction` (extra intent, e.g. "change
     the whole button group") — honor it too.
   - **Look for DESIGN.md before translating**: in the `$REPO` root, look for
     `DESIGN.md` / `DESIGN-*.md`. If found, **read its color / spacing / radius /
     typography tokens first** and map each changed value to the nearest token
     (colors by perceptual nearness; spacing/radius/font-size by nearest scale
     step). Within reasonable distance → use the token and name the mapping in
     the ack (e.g. "#1d4ed8 → token `primary-600`"); no close-enough token →
     use the raw value but flag it **off-system** in the ack. Tokens then feed
     back into the Tailwind / CSS Modules translation above. No DESIGN.md →
     the rules above apply unchanged.

   **Check `context` (breakpoint + dark mode)** — every payload carries
   `context`: `{ viewport:{width,height}, colorScheme, darkModeSource }`. Use it
   to scope the edit to the right variant without breaking the defaults:
   - Viewport width (Tailwind projects): `< 768` (mobile preview) → the change
     usually belongs to **base** (mobile-first); move existing desktop styling
     to `md:`/`lg:` or use a `max-md:` override. `≥ 768` → use `md:`/`lg:`
     prefixes, leave mobile alone.
   - `colorScheme: "dark"` + `darkModeSource: "class"` → add `dark:` variants
     for color changes (e.g. `dark:bg-blue-700`), don't touch the base color.
     `darkModeSource: "media"` follows the system; only add `dark:` if the
     project already uses it.
   - Scope unclear → ask in the ack which scope the user wants; default to the
     **safest (narrowest)** one. Never widen a change into variants the user
     wasn't previewing.

   **Locate the file** by payload field priority (full rules in
   `$PLUGIN/skills/claude-visual-edit/SKILL.md`):
   1. `sourceHint` (file:line) → open directly, no grep
   2. `reactChain` → grep component names; decide component body vs call-site override
   3. `cssModules` → edit the matching `.module.css` selector
   4. `stack` contains Tailwind → edit className utilities only, **never add `<style>`**
   5. fallback: `cssPath` + `text` + `parentChain`

   Principles: minimal edit, touch only what was clicked, single-instance
   requests never modify shared components.
4. **Verify**: TypeScript projects → `npx tsc --noEmit`.
5. **Ack** (makes the panel show ✅ + a follow-up button):

```
python $PLUGIN/scripts/ack.py --message "changed <one-line summary>" --files <edited files>
```

   (Windows alternative: `powershell -ExecutionPolicy Bypass -File $PLUGIN\scripts\claude-visual-edit.ps1 ack -RepoPath $REPO -Message "..." -Files <files>`)
6. **Mark handled**: delete `last.json` (the overlay never reads it — safe to
   delete; the follow-up button regenerates it), go back to 1.

## Ending the session

When the user says stop / end: kill **only** the process listening on 48820 —
never all python/node processes. Leave the project dev server running.

PowerShell:

```powershell
Get-NetTCPConnection -LocalPort 48820 -State Listen -ErrorAction SilentlyContinue |
  Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force -Confirm:$false }
```

macOS / Linux:

```bash
kill $(lsof -ti tcp:48820) 2>/dev/null
```
