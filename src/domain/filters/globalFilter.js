/**
 * CHIVE dataset-wide global filter.
 *
 * Multi-rule filter pipeline applied BEFORE any per-chart filtering. Used
 * across panelController (when building chart snapshots), domain chart-config
 * canonicalization, and the global filter dialog component.
 *
 * Migrates legacy single-rule filters (pre-2.0) into the rules-array shape
 * on the fly via {@link normalizeGlobalFilter}, direct callers should
 * always run input through normalize before reading.
 *
 * @typedef {import('../../types.js').GlobalFilter} GlobalFilter
 * @typedef {import('../../types.js').GlobalFilterRule} GlobalFilterRule
 */

import {
	applyFilterRuleToRows,
	createDefaultFilterRule,
	normalizeFilterRule,
} from './filterRule.js';

/**
 * Create a fresh, empty global filter.
 *
 * @returns {GlobalFilter}
 */
export function createEmptyGlobalFilter() {
	return { rules: [], combine: 'AND' };
}

/** @private */
function ruleHasColumn(rule) {
	if (!rule || typeof rule !== 'object') return false;
	if (typeof rule.column !== 'string') return false;
	return rule.column.trim().length > 0;
}

/**
 * Coerce any input into the canonical {@link GlobalFilter} shape. Handles
 * three input shapes:
 *   1. The canonical `{ rules, combine }` (current).
 *   2. An object without a `rules` array, read as a legacy single-rule
 *      filter and promoted to a one-rule array when it names a column.
 *   3. Anything else, collapses to an empty filter.
 *
 * Rules without a column are filtered out; remaining rules are individually
 * normalized via {@link normalizeFilterRule}. Without `numericColumns`, every
 * rule comes back categorical with `include` and `exclude` arrays.
 *
 * @param {*} rawFilter
 * @param {string[]} [numericColumns=[]] - Columns to treat as numeric when normalizing rule modes.
 * @returns {GlobalFilter}
 */
export function normalizeGlobalFilter(rawFilter, numericColumns = []) {
	if (!rawFilter || typeof rawFilter !== 'object') {
		return createEmptyGlobalFilter();
	}

	// A legacy single-rule filter (pre-2.0) is itself the rule.
	const rules = Array.isArray(rawFilter.rules) ? rawFilter.rules : [rawFilter];
	const normalized = rules
		.filter(rule => ruleHasColumn(rule))
		.map(rule => normalizeFilterRule(rule, numericColumns));

	return {
		rules: normalized,
		combine: 'AND',
	};
}

/**
 * Whether `rawFilter` has any active rules after normalization.
 *
 * @param {*} rawFilter
 * @returns {boolean}
 */
export function isGlobalFilterActive(rawFilter) {
	const normalized = normalizeGlobalFilter(rawFilter);
	return normalized.rules.length > 0;
}

/**
 * Count the active rules in `rawFilter` after normalization. Used to drive
 * the tab badge in the filter button.
 *
 * @param {*} rawFilter
 * @returns {number}
 */
export function countGlobalFilterRules(rawFilter) {
	const normalized = normalizeGlobalFilter(rawFilter);
	return normalized.rules.length;
}

/**
 * Strip rules whose `column` is no longer present in `availableColumns`.
 * Called before applying a saved filter to a dataset that may have lost
 * columns (e.g. after a join). When ALL rules survive trimming OR NONE
 * survive AND none existed, returns an empty filter; otherwise returns
 * just the surviving rules.
 *
 * @param {*} rawFilter
 * @param {string[]} availableColumns
 * @returns {GlobalFilter}
 */
export function resolveGlobalFilterForColumns(rawFilter, availableColumns, numericColumns = []) {
	const normalized = normalizeGlobalFilter(rawFilter, numericColumns);
	if (!Array.isArray(availableColumns)) {
		return createEmptyGlobalFilter();
	}

	const safeRules = normalized.rules.filter(rule => availableColumns.includes(rule.column));

	if (safeRules.length === normalized.rules.length && safeRules.length === 0) {
		return createEmptyGlobalFilter();
	}

	return {
		rules: safeRules,
		combine: 'AND',
	};
}

/**
 * Apply every rule in `rawFilter` to `rows` in sequence (AND semantics).
 * Returns the input array unchanged when no rules are active. The pipeline
 * is row-monotonic, each rule narrows the surviving set, never expands it.
 *
 * @param {Array<Object<string, *>>} rows
 * @param {*} rawFilter
 * @param {string[]} [numericColumns=[]]
 * @returns {Array<Object<string, *>>}
 */
