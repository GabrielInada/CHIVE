# ADR-002 — Compare matched benchmark datasets

Implemented on 2026-12-13 for [issue #358](https://github.com/GabrielInada/CHIVE/issues/358).

## Context

The [core series](001-core-benchmark-dataset.md) changes row count. To
measure the effect of skew, a comparison also needs the same number of labels
or nodes on both sides. Drawing each observation independently can leave
rare categories absent. Sorting the largest dataset before slicing it can
give the smaller samples only the lowest X values.

## Decision

Start with the same core rows and replace only the columns named in the
[dataset guide](../../scripts/bench/datagen/README.md). Recompute the parent
group when a category changes. The five groups always cover equal numbers of
category IDs. Their row totals can differ under skew.

For a rank `r` from 1 through `k`, normalize weights `r^(-s)` over those
`k` ranks. Use `s = 0` for equal counts and `s = 1` for finite Zipf frequencies.
Start each series at the first supported size where the last rank expects
at least one row. Round each rank's quota down and give the remaining rows
to the largest fractional remainders, resolving ties by ascending rank.
The integer counts sum to the requested size and differ from their target
quotas by less than one row.

For the graph cases, use the same method with `s = 0` or `s = 0.5` for
both incoming and outgoing degrees. The power law describes degree by
node rank. Randomly pair the two endpoint lists and swap targets to remove
self-loops while preserving degrees. Repeated pairs remain distinct edges.
Use the 50-node core as the uniform comparison for `graph-50-power-law`.

## Consequences

At every supported step, shuffle only the additional rows needed to reach
the new rank totals. Visit intermediate steps even if their files were
omitted. This keeps smaller CSVs as prefixes when the user selects sizes
individually.

The X-order experiments are the exception to byte-prefix nesting. Take
each size's core prefix first, then reorder whole rows. Both files contain
exactly the same observations at that size. Hold CHIVE's line sorting option
fixed when measuring the effect of input order.
