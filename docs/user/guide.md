# CHIVE User Guide

This guide covers the normal CHIVE workflow from loading data through exporting
work. For setup, deployment, and contributor details, use the README and the
developer docs.

| Field | Value |
|---|---|
| Audience | People using CHIVE in the browser. |
| Source of truth | User workflow, supported file flows, browser settings, charting path, panel workflow, and practical limitations. |
| Update when | Upload, settings, charting, filtering, panel, import/export, or visible privacy behavior changes. |

## Load Data

Start from either a bundled sample dataset or a local file.

- Choose **Load sample dataset** in the empty workspace or the file sidebar
  for a quick example for charts, filters, joins, or panel export. Samples load from
  the same host as CHIVE.
- Upload CSV-like text files (`.csv`, `.tsv`, `.dsv`, `.txt`) or JSON files
  from your machine. CSV-like files use delimiter detection for comma,
  semicolon, tab, and pipe separators. JSON files must be a top-level array of
  row objects or an object with at least one array-valued property; when more
  than one exists, CHIVE uses the first one in object-key order.
- CHIVE parses uploaded files in the browser. Data ingest uses a Web Worker so
  larger files do not block the main UI thread.
- Choose **Decimal separator** before selecting or dropping files. **Automatic**
  detects clear decimal or grouping patterns, but ambiguous dot values such as
  `6.000` and `7.045` default to `6` and `7.045`. If `1.000`, `1.234`, and `2.345`
  mean grouped integers, select **Comma (1.234,56)** to import them as `1000`,
  `1234`, and `2345`. An explicit choice applies to every file in that upload
  batch. Typed JSON numbers keep their values regardless of the choice.
- Files larger than 15 MB ask for confirmation before processing, and so do
  files with more than 2,400,000 cells (rows × columns), such as 200,000 rows
  with 12 columns. CHIVE keeps every row when you continue.

After a dataset loads, CHIVE shows the table preview, detected columns, and
column controls. Hide columns you do not want available to charts.

## Review Data

Use the preview and statistics views before building charts.

- The table preview shows the active dataset using the selected visible columns.
- Numeric summaries include distribution values such as minimum, maximum, mean,
  and median.
- Categorical summaries show missingness, distinct values, mode, and top values.
- Detected column types are `number`, `text`, or `date`; chart controls use
  those types to decide which columns are valid choices.

If a dataset needs to combine fields from two loaded datasets, use the join
builder and choose the join keys, join type, and output columns. A join that
would create more than 2,400,000 cells (rows × columns) asks for confirmation
first, and CHIVE keeps the complete result when you continue.
Each column keeps its source decimal format through joins and project saves.
For example, `1.000` imported with **Comma** still means 1000 if a join narrows
a mixed text column to numeric values, even when the other dataset uses **Dot**.
Projects saved before column formats were retained use automatic detection;
re-upload ambiguous files with the intended format before joining them.

## Build Charts

Open the chart view and select one chart type at a time. CHIVE supports bar,
scatter, 3D scatter, pie/donut, bubble, network, treemap, line, and TIN
charts.

- Choose the required columns first. If required data is missing, the chart area
  shows an empty-state message that names what to fix.
- Use the sidebar controls for aggregation, colors, labels, sorting, limits,
  axes, and chart-specific options.
- On Preview, Visualizations, and Panel, **Filters** names the active dataset
  and shows how many rows pass its rules. Choose **+ Add**, select a column,
  set up the rule, and choose **Apply**. Each row must match every rule,
  including rules on hidden columns.
- Adjust a range by moving either thumb. The table, the charts or the
  following panel charts on the current tab update as you drag. Release the
  thumb, or use the arrow keys, to apply and save the change. Check the
  categories you want to keep. **More values…**
  opens the searchable list. The gear edits a rule, including an exact numeric
  value, and **×** removes it. Collapsing the strip keeps the filter active.
- In a pinned visualization tooltip, **Show only this** selects one value
  for that column. The strip shows the change alongside your other rules.
- Chart edits affect the active dataset's current chart configuration. Charts
  already saved to the dashboard panel remain unchanged until you add them again.

For exact column requirements and chart-specific empty states, see
[Chart and data reference](chart-reference.md).

## Browser Settings

Use the settings button in the header to change preferences that apply to the
current browser and deployment URL.

