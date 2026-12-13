"""Exercise the scan journal and follow-ups against a saved Monid scan without API calls."""
import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from blockrank import handle as ask
from scan_session import handle as journal


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--card", type=Path, help="Also render the scan as a PNG (requires Pillow).")
    args = cli.parse_args()
    sample = Path(__file__).resolve().parent / "examples" / "williamsburg.json"
    fixture = json.loads(sample.read_text(encoding="utf-8"))
    spec = {k: fixture[k] for k in ("business", "place_id", "keyword", "lat", "lon")}
    with TemporaryDirectory() as tmp:
        folder = Path(tmp)
        job = journal(dict(spec, action="open", phase="grid", request_id="offline-williamsburg"), folder)["job"]
        for pos, observation in fixture["runs"].items():
            # Provider run identifiers stay private. All ranks and listing fields in the fixture
            # are real observations from the historical search.
            local_copy = dict(observation, runId="replay-" + pos)
            journal(dict(action="record", job=job, pos=pos, run=local_copy), folder)
        report = journal(dict(action="report", job=job), folder)
        print("Local replay of the December 11, 2026 Monid scan")
        print("\nWhere does L’industrie Pizzeria rank for pizza?\n" + report["text"])
        for message, request in [
            ("Who showed up ahead of me half a mile east?", {"action": "who", "pos": "east"}),
            ("Who beat me at my shop?", {"action": "who", "pos": "shop"}),
            ("Where did Vinnie's Pizzeria appear?", {"action": "competitor", "name": "Vinnie's Pizzeria"}),
        ]:
            print("\n" + message + "\n" + ask(request, folder)["text"])
        if args.card:
            from rankcard import draw_card
            draw_card(report, args.card)
            print("\nWrote", args.card)


if __name__ == "__main__":
    main()
