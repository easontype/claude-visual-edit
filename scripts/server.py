#!/usr/bin/env python3
"""Claude Visual Edit — local receiver. Much simpler than Codex's task-queue version:
no worker, no task system. Claude reads the selection file directly and acts."""
import argparse
import json
import re
import uuid
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

_LOCAL_ORIGIN_RE = re.compile(r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$", re.IGNORECASE)


def build_handler(repo_path: Path, asset_path: Path):
    out = repo_path / ".claude-visual-edit"
    out.mkdir(parents=True, exist_ok=True)
    history = out / "selections.jsonl"
    acks    = out / "acks.jsonl"
    last    = out / "last.json"
    last.unlink(missing_ok=True)  # clear stale state from previous session

    class Handler(BaseHTTPRequestHandler):
        def _origin_allowed(self):
            """Return (allowed, origin_to_echo). No Origin header (curl / ps1 same-machine
            calls) is allowed. Only http(s)://localhost[:port] and http(s)://127.0.0.1[:port]
            are allowed as browser origins — everything else is rejected."""
            origin = self.headers.get("Origin")
            if not origin:
                return True, None
            if _LOCAL_ORIGIN_RE.match(origin):
                return True, origin
            return False, None

        def _send(self, code: int, body, ct: str = "application/json; charset=utf-8", origin: str | None = None) -> None:
            data = body if isinstance(body, bytes) else json.dumps(body).encode()
            self.send_response(code)
            self.send_header("Content-Type", ct)
            self.send_header("Content-Length", str(len(data)))
            # overlay.js is re-read from disk per request; without this the
            # browser heuristically caches the script tag and serves stale UI.
            self.send_header("Cache-Control", "no-store")
            if origin:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.end_headers()
            self.wfile.write(data)

        def _forbidden(self):
            self._send(403, {"ok": False, "message": "Origin not allowed."})

        def _json_body(self) -> dict:
            n = int(self.headers.get("Content-Length", "0"))
            return json.loads(self.rfile.read(n).decode("utf-8"))

        def do_OPTIONS(self):
            allowed, origin = self._origin_allowed()
            if not allowed:
                self._forbidden(); return
            self.send_response(204)
            if origin:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
            self.end_headers()

        def do_GET(self):
            allowed, origin = self._origin_allowed()
            if not allowed:
                self._forbidden(); return

            path = urlparse(self.path).path

            if path == "/health":
                self._send(200, {"ok": True, "server": "claude-visual-edit"}, origin=origin)

            elif path in ("/overlay.js", "/inject.js"):
                js = asset_path.read_text("utf-8")
                self._send(200, js.encode(), "application/javascript; charset=utf-8", origin=origin)

            elif path == "/state":
                rows = []
                if history.exists():
                    for line in history.read_text("utf-8").splitlines():
                        try: rows.append(json.loads(line))
                        except: pass
                ack_rows = []
                if acks.exists():
                    for line in acks.read_text("utf-8").splitlines():
                        try: ack_rows.append(json.loads(line))
                        except: pass
                self._send(200, {"ok": True, "selections": rows[-20:], "acks": ack_rows[-20:]}, origin=origin)

            elif path == "/last":
                if last.exists():
                    self._send(200, last.read_bytes(), "application/json; charset=utf-8", origin=origin)
                else:
                    self._send(404, {"ok": False, "message": "No selection yet."}, origin=origin)

            else:
                self._send(404, {"ok": False}, origin=origin)

        def do_POST(self):
            allowed, origin = self._origin_allowed()
            if not allowed:
                self._forbidden(); return

            path = urlparse(self.path).path

            if path == "/selection":
                try:
                    payload = self._json_body()
                except (json.JSONDecodeError, UnicodeDecodeError) as e:
                    self._send(400, {"ok": False, "message": str(e)}, origin=origin); return

                if not payload.get("id"):
                    payload["id"] = uuid.uuid4().hex[:8]

                with history.open("a", encoding="utf-8") as fh:
                    fh.write(json.dumps(payload, ensure_ascii=True) + "\n")
                last.write_text(json.dumps(payload, indent=2, ensure_ascii=False), "utf-8")
                self._send(200, {"ok": True, "message": "Saved.", "id": payload["id"]}, origin=origin)

            elif path == "/ack":
                try:
                    payload = self._json_body()
                except (json.JSONDecodeError, UnicodeDecodeError) as e:
                    self._send(400, {"ok": False, "message": str(e)}, origin=origin); return

                entry = {
                    "id": uuid.uuid4().hex[:8],
                    "message": payload.get("message", ""),
                    "files": payload.get("files", []),
                    "followUpTo": payload.get("followUpTo"),
                    "selectionId": payload.get("selectionId") or payload.get("followUpTo"),
                    "ackedAt": datetime.now(timezone.utc).isoformat(),
                }
                with acks.open("a", encoding="utf-8") as fh:
                    fh.write(json.dumps(entry, ensure_ascii=True) + "\n")
                self._send(200, {"ok": True}, origin=origin)

            elif path == "/clear":
                for p in (history, last, acks):
                    if p.exists(): p.unlink()
                self._send(200, {"ok": True}, origin=origin)

            else:
                self._send(404, {"ok": False}, origin=origin)

        def log_message(self, *_):
            pass  # silence request logs

    return Handler


def main() -> int:
    ap = argparse.ArgumentParser(description="Claude Visual Edit receiver")
    ap.add_argument("--repo-path", required=True)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=48820)
    args = ap.parse_args()

    repo  = Path(args.repo_path).expanduser().resolve()
    asset = Path(__file__).parent.parent / "assets" / "overlay.js"

    srv = ThreadingHTTPServer((args.host, args.port), build_handler(repo, asset))
    print(f"claude-visual-edit listening  http://{args.host}:{args.port}")
    print(f"repo    {repo}")
    print(f"overlay script tag  <script src=\"http://{args.host}:{args.port}/overlay.js\" async></script>")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nbye")
    finally:
        srv.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
