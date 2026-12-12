# CHIVE Architecture Reference

This is the implementation reference for the
[Architecture Overview](architecture.md). Use it for exact state, facade,
event, subscriber, persistence, and panel-lifecycle behavior. The current code
is authoritative; the machine-readable blocks and event table below are
checked by `tests/docs/architectureDocs.test.js`.

For chart-level rendering pipelines and algorithms, see the per-chart material
under [charts/](charts/README.md).

| Field | Value |
|---|---|
| Audience | Contributors changing state, facades, events, persistence, subscribers, or panel lifecycle code. |
| Source of truth | `src/state/`, production `emitStateChange` and `onStateChange` sites, persistence code, lint guards, and tests. |
| Update when | A state field, `appState.js` export, event, production subscription, persistence identifier/schema, mutable-getter guard, or supported panel chart changes. |

## Detailed Rationale

CHIVE uses an Observer-style state core around one module-private mutable
object. Domain facades expose ordinary writes and the state bus fans changes
out to explicit subscribers. This matches the current browser-only runtime,
imperative SVG/WebGL rendering, and preference for a small dependency surface.

The comparison below records project decisions, not universal properties of
the alternatives:

| Option | Potential benefit | CHIVE-specific reason it is not the current design |
|---|---|---|
| No central state | Minimal structure for isolated UI. | Datasets, chart configuration, panel snapshots, and UI preferences cross enough owners that a shared boundary is useful. |
| Shared state with direct mutation | Fewer facade functions. | Callers could change durable state without producing the event needed by current render and persistence owners. |
| Flux or Redux | Reducer/action conventions and ecosystem tooling. | CHIVE does not currently need that additional runtime/convention layer for its narrow state surface. This is independent of how D3 updates DOM. |
| Signals, proxies, or MobX-style tracking | Automatic dependency tracking. | CHIVE currently favors named events and explicit subscribers because their routing is easy to inspect in source and tests. |
| A component framework | Component lifecycle and ecosystem conventions. | Adopting one would be a product-wide migration; the current views and chart packages already have explicit ownership and disposal contracts. |
| Browser `CustomEvent` as the only bus | No in-process registry helper. | The state bus provides typed names, unsubscribe functions, wildcard fan-out, error isolation, and the optional debug log; it still dispatches a browser event for external observers. |

D3 is one visualization dependency, not the application architecture. It
provides selections, scales, axes, layouts, interpolation, and related
primitives. CHIVE's packages also implement their own aggregation, regression,
sampling/render-budget, and TIN computations. Three.js owns the 3D scene and
WebGL rendering path.

## State Schema

The following JSON is the exact state returned by a fresh `getState()` before a
panel getter synthesizes its default block:

```json architecture-default-state
{
    "data": {
        "datasets": [],
        "activeIndex": -1
    },
    "panel": {
        "charts": [],
        "slots": {},
        "layout": "template-2col",
        "blocks": [],
        "nextBlockId": 1,
        "nextChartId": 0
    },
    "ui": {
        "sidebarMode": "data",
        "previewRows": 10
    }
}
```

`data.datasets` contains `Dataset` records. `activeIndex === -1` represents no
selection. `panel.charts` contains chart snapshots. Per-block `block.slots` is
the authoritative assignment map; `panel.slots` is retained for legacy
single-block compatibility. Optional `block.placements[slotId]` holds
`{ followGlobalFilter, dataSnapshot, columnsSnapshot }`. Missing entries use the
original saved chart; captures are detached arrays replaced on refresh.

`panel.layout` is a persisted compatibility field and invariant mirror of
`panel.blocks[0].templateId`; the first block remains authoritative. Default
block creation, hydration, clear, removal, reorder, and first-block template
changes all resynchronize it.

`ui.sidebarMode` is intended to be `data`, `viz`, or `panel`.
`ui.previewRows` is an integer from 1 through 1000.

`getState()` performs a JSON round-trip clone. The focused object/array getters
return live references unless their row says otherwise and must be treated as
read-only.

## App State Exports

This is the complete named-export surface of `src/state/appState.js`:

```json architecture-app-state-exports
[
    "STATE_EVENTS",
    "addChartSnapshot",
    "addDataset",
    "addPanelBlock",
    "applyStateSnapshot",
    "assignChartToPanelBlockSlot",
    "clearPanel",
    "getActiveDataset",
    "getActiveDatasetIndex",
    "getAllDatasets",
    "getChartSnapshot",
    "getPanelBlocks",
    "getPanelCharts",
    "getPanelPlacement",
    "getPersistenceStateView",
    "getPreviewRows",
    "getState",
    "movePanelBlock",
    "movePanelPlacement",
    "onStateChange",
    "removeChartSnapshot",
    "removeDataset",
    "removePanelBlock",
    "repairPanelSlotReferences",
    "sanitizeChartName",
    "setActiveChartType",
    "setActiveDataset",
    "setActiveDatasetColumnSelection",
    "setDatasetColumnCurrency",
    "setPanelBlockTemplate",
    "setPanelPlacementFollowGlobalFilter",
    "setPreviewRows",
    "setSidebarMode",
    "transformActiveDatasetConfigSilently",
    "updateActiveDatasetConfig",
    "updatePanelBlockBorder",
    "updatePanelBlockHeight",
    "updatePanelBlockProportions"
]
```

### Forwarding And Orchestrating Exports

Most of these exports forward one call to the data, panel, or UI facade, and
their JSDoc carries the facade's contract. Five do work of their own and form
the seam between facades:

