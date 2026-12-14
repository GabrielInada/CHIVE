const CPU_RATES = [1, 4];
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
	return {
		blockedMs: longTasks?.filter(inCase).reduce((sum, task) => sum + blocked(task), 0) ?? null,
		longFrameBlockingMs: longFrames?.filter(inCase).reduce((sum, frame) => sum + frame.blockingDuration, 0) ?? null,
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

export async function runSeries(files, measure, variants = [{}]) {
	const cases = [];
	for (const rate of CPU_RATES) {
		const active = new Set(variants);
		for (const file of files) {
			for (const variant of active) {
				const result = { ...variant, rate, rows: file.rows, sha256: file.sha256 };
				try {
					Object.assign(result, await measure(file, rate, variant));
					if (result.renderMs > STOP_MS || result.promptMs > STOP_MS) result.error ??= 'Chart exceeded 10 s';
				} catch (error) {
					result.error = error.message;
				}
				cases.push(result);
				if (result.error || result.loadMs > STOP_MS || result.persistMs > STOP_MS) active.delete(variant);
			}
			if (!active.size) break;
		}
	}
	return cases;
}

export function capacity(cases) {
	return CPU_RATES.map(rate => {
		const series = cases.filter(item => item.rate === rate);
		const completed = series.filter(item => !item.error);
		return {
			rate,
			testedRows: series.at(-1)?.rows ?? null,
			loadRows: completed.findLast(item => item.loadMs <= 1000)?.rows ?? null,
			unblockedRows: completed.findLast(item => item.blockedMs === 0)?.rows ?? null,
		};
	});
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
	for (const { rate, testedRows, loadRows, unblockedRows } of capacity) {
		const noPass = metric => cases.some(item => item.rate === rate && !item.error && Number.isFinite(item[metric]))
			? 'none' : 'n/a';
		lines.push(`| ${rate}× | ${testedRows} | ${loadRows ?? noPass('loadMs')} | ${unblockedRows ?? noPass('blockedMs')} |`);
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
