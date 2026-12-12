# The Bubble Chart, end to end

This document explains how CHIVE's bubble chart works, from the config a dataset stores,
through the sidebar controls, into the renderer, and out to the panel/export paths. It is
meant to be read top to bottom the first time and used as a reference afterwards. File
links are relative to this document (which lives in `docs/development/charts/`).

Section 2 covers the circle-packing and hierarchy theory the chart rests on, independent of
this codebase; everything from section 3 onward is how CHIVE implements it.

For the high-level "which columns does it need" summary, see the bubble row in
[Chart and data reference](../../user/chart-reference.md). For the shared state/panel/event architecture,
see [Architecture reference](../architecture-reference.md).

Key files:

- SVG renderer: [svg.js](../../../src/charts/bubble/renderers/svg.js)
- Data and hierarchy helpers: [data.js](../../../src/charts/bubble/data.js)
- Sidebar controls: [descriptions.js](../../../src/charts/bubble/controls/descriptions.js),
  built and wired by the shared
  [describedControls.js](../../../src/charts/shared/controls/describedControls.js), with the
  nesting levels in [customControls.js](../../../src/charts/bubble/controls/customControls.js)
  and [nestingColumns.js](../../../src/charts/bubble/controls/nestingColumns.js); the
  activation defaults come from the shared
  [activationDefaults.js](../../../src/charts/shared/controls/activationDefaults.js)
- Chart definition and constants: [bubble.js](../../../src/config/charts/definitions/bubble.js) (`BUBBLE_DEFINITION`, `BUBBLE_CHART`) and [shared.js](../../../src/config/charts/shared.js) (`CHART_COLOR_PALETTES`)
- Per-dataset config defaults: [bubble.js](../../../src/config/charts/definitions/bubble.js) (the definition's fresh `bubble` factory)
- Shared presentation flow: [presentation.js](../../../src/charts/bubble/presentation.js)

---

## 1. What a bubble chart is

A bubble chart packs circles into a space, sizing each circle by a measure so the eye reads
relative magnitude as area. In **flat** mode it is one circle per category (a compact
alternative to a bar chart when you care about rough proportion, not precise comparison). In
**grouped** mode it becomes a nested hierarchy: circles inside circles, one ring per nesting
level, with double-click drill-down navigation. It is CHIVE's tool for showing both group size
and hierarchical composition.

---

## 2. Foundations: circle packing and hierarchy

### 2.1 Aggregation and area encoding

Like bar and pie, the bubble chart aggregates: each category is reduced to a measure by
`count`, `sum`, or `mean` of a value column. That measure becomes the circle's **area** (not
its radius), because area is the honest visual encoding of magnitude (the same area-true
reasoning the scatter chart's size encoding uses, see the scatter doc's
[section 2.4](scatter.md)). A circle representing twice the value covers twice the area.

### 2.2 Circle packing

Given a set of sized circles, **circle packing** arranges them so none overlap and the whole
cluster is compact. CHIVE uses D3's `pack` layout, which:

- takes a `hierarchy` whose leaf values are summed up the tree,
- assigns each node a radius from its summed value (leaf area proportional to value), and
- positions the circles with an enclosure algorithm that nests children inside their parent
  and keeps the packing tight.

The result is a space-filling, area-proportional picture, the circular cousin of the
treemap's rectangles (see [treemap.md](treemap.md)).

### 2.3 Flat vs grouped (the hierarchy)

- **flat**: the hierarchy is one level deep (root → leaves), so the chart is a single cluster
  of category bubbles.
- **grouped**: a list of **nesting columns** defines a path for each row
  (`region → forestType → family`, for example). Rows are folded into a tree where each
  nesting level is an intermediate group circle and the category bubbles are the leaves. The
  pack layout then nests level inside level.

### 2.4 Progressive nesting and drill-down

The nesting depth is variable: you add levels one at a time, and a deep hierarchy is hard to
read all at once. So grouped mode supports **drill-down**: double-clicking a parent circle
zooms the view to fill the frame with that subtree and dims everything outside it; clicking
the background pops back up one level. A zoom stack tracks the drill path. This turns a dense
multi-level packing into a navigable tree.

### 2.5 Color by top-level group

Color is qualitative, not quantitative: an ordinal palette assigns one hue per **top-level
group** (the outermost ancestor), and every descendant inherits its group's color. This keeps
a subtree visually coherent as you drill into it. In flat mode each category is its own
"group," so each bubble gets its own palette hue.

