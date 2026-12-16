# ADR-003 — Choose fixed rendering limits from benchmarks

Accepted on 2026-12-13 for [issue #358](https://github.com/GabrielInada/CHIVE/issues/358).

## Context

A fast render of a sampled chart tells us how long the sample took to draw.
It tells us little about how many points CHIVE could draw at full detail.
The existing limits have no recorded calibration against the response targets
on both benchmark profiles.

## Decision

Use a fixed default for each rendering limit in a given CHIVE release.
Determine the values experimentally with the
[performance standard](../development/performance-standard.md). Record the
measurements and the chart settings that justify each replacement.

A device-specific limit could use more of a fast machine's capacity. It
could also change which points appear or how much surface detail is visible
when two people open the same chart. Fixed defaults keep that choice
reproducible across machines and avoid a calibration step at startup.

Allow users to [disable limits](../user/guide.md#rendering-limits) for
individual chart types or all four together. Ask for confirmation before
redrawing. Keep this choice in page memory so reloading a heavy saved
dashboard always starts with the limits enabled.

## Consequences

Faster machines may have spare capacity and slower machines may still
struggle. Recheck the limits when a renderer or its workload changes.
Report automatic and full-detail results separately. Both the workspace
and panel use the active page's limits. Project files and panel captures
cannot grant permission to bypass them. Restoring a limit clears previous
per-chart approvals for that type.

The current numerical values stay in place until calibration is complete.
