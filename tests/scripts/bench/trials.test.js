import { describe, expect, it } from 'vitest';
import { runCharts } from '../../../scripts/bench/chartResults.mjs';
import { runInteractions, selectInteractions } from '../../../scripts/bench/interactionResults.mjs';
import { runSeries } from '../../../scripts/bench/results.mjs';
import { analyzeTrials, distribution, trialPlan } from '../../../scripts/bench/trials.mjs';

const files = [100, 300].map(rows => ({ rows, sha256: String(rows) }));
const screen = trialPlan('5');
const confirm = trialPlan('10');

describe('trial schedule', () => {
	it('leaves a quick check at one attempt and validates the two repeated protocols', () => {
		expect(trialPlan()).toEqual({ trials: 1, warmups: 0, required: 1 });
		expect(screen).toEqual({ trials: 5, warmups: 1, required: 4 });
		expect(confirm).toEqual({ trials: 10, warmups: 1, required: 9 });
		for (const input of ['0', '2', '6', '-5', '', '5.0', '1e1']) expect(() => trialPlan(input)).toThrow(/--trials/);
	});

	it('warms up each size independently and retains the warm-up outside the five measurements', async () => {
		const cases = await runSeries(files, async (_file, rate, _variant, trial) => ({
			loadMs: trial === 0 ? 8000 : 100 * trial * rate, blockedMs: 0,
		}), [{}], screen);
		expect(cases).toHaveLength(24);
		expect(cases.slice(0, 6).map(item => item.trial)).toEqual([0, 1, 2, 3, 4, 5]);
		expect(cases.filter(item => item.trial === 0).map(item => [item.rate, item.rows]))
			.toEqual([[1, 100], [1, 300], [4, 100], [4, 300]]);
		const { summaries, capacity } = analyzeTrials(cases, screen);
		expect(summaries).toHaveLength(4);
		expect(summaries[0].metrics.loadMs).toEqual({ count: 5, median: 300, q1: 200, q3: 400, iqr: 200 });
		expect(capacity).toEqual([
			{ rate: 1, testedRows: 300, loadRows: 300, unblockedRows: 300 },
			{ rate: 4, testedRows: 300, loadRows: null, unblockedRows: 300 },
		]);
	});

	it('balances the order of paired modes and isolates a failure during warm-up', async () => {
		const cases = await runCharts(files, ['scatter'], async (_file, rate, { mode }, trial) => {
			if (trial === 0 && rate === 1 && mode === 'full') throw new Error('bad setup');
			return { renderMs: 900, blockedMs: 0 };
		}, screen);
		const full = cases.filter(item => item.mode === 'full' && item.rate === 1);
		expect(full).toMatchObject([{ trial: 0, rows: 100, error: 'bad setup' }]);
		const other = cases.filter(item => item.rate === 4 && item.rows === 100);
		expect(other.filter(item => item.trial === 1).map(item => item.mode)).toEqual(['automatic', 'full']);
		expect(other.filter(item => item.trial === 2).map(item => item.mode)).toEqual(['full', 'automatic']);
		const { capacity } = analyzeTrials(cases, screen);
		expect(capacity).toContainEqual({ chart: 'scatter', mode: 'full', rate: 1, testedRows: 100, renderRows: null, unblockedRows: null });
		expect(capacity).toContainEqual({ chart: 'scatter', mode: 'full', rate: 4, testedRows: 300, renderRows: 300, unblockedRows: 300 });
	});

	it('keeps a timed-out final attempt from qualifying even after four fast passes', async () => {
		const cases = await runInteractions(files, selectInteractions('filter'), async (_file, rate, _variant, trial) => ({
			responseMs: 90, elapsedMs: trial === 5 && rate === 1 ? 10001 : 90, blockedMs: 0,
		}), screen);
		expect(cases.filter(item => item.rate === 1)).toHaveLength(6);
		expect(cases[5].error).toMatch(/10 s/);
		const { summaries, capacity } = analyzeTrials(cases, screen);
		expect(summaries[0]).toMatchObject({ completed: 4, target: { passes: 4, passed: null } });
		expect(capacity[0]).toMatchObject({ testedRows: 100, targetRows: null, unblockedRows: null });
		expect(capacity[1]).toMatchObject({ testedRows: 300, targetRows: 300, unblockedRows: 300 });
	});

	it('stops on a slow CSV save without promoting an incomplete set', async () => {
		const cases = await runSeries(files, async (_file, _rate, _variant, trial) => ({
			loadMs: 900, blockedMs: 0, persistMs: trial === 3 ? 10001 : 20,
		}), [{}], screen);
		expect(cases).toHaveLength(8);
		expect(analyzeTrials(cases, screen).capacity[0]).toMatchObject({ testedRows: 100, loadRows: null, unblockedRows: null });
	});
});

