# Source Map

Where code lives, what to name it, and where new code goes. Start with the
[Architecture overview](architecture.md) for the ownership model behind these
roles; use this file when you need to place or name a file.

| Field | Value |
|---|---|
| Audience | Contributors deciding where a file belongs and what to name it. |
| Source of truth | Source tree layout, naming vocabulary, code placement rules, and enforced composition/leaf boundaries. |
| Update when | Directories move, a naming role is added or retired, or placement rules change. |

## Current Source Tree

CHIVE's browser modules can be served raw from `src/` alongside the root HTML
and `vendor/`, while Vite can produce the optional bundle. The tree below is
therefore both the source layout and the raw-static import layout. Roles, not
file history, decide where a file belongs.

| Path | Role |
|---|---|
| `src/entries/` | Per-page browser entrypoints: `entries/app.js` (index.html) waits for DOM readiness, starts the application, and installs the debug surface; `entries/about.js` (about.html) runs only shared-page init and installs no debug surface. Both import solely from `src/app/`. |
| `src/app/` | Application orchestration: `applicationBootstrap.js` installs `diagnosticApi.js` before loading the application; `applicationInitializer.js` owns initialization order and its error boundary; `sharedPageInitializer.js` runs the i18n and settings setup shared by every page; `renderCoordinator.js` owns render composition (each render pass derives the active dataset's shown dataset once and hands it to the workspace, the controls sidebar, or live preview), render-affecting state subscriptions, and which regions each event dirties; `renderScheduler.js` batches full and region renders into one animation frame from an injected frame source, so it is tested without a DOM; `debugApi.js` adds the full toolkit to `window.chiveDebug` after startup; `domBindings.js` composes every DOM listener in boot order. `uiManager.js` owns sidebar mode and sidebar collapse; dataset-tab DOM and activation belong to `features/datasetWorkspace/views/tabsView.js`. |
| `src/ui/` | Ownerless browser UI mechanics shared across layers: `feedback.js` (toasts, error banner, progress toast), `nativeDialog.js` (native modal lifecycle), and `confirmDialog.js` (reusable confirmation). A strict leaf: it imports only `config/`, `utils/`, `types.js`, or vendored modules, so anything above it can depend on it without dragging state or services along. |
| `src/app/bindings/` | App-level DOM intent translation: workflow modules that turn user events into facade calls, wired by `app/domBindings.js`. These are app-level rather than feature-owned because project transfer owns the whole project, sidebar navigation spans both features, the keyboard shortcut is global, and the chart actions are delegated off static `index.html` markup. `clearStoredData.js` is the exception to the wiring rule: its trigger is rendered by the settings dialog, so `app/applicationInitializer.js` injects it as a callback instead of `domBindings.js` binding a listener. `projectOperationLock.js` is not a binding at all: it is the shared gate that keeps project export, project import, and stored-data clearing from running over each other, and it holds no DOM or state references. Feature-owned bindings live with their feature (see `features/datasetWorkspace/bindings/`). |
| `src/types.js` | Shared JSDoc typedefs (`AppState`, `Dataset`, `ChartConfig`, ...). Always imported directly, never through barrels. |
| `src/config/` | Pure leaf layer: chart definitions, column type-detection settings (`columnTypeDetection.js`), the cached-statistics generation (`statistics.js`), limits, locale, settings, and format constants. DOM contracts live with their owners, not in config. It may not import app, state, features, services, ui, or chart presentation code. |
| `src/config/charts/` | Static chart identity and default data. `definitions/<type>.js` owns each chart's key, color, dimensions, height limits, workspace IDs, catalog category, behavior constants, the values its enumerated settings may hold (`allowedValues`), and fresh default-config factory; `definitions.js` owns canonical visual order and derives the cross-chart maps; `defaults.js` assembles a fresh per-dataset chart config; `shared.js` holds cross-chart palettes, palette names, and gradient-distribution values. |
| `src/utils/` | Strictly pure, DOM-free, ownership-neutral leaf helpers: result envelopes, color conversion/interpolation, formatting, debounce, and throttle. It cannot import product-domain, chart, application, state, feature, service, or UI modules; lint also rejects direct `document` and `window` access. |
| `src/domain/` | Pure product rules with one owner per subdirectory. `domain/panel/` holds layout templates, the panel-block model, and boundary rehydration; `domain/datasets/` holds parsing, type detection, cell canonicalization, statistics, joins, the ingest that chains them into a new dataset (`ingest.js`), column classification, dataset fingerprints, and the shown dataset (`shownDataset.js`: the rows, visible columns, column types and active chart a dataset shows, which every view, live preview and Panel captures read); `domain/filters/` owns single-chart filter semantics, the global multi-rule pipeline, and the rows a dataset shows under it (`datasetFilter.js`, which the shown dataset reads); `domain/charts/` owns chart-config merge and canonicalization rules and the versioned migrations of saved configs (`chartConfigMigrations.js`), while static default data stays in `config/charts/definitions/`. It has the same DOM-free contract as `utils/` and additionally may not import chart presentation code. |
| `src/features/settings/` | `settingsController.js` owns the header button and connects `settingsDialog.js` to the i18n and settings services. `domIds.js` owns the static HTML contract. Only the application entry supplies the stored-data callback and the `renderLimitsField.js` factory. The latter reads the current page's limits from `charts/shared/renderBudget.js` through the application binding. About loads only the shared settings code. |
| `src/state/` | State core: `appState.js`, the data/panel/ui facades, `stateEvents.js`, and `stateDebug.js`. `stateEventSummary.js` projects emitted payloads into bounded diagnostic metadata. `stateFence.js` is the test-only check that state changes only inside facade writes; it is inert in production. Panel facade-only mutation primitives live under `state/panel/`. The only write path for application state. |
| `src/features/datasetWorkspace/chartControls/` | The charts tab's controls sidebar: `chartControlsController.js` owns it end to end (DOM intent, facade writes, render triggering), `chartConfigAdapter.js` builds the `ChartConfigWriter` each chart package writes through, `livePreviewBridge.js` holds the replaceable live-render callback, and `chartHeightResize.js` owns the drag handles, which write the height through the chart's writer too. The controller creates each chart's writer before building its controls, which come back wired from `charts/shared/controls/describedControls.js`. The pure control DOM factories, the described-control builder, and the control descriptions charts share live under `charts/shared/controls/`. |
| `src/features/datasetWorkspace/` | Dataset workspace feature package: `datasetController.js` owns initialization, the public dataset API, file-input binding, and selection/removal; `workspaceView.js` is the thin composition surface for the populated right-hand pane; `bindings/` holds delegated dataset-row listeners; `domIds.js` owns shared static HTML contracts. Durable state remains under `state/`. |
| `src/features/datasetWorkspace/workflows/` | Controller-internal dataset intake. `intake.js` adds every dataset: it owns the progress toast and cancel, the large-dataset question (rows × columns against the cell limit), failure and success messages, Dataset assembly, `addDataset`, and selection. The upload, join, and sample dataset workflows run their checks before any toast, then describe their data as an `IntakeSource`. Upload asks that question while its worker waits after parsing, so the file is parsed once; a join is checked after its complete run; samples skip the limit. Dependencies such as the injectable confirmation callback and public `selectDataset` operation are threaded in rather than imported back from the controller. |
| `src/features/datasetWorkspace/views/` | Callback-driven, state-read-only workspace rendering. `fileListView.js` owns file-list search, pagination, and join/sample dataset orchestration over the item-only `fileListItems.js`; `emptyWorkspaceView.js` restores the empty upload surface; `globalFilterStrip.js` renders the active dataset’s rules on every tab and preserves the controls across renders. The remaining files own tabs, previews, statistics, controls, and chart composition. |
| `src/features/datasetWorkspace/filters/` | Workspace filter controls and callbacks. `filterRuleControls.js` provides the dialog’s draft editors and the category checkboxes shared with the strip. `filterRangeControl.js` owns native slider previews and commits. `globalFilterActions.js` builds the chart-tooltip callbacks and lookups for `views/chartsView.js`. Pure filter semantics live in `domain/filters/`. |
| `src/features/panel/` | Panel feature package: `panelController.js` owns user intent, facade writes, bus subscriptions, and render coordination; `views/`, `layout/`, `slots/`, and `export/` own presentation mechanics; `domIds.js` owns the static panel-canvas contract. Durable state remains under `state/`; pure layout templates and the block model remain under `domain/panel/`. |
| `src/charts/` | Chart presentation metadata (`catalog.js`, derived from definitions and `previews.js`), static workspace contracts (`workspaceDomIds.js`, derived from definitions), independent controls/workspace/panel lookup under `registries/`, SVG per-chart packages (`charts/bar/`, `charts/pie/`, `charts/treemap/`, `charts/bubble/`, `charts/line/`, `charts/scatter/`, `charts/network/`, and `charts/tin/`), the Three.js/WebGL package (`charts/scatter3d/`), and shared chart-only infrastructure under `charts/shared/` (SVG scaffold, tooltip and the global-filter actions of its pinned tooltips, control factories/grouping and the builder that turns a chart's control descriptions into wired controls, category-key ordering, the category aggregation that decides which categories bar, pie, treemap, and bubble draw, the measure module that names their measure and picks its value column, and the measure, value-column, and Top-N control descriptions and activation defaults they share, the numeric axis select the 3D scatter and TIN share and the Reset Zoom button pie and network share, render budgeting, the height a chart container is sized to, and the container dispose lifecycle). Packages use D3 primitives where useful and also own chart-specific aggregation, regression, and TIN logic. A package keeps its data prep, options, renderers, controls, and presentation flow (localized labels and empty states for both surfaces) together; the workspace and panel registries hand each presentation flow the same chart input. Leaf boundaries are enforced by lint. |
| `src/services/` | Side-effecting services, each crossing a browser boundary: `persistence.js` (the only public persistence import path) with the `persistence/` package behind it, `i18nService.js`, `settingsService.js` (owner of the `chive.settings` localStorage key), `storageService.js` (quota reporting and explicit persistence requests), `sampleDatasetService.js`, `dataIngestService.js` (the cancellable worker host for file ingest and joins), and `downloads/` for byte and SVG browser-download triggers. The pure dataset algorithms are not here; they live in `domain/datasets/`. |
| `src/services/persistence/` | Persistence internals, private to the package and reachable only through `services/persistence.js`: lifecycle and backend selection (`lifecycle.js`), snapshot normalization (`snapshot.js`), autosave, dirty tracking, errors, project file naming, and UI prefs. `backends/` holds the storage backends (`workerBackend.js` hosts the worker, `blobBackend.js` does the SQLite work, `legacyIndexedDbReader.js` reads the pre-SQLite format once); `sqlite/core.js` holds the schema and snapshot SQL. `workers/persistWorker.js` is the one permitted internals importer. |
| `src/services/diagnostics.js` | Session-only error evidence and startup status. Retains capped strings rather than Error objects or application payloads; report composition and export policy live in `app/diagnosticApi.js`. |
| `src/services/performanceMarks.js` | Opt-in [benchmark timings](performance-standard.md#recording-a-case) for ingest, persistence, filter derivation and render passes on the main thread. |
| `src/data/` | Bundled sample datasets (`sampleDatasets/`) and `sampleDatasetCatalog.js`. |
| `src/workers/` | Background workers: `persistWorker.js` for persistence and `dataIngestWorker.js`, which runs dataset ingest (`domain/datasets/ingest.js`) off the main thread, relays its progress, and on request stops after parsing to report the row and column counts until the host lets it continue. |
| `src/styles/` | CSS layer files. Source of truth: [Stylesheet organization](styles.md). |
| `src/i18n/` | Locale JSON files. Source of truth: [Translation guide](i18n.md). |
| `src/icons/` | App icons and static SVG assets. |
| `scripts/` | Node tooling for vendor verification and synchronization, the runtime manifest and the raw-static smoke test. `lib/rawChrome.mjs` provides the local server and headless Chrome session shared with the benchmark. `lib/cpuAffinity.mjs` pins that Chrome to chosen logical processors on Windows. `release/prLabels.mjs` labels pull requests from their titles for the release notes; `release/version.mjs` and `release/release.mjs` compute, check and publish the release version, with git, GitHub and file access in `release/io.mjs`. Tests mirror these tools under `tests/scripts/`. |
| `scripts/bench/` | The [local benchmarks](performance-standard.md#run-the-benchmarks) verify inputs, measure CSV loading, auto-save, chart rendering and [interactions](performance-standard.md#interaction-trials) through DevTools, and write results under `bench-results/`. `comparisons.mjs` selects [matched variations](performance-standard.md#matched-variations) from the [Python dataset generator](../../scripts/bench/datagen/README.md). `checkouts.mjs` and `paired.mjs` compare two commits in [paired rounds](performance-standard.md#run-the-rounds). |

## Naming Vocabulary

Use this vocabulary consistently for new files and for renames that ride along
with real work:

| Name | Use For | Example |
|---|---|---|
| Initializer | One-time application initialization and global setup order | `app/applicationInitializer.js` |
| Coordinator | Ordered work spanning several render regions | `app/renderCoordinator.js` |
| Controller | Feature/domain flow ownership: DOM intent, facade writes, service calls, render coordination | `features/panel/panelController.js` |
| View | DOM building/rendering from inputs and callbacks | `features/datasetWorkspace/views/tablePreviewView.js` |
| Renderer | Chart/SVG/WebGL rendering from explicit inputs | `charts/bar/renderers/svg.js` |
| Service | Side effects: persistence, ingest, i18n, sample dataset fetching | `services/persistence.js` |
| Facade | State or service boundary | `state/dataStateFacade.js` |
| Catalog | Identity-keyed descriptive or presentation metadata | `charts/catalog.js` |
| Registry | Supported-type implementation lookup for one integration surface | `charts/registries/workspace.js` |
| Adapter | Bridge between a generic system and a chart/domain implementation | `features/datasetWorkspace/chartControls/chartConfigAdapter.js` |

Manager is legacy naming, still valid for `uiManager.js`, which keeps its name
until its domain is reworked for real. Controller is the name for new feature or
domain flow owners, and for a Manager whose responsibilities genuinely change:
`chartControlsManager.js` became `chartControlsController.js` when its write path
was inverted, not for looks. Do not rename a Manager for aesthetics alone; do not
use Controller for pure renderers, services, registries, or math helpers.

## Where Do I Put New Code?

| If you're adding... | Put it in | Notes |
|---|---|---|
| A new chart type | A per-chart package under `src/charts/{name}/` | Use `charts/bar/` as the SVG template or `charts/scatter3d/` as the Three.js/WebGL template, then follow the chart-type checklist below. |
| A new state field | The relevant domain in `src/state/appState.js` + facade methods for its legal writes | Add a `STATE_EVENTS` constant only when a downstream owner needs to react, then document its emitter and subscriber. |
| A new DOM event handler | The owning feature's `bindings/` directory, or `src/app/bindings/` when no single feature owns it (or an existing feature controller/manager) | Translate the event into a facade call. Never mutate state directly. Register a global `document`/`window` listener once behind a module-level guard so a repeated `setup*` call cannot stack duplicates. |
| A shared DOM ID contract | The owning feature's `domIds.js`, or `src/charts/workspaceDomIds.js` for chart workspace blocks | Centralize only IDs used by multiple modules or contracted with static HTML. A single-module HTML contract can stay as an exported constant in that owner module; other single-use selectors stay literal-local. Add static contracts to `tests/staticHtml/parity.test.js`. |
| A new dataset-workspace view / tab | `src/features/datasetWorkspace/views/` (or `dialogs/`) + a `renderXxx` function composed by `app/renderCoordinator.js` | Read state via getters; pass callbacks for user actions. |
| A controller-internal dataset upload, join, or sample dataset workflow | `src/features/datasetWorkspace/workflows/` | Keep the controller as the public feature owner. A new way to add a dataset supplies an `IntakeSource` to `intake.js` instead of repeating its progress, cancel, or failure handling. Thread controller-owned callbacks into the workflow instead of importing the controller and creating a cycle. |
| Dataset-workspace filter callback wiring | `src/features/datasetWorkspace/filters/` | Keep pure filter transformations in `domain/filters/`; keep feature callbacks and chart-tooltip action wiring here. |
| A new panel view or interaction | The matching `src/features/panel/` subdirectory | Keep flow ownership in `panelController.js`, durable state in its facade, and pure rules under `domain/panel/`. |
| A pure helper | `src/utils/` | No DOM access, product-domain ownership, chart dependency, or state import. Lint enforces the DOM-free and import boundaries. |
| An ownerless UI mechanic (toast, native-dialog lifecycle, reusable confirmation, or similar DOM behavior no single feature owns) | `src/ui/` | Strict leaf: DOM access is fine, but import only `config/`, `utils/`, `types.js`, or vendor modules. Never import state, services, features, `app/`, or `entries/`. |
| A browser download or other one-shot browser effect | The matching service, such as `src/services/downloads/` | Keep effectful Blob, object-URL, DOM-trigger, or browser-I/O code out of `utils/`; keep pure transformations in their domain or in `utils/`. |
| Settings behavior (a new global preference, dialog section, or settings wiring) | `src/features/settings/` | The controller talks to the owning service; the dialog stays callback-driven and imports no application state. |
| A pure domain rule | `src/domain/{owner}/` | Product rules owned by one feature domain (e.g. the panel layout templates, the dataset algorithms). Same leaf constraints as `utils/`, plus no imports from the presentation layer under `src/charts/`. |
| A new dataset algorithm (parse, type, stats, join) | `src/domain/datasets/` | Pure and I/O-free, so it belongs in the domain leaf, not `services/`. Import it directly; there is no barrel. |
| A change to how projects are stored | `src/services/persistence/` | Reach the package only through `services/persistence.js`; lint enforces this. Do not change persisted shapes or snapshot identity as part of a structural move. |
| A new derived selector | The facade that owns the underlying domain | Keep getters thin; do not compute heavy aggregates inside them. |

For a new chart type, update the full chart surface in one pass:

- Build the package's data/options modules, renderer, controls (declared as
  control descriptions, as bar's and treemap's `controls/descriptions.js` do), and
  presentation flow, then register those entry points in
  `charts/registries/controls.js`, `charts/registries/workspace.js`, and
  `charts/registries/panel.js`.
- Add `config/charts/definitions/<type>.js`, import it into
  `config/charts/definitions.js`, and place it in the ordered definition list.
  Add one keyed SVG string to `charts/previews.js`. The catalog and workspace
  DOM-ID maps derive from those sources and need no chart-specific edits.
- Add the corresponding per-chart merge entry to
  `domain/charts/chartConfig.js`, the key to the `types.js` `ChartTypeKey`
  union, the snapshot-summary builder to
  `app/bindings/chartSnapshotMetadata.js`, and the static chart block to
  `index.html`.
- Add i18n strings, definition and package tests,
  [Chart and data reference](../user/chart-reference.md) coverage, and a chart
  deep dive.

Non-JS additions have their own homes:

- Tests mirror source ownership under `tests/` at the directory or package
  level. Large owners use dotted concern suites and sibling
  `*.testSupport.js` modules for shared fixtures.
- CSS goes through `src/styles/`; see
  [Stylesheet organization](styles.md).
- UI strings go through `src/i18n/` (all locales together); see the
  [Translation guide](i18n.md).
- Sample datasets go through `src/data/sampleDatasets/` plus the catalog and
  translation keys; see the
  [Sample dataset guide](sample-datasets.md).

## Direction

The current hybrid feature/domain structure is established. Structure follows
ownership rather than file history, according to these rules:

- The dataset workspace replaces the "results" naming, and its controller,
  views, dialogs, and delegated bindings now live together under
  `features/datasetWorkspace/`. Shared or static-HTML DOM contracts live in
  the owning feature's `domIds.js` and are checked by
  `tests/staticHtml/parity.test.js`; single-use selectors remain local.
- The panel, the dataset workspace, and settings are the complete feature
  packages under `src/features/`. The panel keeps its controller, views, layout
  interactions, slot lifecycle, and SVG export together under
  `features/panel/`; the dataset workspace keeps its controller, views,
  dialogs, controller-internal workflows, filter-action wiring, and bindings
  together under `features/datasetWorkspace/`; settings keeps its controller
  and dialog together under `features/settings/`. State ownership and pure
  domain rules stay in their respective layers.
- Composition-layer direction is one-way: `entries/` composes `app/`, while
  `features/` and `ui/` may not import either composition layer. `ui/`
  additionally imports only `config/`, `utils/`, `types.js`, or vendor modules.
  Lint and `tests/lint/boundaries.test.js` enforce those stated edges. This is
  not a claim that the complete CHIVE module graph is a DAG: state, services,
  workers, chart integrations, and feature owners have other permitted edges,
  and reverse edges from general `state/`, `services/`, `workers/`, and `data/`
  modules into `ui/` are not yet lint-banned. No such reverse edge exists in
  the current tree.
- The browser entrypoints (`entries/app.js`, `entries/about.js`) are
  intentionally thin. Initialization order lives in
  `app/applicationInitializer.js`, render scheduler state stays together in
  `app/renderScheduler.js`, and `app/applicationBootstrap.js` installs the
  early report API before loading the initializer. The full debug toolkit
  is assembled in `app/debugApi.js` after successful startup.
- `services/` means "crosses a browser side-effect boundary", not "reusable
  logic". Persistence, ingest worker hosting, sample dataset fetching, and i18n
  qualify. The dataset algorithms did not, so parsing, type detection, cell
  canonicalization, statistics, joins, and the ingest that chains them live in
  `domain/datasets/`, where the domain leaf lint rule keeps them I/O-free and
  DOM-free.
- Persistence is one package with one public door. `services/persistence.js`
  is the only import path into it; lifecycle, snapshot, autosave, backends,
  and the SQLite core are private behind it, and a lint boundary enforces
  that. `workers/persistWorker.js` is the single exception, since hosting the
  blob backend off the main thread is the point of the worker.
- Per-chart packages are the chart direction: a chart's data prep,
  options, math/scales, renderers, controls, and presentation flow live
  together. `charts/scatter3d/` established the Three.js path and
  `charts/bar/` established the shared SVG path. `charts/pie/`,
  `charts/treemap/`, `charts/bubble/`, `charts/line/`, `charts/scatter/`,
  `charts/network/`, and `charts/tin/` are the completed migrations from the
  legacy SVG directories.
- Presentations pass stored config unchanged to `(container, rows, config, context)`
  renderers. Every chart's `options.js` owns visual-setting bounds and defaults;
  presentation owns locale, labels, column types and transient runtime inputs.
  `charts/shared/tooltip/tooltip.js` owns the pinned chart mark, hover suppression and
  dismissal across chart instances; renderers pass the clicked SVG element and keep no
  pin state. `filterActions.js` adds category actions through `togglePinnedFilterTooltip`.
  `charts/shared/tooltip/labels.js` builds translated tooltip text from an injected
  translator; filter callbacks carry only actions and state queries. Real-render
  `presentation.test.js` suites and `registries/presentationLabels.test.js` cover
  settings and text across these boundaries; scatter3d also has
  `presentationRendering.test.js` with only WebGL mocked.
- Chart integration stays split by surface. `charts/registries/controls.js`,
  `workspace.js`, and `panel.js` each import only their own adapters and expose
  canonical-order support lists; no universal chart registry joins those
  import graphs.
- D3 supplies selections, scales, axes, extents, hierarchy/layout utilities,
  interpolation, and related visualization primitives. CHIVE packages also own
  custom aggregation, regression, sampling/render-budget, and TIN algorithms.
  Three.js owns scene/camera/material/geometry rendering for scatter3d. The
  practical contract is rows/config/columns -> package-specific model and math
  -> SVG or Three renderer; not every package passes through the same D3 stage.
- Chart package boundaries: data, options, color, math, and scales files stay pure;
  renderers never import application state or write facades; controls may
  write only through shared chart-control adapters; a presentation flow
  receives the chart input and callbacks and owns no global state. Boundary
  lint rules for `src/charts/**` are in place in `eslint.config.js`.
- Canvas charts have no SVG export yet: the scatter3d block ships without a
  download button and panel exports omit canvas slots (with a feedback
  notice). A raster export path is a later tranche.
- Tests mirror moves at the directory or package level: when a source owner
  moves, its suites move with it under `tests/`; per-chart packages mirror
  under `tests/charts/<name>/`. Large owners use dotted concern suffixes, and
  shared fixtures live in sibling `*.testSupport.js` modules.
- Explicitly avoided: big-bang migrations, broad `index.js` barrels, naming
  every module a Controller, moving CSS into feature folders, and renames
  for aesthetics alone.
