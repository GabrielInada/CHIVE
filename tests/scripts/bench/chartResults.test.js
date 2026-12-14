import { describe, expect, it } from 'vitest';
import { SUPPORTED_WORKSPACE_CHART_TYPES } from '../../../src/charts/registries/workspace.js';
import { getRenderLimits } from '../../../src/charts/shared/renderBudget.js';
import { collectChartResult } from '../../../scripts/bench/chart.mjs';
import { CORE_BINDINGS, selectCharts } from '../../../scripts/bench/chartCases.mjs';
import { chartCapacity, formatChartReport, runCharts, summarizeChart } from '../../../scripts/bench/chartResults.mjs';

const files = [100, 300, 1000].map(rows => ({ rows, sha256: String(rows) }));

describe('core chart experiments', () => {
	it('binds every workspace chart and runs both modes only for charts with a limit', async () => {
		const charts = selectCharts('all');
		expect(charts).toEqual(SUPPORTED_WORKSPACE_CHART_TYPES);
		expect(Object.keys(CORE_BINDINGS).sort()).toEqual([...charts].sort());
		const cases = await runCharts(files.slice(0, 1), charts, async () => ({ renderMs: 30 }));
		for (const chart of charts) {
			for (const rate of [1, 4]) {
				const matching = cases.filter(item => item.chart === chart && item.rate === rate);
				expect(matching.map(item => item.mode)).toEqual(getRenderLimits()[chart] ? ['automatic', 'full'] : ['automatic']);
				expect(matching.every(item => item.sha256 === '100')).toBe(true);
			}
		}
	});

	it('uses explicit bindings and accepts only known chart names', () => {
		expect(selectCharts('line,scatter,line')).toEqual(['line', 'scatter']);
		for (const invalid of ['scatter,', 'toString', 'all,line']) expect(() => selectCharts(invalid)).toThrow(/chart/i);
		expect(CORE_BINDINGS.network).toEqual({ source: 'source', target: 'target', weight: 'value', group: null });
		expect(CORE_BINDINGS.bubble).toMatchObject({
			category: 'category', valueColumn: 'value', measureMode: 'sum', topN: 0, nestingMode: 'grouped', nestingColumns: ['group'],
		});
		expect(CORE_BINDINGS.scatter).toMatchObject({ x: 'x', y: 'y', colorField: 'category', sizeField: 'value' });
		expect(CORE_BINDINGS.line).toMatchObject({ x: 'x', y: 'y', sortX: true, aggregateMode: 'none' });
	});

	it('keeps the first slow render and stops only that mode, chart and profile', async () => {
		const cases = await runCharts(files, ['scatter', 'bar'], async ({ rows }, rate, { chart, mode }) => {
			if (rate === 1 && mode === 'full' && rows === 300) return { renderMs: 10001, blockedMs: 0 };
			if (rate === 4 && chart === 'bar') throw new Error('Renderer unavailable');
			return { renderMs: rows === 100 ? 1000 : 10000, blockedMs: rows === 100 ? 1 : 0 };
		});
		const summary = chartCapacity(cases);
		expect(summary).toHaveLength(6);
		expect(summary).toContainEqual({ chart: 'scatter', mode: 'full', rate: 1, testedRows: 300, renderRows: 100, unblockedRows: null });
		expect(summary).toContainEqual({
			chart: 'scatter', mode: 'full', rate: 4, testedRows: 1000, renderRows: 100, unblockedRows: 1000, firstUnblockedMissRows: 100,
		});
		expect(formatChartReport({ cases, capacity: summary })).toContain('| scatter | full | 4× | 1000 | 100 | 1000 (first miss at 100) |');
		expect(summary).toContainEqual({ chart: 'bar', mode: 'automatic', rate: 4, testedRows: 100, renderRows: null, unblockedRows: null });
		expect(cases.find(item => item.renderMs === 10001).error).toMatch(/10 s/);
		expect(cases.at(-1).error).toBe('Renderer unavailable');
	});

	it('excludes prompts from both targets and reports geometry, missing data and failures', () => {
		const cases = [
			{ chart: 'network', rate: 1, rows: 3000, mode: 'automatic', renderMs: null, promptMs: 30, blockedMs: 0,
				geometry: { nodes: 50, links: 3000, drawn: false } },
			{ chart: 'network', rate: 1, rows: 3000, mode: 'full', renderMs: 1200, blockedMs: 0,
				geometry: { nodes: 50, links: 3000, drawn: true } },
			{ chart: 'network', rate: 4, rows: 3000, mode: 'full', error: 'Failed | timeout' },
		];
		const capacity = chartCapacity(cases);
		expect(capacity[0]).toMatchObject({ renderRows: null, unblockedRows: null });
		const report = formatChartReport({ cases, capacity });
		expect(report).toContain('One trial');
		expect(report).toContain('| network | automatic | 1× | 3000 | n/a | n/a |');
		expect(report).toContain('| network | full | 1× | 3000 | none | 3000 |');
		expect(report).toContain('50 nodes, 3000 links');
		expect(report).toContain('prompt');
		expect(report).toContain('Failed \\| timeout');
	});
});