describe('capacity from repeated observations', () => {
	const inputs = [100, 300, 1000, 3000].map(rows => ({ rows, sha256: String(rows) }));

	it('flags only the first smaller miss for each target while keeping the largest pass', async () => {
		const cases = await runSeries(inputs, async ({ rows }, rate) => ({
			loadMs: rate === 1 && (rows === 300 || rows === 1000) ? 1200 : 500,
			blockedMs: rate === 4 && rows === 1000 ? 10 : 0,
		}), [{}], screen);
		expect(analyzeTrials(cases, screen).capacity).toEqual([
			{ rate: 1, testedRows: 3000, loadRows: 3000, unblockedRows: 3000, firstTargetMissRows: 300 },
			{ rate: 4, testedRows: 3000, loadRows: 3000, unblockedRows: 3000, firstUnblockedMissRows: 1000 },
		]);
	});

	it('ignores prompts, missing observations and misses above the largest pass', async () => {
		const cases = await runCharts(inputs, ['network'], async ({ rows }) => {
			if (rows === 100) return { promptMs: 12 };
			return { renderMs: rows === 3000 ? 1500 : 200, blockedMs: rows === 300 ? null : 0 };
		}, screen);
		expect(analyzeTrials(cases, screen).capacity[0]).toEqual({
			chart: 'network', mode: 'automatic', rate: 1, testedRows: 3000, renderRows: 1000, unblockedRows: 3000,
		});
	});

	it('rejects pooling different inputs or counting one measured attempt twice', async () => {
		const cases = await runSeries(files, async () => ({ loadMs: 17 }), [{}], screen);
		const changed = cases.map(item => ({ ...item }));
		changed[4].sha256 = 'different';
		expect(() => analyzeTrials(changed, screen)).toThrow(/hash/i);
		changed[4] = cases[3];
		expect(() => analyzeTrials(changed, screen)).toThrow(/trial/i);
	});

	it('does not use the four of five rule to excuse a final save past the hard stop', async () => {
		const cases = await runSeries(files, async (_file, _rate, _variant, trial) => ({
			loadMs: 100, persistMs: trial === 5 ? 10001 : 20, blockedMs: 0,
		}), [{}], screen);
		const { capacity } = analyzeTrials(cases, screen);
		expect(capacity[0]).toMatchObject({ testedRows: 100, loadRows: null, unblockedRows: null });
	});

	it('interpolates quartiles on sorted values and omits unavailable measurements', () => {
		const values = [60, 20, null, 0, 40, undefined, NaN];
		expect(distribution(values)).toEqual({ count: 4, median: 30, q1: 15, q3: 45, iqr: 30 });
		expect(values[0]).toBe(60);
		expect(distribution([null])).toBeNull();
	});

	it('requires nine of ten for confirmation, independently for each target', async () => {
		const cases = await runCharts(files, ['bar'], async ({ rows }, _rate, _variant, trial) => ({
			renderMs: trial <= (rows === 100 ? 9 : 8) ? 1000 : 1001,
			blockedMs: trial === 10 ? 3 : 0,
		}), confirm);
		const { summaries, capacity } = analyzeTrials(cases, confirm);
		expect(summaries[1]).toMatchObject({
			target: { passes: 8, passed: false }, unblocked: { passes: 9, passed: true },
			metrics: { renderMs: { median: 1000, count: 10 } },
		});
		expect(capacity[0]).toMatchObject({ renderRows: 100, unblockedRows: 300 });
	});

	it('applies both color criteria to the same trial and keeps missing task evidence unavailable', async () => {
		const cases = await runInteractions(files, selectInteractions('color', ['bar']), async ({ rows }, _rate, _variant, trial) => ({
			maxFrameMs: trial === 2 ? 30 : 16, maxPreviewGapMs: trial === 3 && rows === 300 ? 31 : 16,
			blockedMs: trial === 1 ? null : 0,
		}), screen);
		const { summaries, capacity } = analyzeTrials(cases, screen);
		expect(summaries[1]).toMatchObject({ target: { passes: 3, passed: false }, unblocked: { passes: 4, passed: null } });
		expect(capacity[0]).toMatchObject({ targetRows: 100, unblockedRows: null });
	});

	it('excludes prompts and does not borrow setup render timings for interactions', async () => {
		const cases = await runInteractions(files, selectInteractions('simulation'), async (_file, _rate, { mode }) =>
			mode === 'automatic' ? { promptMs: 25, blockedMs: 0 } : { renderMs: 15, maxFrameMs: 30, blockedMs: 0 }, screen);
		const { summaries, capacity } = analyzeTrials(cases, screen);
		expect(summaries.find(item => item.mode === 'automatic')).toMatchObject({ prompts: 5, completed: 0, target: { passed: null } });
		expect(capacity.find(item => item.mode === 'automatic')).toMatchObject({ targetRows: null, unblockedRows: null });
		expect(capacity.find(item => item.mode === 'full')).toMatchObject({ targetRows: null, unblockedRows: 300 });
	});

	it('does not credit a color set with a missing update observation', async () => {
		const cases = await runInteractions(files, selectInteractions('color', ['bar']), async (_file, _rate, _variant, trial) => ({
			maxFrameMs: 16, maxPreviewGapMs: trial === 4 ? null : 16, blockedMs: 0,
		}), screen);
		const { summaries, capacity } = analyzeTrials(cases, screen);
		expect(summaries[0].target).toEqual({ observed: 4, passes: 4, passed: null });
		expect(capacity[0]).toMatchObject({ targetRows: null, unblockedRows: 300 });
	});

	it('fails motion only for a dropped frame, so display jitter above 16.7 ms still passes', async () => {
		const cases = await runInteractions(files, selectInteractions('pan', ['pie']), async ({ rows }) => ({
			maxFrameMs: rows === 100 ? 25 : 25.1, blockedMs: 0,
		}), screen);
		const { capacity } = analyzeTrials(cases, screen);
		expect(capacity.find(item => item.rate === 1)).toMatchObject({ targetRows: 100 });
	});

	it('applies the dropped-frame limit to color preview gaps too', async () => {
		const cases = await runInteractions(files, selectInteractions('color', ['bar']), async ({ rows }) => ({
			maxFrameMs: 16.9, maxPreviewGapMs: rows === 100 ? 25 : 33.4, blockedMs: 0,
		}), screen);
		const { capacity } = analyzeTrials(cases, screen);
		expect(capacity.find(item => item.rate === 1)).toMatchObject({ targetRows: 100 });
	});
});
