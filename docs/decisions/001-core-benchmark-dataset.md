# ADR-001 — Use one nested CSV series for the core benchmark

Accepted on 2026-12-13 for [issue #358](https://github.com/GabrielInada/CHIVE/issues/358).

## Context

To compare CHIVE's capacity across chart types and builds, we need to know
what changed when a test moves from 100 rows to 300. A fresh random sample at
each size changes the observations that the smaller run measured. Different
schemas per chart also change the cost of loading and storing the dataset.

## Decision

Use the same eight columns for all nine workspace charts. Each file starts
with the header and every row of the preceding file, byte for byte. The
[dataset guide](../../scripts/bench/datagen/README.md) records the generation
rules, ranges, seed and commands.

| Chart | Core configuration |
|---|---|
| Bar, pie, treemap | Group by `category`, sum `value`, show all categories |
| Bubble | Use the same sum and nest `category` under `group` |
| Line | Plot `x` and `y`, sort by X and keep each row |
| Scatter | Plot `x` and `y`, size by `value` and color by `category` |
| 3D scatter, TIN | Plot `x`, `y` and `z` |
| Network | Connect `source` to `target` with weight `value` and leave node grouping off |

Set the bindings explicitly. For example, network activation defaults to the
first two visible columns, which here describe the category hierarchy.
The [bubble aggregation code](../../src/charts/bubble/data.js) takes a
category's parent from its first counted row. A fixed mapping gives the same
hierarchy after sorting or filtering.

## Consequences

The [network renderer](../../src/charts/network/renderers/svg.js) receives 50
nodes and one link per row, including repeated pairs. This isolates the effect
of adding links at a fixed node count. Experiments with more nodes or skewed
degrees need separate datasets.

The [network limits](../../src/config/charts/definitions/network.js) currently
require approval above 2,000 links or 1,000 nodes. At 3,000 rows the core series
first encounters that prompt. Record the prompt separately from a completed
render. Similarly, record how many points the scatter charts actually draw
when they sample the input.

Sizes share observations. Treat them as nested steps in a capacity search.
Independent repetitions of a timing experiment require fresh runs.
