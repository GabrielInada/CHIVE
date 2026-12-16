# CHIVE benchmark dataset datasheet

CHIVE currently benchmarks performance **only on synthetic datasets**.
We plan to [add real datasets](#planned-comparisons-with-real-datasets)
to check how well these measurements describe practical workloads.

This datasheet follows [Gebru et al., *Datasheets for Datasets*](https://arxiv.org/pdf/1803.09010),
with generation taking the place of data collection.

## Motivation

How many rows can CHIVE handle within a given time budget? At the same
row count, how much does the shape of the data matter? The core series
addresses the first question. Matched variations address the second.
Reusing the same CSVs across builds also helps identify regressions.

## Composition

The full suite at default sizes contains 29 CSVs. Nine core files range
from 100 to 1,000,000 rows. The 20 variations each have one file, with
1,000 rows for graphs and 10,000 for the other cases.

All nine workspace charts use the same [core rows](../decisions/001-core-benchmark-dataset.md).
Each row describes a point (`x`, `y`, `z`), a `category` under a parent
`group` and a directed link from `source` to `target`. Charts use `value`
as a measure, point size or link weight. The core has 40 categories under
five groups, 50 nodes and no missing cells. Repeated links count separately.
Adding rows increases the number of links while keeping the node count fixed.

## Generation

The [Python generator](../../scripts/bench/datagen/core.py) creates all
observations locally. It uses no uploaded files or records about people.
Seed 358 and fixed stream identifiers initialize NumPy's PCG64 generator.
The core draws uniform coordinates and values, balances categories in
blocks of 40 rows and excludes links from a node to itself.

Each larger core file starts with the exact bytes of the preceding file.
This preserves the observations as the workload grows. The nine sizes
therefore share data and cannot serve as independent samples.

## Transformations and comparisons

The generator starts each [variation](../../scripts/bench/datagen/README.md#variations)
from the core rows at the requested size. The [workload map](../../scripts/bench/datagen/workloads.json)
identifies which operations to test. Keep the row count, chart settings,
rendering mode and CPU profile fixed within each comparison.

| Property | What the comparison tests |
|---|---|
| Categories | Vary the number of equally frequent categories. To study imbalance, compare uniform and Zipf frequencies with the same number of categories. |
| Coordinates | Compare uniform points with log-normal, Pareto or clustered points to see how their distribution affects plotting. |
| Geometry | Repeat points, place them on a line in the XY plane or hold Z constant to test how TIN handles each case. |
| Row order | Compare sorted and shuffled copies of the same rows with line sorting enabled. Reordering happens separately at each size, so these files need not share prefixes. |
| Missing cells | Test loading and filtering with one blank per column in each block of ten rows. The generator chooses the blank row independently for each column. |
| Table width and text length | Test 50 columns and 128-character category labels separately to distinguish the cost of extra fields from longer text. |
| Graph structure | Compare 50 and 500 nodes at a fixed link count, then vary how unevenly links are distributed at each node count. |

For example, at 10,000 rows the `categories-100-uniform` file has 100 rows
per category. In `categories-100-zipf`, the least frequent category has
19 rows and the most frequent has 1,928. Both have 100 categories.
Comparing the Zipf file directly with the core would also change the
number of categories. [ADR-002](../decisions/002-benchmark-variations.md)
explains how the generator constructs these pairs.

## Uses and limits

Use the suite to measure capacity, compare builds and investigate costs
such as [chart rendering](rendering-limit-screening.md) and
[live color preview](preview-intervals.md). Report the input size and
the amount actually drawn. A chart may sample points or require approval
before rendering.

[Repeated trials](performance-standard.md#repeated-trials) show how much
timings vary for the same input and machine. Because we use a single seed,
we cannot estimate how much the results would vary across random samples.
Results also depend on the browser, hardware and chart configuration.

### Planned comparisons with real datasets

We plan to run the same operations on real datasets alongside the synthetic
suite. Real files can combine properties that we test separately, such as
uneven category counts and missing values concentrated in one category.
The current results cannot tell us how common those combinations are or
how well our capacity estimates hold for them.

We will compare results with the same chart settings, browser and hardware.
Agreement would give us more confidence that our measurements apply to
similar workloads. Differences can reveal gaps in the suite and guide new
tests that reproduce the relevant data characteristics.

## Distribution and reproduction

Follow the [generator guide](../../scripts/bench/datagen/README.md#generate-and-test)
with `--datasets all` to reproduce the full suite locally. The guide also
covers smaller selections. Each dataset has a `manifest.json` recording
the seed, parameters, software versions and a profile of each CSV.
The [benchmark runner](../../scripts/bench/inputs.mjs) checks file sizes
and SHA-256 hashes before opening Chrome.

Record the CHIVE commit and input hashes with the measurements. Use
[CITATION.cff](../../CITATION.cff) to cite CHIVE as a whole.

## Maintenance

Report discrepancies through [CHIVE issues](https://github.com/GabrielInada/CHIVE/issues)
with the commit, dataset name, size and observed hash. When changing the
generator or its pinned dependencies, run the [generator tests](../../tests/scripts/bench/datagen/).
They check reference hashes, row relationships and distribution shapes
using exact counts and SciPy tests. Investigate changed hashes before
updating the references. If inputs change, measure both builds on the
same files before attributing a timing difference to the code.
