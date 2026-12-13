#!/usr/bin/env python3
"""Validate and submit a research record, or reserve a seed block.

  python3 tools/record_research_run.py submit record.json [--dry-run] [--url URL]
  python3 tools/record_research_run.py reserve --namespace bug-growth --start 6301 --end 6316 \\
      --agent NAME --experiment "..." [--status reserved] [--prereg URL] [--dry-run] [--url URL]

Token: RESEARCH_TOKEN or RESEARCH_TOKEN_FILE (never printed).
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.request
from typing import Any

STAGES = ["screen", "tune", "confirm", "other"]
VERDICTS = ["PASS", "FAIL", "NOT_CONFIRMED", "HELD", "RUNNING", "QUEUED"]
STATUSES = ["confirmed", "screen", "tune", "local-bar-only", "did-not-confirm", "running", "queued"]
TRACKS = ["bug", "language"]
BAR_KINDS = ["confirm-16-h2h", "local", "none"]
SEED_NS = ["bug-growth", "text-k"]
SEED_ST = ["reserved", "running", "spent"]
ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$")


def _print_errors(result: dict) -> None:
    print(result.get("error") or "Rejected.", file=sys.stderr)
    for k, v in (result.get("fields") or {}).items():
        print(f"  {k}: {v}", file=sys.stderr)


def validate_record(raw: Any) -> dict:
    fields: dict[str, str] = {}
    if not isinstance(raw, dict):
        return {"error": "Send a single JSON object (not an array). See SUBMITTING_RESULTS.md.", "fields": {"body": "Expected a JSON object."}}
    ident = str(raw.get("id") or "").strip()
    if not ident:
        fields["id"] = "id is required."
    elif not ID_RE.match(ident):
        fields["id"] = "id must start with a letter or digit and may contain letters, digits, dots, underscores, colons, or hyphens (max 128)."
    if not str(raw.get("run_id") or "").strip():
        fields["run_id"] = "run_id is required."
    if not str(raw.get("agent") or "").strip():
        fields["agent"] = "agent is a free string and cannot be empty."
    date = raw.get("date") or raw.get("date_iso")
    if not date:
        fields["date"] = "date is required. Use ISO 8601 with an offset, e.g. 2026-11-30T11:16:55-06:00."
    stage = str(raw.get("stage") or "").lower().strip()
    if stage not in STAGES:
        fields["stage"] = "stage must be one of: screen, tune, confirm, other."
    track = str(raw.get("track") or "").lower().strip()
    if track == "text":
        track = "language"
    if track not in TRACKS:
        fields["track"] = 'track is required: "bug" or "language".'
    if not str(raw.get("hypothesis") or "").strip():
        fields["hypothesis"] = "hypothesis is required."
    if not str(raw.get("seeds") or "").strip():
        fields["seeds"] = "seeds is required."
    verdict = str(raw.get("verdict") or "").upper().replace(" ", "_").replace("-", "_")
    verdict = {"NOTCONFIRMED": "NOT_CONFIRMED", "NULL": "NOT_CONFIRMED", "HONEST_NULL": "NOT_CONFIRMED", "BREAKTHROUGH": "PASS", "CONFIRMED": "PASS"}.get(verdict, verdict)
    if verdict not in VERDICTS:
        fields["verdict"] = "verdict must be one of: " + ", ".join(VERDICTS) + "."
    n_seeds = raw.get("n_seeds")
    if n_seeds not in (None, ""):
        try:
            n_seeds = int(n_seeds)
        except (TypeError, ValueError):
            fields["n_seeds"] = "n_seeds must be a non-negative integer."
            n_seeds = None
    status = str(raw.get("status") or "").lower().replace("_", "-").strip()
    status = {"confirm": "confirmed", "fail": "did-not-confirm", "not-confirmed": "did-not-confirm", "local": "local-bar-only", "local-bar": "local-bar-only"}.get(status, status)
    if status and status not in STATUSES:
        fields["status"] = "status must be one of: " + ", ".join(STATUSES) + "."
    bar = raw.get("bar")
    if bar not in (None, ""):
        if not isinstance(bar, dict):
            fields["bar"] = 'bar must be an object, e.g. {"kind":"confirm-16-h2h","met":true}.'
        else:
            kind = str(bar.get("kind") or "").lower()
            if kind in ("confirm", "official", "16-seed-h2h"):
                kind = "confirm-16-h2h"
            if kind in ("local-bar", "custom"):
                kind = "local"
            if kind not in BAR_KINDS:
                fields["bar"] = "bar.kind must be confirm-16-h2h, local, or none."
            bar = dict(bar, kind=kind)
    if status == "confirmed":
        ok = isinstance(bar, dict) and bar.get("kind") == "confirm-16-h2h" and bar.get("met") is True and (n_seeds is None or n_seeds >= 16)
        if not ok:
            fields["status"] = "confirmed requires bar.kind=confirm-16-h2h, bar.met=true, and n_seeds >= 16."
            fields["bar"] = 'Use {"kind":"confirm-16-h2h","met":true} only if every clause of the official 16-seed bar passed.'
    dm = raw.get("designed_modules")
    designed = None
    if dm in (None, ""):
        fields["designed_modules"] = (
            "designed_modules is required and must be true or false. "
            "Set true if the brain uses hand-wired parts (HD ring, ACh switch, theta clock, designed cortex such as Cortex_4S_Attn). "
            "Set false if it was grown from general rules. Designed-parts results are shown but stay off the growth-progress graphs and headline, "
            "and can never be confirmed growth wins."
        )
    elif dm in (True, 1, "1", "true"):
        designed = True
    elif dm in (False, 0, "0", "false"):
        designed = False
    else:
        fields["designed_modules"] = "designed_modules must be true or false."
    if status == "confirmed" and designed is True:
        fields["status"] = "status=confirmed is not allowed when designed_modules is true. Hand-wired parts cannot be confirmed growth wins."
        fields["designed_modules"] = "This test uses designed parts, so it cannot be a confirmed growth win. Use screen, tune, local-bar-only, or did-not-confirm."
    if fields:
        msgs = [f"{k}: {v}" for k, v in fields.items()]
        err = "This record was rejected: " + msgs[0] if len(msgs) == 1 else f"This record was rejected because {len(msgs)} fields are invalid."
        return {"error": err, "fields": fields}
    return {"ok": True, "record": raw}


def validate_seed(raw: Any) -> dict:
    fields: dict[str, str] = {}
    if not isinstance(raw, dict):
        return {"error": "Send a JSON object to reserve a seed block.", "fields": {"body": "Expected an object."}}
    ns = str(raw.get("namespace") or "").lower().strip()
    if ns in ("bug", "bug_growth"):
        ns = "bug-growth"
    if ns in ("text", "language", "k"):
        ns = "text-k"
    if ns not in SEED_NS:
        fields["namespace"] = "namespace must be bug-growth or text-k."
    start, end = raw.get("start"), raw.get("end")
    if raw.get("range") and (start is None or end is None):
        m = re.match(r"^k?(\d+)\s*[-–.]{1,2}\s*k?(\d+)$", str(raw["range"]).strip())
        if m:
            start, end = int(m.group(1)), int(m.group(2))
    try:
        start, end = int(start), int(end)
        if end < start:
            raise ValueError
    except (TypeError, ValueError):
        fields["range"] = "Provide start and end as integers (end >= start)."
        start = end = None
    if not str(raw.get("agent") or "").strip():
        fields["agent"] = "agent is required."
    if not str(raw.get("experiment") or "").strip():
        fields["experiment"] = "experiment is required."
    st = str(raw.get("status") or "reserved").lower()
    if st not in SEED_ST:
        fields["status"] = "status must be reserved, running, or spent."
    if fields:
        return {"error": "This seed-block request was rejected: " + next(iter(fields.values())), "fields": fields}
    seed = dict(raw)
    seed.update(namespace=ns, start=start, end=end, status=st, agent=str(raw["agent"]).strip(), experiment=str(raw["experiment"]).strip())
    return {"ok": True, "seed": seed}


def read_token() -> str:
    if os.environ.get("RESEARCH_TOKEN"):
        return os.environ["RESEARCH_TOKEN"]
    path = os.environ.get("RESEARCH_TOKEN_FILE")
    if path and os.path.isfile(path):
        return open(path, encoding="utf-8").read().strip()
    return ""


def post_json(url: str, token: str, path: str, body: dict) -> tuple[int, Any]:
    req = urllib.request.Request(
        url.rstrip("/") + path,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + token},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req) as resp:
            raw = resp.read().decode("utf-8")
            try:
                return resp.status, json.loads(raw)
            except json.JSONDecodeError:
                return resp.status, raw
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8")
        try:
            return e.code, json.loads(raw)
        except json.JSONDecodeError:
            return e.code, raw


def main() -> int:
    ap = argparse.ArgumentParser(description="Validate and submit research records or reserve seed blocks.")
    sub = ap.add_subparsers(dest="cmd")
    s = sub.add_parser("submit")
    s.add_argument("file")
    s.add_argument("--dry-run", action="store_true")
    s.add_argument("--url", default=os.environ.get("RESEARCH_URL", "http://127.0.0.1:8899"))
    r = sub.add_parser("reserve")
    r.add_argument("--namespace", required=True)
    r.add_argument("--start")
    r.add_argument("--end")
    r.add_argument("--range")
    r.add_argument("--agent", required=True)
    r.add_argument("--experiment", required=True)
    r.add_argument("--status", default="reserved")
    r.add_argument("--prereg", default="", dest="prereg_url")
    r.add_argument("--notes", default="")
    r.add_argument("--dry-run", action="store_true")
    r.add_argument("--url", default=os.environ.get("RESEARCH_URL", "http://127.0.0.1:8899"))
    args = ap.parse_args()
    if args.cmd == "submit":
        with open(args.file, encoding="utf-8") as f:
            raw = json.load(f)
        checked = validate_record(raw)
        if not checked.get("ok"):
            _print_errors(checked)
            return 1
        if args.dry_run:
            print("OK (dry-run). Record is valid.")
            return 0
        token = read_token()
        if not token:
            print("Set RESEARCH_TOKEN or RESEARCH_TOKEN_FILE. The raw token is never printed.", file=sys.stderr)
            return 2
        status, body = post_json(args.url, token, "/api/v1/research-runs", raw)
        if isinstance(body, dict) and body.get("error"):
            _print_errors(body)
            return 1
        if status >= 400:
            print(f"HTTP {status}", file=sys.stderr)
            return 1
        print("Created." if isinstance(body, dict) and body.get("created") else "Updated.")
        return 0
    if args.cmd == "reserve":
        seed = dict(namespace=args.namespace, start=args.start, end=args.end, range=args.range, agent=args.agent, experiment=args.experiment, status=args.status, prereg_url=args.prereg_url, notes=args.notes)
        checked = validate_seed(seed)
        if not checked.get("ok"):
            _print_errors(checked)
            return 1
        if args.dry_run:
            s = checked["seed"]
            print(f"OK (dry-run). Seed block is valid: {s['namespace']} {s['start']}-{s['end']}")
            return 0
        token = read_token()
        if not token:
            print("Set RESEARCH_TOKEN or RESEARCH_TOKEN_FILE. The raw token is never printed.", file=sys.stderr)
            return 2
        status, body = post_json(args.url, token, "/api/v1/research-seeds", checked["seed"])
        if isinstance(body, dict) and body.get("error"):
            _print_errors(body)
            return 3 if status == 409 else 1
        if status >= 400:
            print(f"HTTP {status}", file=sys.stderr)
            return 1
        print("Reserved." if isinstance(body, dict) and body.get("created") else "Updated.")
        return 0
    ap.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main())