| Export | Work beyond the facade call |
|---|---|
| `updateActiveDatasetConfig(updates)` | Refreshes following panel placements when the active dataset's `globalFilter` changes. |
| `removeDataset(index)` | Freezes the dataset's panel placements before removal, then refreshes them. |
| `setDatasetColumnCurrency(datasetId, columnName, options)` | Refreshes the dataset's panel placements after a successful change. |
| `getPersistenceStateView()` | Builds the uncloned envelope over all three slices for autosave. |
| `applyStateSnapshot(snapshot)` | Hydrates all three slices, then emits `STATE_HYDRATED`. |

The wide import surface is deliberate. There is one state owner, panel and
dataset workspace views may import only the names in `APP_STATE_READS`, chart
packages import no state at all, and passing narrower read or write objects to
consumers would change how modules reach state without changing who owns it.
Add a new export that coordinates two facades to this table; a new one-call
forward needs only its JSDoc.

### Read And Utility Exports

| Method | Return or mutation | Exact edge behavior |
|---|---|---|
| `getState()` | Fresh JSON deep clone of all three slices. | Dates and other non-JSON values follow `JSON.stringify`/`JSON.parse` semantics. |
| `getPersistenceStateView()` | Fresh envelope containing live `datasets`, `panel`, and `ui` references. | Avoids cloning large payloads for autosave. Every nested value is read-only to callers. |
| `getActiveDataset()` | Live selected dataset or `null`. | Returns `null` for `activeIndex === -1` or when the indexed entry is falsy. |
| `getActiveDatasetIndex()` | Primitive index value. | Returns the stored value; it does not normalize a malformed value. |
| `getAllDatasets()` | Live datasets array. | No clone or validation. |
| `getPanelCharts()` | Live snapshot array. | No clone or validation. |
| `getChartSnapshot(chartId)` | Live snapshot or `null`. | Accepts a non-negative safe integer or decimal-integer string. It tolerantly returns `null` for malformed or missing ids; it does not throw like mutation entry points. |
| `getPanelPlacement(blockId, slotId)` | Read-only effective snapshot, follow flag, source name and status. | Returns `null` for an empty/missing slot. Uses saved config with placement captures; source status is `available`, `missing`, or `unlinked`. |
| `getPanelBlocks()` | Live blocks array. | Ensures one block exists, using the compatibility layout when synthesis is needed, increments `nextBlockId`, synchronizes `panel.layout`, and emits no event. |
| `getPreviewRows()` | Primitive stored preview-row value. | No normalization on read. |
| `sanitizeChartName(name)` | String. | Applies `String(name).slice(0, 100).trim()`. |
| `repairPanelSlotReferences()` | No return. | Ensures a default block, removes legacy and per-block assignments whose values are not current chart ids, and emits nothing. |
| `onStateChange`, `STATE_EVENTS` | Re-exports from `stateEvents.js`. | `onStateChange` returns an unsubscribe function. |

### Live-Reference Read Policy

The lint guards treat these object/array-returning calls as read-only targets:

```json architecture-mutable-getters
[
    "getActiveDataset",
    "getAllDatasets",
    "getPanelCharts",
    "getChartSnapshot",
    "getPanelPlacement",
    "getPanelBlocks",
    "getState",
    "getPersistenceStateView"
]
```

The list intentionally includes clone-returning `getState`: mutating that clone
does not damage state, but it is still not a legal state-write path. Keep this
block aligned with `TRACKED_GETTERS` in
`eslint-rules/no-facade-getter-mutation.js`, the guard's only list. Add a new
renderer-safe read separately to `APP_STATE_READS`; persistence/debug-only reads
such as `getPersistenceStateView` do not belong there.

Prefer focused primitive selectors when a caller does not need a large live
object. Do not introduce broad clone getters for datasets, rows, panel charts,
or snapshots without a demonstrated need; worker payload deduplication also
relies on stable array references.

### Data Facade Methods

| Method | Mutation and event | Accepted values and no-ops |
|---|---|---|
| `setActiveDataset(index)` | Stores and emits `ACTIVE_DATASET_CHANGED` only when the index changes. | Accepts integer `-1` or an in-range dataset index; throws for every other value. |
| `addDataset(dataset)` | Mutates the caller by assigning a missing id and canonical `chartConfig`, pushes it, maybe selects it, emits `DATASET_ADDED`, returns the index. | Throws unless `dataset` is truthy and `dataset.rows` is an array. It does not validate the remaining record shape. |
| `removeDataset(index)` | Splices a dataset, adjusts selection, preserves detached panel captures and both assignment maps, then emits `DATASET_REMOVED`. | Accepts only an in-range integer; throws before mutation otherwise. |
| `updateActiveDatasetConfig(updates)` | Canonicalizes current config, shallow-merges a non-array object patch, canonicalizes again, stores it, and emits the raw `updates` argument. | No active dataset means no-op/no event. A null, array, or primitive patch is treated as `{}` for mutation but is still emitted verbatim. |
| `setDatasetColumnCurrency(datasetId, columnName, options)` | Replaces rows and column metadata atomically, clears cached statistics, and emits `DATASET_COLUMNS_CHANGED`. Numeric values keep their amount when the currency label changes. | Returns a failed Result without mutation for missing/date columns, mixed currencies, or unparseable monetary values. Currency removal leaves numeric values unchanged. |
| `setActiveDatasetColumnSelection(columnNames)` | Stores a copied list and emits it as `COLUMN_SELECTION_CHANGED` only when ordered contents change. | No active dataset means no-op/no event, without validating the argument. Otherwise requires an array of distinct strings declared by the active dataset; malformed, duplicate, and unknown names throw before mutation. |
| `transformActiveDatasetConfigSilently(updater)` | Replaces config with `updater(currentConfig)` and emits nothing. | No active dataset means no-op. The callback and returned shape are not validated; exceptions propagate. Reserved for continuous preview writes. |
| `setActiveChartType(chartType, activatedOverrides)` | Enables exactly the selected canonical chart key, or disables every chart for `null`; canonicalizes and emits `{ activeChartType }`. | No active dataset or an unknown non-null key means no-op/no event. Non-array object overrides apply only to a non-null selected type. A valid call emits even if it reproduces the current state. |

