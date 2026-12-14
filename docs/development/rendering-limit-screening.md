# Rendering limit screening

Keep the four existing limits for now. At 4× CPU slowdown, every
100-row chart opening had a main-thread task longer than 50 ms before
any limit took effect. No tested value qualified for confirmation.
The [scatter profiles](#scatter-cpu-profiles) point to sidebar layout
as the next place to investigate.

## Conditions on 2026-12-14

This experiment used the app at `95ea1c8` with local benchmark and
documentation changes. It screens the [existing limits](performance-standard.md#rendering-limits-to-calibrate)
on one machine. The reviewed `develop` baseline is still pending.

- Headless Chrome 158.0.8127.108 ran at 1366 × 768 on Windows 10.0.26300
  x64 with an Intel Core i5-1235U, 12 logical processors and 19.7 GiB of
  RAM. Windows reported 59 Hz. The second profile uses 4× CPU slowdown
  on the same machine and GPU.
- The runner verified the [core CSVs](../../scripts/bench/datagen/README.md)
  with seed 358 and used the [standard bindings](../decisions/001-core-benchmark-dataset.md).
  Each trial started in a fresh browser context. Full detail disabled
  only the selected chart's limit.
- [Screening](../decisions/004-repeated-benchmark-trials.md) requires
  four passes in five measured trials after an excluded warm-up.
  Repeated trials alternated which mode ran first. Times are in milliseconds.
  Parentheses give the interquartile range alongside each median.

## Smallest core input

We tested 100 rows in both modes to check for costs below each limit.
Both scatter charts drew all 100 points. Network drew 50 nodes and 100
links. TIN used optimized color rendering and produced 187 base triangles
and 11,968 leaves at the requested depth of three. The runner verified
the same geometry in both modes for every pair.

```sh
npm run bench -- --charts scatter,scatter3d,network,tin --sizes 100 --trials 5 --refresh-hz 59
```

**Render** gives the median time to a visible chart. **Blocked** gives
the median sum of time beyond 50 ms in main-thread tasks during that
render. **Unblocked** counts renders without such a task. The one-second
target and the long-task target are [scored separately](performance-standard.md#repeated-trials).

| Chart | CPU | Mode | Render (IQR) | Within 1 s | Blocked | Unblocked |
|---|---:|---|---:|---:|---:|---:|
| scatter | 1× | automatic | 68.7 (17.7) | 5/5 | 3.0 | 1/5 |
| scatter | 1× | full | 54.8 (12.8) | 5/5 | 0.0 | 5/5 |
| scatter | 4× | automatic | 788.9 (44.8) | 4/5 | 623.0 | 0/5 |
| scatter | 4× | full | 779.0 (246.9) | 4/5 | 631.0 | 0/5 |
| scatter3d | 1× | automatic | 199.0 (15.2) | 5/5 | 21.0 | 0/5 |
| scatter3d | 1× | full | 191.4 (11.2) | 5/5 | 12.0 | 1/5 |
| scatter3d | 4× | automatic | 1171.5 (28.7) | 0/5 | 790.0 | 0/5 |
| scatter3d | 4× | full | 1183.1 (225.2) | 0/5 | 799.0 | 0/5 |
| network | 1× | automatic | 64.2 (3.8) | 5/5 | 0.0 | 4/5 |
| network | 1× | full | 57.2 (8.4) | 5/5 | 0.0 | 5/5 |
| network | 4× | automatic | 782.1 (9.2) | 5/5 | 571.0 | 0/5 |
| network | 4× | full | 758.2 (4.1) | 5/5 | 566.0 | 0/5 |
| tin | 1× | automatic | 112.4 (11.1) | 5/5 | 47.0 | 0/5 |
| tin | 1× | full | 110.9 (6.3) | 5/5 | 46.0 | 0/5 |
| tin | 4× | automatic | 1308.8 (138.0) | 0/5 | 1167.0 | 0/5 |
| tin | 4× | full | 1277.9 (129.5) | 0/5 | 1105.0 | 0/5 |

At 4× slowdown, scatter and network passed the one-second screen in
both modes. 3D scatter and TIN missed it in every trial. All 40 measured
renders on that profile had long tasks. At native speed, scatter's
unblocked count varied from one to five despite identical point counts.
Differences between modes at this size cannot be attributed to sampling.

These results establish a gap at the smallest tested size. They leave
open how fewer points, a shallower TIN or a different graph would perform.
We did not run a full capacity search or test replacement limits.

## Scatter

The [scatter renderer](../../src/charts/scatter/renderers/svg.js) prepares
the data for all valid rows. Sampling limits how many SVG circles it draws.
The core configuration plots `x` against `y`, sizes points by `value`
and colors them by `category`.

### Exploratory renders

We first measured chart selection to the first visible result once per
condition. Automatic mode started sampling at the first tested size above
5,000 points. Full detail drew every row.

```sh
npm run bench -- --charts scatter --sizes 100,300,1000,3000,10000 --refresh-hz 59
```

| Rows | Automatic points | 1× automatic | 1× full | 4× automatic | 4× full |
|---:|---:|---:|---:|---:|---:|
| 100 | 100 | 32.9 | 42.9 | 826.8 | 890.2 |
| 300 | 300 | 77.2 | 56.5 | 890.2 | 935.7 |
| 1000 | 1000 | 97.2 | 120.3 | 1142.1 | 1073.5 |
| 3000 | 3000 | 154.3 | 156.4 | 1659.3 | 1372.1 |
| 10000 | 5000 | 248.3 | 361.1 | 2206.5 | 3405.3 |

At 4× slowdown both modes first missed the one-second target at 1,000
rows. Both had long tasks at **every** size. Using 300 points as a cap
on the strength of this run would ignore blocking and the cost of
processing the remaining rows in a larger input.

### Repeated interactions

We selected the smallest core input and the first one that triggers
sampling. Each trial [opens the chart](../../scripts/bench/chartPage.mjs)
and measures that render before sending any input. The hover trial
opens a tooltip on an exposed point. The click trial pins a tooltip
after hovering over the point in a fresh page.

```sh
npm run bench -- --charts scatter --interactions hover,click --sizes 100,10000 --trials 5 --refresh-hz 59
```

All 40 native-speed interactions met both targets. At 4× slowdown and
10,000 rows, sampling reduced the median wait for a hover tooltip from
285.3 to 190.5 ms. All five hovers still missed the 100 ms target.

**Hover** and **Click** give median visible response times. **Timely**
counts trials with a visible response within 100 ms and a matching
[Event Timing](performance-standard.md#interaction-trials) duration within
100 ms when available. **Unblocked** counts trials without a main-thread
task longer than 50 ms during that interaction.

| Rows | CPU | Mode | Points drawn | Hover | Timely | Unblocked | Click | Timely | Unblocked |
|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 100 | 1× | automatic | 100 | 39.4 (0.9) | 5/5 | 5/5 | 29.3 (1.1) | 5/5 | 5/5 |
| 100 | 1× | full | 100 | 40.0 (4.1) | 5/5 | 5/5 | 28.8 (0.6) | 5/5 | 5/5 |
| 100 | 4× | automatic | 100 | 89.0 (18.8) | 4/5 | 2/5 | 52.0 (9.4) | 5/5 | 5/5 |
| 100 | 4× | full | 100 | 89.5 (16.7) | 5/5 | 1/5 | 57.7 (9.9) | 5/5 | 2/5 |
| 10000 | 1× | automatic | 5000 | 35.5 (0.7) | 5/5 | 5/5 | 27.9 (2.4) | 5/5 | 5/5 |
| 10000 | 1× | full | 10000 | 53.4 (14.8) | 5/5 | 5/5 | 22.3 (1.9) | 5/5 | 5/5 |
| 10000 | 4× | automatic | 5000 | 190.5 (27.2) | 0/5 | 0/5 | 97.2 (33.7) | 2/5 | 0/5 |
| 10000 | 4× | full | 10000 | 285.3 (28.7) | 0/5 | 0/5 | 166.9 (14.9) | 0/5 | 0/5 |

Chrome reported matching events for 46 of the 80 measurements. At 4×
slowdown, one sampled click showed the tooltip in 77.1 ms but had an
event duration of 104 ms. That trial missed the target, which explains
why only two clicks passed despite a median visible response of 97.2 ms.

### Chart opening during the interaction trials

The 10,000-row input also let us check the cost of the current limit
in two separate sets of fresh pages. In the hover trials at 4× slowdown,
the median opening time was 2,804 ms with sampling and 3,691 ms with
full detail. In the click trials the medians were 2,019 and 2,966 ms.
The absolute times varied between sets, but every opening at that size
and slowdown exceeded one second and had a long task. These figures use
`renderMs` and `setup.blockedMs` from the interaction JSON. The interaction
timers exclude both chart opening and the initial save.

### Scatter CPU profiles

We profiled three additional automatic openings per size and CPU profile
in fresh pages. After [preparing the picker](../../scripts/bench/chartPage.mjs),
we started Chrome's DevTools CPU profiler with a requested 1 ms sampling
interval, ran `timeChart` and stopped the profiler. We excluded these
diagnostic runs from the timing tables.

For each recording, we counted entries in the profile's `samples` array
whose call stack included [`renderDirtyRegions`](../../src/app/renderCoordinator.js).
The table gives the median percentage of those entries that included
each function. The scroll restoration samples are part of the sidebar
column. The percentages describe sampled stacks within that render pass.
They cannot predict savings in time to first paint.

| Rows | CPU | Chart controls sidebar | Scroll restoration | Scatter renderer | Table preview and statistics |
|---:|---:|---:|---:|---:|---:|
| 100 | 1× | 61.0% | 39.0% | 29.3% | 9.1% |
| 100 | 4× | 55.5% | 34.7% | 33.6% | 5.9% |
| 10000 | 1× | 28.6% | 13.0% | 64.1% | 3.9% |
| 10000 | 4× | 38.1% | 14.8% | 56.8% | 3.5% |

At 100 rows and 4× slowdown, [`renderChartControlsSidebar`](../../src/features/datasetWorkspace/chartControls/chartControlsController.js)
appeared in 53 of 101, 71 of 128 and 65 of 112 samples. Within
`restoreSidebarScrollPosition`, most samples included `getBoundingClientRect`
after the controls had been rebuilt. A layout read here can also account
for earlier DOM changes. At 10,000 rows, the [scatter renderer](../../src/charts/scatter/renderers/svg.js)
accounted for a larger share, ranging from 35% to 59% on the slower
profile. The [hidden preview and statistics](../../src/features/datasetWorkspace/workspaceView.js)
ran at both sizes.

The next experiment should isolate the cost of reading layout while
restoring the sidebar. Preserve [focus and scroll position](../../tests/features/datasetWorkspace/chartControls/chartControlsController.scroll.test.js)
and repeat the same chart openings before returning to point limits.
