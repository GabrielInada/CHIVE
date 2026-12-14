# CHIVE performance standard

This draft describes the experiments for
[issue #358](https://github.com/GabrielInada/CHIVE/issues/358).
[ADR-003](../decisions/003-fixed-rendering-limits.md) establishes fixed,
experimentally determined defaults. Calibration is pending.

## Run the benchmarks

The [local runner](../../scripts/bench/run.mjs) measures core CSV upload,
preview and auto-save by default. Use `--charts` to measure chart rendering.
It runs one trial per size, CPU profile and mode. Use these results to explore
bottlenecks. Interaction measurements, repeated trials and the reviewed
baseline are still pending.

Use Node 22 or later and Chrome or Chromium. Set `CHROME_PATH` if the browser
is outside its usual install location. Generate the [core inputs](../../scripts/bench/datagen/README.md)
once from the repository root, then run the benchmark whenever needed.

```sh
uv run --locked --project scripts/bench/datagen python -m scripts.bench.datagen
npm run bench
```

The runner reads every size in `bench-results/datasets/manifest.json` in
ascending order. It checks byte lengths and SHA-256 before opening Chrome.
Use `--data-dir` for another core manifest directory. For a quick check,
select a subset and supply the display refresh rate in Hz if known.

```sh
npm run bench -- --sizes 100,300 --refresh-hz 60
npm run bench -- --charts all --sizes 100 --refresh-hz 60
npm run bench -- --charts scatter,network,tin --sizes 1000,3000,10000
```

Each trial opens the raw app in a new browser context with empty storage
and a 1366 × 768 viewport. The runner selects the real file input, accepts
the app's large-data warnings, checks the imported row count and preview,
and waits for the SQLite worker to acknowledge the automatic save.
In CSV runs, it keeps the first trial with a load or save over 10 s and
stops that profile.

For chart runs, `--charts all` covers every workspace chart. A comma-separated
list selects a subset. The four charts with [rendering limits](#rendering-limits-to-calibrate)
run in automatic and full detail at each size. Full detail can require
substantial memory. Start with small inputs and work up in order. Omitting
`--sizes` requests the entire core series.

A chart taking more than 10 s fails and stops that chart, mode and CPU
profile. The other series continue. An error or timeout stops the affected
series. The command writes the report and exits with a nonzero status if
any case failed.

Open the timestamped `csv-*.md` or `charts-*.md` table in `bench-results/`
for capacity and per-trial timings. The JSON beside it includes the verified inputs, version
and machine details, page observations, heap and DOM counts, and failures.
The physical refresh rate is `null` when omitted. The idle frame rate
estimated from headless Chrome is a separate observation. Both files stay local.

## What to measure

Report capacity for each chart, operation, profile and rendering mode.
For each target, give the largest tested input row count that meets it,
along with the amount of work actually rendered. For example, a chart
that samples 100,000 valid points down to 5,000 measures the cost of
processing 100,000 points and drawing 5,000. Read the actual count from
the result. A sample can contain fewer points than the configured limit.

| Operation | Target |
|---|---|
| Pan, zoom, drag, live color preview | Each frame within 16.7 ms at 60 Hz |
| Hover tooltip, click, filter apply | Visible response within 100 ms |
| Chart change, CSV load | Result visible within 1 s without a busy indicator |
| Main-thread work | No task longer than 50 ms |

Record feedback separately from completion. Show a light busy indicator
from about 2 s and percentage progress past 10 s. A chart render that
exceeds 10 s fails. Stop advancing that series at the first step over 10 s.

The targets draw on [Nielsen's response times](https://www.nngroup.com/articles/response-times-3-important-limits/)
and the [RAIL model](https://web.dev/articles/rail).
[Liu and Heer](https://idl.cs.washington.edu/files/2014-Latency-InfoVis.pdf)
found that added latency affected exploratory actions differently, which
is why we measure them separately. The 10 s failure rule is a CHIVE choice.

## Comparable runs

Use the [core chart bindings](../decisions/001-core-benchmark-dataset.md)
and verify each CSV's SHA-256 against its manifest before measuring.
Run the nine nested sizes from 100 to 1,000,000 rows on both profiles.
Use the [workload map](../../scripts/bench/datagen/workloads.json) to select
the affected charts and operations for [matched variations](../decisions/002-benchmark-variations.md).
The [dataset guide](../../scripts/bench/datagen/README.md) lists sizes,
generation commands, profiles and integrity checks.

Run each case in a fresh page, first at native speed and separately on
the same machine with [4× CPU throttling](https://developer.chrome.com/blog/devtools-grounded-real-world).
The GPU stays the same, which matters for 3D scatter. Record the commit,
date, CPU model and core count, RAM, OS, Chrome version, display refresh
rate, chart options and dataset hash. Exclude user and host names. Collect
timings locally, outside CI.

## Rendering limits to calibrate

These are the starting values in the application. Each applies to the
geometry a chart prepares after filtering. Top N, grouping and other
choices about what to display stay fixed during a comparison.

| Chart | Current automatic behavior | Record for each render |
|---|---|---|
| [Scatter](../../src/config/charts/definitions/scatter.js) | Sample above 5,000 points. Users can request a full render. | Valid and drawn points |
| [3D scatter](../../src/config/charts/definitions/scatter3d.js) | Sample above 50,000 points | Valid and drawn points |
| [Network](../../src/config/charts/definitions/network.js) | Ask before drawing more than 1,000 nodes or 2,000 links | Nodes, links and whether the graph was drawn |
| [TIN](../../src/config/charts/definitions/tin.js) | Reduce subdivision depth to aim for at most 262,144 leaf triangles | Base triangles, requested and effective depth, leaf count and color mode |

For TIN, each extra level multiplies the number of leaves by four.
The [depth calculation](../../src/charts/tin/math.js) stops at zero even
when the base mesh alone exceeds the budget. Flat and constant-Z surfaces
use depth zero. Changing color mode is a separate experiment.

### Paired measurements

Run the following pair for every chart with a limit. Start each member
in a fresh page with identical input bytes, chart settings, viewport and
hardware profile. Set the mode before timing the render.

1. Measure **automatic rendering** with the shipped limits and no prior
   approvals. Keep samples, reduced detail and prompts identifiable. A
   prompt or loading message never counts as a completed chart.
2. For **full detail**, turn off only the relevant chart's limit in
   [Settings → Performance](../user/guide.md#rendering-limits) and confirm.
   Keep filtering, validation, aggregation and chart options intact.
   Verify that the renderer attempted the expected geometry. For TIN,
   preserve the requested subdivision depth and color mode.

Record the [active limits](../../src/charts/shared/renderBudget.js) with
each result. A bulk toggle is useful for testing a dashboard but changes
multiple variables in a single-chart experiment. A network prompt gives
no automatic render time to compare against a full graph.

### Proposed calibration procedure

1. Use the full-detail results to locate the last passing size and first
   failure for each budget. Refine the interval between them.
   Add reproducible cases near each candidate in its own units. For network,
   vary nodes and links separately, then test both limits together. Existing
   datasets reach only 500 nodes, so testing the current 1,000-node limit
   requires additional graph cases.
2. Propose the largest tested value that meets the render and interaction
   targets on both profiles across the relevant cases. Report a lower bound
   if all sizes pass. Investigate inconsistent results before choosing a
   value. If even the smallest case fails, report that gap.
3. Validate the proposed defaults in fresh runs below, at and above each
   boundary. Include large inputs because preparation can still scan every
   row. Record the supporting measurements with any change to a limit.

Decide the repeat count and pass rule for noisy trials before collecting
the baseline. Keep failed attempts and timeouts in the results.

## Measurement boundaries

Measure CSV load from file selection to visible table, with auto-save
reported separately. Measure chart rendering from request to the first
paint showing the result. For 3D scatter, wait for the loaded renderer.
For network, measure ongoing simulation frames separately.

For CSV, the page clock starts when the file input fires `change`. The
preview fades in, so inserting a row alone is insufficient. The runner
waits for a nontransparent data cell in the viewport and samples the next
animation frame. This estimates visibility and can include an extra frame.
Feedback uses the same test for the progress message. The save duration
excludes the debounce delay. Count each long task or frame that overlaps
the interval from file selection through both preview and save completion.
This includes the task that dispatched `change`.

For charts, the runner applies the [core bindings](../decisions/001-core-benchmark-dataset.md)
through the dataset configuration facade while the chart is disabled. It
waits for that save and opens the chart picker. Timing starts just before
clicking the selected chart. The runner checks that the workspace SVG or
loaded 3D canvas is visible in the viewport, then samples the next animation
frame. As with the CSV preview, this estimates the first visible paint.
It records 3D loading feedback and network approval prompts separately.
Prompts contribute to neither rendering capacity nor the long-task target.

For each task, count the portion beyond 50 ms that falls between selection
and the visible result. This excludes work such as a resize redraw after
the first paint. Report Chrome's blocking duration for each overlapping
long animation frame separately. Allow two more frames for observers and
layout. After timing, request garbage collection
through DevTools so discarded picker and Settings dialogs do not inflate
the chart's retained JS heap and DOM node counts. The network simulation
may still be running. After sampling memory, check the bindings,
active limits and [rendered geometry](../../scripts/bench/chartGeometry.mjs).
The core CSV has no missing coordinates. Scatter counts come from the SVG
or the localized 3D canvas label. For a connected TIN, count base triangles
as edges minus vertices plus one, then count leaf subpaths across fill
colors to verify the effective depth. A geometry mismatch fails the case.

Use [User Timing](https://www.w3.org/TR/user-timing/) on the main thread
for the four steps below. Clear marks and measures after reading them.

| Step | Start and end |
|---|---|
| `chive:ingest` | [`ingestFile`](../../src/services/dataIngestService.js) posts work to the worker and receives parsed rows |
| `chive:persist` | [`persistState`](../../src/services/persistence/lifecycle.js) starts the backend write and receives acknowledgement |
| `chive:filter` | Each [`deriveShownDataset` call](../../src/app/renderCoordinator.js) starts and returns |
| `chive:render` | Each [`renderFull` or `renderRegions` callback](../../src/app/renderCoordinator.js) starts and returns, with the affected regions recorded |

A synchronous render pass can finish before paint. Use
[Event Timing](https://www.w3.org/TR/event-timing/) for supported inputs
and verify that the expected change appeared. For continuous motion,
record intervals between [animation frame callbacks](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame),
which run before repaint. Flag missing observations explicitly.

Sum the time beyond 50 ms in each [long task](https://www.w3.org/TR/longtasks-1/).
Report [long animation frames](https://developer.chrome.com/docs/web-platform/long-animation-frames)
separately to avoid counting the same stall twice. Once the chart settles,
capture `JSHeapUsedSize` and `Nodes` with DevTools `Performance.getMetrics`.

### Recording a case

[Step timing](../../src/services/performanceMarks.js) is off by default.
On the raw-static app with a dataset selected, run this in the browser
console to inspect one full refresh.

```js
const timing = await import('./src/services/performanceMarks.js');
timing.startPerformanceRecording();
window.chiveDebug.refreshView();
console.table(timing.stopPerformanceRecording());
```

Start recording before the action. For asynchronous cases, wait for the
expected result and any save acknowledgement before stopping. The ingest
interval includes time spent waiting for row-count confirmation, so answer
prompts automatically. Dataset joins and project replacement are excluded.

Stopping returns completed steps in start order and clears their timeline
entries. Late replies cannot enter the next recording. Each step reports
`startTime` and `duration` in milliseconds and `detail.ok` for its outcome.
A render also lists the requested regions in `detail.regions`. Its duration
includes any filter step inside it. Adding the two would count that work twice.