### Panel Facade Methods

| Method | Mutation and event | Accepted values and no-ops |
|---|---|---|
| `addChartSnapshot(snapshot)` | Allocates `nextChartId`, normalizes snapshot fields, pushes, emits `CHART_SNAPSHOT_ADDED`, and returns id. | Caller id is ignored. Name is stringified/sanitized; `metaSummary` is capped at 180; missing arrays become empty; missing type/config/metadata become `null`; missing `createdAt` gets the current ISO time. A missing snapshot object throws. The facade stores supplied config/data/column/metadata references; the production controller performs the structured clones before calling it. |
| `removeChartSnapshot(chartId)` | Removes the matching chart and legacy/per-block assignments, ensures a block, and emits the normalized id. | Accepts a non-negative safe integer or decimal-integer string. Malformed ids throw; a valid missing id is no-op/no event. |
| `clearPanel()` | Drops charts and legacy slots, resets both counters, creates one default block, sets `panel.layout`, and emits `PANEL_CLEARED`. | Always mutates and emits. |
| `addPanelBlock(templateId)` | Ensures a default block, appends one, increments id, emits `PANEL_BLOCK_ADDED`, and returns the block id. | Requires an exact registry template id. Returns `null` with no event at the four-block limit; invalid template ids throw. |
| `removePanelBlock(blockId)` | Removes the matching block; if empty, creates a default block; synchronizes `panel.layout`; and emits `PANEL_BLOCK_REMOVED`. | Missing block is no-op/no event. |
| `movePanelBlock(blockId, targetIndex)` | Moves the block, synchronizes `panel.layout`, and emits `{ blockId, targetIndex }` with the final bounded integer. | A missing block is no-op/no event without validating the target. For an existing block, the target must be an integer; out-of-range integers are clamped and an unchanged bounded target is no-op. All other targets throw. |
| `updatePanelBlockProportions(blockId, patch)` | Atomically validates and merges the patch, clamps supplied values to 20–80, and emits the resulting proportions only after a change. | A missing block is no-op/no event without validating the patch. For an existing block, an empty patch or unchanged result is no-op; otherwise the patch must be a plain object with finite values and only the current template's mutable keys: `split`, `splitMain`/`splitRight`, or `a`/`b`/`c`; `template-single` has none. Invalid input throws before mutation. |
| `updatePanelBlockHeight(blockId, heightPx)` | Rounds, clamps to 220–760, stores, and emits the stored height only after a change. | A missing block is no-op/no event without validating the height. For an existing block, unchanged rounded/clamped results are no-op; the value must be a finite number, while coercion-only and non-finite values throw. |
| `updatePanelBlockBorder(blockId, options)` | Atomically validates optional boolean `enabled` and valid trimmed hex `color`, applies them, and emits complete current border state only after a change. | A missing block is no-op/no event without validating the patch. For an existing block, empty/unchanged patches are no-op; non-plain patches, unknown keys, and invalid supplied fields throw before mutation. |
| `setPanelBlockTemplate(blockId, templateId)` | Prunes disallowed slots, resets proportions, synchronizes `panel.layout`, and emits the exact template id only after a change. | A missing block returns `false` with no event without validating the template. For an existing block, an exact registry id is required and invalid ids throw; same-template calls return `true` with no event. |
| `assignChartToPanelBlockSlot(blockId, slotId, chartId)` | Assigns an existing normalized chart id or deletes the key for `null`, then emits only after a change. | A missing block is no-op/no event without validating the slot or chart id. For an existing block, the slot must belong to its template; chart ids accept non-negative safe integers or decimal strings, and malformed/missing charts throw. Clearing an absent slot is no-op. New assignments capture and follow the source dataset’s current filter when the source is available. Assigning the same chart ID preserves its placement and emits no event. |

| `setPanelPlacementFollowGlobalFilter(blockId, slotId, enabled)` | Captures the original source’s current filtered rows and columns, stores the flag, emits `PANEL_PLACEMENTS_UPDATED`. | Requires a boolean. Missing slots/sources and unchanged flags are no-op. Disabling captures the current result. |
| `movePanelPlacement(sourceBlockId, sourceSlotId, targetBlockId, targetSlotId)` | Atomically moves or swaps assignment and complete placement state, emits one `PANEL_BLOCK_SLOT_ASSIGNED`. | Missing blocks/source charts or identical locations are no-op. Unsupported slots throw before mutation. Same chart IDs can still swap distinct captures. |

The public composition layer refreshes following placements after global-filter
changes and successful currency writes. It captures and disables followers before
source deletion, then notifies after deletion so controls show the missing source.
No subscriber performs these writes or emits a nested event. Saved chart settings
(including local filters) remain unchanged. Slot clearing/replacement, chart/block
removal, template pruning, and orphan-reference repair discard stale captures.

### UI And Hydration Methods