export function applyGlobalFilterRules(rows, rawFilter, numericColumns = []) {
	if (!Array.isArray(rows)) return [];
	const normalized = normalizeGlobalFilter(rawFilter, numericColumns);
	if (normalized.rules.length === 0) return rows;

	return normalized.rules.reduce((acc, rule) => {
		return applyFilterRuleToRows(acc, rule, numericColumns);
	}, rows);
}

/** Replace one rule in a resolved filter, or remove it by passing null. */
export function replaceFilterRule(filter, index, rule) {
	if (!filter.rules[index]) return filter;
	const rules = filter.rules.slice();
	if (rule) rules[index] = rule;
	else rules.splice(index, 1);
	return { ...filter, rules };
}

/** The persisted single-threshold operators both read the value field. */
export function setNumericRuleBounds(rule, { min, max }) {
	if (rule.operator === 'between') return { ...rule, min, max };
	if (rule.operator === 'gt') return { ...rule, value: min };
	if (rule.operator === 'lt') return { ...rule, value: max };
	return rule;
}

/** Match the same include/exclude precedence as the row predicate. */
export function getCategorySelection(rule) {
	const include = new Set(rule.include);
	const exclude = new Set(rule.exclude);
	return token => !exclude.has(token) && (include.has(token) || (include.size === 0 && exclude.size > 0));
}

/** Checking the last excluded value releases the rule. An empty inclusion selects no rows. */
export function setCategoryTokenChecked(rule, token, checked) {
	const include = new Set(rule.include);
	const exclude = new Set(rule.exclude);
	if (!include.size && exclude.size) {
		if (checked) exclude.delete(token);
		else exclude.add(token);
		return exclude.size ? { ...rule, exclude: [...exclude] } : null;
	}
	if (checked) {
		include.add(token);
		exclude.delete(token);
	} else {
		include.delete(token);
		if (!include.size) exclude.clear();
	}
	return { ...rule, include: [...include], exclude: [...exclude] };
}

/** Focus a tooltip category while retaining every rule on other columns. */
export function focusGlobalFilterOnToken(rawFilter, column, token) {
	const filter = Array.isArray(rawFilter?.rules) ? rawFilter : normalizeGlobalFilter(rawFilter);
	if (!ruleHasColumn({ column }) || typeof token !== 'string' || !token) return filter;
	const focused = { column, mode: 'categorical', include: [token], exclude: [] };
	const first = filter.rules.findIndex(rule => rule.column === column);
	const rules = filter.rules.filter(rule => rule.column !== column);
	rules.splice(first < 0 ? rules.length : first, 0, focused);
	return { rules, combine: 'AND' };
}

// The token helpers below normalize without numeric columns, so every rule
// they read is categorical with `include` and `exclude` arrays. Numeric
// columns never reach them; see `canFilterColumn` in globalFilterActions.js.

/**
 * Add a categorical `token` to the include set for `column`. Creates a new
 * rule when no rule exists for that column; otherwise updates
 * the existing rule. Also removes the same token from the exclude set,
 * since include + exclude on the same token would be contradictory.
 *
 * Used by chart tooltip "Add to filter" actions.
 *
 * @param {*} rawFilter
 * @param {string} column
 * @param {string} token
 * @returns {GlobalFilter}
 */
export function mergeIncludeTokenIntoFilter(rawFilter, column, token) {
	const normalized = normalizeGlobalFilter(rawFilter);
	if (typeof column !== 'string' || column.trim().length === 0) return normalized;
	if (typeof token !== 'string' || token.length === 0) return normalized;

	const idx = normalized.rules.findIndex(rule => rule.column === column);

	if (idx === -1) {
		normalized.rules.push({ column, mode: 'categorical', include: [token], exclude: [] });
		return normalized;
	}

	const rule = normalized.rules[idx];
	const { include, exclude } = rule;
	const nextExclude = exclude.filter(item => item !== token);
	if (include.includes(token)) {
		if (nextExclude.length === exclude.length) return normalized;
		normalized.rules[idx] = { ...rule, exclude: nextExclude };
		return normalized;
	}

	normalized.rules[idx] = { ...rule, include: [...include, token], exclude: nextExclude };
	return normalized;
}

/**
 * Symmetric counterpart to {@link mergeIncludeTokenIntoFilter}. Add `token`
 * to the exclude set; remove it from include if present.
 *
 * @param {*} rawFilter
 * @param {string} column
 * @param {string} token
 * @returns {GlobalFilter}
 */
