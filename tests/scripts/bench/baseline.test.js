import { expect, it } from 'vitest';
import { buildBaseline } from '../../../scripts/bench/baseline.mjs';
import { formatBaseline } from '../../../scripts/bench/baselineReport.mjs';
import { runCharts } from '../../../scripts/bench/chartResults.mjs';
import { runComparisons, selectComparisons } from '../../../scripts/bench/comparisons.mjs';
import { runInteractions, selectInteractions } from '../../../scripts/bench/interactionResults.mjs';
import { runSeries } from '../../../scripts/bench/results.mjs';
import { chartRun, csv, manifest } from './baselineFixtures.js';

it('flags smaller misses across separate confirmation runs and shows the work at the largest pass', async () => {
	const runs = [];
	for (const rows of [1000, 100, 300]) {
		const run = await csv(rows, '10');
		run.cases = await runCharts(run.inputs.files, ['bar'], async () => ({
			renderMs: rows === 300 ? 1200 : 250, blockedMs: rows === 100 ? 5 : 0,
			geometry: { categories: rows },
			observation: { config: { enabled: true, topN: 0 }, limits: {} },
		}), run.policy);
		runs.push(run);
	}
	const result = buildBaseline(runs);
	expect(result.confirmation.capacity[0]).toMatchObject({
		renderRows: 1000, firstTargetMissRows: 300, unblockedRows: 1000, firstUnblockedMissRows: 100,
	});
	expect(formatBaseline(JSON.parse(JSON.stringify(result)))).toContain(
		'| render | bar | automatic | 1× | 1000 | 1000 (first miss at 300) | 1000 categories | 1000 (first miss at 100) |',
	);
});

it('recalculates independent capacities from attempts and merges disjoint sizes in stable order', async () => {
	const small = await csv();
	const large = await csv(300);
	large.machine.date = '2026-12-15T10:01:00.000Z';
	large.capacity = [{ loadRows: 999 }];
	large.summaries = [];
	const result = buildBaseline([large, small]);
	expect(JSON.stringify(result)).toBe(JSON.stringify(buildBaseline([small, large])));
	expect(result.machine).toMatchObject({ commit: small.machine.commit, displayRefreshHz: 60 });
	expect(result.inputs.core.files).toEqual([...small.inputs.files, ...large.inputs.files]);
	expect(result.screening.capacity).toEqual([
		{ rate: 1, testedRows: 300, loadRows: 300, unblockedRows: 100 },
		{ rate: 4, testedRows: 300, loadRows: null, unblockedRows: 100 },
	]);
	expect(result.screening.summaries.at(-1)).toMatchObject({
		date: large.machine.date, target: { passes: 3, passed: false },
		metrics: { loadMs: { count: 5, median: 200 }, jsHeapUsedBytes: { median: 12345 } },
	});
	expect(result.confirmation).toBeUndefined();
});

it('separates confirmation from screening and does not pool or repeat the input profiles', async () => {
	const screen = await csv();
	const confirm = await csv(100, '10');
	for (const item of confirm.cases) item.loadMs = item.trial >= 9 ? 1100 : 200;
	const result = buildBaseline([screen, confirm]);
	expect(result.screening.capacity[0].loadRows).toBe(100);
	expect(result.confirmation.capacity[0].loadRows).toBeNull();
	expect(result.confirmation.summaries[0].target).toMatchObject({ passes: 8, passed: false });
	expect(result.inputs.core.files).toHaveLength(1);
	expect(() => buildBaseline([screen, screen])).toThrow(/duplicate/i);
});

it('summarizes each named step per trial without mixing nested durations or warm-ups into the result', async () => {
	const run = await csv();
	for (const item of run.cases) {
		item.observation = {
			idleFrameHz: item.trial ? 60 : 50,
			measures: [
				{ name: 'chive:render', duration: item.trial ? 50 : 1000 },
				{ name: 'chive:filter', duration: 6 },
				{ name: 'chive:filter', duration: 3 },
				{ name: 'PRIVATE', duration: 120 },
			],
		};
	}
	const result = buildBaseline([run]);
	const { metrics, stepsMs } = result.screening.summaries[0];
	expect(metrics.idleFrameHz).toMatchObject({ median: 60, count: 5 });
	expect(stepsMs).toMatchObject({ render: { median: 50, count: 5 }, filter: { median: 9, count: 5 } });
	expect(stepsMs.ingest).toBeUndefined();
	expect(JSON.stringify(result)).not.toContain('PRIVATE');
});

