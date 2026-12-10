/**
 * Stored-snapshot validation and normalization.
 *
 * Turns a raw backend snapshot into the shape appState expects: drops
 * untrustworthy dataset records, sanitizes their selected columns, migrates
 * dataset and Panel capture chart configs by version, sanitizes and
 * canonicalizes dataset chart config, canonicalizes the cells of their rows
 * and of panel captures,
 * resolves the active index, normalizes the panel envelope, and runs the
 * caller-supplied `transformPanel`. Panel chart/block records are not
 * generally validated here. Not side-effect-free: it invokes that callback and
 * emits `console.warn` when it discards malformed dataset records.
 * Internal to the services/persistence.js facade.
 */

import { normalizeColumnNameList } from '../../domain/datasets/columns.js';
import { canonicalizeRows } from '../../domain/datasets/cellValues.js';
import { BUBBLE_CHART } from '../../config/charts/definitions/bubble.js';
import { DATASET_TAB_NAMES } from '../../config/datasetWorkspace.js';
import { STATS_CATEGORICAL_VERSION, STATS_NUMERIC_VERSION } from '../../config/statistics.js';
import { canonicalizeChartConfig } from '../../domain/charts/chartConfig.js';
import {
	isNewerChartConfigVersion,
	migrateChartConfig,
	migrateChartConfigBlock,
} from '../../domain/charts/chartConfigMigrations.js';
import { mapPlacementPayloads } from './placementPayloads.js';

/**
 * @internal
 * @param {*} value
 * @returns {boolean}
 */
