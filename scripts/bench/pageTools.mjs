/** Injected into each inspected page. Keep all case timings on the page clock. */
export function createPageTools() {
	const { performance, PerformanceObserver, requestAnimationFrame } = globalThis;
	const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
	const clock = () => performance.now();
	const ENTRY_WAIT_MS = 1000;

	function visible(element) {
		if (!element?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
		const rect = element.getBoundingClientRect();
		return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < globalThis.innerHeight
			&& rect.right > 0 && rect.left < globalThis.innerWidth;
	}

	// Every long task that began before the wait lies inside some long animation frame.
	function framesCover({ longTasks, longFrames }, until) {
		if (!longTasks || !longFrames) return true;
		const overlaps = (task, frame) => frame.startTime < task.startTime + task.duration
			&& task.startTime < frame.startTime + frame.duration;
		return longTasks.every(task => task.startTime >= until || longFrames.some(frame => overlaps(task, frame)));
	}

	function startObservers(observation) {
		const observers = [];
		function observe(type, key) {
			if (!PerformanceObserver.supportedEntryTypes.includes(type)) return;
			const entries = observation[key] = [];
			const collect = records => {
				for (const entry of records) {
					const { name, startTime, duration, blockingDuration, processingStart, processingEnd, interactionId } = entry;
					if (type === 'event') entries.push({ name, startTime, duration, processingStart, processingEnd, interactionId });
					else entries.push({ startTime, duration, blockingDuration });
				}
			};
			const observer = new PerformanceObserver(list => collect(list.getEntries()));
			observer.observe(type === 'event' ? { type, durationThreshold: 16 } : { type });
			observers.push({ take: () => collect(observer.takeRecords()), disconnect: () => observer.disconnect() });
		}
		observe('longtask', 'longTasks');
		observe('long-animation-frame', 'longFrames');
		if (Object.hasOwn(observation, 'events')) observe('event', 'events');
		// Chrome queues a painted frame's long-frame and event entries only once the frame
		// is presented, about 200 ms after it ends in headless Chrome. Wait for them, up to
		// a limit, since Chrome occasionally reports no frame for a long task at all.
		return async (expected = () => true) => {
			const until = clock();
			const deadline = until + ENTRY_WAIT_MS;
			for (;;) {
				for (const { take } of observers) take();
				if ((framesCover(observation, until) && expected(observation)) || clock() >= deadline) break;
				await frame();
			}
			for (const { disconnect } of observers) disconnect();
		};
	}

	return { frame, clock, visible, startObservers };
}
