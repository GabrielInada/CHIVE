import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	measureSyncStep,
	startPerformanceRecording,
	startPerformanceStep,
	stopPerformanceRecording,
} from '../../src/services/performanceMarks.js';

const timeline = globalThis.performance;

afterEach(() => {
	stopPerformanceRecording();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	timeline.clearMarks('other');
	timeline.clearMeasures('other');
});

describe('benchmark timing', () => {
	it('reports unavailable User Timing before enabling a recording', () => {
		vi.stubGlobal('performance', {});
		expect(startPerformanceRecording).toThrow(/User Timing/);
		expect(measureSyncStep('filter', () => 42)).toBe(42);
	});

	it('rejects overlapping recordings without losing the first run', () => {
		startPerformanceRecording();
		measureSyncStep('filter', () => 42);
		expect(startPerformanceRecording).toThrow(/already/);
		expect(stopPerformanceRecording()).toMatchObject([{ name: 'chive:filter' }]);
	});

	it('leaves the timeline alone outside a recording', () => {
		const mark = vi.spyOn(timeline, 'mark');
		const result = {};
		expect(measureSyncStep('filter', () => result)).toBe(result);
		startPerformanceStep('ingest')?.(true);
		expect(mark).not.toHaveBeenCalled();
		expect(stopPerformanceRecording()).toEqual([]);
	});

	it('returns serializable timings once, clearing only the recorded marks and measures', () => {
		timeline.mark('other');
		timeline.measure('other');
		startPerformanceRecording();

		measureSyncStep('render', () => measureSyncStep('filter', () => 42), ['workspace']);
		expect(timeline.getEntriesByName('chive:filter', 'measure')).toHaveLength(1);
		const entries = stopPerformanceRecording();

		expect(entries).toHaveLength(2);
		expect(entries).toContainEqual({
			name: 'chive:render', entryType: 'measure',
			startTime: expect.any(Number), duration: expect.any(Number),
			detail: { ok: true, regions: ['workspace'] },
		});
		expect(entries).toContainEqual(expect.objectContaining({ name: 'chive:filter', detail: { ok: true } }));
		expect(JSON.parse(JSON.stringify(entries))).toEqual(entries);
		expect(timeline.getEntriesByName('chive:filter')).toEqual([]);
		expect(timeline.getEntriesByName('chive:render')).toEqual([]);
		expect(timeline.getEntriesByName('other')).toHaveLength(2);
		expect(stopPerformanceRecording()).toEqual([]);
	});

	it('uses each request’s own start when two ingests finish out of order', () => {
		const mark = timeline.mark.bind(timeline);
		vi.spyOn(timeline, 'mark')
			.mockImplementationOnce(name => mark(name, { startTime: 0 }))
			.mockImplementationOnce(name => mark(name, { startTime: 1 }));
		startPerformanceRecording();
		const first = startPerformanceStep('ingest');
		const second = startPerformanceStep('ingest');
		second(false);
		first(true);

		expect(stopPerformanceRecording()).toMatchObject([
			{ name: 'chive:ingest', startTime: 0, detail: { ok: true } },
			{ name: 'chive:ingest', startTime: 1, detail: { ok: false } },
		]);
		expect(timeline.getEntriesByName('chive:ingest')).toEqual([]);
	});

	it('ignores late completions across recording boundaries', () => {
		startPerformanceRecording();
		const finish = startPerformanceStep('persist');
		expect(stopPerformanceRecording()).toEqual([]);
		expect(timeline.getEntriesByName('chive:persist')).toEqual([]);

		startPerformanceRecording();
		finish(true);
		expect(stopPerformanceRecording()).toEqual([]);
		expect(timeline.getEntriesByName('chive:persist')).toEqual([]);
	});

	it('keeps a failed step distinct and rethrows the original error', () => {
		startPerformanceRecording();
		const error = new Error('private data');
		expect(() => measureSyncStep('filter', () => { throw error; })).toThrow(error);
		expect(stopPerformanceRecording()).toMatchObject([{ name: 'chive:filter', detail: { ok: false } }]);
	});
});