| Method | Mutation and event | Accepted values and no-ops |
|---|---|---|
| `setSidebarMode(mode)` | Stores and emits `SIDEBAR_MODE_CHANGED`. | Accepts exactly `data`, `viz`, or `panel`; throws otherwise; same value is no-op/no event. |
| `setPreviewRows(rows)` | Stores and emits `PREVIEW_ROWS_CHANGED` only when the value changes. | Requires an integer from 1 through 1000; every other value throws before mutation. |
| `applyStateSnapshot({ data, panel, ui })` | Hydrates supplied fields and unconditionally emits one `STATE_HYDRATED`. | Omitted or non-object slices remain unchanged. A supplied data slice defaults invalid collections/indexes, canonicalizes config, and sanitizes selected columns. A supplied panel slice defaults fields, keeps object block entries, canonicalizes block templates, synthesizes from a valid legacy layout when needed, and mirrors `panel.layout`; chart records are not generally validated here. Placement reconciliation drops orphan/invalid captures, refreshes available live sources, and disables missing links before the single event. A supplied UI slice overwrites only valid individual fields, including preview rows from 1 through 1000. Calling with no arguments still emits. |

`applyStateSnapshot` is therefore partial at the slice level, not a reset-to-default
operation. It is a hydration/import escape hatch rather than an ordinary
facade. Canonicalization changes hydrated memory only. Because autosave ignores
`STATE_HYDRATED`, restored bytes are not rewritten merely because
canonicalization changed them; a later project-dirty event and successful save
are required.

## Event Registry

State-bus callers reference `STATE_EVENTS.*`; the registry itself defines the
wire strings below. `emitStateChange` synchronously invokes typed listeners,
then wildcard listeners with `{ type, data }`, then dispatches
`chive-state-changed` on `window`. Each listener error is caught and reported as
`chive-internal-error`; one failing listener does not stop later fan-out.

Typed and wildcard `onStateChange` registrations share one membership boundary
per emission, which is fixed before the first listener runs. A registration
added during an emission, on either sink, is not invoked by that emission and
receives the next one. A registration detached before its turn is skipped; a
callback already executing completes. The unsubscribe function returned by
`onStateChange` is idempotent and detaches only its own registration, so
subscribing one function twice to an event yields two registrations that are
invoked and detached independently. The `chive-state-changed` window dispatch is
`EventTarget`'s own and sits outside this boundary: a bus listener that adds a
`window` handler for it during an emission can still be reached by that same
emission.

The `Emitters` and `Production subscriptions` cells use
`path#enclosingFunction` and are checked against AST-derived call sites.

| Constant | Value | Emitters | Production subscriptions | Payload |
|---|---|---|---|---|
| `ACTIVE_DATASET_CHANGED` | `activeDataset` | `src/state/dataStateFacade.js#setActiveDataset` | `src/app/renderCoordinator.js#setupStateSubscriptions` | Stored index argument. |
| `DATASET_ADDED` | `datasetAdded` | `src/state/dataStateFacade.js#addDataset` | `src/app/renderCoordinator.js#setupStateSubscriptions` | `{ index, dataset }`, where dataset is the stored live record. |
| `DATASET_REMOVED` | `datasetRemoved` | `src/state/dataStateFacade.js#removeDataset` | `src/app/renderCoordinator.js#setupStateSubscriptions` | Raw index argument. |
| `DATASET_CONFIG_UPDATED` | `configUpdated` | `src/state/dataStateFacade.js#updateActiveDatasetConfig`<br>`src/state/dataStateFacade.js#setActiveChartType` | `src/app/renderCoordinator.js#setupStateSubscriptions` | Raw update argument, or `{ activeChartType }`. |
| `DATASET_COLUMNS_CHANGED` | `datasetColumnsChanged` | `src/state/dataStateFacade.js#setDatasetColumnCurrency` | `src/app/renderCoordinator.js#setupStateSubscriptions` | `{ datasetId, columnName }` after an atomic currency format edit. |
| `COLUMN_SELECTION_CHANGED` | `columnsUpdated` | `src/state/dataStateFacade.js#setActiveDatasetColumnSelection` | `src/app/renderCoordinator.js#setupStateSubscriptions` | Copied, validated column-selection array. |
| `CHART_SNAPSHOT_ADDED` | `chartAdded` | `src/state/panelStateFacade.js#addChartSnapshot` | `src/features/panel/panelController.js#initPanelController` | `{ id, snapshot }`. |
| `CHART_SNAPSHOT_REMOVED` | `chartRemoved` | `src/state/panelStateFacade.js#removeChartSnapshot` | `src/features/panel/panelController.js#initPanelController` | Normalized non-negative safe-integer chart id. |
| `PANEL_CLEARED` | `panelCleared` | `src/state/panelStateFacade.js#clearPanel` | `src/features/panel/panelController.js#initPanelController` | `undefined`. |
| `PANEL_BLOCK_ADDED` | `panelBlockAdded` | `src/state/panelStateFacade.js#addPanelBlock` | `src/features/panel/panelController.js#initPanelController` | New live block. |
| `PANEL_BLOCK_REMOVED` | `panelBlockRemoved` | `src/state/panelStateFacade.js#removePanelBlock` | `src/features/panel/panelController.js#initPanelController` | Raw block id. |
| `PANEL_BLOCK_MOVED` | `panelBlockMoved` | `src/state/panelStateFacade.js#movePanelBlock` | `src/features/panel/panelController.js#initPanelController` | `{ blockId, targetIndex }` after bounding. |
| `PANEL_BLOCK_PROPORTIONS_UPDATED` | `panelBlockProportionsUpdated` | `src/state/panelStateFacade.js#updatePanelBlockProportions` | `src/features/panel/panelController.js#initPanelController` | `{ blockId, proportions }`. |
| `PANEL_BLOCK_HEIGHT_UPDATED` | `panelBlockHeightUpdated` | `src/state/panelStateFacade.js#updatePanelBlockHeight` | `src/features/panel/panelController.js#initPanelController` | `{ blockId, heightPx }` after round/clamp. |
| `PANEL_BLOCK_BORDER_UPDATED` | `panelBlockBorderUpdated` | `src/state/panelStateFacade.js#updatePanelBlockBorder` | `src/features/panel/panelController.js#initPanelController` | `{ blockId, enabled, color }` with current values. |
| `PANEL_BLOCK_TEMPLATE_CHANGED` | `panelBlockTemplateChanged` | `src/state/panelStateFacade.js#setPanelBlockTemplate` | `src/features/panel/panelController.js#initPanelController` | `{ blockId, templateId }` with the exact registered id. |
| `PANEL_BLOCK_SLOT_ASSIGNED` | `panelBlockSlotAssigned` | `src/state/panelStateFacade.js#assignChartToPanelBlockSlot`<br>`src/state/panelStateFacade.js#movePanelPlacement` | `src/features/panel/panelController.js#initPanelController` | `{ blockId, slotId, chartId }`; id is numeric or `null`. |
| `PANEL_PLACEMENTS_UPDATED` | `panelPlacementsUpdated` | `src/state/panelStateFacade.js#setPanelPlacementFollowGlobalFilter`<br>`src/state/panelStateFacade.js#refreshSourcePlacements` | `src/features/panel/panelController.js#initPanelController`<br>`src/app/renderCoordinator.js#setupStateSubscriptions` | `{ count }` for placement toggles and source lifecycle changes. Filter changes also carry `filterDatasetId` and `frozenCount`, including when zero slots follow. The panel redraws affected slots and the app reports counts on the active dataset’s Panel tab. |
| `SIDEBAR_MODE_CHANGED` | `sidebarModeChanged` | `src/state/uiStateFacade.js#setSidebarMode` | — | Stored mode. |
| `PREVIEW_ROWS_CHANGED` | `previewRowsChanged` | `src/state/uiStateFacade.js#setPreviewRows` | `src/app/renderCoordinator.js#setupStateSubscriptions` | Stored rows value. |
| `STATE_HYDRATED` | `stateHydrated` | `src/state/appState.js#applyStateSnapshot` | `src/app/renderCoordinator.js#setupStateSubscriptions` | `undefined`. |
| `WILDCARD` | `*` | — | `src/services/persistence/autoSave.js#enablePersistenceAutoSave` | Directly emits nothing; callback receives every typed emission as `{ type, data }`. |

