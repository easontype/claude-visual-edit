---
name: claude-visual-edit
description: Point-and-edit visual workflow for frontend projects. Start a local receiver, inject an overlay into the browser, click a UI element, describe the change — Claude reads React component names, CSS Modules selectors, Tailwind class groups, and stack context to make a precise, minimal code edit. No blind automation; Claude acts directly.
---

# Claude Visual Edit

Use when the user clicks a running page element and describes a UI change without specifying a file.

## Workflow

### Step 1 — Start the server

```powershell
<plugin_dir>\scripts\claude-visual-edit.ps1 start -RepoPath <path>
```

> Replace `<plugin_dir>` with the absolute path where you installed this plugin.

Run with `run_in_background: true`. The server binds on `http://127.0.0.1:48820` by default.

### Step 2 — Inject the overlay

Check whether the target project's layout / entry point already has the overlay
`<script>` tag. If not, add it (dev-only — safe to commit, it fails silently
when the server isn't running):

- **Next.js App Router** — add to `app/layout.tsx`:
  ```jsx
  <script src="http://127.0.0.1:48820/overlay.js" async />
  ```
- **Other frameworks** — add the equivalent tag to the main HTML entry point
  (e.g. `index.html`, `public/index.html`).

Reload the page — the overlay panel appears automatically. No extension, no
console, no `eval`.

**Bookmarklet fallback** (when editing the entry file isn't convenient): drag
this into the bookmarks bar and click it on the target page instead —

```javascript
javascript:(()=>{const s=document.createElement('script');s.src='http://127.0.0.1:48820/overlay.js';document.body.appendChild(s)})()
```

### Step 3 — User selects and sends

- Switch panel to **INSPECT** mode
- Hover → scroll wheel to traverse up the DOM tree (go to parent components)
- Click to lock selection
- Type instruction → **Send to Claude**
- Or: **+ Queue** multiple elements, send batch

### Step 4 — Read the selection

```powershell
<plugin_dir>\scripts\claude-visual-edit.ps1 read -RepoPath <path>
```

> **Monitor mode**: instead of manual `read`, use `/loop` to watch continuously —
> Claude polls `/last` every few seconds and acts as soon as a new selection arrives.

### Step 4.5 — `visualDiff` (ADJUST mode — authoritative intent)

When the payload has a `visualDiff` object, the user adjusted the element **live**
in the browser (ADJUST mode) instead of describing the change. Treat it as the
authoritative intent and translate it — **never copy raw px/rgb into the source**.

- `visualDiff.styles` → each entry is `{ before, after }` for one CSS property.
  Translate each to the project's idiom:
  - **Tailwind stack** → nearest utility step, not an arbitrary value.
    e.g. `paddingTop 16px → 24px` becomes `pt-6` (24px = `6` on the 4px scale);
    `borderRadius → 12px` becomes `rounded-xl`; a color `after` maps to the
    nearest palette token (`#1d4ed8 → bg-blue-700`).
  - **CSS Modules** → edit the mapped `.module.css` selector's declaration.
  - **else** → a minimal inline/CSS change using the `after` value.
- `visualDiff.text` → exact string replacement of `before` with `after` in the
  located JSX/HTML (do not restyle, just swap the text).
- Only translate the properties present in `visualDiff` — the user touched exactly
  those. **Never write the raw computed value** when a scale step / token is
  within reasonable distance; state the mapping in the ack (e.g. "24px → `pt-6`").
- The browser preview is inline-style only and disappears on HMR/reload — there
  is **no cleanup edit** to make on the page; only the source edit matters.
- An `instruction` may still accompany the diff (extra intent, e.g. "同組按鈕都要改");
  honour it alongside the diff.

#### DESIGN.md token alignment (check first)

**Before** translating `visualDiff`, look for a design-system doc at the target
repo root: `DESIGN.md` or `DESIGN-*.md`. If one exists, read its color / spacing /
radius / typography tokens **first**, then map each changed value to the nearest
token:

- **Color** → perceptual nearness (closest hue/lightness token).
- **Spacing / radius / font-size** → nearest scale step.
- Within reasonable distance → use the **token**, and say so in the ack
  (e.g. "#1d4ed8 → token `primary-600`", "24px → spacing token `--space-6`").
- No close token → fall back to the raw value **but flag it in the ack as
  off-system** (e.g. "no matching token — used `#1d4ed8` raw").

The token then feeds the normal translation: on Tailwind that means the utility
mapped to that token (a project mapping `blue-700` to `primary-600` → prefer the
semantic class the design system exposes). **No DESIGN.md → the rules above apply
unchanged** (nearest Tailwind utility / CSS-Modules selector / minimal change).

The source-location priority list below still applies to *find the file* — the
`visualDiff` only decides *what* to write once you're there.

#### Breakpoint + dark-mode `context`

Every payload carries a `context` object describing the browser state when the
selection was made:

```json
"context": { "viewport": { "width": 390, "height": 844 }, "colorScheme": "dark", "darkModeSource": "class" }
```

Use it to scope the edit to the right variant instead of breaking the default:

- **Viewport width** (Tailwind projects):
  - `< 768` (mobile preview) → the change likely belongs to the **base**
    (mobile-first) classes, with the existing desktop styling moved to `md:`/`lg:`,
    or expressed as a `max-md:` override so desktop stays intact.
  - `≥ 768` → apply the change behind an `md:`/`lg:` prefix so the mobile layout
    is untouched.
- **`colorScheme: "dark"` + `darkModeSource: "class"`** (class-based dark mode) →
  color changes get the `dark:` variant (e.g. `dark:bg-blue-700`), not the base
  color. `darkModeSource: "media"` means the site follows the OS setting; prefer
  a `dark:` variant only if the project already uses one, otherwise note it.
- When the intended scope is **ambiguous**, ask via the ack message which scope
  was meant, and default to the **safest (scoped)** option — never widen a change
  to break a variant the user wasn't previewing.

### Step 5 — Find the source (priority order)

The payload includes Claude-specific fields. Use them in this exact priority:

#### Priority 0. `sourceHint` — direct file:line from React `_debugSource`

Example: `{ "file": "src/components/SubmitButton.tsx", "line": 42, "column": 6 }`

When present, this is exact — open the file at that line directly, no `grep`
needed. It comes from React's dev-build fiber metadata, so it's `null` on
React 19+ (which dropped `_debugSource`) or production builds. When `null`,
fall through to the priorities below.

#### A. `reactChain` — React component names from the fiber tree

Example: `["SubmitButton", "FormFooter", "CheckoutForm"]`

This is the most reliable locator. Steps:
1. `grep -r "SubmitButton"` in `src/` to find the component file
2. Read the file — the clicked element is rendered there
3. **Decide the abstraction level:**
   - Change affects **this specific usage only** → add a prop or className override at the call site
   - Change affects **all instances** → edit the component itself (or add a variant prop)

#### B. `cssModules` — CSS Modules file + selector

Example: `[{ "file": "Card.module.css", "selector": ".wrapper" }]`

1. `grep -r "Card.module.css"` or find the component that imports it
2. Edit `.wrapper` in `Card.module.css` or `styles.wrapper` in the JSX

#### C. `classList` + Tailwind stack detected

When `stack` includes `Tailwind`:
- **Do NOT add `<style>` or custom CSS** — use utility classes only
- Find the JSX rendering this element (use `cssPath` or `reactChain`)
- Modify the `className` attribute directly

#### D. `cssPath` + `text` + `parentChain` (fallback)

When no React info is available:
- Use `cssPath` and `text` to identify the element in the source
- `parentChain` gives the DOM ancestry for context

### Step 6 — After editing

1. Run `tsc --noEmit` (if TypeScript) to confirm no type errors
2. Show the exact diff: file path + line range changed
3. Explain: was this a component edit or a call-site override?
4. Report back through the ack loop so the panel shows ✅:
   ```powershell
   <plugin_dir>\scripts\claude-visual-edit.ps1 ack -RepoPath <path> -Message "已改 <summary>" -Files <path\to\file.tsx>
   ```
   The overlay polls `/state` every 3s and shows the ack with a "再調"
   (follow-up) button — clicking it lets the user describe the next tweak
   without re-selecting the element.

### Step 7 — Undo requests (復原)

Each ✅ ack entry in the panel has a **復原** button. Clicking it POSTs an
`undoRequest` through the normal `/selection` mailbox — so it lands in
`last.json` like any selection and the monitor loop wakes on it with no new
endpoint:

```json
{ "type": "undoRequest", "undoAckId": "<ack id>", "files": ["src/…"], "message": "<original ack message>" }
```

When a payload has `type: "undoRequest"`:

1. Revert the listed `files` back to their pre-edit state — undo exactly the
   change from that ack. Prefer a **targeted edit** back to the original value
   (you know what you changed and to what). Use git (`git checkout` / diff) only
   when the file has no later unrelated edits that would be lost.
2. Ack back with a `已復原 <original summary>` message (derive the summary from
   `message`). The overlay marks the entry reverted (strike-through, no 復原
   button) once it sees the undoRequest in `/state`.

Do **not** treat an `undoRequest` as a new selection to locate/edit forward — it
is a revert signal only.

---

## Decision rules

| Situation | Action |
|---|---|
| `sourceHint` present | open `file:line` directly, skip grep |
| `reactChain` non-empty | grep component name → edit component or call site |
| `cssModules` present | find `.module.css` → edit selector |
| `stack` has Tailwind | change className utilities, never add `<style>` |
| No framework signals | use `cssPath` + `parentChain` to locate in source |

## Anti-patterns — what `codex --full-auto` does, you don't

- **Do not** run a subprocess blindly — read the selection and edit directly
- **Do not** add a `<style>` tag to a Tailwind project
- **Do not** edit the shared component when only one instance needs the change
- **Do not** duplicate styles — find the existing token/class and reuse it
- **Do not** ignore `reactChain` — it's the fastest path to the right file
