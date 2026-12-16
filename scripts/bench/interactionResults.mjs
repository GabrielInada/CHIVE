import { chartModes, describeGeometry } from './chartResults.mjs';
import { blockingTimes, capacityCells, runSeries, STOP_MS, validateSteps } from './results.mjs';
import { DISCRETE_EVENTS, FRAME_MS } from './trials.mjs';
export { capacity as interactionCapacity } from './results.mjs';

const WORKLOADS = {
	hover: ['scatter'],
	click: ['scatter'],
	filter: ['preview'],
	pan: ['pie', 'network'],
	zoom: ['pie', 'network', 'scatter3d'],
	drag: ['scatter3d'],
	color: ['bar', 'tin'],
	simulation: ['network'],
};

export function selectInteractions(value, charts) {
	const operations = value === 'all' ? Object.keys(WORKLOADS) : [...new Set(value.split(','))];
	const selected = operations.flatMap(operation => {
		if (!Object.hasOwn(WORKLOADS, operation)) {
			throw new Error(`Unknown interaction "${operation}". Use all or ${Object.keys(WORKLOADS).join(',')}`);
		}
		const targets = WORKLOADS[operation].filter(chart => !charts || charts.includes(chart));
		if (!targets.length && value !== 'all') throw new Error(`No selected chart supports the ${operation} interaction`);
		return targets.map(chart => ({ operation, chart }));
	});
	if (!selected.length) throw new Error('No interactions for the selected charts');
	return selected;
}

export function selectPreviewIntervals({ 'preview-ms': value, interactions, datasets = 'core' }) {
	if (value === undefined) return [];
	if (interactions !== 'color' || datasets !== 'core') {
		throw new Error('Use --preview-ms with --interactions color and the core dataset only');
	}
	const parts = value.split(',');
	if (parts.some(part => !/^\d+$/.test(part) || Number(part) >= STOP_MS)) {
		throw new Error(`Expected --preview-ms to list whole milliseconds from 0 to ${STOP_MS - 1}`);
	}
	return [...new Set(parts.map(Number))];
}

export function interactionVariants({ chart, operation }, previewIntervals = []) {
	// A null wait keeps the callback registered at startup as the control.
	return chartModes(chart).flatMap(mode => previewIntervals.length
		? [null, ...previewIntervals].map(previewMs => ({ chart, operation, mode, previewMs }))
		: [{ chart, operation, mode }]);
}

export async function runInteractions(files, selected, measure, plan, previewIntervals = []) {
	const cases = [];
	for (const target of selected) {
		cases.push(...await runSeries(files, measure, interactionVariants(target, previewIntervals), plan));
	}
	return cases;
}

function intervals(times) {
	// Round to microseconds so subtraction noise cannot turn 16.7 ms into a miss.
	const deltas = times.slice(1).map((time, i) => Math.round((time - times[i]) * 1000) / 1000);
	if (!deltas.length || deltas.some(ms => !(ms > 0 && Number.isFinite(ms)))) throw new Error('Invalid frame timings');
	return deltas;
}

export function summarizeInteraction(operation, observation) {
	const { start, end, events, measures, frames, updates } = observation;
	if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new Error('Missing interaction timing');
	if (operation === 'filter') validateSteps(measures);
	const result = { elapsedMs: end - start, ...blockingTimes(observation, end, { clipTasks: true }) };
	const name = DISCRETE_EVENTS[operation];
	if (name) {
		const event = events?.find(entry => entry.name === name && Math.abs(entry.startTime - start) < 1);
		return {
			...result, responseMs: end - start, eventMs: event?.duration ?? null,
			eventStatus: event ? 'observed' : events ? 'unobserved' : 'unsupported',
		};
	}
	const deltas = intervals(frames);
	return {
		...result, responseMs: null, eventMs: null, maxFrameMs: Math.max(...deltas),
		overBudgetFrames: deltas.filter(ms => ms > FRAME_MS).length,
		...(operation === 'color' && { colorsShown: updates.length }),
		maxPreviewGapMs: operation === 'color' ? Math.max(...intervals([frames[0], ...updates])) : null,
	};
}

const key = item => `${item.operation}/${item.chart}/${item.mode}/${item.rate}`;
const completed = item => !item.error && (Number.isFinite(item.responseMs) || Number.isFinite(item.maxFrameMs));

export function formatInteractionReport({ cases, capacity }) {
	const lines = [
		'# Core interactions', '',
		'One exploratory trial per size, mode and CPU profile. Capacity is the largest passing row count tested.',
		'Hover, click and filter require a visible response within 100 ms and Event Timing within 100 ms when available.',
		'Motion fails on a dropped frame, a gap over 25 ms at 60 Hz. Color previews must also update at least every 25 ms.',
		'“none” means all measurements missed the target. “n/a” means no measurement was available.', '',
		'| Interaction | View | Mode | CPU slowdown | Last rows tried | Within target | No task > 50 ms |',
		'|---|---|---|---:|---:|---:|---:|',
	];
	const label = item => `| ${item.operation} | ${item.chart} | ${item.mode} | ${item.rate}× |`;
	for (const row of capacity) {
		const { target, unblocked } = capacityCells(row);
		const valid = cases.filter(item => key(item) === key(row) && completed(item));
		const missing = valid.length ? 'none' : 'n/a';
		const blocked = valid.some(item => Number.isFinite(item.blockedMs)) ? 'none' : 'n/a';
		lines.push(`${label(row)} ${row.testedRows} | ${target ?? missing} | ${unblocked ?? blocked} |`);
	}
	lines.push('', '## Trials', '', 'Times are in milliseconds. An unobserved event can fall below the 16 ms reporting threshold.',
		'Elapsed measures the wait for a visible response or the duration of the motion trial.',
		'Long frame blocking includes whole overlapping frames.', '',
		'| Interaction | View | Mode | CPU slowdown | Rows | Geometry | Elapsed | Event | Worst frame | Frames over 16.7 ms | Colors shown | Worst preview gap | Blocked | Long frame blocking | Error |',
		'|---|---|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---|');
	const ms = value => value?.toFixed(1) ?? 'n/a';
	for (const item of cases) {
		const { observation } = item;
		const geometry = Number.isFinite(observation?.filteredRows) ? `${observation.filteredRows} matches` : describeGeometry(item);
		const event = Number.isFinite(item.eventMs) ? ms(item.eventMs) : item.eventStatus ?? 'n/a';
		const colors = item.operation === 'color' && observation?.updates
			? `${observation.updates.length} of ${observation.inputs}` : 'n/a';
		const cells = [geometry, ms(item.elapsedMs), event, ms(item.maxFrameMs), item.overBudgetFrames ?? 'n/a',
			colors, ms(item.maxPreviewGapMs), ms(item.blockedMs), ms(item.longFrameBlockingMs)];
		const error = item.error?.replaceAll('|', '\\|').replace(/\s+/g, ' ') ?? '';
		lines.push(`${label(item)} ${item.rows} | ${cells.join(' | ')} | ${error} |`);
	}
	return lines.join('\n') + '\n';
}
