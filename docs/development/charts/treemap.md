# The Treemap, end to end

This document explains how CHIVE's treemap works, from the config a dataset stores, through
the sidebar controls, into the renderer, and out to the panel/export paths. It is meant to be
read top to bottom the first time and used as a reference afterwards. File links are relative
to this document (which lives in `docs/development/charts/`).

Section 2 covers the space-filling and squarified-tiling theory the chart rests on,
independent of this codebase; everything from section 3 onward is how CHIVE implements it.

For the high-level "which columns does it need" summary, see the treemap row in
[Chart and data reference](../../user/chart-reference.md). For the shared state/panel/event architecture,
see [Architecture reference](../architecture-reference.md).

Key files:

- SVG renderer: [svg.js](../../../src/charts/treemap/renderers/svg.js)
- Option helpers: [options.js](../../../src/charts/treemap/options.js); the categories it
  draws come from the shared
  [categoryAggregation.js](../../../src/charts/shared/categoryAggregation.js)
- Sidebar controls: [descriptions.js](../../../src/charts/treemap/controls/descriptions.js),
  built and wired by the shared
  [describedControls.js](../../../src/charts/shared/controls/describedControls.js); the
  activation defaults come from the shared
  [activationDefaults.js](../../../src/charts/shared/controls/activationDefaults.js)
- Chart definition and constants: [treemap.js](../../../src/config/charts/definitions/treemap.js) (`TREEMAP_DEFINITION`, `TREEMAP_CHART`)
- Per-dataset config defaults: [treemap.js](../../../src/config/charts/definitions/treemap.js) (the definition's fresh `treemap` factory)
- Shared presentation flow: [presentation.js](../../../src/charts/treemap/presentation.js)

---

## 1. What a treemap is

A treemap fills a rectangle with smaller rectangles, one per category, sized so each cell's
**area** is proportional to that category's measure. It is a part-to-whole chart like the pie,
but area is easier to compare across many items than pie angle, so a treemap stays readable
with far more categories. CHIVE's treemap is **single-level** (a flat partition of the frame,
one tile per category), sized by count or sum, colored by a palette or a single color, with
the shared click-to-filter tooltips.

---

## 2. Foundations: area encoding and squarified tiling

### 2.1 Aggregation and area

Like bar and pie, the treemap aggregates: the category column partitions the rows, and each
group is reduced to a number by `count` or `sum` of a value column (missing cells
collapse to one "(missing)" tile). That number becomes the tile's **area**. Because the tiles tile the whole
frame without gaps, the picture reads as "this category is this fraction of the total."

### 2.2 The tiling problem and squarify

