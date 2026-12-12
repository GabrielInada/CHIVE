/**
 * Bubble-chart controls: nesting-column resolution.
 *
 * Package-private helpers of the nesting levels in `customControls.js`, which
 * build the level selects with them and check each write against them. They
 * are documented `@internal`; JavaScript does not enforce module privacy.
 */

import { BUBBLE_CHART } from '../../../config/charts/definitions/bubble.js';
import { normalizeColumnNameList } from '../../../domain/datasets/columns.js';

/**
 * Resolve the effective nesting-column list for a bubble config: its
 * `nestingColumns` type-filtered, de-duplicated, optionally limited to visible
 * columns, and capped at the shared depth.
 *
 * @internal
 * @param {Object} config - The bubble chart config block.
 * @param {Set<string> | null} [allowed] - When set, keep only these column names.
 * @returns {string[]}
 */
export function resolveNestingColumnsFromConfig(config, allowed = null) {
	return normalizeColumnNameList(config.nestingColumns, { allowed, max: BUBBLE_CHART.maxNestingDepth });
}

/**
 * How many nesting-level selects to build at most. Flat mode is always a single
 * level. Grouped mode shows the filled levels plus one trailing empty select only
 * while another level can still be added, bounded by the shared depth cap and the
 * number of eligible columns.
 *
 * @internal
 * @param {Object} config - The bubble chart config block.
 * @param {Set<string> | null} [allowed] - When set, the eligible-column source for the capacity bound.
 * @returns {number}
 */
export function computeNestingControlCount(config, allowed = null) {
	const nestingColumns = resolveNestingColumnsFromConfig(config, allowed);
	if (config.nestingMode !== 'grouped') return BUBBLE_CHART.maxInitialNestingControlsVisible;
	const maximumSelectableDepth = allowed
		? Math.min(BUBBLE_CHART.maxNestingDepth, allowed.size)
		: BUBBLE_CHART.maxNestingDepth;
	const canAddLevel = nestingColumns.length < maximumSelectableDepth;
	return Math.max(
		BUBBLE_CHART.maxInitialNestingControlsVisible,
		nestingColumns.length + (canAddLevel ? 1 : 0),
	);
}