export function excludeTokenFromFilter(rawFilter, column, token) {
	const normalized = normalizeGlobalFilter(rawFilter);
	if (typeof column !== 'string' || column.trim().length === 0) return normalized;
	if (typeof token !== 'string' || token.length === 0) return normalized;

	const idx = normalized.rules.findIndex(rule => rule.column === column);

	if (idx === -1) {
		normalized.rules.push({ column, mode: 'categorical', include: [], exclude: [token] });
		return normalized;
	}

	const rule = normalized.rules[idx];
	const { include, exclude } = rule;
	const nextInclude = include.filter(item => item !== token);
	if (exclude.includes(token)) {
		if (nextInclude.length === include.length) return normalized;
		normalized.rules[idx] = { ...rule, include: nextInclude };
		return normalized;
	}

	normalized.rules[idx] = { ...rule, include: nextInclude, exclude: [...exclude, token] };
	return normalized;
}

/**
 * Remove `token` from the include set on the matching categorical rule.
 * When the rule's include AND exclude sets both become empty, the rule
 * itself is dropped from the filter (since an empty active rule would
 * filter out all rows, see {@link applyFilterRuleToRows}).
 *
 * @param {*} rawFilter
 * @param {string} column
 * @param {string} token
 * @returns {GlobalFilter}
 */
export function removeIncludeTokenFromFilter(rawFilter, column, token) {
	const normalized = normalizeGlobalFilter(rawFilter);
	if (typeof column !== 'string' || column.trim().length === 0) return normalized;
	if (typeof token !== 'string' || token.length === 0) return normalized;

	const idx = normalized.rules.findIndex(rule => rule.column === column);
	if (idx === -1) return normalized;

	const rule = normalized.rules[idx];
	const { include, exclude } = rule;
	const nextInclude = include.filter(item => item !== token);

	if (nextInclude.length === include.length) return normalized;

	if (nextInclude.length === 0 && exclude.length === 0) {
		normalized.rules.splice(idx, 1);
		return normalized;
	}

	normalized.rules[idx] = { ...rule, include: nextInclude };
	return normalized;
}

/**
 * Symmetric counterpart to {@link removeIncludeTokenFromFilter}. Removes
 * `token` from the exclude set, and drops the rule when both sets become
 * empty.
 *
 * @param {*} rawFilter
 * @param {string} column
 * @param {string} token
 * @returns {GlobalFilter}
 */
export function removeExcludeTokenFromFilter(rawFilter, column, token) {
	const normalized = normalizeGlobalFilter(rawFilter);
	if (typeof column !== 'string' || column.trim().length === 0) return normalized;
	if (typeof token !== 'string' || token.length === 0) return normalized;

	const idx = normalized.rules.findIndex(rule => rule.column === column);
	if (idx === -1) return normalized;

	const rule = normalized.rules[idx];
	const { include, exclude } = rule;
	const nextExclude = exclude.filter(item => item !== token);

	if (nextExclude.length === exclude.length) return normalized;

	if (include.length === 0 && nextExclude.length === 0) {
		normalized.rules.splice(idx, 1);
		return normalized;
	}

	normalized.rules[idx] = { ...rule, exclude: nextExclude };
	return normalized;
}

/**
 * Returns true when "Show only this" would produce the same end state as
 * "Add to filter" for the given (column, token). Used by chart tooltips to
 * hide the redundant action when both buttons would do the same thing.
 *
 * Only the target column matters. Add edits its first rule, while focusing
 * replaces all rules on that column with a single inclusion.
 */
export function isShowOnlyThisRedundant(rawFilter, column, token) {
	if (typeof column !== 'string' || column.trim().length === 0) return false;
	if (typeof token !== 'string' || token.length === 0) return false;

	const normalized = normalizeGlobalFilter(rawFilter);
	const rules = normalized.rules.filter(rule => rule.column === column);
	if (rules.length === 0) return true;
	if (rules.length > 1) return false;

	const { include, exclude } = rules[0];
	return include.every(item => item === token) && exclude.every(item => item === token);
}

/**
 * Look up the current filter state of one (column, token) pair. Drives
 * the tristate UI for filter badges in chart tooltips.
 *
 * @param {*} rawFilter
 * @param {string} column
 * @param {string} token
 * @returns {'included' | 'excluded' | null} `null` when no rule matches the column, or when the token is not present in either set.
 */
export function getTokenFilterState(rawFilter, column, token) {
	if (typeof column !== 'string' || column.trim().length === 0) return null;
	if (typeof token !== 'string' || token.length === 0) return null;

	const normalized = normalizeGlobalFilter(rawFilter);
	const rule = normalized.rules.find(r => r.column === column);
	if (!rule) return null;

	const { include, exclude } = rule;
	if (exclude.includes(token)) return 'excluded';
	if (include.includes(token)) return 'included';
	return null;
}

/**
 * Re-export to keep downstream callers that pull a single-rule default
 * working without reaching into `filterRule.js` directly.
 */
export { createDefaultFilterRule };
