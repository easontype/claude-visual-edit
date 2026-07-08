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
