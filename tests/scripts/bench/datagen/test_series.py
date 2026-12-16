"""File-level checks for the suite of named benchmark variations."""

import csv
import hashlib
import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

from scripts.bench.datagen.__main__ import main
from scripts.bench.datagen.variations import VARIANTS


class SeriesTests(unittest.TestCase):
    def setUp(self):
        self.output = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(redirect_stdout(io.StringIO()))

    def generate(self, *args):
        main(["--output", str(self.output), *args])

    def read(self, name):
        return json.loads((self.output / name / "manifest.json").read_bytes())

    def test_category_suite_keeps_the_core_manifest_and_profiles_every_category(self):
        self.generate("--sizes", "100")
        original = (self.output / "manifest.json").read_bytes()
        self.generate("--datasets", "categories")
        self.assertEqual((self.output / "manifest.json").read_bytes(), original)
        for count in (10, 100, 1000):
            for shape in ("uniform", "zipf"):
                name = f"categories-{count}-{shape}"
                manifest = self.read(name)
                self.assertEqual(manifest["parameters"]["categories"], count)
                self.assertEqual(manifest["parameters"]["frequency"], shape)
                self.assertEqual(set(manifest["charts"]), {"bar", "pie", "treemap", "bubble"})
                entry, = manifest["files"]
                self.assertEqual(entry["profile"]["columns"]["category"]["distinct"], count)
                with (self.output / name / entry["file"]).open(encoding="ascii") as stream:
                    rows = csv.DictReader(stream)
                    self.assertEqual(len({row["category"] for row in rows}), count)

    def test_unavailable_size_is_reported_before_writing_any_files(self):
        with redirect_stderr(io.StringIO()) as message, self.assertRaises(SystemExit):
            self.generate("--datasets", "core", "categories-1000-zipf", "--sizes", "100")
        self.assertIn("categories-1000-zipf needs at least 10000 rows", message.getvalue())
        self.assertFalse(list(self.output.iterdir()))

    def test_all_manifests_have_real_files_and_chart_properties_are_covered(self):
        self.generate("--datasets", "all", "--sizes", "10000")
        coverage = json.loads(Path("scripts/bench/datagen/workloads.json").read_bytes())
        measured = {key: set() for group in coverage.values() for key in group}
        for name in ("core", *VARIANTS):
            with self.subTest(dataset=name):
                folder = self.output if name == "core" else self.output / name
                manifest = json.loads((folder / "manifest.json").read_bytes())
                self.assertEqual(manifest["dataset"], name)
                self.assertTrue(manifest["charts"] or manifest["operations"])
                for workload in manifest["charts"] + manifest["operations"]:
                    measured[workload].add(manifest["property"])
                entry, = manifest["files"]
                data = (folder / entry["file"]).read_bytes()
                self.assertEqual(hashlib.sha256(data).hexdigest(), entry["sha256"])
                self.assertEqual(len(data), entry["bytes"])
                self.assertEqual(data.count(b"\n"), 10001)
                self.assertEqual(data.splitlines()[0].decode().split(","), manifest["columns"])
                self.assertEqual(list(entry["profile"]["columns"]), manifest["columns"])
        for group in coverage.values():
            for workload, properties in group.items():
                self.assertEqual(measured[workload], set(properties), workload)

    def test_default_variation_sizes_and_csv_hashes(self):
        golden = json.loads(Path(__file__).with_name("variation_hashes.json").read_bytes())
        self.assertEqual(set(golden), set(VARIANTS))
        self.generate("--datasets", *VARIANTS)
        for name, digest in golden.items():
            with self.subTest(dataset=name):
                entry, = self.read(name)["files"]
                expected_size = 1000 if name.startswith("graph-") else 10_000
                self.assertEqual(entry["rows"], expected_size)
                self.assertEqual(entry["sha256"], digest)

    def test_order_variants_sort_each_requested_size_separately(self):
        self.generate("--datasets", "x-sorted", "x-shuffled", "--sizes", "100", "300")
        for size in (100, 300):
            rows = []
            for name in ("x-sorted", "x-shuffled"):
                path = self.output / name / f"{name}-{size}.csv"
                with path.open(encoding="ascii") as stream:
                    rows.append(list(csv.reader(stream))[1:])
            self.assertCountEqual(*rows)
            xs = [float(row[2]) for row in rows[0]]
            self.assertEqual(xs, sorted(xs))
