import { describeGeometry } from './chartResults.mjs';
import { capacityCells } from './results.mjs';
import { seriesKey } from './trials.mjs';

const TITLES = {
	loadMs: 'Load', ingestMs: 'Ingest', persistMs: 'Save', renderMs: 'Render', promptMs: 'Prompt',
	responseMs: 'Response', eventMs: 'Event', maxFrameMs: 'Worst frame', maxPreviewGapMs: 'Preview gap',
	blockedMs: 'Blocked', longFrameBlockingMs: 'Long frame blocking',
	elapsedMs: 'Elapsed', colorsShown: 'Colors shown',
};

export function workloadLabel(item) {
	const operation = item.operation ?? (item.chart ? 'render' : 'load');
	return `| ${operation} | ${item.chart ?? 'CSV'} | ${item.mode ?? 'n/a'} | ${item.rate}× |`;
}

export function comparisonTable(differences, heading = '## Matched timings') {
	const lines = [
		heading, '',
		'Difference is the variation median minus the control median in milliseconds. A positive value means the variation took longer.',
		'A missing or incomplete measurement leaves the difference unavailable.', '',
		'| Variation | Control | Operation | View | Mode | CPU slowdown | Rows | Metric | Control (ms) | Variation (ms) | Difference (ms) |',
		'|---|---|---|---|---|---:|---:|---|---:|---:|---:|',
	];
	for (const item of differences) {
		const times = [item.controlMs, item.variationMs, item.differenceMs].map(value => value?.toFixed(1) ?? 'n/a');
		lines.push(`| ${item.dataset} | ${item.control} ${workloadLabel(item)} ${item.rows} | ${TITLES[item.metric]} | ${times.join(' | ')} |`);
	}
	return lines;
}

function spread(stat, trials) {
	if (!stat) return 'n/a';
	if (trials === 1) return stat.median.toFixed(1);
	return `${stat.median.toFixed(1)} (${stat.iqr.toFixed(1)})`;
}

export function describeWorkload(item) {
	if (Number.isFinite(item.filteredRows)) return `${item.filteredRows} matches`;
	if (item.geometry) return describeGeometry(item);
	return 'n/a';
}

function scoreLine(score, trials) {
	if (score.passed === null) return 'n/a';
	return `${score.passes}/${trials} ${score.passed ? 'pass' : 'miss'}`;
}

export function formatTrialReport({ policy, summaries, capacity, cases, differences }) {
	const { trials, required } = policy;
	const previews = cases.some(item => item.previewMs !== undefined);
	const phase = trials === 1 ? 'exploration' : trials === 5 ? 'screening' : 'confirmation';
	const heading = previews ? `Color preview ${phase}` : differences
		? (trials === 1 ? 'Exploratory dataset comparisons' : `Dataset comparisons for ${phase}`)
		: `Core benchmark ${phase}`;
	const group = previews ? 'Preview' : differences ? 'Dataset' : null;
	const columns = `${group ? `| ${group} ` : ''}| Operation | View | Mode | CPU slowdown |`;
	const divider = group ? '|---|---|---|---|---:|' : '|---|---|---|---:|';
	function label(item) {
		if (!group) return workloadLabel(item);
		const value = previews ? (item.previewMs === null ? 'App default' : `${item.previewMs} ms`) : item.dataset;
		return `| ${value} ${workloadLabel(item)}`;
	}
	const lines = [
		`# ${heading}`, '',
		trials === 1 ? 'One exploratory trial per dataset, workload, size, mode and CPU profile.'
			: `Each size needs ${required} of ${trials} passes per target after one excluded warm-up.`,
		...(previews ? ['App default keeps the original preview callback. Each candidate changes only its throttle interval.'] : []),
		...(differences ? ['', ...comparisonTable(differences), '', '## Capacity by dataset', ''] : []),
		'Capacity is the largest passing size tested. Incomplete sets and prompts cannot qualify.',
		'“none” means all evaluated sizes missed the target. “n/a” means no complete measurement was available.', '',
		`${columns} Last rows tried | Within target | No task > 50 ms |`,
		`${divider}---:|---:|---:|`,
	];
	const bySeries = Map.groupBy(summaries, seriesKey);
	for (const row of capacity) {
		const series = bySeries.get(seriesKey(row));
		const missing = key => series.some(item => item[key].passed !== null) ? 'none' : 'n/a';
		const { target, unblocked } = capacityCells(row);
		lines.push(`${label(row)} ${row.testedRows} | ${target ?? missing('target')} | ${unblocked ?? missing('unblocked')} |`);
	}

	lines.push('', '## Results by size', '',
		trials === 1 ? 'Times are in milliseconds.'
			: 'Times show median (IQR) in milliseconds across completed trials. The IQR is the upper quartile minus the lower quartile.',
		'Compare load or render time with 1,000 ms, response and available event time with 100 ms, and worst frame and preview gap with 25 ms, a dropped frame at 60 Hz.',
		'The JSON includes individual attempts, sample counts, quartiles and additional metrics.', '',
		`${columns} Rows | Workload | Completed | Within target | No task > 50 ms |`,
		`${divider}---:|---|---|---|---|`);
	for (const item of summaries) {
		const status = item.complete ? '' : item.prompts === trials ? ` (${item.prompts} prompts)` : ' incomplete';
		const completed = `${item.completed}/${trials}${status}`;
		lines.push(`${label(item)} ${item.rows} | ${describeWorkload(item)} | ${completed} | ${scoreLine(item.target, trials)} | ${scoreLine(item.unblocked, trials)} |`);
	}
	const metrics = Object.entries(TITLES).filter(([key]) =>
		summaries.some(item => item.metrics[key] && !(key === 'renderMs' && item.operation)));
	if (metrics.length) {
		const colors = metrics.some(([key]) => key === 'colorsShown');
		lines.push('', colors ? '## Timings and colors shown' : '## Timings', '',
			...(colors ? ['The color count records observed SVG updates over 24 inputs. Slower frames delay the next input.', ''] : []),
			`${columns} Rows | ${metrics.map(([, title]) => title).join(' | ')} |`,
			`${divider}---:|${'---:|'.repeat(metrics.length)}`);
		for (const item of summaries) {
			const times = metrics.map(([key]) => spread(item.metrics[key], trials));
			lines.push(`${label(item)} ${item.rows} | ${times.join(' | ')} |`);
		}
	}
	const stopped = cases.filter(item => item.error || item.stopReason);
	if (stopped.length) {
		lines.push('', '## Stopped series', '', `${columns} Rows | Attempt | Reason |`,
			`${divider}---:|---|---|`);
		for (const item of stopped) {
			const attempt = item.trial === 0 ? 'warm-up' : `trial ${item.trial}`;
			const reason = (item.error ?? item.stopReason).replaceAll('|', '\\|').replace(/\s+/g, ' ');
			lines.push(`${label(item)} ${item.rows} | ${attempt} | ${reason} |`);
		}
	}
	return lines.join('\n') + '\n';
}
