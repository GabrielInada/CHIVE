import { describe, expect, it } from 'vitest';
import {
	analyzePaired, calibrationKey, formatPairedReport, pairedPlan, readCalibration, roundOrders, runPaired,
} from '../../../scripts/bench/paired.mjs';

const plan = pairedPlan('10');
const files = [100, 300].map(rows => ({ rows, sha256: String(rows) }));

/** A deterministic stand-in for Math.random. */
function seeded(seed = 7) {
	let state = seed;
	return () => {
		state = (state * 1103515245 + 12345) % 2147483648;
		return state / 2147483648;
	};
}

/** Rounds of one chart case whose head time is base time × ratio. */
function rounds(ratios, { base = 100, rows = 100, rate = 4, metric = 'renderMs' } = {}) {
	const variant = { chart: 'bar', mode: 'automatic', rate, rows, sha256: String(rows) };
	return ratios.flatMap((ratio, index) => [
		{ ...variant, arm: 'base', trial: index + 1, [metric]: base },
		{ ...variant, arm: 'head', trial: index + 1, [metric]: base * ratio },
	]);
}

describe('paired plan and order', () => {
	it('accepts a screening, a confirmation and a declared extension', () => {
		expect(plan).toEqual({ rounds: 10, required: 9, warmups: 1 });
		expect(pairedPlan('5')).toEqual({ rounds: 5, required: 5, warmups: 1 });
		expect(pairedPlan('20')).toEqual({ rounds: 20, required: 16, warmups: 1 });
		for (const value of ['1', '9', '10.0', '']) expect(() => pairedPlan(value)).toThrow(/--rounds/);
	});

	it('puts each arm first in half of the rounds, in a random order', () => {
		const orders = roundOrders(10, seeded());
		expect(orders.filter(order => order[0] === 'base')).toHaveLength(5);
		expect(orders.every(order => [...order].sort().join() === 'base,head')).toBe(true);
		expect(orders.map(order => order[0])).not.toEqual([...Array(5).fill('base'), ...Array(5).fill('head')]);
		expect(roundOrders(10, seeded())).toEqual(orders);
		const odd = roundOrders(5, seeded()).filter(order => order[0] === 'base').length;
		expect([2, 3]).toContain(odd);
	});
});

describe('paired runs', () => {
	it('warms up each arm, then runs the rounds of one case at each size and CPU profile', async () => {
		const calls = [];
		const cases = await runPaired([{ variant: { chart: 'bar', mode: 'automatic' }, files }], async (file, rate, variant, trial) => {
			calls.push([rate, file.rows, variant.arm, trial]);
			return { renderMs: variant.arm === 'head' ? 50 : 100 };
		}, plan, seeded());
		expect(cases).toHaveLength(2 * 2 * 22);
		expect(calls.slice(0, 2)).toEqual([[1, 100, 'base', 0], [1, 100, 'head', 0]]);
		const firstCase = calls.slice(2, 22);
		for (let round = 1; round <= 10; round++) {
			expect(firstCase.filter(call => call[3] === round).map(call => call[2]).sort()).toEqual(['base', 'head']);
		}
		expect(firstCase.filter((call, index) => index % 2 === 0 && call[2] === 'base')).toHaveLength(5);
		expect([...new Set(calls.map(call => `${call[0]}/${call[1]}`))]).toEqual(['1/100', '1/300', '4/100', '4/300']);
		expect(cases[0]).toMatchObject({ chart: 'bar', mode: 'automatic', arm: 'base', rate: 1, rows: 100, trial: 0 });
	});

	it('stops a case after a failed trial, also at larger sizes, and resumes at the next CPU profile', async () => {
		const cases = await runPaired([{ variant: { chart: 'bar', mode: 'automatic' }, files }], async (_file, rate, variant, trial) => {
			if (rate === 1 && variant.arm === 'head' && trial === 3) throw new Error('chart failed');
			return { renderMs: 100 };
		}, plan, seeded());
		const slow = cases.filter(item => item.rate === 1);
		expect(slow.at(-1)).toMatchObject({ arm: 'head', trial: 3, error: 'chart failed', rows: 100 });
		expect(slow.some(item => item.rows === 300)).toBe(false);
		expect(cases.filter(item => item.rate === 4)).toHaveLength(44);
	});
});

