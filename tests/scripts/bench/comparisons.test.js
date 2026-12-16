import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { selectCharts } from '../../../scripts/bench/chartCases.mjs';
import { selectInteractions } from '../../../scripts/bench/interactionResults.mjs';
import { compareTrials, runComparisons, selectComparisons } from '../../../scripts/bench/comparisons.mjs';
import { analyzeTrials, trialPlan } from '../../../scripts/bench/trials.mjs';
import { formatTrialReport } from '../../../scripts/bench/trialReport.mjs';

const charts = selectCharts('all').map(chart => ({ chart }));
const names = pairs => pairs.map(pair => pair.dataset);

it('covers the generator catalog and routes changes only to relevant views', () => {
	const hashes = JSON.parse(readFileSync(new URL('./datagen/variation_hashes.json', import.meta.url), 'utf8'));
	const renders = selectComparisons('all', charts);
	const uploads = selectComparisons('all', [{}]);
	const datasets = new Set([...renders, ...uploads].flatMap(({ dataset, control }) => [dataset, control]));
	expect(datasets).toEqual(new Set(['core', ...Object.keys(hashes)]));
	expect(new Set(names(uploads))).toEqual(new Set(['missing-10', 'wide-50', 'long-text']));
	const views = dataset => renders.find(pair => pair.dataset === dataset).targets.map(target => target.chart);
	expect(views('graph-50-power-law')).toEqual(['network']);
	expect(views('collinear')).toEqual(['tin']);
	expect(views('x-shuffled')).toEqual(['line']);
	expect(views('lognormal').sort()).toEqual(['line', 'scatter', 'scatter3d', 'tin']);
	expect(views('categories-100-zipf').sort()).toEqual(['bar', 'bubble', 'pie', 'treemap']);
});

it('pairs skew with equal counts and order with the same observations sorted by X', () => {
	const categories = selectComparisons('categories', [{ chart: 'bar' }]);
	expect(categories).toHaveLength(6);
	for (const count of [10, 100, 1000]) {
		const uniform = `categories-${count}-uniform`;
		expect(categories).toContainEqual(expect.objectContaining({ dataset: uniform, control: 'core' }));
		expect(categories).toContainEqual(expect.objectContaining({ dataset: `categories-${count}-zipf`, control: uniform }));
	}
	expect(selectComparisons('x-shuffled,x-sorted,x-shuffled', charts)).toMatchObject([
		{ dataset: 'x-shuffled', control: 'x-sorted' },
	]);
	expect(selectComparisons('x-sorted', charts)).toEqual(selectComparisons('x-shuffled', charts));
	expect(selectComparisons('graph-500-power-law', charts)).toMatchObject([
		{ dataset: 'graph-500-power-law', control: 'graph-500-uniform' },
	]);
});

it('matches preview filters and chart interactions independently', () => {
	const pairs = selectComparisons('all', selectInteractions('all'));
	const targets = name => pairs.find(pair => pair.dataset === name).targets;
	expect(targets('missing-10')).toEqual([{ operation: 'filter', chart: 'preview' }]);
	expect(targets('pareto')).toEqual(selectInteractions('hover,click,zoom,drag,color', ['scatter', 'scatter3d', 'tin']));
	expect(targets('graph-500-uniform')).toEqual(selectInteractions('pan,zoom,simulation', ['network']));
	expect(names(pairs)).not.toContain('long-text');
	expect(names(pairs)).not.toContain('x-shuffled');
});

it('rejects invalid names or explicitly requested datasets without a relevant target', () => {
	for (const value of ['../bad', 'constructor', 'core,wide-50', '']) {
		expect(() => selectComparisons(value, charts)).toThrow(/dataset/i);
	}
	expect(() => selectComparisons('categories', [{}])).toThrow(/categories/);
	expect(() => selectComparisons('pareto,missing-10', charts)).toThrow(/missing-10/);
	expect(() => selectComparisons('all', [{ chart: 'unknown' }])).toThrow(/workload/i);
});

function study(selection, targets, sizes) {
	const inputs = {};
	const comparisons = selectComparisons(selection, targets).map(pair => {
		for (const name of [pair.dataset, pair.control]) {
			inputs[name] = { files: [100, 300].map(rows => ({ rows, sha256: `${name}-${rows}` })) };
		}
		return { ...pair, sizes: sizes[pair.dataset] };
	});
	return { inputs, comparisons };
}

it('runs each control once at matching sizes and keeps capacity separate for every dataset', async () => {
	const data = study('wide-50,missing-10', [{}], { 'wide-50': [100], 'missing-10': [100, 300] });
	const cases = await runComparisons(data, async (file, rate, { dataset }) => ({
		loadMs: dataset === 'core' || file.rows === 100 ? rate * 100 : 2000, blockedMs: 0,
	}));
	expect(cases).toHaveLength(10);
	for (const item of cases) expect(item.sha256).toBe(`${item.dataset}-${item.rows}`);
	const { capacity, summaries } = analyzeTrials(cases);
	expect(summaries).toHaveLength(10);
	for (const item of summaries) expect(item.sha256).toBe(`${item.dataset}-${item.rows}`);
	expect(capacity).toHaveLength(6);
	const load = name => capacity.find(item => item.dataset === name && item.rate === 1);
	expect(load('core')).toMatchObject({ testedRows: 300, loadRows: 300 });
	expect(load('missing-10')).toMatchObject({ testedRows: 300, loadRows: 100 });
	expect(load('wide-50')).toMatchObject({ testedRows: 100, loadRows: 100 });
	const differences = compareTrials(data.comparisons, summaries);
	expect(differences).toHaveLength(6);
	expect(differences.some(item => item.dataset === 'wide-50' && item.rows === 300)).toBe(false);
});