## Subscriber Map

Production subscriptions are installed in three places:

| Owner | Direct subscriptions | Timing | Render or side effect |
|---|---|---|---|
| `app/renderCoordinator.js` | `ACTIVE_DATASET_CHANGED`, `DATASET_ADDED`, `DATASET_REMOVED`, `COLUMN_SELECTION_CHANGED`, `DATASET_COLUMNS_CHANGED`, `DATASET_CONFIG_UPDATED`, `STATE_HYDRATED`, `PREVIEW_ROWS_CHANGED` | Schedules and coalesces work on `requestAnimationFrame` through `app/renderScheduler.js`. | Full refresh for dataset selection/add/remove and hydration; workspace + controls for columns/config; panel region additionally when config payload has `activeTab === 'panel'`; workspace for preview rows. |
| `features/panel/panelController.js` | Twelve chart/block/placement events listed in the event table. | Listener callbacks render synchronously in the emitter's call stack. | Chart add/remove/slot: sidebar + canvas. Layout events: canvas. Clear: sidebar + canvas. Placement updates: existing slot controls and render inputs plus expanded view; sidebar untouched. |
| `services/persistence/autoSave.js` | `WILDCARD` | UI prefs are attempted immediately; project writes are debounced and asynchronous. | Writes `chive.ui` for the two UI events. Ignores those UI events and `STATE_HYDRATED` for project dirtiness; every other nonempty event type marks the project dirty. |

The render coordinator also has non-bus entries:

- Boot and `chiveDebug.refreshView()` call `runFullRefreshNow()` synchronously.
- Locale changes and the supported TIN rendering-setting event call
  `scheduleFullRefresh()`.
- Continuous chart-control input reaches throttled `livePreviewRender()`, which
  renders active charts only, from a shown dataset derived for that frame and
  with the same tooltip filter callback as a full render.
- A filter strip slider drag calls `previewGlobalFilter(datasetId, filter)`
  without writing state, so nothing emits, saves or captures placements. After
  one animation frame and a 120 ms throttle, it derives a shown dataset with the
  unsaved filter. It then redraws the strip's row count and the active tab: the
  table and statistics, the charts, or the slots that follow that dataset, drawn
  from those rows without copying them. The release commits through
  `updateActiveDatasetConfig`, which cancels the pending preview. A release
  without a change passes `null` to redraw from the stored filter.
- No production caller invokes private `refreshView()` directly.

Hydration ordering matters. On normal boot, `hydrateState` and its
`applyStateSnapshot` call occur before all three subscription owners are installed,
then boot calls `runFullRefreshNow`. A later project import calls
`applyStateSnapshot` after subscriptions exist, so the coordinator schedules a
full render; the import path has already persisted the imported bytes before
replacing memory.

## Persistence

The public entry is
[`src/services/persistence.js`](../../src/services/persistence.js). Its private
package owns lifecycle, normalization, autosave, dirty tracking, errors,
project-file naming, UI preferences, storage backends, and SQLite SQL.
`workers/persistWorker.js` is the one allowed importer of persistence internals
outside that package.

`getPersistenceDiagnostics()` is a read-only metadata export from the public
facade. It reports availability, the latest load/save outcome and timestamp,
and the default worker backend's mode, fallback count/reason, disabled flag and
pending-operation count. Custom backends report mode `custom`; their internal
objects are not exposed. None of these reads opens storage or starts a worker.

### Execution And Failure Paths

