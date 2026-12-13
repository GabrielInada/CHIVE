"""Summarize the rows in each CSV prefix for the benchmark manifest."""

import numpy as np

from .core import Columns, LABEL_FORMATS


def _column(values: np.ndarray, numeric: bool) -> dict:
    valid = values[np.isfinite(values)] if values.dtype.kind == "f" else values
    result = {
        "missingRate": (values.size - valid.size) / values.size,
    }
    if numeric:
        result["distinct"] = np.unique(valid).size
        summary = np.quantile(valid, [0, 0.25, 0.5, 0.75, 1], method="linear")
        result.update(zip(("min", "q25", "median", "q75", "max"), summary.tolist()))
    else:
        _, counts = np.unique(valid, return_counts=True)
        result["distinct"] = counts.size
        result["minCount"] = int(counts.min())
        result["maxCount"] = int(counts.max())
    return result


def _degree(counts: np.ndarray) -> dict:
    return {"min": int(counts.min()), "max": int(counts.max()), "mean": float(counts.mean())}


def profile(data: Columns) -> dict:
    """Count each directed link, including repeated pairs, as CHIVE does."""
    source, target = data["source"], data["target"]
    if source.dtype.kind == "f" or target.dtype.kind == "f":
        # CHIVE skips the whole link if either endpoint is missing.
        valid = np.isfinite(source) & np.isfinite(target)
        source = source[valid].astype(np.intp)
        target = target[valid].astype(np.intp)
    length = int(max(source.max(), target.max())) + 1
    incoming = np.bincount(target, minlength=length)
    outgoing = np.bincount(source, minlength=length)
    present = (incoming + outgoing) > 0
    return {
        "columns": {
            name: _column(values, name not in LABEL_FORMATS)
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