it('isolates each workload, handles both modes and reverses the order between measurements', async () => {
	const policy = trialPlan('5');
	const data = study('lognormal,duplicate-points', selectInteractions('color,hover'), {
		lognormal: [100], 'duplicate-points': [300],
	});
	const cases = await runComparisons(data, async () => ({ maxFrameMs: 16, maxPreviewGapMs: 40, responseMs: 30 }), policy);
	expect(cases).toHaveLength(3 * 2 * 2 * 2 * 6);
	expect(cases.filter(item => item.chart === 'scatter').every(item => item.rows === 100 && item.operation === 'hover')).toBe(true);
	const colors = cases.filter(item => item.operation === 'color');
	expect(colors.every(item => item.chart === 'tin')).toBe(true);
	const order = trial => colors.filter(item => item.rate === 4 && item.trial === trial && item.rows === 100)
		.map(item => [item.dataset, item.mode]);
	expect(order(1)).toEqual([['core', 'automatic'], ['core', 'full'], ['lognormal', 'automatic'], ['lognormal', 'full']]);
	expect(order(2)).toEqual(order(1).reverse());
	expect(analyzeTrials(cases, policy).summaries).toHaveLength(24);
});

it('stops only the failed dataset, profile and mode across later sizes', async () => {
	const data = study('pareto', [{ chart: 'scatter' }], { pareto: [100, 300] });
	const cases = await runComparisons(data, async (_file, rate, { dataset, mode }) => {
		if (rate === 1 && dataset === 'core' && mode === 'full') throw new Error('out of memory');
		return { renderMs: 25 };
	});
	expect(cases).toHaveLength(15);
	expect(cases.filter(item => item.error)).toMatchObject([{ rows: 100, dataset: 'core', rate: 1, mode: 'full' }]);
	expect(cases.some(item => item.dataset === 'pareto' && item.rows === 300 && item.rate === 1 && item.mode === 'full')).toBe(true);
	const policy = trialPlan();
	const results = analyzeTrials(cases, policy);
	const differences = compareTrials(data.comparisons, results.summaries);
	expect(differences).toHaveLength(8);
	const missing = differences.filter(item => item.differenceMs === null);
	expect(missing).toMatchObject([
		{ rows: 100, mode: 'full', rate: 1, controlMs: null, variationMs: 25 },
		{ rows: 300, mode: 'full', rate: 1, controlMs: null, variationMs: 25 },
	]);
	const report = formatTrialReport({ policy, ...results, differences, cases });
	expect(report).toContain('exploratory');
	expect(report).not.toContain('warm-up');
	expect(report).toContain('| pareto | core | render | scatter | full | 1× | 300 | Render | n/a | 25.0 | n/a |');
	expect(report).toContain('| core | render | scatter | full | 1× | 100 | trial 1 | out of memory |');
});

it('compares medians by workload, size, CPU profile and mode while keeping preview delays visible', async () => {
	const policy = trialPlan('5');
	const data = study('categories-10-zipf', selectInteractions('color', ['bar']), { 'categories-10-zipf': [100] });
	const cases = await runComparisons(data, async (_file, rate, { dataset }, trial) => {
		const offset = dataset.endsWith('zipf') ? 10 : 0;
		return { maxFrameMs: trial ? 10 * rate + trial + offset : 500, maxPreviewGapMs: 150 - offset };
	}, policy);
	const results = analyzeTrials(cases, policy);
	const differences = compareTrials(data.comparisons, results.summaries);
	expect(differences).toHaveLength(4);
	expect(differences).toContainEqual(expect.objectContaining({
		dataset: 'categories-10-zipf', control: 'categories-10-uniform', rows: 100, rate: 4,
		metric: 'maxFrameMs', controlMs: 43, variationMs: 53, differenceMs: 10,
	}));
	const report = formatTrialReport({ policy, ...results, differences, cases });
	expect(report).toContain('| Dataset | Operation |');
	expect(report).toContain('| categories-10-zipf | categories-10-uniform | color | bar | automatic | 1× | 100 | Preview gap | 150.0 | 140.0 | -10.0 |');
	expect(report).toContain('53.0 (2.0)');
	expect(report).not.toContain('500.0');
});

it('leaves the timing difference unavailable for network prompts and incomplete trials', async () => {
	const policy = trialPlan('5');
	const data = study('graph-50-power-law', [{ chart: 'network' }], { 'graph-50-power-law': [100] });
	const cases = await runComparisons(data, async (_file, rate, { mode, dataset }, trial) => {
		if (mode === 'automatic') return { promptMs: 200, renderMs: null };
		if (rate === 4 && dataset === 'core' && trial === 5) throw new Error('timeout');
		return { renderMs: dataset === 'core' ? 400 : 450 };
	}, policy);
	const differences = compareTrials(data.comparisons, analyzeTrials(cases, policy).summaries);
	expect(differences).toHaveLength(4);
	expect(differences.filter(item => item.differenceMs !== null)).toMatchObject([
		{ rate: 1, mode: 'full', differenceMs: 50 },
	]);
});
