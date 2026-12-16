import { capacityCells } from './results.mjs';
import { comparisonTable, describeWorkload, workloadLabel } from './trialReport.mjs';
import { seriesKey } from './trials.mjs';

function lastAttempt({ rows, stop, prompts }) {
	if (stop) {
		const attempt = stop.trial === 0 ? 'warm-up' : `trial ${stop.trial}`;
		return `${rows} (${attempt} ${stop.reason})`;
	}
	return prompts ? `${rows} (prompt)` : rows;
}

function phaseTable(heading, { policy, capacity, summaries, comparisons }) {
	const lines = [
		`## ${heading}`, '',
		`Each target requires ${policy.required} of ${policy.trials} passes after one excluded warm-up.`, '',
	];
	if (capacity.length) {
		lines.push('| Operation | View | Mode | CPU slowdown | Last rows tried | Within target | Work at target | No task > 50 ms |',
			'|---|---|---|---:|---:|---:|---|---:|');
		const bySeries = Map.groupBy(summaries, seriesKey);
		for (const row of capacity) {
			const series = bySeries.get(seriesKey(row));
			const missing = key => series.some(item => item[key].passed !== null) ? 'none' : 'n/a';
			const { targetRows, target, unblocked } = capacityCells(row);
			const atTarget = series.find(item => item.rows === targetRows);
			const work = atTarget ? describeWorkload(atTarget) : 'n/a';
			lines.push(`${workloadLabel(row)} ${lastAttempt(series.at(-1))} | ${target ?? missing('target')} | ${work} | ${unblocked ?? missing('unblocked')} |`);
		}
	}
	if (comparisons.length) {
		if (capacity.length) lines.push('');
		lines.push(...comparisonTable(comparisons.flatMap(run => run.differences), '### Matched timings'));
	}
	return lines;
}

export function formatBaseline({ schemaVersion, machine, exclusions = [], screening, confirmation }) {
	if (schemaVersion !== 1 || (!screening && !confirmation)) throw new Error('Unsupported baseline format');
	const { commit, cpu, logicalCores, cpuAffinity = null, ramBytes, os, chrome, displayRefreshHz, viewport } = machine;
	const dates = new Set();
	for (const phase of [screening, confirmation].filter(Boolean)) {
		for (const run of [phase, ...phase.comparisons]) {
			for (const item of run.summaries) dates.add(item.date.slice(0, 10));
		}
	}
	return [
		'# CHIVE performance baseline', '',
		`Measured commit \`${commit}\` on ${[...dates].sort().join(', ')} (UTC).`,
		`${cpu}, ${logicalCores} logical cores, ${(ramBytes / 2 ** 30).toFixed(1)} GiB RAM, ${os}.`,
		`${chrome}, ${viewport.width} × ${viewport.height} viewport, ${displayRefreshHz} Hz display.`,
		...(cpuAffinity ? [`Chrome ran on the logical processors in CPU affinity mask ${cpuAffinity}.`] : []),
		...exclusions.map(({ chart, date }) => `Measurements of ${chart} from the run started ${date} are excluded.`), '',
		'The [baseline JSON](performance-baseline.json) records the synthetic inputs, settings and measurements.',
		'Capacity is the largest tested core row count that passed each target independently.',
		'“none” means all evaluated sizes missed. “n/a” means unavailable or inapplicable.', '',
		'Loading and rendering have a 1 s target. Hover, click and filter have a 100 ms target.',
		'Motion and color updates fail on a dropped frame, a gap over 25 ms at 60 Hz. Work at target describes the result at the largest passing size.',
		...(screening ? ['', ...phaseTable('Screening', screening)] : []),
		...(confirmation ? ['', ...phaseTable('Confirmation', confirmation)] : []),
	].join('\n') + '\n';
}
