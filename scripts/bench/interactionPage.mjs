/** Run on Chrome's page clock. Each function is injected by the Node runner. */
export async function sampleInteraction(target, { clock, frame }, stopMs, steps, observation = {}) {
	const { operation, read } = target;
	const simulation = operation === 'simulation';
	const color = operation === 'color';
	const armed = clock();
	// Keep partial samples available if a frame or preview exceeds the deadline.
	const frames = observation.frames = [];
	const updates = observation.updates = [];
	observation.filteredRows = target.filteredRows;
	let previousFrame;
	let previousValue;
	let lastColor;
	let ready = false;
	while (true) {
		const timestamp = await frame();
		const now = clock();
		if ((simulation || color) && !frames.length) target.start = now;
		if (!Number.isFinite(target.start)) {
			if (now - armed > stopMs) throw new Error(`No ${operation} input within 10 s`);
			previousFrame = timestamp;
			continue;
		}
		if (!frames.length && previousFrame !== undefined) frames.push(previousFrame);
		frames.push(timestamp);
		observation.start = target.start;
		observation.end = now;
		observation.inputs = target.inputs;
		if (now - target.start > stopMs) throw new Error(`No verified ${operation} result within 10 s`);

		if (color || simulation) {
			const value = read();
			if (value === null || value === undefined) throw new Error(`Missing ${operation} mark`);
			if (frames.length > 1 && value !== previousValue) updates.push(timestamp);
			previousValue = value;
			if (simulation) {
				if (frames.length <= steps) continue;
				if (updates.length < 2 || updates.at(-1) < frames.at(-2)) throw new Error('No sustained network motion');
				return observation;
			}
			// Sample the previous paint before sending the next picker value.
			if (frames.length <= steps) {
				lastColor = target.preview(frames.length);
				target.inputs = frames.length;
			} else if (value === lastColor) {
				if (updates.length < 2) throw new Error('No live color preview');
				return observation;
			}
			continue;
		}

		const complete = operation === 'zoom' ? target.inputs >= steps
			: operation === 'pan' || operation === 'drag' ? target.released : true;
		const current = complete && target.ready();
		if (ready && current) return observation;
		ready = current;
	}
}

export async function armInteraction(tools, sample, stopMs, steps) {
	const { document, chiveDebug, interactionTarget: target, performance, AbortController } = globalThis;
	const { operation, element } = target;
	const timing = await import('../../src/services/performanceMarks.js');
	const observation = { longTasks: null, longFrames: null, events: null };
	const stop = tools.startObservers(observation);
	const controller = new AbortController();
	const listen = (name, listener) => document.addEventListener(name, event => {
		if (event.isTrusted) listener(event);
	}, { capture: true, signal: controller.signal });

	const eventName = { hover: 'pointerover', click: 'click', filter: 'click', zoom: 'wheel', pan: 'pointerdown', drag: 'pointerdown' }[operation];
	if (eventName) {
		listen(eventName, event => {
			if (!element.contains(event.target)) return;
			target.start ??= event.timeStamp;
			target.inputs++;
		});
	}
	if (operation === 'drag' || operation === 'pan') {
		listen('pointermove', event => { if (event.buttons === 1) target.inputs++; });
		listen('pointerup', () => { target.released = true; });
	}
	timing.startPerformanceRecording();
	async function run() {
		try {
			await sample(target, tools, stopMs, steps, observation);
			// Let the last paint happen. stop() then waits for its entries.
			await tools.frame();
			await tools.frame();
			if (operation === 'filter') {
				while (!performance.getEntriesByName('chive:persist', 'measure').length) await tools.frame();
			}
		} finally {
			controller.abort();
			// Hover, click and filter report the input's event entry, which Chrome also
			// holds until the frame after the input is presented.
			const timed = ['hover', 'click', 'filter'].includes(operation) && Number.isFinite(target.start);
			await stop(({ events }) => !timed || !events
				|| events.some(entry => entry.name === eventName && Math.abs(entry.startTime - target.start) < 1));
			observation.measures = timing.stopPerformanceRecording();
		}
		if (observation.measures.some(entry => !entry.detail.ok) || chiveDebug.getErrorLog().length) throw new Error('Interaction failed');
		return observation;
	}
	globalThis.interactionResult = run().catch(error => ({ ...observation, error: error.message }));
	if (eventName) await tools.frame();
}
