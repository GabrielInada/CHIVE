// @ts-check
/**
 * Main-thread User Timing for one benchmark case. The harness imports this
 * module on the raw page. Ordinary sessions never write to the timeline.
 *
 * @typedef {'ingest' | 'persist' | 'filter' | 'render'} Step
 */

/** @type {Set<string> | null} Names written by the active recording. */
let recording = null;

export function startPerformanceRecording() {
	if (recording) throw new Error('A performance recording is already active');
	const timeline = globalThis.performance;
	if (!timeline?.mark || !timeline.measure || !timeline.clearMarks || !timeline.clearMeasures || !timeline.getEntriesByType) {
		throw new Error('User Timing is unavailable');
	}
	recording = new Set();
}

/** Return plain entries in start order and release this case's timeline data. */
export function stopPerformanceRecording() {
	if (!recording) return [];
	const names = recording;
	recording = null;
	const timeline = globalThis.performance;
	const entries = /** @type {PerformanceMeasure[]} */ (timeline.getEntriesByType('measure'));
	// Chrome omits detail from PerformanceMeasure.toJSON(). Copy it explicitly.
	const results = entries.filter(entry => names.has(entry.name)).map(entry => ({
		name: entry.name,
		entryType: entry.entryType,
		startTime: entry.startTime,
		duration: entry.duration,
		detail: entry.detail,
	}));
	for (const name of names) timeline.clearMeasures(name);
	return results;
}

/**
 * Capture the timestamp immediately so overlapping requests never look up
 * each other's marks. A late worker reply belongs only to its original run.
 *
 * @param {Step} step
 * @param {Iterable<string>} [regions]
 * @returns {((ok: boolean) => void) | undefined}
 */
export function startPerformanceStep(step, regions) {
	const run = recording;
	if (!run) return;
	const timeline = globalThis.performance;
	const name = `chive:${step}`;
	const { startTime } = timeline.mark(name);
	timeline.clearMarks(name);
	return ok => {
		if (run !== recording) return;
		const detail = regions ? { ok, regions: [...regions] } : { ok };
		timeline.measure(name, { start: startTime, detail });
		run.add(name);
	};
}

/**
 * @template T
 * @param {'filter' | 'render'} step
 * @param {() => T} work
 * @param {Iterable<string>} [regions]
 * @returns {T}
 */
export function measureSyncStep(step, work, regions) {
	const finish = startPerformanceStep(step, regions);
	if (!finish) return work();
	let ok = false;
	try {
		const result = work();
		ok = true;
		return result;
	} finally {
		finish(ok);
	}
}
