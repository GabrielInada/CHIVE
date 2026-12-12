import { describe, expect, it } from 'vitest';
import {
	CHART_CONFIG_MIGRATIONS,
	CHART_CONFIG_VERSION,
	isNewerChartConfigVersion,
	migrateChartConfig,
	migrateChartConfigBlock,
	normalizeChartConfigVersion,
} from '../../../src/domain/charts/chartConfigMigrations.js';
import { canonicalizeChartConfig } from '../../../src/domain/charts/chartConfig.js';
import { createDefaultChartConfig } from '../../../src/config/charts/defaults.js';

describe('chartConfigMigrations', () => {
	it('has exactly one step per version, so a new step cannot ship without a bump', () => {
		expect(CHART_CONFIG_MIGRATIONS).toHaveLength(CHART_CONFIG_VERSION);
	});

	describe('normalizeChartConfigVersion', () => {
		it('reads a missing or malformed stamp as version 0', () => {
			for (const stamp of [undefined, null, 0, -1, 1.5, '1', NaN]) {
				expect(normalizeChartConfigVersion(stamp)).toBe(0);
			}
		});

		it('keeps a positive integer stamp', () => {
			expect(normalizeChartConfigVersion(1)).toBe(1);
			expect(normalizeChartConfigVersion(7)).toBe(7);
		});
	});

	it('flags only stamps newer than this build', () => {
		expect(isNewerChartConfigVersion(null)).toBe(false);
		expect(isNewerChartConfigVersion(CHART_CONFIG_VERSION)).toBe(false);
		expect(isNewerChartConfigVersion(CHART_CONFIG_VERSION + 1)).toBe(true);
	});

	describe('version 0 to 1', () => {
		it.each([
			['count-desc', 'value-desc'],
			['count-asc', 'value-asc'],
		])('renames bar sort %s without changing its direction or the saved object', (legacySort, sort) => {
			const bar = Object.freeze({ sort: legacySort, measureMode: 'sum', valueColumn: 'sales', topN: 5 });
			const saved = Object.freeze({ bar });

			const migrated = migrateChartConfig(saved, 0);

			expect(migrated.bar).toEqual({ sort, measureMode: 'sum', valueColumn: 'sales', topN: 5 });
			expect(saved.bar).toBe(bar);
		});

		it('promotes a bubble groupColumn to the only nesting level and drops it', () => {
			expect(migrateChartConfig({ bubble: { category: 'c', groupColumn: 'grupo' } }, 0).bubble)
				.toEqual({ category: 'c', nestingColumns: ['grupo'] });
			expect(migrateChartConfig({ bubble: { groupColumn: 'grupo', nestingColumns: [] } }, 0).bubble)
				.toEqual({ nestingColumns: ['grupo'] });
		});

		it('keeps existing bubble nesting levels over a groupColumn mirror', () => {
			expect(migrateChartConfig({ bubble: { groupColumn: 'a', nestingColumns: ['b', 'c'] } }, 0).bubble)
				.toEqual({ nestingColumns: ['b', 'c'] });
		});

		it('drops an empty or non-string bubble groupColumn without promoting it', () => {
			for (const groupColumn of ['', null, 1, {}]) {
				expect(migrateChartConfig({ bubble: { groupColumn } }, 0).bubble).toEqual({});
			}
		});

		it('wraps a single-rule global filter in a rules list', () => {
			const rule = { column: 'age', operator: 'gt', value: '30' };
			expect(migrateChartConfig({ globalFilter: rule }, 0).globalFilter).toEqual({ rules: [rule], combine: 'AND' });
		});

		it('leaves a rules-list global filter alone', () => {
			const globalFilter = { rules: [{ column: 'age' }], combine: 'AND' };
			expect(migrateChartConfig({ globalFilter }, 0).globalFilter).toBe(globalFilter);
		});

		it('leaves malformed blocks for canonicalization to harden', () => {
			const saved = { bar: 'x', bubble: ['grupo'], globalFilter: ['rule'], pie: null };
			expect(migrateChartConfig(saved, 0)).toEqual(saved);
		});

		it('changes nothing in a config already in the current shape', () => {
			const current = canonicalizeChartConfig({
				bar: { sort: 'value-asc' },
				bubble: { nestingColumns: ['grupo'] },
				globalFilter: { rules: [{ column: 'age', operator: 'gt', value: '30' }] },
			}, ['age', 'grupo']);
			expect(migrateChartConfig(current, 0)).toEqual(current);
		});

		it('must run before canonicalization, which would otherwise reset the sort', () => {
			const saved = { bar: { sort: 'count-asc' } };
			const defaultSort = createDefaultChartConfig().bar.sort;

			expect(canonicalizeChartConfig(saved).bar.sort).toBe(defaultSort);
			expect(canonicalizeChartConfig(migrateChartConfig(saved, 0)).bar.sort).toBe('value-asc');
		});
	});

	describe('migrateChartConfig', () => {
		it('returns the config itself when it is already at the current version', () => {
			const config = { bar: { sort: 'count-asc' } };
			expect(migrateChartConfig(config, CHART_CONFIG_VERSION)).toBe(config);
		});

		it('returns the config itself when it is from a newer version', () => {
			const config = { bar: { sort: 'count-asc' } };
			expect(migrateChartConfig(config, CHART_CONFIG_VERSION + 1)).toBe(config);
		});

		it('returns non-object input unchanged', () => {
			for (const value of [null, undefined, 'x', 3, ['bar']]) {
				expect(migrateChartConfig(value, 0)).toBe(value);
			}
		});
	});

	describe('migrateChartConfigBlock', () => {
		it('migrates a Panel capture block through the same steps', () => {
			expect(migrateChartConfigBlock('bar', { sort: 'count-desc', topN: 3 }, null)).toEqual({ sort: 'value-desc', topN: 3 });
			expect(migrateChartConfigBlock('bubble', { groupColumn: 'grupo' }, null)).toEqual({ nestingColumns: ['grupo'] });
		});

		it('returns the block itself when the type or block is unusable', () => {
			const block = { sort: 'count-desc' };
			expect(migrateChartConfigBlock(null, block, 0)).toBe(block);
			expect(migrateChartConfigBlock('bar', 'x', 0)).toBe('x');
		});
	});
});