---

## 3. The big picture (data flow)

Two integration paths share the same presentation mapping and end at `renderBubbleChart`.

```mermaid
flowchart TB
    subgraph LIVE["Live dataset workspace"]
        CONTROLS["bubble/controls"] --> WRITER["ChartConfigWriter"]
        WRITER -- commit --> DFACADE["Data Facade<br/>updateActiveDatasetConfig"]
        DFACADE --> DSTATE[("dataset.chartConfig.bubble")]
        DFACADE -- DATASET_CONFIG_UPDATED --> COORD["renderCoordinator"]
        DSTATE -. read through getters .-> COORD
        COORD --> CHARTSVIEW["chartsView.renderCharts"]
        CHARTSVIEW --> WREG["workspace registry"]
    end

    subgraph SAVED["Panel snapshot"]
        ACTION["chartActions: Add to panel"] --> PCAPTURE["panelController.addChartToPanel"]
        PCAPTURE -- filtered rows + cloned config/columns --> PFACADE["Panel Facade<br/>snapshot + block/slot mutations"]
        PFACADE --> PSTATE[("panel snapshots<br/>blocks + slot assignments")]
        PFACADE -- panel events --> PSUB["panelController subscriptions"]
        PSUB --> PVIEW["panelView"]
        PSTATE -. read through getters .-> PVIEW
        PVIEW -. callback via panelController .-> PFACADE
        PVIEW -- snapshot preview or assigned slot --> MOUNT["mountSlot + renderChartSnapshot"]
        MOUNT --> PREG["panel registry"]
    end

    WREG -- chart input --> PRESENT["renderBubbleInto"]
    PREG -- chart input from the snapshot --> PRESENT
    PRESENT --> RENDERER["renderBubbleChart"]
    RENDERER --> OUTPUT["SVG in container"]
```

The renderer is **stateless**: each call wipes the container and rebuilds the SVG (and resets
any drill-down). Rows are already global-filtered; aggregation and hierarchy building happen
on top of them. Panel config, rows, and columns are detached `structuredClone` captures
(see [Architecture reference](../architecture-reference.md)).

---

## 4. The data model

### 4.1 Where config lives

`chartConfig.bubble` is the bubble slice of each dataset's `chartConfig`, built fresh by
`createDefaultChartConfig()` in
[defaults.js](../../../src/config/charts/defaults.js) and merged by
`mergeChartConfigWithDefaults()` in
[chartConfig.js](../../../src/domain/charts/chartConfig.js). The merge forces
`nestingColumns` to an array. A pre-multilevel single `groupColumn` is promoted into a
one-element `nestingColumns` array, and dropped, when an unversioned project loads
([chartConfigMigrations.js](../../../src/domain/charts/chartConfigMigrations.js)). The merge also checks `measureMode`,
`labelMode`, `nestingMode`, and `colorScheme` against `BUBBLE_DEFINITION.allowedValues`:
an unoffered value becomes the chart default, so every reader uses these values as given.

### 4.2 The `chartConfig.bubble` keys

| Key | Meaning | Default |
|---|---|---|
| `enabled` / `expanded` | Shown at all / sidebar expanded | `false` / `false` |
| `category` | Root category column (the leaves) | `null` |
| `nestingMode` | `'flat'` or `'grouped'` | `'flat'` |
| `nestingColumns` | Ordered hierarchy columns (grouped mode) | `[]` |
| `measureMode` | `'count'`, `'sum'`, or `'mean'` | `'count'` |
| `valueColumn` | Numeric column for sum/mean | `null` |
| `topN` | Keep N largest categories (0 = all) | `10` |
| `padding` | Gap between packed circles | `3` |
| `labelMode` | `'all'`, `'hover'`, or `'auto'` | `'auto'` |
| `colorScheme` | Ordinal palette name | `'Tableau10'` |
| `customTitle` / `chartHeight` | Title / SVG height (400 to 900) | `''` / `700` |

### 4.3 The constants behind the defaults

[bubble.js](../../../src/config/charts/definitions/bubble.js): the bubble dimensions are square (700x700) with
small margins; `CHART_HEIGHT_LIMITS.bubble` = `{ min: 400, max: 900 }` (taller floor than
other charts, since packing needs room); `BUBBLE_CHART` holds the measure/label/nesting option
lists, `autoLabelMinRadius` (20) and `parentLabelMinRadius` (40) label thresholds, padding
boosts per depth, and the zoom transition duration. `CHART_COLOR_PALETTES` supplies the
ordinal color palettes (Tableau10, Pastel, Bold, Colorblind-Safe).

