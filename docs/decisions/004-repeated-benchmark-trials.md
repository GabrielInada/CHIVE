# ADR-004 — Evaluate repeated benchmark trials

Implemented on 2026-12-14 for [issue #358](https://github.com/GabrielInada/CHIVE/issues/358).

## Context

An unusually fast trial can make a large dataset appear usable. A median
alone can also hide frequent misses. The [fixed rendering limits](003-fixed-rendering-limits.md)
need a repeatable criterion for deciding which sizes to investigate.
Running ten measurements of every size, mode and CPU profile would make
even a small exploratory change expensive to check.

## Decision

Keep one trial for quick checks. For screening, run one excluded warm-up
and require four passes in five measured trials. At the proposed boundary,
run a separate warm-up and require nine passes in ten new trials. Both
stages allow one miss. Confirmation requires that the target hold more
consistently. Choose the sizes to confirm before starting those runs.

Each attempt uses the same verified input and a fresh browser context.
Alternate which rendering mode goes first to distribute ordering effects.
A hard stop ends that series even during warm-up. An incomplete set cannot
pass. Retain every attempt, including failures. Report the median and
interquartile range alongside the pass counts for each target.

## Consequences

These are CHIVE decision rules. Nine passes in ten observations do not
establish a 90% probability of success on another machine. The same
browser process, host load and display timing can affect multiple trials.
Use the [performance standard](../development/performance-standard.md#repeated-trials)
to compare results across both profiles, check the raw observations for
inconsistent measurements and keep screening and confirmation separate.
