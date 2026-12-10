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
 * Deep-merge `chartConfig` onto the defaults. User-set fields always
 * win; missing fields fall back to defaults. The merge is per-chart-type
 * (each `bar`, `scatter`, … block is independently shallow-merged), with
 * one nested case (`scatter.regression`) handled explicitly, and bubble's
 * `nestingColumns` forced to an array.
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
	const scatterConfig = nonArrayObjectOrEmpty(config.scatter);

	const merged = {
		...defaults,
		...config,
		globalFilter: pickGlobalFilter(config),
		bar: {
			...defaults.bar,
			...nonArrayObjectOrEmpty(config.bar),
		},
		scatter: {
			...defaults.scatter,
			...scatterConfig,
			regression: {
				...defaults.scatter.regression,
				...nonArrayObjectOrEmpty(scatterConfig.regression),
			},
		},
		network: {
			...defaults.network,
			...nonArrayObjectOrEmpty(config.network),
		},
		pie: {
			...defaults.pie,
			...nonArrayObjectOrEmpty(config.pie),
		},
		treemap: {
			...defaults.treemap,
			...nonArrayObjectOrEmpty(config.treemap),
		},
		bubble: (() => {
			const merged = { ...defaults.bubble, ...nonArrayObjectOrEmpty(config.bubble) };
			if (!Array.isArray(merged.nestingColumns)) merged.nestingColumns = [];
			return merged;
		})(),
		line: {
			...defaults.line,
			...nonArrayObjectOrEmpty(config.line),
		},
		tin: {
			...defaults.tin,
			...nonArrayObjectOrEmpty(config.tin),
		},
		scatter3d: {
			...defaults.scatter3d,
			...nonArrayObjectOrEmpty(config.scatter3d),
		},
	};

	for (const { key, allowedValues } of Object.values(CHART_DEFINITIONS)) {
		merged[key] = withAllowedValues(merged[key], allowedValues, defaults[key]);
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
