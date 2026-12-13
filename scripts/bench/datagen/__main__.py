"""Write CHIVE's core benchmark CSVs and their manifest."""

import argparse
import hashlib
import json
import platform
import tomllib
from pathlib import Path

import numpy as np
import scipy

from . import core
from .profile import profile


def _write_prefix(output: Path, data: core.Columns, size: int) -> dict:
    prefix = {name: values[:size] for name, values in data.items()}
    path = output / f"core-{size}.csv"
    with path.open("w", encoding="ascii", newline="\n") as stream:
        core.write_csv(stream, prefix)
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    return {
        "file": path.name,
        "rows": size,
        "bytes": path.stat().st_size,
        "sha256": digest,
        "profile": profile(prefix),
    }


def _manifest(files: list[dict]) -> dict:
    with Path(__file__).with_name("pyproject.toml").open("rb") as stream:
        project = tomllib.load(stream)["project"]
    return {
        "dataset": "core",
        "versions": {
            "datagen": project["version"],
            "python": platform.python_version(),
            "numpy": np.__version__,
            "scipy": scipy.__version__,
        },
        "seed": core.SEED,
        "columns": list(core.COLUMNS),
        "parameters": {
            "bitGenerator": "PCG64",
            "streamIds": core.STREAMS,
            "categories": core.CATEGORIES,
            "groups": core.GROUPS,
            "nodes": core.NODES,
            "minimum": 1,
            "exclusiveUpperBounds": core.UPPER_BOUNDS,
            "scale": core.SCALE,
        },
        "files": files,
    }


def main(argv: list[str] | None = None) -> None:
    """Generate the selected sizes in one run, starting from the same seed."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output", type=Path, default=Path("bench-results/datasets"),
        help="directory for core CSV files and manifest.json",
    )
    parser.add_argument(
        "--sizes", type=int, nargs="+", choices=core.SIZES, default=core.SIZES,
        help="row counts to generate (default: all)",
    )
    args = parser.parse_args(argv)
    sizes = sorted(set(args.sizes))
    args.output.mkdir(parents=True, exist_ok=True)
    data = core.generate(max(sizes))
    files = [_write_prefix(args.output, data, size) for size in sizes]
    path = args.output / "manifest.json"
    text = json.dumps(_manifest(files), indent=4, allow_nan=False)
    path.write_text(text + "\n", encoding="utf-8", newline="\n")
    print(f"Wrote {len(sizes)} core datasets and {path}")


if __name__ == "__main__":
    main()
