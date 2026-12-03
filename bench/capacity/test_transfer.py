"""Network-free checks for the offline TLS replay's transfer receipts."""

import json
import tempfile
import unittest
from pathlib import Path

from transfer import summarize


class Evidence(unittest.TestCase):
    def test_scopes_and_successful_byte_transfers_are_required(self):
        rows = [
            ["work", "raw", "HEAD", 404, 0],
            ["work", "raw", "PUT", 200, 10],
            ["work", "lake", "PUT", 200, 20],
            ["publish", "lake", "GET", 200, 20],
            ["publish", "cdn", "PUT", 200, 4],
        ]
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "trace"
            p.write_text("\n".join(json.dumps(r) for r in rows))
            self.assertEqual(summarize(p)["work.raw.PUT.200"], {"requests": 1, "bytes": 10})
            for bad in ([*rows[:4]], [*rows, ["work", "cdn", "GET", 200, 5]]):
                p.write_text("\n".join(json.dumps(r) for r in bad))
                with self.assertRaises(ValueError):
                    summarize(p)
