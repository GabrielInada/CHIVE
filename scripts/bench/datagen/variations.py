"""One change at a time relative to the core CSVs."""

from dataclasses import dataclass

import numpy as np

from . import core


@dataclass(frozen=True)
class Variation:
    property: str
    parameters: dict
    minimum: int = 100


# Each supported prefix needs at least one expected row at the lowest rank.
VARIANTS = {
    f"categories-{count}-{shape}": Variation(
        "categories",
        {"categories": count, "frequency": shape, "rankExponent": exponent},
        minimum,
    )
    for count, zipf_min in ((10, 100), (100, 1000), (1000, 10_000))
    for shape, exponent, minimum in (
        ("uniform", 0, max(100, count)), ("zipf", 1, zipf_min)
    )
} | {
    "lognormal": Variation("distribution", {"mu": 5, "sigma": 1}),
    "pareto": Variation("distribution", {"shape": 2, "lower": 100}),
    "gaussian-clusters": Variation("distribution", {"centers": [250, 500, 750], "sigma": 35}),
    "duplicate-points": Variation("geometry", {"repeatEvery": 10}),
    "collinear": Variation("geometry", {"line": "y=x"}),
    "constant-z": Variation("geometry", {"z": 500}),
    "x-sorted": Variation("order", {"order": "ascending"}),
    "x-shuffled": Variation("order", {"order": "shuffled"}),
    "missing-10": Variation("missing", {"missingRate": 0.1}),
    "long-text": Variation("textLength", {"categoryLength": 128}),
    "wide-50": Variation("width", {"columnCount": 50}),
    "graph-50-power-law": Variation("graph", {"nodes": 50, "rankExponent": 0.5}),
    "graph-500-power-law": Variation("graph", {"nodes": 500, "rankExponent": 0.5}, 1000),
    "graph-500-uniform": Variation("graph", {"nodes": 500, "rankExponent": 0}, 1000),
}


def _rank_blocks(size: int, count: int, exponent: float, minimum: int):
    """Allocate integer rank totals, then emit only the additions to each prefix."""
    ranks = np.arange(1, count + 1, dtype=np.uint16)
    weights = 1 / ranks.astype(float) ** exponent
    probabilities = weights / weights.sum()
    previous = np.zeros(count, dtype=np.int64)
    # Visit every intermediate step so selecting fewer CSVs never changes a seed's rows.
    for end in core.SIZES:
        if end < minimum:
            continue
        quota = probabilities * end
        totals = np.floor(quota).astype(np.int64)
        # Largest remainders get the spare rows. Ties favor the lower rank.
        order = np.argsort(totals - quota, kind="stable")
        totals[order[: end - totals.sum()]] += 1
        yield np.repeat(ranks, totals - previous)
        if end >= size:
            break
        previous = totals


def _categories(size: int, variant: Variation) -> core.Columns:
    count = variant.parameters["categories"]
    exponent = variant.parameters["rankExponent"]
    rng = core.stream("category")
    blocks = _rank_blocks(size, count, exponent, variant.minimum)
    labels = np.concatenate([rng.permutation(block) for block in blocks])[:size]
    return {"category": labels, "group": (labels - 1) // (count // core.GROUPS) + 1}


def _coordinates(size: int, name: str, params: dict) -> core.Columns:
    means = None
    result = {}
    for axis in ("x", "y", "z"):
        rng = core.stream(axis)
        if name == "lognormal":
            values = rng.lognormal(params["mu"], params["sigma"], size)
        elif name == "pareto":
            values = params["lower"] * (1 + rng.pareto(params["shape"], size))
        elif name == "gaussian-clusters":
            # Share each row's center across axes, but draw noise independently.
            if means is None:
                means = core.stream("x", 1).choice(params["centers"], size)
            values = rng.normal(means, params["sigma"])
        else:
            raise ValueError(f"Unknown distribution: {name}")
        result[axis] = np.round(values, 6)
    return result


def _edges(size: int, variant: Variation) -> core.Columns:
    params = variant.parameters
    left, right = core.stream("source"), core.stream("target")
    sources, targets = [], []
    for block in _rank_blocks(size, params["nodes"], params["rankExponent"], variant.minimum):
        source, target = left.permutation(block), right.permutation(block)
        # Swap targets to remove self-loops without changing either degree sequence.
        for i in np.flatnonzero(source == target):
            if source[i] != target[i]:
                continue
            node = source[i]
            j = right.integers(len(block))
            while source[j] == node or target[j] == node:
                j = right.integers(len(block))
            target[i], target[j] = target[j], target[i]
        sources.append(source)
        targets.append(target)
    return {"source": np.concatenate(sources)[:size], "target": np.concatenate(targets)[:size]}


def _missing(base: core.Columns) -> core.Columns:
    masked = {}
    for name, values in base.items():
        # Group is derived from category, so give its mask a distinct substream.
        rng = core.stream("category", 4) if name == "group" else core.stream(name, 3)
        starts = np.arange(0, len(values), 10)
        indices = starts + rng.integers(10, size=len(starts))
        masked[name] = values.astype(float)
        masked[name][indices[indices < len(values)]] = np.nan
    return masked


def vary(base: core.Columns, name: str) -> core.Columns:
    """Return a variant sharing the unchanged columns with the supplied core data."""
    variant = VARIANTS[name]
    size = len(base["category"])
    if size < variant.minimum:
        raise ValueError(f"{name} needs at least {variant.minimum} rows")
    if variant.property == "categories":
        return base | _categories(size, variant)
    params = variant.parameters
    if variant.property == "distribution":
        return base | _coordinates(size, name, params)
    if name == "duplicate-points":
        step = params["repeatEvery"]
        copies = {axis: base[axis].copy() for axis in ("x", "y", "z")}
        for values in copies.values():
            values[step - 1 :: step] = values[step - 2 : -1 : step]
        return base | copies
    if name == "collinear":
        return base | {"y": base["x"]}
    if name == "constant-z":
        return base | {"z": np.full(size, params["z"], dtype=float)}
    if variant.property == "order":
        keys = base["x"] if name == "x-sorted" else core.stream("x", 2).random(size)
        order = np.argsort(keys, kind="stable")
        return {key: values[order] for key, values in base.items()}
    if variant.property == "graph":
        return base | _edges(size, variant)
    if name == "missing-10":
        return _missing(base)
    if name == "wide-50":
        extra = {}
        for i in range(1, params["columnCount"] - len(base) + 1):
            rng = core.stream("value", 5, i)
            extra[f"extra{i:02d}"] = rng.integers(core.SCALE, 9 * core.SCALE, size) / core.SCALE
        return base | extra
    if name == "long-text":
        labels = [f"C{i:02d}".ljust(params["categoryLength"], "a") for i in range(core.CATEGORIES + 1)]
        return base | {"category": np.asarray(labels, dtype=object)[base["category"]]}
    raise ValueError(f"Unknown variation: {name}")