```mermaid
flowchart TB
    CALLERS["Application callers"] --> PUBLIC["services/persistence.js<br/>public facade"]
    PUBLIC --> LIFE["persistence/lifecycle.js"]
    LIFE --> HOST["workerBackend.js<br/>main-thread host"]
    HOST -->|"normal postMessage"| WORKER["workers/persistWorker.js"]
    WORKER --> WBLOB["blobBackend<br/>worker context"]
    WBLOB --> WSQL["SQLite-WASM<br/>worker context"]
    WSQL --> IDB[("IndexedDB<br/>chive-sqlite / db / project")]

    HOST -. "spawn or post failure, worker error, watchdog" .-> DYNAMIC["dynamic import<br/>blobBackend.js"]
    DYNAMIC --> MBLOB["blobBackend<br/>main thread fallback"]
    MBLOB --> MSQL["SQLite-WASM<br/>main thread"]
    MSQL --> IDB

    WORKER -->|"operation error"| ERROR["Rejected backend operation<br/>Result or error callback"]
    DYNAMIC -->|"import failure"| ERROR
    MBLOB -->|"fallback operation failure"| ERROR
    LIFE -. "availability, validation, or backend failure" .-> ERROR

    AUTOSAVE["persistence/autoSave.js"] --> UIKEY["chive.ui<br/>UI preferences"]
    I18N["i18nService.js"] --> LOCALEKEY["chive-locale<br/>locale"]
    SETTINGS["settingsService.js"] --> SETTINGSKEY["chive.settings<br/>browser settings"]
    LEGACY["legacyIndexedDbReader.js"] --> MARKER["chive.migrated<br/>migration marker"]
    UIKEY --> LOCAL[("localStorage")]
    LOCALEKEY --> LOCAL
    SETTINGSKEY --> LOCAL
    MARKER --> LOCAL
```

