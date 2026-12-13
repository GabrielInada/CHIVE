# Core benchmark datasets

These synthetic CSVs exercise all nine CHIVE workspace charts with the
[same schema and chart settings](../../../docs/decisions/001-core-benchmark-dataset.md).
They contain no user data. The distributions are controlled inputs for
performance experiments and make no claims about real-world workloads.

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
Each run replaces the manifest and the requested CSVs in its output directory.
For a smaller preview, choose a separate directory.

```sh
uv run --locked --project scripts/bench/datagen python -m scripts.bench.datagen --sizes 100 300 --output bench-results/preview
```

## Data and generation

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

## Verify a run

CSVs use ASCII, LF line endings and six decimals. The manifest records versions,
parameters, the seed and each file's row count, byte length and SHA-256. Compare
the hash of the raw file with its entry before using a timing result. A file's
`profile` records distinct counts, missing rates, numeric ranges and quartiles,
label frequencies and incoming and outgoing degree summaries. Quartiles use
linear interpolation. Repeated edges contribute to degree each time.

The tests check small files against fixed hashes, nested prefixes, category
counts, parent assignments, graph degrees and profiles. SciPy checks the
numeric distributions with Kolmogorov–Smirnov tests and the category counts
with a chi-square test. Exact count checks enforce the balance guarantee.
When changing the generator, investigate any hash mismatch before updating
the expected hashes or comparing results across versions.
