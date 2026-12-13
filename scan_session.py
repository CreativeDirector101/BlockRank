"""Prepare and resume one authorized Maps operation in a contact's own Keiki sandbox.

Reads one JSON request from stdin. "open" takes phase ("lookup" or "grid"), a stable
request_id from the quoted operation, and the lookup body or the core scan fields.
"record" takes job, pos and run. "status", "report", "who", "competitor" and
"redraw" use the specified job; the last three never write last.json. Never makes HTTP calls.
"""
import hashlib
import json
from pathlib import Path
import sqlite3
import sys

import blockrank

TERMINAL = {"COMPLETED", "FAILED", "BLOCKED", "STOPPED", "TIMED_OUT"}
IN_PROGRESS = {"READY": 0, "RUNNING": 1, "STOPPING": 2}


def compact(run):
    raw = run.get("structuredContent", run)
    if not isinstance(raw, dict) or not raw.get("runId") or not raw.get("status"):
        raise ValueError("Expected a Monid run with runId and status.")
    if raw["status"] not in TERMINAL and raw["status"] not in IN_PROGRESS:
        raise ValueError("Unrecognized Monid run status.")
    kept = {k: raw[k] for k in ("runId", "status", "provider", "endpoint",
                                "providerResponse", "input", "cost", "billing") if k in raw}
    out = raw.get("output")
    if isinstance(out, list) and len(out) == 1 and isinstance(out[0], dict):
        page = out[0]
        fields = ("type","rank_group","title","place_id","address","latitude","longitude")
        record = {k: page[k] for k in ("type","keyword","check_url","datetime") if k in page}
        if isinstance(page.get("items"), list):
            record["items"] = [{k: h[k] for k in fields if k in h}
                               for h in page["items"] if isinstance(h, dict)]
        kept["output"] = [record]
    # Expiring download links are never persisted. Materialize in the contact sandbox first.
    return kept


def handle(req, root):
    if not isinstance(req, dict):
        raise ValueError("Expected a JSON object.")
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    with sqlite3.connect(root / "jobs.sqlite", timeout=15) as db:
        db.execute("CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, phase TEXT, spec TEXT)")
        db.execute("""CREATE TABLE IF NOT EXISTS pins
                      (job TEXT, pos TEXT, run TEXT, PRIMARY KEY(job,pos))""")
        op = req.get("action")
        if op == "open":
            phase = req.get("phase")
            rid = blockrank.string(req.get("request_id"), "request_id", 200)
            if phase == "grid":
                spec = {k:req.get(k) for k in ("business","place_id","keyword","lat","lon")}
                blockrank.plan(spec)
                for key in ("business","place_id"):
                    blockrank.string(spec[key], key)
            elif phase == "lookup":
                region = blockrank.string(req.get("location_name"), "location_name")
                query = blockrank.string(req.get("query"), "full business name and address", 700)
                spec = {"keyword":query, "location_name":region, "language_code":"en", "depth":5}
            else:
                raise ValueError("Use lookup or grid.")
            job = hashlib.sha256((phase + "|" + rid).encode()).hexdigest()[:32]
            db.execute("INSERT OR IGNORE INTO jobs VALUES (?,?,?)",
                       (job, phase, json.dumps(spec, sort_keys=True)))
        else:
            job = blockrank.string(req.get("job"), "job", 32)
        row = db.execute("SELECT phase,spec FROM jobs WHERE id=?", (job,)).fetchone()
        if row is None:
            raise ValueError("Unknown scan job.")
        saved_phase, saved = row[0], json.loads(row[1])
        if op == "open" and (saved != spec or saved_phase != phase):
            raise ValueError("That quoted operation already belongs to a different scan.")
        pts = (blockrank.plan(saved)["points"] if saved_phase == "grid"
               else [{"pos":"Lookup","body":saved}])
        if op == "record":
            pos = req.get("pos")
            if pos not in [p["pos"] for p in pts]:
                raise ValueError("Unknown scan point.")
            run = req.get("run")
            if not isinstance(run, dict):
                raise ValueError("Expected a Monid run.")
            value = compact(run)
            # Serialize receipt reconciliation for concurrent deliveries to the same pin.
            db.execute("BEGIN IMMEDIATE")
            old = db.execute("SELECT run FROM pins WHERE job=? AND pos=?", (job, pos)).fetchone()
            if old:
                previous = json.loads(old[0])
                if previous["runId"] != value["runId"]:
                    raise ValueError("A different run is already recorded at this point.")
                before, after = previous["status"], value["status"]
                if before in TERMINAL:
                    # A spilled completion may later be enriched with its decoded page.
                    enrich = (before == after == "COMPLETED"
                              and not previous.get("output") and value.get("output"))
                    if not enrich:
                        return {"job": job, "pos": pos, "status": before}
                    value = {**previous, **value}
                elif after in IN_PROGRESS and IN_PROGRESS[before] > IN_PROGRESS[after]:
                    return {"job": job, "pos": pos, "status": before}
            db.execute("INSERT INTO pins VALUES (?,?,?) ON CONFLICT(job,pos) DO UPDATE SET run=excluded.run",
                       (job, pos, json.dumps(value, separators=(",",":"))))
            return {"job":job, "pos":pos, "status":value["status"]}
        rows = db.execute("SELECT pos,run FROM pins WHERE job=?", (job,))
        runs = {pos:json.loads(val) for pos,val in rows}
        if op == "report":
            if saved_phase == "lookup":
                return blockrank.handle({"action":"candidates","run":runs.get("Lookup")}, root)
            return blockrank.handle(dict(saved, action="scan", runs=runs, save=True), root)
        if op in ("who", "competitor", "redraw"):
            if saved_phase != "grid":
                raise ValueError("This follow-up needs a grid job, not a listing lookup.")
            report = blockrank.scan(dict(saved, runs=runs))
            if op == "who":
                return blockrank.lookup(report, req)
            if op == "competitor":
                return blockrank.competitor(report, req)
            return report
        if op not in ("open", "status"):
            raise ValueError("Use open, status, record, report, who, competitor or redraw.")
        calls = []
        for pt in pts:
            pos = pt["pos"]
            result = runs.get(pos, {})
            calls.append({"pos":pos,"input":{"body":pt["body"]},"maxCost":0.002,
                          "idempotencyKey":"blockrank-" + job + "-" + pos,
                          "runId":result.get("runId"),"status":result.get("status")})
        return {"job":job,"calls":calls}


if __name__ == "__main__":
    try:
        print(json.dumps(handle(json.load(sys.stdin), Path.home() / ".blockrank"), ensure_ascii=False))
    except (ValueError, OSError, sqlite3.Error) as exc:
        print(json.dumps({"error":str(exc)}), file=sys.stderr)
        sys.exit(1)