describe('paired analysis', () => {
	const faster = [0.70, 0.72, 0.74, 0.76, 0.78, 0.80, 0.82, 0.84, 0.86, 1.02];

	it('reports the median ratio, the interval between the 2nd smallest and 2nd largest and the wins', () => {
		const [result] = analyzePaired(rounds(faster), plan);
		expect(result).toMatchObject({
			chart: 'bar', mode: 'automatic', rate: 4, rows: 100, metric: 'renderMs', rounds: 10, complete: true,
			faster: 9, slower: 0, threshold: 0.05, calibrated: false, verdict: 'proven improvement',
		});
		expect(result.medianRatio).toBeCloseTo(0.79);
		expect(result.interval[0]).toBeCloseTo(0.72);
		expect(result.interval[1]).toBeCloseTo(0.86);
		expect(result.excursion).toBeCloseTo(0.28);
		expect(result.base).toMatchObject({ median: 100, count: 10 });
		expect(result.head.median).toBeCloseTo(79);
	});

	it('needs 9 of 10 rounds beyond t in either direction', () => {
		const eight = [0.70, 0.72, 0.74, 0.76, 0.78, 0.80, 0.82, 0.84, 0.97, 1.02];
		expect(analyzePaired(rounds(eight), plan)[0]).toMatchObject({ faster: 8, verdict: 'no proven change' });
		const atThreshold = [0.70, 0.72, 0.74, 0.76, 0.78, 0.80, 0.82, 0.84, 0.95, 1.02];
		expect(analyzePaired(rounds(atThreshold), plan)[0]).toMatchObject({ faster: 8, verdict: 'no proven change' });
		const slower = faster.map(ratio => 2 - ratio);
		expect(analyzePaired(rounds(slower), plan)[0]).toMatchObject({ slower: 9, verdict: 'proven regression' });
	});

	it('raises t to the A/A excursion for the same case, size and metric', () => {
		const [aa] = analyzePaired(rounds([0.75, 0.85, 0.9, 0.95, 1, 1, 1.05, 1.1, 1.15, 1.25]), plan);
		const thresholds = new Map([[calibrationKey(aa, 'renderMs'), aa.excursion]]);
		const [result] = analyzePaired(rounds(faster), plan, { thresholds });
		expect(result.threshold).toBeCloseTo(0.15);
		expect(result).toMatchObject({ calibrated: true, faster: 8, verdict: 'no proven change' });
		const other = analyzePaired(rounds(faster, { rows: 300 }), plan, { thresholds })[0];
		expect(other).toMatchObject({ calibrated: false, threshold: 0.05 });
	});

	it('marks a five round screening as promising only', () => {
		const screening = pairedPlan('5');
		expect(analyzePaired(rounds([0.7, 0.75, 0.8, 0.85, 0.9]), screening)[0].verdict).toBe('promising improvement');
		expect(analyzePaired(rounds([0.7, 0.75, 0.8, 0.85, 0.96]), screening)[0].verdict).toBe('no proven change');
	});

	it('uses the 5th and 16th of 20 ratios for a declared extension', () => {
		const ratios = [...Array(16).fill(0.8), 1, 1, 1, 1];
		const [result] = analyzePaired(rounds(ratios), pairedPlan('20'));
		expect(result.interval).toEqual([0.8, 0.8]);
		expect(result.verdict).toBe('proven improvement');
	});

	it('leaves a case incomplete when a round has a failure, a prompt or a zero base time', () => {
		const failed = rounds(faster);
		failed[3].error = 'chart failed';
		expect(analyzePaired(failed, plan)[0]).toMatchObject({ rounds: 9, complete: false, interval: null, verdict: 'incomplete' });
		const prompted = rounds(faster);
		prompted[0].promptMs = 400;
		expect(analyzePaired(prompted, plan)[0].verdict).toBe('incomplete');
		expect(analyzePaired(rounds(faster, { base: 0 }), plan)[0]).toMatchObject({ rounds: 0, medianRatio: null });
	});

	it('ignores warm-ups and reads app step totals from the recorded measures', () => {
		const cases = rounds(faster).map(item => ({
			...item, observation: { measures: [
				{ name: 'chive:render', duration: item.renderMs / 2 },
				{ name: 'chive:render', duration: item.renderMs / 2 },
				{ name: 'chive:filter', duration: 1 },
			] },
		}));
		cases.unshift({ ...cases[0], trial: 0, renderMs: 5000 }, { ...cases[1], trial: 0, renderMs: 1 });
		const [result] = analyzePaired(cases, plan, { metric: 'renderStepMs' });
		expect(result).toMatchObject({ metric: 'renderStepMs', rounds: 10, verdict: 'proven improvement' });
		expect(result.base.median).toBe(100);
	});

	it('defaults to the target metric of each case', () => {
		const interaction = rounds(faster, { metric: 'responseMs' }).map(item => ({ ...item, operation: 'click' }));
		expect(analyzePaired(interaction, plan)[0].metric).toBe('responseMs');
	});
});

