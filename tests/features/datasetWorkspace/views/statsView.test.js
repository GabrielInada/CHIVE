// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	calculateNumericStatistics: vi.fn(),
	calculateCategoricalStatistics: vi.fn(),
	t: vi.fn((key, ...args) => (args.length ? `${key}:${args.join(',')}` : key)),
	getLocale: vi.fn(() => 'en-US'),
}));

vi.mock('../../../../src/domain/datasets/statistics.js', () => ({
	calculateNumericStatistics: mocks.calculateNumericStatistics,
	calculateCategoricalStatistics: mocks.calculateCategoricalStatistics,
}));

vi.mock('../../../../src/services/i18nService.js', () => ({
	t: mocks.t,
	getLocale: mocks.getLocale,
}));

import { renderCategoricalStats, renderNumericStats } from '../../../../src/features/datasetWorkspace/views/statsView.js';
import { STATS_CATEGORICAL_VERSION, STATS_NUMERIC_VERSION } from '../../../../src/config/statistics.js';

const rows = [
	{ region: 'North', value: 10 },
	{ region: 'South', value: 20 },
];

const visibleColumns = [
	{ name: 'region', type: 'text' },
	{ name: 'value', type: 'number' },
];

/**
 * `rows` shown as a filtered slice: the dataset holds a different, longer rows
 * array and a valid cache that must not be used for the slice.
 */
function filteredSlice() {
	return {
		dataset: {
			rows: [...rows, { region: 'East', value: 30 }],
			columns: visibleColumns,
			precomputedStats: {
				numericVersion: STATS_NUMERIC_VERSION,
				numeric: [{ name: 'value', n: 3, min: 10, max: 30, mean: 20, median: 20 }],
				categoricalVersion: STATS_CATEGORICAL_VERSION,
				categorical: [{ name: 'region', n: 3, missing: 0, missingFraction: 0, unique: 3, uniquenessRate: 1, mode: 'cached', modeCount: 1, modeFraction: 1 / 3, top5Fraction: 1 }],
			},
		},
		rows,
		visibleColumns,
	};
}

function setupDom() {
	document.body.innerHTML = `
		<section id="card-stats">
			<span id="badge-num-columns"></span>
			<div id="container-stats"></div>
		</section>
		<section id="card-cat-stats">
			<span id="badge-cat-columns"></span>
			<div id="container-cat-stats"></div>
		</section>
	`;
}

