"""Validate the changes relative to a fixed core sample."""

import unittest
from unittest.mock import patch

import numpy as np
from scipy import stats

from scripts.bench.datagen import core
from scripts.bench.datagen.variations import VARIANTS, Variation, vary


class CategoryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = core.generate(100_000)

    def test_counts_parents_and_unchanged_columns(self):
        for count in (10, 100, 1000):
            for shape in ("uniform", "zipf"):
                name = f"categories-{count}-{shape}"
                with self.subTest(dataset=name):
                    data = vary(self.data, name)
                    expected = np.arange(1, count + 1)
                    np.testing.assert_array_equal(np.unique(data["category"]), expected)
                    parents = (data["category"] - 1) // (count // 5) + 1
                    np.testing.assert_array_equal(data["group"], parents)
                    for key in ("x", "y", "z", "value", "source", "target"):
                        np.testing.assert_array_equal(data[key], self.data[key])
                    observed = np.bincount(data["category"])[1:]
                    weights = 1 / expected if shape == "zipf" else np.ones(count)
                    target = len(data["category"]) * weights / weights.sum()
                    self.assertTrue(np.all(abs(observed - target) < 1))
                    self.assertGreater(stats.chisquare(observed, target).pvalue, 0.001)
                    if shape == "zipf":
                        self.assertGreater(observed[0], observed[-1])
                    else:
                        self.assertEqual(observed.min(), observed.max())

    def test_rounded_zipf_counts_hold_at_every_nested_step_even_when_steps_are_omitted(self):
        for count, minimum in ((10, 100), (100, 1000), (1000, 10_000)):
            name = f"categories-{count}-zipf"
            self.assertEqual(VARIANTS[name].minimum, minimum)
            ranks = np.arange(1, count + 1)
            frequencies = (1 / ranks) / (1 / ranks).sum()
            full = vary(self.data, name)["category"]
            for size in core.SIZES:
                if minimum <= size <= len(full):
                    with self.subTest(count=count, size=size):
                        observed = np.bincount(full[:size])[1:]
                        self.assertTrue(np.all(abs(observed - size * frequencies) < 1))
                        self.assertGreaterEqual(observed.min(), 1)
                        separate = vary(core.generate(size), name)
                        np.testing.assert_array_equal(full[:size], separate["category"])

    def test_rejects_impossible_cardinalities(self):
        for shape in ("uniform", "zipf"):
            with self.assertRaisesRegex(ValueError, "at least"):
                vary(core.generate(100), f"categories-1000-{shape}")


class NumericTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = core.generate(30_000)

    def test_lognormal_pareto_and_cluster_coordinates(self):
        def mixture_cdf(values):
            return sum(stats.norm.cdf(values, center, 35) for center in (250, 500, 750)) / 3

        for name, cdf in (
            ("lognormal", stats.lognorm(s=1, scale=np.exp(5)).cdf),
            ("pareto", stats.pareto(b=2, scale=100).cdf),
            ("gaussian-clusters", mixture_cdf),
        ):
            sample = vary(self.data, name)
            for key in ("x", "y", "z"):
                with self.subTest(dataset=name, column=key):
                    values = sample[key]
                    self.assertGreater(stats.kstest(values, cdf).pvalue, 0.001)
                    if name == "pareto":
                        alpha, _, _ = stats.pareto.fit(values, floc=0, fscale=100)
                        self.assertAlmostEqual(alpha, 2, delta=0.1)
            for key in ("category", "group", "value", "source", "target"):
                np.testing.assert_array_equal(sample[key], self.data[key])

    def test_cluster_membership_is_shared_but_noise_is_independent(self):
        data = vary(self.data, "gaussian-clusters")
        self.assertGreater(np.corrcoef(data["x"], data["y"])[0, 1], 0.9)
        self.assertFalse(np.array_equal(data["x"], data["y"]))

    def test_unimplemented_distribution_reports_its_name(self):
        with patch.dict(VARIANTS, {"unimplemented": Variation("distribution", {})}):
            with self.assertRaisesRegex(ValueError, "Unknown distribution: unimplemented"):
                vary(self.data, "unimplemented")

    def test_spatial_cases(self):
        repeated = vary(self.data, "duplicate-points")
        for key in ("x", "y", "z"):
            np.testing.assert_array_equal(repeated[key][9::10], self.data[key][8::10])
            np.testing.assert_array_equal(
                repeated[key].reshape(-1, 10)[:, :9], self.data[key].reshape(-1, 10)[:, :9]
            )
        line = vary(self.data, "collinear")
        np.testing.assert_array_equal(line["x"], line["y"])
        np.testing.assert_array_equal(line["z"], self.data["z"])
        flat = vary(self.data, "constant-z")
        self.assertTrue(np.all(flat["z"] == 500))
        np.testing.assert_array_equal(flat["y"], self.data["y"])

    def test_order_cases_preserve_whole_rows(self):
        base = core.generate(300)
        ordered, shuffled = (vary(base, name) for name in ("x-sorted", "x-shuffled"))
        self.assertTrue(np.all(np.diff(ordered["x"]) >= 0))
        self.assertTrue(np.any(np.diff(shuffled["x"]) < 0))
        self.assertFalse(np.array_equal(shuffled["x"], base["x"]))
        for data in (ordered, shuffled):
            self.assertCountEqual(list(zip(*data.values())), list(zip(*base.values())))


class NestingTests(unittest.TestCase):
    def test_separately_generated_variations_preserve_every_prefix_column(self):
        small, large = core.generate(10_000), core.generate(30_000)
        for name, spec in VARIANTS.items():
            if spec.property == "order":
                continue
            with self.subTest(dataset=name):
                prefix, full = vary(small, name), vary(large, name)
                self.assertEqual(list(prefix), list(full))
                for key, values in prefix.items():
                    np.testing.assert_array_equal(values, full[key][:10_000])
