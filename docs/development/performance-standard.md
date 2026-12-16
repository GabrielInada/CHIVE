# CHIVE performance standard

This draft describes the experiments for
[issue #358](https://github.com/GabrielInada/CHIVE/issues/358).
[ADR-003](../decisions/003-fixed-rendering-limits.md) establishes fixed,
experimentally determined defaults. The [first screening run](rendering-limit-screening.md)
checks whether the current charts meet the targets before sampling starts.

## Run the benchmarks

The [local runner](../../scripts/bench/run.mjs) measures core CSV upload,
preview and auto-save by default. Use `--charts` for chart rendering or
`--interactions` for [interaction measurements](#interaction-trials).
By default it runs one exploratory trial per size, operation, CPU profile
and mode. Use `--trials 5` for screening and `--trials 10` to confirm a
candidate boundary. The [baseline generator](#generate-a-baseline) combines
repeated runs for review. The first reviewed `develop` baseline is still pending.
Use `--compare` to measure two commits in [paired rounds](#run-the-rounds).

Use Node 24 or later and Chrome or Chromium. Set `CHROME_PATH` if the browser
is outside its usual install location. Generate the [core inputs](../../scripts/bench/datagen/README.md)
once from the repository root, then run the benchmark whenever needed.

```sh
uv run --locked --project scripts/bench/datagen python -m scripts.bench.datagen
npm run bench
```

The runner reads every size in `bench-results/datasets/manifest.json` in
ascending order. It checks byte lengths and SHA-256 before opening Chrome.
Use `--data-dir` for another dataset root. For a quick check,
select a subset and supply the display refresh rate in Hz if known.

```sh
npm run bench -- --sizes 100,300 --refresh-hz 60
npm run bench -- --charts all --sizes 100 --refresh-hz 60
npm run bench -- --charts scatter,network,tin --sizes 1000,3000,10000
npm run bench -- --interactions all --sizes 100 --refresh-hz 60
npm run bench -- --interactions hover,click,filter --sizes 100,1000
npm run bench -- --interactions color --charts bar,tin --sizes 100,300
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
`--sizes` requests the entire series for the selected dataset.

If a chart or interaction takes more than 10 s, the case fails. A failure
or timeout stops only the affected series. The other operations, charts,
modes and CPU profiles continue. The command writes the report and exits
with a nonzero status if any case failed. Missing a performance target
alone leaves the command successful.

Open the timestamped `csv-*.md`, `charts-*.md` or `interactions-*.md` table
in `bench-results/` for capacity and timing summaries. A
[preview interval comparison](#comparing-preview-intervals) writes
`preview-*.md`. The JSON beside each table includes verified inputs,
version and machine details, page observations and failures. CSV and
chart results also include heap and DOM counts.
The physical refresh rate is `null` when omitted. The idle frame rate
estimated from headless Chrome is a separate observation. Both files stay local.

### Hybrid CPUs

Some laptop CPUs mix fast performance cores with slower efficiency cores.
Windows can move Chrome between them from one page to the next, so the
same code runs at two speeds. On an i5-1235U, filter apply at 100 rows
took about 90 ms or about 200 ms with no change in code. The Windows power
mode did not change this; pinning Chrome did
([measurements](https://github.com/GabrielInada/CHIVE/issues/380)).

On Windows, `--cpu-affinity` runs Chrome on chosen logical processors.
`performance` selects the fastest core class that Windows reports. A
hexadecimal mask selects processors by number, so `0xF` means 0 to 3.

```sh
npm run bench -- --interactions filter --sizes 100 --cpu-affinity performance
```

The runner starts Chrome with the mask and checks every Chrome process
when it opens and again at the end. A process outside the mask stops the
run before it starts. At the end, the report keeps the measurements, records
the problem as `cpuAffinityLost` and exits with a nonzero status. The mask
is part of the machine profile, so compare and combine only runs that used
the same setting.

### Matched variations

Use `--datasets` to measure how changing one property affects a workload.
Generate both members of the comparison first. The generator's `all` option
replaces the core and variation manifests with the default sizes.

```sh
uv run --locked --project scripts/bench/datagen python -m scripts.bench.datagen --datasets all
npm run bench -- --datasets all
npm run bench -- --datasets missing-10 --interactions filter
npm run bench -- --datasets categories --charts bar
npm run bench -- --datasets x-shuffled,lognormal --charts line
npm run bench -- --datasets graph-500-power-law --interactions simulation --trials 5
```

The default `--datasets core` keeps the capacity search separate.
`--datasets all` selects every comparison applicable to the requested
workloads. Without `--charts` or `--interactions`, that covers CSV loading,
preview and auto-save with missing cells, extra columns and longer text.
Use `--datasets all --charts all` for all relevant chart renders or
`--datasets all --interactions all` for interactions. The
[workload map](../../scripts/bench/datagen/workloads.json) determines which
charts each variation exercises. A chart interaction uses that chart's
properties. The filter uses the table preview with missing cells.

`--datasets categories` selects all six category variations. A comma-separated
list of [variation names](../../scripts/bench/datagen/README.md#variations)
selects individual comparisons. Each named variation needs a relevant workload.
The [runner](../../scripts/bench/comparisons.mjs) adds controls automatically.

| Variation | Matched control |
|---|---|
| Zipf category counts | Uniform counts with the same number of categories |
| `graph-500-power-law` | `graph-500-uniform` |
| `x-shuffled` or `x-sorted` | Compare shuffled rows with sorted rows, keeping line sorting enabled |
| All others, including uniform categories and `graph-50-power-law` | Core at the same row count |

By default the runner takes sizes from the variation manifest. The generator
defaults to 1,000 rows for graphs and 10,000 for other variations. `--sizes`
requires the specified counts on both sides of every selected comparison.
The runner checks the workload, seed, generator versions, byte counts and
hashes before starting Chrome. It reuses a control measurement only at the
same size, operation, chart, mode and CPU profile. Repeated trials reverse
the order of datasets and modes between measurements. Each series stops
independently.

Open `variations-*.md` for the timing differences and per-dataset results.
The difference is the variation median minus the control median. Each
comparison uses the operation's primary timing. Color trials also compare
preview gaps. A missing or incomplete side leaves the difference unavailable.
The JSON keeps the selected `inputs` by dataset, the requested `comparisons`,
raw trials, separate capacities and the calculated `differences`.
One exploratory measurement per side is useful for checking the setup.
Use [repeated trials](#repeated-trials) before drawing conclusions.

### Repeated trials

Screen a range of sizes first. Then confirm both sides of the apparent
cutoff in a fresh run. Use the same input hashes, settings, commit and
machine for both stages. The examples below show the command syntax.

```sh
npm run bench -- --sizes 100 --trials 5 --refresh-hz 60
npm run bench -- --charts scatter --sizes 3000,10000 --trials 5 --refresh-hz 60
npm run bench -- --interactions filter --sizes 100 --trials 10 --refresh-hz 60
```

| Option | Warm-ups per case | Measured trials | Passes required per target |
|---|---:|---:|---:|
| `--trials 1` (default) | 0 | 1 | 1, exploratory only |
| `--trials 5` | 1 | 5 | 4, screening |
| `--trials 10` | 1 | 10 | 9, confirmation |

Each warm-up and measurement gets a new browser context. For paired
charts, the measured order alternates between automatic first and full
detail first. One size of a paired chart at `--trials 5` runs 24 times
across the two modes and two CPU profiles. Start with a small subset.

The [scoring rules](../../scripts/bench/trials.mjs) count a trial only
when it meets all conditions for that target. For example, a color trial
needs both timely frames and timely preview updates. The long-task target
is scored independently. A missing task observation leaves that target
unavailable. An approval prompt, an incomplete set, an error or a 10 s
stop in a repeated run cannot establish capacity. That includes a stop
during warm-up. Keep unsuccessful runs for review.

Capacity is the largest tested size that passed each target. If a smaller
size missed the same target, the table shows both sizes, for example
`30000 (first miss at 10000)`. The JSON capacity entry records the smallest
such miss in `firstTargetMissRows` for timing or `firstUnblockedMissRows`
for long tasks. Each field appears only when a smaller size missed. Repeat
the measurements around both sizes before choosing a limit.

The Markdown tables show completed counts, pass counts and median (IQR)
in milliseconds. The interquartile range is the 75th percentile minus
the 25th. For percentile fraction `p`, linearly interpolate at zero-based
position `p × (n - 1)` in the sorted measurements. Missing values are
excluded. The JSON records the `policy`, per-size `summaries` with sample
counts and quartiles, and all raw `cases`. Trial zero is the excluded
warm-up. [ADR-004](../decisions/004-repeated-benchmark-trials.md) explains
the pass counts and their limits.

### Generate a baseline

Collect the reports with a clean working tree. Set `--refresh-hz` to the
physical display rate on the test machine. The examples above assume 60 Hz.
Keep the paths printed by each benchmark command. Pass the selected JSON
files to the [generator](../../scripts/bench/generateBaseline.mjs) together.
Replace each `DATE` with the timestamp from that report.

```sh
npm run bench:baseline -- bench-results/csv-DATE.json bench-results/charts-DATE.json
npm run bench:baseline -- --check
```

By default the generator writes `performance-baseline.json` and
`performance-baseline.md` under the ignored `bench-results/baseline/`.
Each invocation replaces the pair using only the reports supplied.
`--check` compares the table with the JSON without changing either file.
It works without Chrome, the CSVs or the raw reports.

To replace one chart's measurements, for example after rerunning a chart
whose series was disturbed, exclude it from the earlier report. The path
after the chart name must match one of the listed reports. Exclusion drops
every measurement of that chart from that report, so the rerun has to cover
all of its modes, profiles and sizes. The JSON records each exclusion with
the start date of its run, and the table lists it under the machine profile.

```sh
npm run bench:baseline -- --exclude tin:bench-results/charts-DATE.json bench-results/charts-DATE.json bench-results/charts-RERUN.json
```

The generator checks the commit, machine, browser, viewport, chart settings
and generator versions across runs. It matches each trial to the hash in
its embedded manifest. Use disjoint sizes when splitting a series across
commands. Duplicate measurements within a phase, missing trials without
a recorded stop and measurements after a stop invalidate the series.
Exploratory trials and modified preview intervals belong in separate
experiments.

The generator recalculates capacity from the attempts. Five-trial screening
and ten-trial confirmation have separate tables. Matched comparisons use
their own controls and never contribute to core capacity. The JSON retains
input profiles, dates, settings, per-size statistics and the attempt where
a series stopped. Inspect the local report for the full error or page trace.

For each completed trial, `stepsMs` totals repeated calls to each named
step separately. It then summarizes those totals across trials. A missing
step supplies no sample. The synchronous render step can include filtering.
Keep both separate from the elapsed time to the visible result.

### Review a baseline for publication

A local draft can cover a single operation or size. For publication,
verify that the recorded commit is the intended clean `develop` revision.
Check the nine core sizes up to each stopping point, both CPU profiles,
all chart modes and interactions, and the relevant matched variations.
Review the confirmation runs around each proposed boundary. Investigate
missing measurements and disagreements before drawing conclusions.

Run the generator again with the same report paths and add
`--output docs/development` before the first path. Review both files on
a branch and check the table with the following command.

```sh
npm run bench:baseline -- --output docs/development --check
```

Explain the reason for the update in the pull request. Include the
capacity changes from the Markdown diff and flag changes in measurement
conditions. Keep raw reports and generated CSVs under `bench-results/`.

### Baseline policy

Refresh the published baseline at each minor release that contains a
`performance` pull request, and always at 1.0.0. Once a baseline is
published, each release note links the current baseline and the CHIVE
version it measured. To check a release candidate for regressions,
compare it with the previous release tag in [paired rounds](#run-the-rounds),
for example `--compare v0.0.1 --head develop`.

## Proven improvements

A `perf:` pull request claims an improvement only when paired rounds
prove it, as [ADR-005](../decisions/005-paired-performance-claims.md)
decides. Capacity runs answer a different question: whether a size meets
a target.

### Choose the case

Declare the case before the first run: operation, chart, size, CPU
profile and metric. Measure where the change acts. A change whose saving
grows with the data shows best at a large size. A change that saves a
fixed amount of work shows best in a metric that measures that work,
such as the synchronous render step, because a larger case dilutes it.

Times that end at a painted frame, such as the response to a click, move
in steps of one frame: 16.7 ms at 60 Hz. Event Timing rounds to 8 ms.
Below about ten frames, 170 ms at 60 Hz, one frame is more than 10% of
the result, over twice the 5% threshold floor. Use a continuous metric or a
larger case there. A result holds for the case measured. Show a change
claimed as general on at least two sizes or dataset variations.

### Run the rounds

Use one machine on AC power with other programs closed. On a hybrid CPU,
[pin Chrome](#hybrid-cpus) with `--cpu-affinity performance` for every run.

`--compare <base>` runs the rounds. It checks out the base commit in a
temporary `git worktree` and serves it beside the working tree, the
head, in the same Chrome. `--head <ref>` measures a commit in place of
the working tree. If a run is interrupted, `git worktree prune` clears
the leftover checkout. The working tree's benchmark code measures both arms,
so both commits need the app hooks it uses, such as `chiveDebug` and the
`chive:*` step measures. Select the case with `--charts`,
`--interactions` and `--sizes`. Each case runs at both CPU profiles.

Calibrate first with one commit in both arms. The A/A report gives each
case's excursion, and t is the larger of 5% and that excursion. Repeat
the calibration when the machine, its power or affinity settings, or the
Chrome major version changes.

```sh
npm run bench -- --compare develop --head develop --charts scatter --sizes 10000 --cpu-affinity performance
npm run bench -- --compare develop --charts scatter --sizes 10000 --cpu-affinity performance --threshold-from bench-results/aa-charts-<date>.json
```

Each case runs one excluded warm-up of each commit, then ten rounds.
Each round measures both commits once in fresh browser contexts, in
random order, with each commit first in five rounds. `--rounds 5`
screens, and `--rounds 20` runs a declared extension. `--metric`
declares the metric. The default is the case's target metric, such as
`renderMs` for a chart. `renderStepMs` and `filterStepMs` total the
app's render or filter steps in a trial, a continuous metric for a
change that saves a fixed amount of work. `--threshold-from` reads t for
each case from an A/A report. It refuses a report measured with another
CPU, affinity mask, Chrome major version or number of rounds.

The command writes `paired-*.md` and `.json`, or `aa-*` for an A/A run,
in `bench-results/`. The table gives each case's median ratio, interval,
rounds faster and slower by more than t, t and verdict. A verdict without
a calibrated t is marked uncalibrated and does not support a claim.

### Decide

For each round, divide the new time by the old time. Sort the ten ratios.

| Result | Rule |
|---|---|
| Proven improvement | The second largest ratio is below 1 − t: at least 9 of 10 rounds faster by more than t |
| Proven regression | The second smallest ratio is above 1 + t |
| Promising | 5 of 5 rounds faster by more than t in a screening run; confirm in a separate run of ten |
| Inconclusive | Neither; one extension to 20 rounds needing 16 wins is allowed only if declared before the first run |

Report the median ratio with the interval from the second smallest to
the second largest ratio. In the pull request, fill in the performance
evidence section of the template: case, CPU profile, metric, median
ratio, interval, wins out of rounds, t and its calibration date, order
scheme, both commits, Chrome version, CPU affinity and the command or
script used. Say "no proven change" when the rule is not met, and keep
the measurements.

## What to measure

Report capacity for each chart, operation, profile and rendering mode.
For each target, give the largest tested input row count that meets it,
along with the amount of work actually rendered. For example, a chart
that samples 100,000 valid points down to 5,000 measures the cost of
processing 100,000 points and drawing 5,000. Read the actual count from
the result. A sample can contain fewer points than the configured limit.

| Operation | Target |
|---|---|
| Pan, zoom, drag, live color preview | No dropped frame at 60 Hz: no gap over 25 ms |
| Hover tooltip, click, filter apply | Visible response within 100 ms |
| Chart change, CSV load | Result visible within 1 s without a busy indicator |
| Main-thread work | No task longer than 50 ms |

Frame timestamps vary by a few tenths of a millisecond around 16.7 ms,
so a literal 16.7 ms limit fails smooth motion on a 60 Hz display. A
trial misses the motion target only when a gap exceeds 25 ms, about 1.5
frames, which means a display refresh was missed. Reports still count
frames longer than 16.7 ms.

Record feedback separately from completion. Show a light busy indicator
from about 2 s and percentage progress past 10 s. A chart render that
exceeds 10 s fails. Stop advancing that series at the first step over 10 s.

A chart that draws in chunks across frames meets the 1 s target with its
first result, and the 10 s rule applies to completion. The first result
counts only when its scales are final. For a chart with one mark per row,
that is the first chunk of a sample that keeps each axis's extrema. For a
chart that aggregates rows into a few marks, every category is present
and no later total moves a value axis or a percentage. The chart must
signal when that result is ready, so the runner can record the time to
that signal separately from completion. No chart draws in chunks yet;
[issue #353](https://github.com/GabrielInada/CHIVE/issues/353) adds the
signal and its measurement. For a chart that draws in one pass, the two
times are the same, so earlier capacities stay comparable.

The targets draw on [Nielsen's response times](https://www.nngroup.com/articles/response-times-3-important-limits/)
and the [RAIL model](https://web.dev/articles/rail).
[Liu and Heer](https://idl.cs.washington.edu/files/2014-Latency-InfoVis.pdf)
found that added latency affected exploratory actions differently, which
is why we measure them separately. The 10 s failure rule is a CHIVE choice.

## Comparable runs

Current benchmarks use only synthetic datasets. Report capacity for the
tested inputs and conditions. We plan to [compare results on real datasets](benchmark-datasheet.md#planned-comparisons-with-real-datasets)
to check how well those estimates hold across practical workloads.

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
date, CPU model and core count, CPU affinity, RAM, OS, Chrome version,
display refresh rate, chart options and dataset hash. Exclude user and host names. Collect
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

Start with the [smallest core input](rendering-limit-screening.md).
Check the visible result and long tasks separately. If the chart already
blocks the main thread below its limit, profile the work that happens
on every chart change before choosing a smaller sample.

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

Use the [repeated trial procedure](#repeated-trials) for screening and
confirmation. Keep the two reports separate and investigate disagreements
before adopting a limit.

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
long animation frame separately. Allow two more frames for layout. Chrome
delivers a painted frame's long animation frame and event entries only once
the frame is presented, about 200 ms later in headless Chrome, so wait up to
1 s until every long task that began before the wait overlaps a reported
frame. Chrome occasionally reports none. If a long task in the case still
overlaps no frame, record long-frame blocking as unmeasured, not as zero.
After timing, request garbage collection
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

### Interaction trials

Use `--interactions all` for the full set below or pass a comma-separated
list of operations. Adding `--charts` restricts the run to the selected
charts and excludes the table preview. Each operation starts in its own
browser context. The [input driver](../../scripts/bench/interaction.mjs)
waits for the upload, verifies chart geometry and lets chart activation
finish saving before sending input. The simulation trial starts while
the network is still moving. An approval prompt supplies no interaction
measurement. Inspect `setup` in the JSON to separate chart preparation
from the interaction.

| Operation | View | Input and required result |
|---|---|---|
| `hover` | Scatter | Move onto an exposed point and show its tooltip |
| `click` | Scatter | Click a hovered point and show a pinned tooltip |
| `filter` | Table preview | Apply `x < 500` and `y > 500` together and show the independently counted matching rows in the filter strip |
| `pan` | Pie, network | Drag the plot and verify the SVG viewport transform changes |
| `zoom` | Pie, network, 3D scatter | Scroll the wheel over the plot and verify the SVG transform or 3D image changes |
| `drag` | 3D scatter | Drag to rotate and verify the 3D image changes |
| `color` | Bar, TIN | Preview 24 colors through the bar fill or TIN edge control and verify the final SVG color |
| `simulation` | Network | Check that a node continues moving over 24 frame intervals |

Chrome dispatches mouse input through DevTools. For hover, click and
filter, measure from the page event timestamp to the frame after the
expected result becomes visible. Match Event Timing by event name
(`pointerover` or `click`) and start time. The 100 ms target applies to
the visible response and to the matching entry when available. Chrome
can omit events below the requested 16 ms threshold. The report distinguishes
an unobserved event from an unsupported API. Neither is a zero-duration
measurement. The filter trial waits for the save after timing the response.

Gestures use 24 moves of 5 CSS pixels right and 2 down or 24 wheel events
with `deltaY = -12`. The driver waits for each browser acknowledgement
and aims for one input every 16 ms. The page samples frame timestamps
independently. For 3D checks, compare two in-memory captures of the center
of the canvas outside the timed window. This verifies a change across
the gesture without recording each rendered frame.

The color trial dispatches a bubbling `input` event on the real color
control each frame. It excludes the native picker UI and the final
`change` commit. A frame callback can run while the chart still shows
an old color. The [page sampler](../../scripts/bench/interactionPage.mjs)
therefore counts how many of the 24 colors appear and records both frame
intervals and gaps between observed SVG color changes, including the
initial wait and the trailing update.
The 25 ms dropped-frame limit applies to both. The same limit applies to
gestures and network motion. Check the idle frame rate when interpreting
misses on displays running below 60 Hz.

### Comparing preview intervals

Use `--preview-ms` with `--interactions color` on the core dataset.
The [first screening run](preview-intervals.md) compared waits of roughly
one and three frames at 60 Hz with the [app default](../../src/app/applicationInitializer.js)
of 120 ms. Supply the display refresh rate for your machine if known.

```sh
npm run bench -- --interactions color --charts bar --sizes 100 --preview-ms 16,50 --trials 5
npm run bench -- --interactions color --charts tin --sizes 100 --preview-ms 16,50 --trials 5
```

The runner always includes the original callback as its control. In each
candidate's fresh page, the [driver](../../scripts/bench/interactionTargets.mjs)
registers the same [render function](../../src/app/renderCoordinator.js)
through the [preview callback](../../src/features/datasetWorkspace/chartControls/livePreviewBridge.js)
with a different [throttle](../../src/utils/throttle.js) wait. The resize
and filter callbacks stay unchanged. The JSON records `previewMs` as
`null` for the control or the candidate's wait in whole milliseconds
from 0 to 9,999. Zero requests a render on every input. Omitting the
option runs the ordinary interaction benchmark.

Compare waits within the same chart, rendering mode, input and CPU
profile. Each wait gets its own warm-up in repeated runs, pass counts
and stopping point. Check elapsed time and blocking alongside colors
shown. The driver sends one input per frame, so an expensive redraw
can stretch 24 inputs over several seconds even if every color appears.
The trial covers the color picker path only. A change to the shared
callback would also affect chart height drags.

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