it('keeps the measured settings, geometry and filter work without exposing raw page or host details', async () => {
	const bar = await csv();
	const filter = await csv();
	const limits = { scatter: true, scatter3d: true, network: true, tin: true };
	const config = { enabled: true, category: 'category', topN: 0 };
	bar.machine.hostname = 'PRIVATE';
	bar.machine.username = 'PRIVATE';
	bar.cases = await runCharts(bar.inputs.files, ['bar'], async () => ({
		renderMs: 90, blockedMs: 0, geometry: { categories: 40 },
		observation: { config, limits, notes: 'PRIVATE' },
	}), bar.policy);
	filter.cases = await runInteractions(filter.inputs.files, selectInteractions('filter'), async () => ({
		responseMs: 45, eventMs: 32, observation: { filteredRows: 24, evidence: 'PRIVATE' },
	}), filter.policy);
	const result = buildBaseline([bar, filter]);
	expect(result.settings.bar).toEqual({ config, limits: { automatic: limits } });
	expect(result.screening.summaries).toContainEqual(expect.objectContaining({ geometry: { categories: 40 } }));
	expect(result.screening.summaries).toContainEqual(expect.objectContaining({ operation: 'filter', filteredRows: 24 }));
	expect(JSON.stringify(result)).not.toContain('PRIVATE');
	const table = formatBaseline(result);
	expect(table).toContain('| render | bar | automatic | 1× | 100 | 100 | 40 categories | 100 |');
	expect(table).toContain('| filter | preview | automatic | 4× | 100 | 100 | 24 matches | n/a |');
	bar.cases[4].observation.config = { ...config, topN: 10 };
	expect(() => buildBaseline([bar])).toThrow(/settings/i);
});

it('records a stopped warm-up without including error text or accepting later measurements in that series', async () => {
	const run = await csv();
	run.cases = await runSeries(run.inputs.files, async (_file, rate) => {
		if (rate === 1) throw new Error('C:/Users/PRIVATE/report.json');
		return { loadMs: 120, blockedMs: 0 };
	}, [{}], run.policy);
	const result = buildBaseline([run]);
	expect(result.screening.summaries[0]).toMatchObject({
		complete: false, target: { passed: null }, stop: { trial: 0, reason: 'error' },
	});
	expect(result.screening.capacity[1].loadRows).toBe(100);
	expect(formatBaseline(result)).toContain('100 (warm-up error) | n/a | n/a | n/a |');
	expect(JSON.stringify(result)).not.toContain('PRIVATE');
	const later = await csv(300);
	expect(() => buildBaseline([run, later])).toThrow(/stop/i);
});

it('keeps the same JSON order when the first successful chart mode differs between reports', async () => {
	const screening = await csv();
	const confirmation = await csv(100, '10');
	for (const report of [screening, confirmation]) {
		report.cases = await runCharts(report.inputs.files, ['scatter'], async (_file, rate, { mode }) => {
			if (report === screening && rate === 1 && mode === 'automatic') throw new Error('Warm-up failed');
			return { renderMs: 50, observation: { config: { enabled: true }, limits: { scatter: mode === 'automatic' } } };
		}, report.policy);
	}
	const forward = buildBaseline([screening, confirmation]);
	const reverse = buildBaseline([confirmation, screening]);
	expect(JSON.stringify(forward.settings)).toBe(JSON.stringify(reverse.settings));
	expect(JSON.stringify(forward)).toBe(JSON.stringify(reverse));
});

