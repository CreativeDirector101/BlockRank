"""BlockRank agent tool. Send one JSON object on stdin; get one JSON object on stdout.

plan: {action, lat, lon, keyword} => points with ready-to-use Maps request bodies.
candidates: {action, run} => listing identity + coordinates from a name/address search.
scan: {action, business, place_id, keyword, lat, lon, runs, save?} => verified report.
runs is keyed by NW/N/NE/W/Shop/E/SW/S/SE. Pass the Monid run or its complete
structuredContent, including output and input or the provider's Maps check_url.
last: {action} => latest saved scan in this contact's own sandbox.
who: {action, pos} => ordered competitors ahead at a compass point.
competitor: {action, name} or {action, place_id} => rankings across the sampled grid.
"""

import json
import math
import os
import re
import sys
import tempfile
from pathlib import Path
from urllib.parse import unquote_plus, urlparse


POINTS = (
    ("NW", 1, -1), ("N", 1, 0), ("NE", 1, 1),
    ("W", 0, -1), ("Shop", 0, 0), ("E", 0, 1),
    ("SW", -1, -1), ("S", -1, 0), ("SE", -1, 1),
)
NAMES = dict(zip((p[0] for p in POINTS), (
    "northwest", "north", "northeast", "west", "shop", "east",
    "southwest", "south", "southeast",
)))
HALF_MILE_METRES = 804.672


def string(value, name, limit=300):
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValueError(f"Supply a nonempty {name} (up to {limit} characters).")
    return value.strip()


def coordinate(value, name, low, high):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"Supply numeric {name}.")
    if not math.isfinite(value) or not low <= value <= high:
        raise ValueError(f"{name} must be between {low} and {high}.")
    return value


def plan(req):
    lat = coordinate(req.get("lat"), "latitude", -85, 85)
    lon = coordinate(req.get("lon"), "longitude", -180, 180)
    keyword = string(req.get("keyword"), "search term", 700)
    dlat = HALF_MILE_METRES / 111195
    dlon = dlat / math.cos(math.radians(lat))
    points = []
    for pos, north, east in POINTS:
        y = round(lat + north * dlat, 6)
        x = round((lon + east * dlon + 180) % 360 - 180, 6)
        body = {"keyword": keyword, "location_coordinate": f"{y},{x},1000",
                "language_code": "en", "depth": 5, "search_this_area": True}
        points.append({"pos": pos, "lat": y, "lon": x, "body": body})
    return {"keyword": keyword, "points": points}


def result(run):
    if not isinstance(run, dict):
        raise ValueError("No completed Monid result.")
    run = run.get("structuredContent", run)
    if not isinstance(run, dict) or run.get("status") != "COMPLETED":
        raise ValueError("No completed Monid result.")
    if run.get("provider", "dataforseo") != "dataforseo" or run.get("endpoint", "/serp/google-maps") != "/serp/google-maps":
        raise ValueError("Unexpected Monid endpoint.")
    provider_response = run.get("providerResponse")
    if provider_response is not None and not isinstance(provider_response, dict):
        raise ValueError("Invalid Maps provider response.")
    status = (provider_response or {}).get("httpStatus")
    if status is not None and not (isinstance(status, int) and 200 <= status < 300):
        raise ValueError("Maps provider reported an error.")
    output = run.get("output")
    if not isinstance(output, list) or len(output) != 1 or not isinstance(output[0], dict):
        raise ValueError("Expected one decoded Maps result page.")
    page = output[0]
    if page.get("type") != "maps" or not isinstance(page.get("items"), list):
        raise ValueError("Maps listings unavailable.")
    return run, page


def listings(page):
    hits = []
    used = set()
    for item in page["items"]:
        if not isinstance(item, dict) or item.get("type") != "maps_search":
            continue
        rank = item.get("rank_group")
        if type(rank) is not int or not 1 <= rank <= 5 or rank in used:
            continue
        title = item.get("title")
        if not isinstance(title, str) or not title.strip():
            continue
        used.add(rank)
        place_id = item.get("place_id")
        hits.append({"rank": rank, "title": title,
                     "place_id": place_id if isinstance(place_id, str) else None,
                     "address": item.get("address"), "lat": item.get("latitude"),
                     "lon": item.get("longitude")})
    return sorted(hits, key=lambda h: h["rank"])


