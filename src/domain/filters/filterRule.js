// @ts-check
/**
 * CHIVE single-rule filter primitives.
 *
 * Filter rules and the categorical option enumeration that powers the filter
 * dialog. {@link globalFilter} composes these into a multi-rule pipeline; the
 * building blocks here are deliberately scoped to one rule at a time.
 *
 * @typedef {import('../../types.js').GlobalFilterRule} GlobalFilterRule
 */

import { toFiniteNumber } from '../../utils/formatters.js';
import { categoryKey, describeCategory, MISSING_TOKEN } from '../datasets/cellValues.js';

/**
 * Maximum number of categorical options surfaced in the filter dialog at
 * one time. The dialog shows the top-N by count and exposes the rest via
 * search.
 *
 * @type {number}
 */
export const FILTER_CATEGORY_LIMIT = 50;

const NUMERIC_OPERATORS = new Set(['between', 'lt', 'gt', 'eq']);

/** Bounds and decimal precision of finite source cells, including hidden rows. */
export function getNumericFilterDomain(rows, column) {
	let min = Infinity;
	let max = -Infinity;
	let precision = 0;
	for (const row of rows) {
		const value = row?.[column];
		if (!Number.isFinite(value)) continue;
		min = Math.min(min, value);
		max = Math.max(max, value);
		if (Number.isInteger(value)) continue;
		// The round trip is exact for a value with at most `precision` decimals, so
		// only values that can raise the precision pay for the string conversion.
		const scale = 10 ** precision;
		if (Math.round(value * scale) / scale === value) continue;
		const [mantissa, exponent = 0] = String(value).split('e');
		const decimals = mantissa.split('.')[1]?.length || 0;
		precision = Math.max(precision, decimals - Number(exponent));
	}
	return min <= max ? { min, max, step: 10 ** -precision || Number.MIN_VALUE } : null;
}

/**
 * Build a fresh, empty filter rule. All callers that create a new
 * filter creation, including dialog open, "reset" button, and
 * normalization fallback, go
 * through this so the shape stays canonical.
 *
 * @returns {GlobalFilterRule & { exclude: string[], search: string, value: string, min: string, max: string }} Default rule with no column selected. A fresh draft holds its bounds as empty input text.
 */
export function createDefaultFilterRule() {
  return {
    column: null,
    mode: 'categorical',
    include: [],
    exclude: [],
    search: '',
    operator: 'between',
    min: '',
    max: '',
    value: '',
  };
}

/**
 * Filter token of a canonical cell, as include and exclude lists store it.
 * Missing cells share the missing bucket's token.
 *
 * @param {*} value - A canonical cell.
 * @returns {string}
 */
export function toCategoryToken(value) {
  return describeCategory(categoryKey(value)).token;
}

/**
 * Coerce a possibly-malformed filter rule into the canonical shape.
 * Unknown operators fall back to `'between'`; non-string columns collapse
 * to `null`; non-array `include`/`exclude` reset to `[]`. The `mode` field
 * is derived from `numericColumns`. Picking a column that's in the list
 * flips the rule to numeric mode.
 *
 * @param {Object | null | undefined} rawFilter - Possibly-partial filter; defaults applied for missing fields.
 * @param {string[]} [numericColumns=[]] - Column names that should be treated as numeric for mode detection.
 * @returns {GlobalFilterRule & { exclude: string[], search: string, value: number | string, min: number | string, max: number | string }} Bounds keep whatever form the input had.
 */
export function normalizeFilterRule(rawFilter, numericColumns = []) {
  const base = createDefaultFilterRule();
  const filter = rawFilter && typeof rawFilter === 'object' ? rawFilter : {};
  const column = typeof filter.column === 'string' && filter.column.trim().length > 0
    ? filter.column
    : null;
  const mode = column && numericColumns.includes(column)
    ? 'numeric'
    : 'categorical';
  const operator = NUMERIC_OPERATORS.has(filter.operator) ? filter.operator : 'between';

  return {
    ...base,
    ...filter,
    column,
    mode,
    include: Array.isArray(filter.include)
      ? Array.from(new Set(filter.include.map(item => String(item))))
      : [],
    exclude: Array.isArray(filter.exclude)
      ? Array.from(new Set(filter.exclude.map(item => String(item))))
      : [],
    search: typeof filter.search === 'string' ? filter.search : '',
    operator,
  };
}

/**
 * Enumerate the distinct categorical values present in `rows` for the
 * given column, sorted by descending count then by label. Used to render
 * the categorical filter dialog's option list.
 *
 * @param {Array<Object<string, *>>} rows - Source rows; non-arrays return empty result.
 * @param {string} columnName - Column to enumerate.
 * @param {{ search?: string, limit?: number, missingLabel?: string, retainedTokens?: string[] }} [options]
 * @returns {{ options: Array<{ token: string, label: string, count: number }>, matchingTokens: string[], matchingCategoryCount: number, hasMore: boolean }} `options` is the visible (post-`limit`) list; `matchingTokens` and `matchingCategoryCount` cover every category that matches `search`, past the limit.
 */
