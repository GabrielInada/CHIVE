import { describe, expect, it } from 'vitest';
import { capacity, formatReport, runSeries, summarizeCsv } from '../../../scripts/bench/results.mjs';

function observation() {
	return {
		start: 100,
		feedback: 126,
		table: 255,
		measures: [
			{ name: 'chive:ingest', startTime: 110, duration: 80, detail: { ok: true } },
			{ name: 'chive:render', startTime: 200, duration: 20, detail: { ok: true, regions: ['workspace'] } },
			{ name: 'chive:filter', startTime: 205, duration: 10, detail: { ok: true } },
			{ name: 'chive:persist', startTime: 2200, duration: 110, detail: { ok: true } },
		],
		longTasks: [
			{ startTime: 0, duration: 75 },
			{ startTime: 115, duration: 50 },
			{ startTime: 170, duration: 80 },
			{ startTime: 2200, duration: 75 },
			{ startTime: 2400, duration: 90 },
		],
		longFrames: [
			{ startTime: 130, duration: 125, blockingDuration: 42 },
			{ startTime: 2195, duration: 85, blockingDuration: 25 },
		],
	};
}

describe('CSV timings', () => {
	it('counts the file selection task even when it began just before the change listener', () => {
		const raw = observation();
		raw.longTasks = [{ startTime: 98, duration: 101 }];
		expect(summarizeCsv(raw).blockedMs).toBe(51);
	});

	it('keeps load, feedback and backend times separate and counts only excess task time in the case', () => {
		expect(summarizeCsv(observation())).toEqual({
			loadMs: 155, feedbackMs: 26, ingestMs: 80, persistMs: 110,
			blockedMs: 55, longFrameBlockingMs: 67,
		});
	});

	it('distinguishes unavailable observers and missing feedback from zero blocked time', () => {
		const raw = { ...observation(), longTasks: null, longFrames: [], feedback: null };
		expect(summarizeCsv(raw)).toMatchObject({ blockedMs: null, longFrameBlockingMs: 0, feedbackMs: null });
	});

	it('reports long-frame blocking as unmeasured when a long task in the case has no long frame', () => {
		const raw = observation();
		raw.longFrames = [];
		expect(summarizeCsv(raw)).toMatchObject({ blockedMs: 55, longFrameBlockingMs: null });
	});

	it('does not let a later frame in the case stand in for the frame of a long task', () => {
		const raw = observation();
		raw.longTasks = [{ startTime: 170, duration: 80 }];
		raw.longFrames = [{ startTime: 2195, duration: 85, blockingDuration: 25 }];
		expect(summarizeCsv(raw).longFrameBlockingMs).toBeNull();
	});

	it('ignores a long task outside the case when checking for missing long frames', () => {
		const raw = observation();
		raw.longTasks = [{ startTime: 2400, duration: 90 }];
		expect(summarizeCsv(raw).longFrameBlockingMs).toBe(67);
	});

	it('rejects missing or failed steps and a preview that never became visible', () => {
		const raw = observation();
		expect(() => summarizeCsv({ ...raw, table: null })).toThrow(/table/);
		expect(() => summarizeCsv({ ...raw, measures: raw.measures.slice(0, -1) })).toThrow(/persist/);
		raw.measures[1].detail.regions = ['list'];
		expect(() => summarizeCsv(raw)).toThrow(/workspace/);
		raw.measures[0].detail.ok = false;
		expect(() => summarizeCsv(raw)).toThrow(/ingest/);
	});
});

const files = [100, 300, 1000].map(rows => ({ rows, sha256: String(rows) }));

describe('CSV capacity search', () => {
	it('labels single-trial results and separates missing measurements from measured zeros', () => {
		const cases = [
			{ rate: 1, rows: 100, loadMs: 300, ingestMs: 180, persistMs: 90, feedbackMs: null, blockedMs: 0 },
			{ rate: 4, rows: 100, error: 'Timed out' },
		];
		const report = formatReport({ cases, capacity: capacity(cases) });
		expect(report).toContain('One trial');
		expect(report).toContain('| 1× | 100 | 100 | 100 |');
		expect(report).toContain('| 4× | 100 | n/a | n/a |');
		expect(report).toContain('| 1× | 100 | 300.0 | n/a | 180.0 | 90.0 | 0.0 |');
		expect(report).toContain('Timed out');
	});

	it('keeps the first case over 10 seconds and restarts at the smallest size on the other profile', async () => {
		const cases = await runSeries(files, async ({ rows }, rate) => ({
			loadMs: rate === 1 && rows === 300 ? 10001 : 10 * rows,
			persistMs: 40,
			blockedMs: rate === 4 ? null : rows === 100 ? 5 : 0,
		}));
		expect(cases.map(c => [c.rate, c.rows])).toEqual([[1, 100], [1, 300], [4, 100], [4, 300], [4, 1000]]);
		expect(cases[1]).toMatchObject({ sha256: '300', loadMs: 10001 });
		const summary = capacity(cases);
		expect(summary).toEqual([
			{ rate: 1, testedRows: 300, loadRows: 100, unblockedRows: 300, firstUnblockedMissRows: 100 },
			{ rate: 4, testedRows: 1000, loadRows: 100, unblockedRows: null },
		]);
		expect(formatReport({ cases, capacity: summary })).toContain('| 1× | 300 | 100 | 300 (first miss at 100) |');
	});

	it('keeps errors and stops on slow saves without reporting a failed row count as a pass', async () => {
		const cases = await runSeries(files, async (_file, rate) => {
			if (rate === 1) throw new Error('Timed out waiting for the worker');
			return { loadMs: 1300, persistMs: 10001, blockedMs: 1 };
		});
		expect(cases).toHaveLength(2);
		expect(cases[0]).toMatchObject({ rate: 1, rows: 100, error: 'Timed out waiting for the worker' });
		expect(capacity(cases).map(c => c.loadRows)).toEqual([null, null]);
		const report = formatReport({ cases, capacity: capacity(cases) });
		expect(report).toContain('| 1× | 100 | n/a | n/a |');
		expect(report).toContain('| 4× | 100 | none | none |');
	});
});