def source_matches(page, run, point, keyword):
    term = page.get("keyword")
    if not isinstance(term, str) or term.strip().casefold() != keyword.casefold():
        return False
    run_input = run.get("input", {})
    if not isinstance(run_input, dict):
        return False
    body = run_input.get("body", {})
    if not isinstance(body, dict):
        return False
    evidence = []
    coords = body.get("location_coordinate")
    if coords is not None:
        if not isinstance(coords, str):
            return False
        evidence.append(coords.split(",")[:2])
    check_url = page.get("check_url")
    if check_url is not None:
        if not isinstance(check_url, str):
            return False
        url = urlparse(check_url)
        match = re.search(r"/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),", unquote_plus(url.path))
        if url.scheme != "https" or url.hostname not in ("google.com", "www.google.com") or not match:
            return False
        evidence.append(match.groups())
    try:
        # Allow roughly 11 m for provider rounding; every supplied coordinate must agree.
        return bool(evidence) and all(len(pair) == 2 and abs(float(pair[0]) - point["lat"]) < 0.0001
                                      and abs(float(pair[1]) - point["lon"]) < 0.0001 for pair in evidence)
    except (TypeError, ValueError):
        return False


def scan(req):
    business = string(req.get("business"), "business")
    place_id = string(req.get("place_id"), "Google place_id")
    runs = req.get("runs")
    if not isinstance(runs, dict) or not set(runs).issubset(NAMES):
        raise ValueError("Supply Maps runs keyed by the planned compass positions.")
    grid = plan(req)
    points = []
    for planned in grid["points"]:
        p = {k: planned[k] for k in ("pos", "lat", "lon")}
        p.update(rank=None, checked=False, items=[], timestamp=None)
        try:
            run, page = result(runs.get(p["pos"]))
            if not source_matches(page, run, p, grid["keyword"]):
                raise ValueError("Wrong search term or coordinates.")
            p["items"] = listings(page)
            p["timestamp"] = page.get("datetime")
            p["rank"] = next((h["rank"] for h in p["items"] if h["place_id"] == place_id), None)
            p["checked"] = p["rank"] is not None or (len(p["items"]) == 5 and all(h["place_id"] for h in p["items"]))
            if not p["checked"]:
                p["issue"] = "Fewer than five identifiable listings returned."
        except ValueError as err:
            p["issue"] = str(err)
        points.append(p)
    checked = sum(p["checked"] for p in points)
    top = sum(p["rank"] is not None and p["rank"] <= 3 for p in points)
    cells = [f"{p['pos']} {p['rank'] or ('>5' if p['checked'] else '?')}" for p in points]
    rows = ["  ·  ".join(cells[i:i+3]) for i in (0, 3, 6)]
    summary = f"{business} · {grid['keyword']}\n" + "\n".join(rows)
    summary += f"\nTop 3 at {top}/{checked} checked pins." if checked else "\nNo pins verified."
    summary += "\n½-mile spacing. >5 = outside top five. ? = unverified."
    return {"business": business, "place_id": place_id, "keyword": grid["keyword"],
            "points": points, "checked_count": checked, "top_three_count": top, "text": summary}


