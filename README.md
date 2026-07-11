# Claude Visual Edit

Point-and-edit visual workflow for frontend projects: click any element in a live
browser, describe the change — Claude reads React component names, CSS Modules
selectors, Tailwind class groups, and stack context, then makes a precise, minimal
source-code edit. After editing, Claude acks back and the panel shows ✅ with a
follow-up ("再調") button.

No browser extension. No `eval`. No console pasting. The overlay loads via a plain
`<script>` tag served by a local Python server (stdlib only).

## Install

**Option 1 — Claude Code plugin (recommended):** in Claude Code, run

```
/plugin marketplace add easontype/claude-visual-edit
/plugin install claude-visual-edit@claude-visual-edit
```

After install, the `/vedit` skill is available (use the namespaced form
`/claude-visual-edit:vedit` if there's a name clash with another plugin).

**Option 2 — Manual clone:**

```
git clone https://github.com/easontype/claude-visual-edit.git
```

Then, in any Claude Code session, tell Claude to read
`<clone-path>/skills/vedit/SKILL.md` and start a session — or copy `skills/vedit/`
into `~/.claude/skills/` (if you copy it out of the repo, tell Claude where the
clone lives when it asks).

**Requirements:** Python 3.8+ on `PATH` (`python` or `python3`); no third-party
packages.

## `/vedit` — one-command session

`/vedit <path-to-frontend-repo>` runs the whole Quick start below automatically:
it starts the receiver, adds the overlay `<script>` tag if it's missing, checks
that the target dev server is up, then watches for clicks in the browser —
editing source code and acking back to the panel for each one. The argument
defaults to the current directory when it's a frontend project (has a
`package.json`).

The **Quick start** section below documents the same flow done manually.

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

**3. Reload the page** → the panel appears. Switch to **選取 (inspect)**, click an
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

Cross-platform alternative (macOS/Linux, or any shell without PowerShell) — the
`.ps1` remains the Windows wrapper:

```
python scripts/ack.py --message "已改 button size" --files src/components/Button.tsx
```

The panel (polling every 3 s) shows ✅ + changed files + a 再調 button to describe
the next tweak without re-selecting.

## 微調 (ADJUST) mode

Instead of describing a change in words, lock an element (選取 → click) then
switch to the **微調 (ADJUST)** tab and tweak it live:

- `±` steppers for padding (T/R/B/L), margin (T/R/B/L), font-size, border-radius,
  width, height
- drag a property label left / right to scrub its value (Shift = ×10)
- Canva-style resize handles on the element itself — drag a corner or edge to
  change width / height
- native color pickers for text and background color
- **✎ 編輯文字** to edit the element's text inline (Enter or blur ends editing)

While you adjust, the page draws devtools-style **box-model guides** — orange
margin / green padding strips with the edge being tweaked highlighted, plus a
floating badge naming the property and its live value — so you always see
exactly what is changing. Changed fields turn green, a **已更動** summary line
lists every pending change as `before → after`, and values stepped back to
their original are dropped from the outgoing diff automatically.

Every change previews instantly via inline styles. **確認送出** posts the normal
locator payload plus a `visualDiff` with a `{ before, after }` for each property
you actually touched (before values come from `getComputedStyle` at lock time):

```json
"visualDiff": {
  "styles": { "paddingTop": { "before": "16px", "after": "24px" } },
  "text":   { "before": "送出", "after": "立即送出" }
}
```

Claude treats `visualDiff` as authoritative intent and translates it to the
project's idiom (Tailwind → nearest utility, e.g. `24px → pt-6`; CSS Modules →
edit the selector) rather than copying raw px/rgb. **取消還原** reverts every
inline preview and restores the original text.

## DESIGN.md token alignment

If the target repo has a design-system doc (`DESIGN.md` / `DESIGN-*.md`), Claude
reads its color, spacing, radius, and typography tokens **before** translating an
edit and maps each changed value to the nearest token (color by perceptual
nearness, spacing/radius by nearest scale step) — so every visual change resolves
to a token, never a hardcoded value. It names the mapping in the ack (e.g.
`#1d4ed8 → token primary-600`); when nothing is close enough it uses the raw value
but flags it as off-system. Repos without a design doc keep the ADJUST-mode idiom
translation unchanged.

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
- `scripts/ack.py` — cross-platform ack (stdlib POST to `/ack`).
- `skills/claude-visual-edit/SKILL.md` — detailed payload rules (referenced by `/vedit`).
- `skills/vedit/SKILL.md` — the `/vedit` entry command: one-shot session setup +
  watch loop.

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
