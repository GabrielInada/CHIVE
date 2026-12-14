"""Reproduce the approved CSVs and check the full shape of the core dataset."""

import csv
import hashlib
import io
import unittest
from collections import Counter

import numpy as np
from scipy import stats

from scripts.bench.datagen import core


def csv_bytes(size):
    stream = io.StringIO()
    core.write_csv(stream, core.generate(size))
    return stream.getvalue().encode("ascii")


class CoreTests(unittest.TestCase):
    def test_approved_csv_hashes_and_nested_sizes(self):
        expected = {
            100: "ee271600d1fcaa3e2d813074953ea626bda5cc446e8a278a2c3a1b644ab0b943",
            300: "bd024d47118d15153d5526090e0a309f2b92628bc971738ff007099d1c19bee1",
            1000: "e6e2a917bdf78eb6664f45d80e46b2100957ca67fb13f487617839f65c259f8d",
            3000: "0e2d5ea8abb774c7b39454604cc67693076e683f9b1273a4c9012d032c0fb6cf",
        }
        previous = b""
        for size, digest in expected.items():
            with self.subTest(size=size):
                data = csv_bytes(size)
                self.assertEqual(hashlib.sha256(data).hexdigest(), digest)
                self.assertTrue(data.startswith(previous))
                self.assertEqual(data.count(b"\n"), size + 1)
                previous = data

    def test_categories_have_stable_parents_and_balanced_blocks(self):
        rows = list(csv.DictReader(io.StringIO(csv_bytes(1000).decode("ascii"))))
        self.assertEqual(
            list(rows[0]), ["category", "group", "x", "y", "z", "value", "source", "target"]
        )
        for row in rows:
            category = int(row["category"][1:])
            self.assertEqual(row["group"], f"G{(category - 1) // 8 + 1:02d}")
        for size, frequencies in ((100, {2, 3}), (300, {7, 8}), (1000, {25})):
            with self.subTest(size=size):
                counts = Counter(row["category"] for row in rows[:size])
                self.assertEqual(set(counts), {f"C{i:02d}" for i in range(1, 41)})
                self.assertEqual(set(counts.values()), frequencies)
                if size / len(counts) >= 5:
                    self.assertGreater(stats.chisquare(list(counts.values())).pvalue, 0.001)

    def test_every_node_has_the_same_in_and_out_degree_without_self_loops(self):
        rows = list(csv.DictReader(io.StringIO(csv_bytes(1000).decode("ascii"))))
        expected = {f"N{i:03d}": 20 for i in range(1, 51)}
        self.assertEqual(Counter(row["source"] for row in rows), expected)
        self.assertEqual(Counter(row["target"] for row in rows), expected)
        self.assertTrue(all(row["source"] != row["target"] for row in rows))

    def test_seeded_numeric_columns_are_uniform_within_their_bounds(self):
        data = core.generate(10_000)
        for name, upper in (("x", 1000), ("y", 1000), ("z", 1000), ("value", 9)):
            with self.subTest(column=name):
                values = data[name]
                self.assertTrue(np.all((1 <= values) & (values < upper)))
                result = stats.kstest(values, "uniform", args=(1, upper - 1))
                self.assertGreater(result.pvalue, 0.001)
