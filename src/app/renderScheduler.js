// @ts-check
/**
 * Animation-frame render scheduler.
 *
 * Batches render requests into one flush per frame. "Full wins": a pending
 * full refresh subsumes every dirty region, and work scheduled while a full
 * render runs is dropped because that render already covers it. Region names
 * are opaque here; the caller decides what each one draws and in what order.
 *
 * Every render this scheduler runs is synchronous and finishes within its
 * frame, so the full-render guard is held only for that call. Work that spans
 * frames, such as progressive chart drawing, belongs to its own job and must
 * not hold the guard, or region renders would be dropped for many frames.
 */

/**
 * @typedef {Object} RenderSchedulerOptions
 * @property {(callback: FrameRequestCallback) => number} requestFrame
 * @property {(id: number) => void} cancelFrame
 * @property {() => void} renderFull - Draws the whole application view.
 * @property {(regions: ReadonlySet<string>) => void} renderRegions - Draws the regions marked dirty since the last flush.
 * @property {(error: unknown) => void} onError - Receives errors from scheduled renders.
 */

/**
 * @typedef {Object} RenderScheduler
 * @property {() => void} scheduleFull - Schedule one coalesced full refresh on the next frame.
 * @property {(region: string) => void} scheduleRegion - Mark a region dirty for the next frame. No-op while a full refresh is pending or running.
 * @property {() => void} runFullNow - Cancel pending work and run a full refresh synchronously. Its errors propagate to the caller.
 */

/**
 * @param {RenderSchedulerOptions} options
 * @returns {RenderScheduler}
 */
export function createRenderScheduler({ requestFrame, cancelFrame, renderFull, renderRegions, onError }) {
	/** @type {Set<string>} */
	const dirtyRegions = new Set();
	let fullQueued = false;
	let fullRenderInProgress = false;
	/** @type {number | null} */
	let frameId = null;

	function runFull() {
		fullQueued = false;
		dirtyRegions.clear();
		fullRenderInProgress = true;
		try {
			renderFull();
		} finally {
			dirtyRegions.clear();
			fullRenderInProgress = false;
		}
	}

	function flush() {
		frameId = null;
		if (fullQueued) {
			try {
				runFull();
			} catch (error) {
				onError(error);
			}
			return;
		}
		const regions = new Set(dirtyRegions);
		dirtyRegions.clear();
		try {
			renderRegions(regions);
		} catch (error) {
			onError(error);
		}
	}

	function requestFlush() {
		if (frameId === null) frameId = requestFrame(flush);
	}

	return {
		scheduleFull() {
			if (fullQueued || fullRenderInProgress) return;
			fullQueued = true;
			requestFlush();
		},
		scheduleRegion(region) {
			if (fullQueued || fullRenderInProgress) return;
			dirtyRegions.add(region);
			requestFlush();
		},
		runFullNow() {
			if (frameId !== null) {
				cancelFrame(frameId);
				frameId = null;
			}
			runFull();
		},
	};
}
