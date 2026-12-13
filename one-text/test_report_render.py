"""Offline report tests using a fictional storefront and generated rows."""
import csv
import io
import re
import unittest
from urllib.parse import parse_qs, urlsplit

from PIL import Image

from report_pdf import make_pdf
from report_render import ORDER, prep, render


def fixture():
    shop = "Example Cafe"
    sample_time = "2026-01-18T17:05:00Z"
    points = []
    for index, pos in enumerate(ORDER):
        latitude = 40 + (1 - index // 3) * 0.007
        longitude = -74 + (index % 3 - 1) * 0.009
        match = {"Shop": 1, "W": 4}.get(pos)
        count = {"NW": 4, "NE": 2, "E": 20}.get(pos, 5)
        value = f"#{match}" if match else ">20" if count == 20 else ">5" if count >= 5 else "?"
        rows = []
        for rank in range(1, count + 1):
            title = shop if rank == match else f"Test Cafe {rank}"
            place_id = "fixture-shop" if rank == match else f"fixture-{pos}-{rank}"
            rows.append([rank, title, place_id, latitude, longitude, 4.5, 27,
                         f"{rank} Example Street, Example, NY", "Cafe"])
        points.append({"pos": pos, "rank": match, "value": value, "returned": count,
                       "leaders": [r[:2] for r in rows[:3]], "coords": [latitude, longitude],
                       "observed": sample_time, "rows": rows})
    return {"state": "partial", "listing": {"business": shop, "place_id": "fixture-shop",
            "address": "123 Example St, Example, NY 10000"}, "keyword": "coffee",
            "sampled_at": sample_time, "queries_completed": 9, "checked_count": 7,
            "cost_usd": 0.02, "points": points}


class ReportTests(unittest.TestCase):
    def test_caption_uses_receipts_and_separate_measurable_denominators(self):
        report = fixture()
        pts = prep(report)
        self.assertEqual(report["headline"], "#1 at the shop. #4 half a mile west.")
        self.assertIn("Test Cafe 1 leads there.", report["caption"])
        self.assertIn("Jan 18, 2026 · 12:05 PM EST · 2¢ Monid data", report["caption"])
        self.assertIn("Example Cafe · “coffee”", report["caption"])
        self.assertEqual(report["top3"], [1, 8])  # Four known competitors can rule out top three.
        self.assertEqual(report["top5"], [2, 7])  # Four cannot rule out a fifth-place rank.
        self.assertEqual([pts[p]["value"] for p in ("NW", "N", "Shop", "E")],
                         ["?", ">5", "#1", ">20"])
        report["saved"] = True
        prep(report)
        self.assertIn("Saved result", report["caption"])
        self.assertNotIn("2¢", report["caption"])

    def test_inconsistent_inputs_cannot_render_a_verified_report(self):
        def bad_gap(q):
            # 20 supplied listings alone do not prove all of ranks 1 through 20.
            q["points"][5]["rows"][-1][0] = 19

        changes = {
            "missing grid position": lambda q: q["points"].pop(),
            "duplicate position": lambda q: q["points"][0].update(pos="N"),
            "out-of-range rank": lambda q: q["points"][4].update(rank=21, value="#21"),
            "mismatched target": lambda q: q["points"][4]["rows"][0].__setitem__(2, "another-id"),
            "inconsistent leaders": lambda q: q["points"][4].update(leaders=[[1, "Invented"]]),
            "insufficient >5": lambda q: q["points"][0].update(value=">5"),
            "incomplete >20": bad_gap,
            "no successful queries": lambda q: q.update(queries_completed=0),
            "missing timezone": lambda q: q.update(sampled_at="2026-01-18T17:05:00"),
        }
        for label, alter in changes.items():
            with self.subTest(label=label):
                report = fixture()
                alter(report)
                with self.assertRaises(ValueError):
                    render(report, "csv")

    def test_csv_quotes_user_text_and_preserves_numeric_values(self):
        report = fixture()
        report["keyword"] = "  =1+1"
        row = report["points"][0]["rows"][0]
        row[1], row[2], row[7], row[8] = '@A, "B"', "＋unsafe", "\t-Sample", "=SUM(A1)"
        report["points"][0]["leaders"][0] = row[:2]
        raw = render(report, "csv")
        self.assertTrue(raw.startswith(b"\xef\xbb\xbf"))
        records = list(csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))))
        self.assertEqual(len(records), sum(p["returned"] for p in report["points"]))
        first = records[0]
        self.assertEqual(first["Keyword"], "'=1+1")
        self.assertEqual(first["Listing"], "'"+row[1])
        self.assertEqual(first["Address"], "'-Sample")
        self.assertEqual(first["Category"], "'=SUM(A1)")
        self.assertEqual(first["Google Place ID"], "'＋unsafe")
        self.assertEqual(float(first["Search longitude"]), report["points"][0]["coords"][1])
        self.assertEqual((first["Position"], first["Target rank or bound"]), ("1", "?"))

    def test_png_is_decodable_and_contains_the_grid(self):
        data = render(fixture(), "png")
        with Image.open(io.BytesIO(data)) as image:
            self.assertEqual((image.format, image.mode, image.size), ("PNG", "RGB", (1260, 1680)))
            image.load()
            # Flat interior fill away from the rank glyphs distinguishes unknown, top three and outside.
            colors = {image.getpixel((x * 3, (y - 76) * 3)) for x, y in [(97, 208), (210, 321), (323, 321)]}
            self.assertEqual(len(colors), 3)

    def test_pdf_has_clickable_grid_detail_pages_and_nine_coordinate_links(self):
        report = fixture()
        pdf = render(report, "pdf")
        self.assertTrue(pdf.startswith(b"%PDF-1.4"))
        xref = int(re.search(rb"startxref\s+(\d+)\s+%%EOF\s*$", pdf).group(1))
        self.assertEqual(pdf[xref:xref + 4], b"xref")
        # Validate destinations using the PDF's own xref table so data in the embedded image is ignored.
        entries = re.findall(rb"(?m)^(\d{10}) 00000 n ", pdf[xref:])
        starts = [int(item) for item in entries]
        objects = {i + 1: pdf[start:end] for i, (start, end) in enumerate(zip(starts, starts[1:] + [xref]))}
        page_tree = next(obj for obj in objects.values() if b"/Type/Pages " in obj)
        page_ids = [int(v) for v in re.findall(rb"(\d+) 0 R", re.search(rb"/Kids \[(.*?)\]", page_tree).group(1))]
        self.assertEqual(len(page_ids), 7)
        cover = objects[page_ids[0]]
        self.assertEqual(cover.count(b"/Subtype/Link"), 12)
        dests = [int(x) for x in re.findall(rb"/Dest \[(\d+) 0 R /Fit\]", cover)]
        self.assertEqual(dests, [page_ids[1]] * 3 + [page_ids[2]] * 3 + [page_ids[3]] * 3 + page_ids[4:])
        coords = []
        for page_id in page_ids[1:]:
            page = objects[page_id]
            self.assertIn(f"/Dest [{page_ids[0]} 0 R /Fit]".encode(), page)
            for raw in re.findall(rb"/URI \(([^)]+)\)", page):
                url = urlsplit(raw.decode())
                self.assertEqual((url.scheme, url.netloc, url.path), ("https", "www.google.com", "/maps/search/"))
                xy = parse_qs(url.query)["query"][0].split(",")
                coords.append([float(v) for v in xy])
        self.assertEqual(coords, [p["coords"] for p in report["points"]])
        with self.assertRaisesRegex(ValueError, "JPEG"):
            make_pdf(b"invalid cover", report)


if __name__ == "__main__":
    unittest.main()
