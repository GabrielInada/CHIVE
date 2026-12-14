import { getRenderLimits } from '../../src/charts/shared/renderBudget.js';
import { blockingTimes, runSeries, validateSteps } from './results.mjs';

export function summarizeChart(observation) {
	const { start, visible, feedback, prompt, measures } = observation;
	if (!Number.isFinite(start) || !Number.isFinite(visible) || visible <= start) {
		throw new Error('Missing visible chart timing');
	}
	validateSteps(measures);
	return {
		renderMs: prompt ? null : visible - start,
		promptMs: prompt ? visible - start : null,
		feedbackMs: Number.isFinite(feedback) ? feedback - start : null,
		...blockingTimes(observation, visible, { clipTasks: true }),
	};
}

export async function runCharts(files, charts, measure) {
	const cases = [];
	for (const chart of charts) {
		const variants = [{ chart, mode: 'automatic' }];
		if (getRenderLimits()[chart]) variants.push({ chart, mode: 'full' });
		cases.push(...await runSeries(files, measure, variants));
	}
	return cases;
}

const key = ({ chart, mode, rate }) => `${chart}/${mode}/${rate}`;
const completed = item => !item.error && Number.isFinite(item.renderMs);

export function chartCapacity(cases) {
	return Array.from(Map.groupBy(cases, key).values(), series => {
		const { chart, mode, rate, rows } = series.at(-1);
		const drawn = series.filter(completed);
		return {
			chart, mode, rate, testedRows: rows,
			renderRows: drawn.findLast(item => item.renderMs <= 1000)?.rows ?? null,
			unblockedRows: drawn.findLast(item => item.blockedMs === 0)?.rows ?? null,
		};
	});
}

function describeGeometry({ chart, geometry: g }) {
	if (!g) return 'n/a';
	switch (chart) {
		case 'network': return `${g.nodes} nodes, ${g.links} links${g.drawn ? '' : ' (prompt)'}`;
		case 'scatter':
		case 'scatter3d': return `${g.drawn} of ${g.valid} points${g.sampled ? ' (sample)' : ''}`;
		case 'tin': return `${g.triangles} triangles, depth ${g.effectiveDepth} of ${g.requestedDepth}, ${g.leaves} leaves, ${g.colorMode}`;
		case 'line': return `${g.points} points`;
		default: return `${g.categories} categories`;
	}
}

export function formatChartReport({ cases, capacity }) {
	const lines = [
		'# Core chart rendering',
		'',
		'One trial per size, mode and CPU profile. These are exploratory results.',
		'Capacity is the largest passing size tested. Prompts and failed trials are excluded.',
		'“none” means every measured size missed the target. “n/a” means no measurement was available.',
		'',
		'| Chart | Mode | CPU slowdown | Last rows tried | Visible ≤ 1 s | No task > 50 ms |',
		'|---|---|---:|---:|---:|---:|',
	];
	const label = item => `| ${item.chart} | ${item.mode} | ${item.rate}× |`;
	for (const row of capacity) {
		const noPass = metric => cases.some(item => key(item) === key(row) && completed(item) && Number.isFinite(item[metric]))
			? 'none' : 'n/a';
		lines.push(`${label(row)} ${row.testedRows} | ${row.renderRows ?? noPass('renderMs')} | ${row.unblockedRows ?? noPass('blockedMs')} |`);
	}
	lines.push('', '## Trials', '', 'Times are in milliseconds. Visible estimates the first frame showing the chart.',
		'Blocked counts time beyond 50 ms within the trial. Long frame blocking includes whole overlapping frames.',
		'Memory is measured after garbage collection.', '',
		'| Chart | Mode | CPU slowdown | Rows | Geometry | Visible | Feedback | Prompt | Blocked | Long frame blocking | JS heap MiB | DOM nodes | Error |',
		'|---|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---|');
	for (const item of cases) {
		const times = [item.renderMs, item.feedbackMs, item.promptMs, item.blockedMs, item.longFrameBlockingMs];
		const cells = times.map(value => value?.toFixed(1) ?? 'n/a');
		const heap = Number.isFinite(item.jsHeapUsedBytes) ? (item.jsHeapUsedBytes / 2 ** 20).toFixed(1) : 'n/a';
		const error = item.error?.replaceAll('|', '\\|').replace(/\s+/g, ' ') ?? '';
		lines.push(`${label(item)} ${item.rows} | ${describeGeometry(item)} | ${cells.join(' | ')} | ${heap} | ${item.nodes ?? 'n/a'} | ${error} |`);
	}
	return lines.join('\n') + '\n';
}
