import { analyzeTrials, trialPlan } from './trials.mjs';

export const CPU_RATES = [1, 4];
export const STOP_MS = 10_000;

function requireStep(measures, name) {
	const entry = measures.find(item => item.name === `chive:${name}`);
	if (!entry) throw new Error(`Missing step ${name}`);
	return entry;
}

export function validateSteps(measures) {
	const failed = measures.find(entry => !entry.detail?.ok);
	if (failed) throw new Error(`Failed step ${failed.name}`);
	requireStep(measures, 'filter');
	if (!measures.some(entry => entry.name === 'chive:render' && entry.detail.regions?.includes('workspace'))) {
		throw new Error('Missing workspace render');
	}
}

// The task dispatching the action starts before the listener reads the clock.
export function blockingTimes({ start, longTasks, longFrames }, end, { clipTasks = false } = {}) {
	const inCase = entry => entry.startTime + entry.duration > start && entry.startTime < end;
	function blocked({ startTime, duration }) {
		if (!clipTasks) return Math.max(0, duration - 50);
		// The frame sampling chart visibility can continue with a costly resize.
		const from = Math.max(start, startTime + 50);
		const until = Math.min(end, startTime + duration);
		return Math.max(0, until - from);
	}
	const tasks = longTasks?.filter(inCase);
	const frames = longFrames?.filter(inCase);
	// Chrome can deliver a frame late or not at all. A long task with no frame means
	// the frames are incomplete, so their blocking is unmeasured rather than lower.
	const overlaps = (task, frame) => frame.startTime < task.startTime + task.duration
		&& task.startTime < frame.startTime + frame.duration;
	const unreported = frames && tasks?.some(task => !frames.some(frame => overlaps(task, frame)));
	return {
		blockedMs: tasks?.reduce((sum, task) => sum + blocked(task), 0) ?? null,
		longFrameBlockingMs: unreported ? null : frames?.reduce((sum, frame) => sum + frame.blockingDuration, 0) ?? null,
	};
}

export function summarizeCsv(observation) {
	const { start, feedback, table, measures } = observation;
	if (!Number.isFinite(start) || !Number.isFinite(table) || table <= start) {
		throw new Error('Missing visible table timing');
	}
	validateSteps(measures);
	const ingest = requireStep(measures, 'ingest');
	const persist = requireStep(measures, 'persist');
	return {
		loadMs: table - start,
		feedbackMs: Number.isFinite(feedback) ? feedback - start : null,
		ingestMs: ingest.duration,
		persistMs: persist.duration,
		...blockingTimes(observation, Math.max(table, persist.startTime + persist.duration)),
	};
}

export async function measureTrial(file, rate, variant, trial, measure) {
	const result = { ...variant, rate, rows: file.rows, sha256: file.sha256, trial };
	try {
		Object.assign(result, await measure(file, rate, variant, trial));
		if (result.renderMs > STOP_MS || result.promptMs > STOP_MS) result.error ??= 'Chart exceeded 10 s';
		if (result.elapsedMs > STOP_MS) result.error ??= 'Interaction exceeded 10 s';
		if (result.loadMs > STOP_MS) result.stopReason = 'CSV load exceeded 10 s';
		else if (result.persistMs > STOP_MS) result.stopReason = 'Auto-save exceeded 10 s';
	} catch (error) {
		result.error = error.message;
	}
	return result;
}

export function runSeries(files, measure, variants = [{}], plan = trialPlan()) {
	return runMatchedSeries(variants.map(variant => ({ variant, files })), measure, plan);
}

/** Interleave datasets and modes at each size. Each series has its own stopping point. */
export async function runMatchedSeries(series, measure, plan = trialPlan()) {
	const entries = series.flatMap(({ files, variant }) => files.map(file => ({ file, variant })));
	const steps = Map.groupBy(entries, entry => entry.file.rows);
	const sizes = [...steps.keys()].sort((a, b) => a - b);
	const cases = [];
	for (const rate of CPU_RATES) {
		const stopped = new Set();
		for (const rows of sizes) {
			const active = entry => !stopped.has(entry.variant);
			let order = steps.get(rows).filter(active);
			for (let trial = 1 - plan.warmups; trial <= plan.trials && order.length; trial++) {
				if (trial > 1) order.reverse();
				for (const { file, variant } of order) {
					const result = await measureTrial(file, rate, variant, trial, measure);
					cases.push(result);
					if (result.error || result.stopReason) stopped.add(variant);
				}
				order = order.filter(active);
			}
		}
	}
	return cases;
}

export function capacity(cases, plan) {
	return analyzeTrials(cases, plan).capacity;
}

export function capacityCells(row) {
	const format = (rows, miss) => miss === undefined ? rows : `${rows} (first miss at ${miss})`;
	const targetRows = row.loadRows ?? row.renderRows ?? row.targetRows;
	return {
		targetRows,
		target: format(targetRows, row.firstTargetMissRows),
		unblocked: format(row.unblockedRows, row.firstUnblockedMissRows),
	};
}

export function formatReport({ cases, capacity }) {
	const lines = [
		'# Core CSV load and auto-save',
		'',
		'One trial per size and CPU profile. These are exploratory results.',
		'Load estimates the time to a visible table. Capacity is the largest passing size tested.',
		'“none” means every measured size missed the target. “n/a” means no measurement was available.',
		'',
		'| CPU slowdown | Last rows tried | Load ≤ 1 s | No task > 50 ms |',
		'|---|---:|---:|---:|',
	];
	for (const row of capacity) {
		const { target, unblocked } = capacityCells(row);
		const noPass = metric => cases.some(item => item.rate === row.rate && !item.error && Number.isFinite(item[metric]))
			? 'none' : 'n/a';
		lines.push(`| ${row.rate}× | ${row.testedRows} | ${target ?? noPass('loadMs')} | ${unblocked ?? noPass('blockedMs')} |`);
	}
	lines.push('', '## Timings in milliseconds', '',
		'| CPU slowdown | Rows | Load | Feedback | Ingest | Auto-save | Blocked | Long frame blocking | Error |',
		'|---|---:|---:|---:|---:|---:|---:|---:|---|');
	for (const result of cases) {
		const times = [result.loadMs, result.feedbackMs, result.ingestMs, result.persistMs, result.blockedMs, result.longFrameBlockingMs];
		const cells = times.map(value => value?.toFixed(1) ?? 'n/a');
		const error = result.error?.replaceAll('|', '\\|').replace(/\s+/g, ' ') ?? '';
		lines.push(`| ${result.rate}× | ${result.rows} | ${cells.join(' | ')} | ${error} |`);
	}
	return lines.join('\n') + '\n';
}