export function isNonArrayObject(value) {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Bound the bubble chart's nesting depth at hydrate/import, the only place with
// declared-column context. An attacker-/corruption-controlled persisted config
// could carry an unbounded `nestingColumns`, which feeds quadratic control and
// renderer work; clamp it to declared, non-category columns capped at the shared
// maximum.
function sanitizeBubbleConfig(bubbleConfig, declaredColumnNames) {
	const allowed = new Set(
		normalizeColumnNameList(declaredColumnNames, { max: Infinity }).filter(name => name !== bubbleConfig.category),
	);
	return {
		...bubbleConfig,
		nestingColumns: normalizeColumnNameList(
			bubbleConfig.nestingColumns,
			{ allowed, max: BUBBLE_CHART.maxNestingDepth },
		),
	};
}

// Preserve supported activeTab values; chart-spec entries must be non-array
// objects because renderers read their sub-keys. The bubble block is additionally
// depth-bounded against the record's declared columns. validateDatasetRecord then
// runs canonicalizeChartConfig on the result to fill defaults and trim stale
// global-filter rules, so restored configs are canonical before render.
function sanitizeChartConfig(chartConfig, declaredColumnNames) {
	if (!isNonArrayObject(chartConfig)) return {};
	const sanitized = {};
	for (const [chartKey, chartTypeConfig] of Object.entries(chartConfig)) {
		if (chartKey === 'activeTab') {
			if (DATASET_TAB_NAMES.includes(chartTypeConfig)) sanitized.activeTab = chartTypeConfig;
		} else if (isNonArrayObject(chartTypeConfig)) {
			sanitized[chartKey] = chartKey === 'bubble'
				? sanitizeBubbleConfig(chartTypeConfig, declaredColumnNames)
				: chartTypeConfig;
		}
	}
	return sanitized;
}

// Cached stats are only trustworthy when they were produced by the current
// statistics implementation. An older numeric blob may carry a string `min` or
// a zero-skewed `mean` from when blank cells were counted, and an older
// categorical blob may use legacy fraction fields or date keys the canonical
// cells no longer match.
// Drop each stale part and let statsView recompute it.
function withValidStats(precomputedStats) {
	if (!isNonArrayObject(precomputedStats)) return precomputedStats;
	const numericValid = precomputedStats.numericVersion === STATS_NUMERIC_VERSION;
	const categoricalValid = precomputedStats.categoricalVersion === STATS_CATEGORICAL_VERSION;
	if (numericValid && categoricalValid) return precomputedStats;
	const kept = { ...precomputedStats };
	if (!numericValid) delete kept.numeric;
	if (!categoricalValid) delete kept.categorical;
	return kept;
}

// Drop records the renderers can't trust. Returns a sanitized copy with
// canonical rows and a current-version chart config, or null when the record is
// unrecoverable.
function validateDatasetRecord(record, { formatVersion, chartConfigVersion }) {
	if (!isNonArrayObject(record)) return null;
	if (!record.id) return null;
	if (typeof record.name !== 'string') return null;
	if (!Array.isArray(record.rows)) return null;
	if (!Array.isArray(record.columns)) return null;
	const columnsOk = record.columns.every(
		column => isNonArrayObject(column) && typeof column.name === 'string' && typeof column.type === 'string'
	);
	if (!columnsOk) return null;
	const declaredColumnNames = record.columns.map(column => column.name);
	const sanitizedChartConfig = sanitizeChartConfig(
		migrateChartConfig(record.chartConfig, chartConfigVersion),
		declaredColumnNames,
	);
	const validated = {
		...record,
		rows: canonicalizeRows(record.rows, record.columns, { formatVersion }),
		selectedColumns: normalizeColumnNameList(record.selectedColumns, {
			allowed: new Set(declaredColumnNames),
			max: Infinity,
		}),
		chartConfig: canonicalizeChartConfig(sanitizedChartConfig, declaredColumnNames),
	};
	// Assign in place rather than in the literal, so a record without the key
	// does not gain an explicit `precomputedStats: undefined`.
	if ('precomputedStats' in validated) {
		validated.precomputedStats = withValidStats(validated.precomputedStats);
	}
	return validated;
}

// A Panel chart captures one chart's config block, migrated like a dataset's
// whole config. This runs here rather than in transformPanel because the legacy
// IndexedDB import passes none, and its result is saved under the current stamp.
function withMigratedCaptureConfig(chart, chartConfigVersion) {
	if (!isNonArrayObject(chart) || !isNonArrayObject(chart.config)) return chart;
	const config = migrateChartConfigBlock(chart.type, chart.config, chartConfigVersion);
	return config === chart.config ? chart : { ...chart, config };
}

// A panel capture holds dataset rows, so its cells are canonicalized like a
// dataset's, for the same reason as above.
function withCanonicalCapture(chart, formatVersion) {
	if (!isNonArrayObject(chart) || !Array.isArray(chart.dataSnapshot) || !Array.isArray(chart.columnsSnapshot)) {
		return chart;
	}
	const columns = chart.columnsSnapshot.filter(
		column => isNonArrayObject(column) && typeof column.name === 'string' && typeof column.type === 'string'
	);
	const dataSnapshot = canonicalizeRows(chart.dataSnapshot, columns, { formatVersion });
	return dataSnapshot === chart.dataSnapshot ? chart : { ...chart, dataSnapshot };
}

function normalizePanel(panelRecord, transformPanel, { formatVersion, chartConfigVersion }) {
	if (!panelRecord) return null;
	if (!isNonArrayObject(panelRecord)) return null;
	let panel = { ...panelRecord };
	delete panel.key;
	delete panel.activeDatasetId;
	if (Array.isArray(panel.charts)) {
		panel.charts = panel.charts.map(chart => withCanonicalCapture(
			withMigratedCaptureConfig(chart, chartConfigVersion),
			formatVersion,
		));
	}
	if (Array.isArray(panel.blocks)) {
		panel.blocks = mapPlacementPayloads(panel.blocks, placement => withCanonicalCapture(placement, formatVersion));
	}
	if (typeof transformPanel === 'function') {
		try {
			panel = transformPanel(panel) || panel;
		} catch (err) {
			console.warn('[chive:persist] transformPanel failed; using raw record:', err);
		}
	}
	return panel;
}

/**
 * @internal
 * @param {Object | null | undefined} storedSnapshot - A backend read. Its `cellFormatVersion` is absent or `null` when the cells predate canonical cells, and its `chartConfigVersion` when the chart configs predate versioning.
 * @param {{ transformPanel?: (panel: Object) => Object }} [options]
 * @returns {{ data: { datasets: Array, activeIndex: number }, panel: Object | null }}
 */
export function normalizeStoredSnapshot(storedSnapshot, { transformPanel } = {}) {
	const versions = {
		formatVersion: storedSnapshot?.cellFormatVersion,
		chartConfigVersion: storedSnapshot?.chartConfigVersion,
	};
	if (isNewerChartConfigVersion(versions.chartConfigVersion)) {
		console.warn(`[chive:persist] chart configs were saved by a newer CHIVE (version ${versions.chartConfigVersion}); settings this version does not offer fall back to defaults`);
	}
	const rawDatasets = Array.isArray(storedSnapshot?.data?.datasets)
		? storedSnapshot.data.datasets
		: [];
	const rawCount = rawDatasets.length;
	const datasets = rawDatasets.map(record => validateDatasetRecord(record, versions)).filter(Boolean);
	if (datasets.length < rawCount) {
		console.warn(`[chive:persist] dropped ${rawCount - datasets.length} malformed dataset record(s) at hydrate`);
	}

	const activeId = storedSnapshot?.data?.activeDatasetId || null;
	const activeIndex = activeId
		? datasets.findIndex(dataset => dataset.id === activeId)
		: -1;

	return {
		data: {
			datasets,
			activeIndex,
		},
		panel: normalizePanel(storedSnapshot?.panel, transformPanel, versions),
	};
}

/**
 * @internal
 * @param {Object} snapshot
 * @param {Object | null} ui
 * @returns {boolean}
 */
export function hasHydratableState(snapshot, ui) {
	return Boolean(
		snapshot?.data?.datasets?.length
		|| snapshot?.panel
		|| ui
	);
}

/**
 * @internal
 * @param {Object} storedSnapshot
 * @returns {boolean}
 */
export function hasWorkOnlyDatasets(storedSnapshot) {
	const rawDatasets = Array.isArray(storedSnapshot?.data?.datasets)
		? storedSnapshot.data.datasets
		: [];
	return rawDatasets.some(dataset => dataset && dataset.rows === null);
}

/**
 * @internal
 * @returns {Object} A fresh empty panel snapshot.
 */
export function createEmptyPanelSnapshot() {
	return {
		charts: [],
		slots: {},
		layout: 'template-2col',
		blocks: [],
		nextBlockId: 1,
		nextChartId: 0,
	};
}
