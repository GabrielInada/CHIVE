// @ts-check
/**
 * CHIVE chart-configuration product rules.
 *
 * Owns deep merge with static defaults, malformed-block hardening, the
 * enumerated-value check against each chart's definition, and column-aware
 * stale-filter trimming. Older saved shapes are migrated by version before
 * they reach this module, in `chartConfigMigrations.js`. This module is pure
 * and DOM-free; the default data itself lives in config/charts/definitions/.
 *
 * @typedef {import('../../types.js').ChartConfig} ChartConfig
 */

import { createDefaultChartConfig } from '../../config/charts/defaults.js';
import { CHART_DEFINITIONS } from '../../config/charts/definitions.js';
import { normalizeGlobalFilter, createEmptyGlobalFilter, resolveGlobalFilterForColumns } from '../filters/globalFilter.js';

/**
 * Return `value` when it is a non-array object, otherwise an empty object.
 * Keeps malformed input (string/array/number/null) from spreading stray keys
 * into a merged config.
 *
 * @private
 * @param {*} value
 * @returns {Object}
 */
function nonArrayObjectOrEmpty(value) {
	return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

/**
 * Pull the global filter out of a saved config, normalizing its shape.
 *
 * @private
 * @param {*} config
 * @returns {import('../../types.js').GlobalFilter}
 */
function pickGlobalFilter(config) {
	if (!config || typeof config !== 'object') {
		return createEmptyGlobalFilter();
	}
	return normalizeGlobalFilter(config.globalFilter);
}

/**
 * Return `block` with each enumerated setting whose value the chart does not
 * offer replaced by the chart's default. A key that maps to an object instead
 * of a list names a nested block, such as scatter's `regression`, checked the
 * same way. Returns `block` itself when every value is offered.
 *
 * @private
 * @param {Object} block - A merged chart block.
 * @param {Object<string, ReadonlyArray<*> | Object>} allowedValues - Config key to the values the chart offers, from its definition.
 * @param {Object} defaultBlock - The chart's default block.
 * @returns {Object}
 */
function withAllowedValues(block, allowedValues, defaultBlock) {
	const replaced = Object.entries(allowedValues).flatMap(([key, allowed]) => {
		if (!Array.isArray(allowed)) {
			const nested = withAllowedValues(block[key], allowed, defaultBlock[key]);
			return nested === block[key] ? [] : [[key, nested]];
		}
		return allowed.includes(block[key]) ? [] : [[key, defaultBlock[key]]];
	});
	return replaced.length === 0 ? block : { ...block, ...Object.fromEntries(replaced) };
}

/**
 * Merge a scatter block's nested `regression` settings onto their defaults,
 * so a partial or malformed `regression` keeps the fields it lacks.
 *
 * @private
 * @param {Object} block - A scatter block already merged onto its defaults.
 * @param {Object} defaultBlock - The scatter default block.
 * @returns {Object}
 */
function mergeScatterRegression(block, defaultBlock) {
	return {
		...block,
		regression: { ...defaultBlock.regression, ...nonArrayObjectOrEmpty(block.regression) },
	};
}

/**
 * Force a bubble block's `nestingColumns` to a list.
 *
 * @private
 * @param {Object} block - A bubble block already merged onto its defaults.
 * @returns {Object}
 */
function withNestingColumnsList(block) {
	return Array.isArray(block.nestingColumns) ? block : { ...block, nestingColumns: [] };
}

/**
 * Per-type normalization that a shallow merge cannot express. Chart types
 * not listed here need only the shallow merge. These steps fix the shape of
 * current-version data; they are not migrations.
 *
 * @private
 * @type {Readonly<Partial<Record<import('../../types.js').ChartTypeKey, (block: Object, defaultBlock: Object) => Object>>>}
 */
const BLOCK_NORMALIZERS = Object.freeze({
	scatter: mergeScatterRegression,
	bubble: withNestingColumnsList,
});

/**
 * Deep-merge `chartConfig` onto the defaults. User-set fields always
 * win; missing fields fall back to defaults. The merge runs once per chart
 * definition: each `bar`, `scatter`, … block is shallow-merged onto its
 * defaults, and a malformed block falls back to them. A few types then need
 * a named normalization step (`scatter.regression` merged as a nested block,
 * bubble's `nestingColumns` forced to a list).
 *
 * Older saved shapes are not recognized here: loading migrates them by their
 * version stamp first, in `chartConfigMigrations.js`.
 *
 * Each block's enumerated settings, the keys of its chart definition's
 * `allowedValues`, then hold only values the chart offers: any other value
 * becomes the chart's default. The check runs here, not only in
 * {@link canonicalizeChartConfig}, so Panel rehydration, which merges a saved
 * chart's block without canonicalizing a whole config, reads the same values
 * as stored dataset config. Render and Panel captures read the stored config
 * as it is.
 *
 * @param {*} chartConfig - Saved (possibly partial) chart config, or `null`/`undefined`.
 * @returns {ChartConfig} Merged, fully-populated config.
 */
export function mergeChartConfigWithDefaults(chartConfig) {
	const defaults = createDefaultChartConfig();
	// Guard against non-object input: a string/array/number would otherwise spread
	// into stray index keys instead of being treated as "no saved config". The same
	// guard runs per chart block below, so a malformed block also falls back to
	// defaults wherever this function is called (canonicalization, Panel rehydration).
	const config = nonArrayObjectOrEmpty(chartConfig);

	// Key order comes from spreading `defaults` first; the loop below only
	// reassigns keys that already exist, so it does not reorder them.
	const merged = {
		...defaults,
		...config,
		globalFilter: pickGlobalFilter(config),
	};

	for (const { key, allowedValues } of Object.values(CHART_DEFINITIONS)) {
		const block = { ...defaults[key], ...nonArrayObjectOrEmpty(config[key]) };
		const normalizeBlock = BLOCK_NORMALIZERS[key];
		const normalized = normalizeBlock ? normalizeBlock(block, defaults[key]) : block;
		merged[key] = withAllowedValues(normalized, allowedValues, defaults[key]);
	}
	return merged;
}

/**
 * Bring a (possibly-partial) current-version chart config to its canonical
 * shape: default-filled via {@link mergeChartConfigWithDefaults}, then stale
 * global-filter rules trimmed against `columnNames`. Pure and idempotent.
 * "Canonical" here means object/default shape, the enumerated settings each
 * chart definition lists in `allowedValues`, and stale-column filter cleanup;
 * it does not validate other scalar values and does not strip unknown
 * top-level keys.
 *
 * @param {*} chartConfig - Saved (possibly partial/malformed) chart config.
 * @param {string[]} [columnNames] - Dataset column names. Omit when column context is not trustworthy: filter rules are then kept (shape-normalized) rather than trimmed, since `resolveGlobalFilterForColumns` would treat a non-array as "no columns" and drop them all.
 * @returns {ChartConfig} Canonical config.
 */
export function canonicalizeChartConfig(chartConfig, columnNames) {
	const merged = mergeChartConfigWithDefaults(chartConfig);
	if (!Array.isArray(columnNames)) return merged;
	return {
		...merged,
		globalFilter: resolveGlobalFilterForColumns(merged.globalFilter, columnNames),
	};
}
