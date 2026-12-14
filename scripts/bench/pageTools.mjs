/** Injected into each inspected page. Keep all case timings on the page clock. */
export function createPageTools() {
	const { performance, PerformanceObserver, requestAnimationFrame } = globalThis;
	const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
	const clock = () => performance.now();

	function visible(element) {
		if (!element?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
		const rect = element.getBoundingClientRect();
		return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < globalThis.innerHeight
			&& rect.right > 0 && rect.left < globalThis.innerWidth;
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
			observers.push(() => {
				collect(observer.takeRecords());
				observer.disconnect();
			});
		}
		observe('longtask', 'longTasks');
		observe('long-animation-frame', 'longFrames');
		if (Object.hasOwn(observation, 'events')) observe('event', 'events');
		return () => {
			for (const stop of observers) stop();
		};
	}

	return { frame, clock, visible, startObservers };
}
