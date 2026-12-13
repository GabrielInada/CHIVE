"""Summarize the rows in each CSV prefix for the benchmark manifest."""

import numpy as np

from .core import Columns, UPPER_BOUNDS


def _column(values: np.ndarray, numeric: bool) -> dict:
    finite = np.isfinite(values)
    valid = values if finite.all() else values[finite]
    result = {
        "missingRate": (values.size - valid.size) / values.size,
        "distinct": np.unique(valid).size,
    }
    if numeric:
        summary = np.quantile(valid, [0, 0.25, 0.5, 0.75, 1], method="linear")
        result.update(zip(("min", "q25", "median", "q75", "max"), summary.tolist()))
    else:
        counts = np.bincount(valid)
        result["minCount"] = int(counts[counts > 0].min())
        result["maxCount"] = int(counts.max())
    return result


def _degree(counts: np.ndarray) -> dict:
    return {"min": int(counts.min()), "max": int(counts.max()), "mean": float(counts.mean())}


def profile(data: Columns) -> dict:
    """Count each directed link, including repeated pairs, as CHIVE does."""
    source, target = data["source"], data["target"]
    length = int(max(source.max(), target.max())) + 1
    incoming = np.bincount(target, minlength=length)
    outgoing = np.bincount(source, minlength=length)
    present = (incoming + outgoing) > 0
    return {
        "columns": {
            name: _column(values, name in UPPER_BOUNDS)
            for name, values in data.items()
        },
        "graph": {
            "nodes": int(present.sum()),
            "links": source.size,
            "selfLoops": int(np.count_nonzero(source == target)),
            "inDegree": _degree(incoming[present]),
            "outDegree": _degree(outgoing[present]),
        },
    }