---

## 5. The control sidebar

The package's [descriptions.js](../../../src/charts/bubble/controls/descriptions.js) declares
every control once, as data (`BUBBLE_CONTROLS`), and the controls sidebar builds them through
the shared [describedControls.js](../../../src/charts/shared/controls/describedControls.js),
which wires each control to the `ChartConfigWriter` as it creates it. The measure,
value-column, and Top-N selects are the shared descriptions in
[categoryControls.js](../../../src/charts/shared/controls/categoryControls.js). The
progressive nesting selects, which no shared widget covers, are a `custom` description whose
`build` is in [customControls.js](../../../src/charts/bubble/controls/customControls.js), with
the nesting rules in `nestingColumns.js`. `computeDefaults` is the shared
`categoryChartDefaults('bubble')`
([activationDefaults.js](../../../src/charts/shared/controls/activationDefaults.js)).

### 5.1 The three sections

1. **Data** (expanded): root category select, nesting mode (flat/grouped), measure
   (count/sum/mean), value column, the **progressive nesting selects**, and Top-N. The
   nesting-mode, measure, and label-mode selects list the definition's `allowedValues`, and
   the Top-N select `BUBBLE_CHART.topNOptions`.
2. **Display** (expanded): title, label mode (all/hover/auto).
3. **Styling** (collapsed): padding slider, color-preset palette.

### 5.2 Progressive nesting controls

