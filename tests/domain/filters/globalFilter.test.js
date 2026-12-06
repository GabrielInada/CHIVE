import { describe, expect, it } from 'vitest';
import {
	applyGlobalFilterRules,
	countGlobalFilterRules,
	createEmptyGlobalFilter,
	excludeTokenFromFilter,
	focusGlobalFilterOnToken,
	getCategorySelection,
	getTokenFilterState,
	isGlobalFilterActive,
	isShowOnlyThisRedundant,
	mergeIncludeTokenIntoFilter,
	normalizeGlobalFilter,
	removeExcludeTokenFromFilter,
	removeIncludeTokenFromFilter,
	resolveGlobalFilterForColumns,
	replaceFilterRule,
	setCategoryTokenChecked,
	setNumericRuleBounds,
} from '../../../src/domain/filters/globalFilter.js';
import { getCategoricalFilterOptions } from '../../../src/domain/filters/filterRule.js';
import { MISSING_TOKEN } from '../../../src/domain/datasets/cellValues.js';

describe('globalFilter', () => {
	describe('createEmptyGlobalFilter', () => {
		it('returns an empty rules array and AND combine', () => {
			const empty = createEmptyGlobalFilter();
			expect(empty.rules).toEqual([]);
			expect(empty.combine).toBe('AND');
		});
	});

	describe('focusGlobalFilterOnToken without existing rules', () => {
		it('creates a one-rule categorical filter for the supplied column and token', () => {
			for (const start of [undefined, createEmptyGlobalFilter()]) {
				const filter = focusGlobalFilterOnToken(start, 'region', 'v:North');
				expect(filter.combine).toBe('AND');
				expect(filter.rules).toEqual([
					{ column: 'region', mode: 'categorical', include: ['v:North'], exclude: [] },
				]);
			}
		});

		it('leaves the filter unchanged when the column or token is invalid', () => {
			expect(focusGlobalFilterOnToken(createEmptyGlobalFilter(), '', 'v:North').rules).toEqual([]);
			expect(focusGlobalFilterOnToken(createEmptyGlobalFilter(), 'region', '').rules).toEqual([]);
		});
	});

	describe('normalizeGlobalFilter', () => {
		it('drops rule entries that are not objects', () => {
			const normalized = normalizeGlobalFilter({ rules: [null, 'region', 7, { column: 'region', include: ['v:N'] }] });
			expect(normalized.rules).toHaveLength(1);
			expect(normalized.rules[0].column).toBe('region');
		});

		it('keeps a token stored in both include and exclude', () => {
			// Dedupe runs within each set, not across them, so persisted data can
			// carry both. The token helpers below resolve it.
			const normalized = normalizeGlobalFilter({ rules: [{ column: 'region', include: ['v:N'], exclude: ['v:N'] }] });
			expect(normalized.rules[0].include).toEqual(['v:N']);
			expect(normalized.rules[0].exclude).toEqual(['v:N']);
		});

		it('treats a rules field that is not an array as no rules', () => {
			expect(normalizeGlobalFilter({ rules: 'region', combine: 'OR' })).toEqual({ rules: [], combine: 'AND' });
		});

		it('returns empty for null/undefined', () => {
			expect(normalizeGlobalFilter(null).rules).toEqual([]);
			expect(normalizeGlobalFilter(undefined).rules).toEqual([]);
		});

		it('migrates legacy single-filter object to a one-rule array', () => {
			const legacy = { column: 'region', mode: 'categorical', include: ['v:N'] };
			const normalized = normalizeGlobalFilter(legacy);
			expect(normalized.rules).toHaveLength(1);
			expect(normalized.rules[0].column).toBe('region');
			expect(normalized.rules[0].include).toEqual(['v:N']);
		});

		it('migrates legacy filter without column to empty rules', () => {
			const legacy = { column: '', include: [] };
			expect(normalizeGlobalFilter(legacy).rules).toEqual([]);
		});

		it('drops rules that lack a column', () => {
			const raw = { rules: [{ column: 'age' }, { column: '' }, { column: null }] };
			const normalized = normalizeGlobalFilter(raw, ['age']);
			expect(normalized.rules).toHaveLength(1);
			expect(normalized.rules[0].column).toBe('age');
		});

		it('normalizes mode per rule against numeric columns', () => {
			const raw = { rules: [{ column: 'age' }, { column: 'region' }] };
			const normalized = normalizeGlobalFilter(raw, ['age']);
			expect(normalized.rules[0].mode).toBe('numeric');
			expect(normalized.rules[1].mode).toBe('categorical');
		});
	});

	it('focuses one column in place, replacing repeated or exclude-only rules and preserving other columns', () => {
		const age = { column: 'age', mode: 'numeric', operator: 'gt', value: '20' };
		const first = { column: 'region', include: [], exclude: ['v:A'] };
		const second = { column: 'region', include: ['v:B'], exclude: [] };
		const filter = { rules: [first, age, second], combine: 'AND' };
		const next = focusGlobalFilterOnToken(filter, 'region', 'v:C');
		expect(next.rules).toEqual([{ column: 'region', mode: 'categorical', include: ['v:C'], exclude: [] }, age]);
		expect(next.rules[1]).toBe(age);
		expect(filter.rules).toEqual([first, age, second]);
		expect(focusGlobalFilterOnToken(next, 'city', 'v:A').rules[2].column).toBe('city');
		expect(focusGlobalFilterOnToken(first, 'city', 'v:A').rules).toHaveLength(2);
		expect(isShowOnlyThisRedundant(filter, 'region', 'v:C')).toBe(false);
	});

	it('edits the indexed numeric rule using each operator’s persisted fields', () => {
		const gt = { column: 'age', operator: 'gt', value: '10' };
		const between = { column: 'age', operator: 'between', min: '5', max: '50' };
		const filter = { rules: [gt, between], combine: 'AND' };
		const bounds = { min: '12', max: '40' };
		expect(replaceFilterRule(filter, 1, setNumericRuleBounds(between, bounds)).rules)
			.toEqual([gt, { ...between, ...bounds }]);
		expect(setNumericRuleBounds(gt, bounds).value).toBe('12');
		expect(setNumericRuleBounds({ operator: 'lt' }, bounds).value).toBe('40');
		expect(setNumericRuleBounds({ operator: 'eq', value: '3' }, bounds)).toEqual({ operator: 'eq', value: '3' });
		expect(replaceFilterRule(filter, 0, null).rules).toEqual([between]);
		expect(replaceFilterRule(filter, 5, null)).toBe(filter);
		expect(between.min).toBe('5');
	});

	it('edits effective checkbox membership for include, exclude-only and mixed rules', () => {
		const rule = { column: 'region', include: [], exclude: ['v:A'] };
		expect(getCategorySelection(rule)('v:A')).toBe(false);
		expect(getCategorySelection(rule)('v:B')).toBe(true);
		const narrowed = setCategoryTokenChecked(rule, 'v:B', false);
		expect(narrowed).toEqual({ ...rule, exclude: ['v:A', 'v:B'] });
		expect(setCategoryTokenChecked(narrowed, 'v:B', true)).toEqual(rule);
		expect(setCategoryTokenChecked(rule, 'v:A', true)).toBeNull();
		const mixed = { ...rule, include: ['v:A', 'v:B'] };
		expect(getCategorySelection(mixed)('v:A')).toBe(false);
		expect(setCategoryTokenChecked(mixed, 'v:A', true)).toEqual({ ...mixed, exclude: [] });
		const empty = setCategoryTokenChecked({ ...rule, include: ['v:B'] }, 'v:B', false);
		expect(empty).toMatchObject({ include: [], exclude: [] });
		expect(getCategorySelection(empty)('v:B')).toBe(false);
	});

	describe('isGlobalFilterActive', () => {
		it('returns false when rules is empty', () => {
			expect(isGlobalFilterActive(null)).toBe(false);
			expect(isGlobalFilterActive({ rules: [] })).toBe(false);
		});

		it('returns true when any rule has a column', () => {
			expect(isGlobalFilterActive({ rules: [{ column: 'age' }] })).toBe(true);
		});

		it('recognizes a legacy single-filter as active', () => {
			expect(isGlobalFilterActive({ column: 'region', include: ['v:x'] })).toBe(true);
		});
	});

	describe('countGlobalFilterRules', () => {
		it('counts rules after normalization', () => {
			expect(countGlobalFilterRules({ rules: [{ column: 'a' }, { column: '' }] })).toBe(1);
			expect(countGlobalFilterRules({ column: 'region' })).toBe(1);
			expect(countGlobalFilterRules(null)).toBe(0);
		});
	});

	describe('resolveGlobalFilterForColumns', () => {
		it('returns an empty filter when the column list is not an array', () => {
			const filter = { rules: [{ column: 'region', mode: 'categorical', include: ['v:N'] }] };
			expect(resolveGlobalFilterForColumns(filter, undefined)).toEqual(createEmptyGlobalFilter());
		});

		it('drops rules whose column no longer exists', () => {
			const raw = { rules: [{ column: 'age' }, { column: 'gone' }] };
			const resolved = resolveGlobalFilterForColumns(raw, ['age']);
			expect(resolved.rules).toHaveLength(1);
			expect(resolved.rules[0].column).toBe('age');
		});

		it('returns an empty filter when nothing is left', () => {
			const raw = { rules: [{ column: 'gone' }] };
			const resolved = resolveGlobalFilterForColumns(raw, ['age']);
			expect(resolved.rules).toEqual([]);
		});

		it('accepts legacy single-filter input and resolves safely', () => {
			const legacy = { column: 'region', mode: 'categorical', include: ['v:N'] };
			const resolved = resolveGlobalFilterForColumns(legacy, ['region']);
			expect(resolved.rules).toHaveLength(1);
			expect(resolved.rules[0].column).toBe('region');
		});
	});

	describe('applyGlobalFilterRules', () => {
		it('returns an empty array when rows is not an array', () => {
			const filter = { rules: [{ column: 'region', mode: 'categorical', include: ['v:N'] }] };
			expect(applyGlobalFilterRules(null, filter)).toEqual([]);
		});

		const rows = [
			{ region: 'North', age: 18 },
			{ region: 'North', age: 30 },
			{ region: 'South', age: 45 },
			{ region: 'South', age: 55 },
		];

		it('returns rows unchanged when no rules', () => {
			expect(applyGlobalFilterRules(rows, { rules: [] })).toEqual(rows);
		});

		it('combines rules with AND (row must satisfy every rule)', () => {
			const filter = {
				rules: [
					{ column: 'region', mode: 'categorical', include: ['v:North'] },
					{ column: 'age', mode: 'numeric', operator: 'gt', value: '20' },
				],
			};
			expect(applyGlobalFilterRules(rows, filter, ['age'])).toEqual([
				{ region: 'North', age: 30 },
			]);
		});

		it('mixes numeric and categorical rules deterministically', () => {
			const filter = {
				rules: [
					{ column: 'age', mode: 'numeric', operator: 'between', min: '40', max: '60' },
					{ column: 'region', mode: 'categorical', include: ['v:South'] },
				],
			};
			expect(applyGlobalFilterRules(rows, filter, ['age'])).toEqual([
				{ region: 'South', age: 45 },
				{ region: 'South', age: 55 },
			]);
		});

		it('accepts a legacy single-filter as input', () => {
			const legacy = { column: 'region', mode: 'categorical', include: ['v:South'] };
			expect(applyGlobalFilterRules(rows, legacy)).toEqual([
				{ region: 'South', age: 45 },
				{ region: 'South', age: 55 },
			]);
		});

		it('ignores rules with missing column', () => {
			const filter = { rules: [{ column: '' }, { column: 'region', mode: 'categorical', include: ['v:North'] }] };
			expect(applyGlobalFilterRules(rows, filter)).toEqual([
				{ region: 'North', age: 18 },
				{ region: 'North', age: 30 },
			]);
		});
	});

	describe('category tokens', () => {
		const rows = [
			{ id: 1, status: 'N/A' },
			{ id: 2, status: null },
			{ id: 3, status: 'ok' },
			{ id: 4, status: null },
			{ id: 5, status: 'N/A' },
		];

		it.each([
			['the missing bucket', MISSING_TOKEN, [2, 4]],
			['a real "N/A" value', 'v:N/A', [1, 5]],
		])('keeps exactly the rows of %s', (_, token, ids) => {
			const filter = focusGlobalFilterOnToken(createEmptyGlobalFilter(), 'status', token);
			expect(applyGlobalFilterRules(rows, filter).map(row => row.id)).toEqual(ids);
		});

		it('keeps as many rows as the filter dialog counts for each option', () => {
			const { options } = getCategoricalFilterOptions(rows, 'status');
			expect(options).toHaveLength(3);
			for (const { token, count } of options) {
				const filter = focusGlobalFilterOnToken(createEmptyGlobalFilter(), 'status', token);
				expect(applyGlobalFilterRules(rows, filter)).toHaveLength(count);
			}
		});
	});

	describe('mergeIncludeTokenIntoFilter', () => {
		it('creates a new categorical rule when no rule for the column exists', () => {
			const merged = mergeIncludeTokenIntoFilter(createEmptyGlobalFilter(), 'region', 'v:North');
			expect(merged.rules).toHaveLength(1);
			expect(merged.rules[0].column).toBe('region');
			expect(merged.rules[0].mode).toBe('categorical');
			expect(merged.rules[0].include).toEqual(['v:North']);
		});

		it('appends a new token to an existing categorical rule for the same column', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: ['v:North'] }] };
			const merged = mergeIncludeTokenIntoFilter(initial, 'region', 'v:South');
			expect(merged.rules).toHaveLength(1);
			expect(merged.rules[0].include).toEqual(['v:North', 'v:South']);
		});

		it('does not duplicate a token already present in the include list', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: ['v:North'] }] };
			const merged = mergeIncludeTokenIntoFilter(initial, 'region', 'v:North');
			expect(merged.rules).toHaveLength(1);
			expect(merged.rules[0].include).toEqual(['v:North']);
		});

		it('preserves existing rules for other columns when merging', () => {
			const initial = {
				rules: [
					{ column: 'age', mode: 'numeric', operator: 'gt', value: '20' },
					{ column: 'region', mode: 'categorical', include: ['v:North'] },
				],
			};
			const merged = mergeIncludeTokenIntoFilter(initial, 'region', 'v:South');
			expect(merged.rules).toHaveLength(2);
			expect(merged.rules.find(r => r.column === 'age').operator).toBe('gt');
			expect(merged.rules.find(r => r.column === 'region').include).toEqual(['v:North', 'v:South']);
		});

		it('migrates legacy single-filter input then adds the token', () => {
			const legacy = { column: 'region', mode: 'categorical', include: ['v:North'] };
			const merged = mergeIncludeTokenIntoFilter(legacy, 'region', 'v:South');
			expect(merged.combine).toBe('AND');
			expect(merged.rules).toHaveLength(1);
			expect(merged.rules[0].include).toEqual(['v:North', 'v:South']);
		});

		it('returns the normalized filter unchanged when column or token is missing', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: ['v:North'] }] };
			const noColumn = mergeIncludeTokenIntoFilter(initial, '', 'v:South');
			const noToken = mergeIncludeTokenIntoFilter(initial, 'region', '');
			expect(noColumn.rules[0].include).toEqual(['v:North']);
			expect(noToken.rules[0].include).toEqual(['v:North']);
		});

		it('removes token from exclude when adding to include', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: [], exclude: ['v:North'] }] };
			const merged = mergeIncludeTokenIntoFilter(initial, 'region', 'v:North');
			expect(merged.rules[0].include).toEqual(['v:North']);
			expect(merged.rules[0].exclude).toEqual([]);
		});

		it('clears the exclude copy of a token already stored in both sets', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: ['v:North'], exclude: ['v:North', 'v:East'] }] };
			const merged = mergeIncludeTokenIntoFilter(initial, 'region', 'v:North');
			expect(merged.rules[0].include).toEqual(['v:North']);
			expect(merged.rules[0].exclude).toEqual(['v:East']);
		});
	});

	describe('excludeTokenFromFilter', () => {
		it('creates a new categorical rule with the token in exclude when no rule exists', () => {
			const next = excludeTokenFromFilter(createEmptyGlobalFilter(), 'region', 'v:North');
			expect(next.rules).toHaveLength(1);
			expect(next.rules[0].column).toBe('region');
			expect(next.rules[0].mode).toBe('categorical');
			expect(next.rules[0].include).toEqual([]);
			expect(next.rules[0].exclude).toEqual(['v:North']);
		});

		it('appends to exclude on an existing categorical rule', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: [], exclude: ['v:North'] }] };
			const next = excludeTokenFromFilter(initial, 'region', 'v:South');
			expect(next.rules[0].exclude).toEqual(['v:North', 'v:South']);
		});

		it('does not duplicate a token already excluded', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: [], exclude: ['v:North'] }] };
			const next = excludeTokenFromFilter(initial, 'region', 'v:North');
			expect(next.rules[0].exclude).toEqual(['v:North']);
		});

		it('removes token from include when adding to exclude', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: ['v:North', 'v:South'], exclude: [] }] };
			const next = excludeTokenFromFilter(initial, 'region', 'v:North');
			expect(next.rules[0].include).toEqual(['v:South']);
			expect(next.rules[0].exclude).toEqual(['v:North']);
		});

		it('clears the include copy of a token already stored in both sets', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: ['v:North', 'v:South'], exclude: ['v:North'] }] };
			const next = excludeTokenFromFilter(initial, 'region', 'v:North');
			expect(next.rules[0].include).toEqual(['v:South']);
			expect(next.rules[0].exclude).toEqual(['v:North']);
		});

		it('returns the filter unchanged for invalid column or token', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: ['v:North'], exclude: [] }] };
			expect(excludeTokenFromFilter(initial, '', 'v:X').rules[0].exclude).toEqual([]);
			expect(excludeTokenFromFilter(initial, 'region', '').rules[0].exclude).toEqual([]);
		});
	});

	describe('removeIncludeTokenFromFilter', () => {
		it('removes a token from include', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: ['v:North', 'v:South'], exclude: [] }] };
			const next = removeIncludeTokenFromFilter(initial, 'region', 'v:North');
			expect(next.rules[0].include).toEqual(['v:South']);
		});

		it('drops the rule entirely when both arrays end up empty', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: ['v:North'], exclude: [] }] };
			const next = removeIncludeTokenFromFilter(initial, 'region', 'v:North');
			expect(next.rules).toEqual([]);
		});

		it('keeps the rule when exclude still has entries', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: ['v:North'], exclude: ['v:East'] }] };
			const next = removeIncludeTokenFromFilter(initial, 'region', 'v:North');
			expect(next.rules).toHaveLength(1);
			expect(next.rules[0].include).toEqual([]);
			expect(next.rules[0].exclude).toEqual(['v:East']);
		});

		it('is a no-op when the token is not in include', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: ['v:North'], exclude: [] }] };
			const next = removeIncludeTokenFromFilter(initial, 'region', 'v:Other');
			expect(next.rules[0].include).toEqual(['v:North']);
		});

		it('is a no-op when no rule exists for the column', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: ['v:North'], exclude: [] }] };
			const next = removeIncludeTokenFromFilter(initial, 'city', 'v:North');
			expect(next).toEqual(normalizeGlobalFilter(initial));
		});

		it('returns the filter unchanged for invalid column or token', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: ['v:North'], exclude: [] }] };
			expect(removeIncludeTokenFromFilter(initial, ' ', 'v:North').rules[0].include).toEqual(['v:North']);
			expect(removeIncludeTokenFromFilter(initial, 'region', '').rules[0].include).toEqual(['v:North']);
		});
	});

	describe('removeExcludeTokenFromFilter', () => {
		it('removes a token from exclude', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: [], exclude: ['v:North', 'v:South'] }] };
			const next = removeExcludeTokenFromFilter(initial, 'region', 'v:North');
			expect(next.rules[0].exclude).toEqual(['v:South']);
		});

		it('drops the rule when both arrays end up empty', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: [], exclude: ['v:North'] }] };
			const next = removeExcludeTokenFromFilter(initial, 'region', 'v:North');
			expect(next.rules).toEqual([]);
		});

		it('keeps the rule when include still has entries', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: ['v:East'], exclude: ['v:North'] }] };
			const next = removeExcludeTokenFromFilter(initial, 'region', 'v:North');
			expect(next.rules).toHaveLength(1);
			expect(next.rules[0].include).toEqual(['v:East']);
			expect(next.rules[0].exclude).toEqual([]);
		});

		it('is a no-op when the token is not in exclude', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: [], exclude: ['v:North'] }] };
			const next = removeExcludeTokenFromFilter(initial, 'region', 'v:Other');
			expect(next.rules[0].exclude).toEqual(['v:North']);
		});

		it('is a no-op when no rule exists for the column', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: [], exclude: ['v:North'] }] };
			const next = removeExcludeTokenFromFilter(initial, 'city', 'v:North');
			expect(next).toEqual(normalizeGlobalFilter(initial));
		});

		it('returns the filter unchanged for invalid column or token', () => {
			const initial = { rules: [{ column: 'region', mode: 'categorical', include: [], exclude: ['v:North'] }] };
			expect(removeExcludeTokenFromFilter(initial, ' ', 'v:North').rules[0].exclude).toEqual(['v:North']);
			expect(removeExcludeTokenFromFilter(initial, 'region', '').rules[0].exclude).toEqual(['v:North']);
		});
	});

	describe('getTokenFilterState', () => {
		it('returns null when no rule for column', () => {
			expect(getTokenFilterState({ rules: [] }, 'region', 'v:North')).toBeNull();
		});

		it('returns "included" when token is in include', () => {
			const filter = { rules: [{ column: 'region', mode: 'categorical', include: ['v:North'], exclude: [] }] };
			expect(getTokenFilterState(filter, 'region', 'v:North')).toBe('included');
		});

		it('returns "excluded" when token is in exclude', () => {
			const filter = { rules: [{ column: 'region', mode: 'categorical', include: [], exclude: ['v:North'] }] };
			expect(getTokenFilterState(filter, 'region', 'v:North')).toBe('excluded');
		});

		it('prefers excluded when token is somehow in both arrays', () => {
			const filter = { rules: [{ column: 'region', mode: 'categorical', include: ['v:North'], exclude: ['v:North'] }] };
			expect(getTokenFilterState(filter, 'region', 'v:North')).toBe('excluded');
		});

		it('returns null when the rule for the column does not list the token', () => {
			const filter = { rules: [{ column: 'region', include: ['v:North'], exclude: ['v:South'] }] };
			expect(getTokenFilterState(filter, 'region', 'v:East')).toBeNull();
		});

		it('returns null for missing column or token', () => {
			const filter = { rules: [{ column: 'region', mode: 'categorical', include: ['v:North'], exclude: [] }] };
			expect(getTokenFilterState(filter, '', 'v:North')).toBeNull();
			expect(getTokenFilterState(filter, 'region', '')).toBeNull();
		});
	});

	describe('isShowOnlyThisRedundant', () => {
		it('returns true on an empty filter (Show only this would equal Add)', () => {
			expect(isShowOnlyThisRedundant(createEmptyGlobalFilter(), 'region', 'v:N')).toBe(true);
			expect(isShowOnlyThisRedundant(null, 'region', 'v:N')).toBe(true);
		});

		it('returns true when the only rule is this column with include=[token]', () => {
			const filter = { rules: [{ column: 'region', mode: 'categorical', include: ['v:N'], exclude: [] }] };
			expect(isShowOnlyThisRedundant(filter, 'region', 'v:N')).toBe(true);
		});

		it('returns true when the only rule is this column with exclude=[token]', () => {
			const filter = { rules: [{ column: 'region', mode: 'categorical', include: [], exclude: ['v:N'] }] };
			expect(isShowOnlyThisRedundant(filter, 'region', 'v:N')).toBe(true);
		});

		it('ignores other columns when the target already includes only this token', () => {
			const filter = {
				rules: [
					{ column: 'region', mode: 'categorical', include: ['v:N'], exclude: [] },
					{ column: 'age', mode: 'numeric', operator: 'gt', value: '20' },
				],
			};
			expect(isShowOnlyThisRedundant(filter, 'region', 'v:N')).toBe(true);
		});

		it('returns false when this column has more than one included token', () => {
			const filter = { rules: [{ column: 'region', mode: 'categorical', include: ['v:N', 'v:S'], exclude: [] }] };
			expect(isShowOnlyThisRedundant(filter, 'region', 'v:N')).toBe(false);
		});

		it('returns false when this column has an exclude for a different token', () => {
			const filter = { rules: [{ column: 'region', mode: 'categorical', include: ['v:N'], exclude: ['v:E'] }] };
			expect(isShowOnlyThisRedundant(filter, 'region', 'v:N')).toBe(false);
		});

		it('returns true when the only rule is for a different column with the same token', () => {
			// Tokens are column-scoped, so v:Yes in another column is a different value.
			const filter = { rules: [{ column: 'approved', mode: 'categorical', include: ['v:Yes'], exclude: [] }] };
			expect(isShowOnlyThisRedundant(filter, 'paid', 'v:Yes')).toBe(true);
		});

		it('returns false when this column includes a single different token', () => {
			const filter = { rules: [{ column: 'region', mode: 'categorical', include: ['v:S'], exclude: [] }] };
			expect(isShowOnlyThisRedundant(filter, 'region', 'v:N')).toBe(false);
		});

		it('returns false when this column has more than one excluded token', () => {
			const filter = { rules: [{ column: 'region', mode: 'categorical', include: [], exclude: ['v:N', 'v:E'] }] };
			expect(isShowOnlyThisRedundant(filter, 'region', 'v:N')).toBe(false);
		});

		it('returns false for invalid input', () => {
			expect(isShowOnlyThisRedundant(createEmptyGlobalFilter(), '', 'v:N')).toBe(false);
			expect(isShowOnlyThisRedundant(createEmptyGlobalFilter(), 'region', '')).toBe(false);
		});
	});

	describe('applyGlobalFilterRules with exclude', () => {
		const rows = [
			{ region: 'North', age: 18 },
			{ region: 'North', age: 30 },
			{ region: 'South', age: 45 },
			{ region: 'East', age: 55 },
		];

		it('drops rows whose token is in exclude when include is empty', () => {
			const filter = {
				rules: [{ column: 'region', mode: 'categorical', include: [], exclude: ['v:North'] }],
			};
			expect(applyGlobalFilterRules(rows, filter)).toEqual([
				{ region: 'South', age: 45 },
				{ region: 'East', age: 55 },
			]);
		});

		it('drops rows in exclude even when they would otherwise match include', () => {
			const filter = {
				rules: [{ column: 'region', mode: 'categorical', include: ['v:North', 'v:South'], exclude: ['v:North'] }],
			};
			expect(applyGlobalFilterRules(rows, filter)).toEqual([
				{ region: 'South', age: 45 },
			]);
		});
	});
});
