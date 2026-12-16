"""Exercise CSV shape, data loss and graph cases against the CHIVE row contract."""

import csv
import io
import unittest
from collections import Counter

import numpy as np

from scripts.bench.datagen import core
from scripts.bench.datagen.profile import profile
from scripts.bench.datagen.variations import vary


def serialize(data):
    with io.StringIO() as out:
        core.write_csv(out, data)
        return list(csv.DictReader(io.StringIO(out.getvalue())))


class IngestTests(unittest.TestCase):
    def test_each_column_has_one_blank_per_ten_rows_and_valid_links_only(self):
        base = core.generate(300)
        missing = vary(base, "missing-10")
        rows = serialize(missing)
        original = serialize(base)
        summary = profile(missing)
        for key in base:
            for start in range(0, 300, 10):
                self.assertEqual(sum(row[key] == "" for row in rows[start:start + 10]), 1)
            for row, full in zip(rows, original, strict=True):
                self.assertIn(row[key], ("", full[key]))
            values = {row[key] for row in rows if row[key]}
            self.assertEqual(summary["columns"][key]["missingRate"], 0.1)
            self.assertEqual(summary["columns"][key]["distinct"], len(values))
        links = [row for row in rows if row["source"] and row["target"]]
        self.assertEqual(summary["graph"]["links"], len(links))
        self.assertLess(len(links), 270)

    def test_width_and_text_length_change_separately(self):
        base = core.generate(100)
        wide = vary(base, "wide-50")
        long_text = vary(base, "long-text")
        self.assertEqual(len(wide), 50)
        self.assertEqual(len(long_text), 8)
        self.assertEqual(len({col.tobytes() for col in wide.values()}), 50)
        summary = profile(wide)
        self.assertEqual(len(summary["columns"]), 50)
        self.assertEqual(profile(long_text)["columns"]["category"]["distinct"], 40)
        for row, extra, longer in zip(serialize(base), serialize(wide), serialize(long_text), strict=True):
            self.assertEqual({key: extra[key] for key in row}, row)
            label = longer["category"]
            self.assertEqual(len(label), 128)
            self.assertTrue(label.startswith(row["category"]))
            self.assertEqual(row | {"category": label}, longer)


class GraphTests(unittest.TestCase):
    def test_paired_rank_degrees_and_uniform_node_count(self):
        base = core.generate(30_000)
        for nodes, shape in ((50, "power-law"), (500, "power-law"), (500, "uniform")):
            name = f"graph-{nodes}-{shape}"
            with self.subTest(dataset=name):
                data = vary(base, name)
                for key in set(base) - {"source", "target"}:
                    np.testing.assert_array_equal(base[key], data[key])
                self.assertTrue(np.all(data["source"] != data["target"]))
                for size in (1000, 3000, 10_000, 30_000):
                    source = np.bincount(data["source"][:size])[1:]
                    target = np.bincount(data["target"][:size])[1:]
                    self.assertEqual(len(source), nodes)
                    self.assertGreaterEqual(min(source), 1)
                    np.testing.assert_array_equal(source, target)
                    weights = np.arange(1, nodes + 1) ** (-0.5 if shape == "power-law" else 0.0)
                    self.assertTrue(np.all(abs(source - size * weights / weights.sum()) < 1))
                counts = Counter(row["source"] for row in serialize(vary(core.generate(1000), name)))
                self.assertEqual(len(counts), nodes)
                self.assertIn(f"N{nodes:03d}", counts)
                self.assertEqual(profile(data)["graph"]["nodes"], nodes)
