/** Sampling rules shared by the CSV, chart and interaction experiments. */
/** One frame at 60 Hz. Reports count frames longer than this. */
export const FRAME_MS = 16.7;
/** A gap over 1.5 frames at 60 Hz means a refresh was missed. Timing jitter around 16.7 ms stays below it. */
export const DROPPED_FRAME_MS = 25;
export const DISCRETE_EVENTS = { hover: 'pointerover', click: 'click', filter: 'click' };

export function trialPlan(value = '1') {
	switch (value) {
		case '1': return { trials: 1, warmups: 0, required: 1 };
		case '5': return { trials: 5, warmups: 1, required: 4 };
		case '10': return { trials: 10, warmups: 1, required: 9 };
		default: throw new Error('Expected --trials 1, 5 or 10');
	}
}

export function distribution(values) {
	const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
	if (!sorted.length) return null;
	function quantile(fraction) {
		const index = (sorted.length - 1) * fraction;
		const lower = sorted[Math.floor(index)];
		return lower + (sorted[Math.ceil(index)] - lower) * (index % 1);
	}
	const q1 = quantile(0.25);
	const q3 = quantile(0.75);
	return { count: sorted.length, median: quantile(0.5), q1, q3, iqr: q3 - q1 };
}

export const METRICS = [
	'loadMs', 'feedbackMs', 'ingestMs', 'persistMs', 'renderMs', 'promptMs', 'responseMs', 'eventMs',
	'elapsedMs', 'maxFrameMs', 'maxPreviewGapMs', 'colorsShown', 'overBudgetFrames', 'blockedMs', 'longFrameBlockingMs',
	'jsHeapUsedBytes', 'nodes',
];

/** Total time of one app step in a trial. A filter can run inside a render, so steps are summed by name. */
export function stepTotal(item, name) {
	const calls = item.observation?.measures?.filter(entry => entry.name === `chive:${name}`);
	if (!calls?.length) return null;
	return calls.reduce((sum, entry) => sum + entry.duration, 0);
}

export function completedTrial(item, metric) {
	return item.trial !== 0 && !item.error && !Number.isFinite(item.promptMs) && Number.isFinite(item[metric]);
}

export function targetFor({ chart, operation }) {
	if (!operation) return { metric: chart ? 'renderMs' : 'loadMs', limit: 1000 };
	if (DISCRETE_EVENTS[operation]) return { metric: 'responseMs', limit: 100 };
	return { metric: 'maxFrameMs', limit: DROPPED_FRAME_MS };
}

// Apply related limits to the same trial. Separate medians can hide disjoint misses.
function passes(item, metric, limit) {
	if (item[metric] > limit) return false;
	if (metric === 'responseMs' && Number.isFinite(item.eventMs)) return item.eventMs <= limit;
	if (item.operation === 'color') return item.maxPreviewGapMs <= limit;
	return true;
}

function validateAttempts(batch, plan) {
	const numbers = new Set();
	for (const item of batch) {
		if (item.sha256 !== batch[0].sha256) throw new Error('Cannot combine different dataset hashes');
		const trial = item.trial ?? 1;
		if (!Number.isInteger(trial) || trial < 1 - plan.warmups || trial > plan.trials || numbers.has(trial)) {
			throw new Error(`Invalid or duplicate trial ${trial}`);
		}
		numbers.add(trial);
	}
}

export function seriesFields({ dataset, chart, operation, mode, rate, previewMs }) {
	return {
		...(dataset && { dataset }), ...(chart && { chart, mode }), ...(operation && { operation }), rate,
		...(previewMs !== undefined && { previewMs }),
	};
}

function summarize(batch, plan) {
	validateAttempts(batch, plan);
	const { rows, sha256, operation } = batch[0];
	const { metric, limit } = targetFor(batch[0]);
	const attempts = batch.filter(item => item.trial !== 0);
	const successful = attempts.filter(item => !item.error);
	const valid = batch.filter(item => completedTrial(item, metric));
	const stopped = batch.some(item => item.error || (plan.trials > 1 && item.stopReason));
	const complete = !stopped && valid.length === plan.trials && batch.length === plan.trials + plan.warmups;
	const score = (observed, count) => ({
		observed, passes: count, passed: complete && observed === plan.trials ? count >= plan.required : null,
	});
	const tasks = valid.filter(item => Number.isFinite(item.blockedMs));
	const observed = operation === 'color' ? valid.filter(item => Number.isFinite(item.maxPreviewGapMs)) : valid;
	const stats = {};
	for (const name of METRICS) {
		const values = name === 'promptMs' ? successful : valid;
		const stat = distribution(values.map(item => item[name]));
		if (stat) stats[name] = stat;
	}
	return {
		...seriesFields(batch[0]), rows, sha256, metric, limit,
		attempted: attempts.length, completed: valid.length, complete,
		geometry: successful.find(item => item.geometry)?.geometry,
		filteredRows: valid[0]?.observation?.filteredRows,
		prompts: attempts.filter(item => Number.isFinite(item.promptMs)).length,
		target: score(observed.length, observed.filter(item => passes(item, metric, limit)).length),
		unblocked: score(tasks.length, tasks.filter(item => item.blockedMs === 0).length),
		metrics: stats,
	};
}

export const seriesKey = item => JSON.stringify(seriesFields(item));

function capacityFor(sizes, key) {
	const pass = sizes.findLast(size => size[key].passed);
	const miss = sizes.find(size => size[key].passed === false);
	return {
		rows: pass?.rows ?? null,
		firstMissRows: pass && miss && miss.rows < pass.rows ? miss.rows : null,
	};
}

export function analyzeTrials(cases, plan = trialPlan()) {
	const summaries = [];
	const capacity = [];
	for (const series of Map.groupBy(cases, seriesKey).values()) {
		const { chart, operation } = series[0];
		const sizes = Array.from(Map.groupBy(series, item => item.rows).values(), batch => summarize(batch, plan));
		sizes.sort((a, b) => a.rows - b.rows);
		summaries.push(...sizes);
		const target = capacityFor(sizes, 'target');
		const unblocked = capacityFor(sizes, 'unblocked');
		const field = operation ? 'targetRows' : chart ? 'renderRows' : 'loadRows';
		capacity.push({
			...seriesFields(series[0]),
			testedRows: sizes.at(-1).rows, [field]: target.rows, unblockedRows: unblocked.rows,
			...(target.firstMissRows !== null && { firstTargetMissRows: target.firstMissRows }),
			...(unblocked.firstMissRows !== null && { firstUnblockedMissRows: unblocked.firstMissRows }),
		});
	}
	return { summaries, capacity };
}