it.each([
	['dirty build', run => { run.machine.dirty = true; }, /clean/i],
	['missing refresh rate', run => { run.machine.displayRefreshHz = null; }, /refresh/i],
	['ambiguous dates', run => { run.machine.date = '12/13/2026'; }, /date/i],
	['different commits', run => { run.machine.commit = 'b'.repeat(40); }, /commit/i],
	['different browsers', run => { run.machine.chrome = 'Chrome/149'; }, /machine/i],
	['pinned and unpinned Chrome', run => { run.machine.cpuAffinity = '0xf'; }, /machine/i],
	['Chrome outside its CPU affinity', run => { run.machine.cpuAffinityLost = 'Chrome processes outside CPU affinity 0xf: GPU 7 (0xfff)'; }, /affinity/i],
	['different seed', run => { run.inputs.seed++; }, /seed/i],
	['changed generator', run => { run.inputs.versions.numpy = '3'; }, /version/i],
	['missing profile', run => { delete run.inputs.files[0].profile; }, /profile/i],
	['mismatched case hash', run => { run.cases[2].sha256 = 'f'.repeat(64); }, /hash/i],
	['changed policy', run => { run.policy.required = 1; }, /policy/i],
	['preview experiments', run => { run.cases[2].previewMs = null; }, /preview/i],
	['only one CPU rate', run => { run.cases = run.cases.filter(item => item.rate === 1); }, /CPU/i],
	['missing warm-up', run => { run.cases.shift(); }, /trial/i],
	['negative timing', run => { run.cases[3].loadMs = -1; }, /loadMs/i],
	['missing size', run => { run.inputs.files.push(...manifest(1000).files); }, /missing trials/i],
])('rejects %s', async (_name, change, pattern) => {
	const run = await csv(300);
	change(run);
	const first = await csv();
	expect(() => buildBaseline([first, run])).toThrow(pattern);
});

it('rejects empty input, exploratory trials and inconsistent profiles even across phases', async () => {
	expect(() => buildBaseline([])).toThrow(/report/i);
	const exploratory = await csv(100, '1');
	expect(() => buildBaseline([exploratory])).toThrow(/5 or 10/i);
	const first = await csv();
	const second = await csv(100, '10');
	second.inputs.files[0].profile.graph.nodes++;
	expect(() => buildBaseline([first, second])).toThrow(/conflict/i);
});

async function matched() {
	const report = await csv();
	report.inputs = { core: report.inputs, 'missing-10': manifest(100, 'missing-10') };
	report.comparisons = selectComparisons('missing-10', [{}]).map(pair => ({ ...pair, sizes: [100] }));
	report.cases = await runComparisons(report, async (_file, rate, { dataset }) => {
		if (rate === 4 && dataset === 'missing-10') throw new Error('PRIVATE');
		return { loadMs: dataset === 'core' ? 610 : 500, blockedMs: 0 };
	}, report.policy);
	return report;
}

it('keeps matched controls out of core capacity and recalculates differences within their own runs', async () => {
	const core = await csv();
	const variation = await matched();
	variation.differences = [{ differenceMs: 99999 }];
	const result = buildBaseline([variation, core]);
	expect(result.inputs.core.files).toHaveLength(1);
	expect(result.inputs['missing-10'].files[0].profile).toBeDefined();
	expect(result.screening.capacity).toEqual(buildBaseline([core]).screening.capacity);
	expect(result.screening.comparisons[0].differences).toMatchObject([
		{ rate: 1, dataset: 'missing-10', control: 'core', controlMs: 610, variationMs: 500, differenceMs: -110 },
		{ rate: 4, controlMs: 610, variationMs: null, differenceMs: null },
	]);
	expect(result.screening.comparisons[0].summaries).toHaveLength(4);
	expect(formatBaseline(result)).toContain('| missing-10 | core | load | CSV | n/a | 1× | 100 | Load | 610.0 | 500.0 | -110.0 |');
	expect(JSON.stringify(result)).not.toContain('PRIVATE');
	expect(() => buildBaseline([variation, variation])).toThrow(/duplicate/i);
});

it('checks both sides of a comparison against the workload map and their own input hashes', async () => {
	const report = await matched();
	report.comparisons[0].control = 'missing-10';
	expect(() => buildBaseline([report])).toThrow(/comparison/i);
	report.comparisons[0].control = 'core';
	report.inputs['missing-10'].files[0].sha256 = 'f'.repeat(64);
	expect(() => buildBaseline([report])).toThrow(/hash/i);
	report.inputs['missing-10'].files[0].sha256 = report.inputs.core.files[0].sha256;
	report.cases = report.cases.filter(item => item.dataset === 'core');
	expect(() => buildBaseline([report])).toThrow(/comparison/i);
});

