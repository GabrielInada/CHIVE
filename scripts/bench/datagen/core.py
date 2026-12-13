"""Generate the eight-column core dataset in nested, reproducible prefixes."""

from typing import TextIO

import numpy as np
from numpy.random import Generator, PCG64, SeedSequence

SEED = 358
SIZES = (100, 300, 1000, 3000, 10_000, 30_000, 100_000, 300_000, 1_000_000)
CATEGORIES = 40
GROUPS = 5
NODES = 50
UPPER_BOUNDS = {"x": 1000, "y": 1000, "z": 1000, "value": 9}
SCALE = 1_000_000

# Stream IDs stay fixed even if a column is added or moved in the CSV.
STREAMS = {"category": 1, "x": 2, "y": 3, "z": 4, "value": 5, "source": 6, "target": 7}
COLUMNS = ("category", "group", "x", "y", "z", "value", "source", "target")
type Columns = dict[str, np.ndarray]


def _stream(name: str) -> Generator:
    return Generator(PCG64(SeedSequence(SEED, spawn_key=(STREAMS[name],))))


def _categories(size: int) -> np.ndarray:
    rng = _stream("category")
    codes = np.empty(size, dtype=np.uint8)
    for start in range(0, size, CATEGORIES):
        block = codes[start : start + CATEGORIES]
        block[:] = rng.permutation(CATEGORIES)[: len(block)] + 1
    return codes


def _edges(size: int) -> tuple[np.ndarray, np.ndarray]:
    sources, targets = _stream("source"), _stream("target")
    source = np.empty(size, dtype=np.uint8)
    target = np.empty_like(source)
    for start in range(0, size, NODES):
        left = sources.permutation(NODES)
        right = targets.permutation(NODES)
        # Redraw the whole target block to exclude loops while keeping equal degrees.
        while np.any(left == right):
            right = targets.permutation(NODES)
        count = min(NODES, size - start)
        source[start : start + count] = left[:count] + 1
        target[start : start + count] = right[:count] + 1
    return source, target


def generate(size: int) -> Columns:
    """Return numeric columns and one-based label codes for the first size rows."""
    categories = _categories(size)
    data = {
        "category": categories,
        "group": (categories - 1) // (CATEGORIES // GROUPS) + 1,
    }
    for name, upper in UPPER_BOUNDS.items():
        # Draw millionths so rounding cannot create a value at the excluded endpoint.
        data[name] = _stream(name).integers(SCALE, upper * SCALE, size) / SCALE
    data["source"], data["target"] = _edges(size)
    return data


def write_csv(stream: TextIO, data: Columns) -> None:
    """Write fixed-width labels and six decimal places to an LF text stream."""
    stream.write(",".join(COLUMNS) + "\n")
    rows = zip(*(data[name] for name in COLUMNS), strict=True)
    pattern = "C%02d,G%02d,%.6f,%.6f,%.6f,%.6f,N%03d,N%03d\n"
    stream.writelines(pattern % row for row in rows)
