#!/usr/bin/env python3
"""Read last (or all) visual edit selections for a repo.
Outputs a Claude-optimized summary: reactChain first, then cssModules, then fallbacks."""
import argparse
import json
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding='utf-8')


def summarize(payload: dict) -> dict:
    # undoRequest is a revert signal, not a selection — pass it through untouched
    # so `type` / `undoAckId` / `files` / `message` stay visible (SKILL.md Step 7).
    if payload.get("type") == "undoRequest":
        return payload
    t = payload.get("target", {})
    return {
        "id":             payload.get("id"),
        "followUpTo":     payload.get("followUpTo"),
        "instruction":    payload.get("instruction"),
        # Direct-manipulation intent from ADJUST mode — authoritative before/after
        # diff. When present, translate it to the project's idiom (see SKILL.md).
        "visualDiff":     payload.get("visualDiff"),
        "capturedAt":     payload.get("capturedAt"),
        "pageUrl":        payload.get("pageUrl"),
        "stack":          payload.get("stack", []),
        # Priority 0: React _debugSource → file:line, skip grep entirely
        "sourceHint":     t.get("sourceHint"),
        # Priority 1: React component chain → grep for component name
        "reactChain":     t.get("reactChain", []),
        # Priority 2: CSS Modules → find ComponentName.module.css
        "cssModules":     t.get("cssModules", []),
        # Priority 3: Tailwind classList → find JSX and modify classes
        "classList":      t.get("classList", []),
        # Priority 4: CSS path / tag / id fallback
        "cssPath":        t.get("cssPath"),
        "tagName":        t.get("tagName"),
        "id":             t.get("id"),
        # Context
        "text":           t.get("text"),
        "dataAttributes": t.get("dataAttributes", {}),
        "parentChain":    t.get("parentChain", []),
        "styles":         t.get("styles", {}),
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="Read Claude Visual Edit selection(s)")
    ap.add_argument("--repo-path", required=True)
    ap.add_argument("--all", action="store_true", help="Print full history")
    args = ap.parse_args()

    base = Path(args.repo_path).expanduser().resolve() / ".claude-visual-edit"

    if args.all:
        hist = base / "selections.jsonl"
        if not hist.exists():
            print(json.dumps({"ok": False, "message": "No history yet."}))
            return 1
        entries = []
        for line in hist.read_text("utf-8").splitlines():
            try: entries.append(summarize(json.loads(line)))
            except: pass
        print(json.dumps(entries, indent=2, ensure_ascii=False))
        return 0

    last = base / "last.json"
    if not last.exists():
        print(json.dumps({"ok": False, "message": "No selection yet. Start the server, inject, click."}))
        return 1

    raw = json.loads(last.read_text("utf-8"))
    print(json.dumps(summarize(raw), indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