it('reads settings from interaction setup and keeps prompts separate from actual renders', async () => {
	const network = await csv();
	network.cases = await runInteractions(network.inputs.files, selectInteractions('simulation'), async (_file, rate, { mode }) => {
		const drawn = mode === 'full';
		return {
			setup: { observation: { config: { enabled: true }, limits: { network: !drawn } } },
			geometry: { nodes: 50, links: 100, drawn },
			...(drawn ? { maxFrameMs: rate === 1 ? 16 : 80, blockedMs: 0 } : { promptMs: 100 }),
		};
	}, network.policy);
	const result = buildBaseline([network]);
	expect(result.settings.network.limits).toEqual({ automatic: { network: true }, full: { network: false } });
	expect(result.screening.summaries[0]).toMatchObject({ prompts: 5, target: { passed: null } });
	expect(result.screening.capacity).toContainEqual(expect.objectContaining({ mode: 'full', rate: 1, targetRows: 100 }));
	expect(formatBaseline(result)).toContain('100 (prompt) | n/a | n/a | n/a |');
});

it('renders a self-contained table from JSON with separate phases, dates, machine and independent misses', async () => {
	const baseline = buildBaseline([await csv(), await csv(100, '10')]);
	const table = formatBaseline(JSON.parse(JSON.stringify(baseline)));
	expect(table).toBe(formatBaseline(baseline));
	expect(table).toContain(baseline.machine.commit);
	expect(table).toContain('2026-12-14');
	expect(table).toContain('Test CPU');
	expect(table).toContain('Chrome/150');
	expect(table).toContain('60 Hz');
	expect(table).toContain('## Screening');
	expect(table).toContain('4 of 5');
	expect(table).toContain('## Confirmation');
	expect(table).toContain('9 of 10');
	expect(table).toContain('| load | CSV | n/a | 4× | 100 | none | n/a | 100 |');
	expect(table.endsWith('\n')).toBe(true);
});

it('records the CPU affinity of pinned reports in the profile and the table', async () => {
	const screening = await csv();
	const confirmation = await csv(100, '10');
	for (const run of [screening, confirmation]) run.machine.cpuAffinity = '0xf';
	const baseline = buildBaseline([screening, confirmation]);
	expect(baseline.machine.cpuAffinity).toBe('0xf');
	expect(formatBaseline(baseline)).toContain('Chrome ran on the logical processors in CPU affinity mask 0xf.');

	const unpinned = buildBaseline([await csv()]);
	expect(unpinned.machine.cpuAffinity).toBeNull();
	expect(formatBaseline(unpinned)).not.toContain('CPU affinity');
});

it('excludes one chart from a named report and records which run lost it', async () => {
	const first = await chartRun(['bar', 'tin'], '2026-12-14T10:01:00.000Z');
	const rerun = await chartRun(['tin'], '2026-12-15T04:00:00.000Z');
	expect(() => buildBaseline([first, rerun])).toThrow(/duplicate/i);

	const result = buildBaseline([first, rerun], { exclusions: [{ report: 0, chart: 'tin' }] });

	expect(result.exclusions).toEqual([{ chart: 'tin', date: '2026-12-14T10:01:00.000Z' }]);
	const dates = chart => new Set(result.screening.summaries.filter(item => item.chart === chart).map(item => item.date));
	expect(dates('tin')).toEqual(new Set(['2026-12-15T04:00:00.000Z']));
	expect(dates('bar')).toEqual(new Set(['2026-12-14T10:01:00.000Z']));
	expect(formatBaseline(result)).toContain('Measurements of tin from the run started 2026-12-14T10:01:00.000Z are excluded.');
	expect(buildBaseline([first])).not.toHaveProperty('exclusions');
});

it.each([
	['an unknown chart', [{ report: 0, chart: 'tinn' }], /unknown chart/i],
	['a chart the report did not measure', [{ report: 1, chart: 'bar' }], /no bar measurements/i],
	['a report that was not supplied', [{ report: 2, chart: 'tin' }], /supplied report/i],
	['the same exclusion twice', [{ report: 0, chart: 'tin' }, { report: 0, chart: 'tin' }], /repeated/i],
])('rejects an exclusion of %s', async (_name, exclusions, pattern) => {
	const first = await chartRun(['bar', 'tin'], '2026-12-14T10:01:00.000Z');
	const rerun = await chartRun(['tin'], '2026-12-15T04:00:00.000Z');
	expect(() => buildBaseline([first, rerun], { exclusions })).toThrow(pattern);
});
