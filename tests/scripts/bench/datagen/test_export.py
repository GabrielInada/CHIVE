"""Check the files a benchmark runner would read."""

import csv
import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from scripts.bench.datagen.__main__ import main


class ExportTests(unittest.TestCase):
    def test_export_writes_portable_csv_prefixes_and_a_matching_manifest(self):
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / "datasets"
            main(["--output", str(output), "--sizes", "300", "100"])
            manifest = json.loads((output / "manifest.json").read_bytes())
            self.assertEqual(manifest["dataset"], "core")
            self.assertEqual(manifest["seed"], 358)
            self.assertEqual(manifest["parameters"]["bitGenerator"], "PCG64")
            self.assertEqual(manifest["parameters"]["nodes"], 50)
            self.assertEqual(manifest["versions"], {
                "datagen": "0.1.0", "python": "3.15.3", "numpy": "2.5.5", "scipy": "1.18.1",
            })
            self.assertEqual([entry["rows"] for entry in manifest["files"]], [100, 300])
            previous = b""
            for entry in manifest["files"]:
                data = (output / entry["file"]).read_bytes()
                self.assertTrue(data.startswith(previous))
                self.assertNotIn(b"\r", data)
                self.assertEqual(len(data), entry["bytes"])
                self.assertEqual(hashlib.sha256(data).hexdigest(), entry["sha256"])
                self.assertEqual(len(data.splitlines()) - 1, entry["rows"])
                self.assertEqual(data.splitlines()[0].decode().split(","), manifest["columns"])
                previous = data
            self.assertEqual(
                manifest["files"][0]["sha256"],
                "ee271600d1fcaa3e2d813074953ea626bda5cc446e8a278a2c3a1b644ab0b943",
            )

    def test_profiles_describe_the_serialized_rows_at_each_size(self):
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp)
            main(["--output", temp, "--sizes", "100", "300"])
            manifest = json.loads((output / "manifest.json").read_bytes())
            for entry in manifest["files"]:
                with (output / entry["file"]).open(encoding="ascii", newline="") as stream:
                    rows = list(csv.DictReader(stream))
                profile = entry["profile"]
                for name, column in profile["columns"].items():
                    self.assertEqual(column["distinct"], len({row[name] for row in rows}))
                    self.assertEqual(column["missingRate"], 0)
                values = sorted(float(row["x"]) for row in rows)
                half = len(values) // 2
                x = profile["columns"]["x"]
                self.assertEqual(x["min"], values[0])
                self.assertEqual(x["max"], values[-1])
                self.assertAlmostEqual(x["median"], (values[half - 1] + values[half]) / 2)
                self.assertLess(x["q25"], x["median"])
                self.assertLess(x["median"], x["q75"])
                graph = profile["graph"]
                self.assertEqual(graph["nodes"], 50)
                self.assertEqual(graph["links"], len(rows))
                self.assertEqual(graph["selfLoops"], 0)
                degree = len(rows) // 50
                for direction in ("inDegree", "outDegree"):
                    self.assertEqual(graph[direction], {"min": degree, "max": degree, "mean": degree})
