import { expect, it } from 'vitest';
import {
	runInteractions, selectInteractions, selectPreviewIntervals, summarizeInteraction,
} from '../../../scripts/bench/interactionResults.mjs';
import { analyzeTrials, trialPlan } from '../../../scripts/bench/trials.mjs';
import { formatTrialReport } from '../../../scripts/bench/trialReport.mjs';

const files = [{ rows: 100, sha256: 'abc' }];
const targets = selectInteractions('color', ['bar']);
const screen = trialPlan('5');

it('accepts distinct whole millisecond waits only for a core color comparison', () => {
	const options = { interactions: 'color', datasets: 'core', 'preview-ms': '50,16,0,50' };
	expect(selectPreviewIntervals({})).toEqual([]);
	expect(selectPreviewIntervals(options)).toEqual([50, 16, 0]);
	for (const value of ['', '16,', '-1', '16.5', '0x10', '1e2', '10000']) {
		expect(() => selectPreviewIntervals({ ...options, 'preview-ms': value })).toThrow(/--preview-ms/);
	}
	for (const invalid of [{ interactions: undefined }, { interactions: 'color,zoom' }, { datasets: 'all' }]) {
		expect(() => selectPreviewIntervals({ ...options, ...invalid })).toThrow(/--preview-ms/);
	}
});

it('interleaves the unmodified app with candidates and scores each interval separately', async () => {
	const cases = await runInteractions(files, targets, async (_file, rate, { previewMs }, trial) => ({
		maxFrameMs: rate * 16, maxPreviewGapMs: previewMs ?? 133, blockedMs: 0,
		colorsShown: trial === 0 ? 1 : previewMs === null ? 5 : 24,
		elapsedMs: previewMs === null ? 500 : 400,
	}), screen, [16, 50]);
	expect(cases).toHaveLength(36);
	const order = trial => cases.filter(item => item.rate === 1 && item.trial === trial).map(item => item.previewMs);
	expect(order(1)).toEqual([null, 16, 50]);
	expect(order(2)).toEqual([50, 16, null]);
	const results = analyzeTrials(cases, screen);
	expect(results.summaries).toHaveLength(6);
	expect(results.summaries[0]).toMatchObject({
		previewMs: null, metrics: { colorsShown: { count: 5, median: 5 }, maxPreviewGapMs: { median: 133 } },
	});
	expect(results.capacity.filter(item => item.targetRows)).toMatchObject([{ previewMs: 16, rate: 1, targetRows: 100 }]);
	const report = formatTrialReport({ cases, policy: screen, ...results });
	expect(report).toContain('| Preview | Operation |');
	expect(report).toContain('| App default | color | bar | automatic | 1× | 100 | none | 100 |');
	expect(report).toContain('| 16 ms | color | bar | automatic | 1× | 100 | 100 | 100 |');
	expect(report).toContain('Colors shown');
	expect(report).toContain('Elapsed');
	expect(report).toContain('24.0 (0.0)');
});

it('keeps default and zero wait distinct in exploratory results, even after a stop', async () => {
	const policy = trialPlan();
	const cases = await runInteractions(files, selectInteractions('color', ['tin']), async (_file, rate, { mode, previewMs }) => {
		if (previewMs === 0 && rate === 4 && mode === 'full') throw new Error('timeout');
		return { maxFrameMs: 20, maxPreviewGapMs: 80, blockedMs: 0 };
	}, policy, [0]);
	const results = analyzeTrials(cases, policy);
	expect(results.capacity).toHaveLength(8);
	const report = formatTrialReport({ cases, policy, ...results });
	expect(report).toContain('exploratory');
	expect(report).not.toContain('confirmation');
	expect(report).toContain('| 0 ms | color | tin | full | 4× | 100 | n/a | n/a |');
	expect(report).toContain('| 0 ms | color | tin | full | 4× | 100 | trial 1 | timeout |');
	expect(report).toContain('| App default | color | tin | full | 4× | 100 | none | 100 |');
});

it('counts observed color changes independently from the number of input events', () => {
	const result = summarizeInteraction('color', {
		start: 100, end: 164, inputs: 4, frames: [100, 116, 132, 148, 164], updates: [116, 164],
	});
	expect(result).toMatchObject({ colorsShown: 2, maxPreviewGapMs: 48, elapsedMs: 64 });
});

it('leaves the standard color benchmark unchanged without candidates', async () => {
	const cases = await runInteractions(files, targets, async () => ({ maxFrameMs: 25, maxPreviewGapMs: 45 }), screen);
	expect(cases).toHaveLength(12);
	const results = analyzeTrials(cases, screen);
	for (const item of [...cases, ...results.summaries, ...results.capacity]) expect(item).not.toHaveProperty('previewMs');
	expect(formatTrialReport({ cases, policy: screen, ...results })).not.toContain('| Preview |');
});