- **General** contains the interface language.
- **Performance** includes [rendering limits](#rendering-limits) on the
  application page. The separate **TIN color rendering** preference is
  available on both pages. **Optimized** uses up to 128 surface color
  groups by default. **Full ramp** preserves each computed ramp color
  and can create more SVG paths, slowing down rendering and export.
- **Storage** reports how much browser storage the site uses and whether stored
  projects are protected from automatic eviction, and can ask the browser for
  that protection.
- **Data** clears the project stored in this browser after a confirmation. Your
  language and app settings are kept. Close other CHIVE tabs on the same site
  first: the browser will not delete the stored project while another tab has it
  open, and CHIVE reports that instead of clearing. This section is on the
  application page only.

Changes apply immediately. The TIN color preference survives reloads and remains
separate from saved project data, but clearing this site's browser data removes
it. It is not included in project imports, exports, or panel snapshots. See the
[TIN chart deep dive](../development/charts/tin.md#82-browser-local-rendering-mode-tradeoff)
for the implementation tradeoff and [Privacy and security](privacy-security.md)
for storage details.

### Rendering limits

In **Settings → Performance**, all four boxes start checked. Uncheck one
to remove its limit or select **Disable all limits**. Confirm the warning
to redraw the workspace and panel. Large charts can slow down the page,
exhaust memory or crash the tab. Cancel keeps the current limits.

| Limit | What happens when you turn it off |
|---|---|
| Scatter plot | Draw every eligible point after filtering and categorical pairing. Axes and regression already use the full valid set. |
| 3D scatter | Draw all points with valid X, Y and Z values. |
| Network graph | Draw the full graph without asking again about node or link counts. |
| TIN surface detail | Use the selected subdivision depth for smooth surfaces. Flat and constant-Z surfaces still need no subdivision. |

These changes last until you reload the page. Check a box again to
restore its limit immediately. When all four are off, **Enable all limits**
restores them together. Restoring a limit also clears earlier **Attempt full
render** approvals for that chart type. Filters, aggregation, Top N and TIN
color rendering keep their own settings.

## Build A Dashboard Panel

Add useful chart states to the dashboard panel when you want a composed output.

- Adding a chart snapshots the current filtered rows, every dataset column,
  the chart type, and the chart configuration.
- Arrange chart snapshots into panel blocks and slots.
- Change panel block templates, proportions, height, and borders from the panel
  controls.
- **Export SVG** downloads `panel-layout.svg` using the saved block templates
  and proportions. A three-column block exports with three charts side by side
  even when they wrap on screen. The download message names the file and gives
  the number of omitted charts when a slot has no SVG output, such as 3D scatter.

A newly placed chart shows **Follows filter** and draws its source dataset's
current rows. To compare two views, drop a chart into one slot and click
**Follows filter** to freeze it. Change the filter and drop the same saved
chart into a second slot. The first keeps its rows and the second follows
subsequent changes. Click **Frozen** to reconnect the first slot to the
current filter. Dropping the same chart back onto its own slot keeps its state.

On a panel with several sources, use the dataset list to select the dataset
named in the filter strip. Each chart follows its own source. Older placements
open as saved. A chart whose source is unavailable keeps its captured rows.
To update a saved chart's settings, add the newly configured chart from
Visualizations.

## Save, Import, And Export Projects

### View A Project On A Phone Or Tablet

Open CHIVE in the browser, choose **Project → Import project**, and select the
full `.chive.sqlite3` file you received. Import is available even in an empty
workspace. It replaces the current project after confirmation, just as on
desktop. The file-transfer workflow and project format are the same on every
screen size.

On narrow screens, **Controls** opens or closes the dataset or chart settings.
Use **Edit block** to reveal a dashboard block's layout, border, reorder, and
removal controls. Dashboards adapt to two columns on tablets and one on phones,
preserving the saved layout for wider screens. Rotate the device to give charts
more width. Data tables scroll within their preview.

Settings and filter dialogs fit the space above the phone keyboard. Scroll the
filter form to reach more rules; **Apply** and **Cancel** remain at the bottom
of the dialog. Increasing the browser's text size keeps these actions reachable.

Use **Expand chart** in a dashboard slot to inspect that chart in a larger view.
**Close** or Escape returns to the same dashboard position. Long titles wrap;
pie charts retain their full legend. Where the legend needs more space, scroll
inside the chart (or focus the scroll region and use the keyboard).

Tap a chart mark to keep its value tooltip open, then close it or tap outside
to dismiss it. For line charts, tap near a data point even when its marker is
hidden. Swipe with one finger to scroll; use two fingers to zoom or move pie
and network charts. The 3D scatter retains its existing inspection limitations; vertical
touch movement scrolls the page, while horizontal dragging rotates the plot.

### Project Files

CHIVE auto-saves browser work and can also transfer project files manually.

- Auto-save keeps work in browser storage for the current origin. Browser work
  saved by a newer version of CHIVE still opens in an older version, but that
  version does not auto-save over it, so settings it does not offer stay
  intact. Update CHIVE to keep working on it, or import a project or clear
  stored data to start over.
- Full project export downloads a `.chive.sqlite3` file containing datasets,
  chart snapshots, and panel layout.
- Work-only export downloads the same project format without dataset rows or
  saved chart row payloads. It is a row-free metadata and layout snapshot for
  external inspection or archival; CHIVE does not currently import it.
- Project import restores a full project file and replaces the current datasets
  and panel after confirmation.

Different deployment URLs and local development ports have separate browser
storage because browsers scope storage by origin.

For exact storage keys, payload contents, and trust boundaries, see
[Privacy and security](privacy-security.md).

## Known Limitations

- Project import currently accepts full project files. Work-only project files
  are export-only.
- CHIVE does not currently bundle a network sample dataset. Use the manual CSV example
  in [Chart and data reference](chart-reference.md#csv-examples-for-network-and-tin).
- Scatter date columns currently classify as categorical axes. See the
  [scatter chart deep dive](../development/charts/scatter.md#22-axis-types-numeric-vs-categorical)
  for the current axis behavior.
- TIN is a visualization tool for scattered points, not a GIS/DEM engine. It
  does not model CRS, projection, or uncertainty. See the
  [TIN chart deep dive](../development/charts/tin.md#known-limitations-and-non-claims).
- The optional Docker deployment keeps a documented CSP exception required by
  D3 CSV parsing. See [Docker deployment](../deployment/docker.md).

## Privacy Basics

CHIVE's default static deployments do not use a remote or server-side
application backend. Uploaded datasets are parsed, visualized, auto-saved,
imported, and exported in the browser.

The browser still must trust the static host serving CHIVE, the vendored runtime
JavaScript and fonts, the browser itself, installed extensions, and local device
policies. For sensitive or regulated datasets, self-host CHIVE from an
environment you control and review the trust model in
[Privacy and security](privacy-security.md).
