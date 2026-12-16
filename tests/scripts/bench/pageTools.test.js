import { afterEach, expect, it, vi } from 'vitest';
import { createPageTools } from '../../../scripts/bench/pageTools.mjs';

// Chrome queues a painted frame's long-animation-frame and event entries only once
// the frame's presentation time is known. The fake page releases each entry at a
// given clock time, and every animation frame advances the clock by 16 ms. Each case
// has ended by 200 ms, when the benchmark stops observing.
function fakePage(entries) {
	let now = 200;
	const observers = [];
	const pending = [...entries];
	function deliver(observer) {
		const ready = pending.filter(entry => entry.type === observer.type && entry.at <= now);
		for (const entry of ready) pending.splice(pending.indexOf(entry), 1);
		return ready;
	}
	class PerformanceObserver {
		static supportedEntryTypes = ['longtask', 'long-animation-frame', 'event'];
		observe({ type }) {
			this.type = type;
			observers.push(this);
		}
		takeRecords() { return deliver(this); }
		disconnect() { observers.splice(observers.indexOf(this), 1); }
	}
	vi.stubGlobal('PerformanceObserver', PerformanceObserver);
	vi.stubGlobal('performance', { now: () => now });
	// A macrotask, so a wait that never ends fails on the test timeout instead of hanging.
	vi.stubGlobal('requestAnimationFrame', callback => setTimeout(() => {
		now += 16;
		callback(now);
	}));
	return { observers };
}

afterEach(() => vi.unstubAllGlobals());

const longTask = { type: 'longtask', at: 0, startTime: 10, duration: 160 };

it('waits for the long frame Chrome delivers after the painted frame is presented', async () => {
	fakePage([longTask, { type: 'long-animation-frame', at: 400, startTime: 5, duration: 180, blockingDuration: 110 }]);
	const tools = createPageTools();
	const observation = {};
	const stop = tools.startObservers(observation);
	await stop();
	expect(observation.longFrames).toEqual([{ startTime: 5, duration: 180, blockingDuration: 110 }]);
});

it('gives up after 1 s when a long task never gets a frame', async () => {
	const { observers } = fakePage([longTask]);
	const tools = createPageTools();
	const observation = {};
	await tools.startObservers(observation)();
	expect(observation.longFrames).toEqual([]);
	expect(tools.clock()).toBeGreaterThanOrEqual(1200);
	expect(tools.clock()).toBeLessThan(1220);
	expect(observers).toHaveLength(0);
});

it('stops at once when every long task already lies in a reported frame', async () => {
	fakePage([longTask, { type: 'long-animation-frame', at: 0, startTime: 5, duration: 180, blockingDuration: 110 }]);
	const tools = createPageTools();
	const observation = {};
	await tools.startObservers(observation)();
	expect(tools.clock()).toBe(200);
});

it('does not count frames that end before or start after a long task', async () => {
	fakePage([
		longTask,
		{ type: 'long-animation-frame', at: 0, startTime: 0, duration: 10, blockingDuration: 0 },
		{ type: 'long-animation-frame', at: 0, startTime: 170, duration: 60, blockingDuration: 0 },
		{ type: 'long-animation-frame', at: 400, startTime: 5, duration: 165, blockingDuration: 110 },
	]);
	const tools = createPageTools();
	const observation = {};
	await tools.startObservers(observation)();
	expect(observation.longFrames.map(frame => frame.startTime)).toEqual([0, 170, 5]);
});

it('does not wait for frames of long tasks that begin after the case', async () => {
	fakePage([
		longTask,
		{ type: 'long-animation-frame', at: 400, startTime: 5, duration: 180, blockingDuration: 110 },
		{ type: 'longtask', at: 320, startTime: 230, duration: 90 },
	]);
	const tools = createPageTools();
	const observation = {};
	await tools.startObservers(observation)();
	expect(observation.longTasks).toHaveLength(2);
	expect(tools.clock()).toBeLessThan(420);
});

it('waits for an expected event entry as well', async () => {
	fakePage([{ type: 'event', at: 440, name: 'click', startTime: 12, duration: 64, processingStart: 13, processingEnd: 20, interactionId: 4 }]);
	const tools = createPageTools();
	const observation = { events: null };
	const stop = tools.startObservers(observation);
	await stop(({ events }) => events.some(entry => entry.name === 'click'));
	expect(observation.events).toEqual([
		{ name: 'click', startTime: 12, duration: 64, processingStart: 13, processingEnd: 20, interactionId: 4 },
	]);
});
