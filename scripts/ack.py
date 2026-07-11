#!/usr/bin/env python3
"""Cross-platform ack: POST /ack to the local receiver (UTF-8 safe)."""
import argparse
import json
from urllib.request import Request, urlopen


def main() -> int:
    ap = argparse.ArgumentParser(description="Send an ack to the claude-visual-edit receiver")
    ap.add_argument("--message", required=True)
    ap.add_argument("--files", nargs="*", default=[])
    ap.add_argument("--follow-up-to", default=None)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=48820)
    args = ap.parse_args()

    body = {"message": args.message, "files": args.files}
    if args.follow_up_to:
        body["followUpTo"] = args.follow_up_to

    req = Request(
        f"http://{args.host}:{args.port}/ack",
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json; charset=utf-8"},
        method="POST",
    )
    try:
        with urlopen(req, timeout=5) as resp:
            print(resp.read().decode("utf-8"))
    except OSError as e:
        print(f"Server not running — start it first. ({e})")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
