#!/usr/bin/env python3
"""Claude Visual Edit — local receiver. Much simpler than Codex's task-queue version:
no worker, no task system. Claude reads the selection file directly and acts."""
import argparse
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse


def build_handler(repo_path: Path, asset_path: Path):
    out = repo_path / ".claude-visual-edit"
    out.mkdir(parents=True, exist_ok=True)
    history = out / "selections.jsonl"
    last    = out / "last.json"
    last.unlink(missing_ok=True)  # clear stale state from previous session

    class Handler(BaseHTTPRequestHandler):
        def _send(self, code: int, body, ct: str = "application/json; charset=utf-8") -> None:
            data = body if isinstance(body, bytes) else json.dumps(body).encode()
            self.send_response(code)
            self.send_header("Content-Type", ct)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.end_headers()
            self.wfile.write(data)

        def _json_body(self) -> dict:
            n = int(self.headers.get("Content-Length", "0"))
            return json.loads(self.rfile.read(n).decode("utf-8"))

        def do_OPTIONS(self):
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
            self.end_headers()

        def do_GET(self):
            path = urlparse(self.path).path

            if path == "/health":
                self._send(200, {"ok": True, "server": "claude-visual-edit", "repo": str(repo_path)})

            elif path == "/inject.js":
                host, port = self.server.server_address
                js = asset_path.read_text("utf-8").replace("__SERVER_ORIGIN__", f"http://{host}:{port}")
                self._send(200, js.encode(), "application/javascript; charset=utf-8")

            elif path == "/state":
                rows = []
                if history.exists():
                    for line in history.read_text("utf-8").splitlines():
                        try: rows.append(json.loads(line))
                        except: pass
                self._send(200, {"ok": True, "selections": rows[-20:]})

            elif path == "/last":
                if last.exists():
                    self._send(200, last.read_bytes(), "application/json; charset=utf-8")
                else:
                    self._send(404, {"ok": False, "message": "No selection yet."})

            else:
                self._send(404, {"ok": False})

        def do_POST(self):
            path = urlparse(self.path).path

            if path == "/selection":
                try:
                    payload = self._json_body()
                except json.JSONDecodeError as e:
                    self._send(400, {"ok": False, "message": str(e)}); return

                with history.open("a", encoding="utf-8") as fh:
                    fh.write(json.dumps(payload, ensure_ascii=True) + "\n")
                last.write_text(json.dumps(payload, indent=2, ensure_ascii=False), "utf-8")
                self._send(200, {"ok": True, "message": "Saved."})

            elif path == "/clear":
                for p in (history, last):
                    if p.exists(): p.unlink()
                self._send(200, {"ok": True})

            else:
                self._send(404, {"ok": False})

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
    asset = Path(__file__).parent.parent / "assets" / "inject.js"

    srv = ThreadingHTTPServer((args.host, args.port), build_handler(repo, asset))
    print(f"claude-visual-edit listening  http://{args.host}:{args.port}")
    print(f"repo    {repo}")
    print(f"inject  fetch('http://{args.host}:{args.port}/inject.js').then(r=>r.text()).then(eval)")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nbye")
    finally:
        srv.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