`buildNestingLevels` renders one select per filled nesting level plus one trailing empty
select to add the next level. Each level's options exclude the columns already used at other
levels and the root category column. Picking a value on a level appends the next empty level;
choosing the empty option truncates that level and everything below it. The nesting selects
are disabled unless `nestingMode === 'grouped'` (the description's `disabledWhen`). A level
change reads the nesting of the moment it changes and keeps only visible columns other than
the category, so a forged option cannot store a column the user cannot see.

### 5.3 Enable/disable and cross-constraints

- Everything is disabled when `!config.enabled`.
- The value-column select is disabled in `count` mode.
- Nesting selects are disabled in flat mode.
- The measure's `toPatch` applies the value-column rule bar, pie, treemap, and bubble share
  (`valueColumnForMeasure` in [measure.js](../../../src/charts/shared/measure.js)):
  switching to count keeps `valueColumn`, so switching back restores it, and switching to
  sum/mean keeps it while it is a numeric option and otherwise takes the first numeric
  column. The value-column select stores only a visible numeric column. A nesting level
  writes `nestingColumns`.

`computeDefaults` picks the root category, and the value column by the same rule as the
measure select.

---

## 6. The render entry chain

### 6.1 Dataset workspace

The [workspace registry](../../../src/charts/registries/workspace.js) resolves the
block/container, hides+clears when disabled, sets the min-height to the height the chart is
drawn at, and hands the chart input (`rows`, `config`, `filterCallbacks`) to
`renderBubbleInto` in [presentation.js](../../../src/charts/bubble/presentation.js), which
passes config unchanged with localized labels and callbacks in a separate context to
`renderBubbleChart`. The presentation flow shows distinct messages on both surfaces:
`no-value-column`/`no-numeric` to `chive-chart-empty-bubble-numeric`,
`no-positive-value` to `chive-chart-empty-no-positive-sum`,
`no-nesting-columns`/`no-group-column` to `chive-chart-empty-bubble-nesting-required`, else
`chive-chart-empty-bubble`.

### 6.2 Panel view

The [panel registry](../../../src/charts/registries/panel.js) builds the chart input from
the snapshot (`snapshot.dataSnapshot` and `snapshot.config`) and hands it to the same presentation
flow without `filterCallbacks` (no click-to-filter in panels).

---

## 7. Inside `renderBubbleChart`

`renderBubbleChart(container, rows, config, context)` returns a `Result`, reads
`config.category`, and normalizes visual settings once through `normalizeBubbleOptions`
in [options.js](../../../src/charts/bubble/options.js).

### 7.1 Guard, options, and the nesting guard

Returns `fail()` if container or category is missing. Height clamps to 400 to 900 and title
to 80 chars. Measure, label mode, nesting mode, and palette are read as given, since chart
config canonicalization already checked them
(section 4.1). In grouped mode with no nesting columns it returns
`fail('no-nesting-columns')`.

### 7.2 Aggregation (`aggregateBubbles`)

[data.js](../../../src/charts/bubble/data.js) reduces
rows to one bubble per category through the shared `aggregateCategories`
([categoryAggregation.js](../../../src/charts/shared/categoryAggregation.js)), each bubble
carrying its measured value, its top-level group, and its full nesting path, read from the
first row counted toward the category. Sum/mean without a usable value column returns
`'no-value-column'`; no number cell returns `'no-numeric'`. It asks for only the categories
whose aggregated value is above 0 (`positiveOnly`), sorted descending by value (with a stable
tiebreaker) and capped to `topN`. If none have positive area, the helper returns `'no-positive-value'` before
building or packing the hierarchy. This rule applies to both sum and mean in flat and
grouped mode; individual negative rows still contribute to their category's aggregate.

### 7.3 Hierarchy and pack layout

In grouped mode `buildMultiLevelHierarchy` folds the bubbles into a tree keyed by nesting
path (intermediate group nodes per level, category bubbles as leaves); in flat mode the tree
is just `{ children: bubbles }`. `hierarchy(...).sum(value)` totals values up the tree, and
`pack().size([w, h]).padding(...)` assigns `(x, y, r)` to every node (the circle packing of
section 2.2). Padding is boosted at shallow depths and tightened deeper so nested rings stay
legible.

### 7.4 Color and rendering

An ordinal `scaleOrdinal` over the palette maps top-level group to color;
`getNodeColor` resolves any node to its top-level ancestor's hue. In grouped mode,
intermediate (parent) circles are drawn first as faint translucent rings (more transparent
the deeper they sit), then the leaf circles on top at 0.7 opacity with a white stroke. Labels
are placed by `renderLeafLabels` / `renderParentLabels` per the label mode and the
apparent-radius thresholds (so tiny circles stay unlabeled, and labels re-evaluate at the
current zoom scale).

### 7.5 Interaction: tooltips, drill-down, filter

- **Hover** shows a leaf tooltip (category, measure, and group when nested) or a parent
  tooltip (group, measure, child count, depth).
- **Click** pins the shared categorical filter-action tooltip (the bar doc's
  [section 7.6](bar.md)); a leaf filters on the category column, a parent filters on the
  nesting column at its depth.
- **Double-click a parent** drills in (`applyZoom`): the viewport transitions to frame that
  subtree and non-descendants are dimmed and made non-interactive. **Clicking the background**
  pops one level off the zoom stack. Each render starts un-zoomed (stateless).

Returns `ok()`.

---

## 8. The color system

Bubble color is **categorical/ordinal**, not a gradient: `scaleOrdinal` over a
`CHART_COLOR_PALETTES` palette (Tableau10 by default), keyed by top-level group so a subtree
shares a hue. There is no value-driven gradient or rank distribution here (that is the bar,
scatter, and TIN approach); a bubble's magnitude is encoded by area, leaving color free to
encode group identity.

---

## 9. Performance notes

The bubble chart emits one `<g>` + `<circle>` per leaf, plus one per intermediate group in
grouped mode. The default Top-N bounds the leaf count at 10; selecting 0 includes every
category, so high-cardinality data can produce substantially more hierarchy, layout, and DOM
work. Row aggregation scales with the input size, while hierarchy construction, packing, and
DOM work scale with the visible leaves and groups. Drill-down uses SVG transforms and opacity
rather than re-rendering the chart.

---

## 10. Live preview and interaction

Bubble controls commit on `change`. Moving the padding slider updates its numeric output on
`input`, but the chart is rendered only after the value is committed. Drill-down zoom, hover
highlighting, and click-to-filter pinned tooltips are the chart's immediate interaction layer,
and they live entirely inside one render without config writes.

---

## 11. SVG and export

Pure SVG: nested `<g class="bubble-parent">` and `<g class="bubble-node">` groups, each with
a `<circle>` and optional `<text>` label, under a single transformable viewport `<g>` (the
drill-down target). Leaf nodes also carry a native `<title>` for an accessible hover summary.
The panel exporter uses the same SVG renderer at the saved template's slot size.

---

## 12. Invariants and edge cases

- **No category column** → `fail()`, the adapter shows `chive-chart-empty-bubble` ("Select at
  least one visible categorical column to build the bubble chart.").
- **sum/mean without a numeric value column** (or no number cell in it) →
  `fail('no-value-column')` / `fail('no-numeric')`, mapped to
  `chive-chart-empty-bubble-numeric`.
- **grouped mode with no nesting columns** → `fail('no-nesting-columns')`, mapped to
  `chive-chart-empty-bubble-nesting-required` ("Select at least one nesting column for grouped
  mode.").
- **Missing cells** form one "(missing)" bubble or group per column, keyed apart from literal
  "N/A" text; group colors and filter tokens follow the key.
- **Legacy `groupColumn`** from projects saved before chart configs were versioned is
  migrated to a one-level `nestingColumns` on load; the chart itself never reads it.
- **Non-positive sum/mean aggregates** are omitted before Top-N and packing. When none
  remain, `fail('no-positive-value')` shows the same message as pie and treemap.
- **Drill-down resets** on every render (the chart is stateless).
- **Detached panel captures**: panel bubbles carry no filter actions.

Empty-state strings live in [en.json](../../../src/i18n/en.json) (`chive-chart-empty-bubble*`);
Portuguese equivalents in [pt-BR.json](../../../src/i18n/pt-BR.json).

---

## 13. Tests

- [svg.test.js](../../../tests/charts/bubble/renderers/svg.test.js) covers the
  base renderer behavior (flat and grouped, packing output, labels).
- [svg.nesting.test.js](../../../tests/charts/bubble/renderers/svg.nesting.test.js)
  covers multi-level grouped nesting.
- [svg.zoom.test.js](../../../tests/charts/bubble/renderers/svg.zoom.test.js)
  covers zoom exploration and the multi-level drill-down stack.
- [data.test.js](../../../tests/charts/bubble/data.test.js)
  covers the pure helpers: aggregation, multi-level tree building, ancestor/descendant walks
  (no DOM).
- [controls.test.js](../../../tests/charts/bubble/controls.test.js) covers the controls the
  descriptions build, the progressive nesting levels, and the measure/value cross-constraint.
- [workspaceSections.test.js](../../../tests/charts/registries/workspaceSections.test.js)
  checks through the workspace registry, for every chart, block visibility, the min height,
  the dispose contract, and the inputs each chart draws from.
- [emptyStates.test.js](../../../tests/charts/bubble/emptyStates.test.js) renders real bubbles
  and verifies non-positive messages, finite mixed-value radii, and recovery to count mode
  in English and Portuguese for flat and nested charts.
- [panel.test.js](../../../tests/charts/registries/panel.test.js)
  covers the panel registry and how it builds the chart input from a snapshot.

---

## 14. Quick reference

**Element IDs** ([workspaceDomIds.js](../../../src/charts/workspaceDomIds.js)): container
`chart-bubble-container`, block `chart-block-bubble`. Control IDs are `viz-…-bubble-…`
(e.g. `viz-select-bubble-category`, `viz-select-bubble-nesting-mode`,
`viz-select-bubble-nesting-level-0`, `viz-slider-bubble-padding`).

**DOM structure** of a rendered bubble chart:

```
<svg viewBox>
  <text>                          (optional title)
  <g> viewport (drill-down transform target)
    <g class="bubble-parent"> × M   (grouped mode: intermediate rings + labels)
      <circle> <text>
    <g class="bubble-node"> × N      (leaf bubbles)
      <title> <circle> <text>
```

**Tuning knobs** ([bubble.js](../../../src/config/charts/definitions/bubble.js) `BUBBLE_CHART`): `defaultPadding`,
`autoLabelMinRadius`, `parentLabelMinRadius`, `zoomTransitionDuration`, padding boosts.

**Foundations → implementation map:**

| Concept (section 2) | Implementation |
|---|---|
| Aggregation, area encoding (2.1) | `aggregateBubbles`, `.sum(value)` (7.2, 7.3) |
| Circle packing (2.2) | `hierarchy` + `pack` (7.3) |
| Flat vs grouped tree (2.3) | `buildMultiLevelHierarchy` (7.3) |
| Drill-down (2.4) | `applyZoom` / zoom stack (7.5) |
| Color by top-level group (2.5) | `scaleOrdinal`, `getTopLevelGroup` (7.4, 8) |
