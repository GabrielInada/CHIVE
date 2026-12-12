import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRenderScheduler } from '../../src/app/renderScheduler.js';

let frames;
let nextFrameId;
let renderFull;
let renderRegions;
let onError;

function createScheduler() {
	return createRenderScheduler({
		requestFrame: callback => {
			const id = nextFrameId++;
			frames.set(id, callback);
			return id;
		},
		cancelFrame: id => frames.delete(id),
		renderFull,
		renderRegions,
		onError,
	});
}

function flushFrame() {
	const pending = [...frames.values()];
	frames.clear();
	pending.forEach(callback => callback(16));
}

beforeEach(() => {
	frames = new Map();
	nextFrameId = 1;
	renderFull = vi.fn();
	renderRegions = vi.fn();
	onError = vi.fn();
});

describe('createRenderScheduler', () => {
	it('coalesces full refreshes into one frame', () => {
		const scheduler = createScheduler();

		scheduler.scheduleFull();
		scheduler.scheduleFull();
		expect(frames.size).toBe(1);
		expect(renderFull).not.toHaveBeenCalled();

		flushFrame();
		expect(renderFull).toHaveBeenCalledTimes(1);
		expect(frames.size).toBe(0);
	});

	it('batches the regions marked before a frame into one set', () => {
		const scheduler = createScheduler();

		scheduler.scheduleRegion('workspace');
		scheduler.scheduleRegion('controls');
		scheduler.scheduleRegion('workspace');
		expect(frames.size).toBe(1);

		flushFrame();
		expect(renderRegions).toHaveBeenCalledTimes(1);
		expect([...renderRegions.mock.calls[0][0]]).toEqual(['workspace', 'controls']);
		expect(renderFull).not.toHaveBeenCalled();
	});

	it('lets a full refresh subsume regions in either scheduling order', () => {
		const scheduler = createScheduler();

		scheduler.scheduleRegion('workspace');
		scheduler.scheduleFull();
		flushFrame();
		scheduler.scheduleFull();
		scheduler.scheduleRegion('workspace');
		flushFrame();

		expect(renderFull).toHaveBeenCalledTimes(2);
		expect(renderRegions).not.toHaveBeenCalled();
	});

	it('drops region and full work scheduled during a full render', () => {
		const scheduler = createScheduler();
		renderFull.mockImplementationOnce(() => {
			scheduler.scheduleRegion('workspace');
			scheduler.scheduleFull();
		});

		scheduler.scheduleFull();
		flushFrame();

		expect(frames.size).toBe(0);
		expect(renderFull).toHaveBeenCalledTimes(1);
		expect(renderRegions).not.toHaveBeenCalled();
	});

	it('clears the full-render guard once the synchronous render returns', () => {
		const scheduler = createScheduler();

		scheduler.scheduleFull();
		flushFrame();
		scheduler.scheduleRegion('workspace');
		flushFrame();

		expect(renderRegions).toHaveBeenCalledTimes(1);
	});

	it('queues region work scheduled during a region render for the next frame', () => {
		const scheduler = createScheduler();
		renderRegions.mockImplementationOnce(() => scheduler.scheduleRegion('panel'));

		scheduler.scheduleRegion('workspace');
		flushFrame();
		expect(frames.size).toBe(1);

		flushFrame();
		expect(renderRegions).toHaveBeenCalledTimes(2);
		expect([...renderRegions.mock.calls[1][0]]).toEqual(['panel']);
	});

	it('reports scheduled render errors and keeps scheduling', () => {
		const scheduler = createScheduler();
		const fullError = new Error('full boom');
		const regionError = new Error('region boom');
		renderFull.mockImplementationOnce(() => {
			throw fullError;
		});
		renderRegions.mockImplementationOnce(() => {
			throw regionError;
		});

		scheduler.scheduleFull();
		flushFrame();
		scheduler.scheduleRegion('list');
		flushFrame();
		expect(onError.mock.calls).toEqual([[fullError], [regionError]]);

		scheduler.scheduleFull();
		scheduler.scheduleRegion('list');
		flushFrame();
		expect(renderFull).toHaveBeenCalledTimes(2);
	});

	it('runs a full refresh now, cancelling pending work', () => {
		const scheduler = createScheduler();

		scheduler.scheduleRegion('workspace');
		scheduler.runFullNow();
		expect(renderFull).toHaveBeenCalledTimes(1);
		expect(frames.size).toBe(0);

		flushFrame();
		expect(renderRegions).not.toHaveBeenCalled();
		expect(renderFull).toHaveBeenCalledTimes(1);
	});

	it('lets a synchronous full refresh throw, then accepts later work', () => {
		const scheduler = createScheduler();
		renderFull.mockImplementationOnce(() => {
			throw new Error('boot boom');
		});

		expect(() => scheduler.runFullNow()).toThrow('boot boom');
		expect(onError).not.toHaveBeenCalled();

		scheduler.scheduleRegion('workspace');
		flushFrame();
		expect(renderRegions).toHaveBeenCalledTimes(1);
	});
});
