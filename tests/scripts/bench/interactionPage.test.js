import { expect, it, vi } from 'vitest';
import { measureSyncStep, stopPerformanceRecording } from '../../../src/services/performanceMarks.js';
import { armInteraction, sampleInteraction } from '../../../scripts/bench/interactionPage.mjs';
import { drivePointer } from '../../../scripts/bench/interaction.mjs';

function play(target, times, steps = 3) {
	let now = 0;
	const tools = {
		clock: () => now,
		frame: async () => {
			if (!times.length) throw new Error('Unexpected frame');
			now = times.shift();
			return now;
		},
	};
	return sampleInteraction(target, tools, 10000, steps);
}

it('requires the tooltip to survive a paint opportunity after the actual input', async () => {
	const visible = [false, true, false, true, true];
	const target = { operation: 'hover', start: 12, ready: () => visible.shift() };
	const result = await play(target, [20, 36, 52, 68, 84]);
	expect(result).toMatchObject({ start: 12, end: 84 });
});

it('rejects missing input and a click with no visible result', async () => {
	await expect(play({ operation: 'click', start: null }, [10, 10020])).rejects.toThrow(/input/);
	await expect(play({ operation: 'click', start: 10, ready: () => false }, [22, 10020])).rejects.toThrow(/10 s/);
});

it('measures actual simulation motion and rejects an idle graph', async () => {
	let x = 1;
	const result = await play({ operation: 'simulation', read: () => x++ }, [5, 21, 56, 72]);
	expect(result).toMatchObject({ frames: [5, 21, 56, 72], start: 5, end: 72 });
	expect(result.updates).toEqual([21, 56, 72]);
	await expect(play({ operation: 'simulation', read: () => 1 }, [5, 21, 37, 53])).rejects.toThrow(/motion/);
	const values = [0, 1, 2, 2, 2, 2];
	await expect(play({ operation: 'simulation', read: () => values.shift() ?? 2 }, [5, 21, 37, 53, 69, 85], 5))
		.rejects.toThrow(/motion/);
});

it('records rendered colors including a trailing preview after the last input', async () => {
	let count = 0;
	let color = 'old';
	const target = {
		operation: 'color',
		read: () => {
			if (count === 3) color = 'last';
			return color;
		},
		preview: () => {
			count++;
			if (count === 1) color = 'first';
			return count === 1 ? 'first' : 'last';
		},
	};
	const result = await play(target, [5, 21, 37, 53, 69, 85]);
	expect(result.updates).toHaveLength(2);
	expect(result.end).toBeGreaterThan(37);
	expect(count).toBe(3);
});

it('waits for the final picker value and rejects a missing preview', async () => {
	const target = { operation: 'color', read: () => 'old', preview: () => 'new' };
	await expect(play(target, [1, 17, 33, 49, 10002])).rejects.toThrow(/10 s/);
});

it('retains partial evidence and clears User Timing on a preview timeout', async () => {
	let now = 0;
	vi.stubGlobal('interactionTarget', {
		operation: 'color', read: () => 'old', preview: () => measureSyncStep('filter', () => 'new'),
	});
	vi.stubGlobal('interactionResult', null);
	const tools = {
		clock: () => now,
		frame: async () => { now += 6000; return now; },
		startObservers: () => () => {},
	};
	try {
		await armInteraction(tools, sampleInteraction, 10000, 24);
		const result = await globalThis.interactionResult;
		expect(result.error).toMatch(/10 s/);
		expect(result.frames).toEqual([6000, 12000, 18000]);
		expect(result.measures.map(step => step.name)).toEqual(['chive:filter', 'chive:filter']);
		expect(stopPerformanceRecording()).toEqual([]);
	} finally {
		stopPerformanceRecording();
		vi.unstubAllGlobals();
	}
});

it('keeps observing until the event entry for the actual input arrives', async () => {
	let expected;
	vi.stubGlobal('document', { addEventListener() {} });
	vi.stubGlobal('chiveDebug', { getErrorLog: () => [] });
	vi.stubGlobal('interactionTarget', { operation: 'click', element: { contains: () => true } });
	vi.stubGlobal('interactionResult', null);
	const tools = {
		clock: () => 0,
		frame: async () => 0,
		startObservers: () => async check => { expected = check; },
	};
	const sample = async target => { target.start = 12; };
	try {
		await armInteraction(tools, sample, 10000, 3);
		expect((await globalThis.interactionResult).error).toBeUndefined();
		expect(expected({ events: [] })).toBe(false);
		expect(expected({ events: [{ name: 'click', startTime: 40 }] })).toBe(false);
		expect(expected({ events: [{ name: 'pointerdown', startTime: 12 }] })).toBe(false);
		expect(expected({ events: [{ name: 'click', startTime: 12.4 }] })).toBe(true);
		expect(expected({ events: null })).toBe(true);

		// A zoom reports frames, not an event duration, so it never waits for one.
		vi.stubGlobal('interactionTarget', { operation: 'zoom', element: { contains: () => true } });
		await armInteraction(tools, sample, 10000, 3);
		await globalThis.interactionResult;
		expect(expected({ events: [] })).toBe(true);
	} finally {
		stopPerformanceRecording();
		vi.unstubAllGlobals();
	}
});

it('requires all wheel inputs before a zoom can finish', async () => {
	const target = { operation: 'zoom', start: 1, inputs: 1, ready: () => true };
	await expect(play(target, [18, 34, 10002])).rejects.toThrow(/10 s/);
});

it('does not finish a pan before release and a visible transform change', async () => {
	const target = { operation: 'pan', start: 5, released: false, ready: () => true };
	let now = 0;
	const result = await sampleInteraction(target, {
		clock: () => now,
		frame: async () => {
			now += 16;
			if (now === 48) target.released = true;
			return now;
		},
	}, 10000, 3);
	expect(result.end).toBe(64);
});

it('sends separate trusted mouse gestures, ending the drag at the last sampled position', async () => {
	const point = { x: 500, y: 200 };
	const drive = async operation => {
		const events = [];
		const cdp = { send: async (method, params) => events.push({ method, ...params }) };
		await drivePointer(cdp, 'page', operation, point, 3);
		return events;
	};
	expect((await drive('hover')).map(e => e.type)).toEqual(['mouseMoved']);
	expect((await drive('filter')).map(e => e.type)).toEqual(['mousePressed', 'mouseReleased']);
	const pan = await drive('pan');
	expect(pan.map(e => e.type)).toEqual(['mousePressed', 'mouseMoved', 'mouseMoved', 'mouseMoved', 'mouseReleased']);
	expect(pan.at(-1).x).toBe(pan.at(-2).x);
	expect(pan.at(-1).x).toBeGreaterThan(point.x);
	expect((await drive('drag')).slice(1, -1).every(e => e.buttons === 1)).toBe(true);
	expect((await drive('zoom')).every(e => e.type === 'mouseWheel' && e.deltaY < 0)).toBe(true);
});