def lookup(report, req):
    raw = string(req.get("pos"), "position", 25).casefold().replace(" ", "").replace("-", "")
    if raw in ("center", "centre", "attheshop"):
        raw = "shop"
    p = next((p for p in report["points"] if raw in (p["pos"].lower(), NAMES[p["pos"]])), None)
    if not p:
        raise ValueError("Choose north, south, east, west, a diagonal, or the shop.")
    if not p["checked"]:
        return {"pos": p["pos"], "checked": False, "text": "The shop’s position could not be verified at that point."}
    ahead = [h for h in p["items"] if p["rank"] is None or h["rank"] < p["rank"]]
    limit = 6 if p["rank"] is None else p["rank"]
    missing = sorted(set(range(1, limit)) - {h["rank"] for h in ahead})
    if p["rank"] == 1:
        text = f"{report['business']} ranked first."
    else:
        observation = (f"{report['business']} ranked #{p['rank']}."
                       if p["rank"] else f"{report['business']} was outside the top five.")
        parts = [observation]
        if ahead:
            parts.append("Ahead: " + ", ".join(f"#{h['rank']} {h['title']}" for h in ahead) + ".")
        if missing:
            parts.append("Unverified positions: " + ", ".join(f"#{n}" for n in missing) + ".")
        text = " ".join(parts)
    return {"pos": p["pos"], "checked": True, "target_rank": p["rank"], "ahead": ahead,
            "missing_ranks_ahead": missing, "text": text}


def competitor(report, req):
    place_id = req.get("place_id")
    name = None if place_id else string(req.get("name"), "competitor name").casefold()
    matches = {}
    for p in report["points"]:
        for h in p["items"]:
            if h["place_id"] and ((place_id and h["place_id"] == place_id)
                                  or (name and h["title"].casefold() == name)):
                matches[h["place_id"]] = h
    if not matches:
        return {"text": "No exact match in this scan's sampled results."}
    if len(matches) > 1:
        return {"text": "Several listings share this name. Choose the matching address.", "candidates": list(matches.values())}
    identifier, found = next(iter(matches.items()))
    ranks = {}
    coverage = {}
    descriptions = []
    for p in report["points"]:
        pos = p["pos"]
        hits = p["items"]
        rank = next((h["rank"] for h in hits if h["place_id"] == identifier), None)
        ranks[pos] = rank
        if rank is not None:
            coverage[pos] = "ranked"
            descriptions.append(f"{pos} #{rank}")
        elif len(hits) == 5 and all(h["place_id"] for h in hits):
            coverage[pos] = "outside_top_five"
            descriptions.append(f"{pos} >5")
        else:
            coverage[pos] = "unverified"
            descriptions.append(f"{pos} ?")
    return {"title": found["title"], "place_id": identifier, "sampled_ranks": ranks,
            "coverage": coverage, "text": ", ".join(descriptions) + ". >5 = outside top five. ? = unverified."}


def handle(req, directory):
    if not isinstance(req, dict):
        raise ValueError("Expected a JSON object.")
    action = req.get("action")
    if action == "plan":
        return plan(req)
    if action == "candidates":
        _, page = result(req.get("run"))
        return {"candidates": [h for h in listings(page) if h["place_id"] and h["lat"] is not None and h["lon"] is not None]}
    latest = directory / "last.json"
    if action == "scan":
        if "save" in req and type(req["save"]) is not bool:
            raise ValueError("save must be true or false.")
        report = scan(req)
        if req.get("save") and report["checked_count"]:
            directory.mkdir(parents=True, exist_ok=True, mode=0o700)
            with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=directory, delete=False) as f:
                try:
                    json.dump(report, f, ensure_ascii=False)
                    f.close()
                    os.replace(f.name, latest)
                finally:
                    Path(f.name).unlink(missing_ok=True)
        return report
    if action not in ("who", "last", "competitor"):
        raise ValueError("Use plan, candidates, scan, last, who or competitor.")
    if not latest.exists():
        raise ValueError("No scan saved for this conversation.")
    report = json.loads(latest.read_text(encoding="utf-8"))
    if action == "who":
        return lookup(report, req)
    if action == "competitor":
        return competitor(report, req)
    return report


if __name__ == "__main__":
    try:
        print(json.dumps(handle(json.load(sys.stdin), Path.home() / ".blockrank"), ensure_ascii=False))
    except (OSError, ValueError) as e:
        print(json.dumps({"error": str(e)}), file=sys.stderr)
        sys.exit(1)
