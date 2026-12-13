import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from scan_session import handle


class ScanSessionTest(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.req = dict(action="open", phase="grid", request_id="distinct-quoted-operation",
                        keyword="pizza", lat=40, lon=-74, business="Sample", place_id="abc")

    def test_repeated_confirmation_uses_same_run_keys(self):
        first = handle(self.req, self.root)
        second = handle(self.req, self.root)
        self.assertEqual(first, second)
        self.assertEqual(len({item["idempotencyKey"] for item in first["calls"]}), 9)
        self.assertAlmostEqual(sum(item["maxCost"] for item in first["calls"]), 0.018)
        with self.assertRaisesRegex(ValueError, "different scan"):
            handle(dict(self.req, keyword="chocolate"), self.root)
        fresh = handle(dict(self.req, request_id="fresh-approval"), self.root)
        self.assertNotEqual(first["job"], fresh["job"])

    def test_lookup_saves_candidate_and_resumes(self):
        op = dict(action="open", phase="lookup", request_id="unique", query="Shop, city",
                  location_name="United States")
        begun = handle(op, self.root)
        self.assertEqual(begun["calls"][0]["input"]["body"]["depth"], 5)
        receipt = {"runId":"r1","status":"COMPLETED","output":[{"keyword":"Shop, city",
                   "type":"maps","items":[{"type":"maps_search","rank_group":1,"place_id":"xyz",
                   "title":"Shop","address":"Some street","latitude":40.0,"longitude":-74.0}]}]}
        request = dict(action="record", job=begun["job"], pos="Lookup", run=receipt)
        handle(request, self.root)
        handle(dict(request, run={"runId":"r1", "status":"RUNNING"}), self.root)
        self.assertEqual(handle(op, self.root)["calls"][0]["status"], "COMPLETED")
        result = handle(dict(action="report", job=begun["job"]), self.root)
        self.assertEqual(result["candidates"][0]["place_id"], "xyz")
        with self.assertRaisesRegex(ValueError, "different run"):
            handle(dict(request, run=dict(receipt, runId="r2")), self.root)
        other = self.root / "other-contact"
        with self.assertRaisesRegex(ValueError, "Unknown"):
            handle(dict(action="status", job=begun["job"]), other)

    def test_terminal_failures_ignore_late_receipts_and_out_of_order_polls(self):
        job = handle(self.req, self.root)["job"]
        record = dict(action="record", job=job, pos="E")
        for status in ("READY", "RUNNING", "STOPPING", "READY", "TIMED_OUT", "RUNNING", "COMPLETED"):
            handle(dict(record, run={"runId":"same", "status":status}), self.root)
        states = handle(dict(action="status", job=job), self.root)["calls"]
        self.assertEqual(next(c for c in states if c["pos"] == "E")["status"], "TIMED_OUT")
        with self.assertRaisesRegex(ValueError, "different run"):
            handle(dict(record, run={"runId":"replacement","status":"COMPLETED"}), self.root)

    def test_followup_uses_its_job_after_a_new_partial_or_failed_grid(self):
        job1 = handle(self.req, self.root)
        pin = next(p for p in job1["calls"] if p["pos"] == "E")
        hits = [{"type":"maps_search","title":"Other","place_id":"xyz","rank_group":1},
                {"type":"maps_search","title":"Sample","place_id":"abc","rank_group":2}]
        raw = {"runId":"east1","status":"COMPLETED","input":pin["input"],
               "output":[{"keyword":"pizza","type":"maps","items":hits}]}
        handle(dict(action="record", job=job1["job"], pos="E", run=raw), self.root)
        handle(dict(action="report", job=job1["job"]), self.root)
        job2 = handle(dict(self.req, keyword="other keyword", request_id="second"), self.root)["job"]
        handle(dict(action="record", job=job2, pos="E", run={"runId":"e2","status":"FAILED"}), self.root)
        self.assertEqual(handle(dict(action="report", job=job2), self.root)["checked_count"], 0)
        self.assertFalse(handle(dict(action="who", job=job2, pos="east"), self.root)["checked"])
        self.assertEqual(handle(dict(action="redraw", job=job2), self.root)["checked_count"], 0)
        self.assertNotIn("sampled_ranks", handle(dict(action="competitor",job=job2,name="Other"), self.root))
        who = handle(dict(action="who", job=job1["job"], pos="east"), self.root)
        self.assertEqual(who["ahead"][0]["title"], "Other")
        comp = handle(dict(action="competitor",job=job1["job"],name="Other"), self.root)
        self.assertEqual(comp["sampled_ranks"]["E"], 1)
