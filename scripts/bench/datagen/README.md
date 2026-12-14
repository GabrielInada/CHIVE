# CHIVE benchmark datasets

The [core series](../../../docs/decisions/001-core-benchmark-dataset.md) exercises
all nine CHIVE workspace charts. Twenty variations isolate specific costs such
as category skew, point geometry, and the width of the input table.
The files contain no user data. Their distributions may differ from those
in real workloads. The [benchmark datasheet](../../../docs/development/benchmark-datasheet.md)
explains how to interpret the comparisons and why we plan to add real
datasets alongside the synthetic suite.

## Generate and test

Run these commands from the repository root with uv installed. Python is only
needed for dataset generation and validation. The lockfile pins Python 3.15.3,
NumPy 2.5.5 and SciPy 1.18.1.

```sh
uv run --locked --project scripts/bench/datagen python -m scripts.bench.datagen
uv run --locked --project scripts/bench/datagen python -m unittest discover -s tests/scripts/bench/datagen -v
```

The first command writes `core-<rows>.csv` and `manifest.json` to
`bench-results/datasets/`. The nine files cover 100, 300, 1,000, 3,000,
10,000, 30,000, 100,000, 300,000 and 1,000,000 rows. Allow about 86 MB.
Each run replaces the manifest and the requested CSVs for the selected datasets.
Use the manifest to identify the files from that run. For a smaller preview,
choose a separate directory.

```sh
uv run --locked --project scripts/bench/datagen python -m scripts.bench.datagen --sizes 100 300 --output bench-results/preview
```

Use `--datasets categories` for all six uniform and Zipf cases or
`--datasets all` for the complete suite. The latter writes 29 CSVs totaling
about 102 MB. Each variation gets its own subdirectory and manifest. Running
only variations leaves the core files intact.

```sh
uv run --locked --project scripts/bench/datagen python -m scripts.bench.datagen --datasets categories
uv run --locked --project scripts/bench/datagen python -m scripts.bench.datagen --datasets all
uv run --locked --project scripts/bench/datagen python -m scripts.bench.datagen --datasets categories-100-uniform categories-100-zipf --sizes 1000 10000
```

## Core data and generation

Each row represents one observation and one directed edge. The core series
has no missing cells. The header follows the order below.

| Column | CSV values | Generation rule |
|---|---|---|
| `category` | `C01`–`C40` | Shuffle all 40 labels once per block of 40 rows |
| `group` | `G01`–`G05` | Each consecutive set of eight category IDs shares a parent |
| `x`, `y`, `z` | Numbers in [1, 1000) | Independent uniform draws in millionths |
| `value` | Numbers in [1, 9) | Uniform positive measures and edge weights in millionths |
| `source`, `target` | `N001`–`N050` | Each node occurs once on each side per 50 rows. Redraw the target permutation if any edge joins a node to itself |

Seed 358 and a permanent `SeedSequence` key per random column initialize the
PCG64 streams. The parent group is derived from the category. Keep stream IDs
stable when adding columns. Full blocks balance the categories exactly. In a
partial block the counts differ by at most one. At 100 rows, for example,
20 categories appear twice and 20 appear three times.

## Variations

Only the core runs the full range of sizes by default. Graph variations use
1,000 rows so they fit the current link budget. Other variations use 10,000
rows, including the 1,000-category Zipf case. `--sizes` selects counts from the
same nine steps for every dataset in a command. The generator checks all size
requests before writing. See the [design decisions](../../../docs/decisions/002-benchmark-variations.md)
for the ranking and nesting rules.

| Dataset names | Change from the core | Minimum rows |
|---|---|---|
| `categories-10-uniform`, `categories-10-zipf` | 10 categories under five groups | 100 |
| `categories-100-uniform`, `categories-100-zipf` | 100 categories under five groups | 100 uniform, 1,000 Zipf |
| `categories-1000-uniform`, `categories-1000-zipf` | 1,000 categories under five groups | 1,000 uniform, 10,000 Zipf |
| `lognormal` | Independent log-normal coordinates with log mean 5 and log standard deviation 1 | 100 |
| `pareto` | Independent Pareto coordinates with minimum 100 and shape 2 | 100 |
| `gaussian-clusters` | Three equally probable centers at (250, 250, 250), (500, 500, 500) and (750, 750, 750). Each axis adds independent noise with standard deviation 35 | 100 |
| `duplicate-points` | Every tenth row repeats the previous XYZ triple | 100 |
| `collinear`, `constant-z` | Set Y equal to X or set every Z to 500 | 100 |
| `x-sorted`, `x-shuffled` | Reorder complete rows by ascending X or seeded random keys | 100 |
| `missing-10` | One blank per column in each ten-row block, chosen independently | 100 |
| `wide-50` | Append 42 independent numeric columns with the same range as `value` | 100 |
| `long-text` | Pad category labels to 128 ASCII characters | 100 |
| `graph-50-power-law` | Skew the degree sequence of the 50 core nodes | 100 |
| `graph-500-uniform`, `graph-500-power-law` | Increase to 500 nodes with even or skewed degrees | 1,000 |

The [workload map](workloads.json) links each property to the charts and
operations that exercise it. Compare each pair at the same row count and
under the same chart settings. For example, compare uniform and Zipf at the
same category count. A comparison with the 40-category core also changes the
number of labels.

The [benchmark runner](../../../docs/development/performance-standard.md#matched-variations)
selects the matching controls automatically. To try one pair in a separate
directory, generate both inputs, then request the variation by name.

```sh
uv run --locked --project scripts/bench/datagen python -m scripts.bench.datagen --datasets categories-10-uniform categories-10-zipf --sizes 100 --output bench-results/preview
npm run bench -- --data-dir bench-results/preview --datasets categories-10-zipf --charts bar
```

## Verify a run

CSVs use ASCII, LF line endings and six decimals. The manifest records versions,
parameters, the seed and each file's row count, byte length and SHA-256. Compare
the hash of the raw file with its entry before using a timing result. A file's
`profile` records distinct counts, missing rates, numeric ranges and quartiles,
minimum and maximum label frequencies and incoming and outgoing degree
summaries. Quartiles use linear interpolation. Repeated edges contribute
to degree each time. Blank cells are excluded from distinct counts and
quantiles. As in CHIVE, a row contributes a link only if both endpoints exist.

The tests check small core files and every default variation against fixed
hashes. They also check nested prefixes, category counts, parent assignments,
graph degrees and profiles. SciPy checks the
numeric distributions with Kolmogorov–Smirnov tests and the category counts
with a chi-square test. A fitted Pareto shape checks the tail. Exact count
checks enforce the balance guarantee.
When changing the generator, investigate any hash mismatch before updating
the expected hashes or comparing results across versions.