The normal path performs fingerprinting, SQLite work, and IndexedDB access in
the long-lived persistence worker. IndexedDB is available asynchronously in
workers through [`WorkerGlobalScope.indexedDB`](https://developer.mozilla.org/en-US/docs/Web/API/WorkerGlobalScope/indexedDB).
The host omits unchanged row/snapshot arrays by reference identity; the worker
reconstructs them from caches and can request one full resync.

The dotted branch is a recovery attempt, not a success guarantee. A worker
transport/lifecycle failure drains pending operations in order through a
dynamically imported main-thread `blobBackend`. A structured worker operation
error (for example quota), a repeated cache-resync error, dynamic-import
failure, SQLite failure, or fallback IndexedDB failure rejects the operation.
`persistState` converts that rejection to `{ ok: false, error }`; autosave keeps
the project dirty and calls its error callback. The main-thread fallback can
also block the UI while it performs SQLite work.

Rows too large to serialize as one string (the engine's maximum string length)
reject with a `PayloadTooLargeError` whose `tooLarge: { kind, name }` names the
dataset or saved chart; the worker error envelope carries that field, the
SQLite transaction rolls back, and the previous save stays in IndexedDB. The
save notice names the owner and is not repeated while an identical one is open.

### Storage Contract

```json architecture-persistence-storage
{
    "indexedDB": {
        "database": "chive-sqlite",
        "version": 1,
        "objectStore": "db",
        "projectKey": "project",
        "value": "serialized SQLite byte image"
    },
    "sqlite": {
        "format": "chive-project",
        "schemaVersion": "2",
        "tables": [
            "meta",
            "datasets",
            "app_state",
            "dataset_payload",
            "panel_snapshot_payload",
            "panel_placement_payload"
        ]
    },
    "legacyIndexedDB": {
        "database": "chive-state",
        "stores": [
            "datasets",
            "panel"
        ],
        "panelKey": "singleton"
    },
    "localStorage": {
        "uiPreferences": "chive.ui",
        "locale": "chive-locale",
        "settings": "chive.settings",
        "migrationMarker": "chive.migrated"
    }
}
```

SQLite schema version `2` contains (version `1` remains readable):

| Table | Columns | Purpose |
|---|---|---|
| `meta` | `key`, `value` | Stores `format = chive-project`, `schema_version = 2`, and the `cell_format_version` and `chart_config_version` stamps of the cells and chart configs it holds. |
| `datasets` | `id`, `position`, `name`, `columns_json`, `selected_columns_json`, `chart_config_json`, `precomputed_stats_json`, `size_label`, `fingerprint`, `fingerprint_algorithm` | Dataset metadata/config and deterministic identity, excluding row payloads. |
| `app_state` | `key`, `doc` | JSON documents for `data_state` with `activeDatasetId`, and `panel` without chart or placement payload arrays. |
| `dataset_payload` | `dataset_id`, `rows_json` | Dataset rows keyed by dataset id. |
| `panel_snapshot_payload` | `chart_id`, `rows_json`, `columns_json` | Original chart rows and columns keyed by chart id. |
| `panel_placement_payload` | `block_id`, `slot_id`, `rows_json`, `columns_json` | Independent latest placement captures keyed by block and slot. |

`blobBackend` serializes the complete SQLite database to one byte image and
stores it at the IndexedDB identifier above. Full exports retain all three payload
tables. Work-only exports first write a normal image, then empty the payload
tables and run `VACUUM`; work-only imports are rejected because dataset
re-linking is not implemented.

### Hydration, Save, And Lifecycle Semantics

Normal boot hydration is:

1. If the initializer's `isPersistenceAvailable()` check is true, call
   `hydrateState` before installing state subscriptions.
2. Read the SQLite bytes through the worker path (or attempted fallback),
   deserialize, and read the six schema tables.
3. When there is no SQLite project and the migration marker is absent, attempt
   the one-time legacy raw-IndexedDB import.
4. Validate dataset records, sanitize selected columns, migrate dataset and
   Panel capture chart configs from their stored `chart_config_version`
   (absent means version 0), canonicalize chart config in memory, apply the
   injected panel-snapshot transform, and read `chive.ui`.
5. Call `applyStateSnapshot` only when normalized project content or UI prefs are
   hydratable.

If the SQLite read throws, `hydrateState` reports the error and returns before
legacy migration or UI-pref hydration. If IndexedDB is unavailable, the
application initializer does not call `hydrateState`, so UI-pref hydration is
also skipped in that boot path. A project whose `chart_config_version` is
newer than the build is still restored, with a console warning, and
`hydrateState` calls its `onNewerProject` hook, which the initializer shows as
a persistent notice. Refusing the restore would not protect the project:
autosave would write the empty workspace over it. Instead `persistState`
refuses every save from then on, so settings that fell back to defaults are
never written back, and each refused save reports the same notice. A project
import or a successful clear replaces the project on purpose and lifts the
guard. These are current behaviors, not storage guarantees.

Autosave subscribes after hydration. Project events mark a revision dirty and
schedule a two-second debounced whole-image save. A call while a save is active
shares its promise. A successful save clears dirty only if no later revision
arrived; otherwise one follow-up save begins after settlement. A failure leaves
dirty set, but no automatic retry timer is added until another dirty event or
explicit/lifecycle `saveNow` call.

`runWithSavesSuspended` is the seam for an operation that must own the stored
project outright. It cancels the debounce, waits for every save already running,
including the follow-up a mid-save edit starts, and refuses to begin new ones
until the operation settles. Resuming reschedules a save when state turned dirty
during the window, so work created while the operation ran is not dropped.
Stored-data clearing is the only production caller.

Lifecycle handlers are a best-effort close net:

- [`visibilitychange`](https://developer.mozilla.org/en-US/docs/Web/API/Document/visibilitychange_event)
  with `document.visibilityState === 'hidden'` is the primary signal. MDN
  describes the hidden transition as the last event reliably observable by the
  page, but that does not make an asynchronous SQLite/IndexedDB operation
  completion-guaranteed.
- [`pagehide`](https://developer.mozilla.org/en-US/docs/Web/API/Window/pagehide_event)
  is a backstop compatible with the back/forward cache, but MDN notes that it is
  not reliably fired in all mobile shutdown scenarios.
- The Chromium-originated Page Lifecycle
  [`freeze` event](https://developer.chrome.com/docs/web-platform/page-lifecycle-api)
  is used where supported. The page may have little execution time before
  freezable task queues are suspended.

Each handler cancels the debounce and starts `saveNow` when dirty; none can
await completion before the page is discarded or terminated. CHIVE installs no
`unload`/`beforeunload` save path and no native unsaved-changes prompt. Edits
since the last successful write can therefore be lost on an interrupted close.

### Import, Clear, And Local Preferences

`exportProject` returns SQLite bytes and a generated filename. Full project
import requires both `format = chive-project` and `schema_version = 1`; either
missing key or any mismatched value rejects the file. Import then rejects
work-only content and a `chart_config_version` newer than the build, whose
unknown settings would otherwise fall back to defaults, normalizes the
snapshot, persists it as the browser's current project (writing past the
newer-project save guard above), and only afterward replaces in-memory
data/panel state.
Locale and browser settings are not project data.

When a legacy project is successfully migrated, its old database is
best-effort deleted and `chive.migrated` is set. `clearPersistedState` removes
`chive.ui`, sets the marker, and deletes both project databases. It does not
remove `chive-locale` or `chive.settings`.

`clearPersistedState` never rejects, but it does report the project database's
outcome as `{ ok, reason }`. `blocked` means another connection, normally a
second tab, still holds the database; the delete request stays pending, so the
outcome is reported rather than waited on, and a caller must not tell the user
the data was removed. The legacy database stays best-effort and does not affect
the reported outcome, since the tombstone already prevents it from being read
again.

Project export, project import, and stored-data clearing hold one shared lock in
`app/bindings/projectOperationLock.js`. Each of them replaces or deletes the
whole project, so overlapping two produces a result neither asked for.

## Mutation Rules

- Ordinary application-state writes go through functions exported by
  `state/appState.js`; `applyStateSnapshot` is the explicit hydration/import
  exception within that public surface.
- Treat all live-reference getter results as read-only.
- Callers of `emitStateChange` and `onStateChange` use `STATE_EVENTS` constants.
  The registry necessarily contains their literal wire values; tests may use
  literals deliberately.
- By policy, a subscriber must not synchronously produce another state event.
  A required follow-up is deferred by the owning module.
- Wildcard subscription is reserved for sink-style consumers; the only current
  production site is `services/persistence/autoSave.js`.
- Saved chart configs older than `CHART_CONFIG_VERSION` are migrated on load by
  the numbered steps in `domain/charts/chartConfigMigrations.js`, chosen by the
  project's `chart_config_version` stamp rather than by sniffing values. A step
  is added, with a version bump, only when a saved config must be rewritten to
  be read correctly; a new field with a default needs neither.
- `canonicalizeChartConfig` fills defaults and removes stale global-filter
  column references. It replaces an enumerated setting whose value is not in
  its chart definition's `allowedValues` with the chart's default;
  `mergeChartConfigWithDefaults`, which it builds on, applies the same check
  when Panel rehydration merges a saved chart's block. It recognizes no legacy
  shapes, does not validate other scalars, and does not remove every unknown
  top-level key.
  Render and Panel captures read the stored config as it is.
- Persistence normalization, `addDataset`, emitting config writes, and
  `applyStateSnapshot` canonicalize committed dataset config. Hydration does not
  rewrite stored bytes on its own.
- Cached categorical statistics use `missingFraction`, `modeFraction`, and
  `top5Fraction` for 0–1 values. `STATS_CATEGORICAL_VERSION = 2` invalidates older
  categorical caches at hydration; the view recomputes them from canonical rows.
  Numeric caches keep their independent version, and display still uses percentages.
- `transformActiveDatasetConfigSilently` is the intentional non-emitting preview escape
  hatch. `getPanelBlocks` and `repairPanelSlotReferences` also have non-emitting repair
  side effects.

## Panel Lifecycle

A chart snapshot has `{ id, name, type, config, dataSnapshot, columnsSnapshot,
metadata, metaSummary, createdAt, sourceDatasetId }`. It is a render specification, not
pre-rendered SVG or canvas output. The production capture flow supplies detached
structured-cloned data/config, but the state objects are not `Object.freeze`d;
live getters still expose them under the read-only policy. Dataset removal
preserves these captures and their legacy/per-block slot assignments.

1. `panelController.addChartToPanel` verifies the type against the panel
   registry, derives the active dataset's shown dataset, and structured-clones
   the stored config block, the rows the global filter keeps, and every dataset
   column. It records the original stable dataset ID for new charts.
2. `addChartSnapshot` normalizes and stores the snapshot, then synchronously
   emits `CHART_SNAPSHOT_ADDED`.
3. The panel controller's typed subscriber synchronously renders the sidebar
   and canvas.
4. `panelView.js` builds assigned slots and the slot lifecycle resolves the
   panel renderer through `charts/registries/panel.js`.
5. Mounting tears down any previous mount, renders from the snapshot, and adds a
   `ResizeObserver` when that API exists. Teardown disconnects it, cancels its
   scheduled resize callback, stops network simulation, hides the shared
   tooltip, and runs registered canvas/WebGL disposal before clearing the
   container.
6. SVG export lays out the saved templates on a 1280px-wide canvas. Each slot
   uses its current placement snapshot. An existing SVG can be copied when the
   render dimensions match. The exporter counts omitted canvas/WebGL slots and
   returns `no-exportable-charts` when every assigned slot lacks an SVG.

Newly assigned slots follow the source dataset identified by the chart's stable ID.
The original sidebar snapshot keeps its add-time rows and chart configuration.
Slots loaded without a placement capture use that original snapshot as a frozen
view. A filter change captures fresh rows from the full source for every following
placement of that dataset. Widening the filter restores previously excluded rows.
Freezing a slot captures its current view. Removing the source freezes its followers.

Sidebar previews render inside an inert subtree while their parent remains draggable
and removable. The slot toggle shows **Follows filter** or **Frozen**. A pressed
toggle means frozen. Its description identifies the source or explains why following
is unavailable. Placement refreshes update the existing toggle, slot rendering
inputs, and any expanded chart. Deferred slots use the new input when visible
or exported. SVG exports position chart content using its container geometry.

Worker save records strip placement payloads before metadata cloning and cache
arrays by block/slot and reference identity. Fallback and resync reconstruct the
call-time record, never live state. Placement caches commit only after successful
saves and prune removed entries. SQLite keeps their payloads in a separate table;
normalization applies the existing cell-format rules before hydration.

Supported panel chart types, in canonical chart-definition order:

```json architecture-panel-chart-types
[
    "bar",
    "line",
    "scatter",
    "scatter3d",
    "pie",
    "bubble",
    "network",
    "treemap",
    "tin"
]
```

## Adding A State Feature

1. Add the field to the correct state slice and update its typedef.
2. Add a public read only when callers need it; update the documented export
   list and applicable lint lists.
3. Put each ordinary write behind the owning domain facade.
4. Add a `STATE_EVENTS` member only when a downstream owner needs a signal.
5. Emit an explicit payload and add the production subscription in its owner.
6. Update the state JSON/table, facade contract, event table, and subscriber
   table in this reference.
7. Add behavior tests; the documentation drift suite checks the registries and
   call-site maps.

## Adding A Panel Feature

1. Decide whether the value belongs to chart snapshots, block layout state, or
   transient presentation state.
2. Keep durable writes behind `panelStateFacade.js` and pure transformations in
   `domain/panel/`.
3. Inject write callbacks from `panelController`; views, slots, layout helpers,
   and exporters do not import write facades.
4. Emit only when an owner needs to react and document no-op/error behavior.
5. For a new chart type, register its presentation flow in
   `charts/registries/panel.js`, which builds the chart input from the
   snapshot; the supported list derives from the canonical chart order. Update SVG-export behavior and tests when its rendering surface
   differs.

## Debugging State Events

`window.chiveDebug` exposes `enableStateLog`, `disableStateLog`, `getStateLog`,
and `clearStateLog`. When enabled, the bus prints each emission as
`[chive:state] <type> <metadata>` and retains at most 100 entries. The
`stateEventSummary.js` projection captures metadata at emit time without
retaining payloads; `getStateLog()` returns detached records. Unknown events
are represented as `unknown` with no payload. Silent preview writes do not
emit, so they are absent from this log.

`services/diagnostics.js` separately retains at most 50 detached error records
and the startup stage/outcome. Listener and scheduled-render failures record
their error before dispatching the existing `chive-internal-error` UI event.
The bootstrap installs `app/diagnosticApi.js` before dynamically importing the
initializer; the initializer attaches state and persistence readers before
initialization. This keeps reports available after initialization/module-load
failure without pulling state, features or rendering into the bootstrap.
The full mutation/UI debug toolkit still loads only after successful startup.

`getDiagnosticReport()` and `exportDiagnosticReport()` compose versioned,
metadata-only reports; raw messages and stacks remain in the local error log
and are omitted from exports. See the [debugging workflow and export
policy](contributor-reference.md#debugging) for capture limits and commands.