describe('A/A calibration', () => {
	const machine = { cpu: 'Test CPU', cpuAffinity: '0xf', chrome: 'HeadlessChrome/159.0.1.2', date: '2026-12-16T00:00:00.000Z' };
	const [aaCase] = analyzePaired(rounds([0.88, 0.9, 0.95, 1, 1, 1, 1, 1.05, 1.08, 1.2]), plan);
	const aaRun = { machine, paired: { aa: true, rounds: 10 }, comparisons: [aaCase, { ...aaCase, rows: 300, complete: false }] };

	it('maps each complete A/A case to its excursion', () => {
		const thresholds = readCalibration(aaRun, plan, { ...machine, chrome: 'HeadlessChrome/159.0.9.9' });
		expect([...thresholds.keys()]).toEqual([calibrationKey(aaCase, 'renderMs')]);
		expect(thresholds.get(calibrationKey(aaCase, 'renderMs'))).toBeCloseTo(0.1);
	});

	it('rejects a paired comparison, other rounds, CPU, affinity or Chrome major version', () => {
		expect(() => readCalibration({ ...aaRun, paired: { aa: false, rounds: 10 } }, plan, machine)).toThrow(/A\/A run/);
		expect(() => readCalibration(aaRun, pairedPlan('20'), machine)).toThrow(/--rounds 20/);
		expect(() => readCalibration(aaRun, plan, { ...machine, cpu: 'Other' })).toThrow(/different CPU\./);
		expect(() => readCalibration(aaRun, plan, { ...machine, cpuAffinity: null })).toThrow(/CPU affinity/);
		expect(() => readCalibration(aaRun, plan, { ...machine, chrome: 'HeadlessChrome/160.0.1.2' })).toThrow(/Chrome major/);
	});
});

describe('paired report', () => {
	const machine = { chrome: 'HeadlessChrome/159.0.1.2', cpuAffinity: '0xf' };
	const arms = {
		base: { ref: 'develop', sha: 'a'.repeat(40), dirty: false },
		head: { ref: null, sha: 'b'.repeat(40), dirty: true },
	};

	it('names both commits, the order scheme, t and an uncalibrated verdict', () => {
		const cases = rounds(faster());
		cases.push({ chart: 'bar', mode: 'automatic', rate: 4, rows: 300, arm: 'head', trial: 0, error: 'chart | failed' });
		const comparisons = analyzePaired(cases, plan);
		const text = formatPairedReport({ machine, paired: { ...arms, aa: false, rounds: 10, required: 9, calibration: null }, comparisons, cases });
		expect(text).toContain('# Paired comparison');
		expect(text).toContain('Base: develop (aaaaaaa). Head: the working tree at bbbbbbb with uncommitted changes.');
		expect(text).toContain('from the 2nd smallest to the 2nd largest of 10 ratios');
		expect(text).toContain('no verdict counts as a claim');
		expect(text).toContain('CPU affinity mask 0xf');
		expect(text).toContain('| render | bar | automatic | 4× | 100 | renderMs | 100.0 | 79.0 | 0.790 | 0.720 to 0.860 | 28.0% | 9/10 | 0/10 | 5.0% floor | proven improvement (uncalibrated) |');
		expect(text).toContain('- render, bar, automatic, 4×, 100 rows: 0.700 0.720');
		expect(text).toContain('- render, bar, automatic, 4×, 300 rows, head warm-up: chart | failed');
	});

	it('titles an A/A run and explains how to use its excursion', () => {
		const comparisons = analyzePaired(rounds(faster()), plan);
		const text = formatPairedReport({
			machine: { chrome: 'HeadlessChrome/159.0.1.2' },
			paired: { base: arms.base, head: { ...arms.base }, aa: true, rounds: 10, required: 9, calibration: null }, comparisons, cases: [],
		});
		expect(text).toContain('# A/A calibration');
		expect(formatPairedReport({
			machine, paired: { ...arms, aa: false, rounds: 5, required: 5, calibration: null }, comparisons: [], cases: [],
		})).toContain('from the smallest to the largest of 5 ratios');
		expect(text).toContain('t is the larger of 5% and the excursion');
		expect(text).toContain('without CPU affinity');
		expect(text).toContain('| proven improvement |');
	});

	function faster() {
		return [0.70, 0.72, 0.74, 0.76, 0.78, 0.80, 0.82, 0.84, 0.86, 1.02];
	}
});
