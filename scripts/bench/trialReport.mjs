import { describeGeometry } from './chartResults.mjs';

const TITLES = {
	loadMs: 'Load', ingestMs: 'Ingest', persistMs: 'Save', renderMs: 'Render', promptMs: 'Prompt',
	responseMs: 'Response', eventMs: 'Event', maxFrameMs: 'Worst frame', maxPreviewGapMs: 'Preview gap',
	blockedMs: 'Blocked', longFrameBlockingMs: 'Long frame blocking',
};

function workloadLabel(item) {
	const operation = item.operation ?? (item.chart ? 'render' : 'load');
	return `| ${operation} | ${item.chart ?? 'CSV'} | ${item.mode ?? 'n/a'} | ${item.rate}× |`;
}

function comparisonTable(differences) {
	const lines = [
		'## Matched timings', '',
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

function workload(item) {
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
	const phase = trials === 5 ? 'screening' : 'confirmation';
	const heading = differences ? (trials === 1 ? 'Exploratory dataset comparisons' : `Dataset comparisons for ${phase}`)
		: `Core benchmark ${phase}`;
	const columns = differences ? '| Dataset | Operation | View | Mode | CPU slowdown |' : '| Operation | View | Mode | CPU slowdown |';
	const divider = differences ? '|---|---|---|---|---:|' : '|---|---|---|---:|';
	const label = item => differences ? `| ${item.dataset} ${workloadLabel(item)}` : workloadLabel(item);
	const lines = [
		`# ${heading}`, '',
		trials === 1 ? 'One exploratory trial per dataset, workload, size, mode and CPU profile.'
			: `Each size needs ${required} of ${trials} passes per target after one excluded warm-up.`,
		...(differences ? ['', ...comparisonTable(differences), '', '## Capacity by dataset', ''] : []),
		'Capacity is the largest passing size tested. Incomplete sets and prompts cannot qualify.',
		'“none” means all evaluated sizes missed the target. “n/a” means no complete measurement was available.', '',
		`${columns} Last rows tried | Within target | No task > 50 ms |`,
		`${divider}---:|---:|---:|`,
	];
	for (const row of capacity) {
		const series = summaries.filter(item => item.operation === row.operation && item.chart === row.chart
			&& item.mode === row.mode && item.rate === row.rate && item.dataset === row.dataset);
		const missing = key => series.some(item => item[key].passed !== null) ? 'none' : 'n/a';
		const rows = row.loadRows ?? row.renderRows ?? row.targetRows ?? missing('target');
		lines.push(`${label(row)} ${row.testedRows} | ${rows} | ${row.unblockedRows ?? missing('unblocked')} |`);
	}

	lines.push('', '## Results by size', '',
		trials === 1 ? 'Times are in milliseconds.'
			: 'Times show median (IQR) in milliseconds across completed trials. The IQR is the upper quartile minus the lower quartile.',
		'Compare load or render time with 1,000 ms, response and available event time with 100 ms, and worst frame and preview gap with 16.7 ms.',
		'The JSON includes individual attempts, sample counts, quartiles and additional metrics.', '',
		`${columns} Rows | Workload | Completed | Within target | No task > 50 ms |`,
		`${divider}---:|---|---|---|---|`);
	for (const item of summaries) {
		const status = item.complete ? '' : item.prompts === trials ? ` (${item.prompts} prompts)` : ' incomplete';
		const completed = `${item.completed}/${trials}${status}`;
		lines.push(`${label(item)} ${item.rows} | ${workload(item)} | ${completed} | ${scoreLine(item.target, trials)} | ${scoreLine(item.unblocked, trials)} |`);
	}
	const metrics = Object.entries(TITLES).filter(([key]) =>
		summaries.some(item => item.metrics[key] && !(key === 'renderMs' && item.operation)));
	if (metrics.length) {
		lines.push('', '## Timings', '',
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
