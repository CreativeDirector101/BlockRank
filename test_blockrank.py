import copy
import tempfile
import unittest
from pathlib import Path

from blockrank import handle


class BlockRankTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.storage = Path(self.tmp.name) / "contact-a"
        self.target = "ChIJ-A"
        self.settings = {"action": "plan", "lat": 40.711635, "lon": -73.957782, "keyword": "pizza"}
        self.grid = handle(self.settings, self.storage)["points"]

    def run_at(self, p, ids):
        hits = [{"type": "maps_search", "rank_group": i, "rank_absolute": i + 1,
                 "title": "Same brand" if pid in (self.target, "ChIJ-other-branch") else f"Cafe {pid}",
                 "place_id": pid, "address": f"{i} Main St", "latitude": p["lat"],
                 "longitude": p["lon"]} for i, pid in enumerate(ids, 1)]
        hits.insert(0, {"type": "paid", "rank_group": 1, "title": "Paid", "place_id": self.target})
        return {"status": "COMPLETED", "providerResponse": {"httpStatus": 200},
                "provider": "dataforseo", "endpoint": "/serp/google-maps",
                "output": [{"type": "maps", "keyword": "pizza",
                            "check_url": f"https://google.com/maps/search/pizza/@{p['lat']},{p['lon']},17z?hl=en",
                            "datetime": "2026-12-11 20:42:06 +00:00", "items": hits}]}

    def test_center_and_spacing(self):
        self.assertEqual(len(self.grid), 9)
        self.assertEqual(self.grid[4]["pos"], "Shop")
        self.assertEqual(self.grid[4]["body"]["location_coordinate"], "40.711635,-73.957782,1000")
        self.assertAlmostEqual(self.grid[0]["lat"] - self.grid[4]["lat"], .007237, places=5)
        self.assertEqual(len({(p["lat"], p["lon"]) for p in self.grid}), 9)
        for value in (float("inf"), True, 90, "40"):
            with self.assertRaises(ValueError):
                handle(dict(self.settings, lat=value), self.storage)

    def test_realistic_scan_and_followups(self):
        runs = {p["pos"]: self.run_at(p, ["P1", "ChIJ-other-branch", "P3", "P4", "P5"]) for p in self.grid}
        runs["Shop"] = self.run_at(self.grid[4], [self.target, "P2", "P3", "P4", "P5"])
        runs["N"] = self.run_at(self.grid[1], ["P1", self.target, "P3", "P4", "P5"])
        candidates = handle({"action": "candidates", "run": runs["Shop"]}, self.storage)["candidates"]
        self.assertEqual(candidates[0]["place_id"], self.target)
        scan = dict(self.settings, action="scan", business="Same brand", place_id=self.target, runs=runs, save=True)
        report = handle(scan, self.storage)
        self.assertEqual((report["checked_count"], report["top_three_count"]), (9, 2))
        self.assertEqual(handle({"action": "last"}, self.storage), report)
        north = handle({"action": "who", "pos": "north"}, self.storage)
        self.assertEqual([h["title"] for h in north["ahead"]], ["Cafe P1"])
        west = handle({"action": "who", "pos": "w"}, self.storage)
        self.assertIsNone(west["target_rank"])
        self.assertEqual(len(west["ahead"]), 5)
        self.assertEqual(handle({"action": "who", "pos": "center"}, self.storage)["ahead"], [])
        self.assertEqual(len(handle({"action": "competitor", "name": "SAME BRAND"}, self.storage)["candidates"]), 2)
        self.assertEqual(handle({"action": "competitor", "place_id": self.target}, self.storage)["sampled_ranks"]["N"], 2)
        with self.assertRaisesRegex(ValueError, "No scan saved"):
            handle({"action": "last"}, self.storage.parent / "contact-b")
        handle(dict(scan, runs={}), self.storage)
        self.assertEqual(handle({"action": "last"}, self.storage), report)

    def test_partial_and_misassigned_results(self):
        p = self.grid[0]
        short = self.run_at(p, ["P1", "P2"])
        other = self.run_at(self.grid[1], ["P1", "P2", self.target])
        wrong_query = self.run_at(self.grid[6], ["P1", self.target])
        wrong_query["output"][0]["keyword"] = "coffee"
        http_error = self.run_at(self.grid[7], ["P1", self.target])
        http_error["providerResponse"]["httpStatus"] = 500
        runs = {"NW": short, "N": other, "W": other, "E": {"status": "RUNNING"},
                "S": http_error, "SW": wrong_query}
        req = dict(self.settings, action="scan", business="Same brand", place_id=self.target, runs=runs)
        report = handle(req, self.storage)
        self.assertEqual(report["checked_count"], 1)
        self.assertEqual(report["top_three_count"], 1)
        self.assertEqual(report["points"][0]["rank"], None)
        self.assertFalse(report["points"][0]["checked"])
        self.assertTrue(report["points"][1]["checked"])
        self.assertIn("Wrong search term or coordinates", report["points"][3]["issue"])
        self.assertIn("?", report["text"])

    def test_validated_input_coordinates(self):
        run = self.run_at(self.grid[4], [self.target])
        del run["output"][0]["check_url"]
        run["input"] = {"body": self.grid[4]["body"]}
        scan = dict(self.settings, action="scan", business="B", place_id=self.target,
                    runs={"Shop": {"structuredContent": run}})
        self.assertEqual(handle(scan, self.storage)["checked_count"], 1)
        bad = copy.deepcopy(scan)
        bad["runs"]["Shop"]["structuredContent"]["input"]["body"]["location_coordinate"] = "19,20,1000"
        self.assertEqual(handle(bad, self.storage)["checked_count"], 0)
        conflicting = copy.deepcopy(scan)
        conflicting["runs"]["Shop"]["structuredContent"]["output"][0]["check_url"] = "https://google.com/maps/search/pizza/@19,20,17z"
        self.assertEqual(handle(conflicting, self.storage)["checked_count"], 0)

    def test_competitors_when_earlier_results_missing(self):
        north = self.run_at(self.grid[1], ["C1", "C2", self.target])
        east = self.run_at(self.grid[5], ["C1", "C2", self.target])
        north["output"][0]["items"] = north["output"][0]["items"][-1:]
        east["output"][0]["items"] = east["output"][0]["items"][-2:]
        west = self.run_at(self.grid[3], ["other1", "other2", "other3", "other4", "other5"])
        req = dict(self.settings, action="scan", business="Same brand", place_id=self.target,
                   runs={"N": north, "E": east, "W": west}, save=True)
        handle(req, self.storage)
        lookup = handle({"action": "who", "pos": "N"}, self.storage)
        self.assertEqual((lookup["target_rank"], lookup["ahead"], lookup["missing_ranks_ahead"]), (3, [], [1, 2]))
        self.assertNotIn("ranked first", lookup["text"])
        lookup = handle({"action": "who", "pos": "E"}, self.storage)
        self.assertEqual(([h["rank"] for h in lookup["ahead"]], lookup["missing_ranks_ahead"]), ([2], [1]))
        comp = handle({"action": "competitor", "place_id": "C2"}, self.storage)
        self.assertEqual((comp["coverage"]["N"], comp["coverage"]["E"], comp["coverage"]["W"]),
                         ("unverified", "ranked", "outside_top_five"))

    def test_malformed_source_fields(self):
        for field, bad in [("keyword", None), ("keyword", {}), ("check_url", 123), ("check_url", "https://[bad")]:
            with self.subTest(field=field, bad=bad):
                run = self.run_at(self.grid[4], [self.target])
                run["output"][0][field] = bad
                req = dict(self.settings, action="scan", business="B", place_id=self.target, runs={"Shop": run})
                self.assertEqual(handle(req, self.storage)["checked_count"], 0)
        for attrs in [{"providerResponse": ["bad"]}, {"input": 101}, {"input": {"body": "bad"}},
                      {"input": {"body": {"location_coordinate": [2, 3]}}}]:
            with self.subTest(attrs=attrs):
                run = dict(self.run_at(self.grid[4], [self.target]), **attrs)
                req = dict(self.settings, action="scan", business="B", place_id=self.target, runs={"Shop": run})
                self.assertEqual(handle(req, self.storage)["checked_count"], 0)


if __name__ == "__main__":
    unittest.main()
