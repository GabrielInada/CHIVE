# ADR-005 — Prove performance improvements with paired rounds

Implemented on 2026-12-16 for [issue #371](https://github.com/GabrielInada/CHIVE/issues/371).

## Context

[Repeated trials](004-repeated-benchmark-trials.md) decide whether a size
meets a target. They do not show that new code is faster than old code.
Two runs of the same commit in separate sessions differed by up to 2× at
10,000 rows. On a laptop with performance and efficiency cores, the same
code ran at about 90 ms or about 200 ms from one page to the next
([#380](https://github.com/GabrielInada/CHIVE/issues/380)). Comparing a
block of old trials with a later block of new trials mistakes that drift
for an effect.

## Decision

Compare old and new code in paired rounds within one session. Each round
runs one fresh-context trial of each version. The order is random and
balanced, so each version runs first in half of the rounds. Each version
gets one excluded warm-up before the first round.

For each round, compute the ratio r = new time / old time. Report the
median ratio and the interval from the second smallest to the second
largest of ten ratios. An improvement is proven when at least 9 of 10
rounds are faster by more than a threshold t. Equivalently, the second
largest ratio is below 1 − t.

t is the larger of 5% and the widest excursion of an A/A run: the same
protocol with one commit in both arms, measuring how far the second
smallest or second largest ratio lies from 1. Repeat the A/A run when the
machine, its power or CPU affinity settings, or the Chrome major version
changes.

Five faster rounds out of five mark a result as promising, not proven. An
inconclusive result may be extended once to 20 rounds that need 16 wins,
when the extension was declared before the first run. Each case, size and
CPU profile is claimed separately.

## Consequences

With t = 0, nine wins in ten rounds is a one-sided sign test with p of
about 0.011. The interval from the second smallest to the second largest
ratio covers the median ratio with probability of about 97.9% for any
continuous distribution of ratios. Both figures assume independent rounds.
The same browser process, host and display can correlate them, and the
A/A threshold absorbs part of that. The 5% floor is a CHIVE judgment, not
a sourced number.

The rule can only prove an effect that the measurement can resolve. Times
that end at a painted frame move in steps of one frame, so a response a
few frames long cannot show a small change. Machines with mixed core
types need Chrome pinned to one core type. The
[performance standard](../development/performance-standard.md#proven-improvements)
describes how to choose the case, metric and settings.

Until the harness runs paired commits
([#373](https://github.com/GabrielInada/CHIVE/issues/373)), rounds are run
by hand with the same protocol. Earlier results that alternated blocks of
old and new trials, such as [#372](https://github.com/GabrielInada/CHIVE/pull/372),
count as strong evidence, not as proven improvements.

The protocol follows published practice for benchmark comparisons:

- Georges, Buytaert and Eeckhout, [Statistically rigorous Java performance evaluation](https://dri.es/files/oopsla07-georges.pdf) (OOPSLA 2007).
- Kalibera and Jones, [Rigorous benchmarking in reasonable time](https://kar.kent.ac.uk/33611/) (ISMM 2013).
- Mytkowicz, Diwan, Hauswirth and Sweeney, [Producing wrong data without doing anything obviously wrong!](https://users.cs.northwestern.edu/~robby/courses/322-2013-spring/mytkowicz-wrong-data.pdf) (ASPLOS 2009).
- Abedi and Brecht, [Conducting repeatable experiments in highly variable cloud computing environments](https://research.spec.org/icpe_proceedings/2017/proceedings/p287.pdf) (ICPE 2017).
- Chromium [Pinpoint](https://chromium.googlesource.com/chromium/src/+/HEAD/docs/speed/perf_trybots.md), [Tachometer](https://github.com/google/tachometer) and [Criterion.rs](https://bheisler.github.io/criterion.rs/book/analysis.html).