describe('render measurements', () => {
	const raw = {
		start: 100, visible: 215, feedback: 130, prompt: false,
		measures: [
			{ name: 'chive:render', startTime: 105, duration: 20, detail: { ok: true, regions: ['workspace', 'controls'] } },
			{ name: 'chive:filter', startTime: 110, duration: 5, detail: { ok: true } },
		],
		longTasks: [{ startTime: 96, duration: 75 }, { startTime: 219, duration: 65 }],
		longFrames: [{ startTime: 100, duration: 90, blockingDuration: 31 }],
	};

	it('uses the visible result, keeps feedback separate and counts overlapping stalls once', () => {
		expect(summarizeChart(raw)).toMatchObject({
			renderMs: 115, feedbackMs: 30, promptMs: null, blockedMs: 25, longFrameBlockingMs: 31,
		});
		expect(summarizeChart({ ...raw, prompt: true, feedback: null, longTasks: null })).toMatchObject({
			renderMs: null, promptMs: 115, feedbackMs: null, blockedMs: null,
		});
	});

	it('requires visible content and successful workspace and filter measures', () => {
		expect(() => summarizeChart({ ...raw, visible: null })).toThrow(/visible/);
		expect(() => summarizeChart({ ...raw, measures: raw.measures.slice(1) })).toThrow(/workspace/);
		expect(() => summarizeChart({ ...raw, measures: raw.measures.slice(0, 1) })).toThrow(/filter/);
		expect(() => summarizeChart({ ...raw, measures: [{ name: 'chive:render', detail: { ok: false } }] })).toThrow(/Failed/);
	});

	it('counts only the portion beyond 50 ms that falls between selection and visibility', () => {
		const longTasks = [
			{ startTime: 5, duration: 105 },
			{ startTime: 125, duration: 120 },
		];
		// From 100 to 110 ms and from 175 to 215 ms the page is blocked.
		expect(summarizeChart({ ...raw, longTasks }).blockedMs).toBe(50);
		// A resize can start just before the paint check and redraw for seconds afterward.
		const redraw = { startTime: raw.visible - 1, duration: 9505 };
		expect(summarizeChart({ ...raw, longTasks: [redraw] }).blockedMs).toBe(0);
	});

	it('takes retained memory before inspecting the geometry and preserves evidence on a mismatch', async () => {
		let nodes = 4420;
		const cdp = {
			async send(method) {
				switch (method) {
					case 'HeapProfiler.collectGarbage':
						nodes = 2241;
						return {};
					case 'Performance.getMetrics':
						return { metrics: [{ name: 'Nodes', value: nodes }, { name: 'JSHeapUsedSize', value: 2500000 }] };
					case 'Runtime.evaluate':
						nodes += 10;
						return { result: { value: { valid: 100, drawn: 99, sampled: false } } };
					default: throw new Error(method);
				}
			},
		};
		const observation = {
			...raw, config: { ...CORE_BINDINGS.scatter, enabled: true }, limits: { ...getRenderLimits(), scatter: false },
		};
		const trial = { chart: 'scatter', mode: 'full', file: { rows: 100 }, observation };
		const result = await collectChartResult(cdp, 'page', trial);
		expect(result).toMatchObject({
			nodes: 2241, jsHeapUsedBytes: 2500000, observation,
			geometry: { drawn: 99 }, error: expect.stringMatching(/points/),
		});
		expect(chartCapacity([{ ...result, chart: 'scatter', mode: 'full', rate: 1, rows: 100 }])[0].renderRows).toBeNull();
	});
});
