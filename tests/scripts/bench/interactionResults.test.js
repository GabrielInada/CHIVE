import { describe, expect, it } from 'vitest';
import {
	formatInteractionReport, interactionCapacity, runInteractions, selectInteractions, summarizeInteraction,
} from '../../../scripts/bench/interactionResults.mjs';

const files = [100, 300, 1000].map(rows => ({ rows, sha256: String(rows) }));
const discrete = {
	start: 100, end: 162, longTasks: [{ startTime: 95, duration: 105 }], longFrames: null,
	events: [{ name: 'click', startTime: 45, duration: 144 }, { name: 'pointerover', startTime: 100, duration: 32 },
		{ name: 'click', startTime: 100, duration: 40 }],
	measures: [],
};
const motion = { ...discrete, end: 182, frames: [98, 114, 130, 162, 178] };

describe('interaction series', () => {
	it('selects distinct operations, respects chart subsets and rejects impossible requests', () => {
		const all = selectInteractions('all');
		expect([...new Set(all.map(item => item.operation))]).toEqual(expect.arrayContaining([
			'hover', 'click', 'filter', 'pan', 'zoom', 'drag', 'color', 'simulation',
		]));
		expect(selectInteractions('zoom,zoom', ['network'])).toEqual([{ operation: 'zoom', chart: 'network' }]);
		expect(selectInteractions('filter')).toEqual([{ operation: 'filter', chart: 'preview' }]);
		for (const value of ['all,pan', 'hover,', 'toString']) expect(() => selectInteractions(value)).toThrow(/interaction/i);
		expect(() => selectInteractions('pan', ['bar'])).toThrow(/interaction/i);
		expect(() => selectInteractions('all', ['line'])).toThrow(/interaction/i);
	});

	it('stops only the affected operation, mode and CPU profile on a timeout', async () => {
		const selected = selectInteractions('hover,click,filter');
		const result = await runInteractions(files, selected, async ({ rows }, rate, { operation, mode }) => ({
			elapsedMs: rows === 300 && rate === 1 && operation === 'hover' && mode === 'full' ? 10001 : 35,
			responseMs: 35, blockedMs: 0,
		}));
		expect(result).toHaveLength(29);
		expect(result.filter(item => item.error)).toMatchObject([
			{ rows: 300, rate: 1, operation: 'hover', mode: 'full', error: expect.stringMatching(/10 s/) },
		]);
		expect(interactionCapacity(result)).toContainEqual(expect.objectContaining({
			chart: 'scatter', rate: 1, operation: 'hover', mode: 'full', testedRows: 300, targetRows: 100,
		}));
	});

	it('reports missing, blocked, failed and over-budget trials separately', () => {
		const trial = { chart: 'network', operation: 'zoom', rate: 4, mode: 'automatic' };
		const cases = [
			{ ...trial, rows: 100, maxFrameMs: 16.7, blockedMs: 3 },
			{ ...trial, rows: 300, maxFrameMs: 25.1, blockedMs: 0 },
			{ ...trial, rows: 3000, promptMs: 52, geometry: { nodes: 50, links: 3000, drawn: false } },
			{ ...trial, rows: 3000, mode: 'full', error: 'No | motion', blockedMs: 0 },
			{ ...trial, operation: 'click', chart: 'scatter', rows: 100, responseMs: 100.1, blockedMs: null },
		];
		const capacity = interactionCapacity(cases);
		expect(capacity[0]).toMatchObject({ targetRows: 100, unblockedRows: 300 });
		expect(capacity[1]).toMatchObject({ targetRows: null, unblockedRows: null });
		const report = formatInteractionReport({ capacity, cases });
		expect(report).toContain('| zoom | network | automatic | 4× | 3000 | 100 | 300 (first miss at 100) |');
		expect(report).toContain('50 nodes, 3000 links (prompt)');
		expect(report).toContain('No \\| motion');
		expect(report).toContain('none');
		expect(report).toContain('n/a');
	});
});

describe('interaction observations', () => {
	it('matches Event Timing to the measured input, independently of the visible result', () => {
		expect(summarizeInteraction('click', discrete)).toMatchObject({
			eventMs: 40, responseMs: 62, blockedMs: 17, longFrameBlockingMs: null,
		});
		expect(summarizeInteraction('hover', discrete).eventMs).toBe(32);
		expect(summarizeInteraction('hover', { ...discrete, events: [] })).toMatchObject({ eventMs: null, eventStatus: 'unobserved' });
		expect(summarizeInteraction('click', { ...discrete, events: null })).toMatchObject({ eventMs: null, eventStatus: 'unsupported' });
	});

	it('requires successful filter derivation and redraw, excluding setup and save from the response', () => {
		expect(() => summarizeInteraction('filter', discrete)).toThrow(/filter/);
		const measures = [
			{ name: 'chive:filter', duration: 9, detail: { ok: true } },
			{ name: 'chive:render', duration: 16, detail: { ok: true, regions: ['workspace'] } },
			{ name: 'chive:persist', startTime: 2200, duration: 80, detail: { ok: true } },
		];
		expect(summarizeInteraction('filter', { ...discrete, measures })).toMatchObject({ responseMs: 62, eventMs: 40 });
	});

	it('counts a single missed frame and never interprets missing or stale observations as success', () => {
		expect(summarizeInteraction('pan', motion)).toMatchObject({
			maxFrameMs: 32, overBudgetFrames: 1, responseMs: null, eventMs: null,
		});
		for (const frames of [[], [108], [105, 104], [100, NaN]]) {
			expect(() => summarizeInteraction('simulation', { ...motion, frames })).toThrow(/frame/i);
		}
		expect(() => summarizeInteraction('hover', { ...discrete, end: null })).toThrow(/timing/i);
	});

	it('does not give smooth idle frames credit for throttled color changes', () => {
		const observation = { ...motion, frames: [100, 116, 132, 148, 164, 180], inputs: 5, updates: [116, 180] };
		const result = summarizeInteraction('color', observation);
		expect(result).toMatchObject({ maxFrameMs: 16, maxPreviewGapMs: 64 });
		const cases = [{ ...result, observation, operation: 'color', chart: 'bar', rows: 100, rate: 1, mode: 'automatic' }];
		const capacity = interactionCapacity(cases);
		expect(capacity[0].targetRows).toBeNull();
		expect(formatInteractionReport({ cases, capacity })).toContain('2 of 5');
	});

	it('treats 16.7 ms as inclusive after subtracting fractional page timestamps', () => {
		const result = summarizeInteraction('zoom', { ...motion, frames: [100, 116.7, 133.4, 150.1] });
		expect(result).toMatchObject({ maxFrameMs: 16.7, overBudgetFrames: 0 });
	});

	it('includes the first wait for a preview when judging update gaps', () => {
		const result = summarizeInteraction('color', { ...motion, frames: [100, 116, 132, 148, 164, 180], updates: [148, 164, 180] });
		expect(result.maxPreviewGapMs).toBe(48);
	});

	it('counts a slow input even if the visibility estimate is under 100 ms', () => {
		const trial = { operation: 'filter', chart: 'preview', rate: 1, mode: 'automatic', responseMs: 96, blockedMs: 0 };
		const cases = [{ ...trial, rows: 100, eventMs: null }, { ...trial, rows: 300, eventMs: 104 }];
		expect(interactionCapacity(cases)[0]).toMatchObject({ targetRows: 100, unblockedRows: 300 });
	});
});
