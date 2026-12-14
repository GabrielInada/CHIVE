"""Write CHIVE benchmark CSVs and a manifest for each selected dataset."""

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
from .variations import VARIANTS, vary

WORKLOADS = json.loads(Path(__file__).with_name("workloads.json").read_bytes())
SUITES = {
    "all": ["core", *VARIANTS],
    "categories": [name for name, spec in VARIANTS.items() if spec.property == "categories"],
}


def _write_csv(path: Path, data: core.Columns) -> dict:
    with path.open("w", encoding="ascii", newline="\n") as stream:
        core.write_csv(stream, data)
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    return {
        "file": path.name,
        "rows": len(data["category"]),
        "bytes": path.stat().st_size,
        "sha256": digest,
        "profile": profile(data),
    }


def _manifest(name: str, files: list[dict], columns: list[str]) -> dict:
    with Path(__file__).with_name("pyproject.toml").open("rb") as stream:
        project = tomllib.load(stream)["project"]
    variant = VARIANTS.get(name)
    prop = variant.property if variant else "rows"
    parameters = {
        "bitGenerator": "PCG64",
        "streamIds": core.STREAMS,
        "categories": core.CATEGORIES,
        "groups": core.GROUPS,
        "nodes": core.NODES,
        "scale": core.SCALE,
    }
    if prop != "distribution":
        parameters.update(minimum=1, exclusiveUpperBounds=core.UPPER_BOUNDS)
    if variant:
        parameters.update(variant.parameters)
    return {
        "dataset": name,
        "property": prop,
        "charts": [chart for chart, props in WORKLOADS["charts"].items() if prop in props],
        "operations": [op for op, props in WORKLOADS["operations"].items() if prop in props],
        "versions": {
            "datagen": project["version"],
            "python": platform.python_version(),
            "numpy": np.__version__,
            "scipy": scipy.__version__,
        },
        "seed": core.SEED,
        "columns": columns,
        "parameters": parameters,
        "files": files,
    }


def _export(output: Path, name: str, sizes: list[int], base: core.Columns) -> None:
    folder = output if name == "core" else output / name
    folder.mkdir(parents=True, exist_ok=True)
    files = []
    for size in sizes:
        # Select the rows before sorting so each ordering contains the same observations.
        data = {key: values[:size] for key, values in base.items()}
        if name != "core":
            data = vary(data, name)
        files.append(_write_csv(folder / f"{name}-{size}.csv", data))
    path = folder / "manifest.json"
    text = json.dumps(_manifest(name, files, list(data)), indent=4, allow_nan=False)
    path.write_text(text + "\n", encoding="utf-8", newline="\n")
    print(f"Wrote {len(files)} CSV(s) for {name} and {path}")


def main(argv: list[str] | None = None) -> None:
    """Validate the entire selection before writing any CSVs."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output", type=Path, default=Path("bench-results/datasets"),
        help="output root, with one subdirectory per variation",
    )
    parser.add_argument(
        "--datasets", nargs="+", choices=[*SUITES, "core", *VARIANTS], default=["core"],
        help="dataset names, categories or all (default: core)",
    )
    parser.add_argument(
        "--sizes", type=int, nargs="+", choices=core.SIZES,
        help="row counts (defaults: all for core, 1000 for graph, 10000 otherwise)",
    )
    args = parser.parse_args(argv)
    plan = {}
    for key in args.datasets:
        for name in SUITES.get(key, [key]):
            variant = VARIANTS.get(name)
            defaults = core.SIZES
            if variant:
                defaults = (1000,) if variant.property == "graph" else (10_000,)
            sizes = sorted(set(args.sizes or defaults))
            if variant and sizes[0] < variant.minimum:
                parser.error(f"{name} needs at least {variant.minimum} rows")
            plan[name] = sizes

    base = core.generate(max(sizes[-1] for sizes in plan.values()))
    for name, sizes in plan.items():
        _export(args.output, name, sizes, base)


if __name__ == "__main__":
    main()