describe('statsView', () => {
	beforeEach(() => {
		setupDom();
		vi.clearAllMocks();
		mocks.calculateNumericStatistics.mockReturnValue([]);
		mocks.calculateCategoricalStatistics.mockReturnValue([]);
	});

	it('renders precomputed numeric stats for visible numeric columns only', () => {
		const dataset = {
			rows,
			precomputedStats: {
				numericVersion: STATS_NUMERIC_VERSION,
				numeric: [
					{ name: 'value', n: 2, min: 10, max: 20, mean: 15, median: 15 },
					{ name: 'hidden', n: 2, min: 1, max: 2, mean: 1.5, median: 1.5 },
				],
			},
		};

		renderNumericStats({ dataset, rows, visibleColumns });

		expect(mocks.calculateNumericStatistics).not.toHaveBeenCalled();
		expect(document.getElementById('card-stats').hidden).toBe(false);
		expect(document.getElementById('badge-num-columns').textContent).toBe('chive-stats-badge:1');
		expect(document.querySelectorAll('#container-stats .stat-col').length).toBe(1);
		expect(document.querySelector('.stat-col-name').textContent).toBe('value');
		expect(document.getElementById('container-stats').textContent).toContain('chive-stat-mean');
	});

	it('computes a filtered slice live and hides the card when no stats exist', () => {
		mocks.calculateNumericStatistics.mockReturnValueOnce([
			{ name: 'value', n: 2, min: 10, max: 20, mean: 15, median: 15 },
		]);

		renderNumericStats(filteredSlice());
		expect(mocks.calculateNumericStatistics).toHaveBeenCalledWith(rows, visibleColumns);
		expect(document.querySelectorAll('#container-stats .stat-col').length).toBe(1);

		mocks.calculateNumericStatistics.mockReturnValueOnce([]);
		renderNumericStats(filteredSlice());
		expect(document.getElementById('card-stats').hidden).toBe(true);
		expect(document.getElementById('container-stats').children.length).toBe(0);
	});

	// The recompute cache is keyed by rows identity and lives for the module's
	// lifetime, so each of these builds its own array rather than sharing the
	// module-level `rows` fixture.
	it.each([
		['a stale version', 0],
		['no version at all', undefined],
	])('recomputes numeric stats live when the cache carries %s', (_label, numericVersion) => {
		const ownRows = rows.map(row => ({ ...row }));
		const staleStats = [{ name: 'value', n: 2, min: '', max: 20, mean: 10, median: 10 }];
		const dataset = {
			rows: ownRows,
			columns: visibleColumns,
			precomputedStats: { numericVersion, numeric: staleStats },
		};
		mocks.calculateNumericStatistics.mockReturnValue([
			{ name: 'value', n: 2, min: 10, max: 20, mean: 15, median: 15 },
		]);

		renderNumericStats({ dataset, rows: ownRows, visibleColumns });

		expect(mocks.calculateNumericStatistics).toHaveBeenCalledWith(ownRows, visibleColumns);
		expect(document.querySelectorAll('#container-stats .stat-col').length).toBe(1);
	});

	it('scans the rows once when the same recomputed dataset is re-rendered', () => {
		const ownRows = rows.map(row => ({ ...row }));
		const shown = {
			dataset: {
				rows: ownRows,
				columns: visibleColumns,
				precomputedStats: { numeric: [], categorical: [] },
			},
			rows: ownRows,
			visibleColumns,
		};
		mocks.calculateNumericStatistics.mockReturnValue([
			{ name: 'value', n: 2, min: 10, max: 20, mean: 15, median: 15 },
		]);

		renderNumericStats(shown);
		renderNumericStats(shown);
		renderNumericStats(shown);

		expect(mocks.calculateNumericStatistics).toHaveBeenCalledTimes(1);
		expect(document.querySelectorAll('#container-stats .stat-col').length).toBe(1);
	});

	it('renders categorical stats including empty-column placeholders', () => {
		const dataset = {
			rows,
			precomputedStats: {
				categoricalVersion: STATS_CATEGORICAL_VERSION,
				categorical: [
					{
						name: 'region',
						n: 2,
						missing: 0,
						missingFraction: 0,
						unique: 2,
						uniquenessRate: 1,
						mode: 'A very long region name',
						modeCount: 1,
						modeFraction: 0.5,
						top5Fraction: 1,
					},
					{
						name: 'emptyText',
						empty: true,
						missing: 2,
						missingFraction: 1,
					},
				],
			},
		};

		renderCategoricalStats({
			dataset,
			rows,
			visibleColumns: [
				{ name: 'region', type: 'text' },
				{ name: 'emptyText', type: 'text' },
				{ name: 'value', type: 'number' },
			],
		});

		expect(mocks.calculateCategoricalStatistics).not.toHaveBeenCalled();
		expect(document.getElementById('card-cat-stats').hidden).toBe(false);
		expect(document.getElementById('badge-cat-columns').textContent).toBe('chive-cat-stats-badge:2');
		expect(document.querySelectorAll('#container-cat-stats .stat-col').length).toBe(2);
		expect(document.querySelector('[title="A very long region name"]')).not.toBeNull();
		expect(document.getElementById('container-cat-stats').textContent).toContain('chive-cat-stat-empty');
		expect(document.getElementById('container-cat-stats').textContent).toContain('50.0%');
		expect(document.getElementById('container-cat-stats').textContent).toContain('100.0%');
	});

	it.each([
		['a stale version', 0],
		['version 1 with percentage-named fields', 1],
		['no version at all', undefined],
	])('recomputes categorical stats once when the cache carries %s', (_label, categoricalVersion) => {
		const ownRows = rows.map(row => ({ ...row }));
		const staleStats = [{ name: 'region', n: 2, missing: 0, missingPct: 0, unique: 2, uniquenessRate: 1, mode: 'stale', modeCount: 1, modePct: 0.5, top5Pct: 1 }];
		const shown = {
			dataset: {
				rows: ownRows,
				columns: visibleColumns,
				precomputedStats: { categoricalVersion, categorical: staleStats },
			},
			rows: ownRows,
			visibleColumns,
		};
		mocks.calculateCategoricalStatistics.mockReturnValue([
			{ name: 'region', n: 2, missing: 0, missingFraction: 0, unique: 2, uniquenessRate: 1, mode: 'North', modeCount: 1, modeFraction: 0.5, top5Fraction: 1 },
		]);

		renderCategoricalStats(shown);
		renderCategoricalStats(shown);

		expect(mocks.calculateCategoricalStatistics).toHaveBeenCalledTimes(1);
		expect(mocks.calculateCategoricalStatistics).toHaveBeenCalledWith(ownRows, visibleColumns);
		expect(document.querySelector('[title="North"]')).not.toBeNull();
		expect(document.querySelector('[title="stale"]')).toBeNull();
		expect(document.getElementById('container-cat-stats').textContent).toContain('50.0%');
		expect(document.getElementById('container-cat-stats').textContent).toContain('100.0%');
	});

	it('computes a categorical filtered slice live and tolerates missing optional DOM nodes', () => {
		mocks.calculateCategoricalStatistics.mockReturnValueOnce([
			{
				name: 'region',
				n: 2,
				missing: 0,
				missingFraction: 0,
				unique: 2,
				uniquenessRate: 1,
				mode: 'North',
				modeCount: 1,
				modeFraction: 0.5,
				top5Fraction: 1,
			},
		]);

		renderCategoricalStats(filteredSlice());
		expect(mocks.calculateCategoricalStatistics).toHaveBeenCalledWith(rows, visibleColumns);
		expect(document.querySelectorAll('#container-cat-stats .stat-col').length).toBe(1);
		expect(document.querySelector('[title="cached"]')).toBeNull();

		document.body.innerHTML = '';
		expect(() => renderCategoricalStats(filteredSlice())).not.toThrow();
	});

	it('hides categorical card when stats are empty even if the container is absent', () => {
		document.body.innerHTML = '<section id="card-cat-stats"></section>';
		mocks.calculateCategoricalStatistics.mockReturnValueOnce([]);

		expect(() => renderCategoricalStats(filteredSlice())).not.toThrow();
		expect(document.getElementById('card-cat-stats').hidden).toBe(true);
	});
});