export function getCategoricalFilterOptions(rows, columnName, options = {}) {
  const {
    search = '',
    limit = FILTER_CATEGORY_LIMIT,
    missingLabel = '(missing)',
    retainedTokens = [],
  } = options;

  if (!Array.isArray(rows) || !columnName) {
    return { options: [], matchingTokens: [], matchingCategoryCount: 0, hasMore: false };
  }

  const counts = new Map();
  rows.forEach(row => {
    const key = categoryKey(row?.[columnName]);
    counts.set(key, (counts.get(key) || 0) + 1);
  });

  const normalizedSearch = String(search).trim().toLowerCase();
  const categories = Array.from(counts, ([key, count]) => {
    const { token, label } = describeCategory(key, { missingLabel });
    return { token, label, count };
  });
  const known = new Set(categories.map(item => item.token));
  for (const token of retainedTokens) {
    if (known.has(token)) continue;
    known.add(token);
    categories.push({ token, label: token === MISSING_TOKEN ? missingLabel : token.replace(/^v:/, ''), count: 0 });
  }
  const matchingOptions = categories
    .filter(item => normalizedSearch.length === 0 || item.label.toLowerCase().includes(normalizedSearch))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.label.localeCompare(b.label);
    });

  const visibleOptions = matchingOptions.slice(0, Math.max(0, Number(limit) || FILTER_CATEGORY_LIMIT));

  return {
    options: visibleOptions,
    matchingTokens: matchingOptions.map(item => item.token),
    matchingCategoryCount: matchingOptions.length,
    hasMore: matchingOptions.length > visibleOptions.length,
  };
}

/**
 * A bound the user typed into a numeric rule, or `null` when it does not parse.
 *
 * @private
 */
function parseNumericValue(value) {
  const parsed = toFiniteNumber(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * The number in a canonical number cell, or `null` when the cell is missing.
 *
 * @private
 */
function cellNumber(row, column) {
  const value = row?.[column];
  return typeof value === 'number' ? value : null;
}

/**
 * Apply one rule to `rows`. Returns the input unchanged when the rule has
 * no column or when its parameters do not resolve to a usable predicate
 * (e.g. numeric mode with non-parseable bounds).
 *
 * Note: for categorical mode, an active rule with neither include nor
 * exclude tokens returns `[]`: the user picked a column but no values,
 * so nothing matches. This is intentional UX; do not "fix" it without
 * checking call sites.
 *
 * @param {Array<Object<string, *>>} rows
 * @param {Object | null | undefined} rawFilter - Coerced via {@link normalizeFilterRule} internally.
 * @param {string[]} [numericColumns=[]]
 * @returns {Array<Object<string, *>>} Filtered rows (a new array).
 */
export function applyFilterRuleToRows(rows, rawFilter, numericColumns = []) {
  if (!Array.isArray(rows)) return [];

  const filter = normalizeFilterRule(rawFilter, numericColumns);
  if (!filter.column) return rows;

  if (filter.mode === 'numeric') {
    if (!NUMERIC_OPERATORS.has(filter.operator)) return rows;

    if (filter.operator === 'between') {
      const min = parseNumericValue(filter.min);
      const max = parseNumericValue(filter.max);
      if (min === null || max === null) return rows;
      const low = Math.min(min, max);
      const high = Math.max(min, max);
      return rows.filter(row => {
        const value = cellNumber(row, filter.column);
        return value !== null && value >= low && value <= high;
      });
    }

    const target = parseNumericValue(filter.value);
    if (target === null) return rows;

    if (filter.operator === 'lt') {
      return rows.filter(row => {
        const value = cellNumber(row, filter.column);
        return value !== null && value < target;
      });
    }

    if (filter.operator === 'gt') {
      return rows.filter(row => {
        const value = cellNumber(row, filter.column);
        return value !== null && value > target;
      });
    }

    return rows.filter(row => {
      const value = cellNumber(row, filter.column);
      return value !== null && value === target;
    });
  }

  const includeSet = new Set(filter.include.map(value => String(value)));
  const excludeSet = new Set(filter.exclude.map(value => String(value)));

  if (includeSet.size === 0 && excludeSet.size === 0) return [];

  if (includeSet.size === 0) {
    return rows.filter(row => !excludeSet.has(toCategoryToken(row?.[filter.column])));
  }

  return rows.filter(row => {
    const token = toCategoryToken(row?.[filter.column]);
    if (!includeSet.has(token)) return false;
    if (excludeSet.has(token)) return false;
    return true;
  });
}