The hard part is the geometry: how do you cut a rectangle into sub-rectangles of given areas?
There are infinitely many ways, and naive slicing produces long, thin slivers that are hard to
compare and label. The **squarified** algorithm (D3's `treemapSquarify`) chooses cuts that
keep each tile's **aspect ratio as close to 1 (square) as possible**. Square-ish tiles are
easier to size-compare by eye and leave room for labels, so squarify is the standard default
tiling.

### 2.3 Why flat (single level) here

A treemap can represent a hierarchy (nested tiles), but CHIVE's treemap is deliberately
**flat**: one level of category tiles. Hierarchical, nested composition is the bubble chart's
job (see [bubble.md](bubble.md), which nests circles); the treemap here is the
rectangular, area-accurate counterpart to a single-level pie or bar. Internally it still uses
D3's `hierarchy`, but the tree is just root plus one row of leaves.

### 2.4 Top-N, padding, and color

- **Top-N** keeps only the largest N categories, bounding tile count so cells stay big enough
  to read.
- **Padding** insets each tile slightly, drawing visible gutters between cells.
- **Color** is a second, qualitative encoding: either a palette hue per tile (`scheme`) or one
  uniform color for all tiles. It does not encode magnitude (area already does that).

---

## 3. The big picture (data flow)

Two integration paths share the same presentation mapping and end at `renderTreemap`.

```mermaid
flowchart TB
    subgraph LIVE["Live dataset workspace"]
        CONTROLS["treemap/controls"] --> WRITER["ChartConfigWriter"]
        WRITER -- commit --> DFACADE["Data Facade<br/>updateActiveDatasetConfig"]
        DFACADE --> DSTATE[("dataset.chartConfig.treemap")]
        DFACADE -- DATASET_CONFIG_UPDATED --> COORD["renderCoordinator"]
        DSTATE -. read through getters .-> COORD
        WRITER -. preview .-> PREVIEW["Non-emitting config write<br/>+ throttled livePreviewRender"]
        PREVIEW --> DSTATE
        COORD --> CHARTSVIEW["chartsView.renderCharts"]
        PREVIEW -. chart render only .-> CHARTSVIEW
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

    WREG -- chart input --> PRESENT["renderTreemapInto"]
    PREG -- chart input from the snapshot --> PRESENT
    PRESENT --> RENDERER["renderTreemap"]
    RENDERER --> OUTPUT["SVG in container"]
```

The renderer is **stateless**: each call wipes the container and rebuilds the SVG. Rows are
already global-filtered; aggregation happens on top of them. Panel config, rows, and columns
are detached `structuredClone` captures (see
[Architecture reference](../architecture-reference.md)).

---

## 4. The data model

### 4.1 Where config lives

`chartConfig.treemap` is the treemap slice of each dataset's `chartConfig`, built fresh by
`createDefaultChartConfig()` in
[defaults.js](../../../src/config/charts/defaults.js) and merged by
`mergeChartConfigWithDefaults()` in
[chartConfig.js](../../../src/domain/charts/chartConfig.js). The merge also checks
`measureMode`, `colorMode`, and `colorScheme` against `TREEMAP_DEFINITION.allowedValues`:
an unoffered value becomes the chart default, so every reader uses these values as given.
An invalid stored palette now draws `Colorblind-Safe`, the chart default, instead of the
old reader fallback of `Bold`. Valid saved palettes keep their colors.

### 4.2 The `chartConfig.treemap` keys

| Key | Meaning | Default |
|---|---|---|
| `enabled` / `expanded` | Shown at all / sidebar expanded | `false` / `false` |
| `category` | Categorical column bound to the tiles | `null` |
| `measureMode` | `'count'` or `'sum'` | `'count'` |
| `valueColumn` | Numeric column summed in sum mode | `null` |
| `topN` | Keep N largest categories (0 = all) | `20` |
| `padding` | Gutter between tiles, 1 to 6 | `2` |
| `colorMode` | `'scheme'` (palette) or `'uniform'` | `'scheme'` |
| `color` | Uniform-mode tile color | `CHART_COLORS.treemap` (`#5a7d99`) |
| `colorScheme` | Named palette for scheme mode | `'Colorblind-Safe'` |
| `showLabels` / `showValues` | Tile label / value text | `true` / `true` |
| `customTitle` / `chartHeight` | Title / SVG height (220 to 720) | `''` / `380` |

### 4.3 The constants behind the defaults

[treemap.js](../../../src/config/charts/definitions/treemap.js): the treemap color is `#5a7d99`;
`CHART_HEIGHT_LIMITS.treemap` = `{ min: 220, max: 720 }`; `TREEMAP_CHART` holds the measure
modes, `defaultTopN: 20`, the padding options (`[1, 2, 4]`, default 2), and
`presetColorKeys`, the config key each palette button writes. The scheme palettes are the
shared `CHART_COLOR_PALETTES` in [shared.js](../../../src/config/charts/shared.js) (Tableau10,
Pastel, Bold, Colorblind-Safe), the same set the palette buttons offer; an unknown name draws
Bold.

---

## 5. The control sidebar

The package's [descriptions.js](../../../src/charts/treemap/controls/descriptions.js) declares
every control once, as data: its config key, widget, label, options, and when it is disabled
(`TREEMAP_CONTROLS`). The controls registry hands those descriptions to the controls sidebar,
which builds them through the shared
[describedControls.js](../../../src/charts/shared/controls/describedControls.js): each control
is created with the shared factories and wired to the `ChartConfigWriter` in the same pass, so
no listener looks a control up by id. `computeDefaults` is the shared
`categoryChartDefaults('treemap')`
([activationDefaults.js](../../../src/charts/shared/controls/activationDefaults.js)).

### 5.1 The four sections

1. **Data** (expanded): category select, measure (count/sum), value-column select, Top-N.
   The measure select lists the definition's `allowedValues.measureMode`, and the Top-N select
   `TREEMAP_CHART.topNOptions`.
2. **Display** (expanded): title, padding slider (1 to 6), show-labels toggle, show-values
   toggle.
3. **Styling** (collapsed): color-mode select, which lists the definition's
   `allowedValues.colorMode` (scheme/uniform), and the uniform color input.
4. **Advanced** (collapsed): the color-preset palette buttons.

An enumerated setting's select always lists exactly the values its definition accepts: its
description supplies only the labels, and the shared builder rejects one that lists its own
options.

### 5.2 Enable/disable and wiring

Everything is disabled when `!config.enabled`; the value-column select is disabled in `count`
mode (`disabledWhen`); the uniform color input is disabled unless `colorMode === 'uniform'`.
Each widget writes the way the shared builder defines it: selects, the text input, the slider,
and the toggles commit on `change`, and the color input previews on `input` and commits on
`change`. The category stores `null` for "None" and Top-N stores a number (`toValue`). The
measure writes through its `toPatch`, which applies the value-column rule bar, pie, treemap,
and bubble share (`valueColumnForMeasure` in [measure.js](../../../src/charts/shared/measure.js))
to the config of the moment it changes: switching to count keeps `valueColumn`, so switching
back to sum restores it, and switching to sum keeps it while it is a numeric option and
otherwise takes the first numeric column. The value-column select stores only a visible
numeric column. The color presets set the uniform `color` to the palette's first swatch. In scheme mode the palette buttons mark the stored `colorScheme`, which is what the
renderer draws; in uniform mode they mark a palette only while `color` still holds its first
swatch. `computeDefaults` picks the category column, and the value column by the same rule as
the measure select.

---

## 6. The render entry chain

### 6.1 Dataset workspace

The [workspace registry](../../../src/charts/registries/workspace.js) resolves the
block/container, hides+clears when disabled, sets the min-height to the height the chart is
drawn at, and hands the chart input (`rows`, `config`, `filterCallbacks`) to
`renderTreemapInto` in [presentation.js](../../../src/charts/treemap/presentation.js), which
passes config unchanged with localized labels and callbacks in a separate context to
`renderTreemap`. On failure the presentation flow shows `chive-chart-empty-treemap-numeric` for
`no-value-column` and `no-numeric`, `chive-chart-empty-no-positive-sum` for
`no-positive-value`, else `chive-chart-empty-treemap`.

### 6.2 Panel view

The [panel registry](../../../src/charts/registries/panel.js) builds the chart input from
the snapshot (`snapshot.dataSnapshot` and `snapshot.config`) and hands it to the same presentation
flow without `filterCallbacks` (no click-to-filter in panels).

---

## 7. Inside `renderTreemap`

`renderTreemap(container, rows, config, context)` reads `config.category` and normalizes
visual settings once through `normalizeTreemapOptions`. Unlike most renderers it does
not use the `ok()`/`fail()` factories; it returns a plain `{ ok }` object (with a `reason` on
the value-column failures and when no value is positive) that the presentation flow inspects
to show the same message in the workspace and Panel.

### 7.1 Guard, options, aggregation

Returns `{ ok: false }` if container or category is missing. Options are clamped (`padding` to
1 to 6, height to 220 to 720, title to 80 chars); measure, color mode, and palette are read
as given, since chart config canonicalization already checked them (section 4.1). The shared
`aggregateCategories` ([categoryAggregation.js](../../../src/charts/shared/categoryAggregation.js))
aggregates count or sum per category, reading only number cells in sum mode. Sum mode without
a usable value column returns `{ ok: false, reason: 'no-value-column' }`, and without a number
`{ ok: false, reason: 'no-numeric' }`. Count mode with no rows returns `{ ok: false }`.

### 7.2 Sort, Top-N, layout

The renderer asks `aggregateCategories` to leave out values at or below 0 (`positiveOnly`),
since a tile needs an area, and to keep the first `topN`. Entries arrive sorted descending
(with a `compareCategoryKeys` tiebreaker, missing last); with no positive value the result is
`{ ok: false, reason: 'no-positive-value' }`. Its `retainedValueTotal` sums the kept tiles,
the base of the tooltip percentages. A one-level `hierarchy({ root, children: entries })`
`.sum(value)` feeds `treemap().tile(treemapSquarify).size([w, h]).padding(p).round(true)`,
which assigns each leaf its `(x0, y0, x1, y1)` rectangle (the squarified tiling of section
2.2). `round(true)` snaps coordinates to whole pixels for crisp edges.

### 7.3 Tiles, color, labels

One `<g>` + `<rect>` per leaf, positioned by the layout, filled by `getColor` (a palette hue
by index in `scheme` mode, or the uniform color), with a light stroke and slight transparency.
Labels and values are drawn centered, but only when the tile is large enough (small tiles are
left blank rather than overflowing), with font sizes scaled to the tile and the name truncated
to fit.

### 7.4 Interaction

Hover shows a category/value/percentage tooltip; click pins the shared categorical
filter-action tooltip (the bar doc's [section 7.6](bar.md)) for the category column;
clicking the background dismisses it.

---

## 8. The color system

Treemap color is **categorical**, not value-driven: a palette hue per tile by index
(`scheme` mode) or one uniform color (`uniform` mode). The palettes are the shared
`CHART_COLOR_PALETTES`; the preset buttons also seed the uniform `color`. Area, not color, carries
magnitude, so there is no gradient or rank distribution here.

---

## 9. Performance notes

The treemap emits one `<g>`/`<rect>` (plus up to two label `<text>`s) per visible tile. The
default Top-N bounds the tile count at 20; selecting 0 includes every category, so high-cardinality
data can produce substantially more layout and DOM work. Row-scaled work is one aggregation
pass, followed by tiling and DOM work proportional to the visible tile count. Only the color
input uses the shared throttled live-preview path; padding and the other controls commit on
change (TIN doc [section 10](tin.md)).

---

## 10. Live preview and interaction

The color input uses the shared live-preview path (non-emitting facade on `input`, commit on
`change`; see TIN doc [section 10](tin.md)) so dragging the picker updates the tiles
live. Other controls commit on change. The click-to-filter pinned tooltips are the treemap's
interaction layer on top of that.

---

## 11. SVG and export

Pure SVG: a `<g>` of per-tile `<g>` groups, each holding a `<rect>` and optional `<text>`
labels. The panel exporter uses the same SVG renderer at the saved template's slot size.

---

## 12. Invariants and edge cases

- **No category column** → `{ ok: false }`, the adapter shows `chive-chart-empty-treemap`
  ("Select at least one visible categorical column to build the treemap.").
- **sum mode without a numeric value column** → `{ ok: false, reason: 'no-value-column' }`, or
  no number in it → `{ ok: false, reason: 'no-numeric' }`; both map to
  `chive-chart-empty-treemap-numeric` ("Select a numeric column to render the treemap in sum
  mode.").
- **Missing categories** collapse into a single "(missing)" tile, apart from literal "N/A" text.
- **Non-positive aggregates** are filtered out (a treemap tile needs positive area). With none
  left → `{ ok: false, reason: 'no-positive-value' }`, mapped to
  `chive-chart-empty-no-positive-sum` ("No category sums to more than 0 in the selected value
  column.").
- **Tiles too small** to fit text are left unlabeled.
- **Stateless renders** and **detached panel captures** behave as for every chart (panel tiles
  carry no filter actions).

Empty-state strings live in [en.json](../../../src/i18n/en.json) (`chive-chart-empty-treemap*`
and `chive-chart-empty-no-positive-sum`);
Portuguese equivalents in [pt-BR.json](../../../src/i18n/pt-BR.json).

---

## 13. Tests

- [controls.test.js](../../../tests/charts/treemap/controls.test.js) covers
  the controls the descriptions build and the patches they write, including the measure/value
  and color-mode logic; [describedControls.test.js](../../../tests/charts/shared/controls/describedControls.test.js)
  covers each widget of the shared builder.
- [workspaceSections.test.js](../../../tests/charts/registries/workspaceSections.test.js)
  checks through the workspace registry, for every chart, block visibility, the min height,
  the dispose contract, and the inputs each chart draws from.
- [svg.test.js](../../../tests/charts/treemap/renderers/svg.test.js) and
  [options.test.js](../../../tests/charts/treemap/options.test.js) cover renderer behavior and
  its pure helpers.
- [categoryAggregation.test.js](../../../tests/charts/shared/categoryAggregation.test.js)
  covers the categories the treemap draws, and
  [drawnCategories.test.js](../../../tests/charts/registries/drawnCategories.test.js) checks
  them through the panel registry.
- [panel.test.js](../../../tests/charts/registries/panel.test.js)
  covers the panel registry and how it builds the chart input from a snapshot.

---

## 14. Quick reference

**Element IDs** ([workspaceDomIds.js](../../../src/charts/workspaceDomIds.js)): container
`chart-treemap-container`, block `chart-block-treemap`. Control IDs are `viz-…-treemap-…`
(e.g. `viz-select-treemap-category`, `viz-select-treemap-measure`,
`viz-slider-treemap-padding`, `viz-select-treemap-color-mode`).

**DOM structure** of a rendered treemap:

```
<svg>
  <text>                    (optional title)
  <g transform=titleOffset>
    <g transform=cell> × N  (one per tile)
      <rect>                (area ∝ value)
      <text> <text>         (optional label + value)
```

**Tuning knobs** ([treemap.js](../../../src/config/charts/definitions/treemap.js) `TREEMAP_CHART`): `defaultTopN`,
`defaultPadding`, `measureModes`.

**Foundations → implementation map:**

| Concept (section 2) | Implementation |
|---|---|
| Aggregation, area encoding (2.1) | the `Map` build, `.sum(value)` (7.1, 7.2) |
| Squarified tiling (2.2) | `treemap().tile(treemapSquarify)` (7.2) |
| Flat single level (2.3) | one-level `hierarchy` (7.2) |
| Top-N / padding / color (2.4) | slice, `.padding`, `getColor` (7.2, 7.3) |
