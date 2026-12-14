// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	ingestFile,
	joinDatasetsInWorker,
	progressLabelForStage,
	ingestErrorMessage,
	__setIngestWorkerFactoryForTesting,
} from '../../src/services/dataIngestService.js';
import { t } from '../../src/services/i18nService.js';
import { startPerformanceRecording, stopPerformanceRecording } from '../../src/services/performanceMarks.js';

class MockWorker {
	constructor() {
		this.terminated = false;
		this.onmessage = null;
		this.onerror = null;
		this.postMessages = [];
		this._handler = null;
	}
	onPost(handler) {
		this._handler = handler;
	}
	postMessage(data) {
		this.postMessages.push(data);
		if (this._handler) this._handler(data, this);
	}
	terminate() {
		this.terminated = true;
	}
	emit(message) {
		if (this.onmessage) this.onmessage({ data: message });
	}
	emitError(event) {
		if (this.onerror) this.onerror(event);
	}
}

describe('ingestFile', () => {
	let worker;

	beforeEach(() => {
		worker = new MockWorker();
		__setIngestWorkerFactoryForTesting(() => worker);
	});

	afterEach(() => {
		stopPerformanceRecording();
		__setIngestWorkerFactoryForTesting(null);
	});

	it('times the file request through progress and row confirmation until the final reply', async () => {
		startPerformanceRecording();
		const ingest = ingestFile({ kind: 'csv', text: 'x\n1' }, { onRowCount: () => true });
		await Promise.resolve();
		const { id } = worker.postMessages[0];
		const continued = new Promise(resolve => worker.onPost(resolve));
		worker.emit({ id, type: 'progress', stage: 'parsing', percent: 30 });
		worker.emit({ id, type: 'row-count', rowCount: 1, columnCount: 1 });
		await expect(continued).resolves.toMatchObject({ id, type: 'continue' });
		expect(globalThis.performance.getEntriesByName('chive:ingest')).toEqual([]);
		worker.emit({ id, type: 'done', result: { rows: [{ x: 1 }] } });
		expect((await ingest).ok).toBe(true);

		expect(stopPerformanceRecording()).toMatchObject([{ name: 'chive:ingest', detail: { ok: true } }]);
	});

	it('marks an aborted request as failed and ignores joins and work cancelled before posting', async () => {
		startPerformanceRecording();
		const controller = new AbortController();
		const config = { signal: controller.signal };
		const input = { kind: 'csv', text: 'x\n1' };
		const ingest = ingestFile(input, config);
		await Promise.resolve();
		controller.abort();
		await ingest;
		await ingestFile(input, config);
		worker.onPost(({ id }) => queueMicrotask(() => worker.emit({ id, type: 'done', result: {} })));
		await joinDatasetsInWorker({});

		expect(stopPerformanceRecording()).toMatchObject([{ name: 'chive:ingest', detail: { ok: false } }]);
	});

	it('forwards progress messages and resolves with the worker result on done', async () => {
		const onProgress = vi.fn();

		worker.onPost((data, w) => {
			queueMicrotask(() => {
				w.emit({ id: data.id, type: 'progress', stage: 'parsing', percent: 30 });
				w.emit({ id: data.id, type: 'progress', stage: 'normalize', percent: 70 });
				w.emit({
					id: data.id,
					type: 'done',
					result: {
						rows: [{ x: 1 }],
						columns: [{ name: 'x', type: 'number' }],
						precomputedStats: { numeric: [], categorical: [] },
					},
				});
			});
		});

		const result = await ingestFile({ kind: 'csv', text: 'x\n1' }, { onProgress });

		expect(result.ok).toBe(true);
		expect(result.value.rows).toEqual([{ x: 1 }]);
		expect(onProgress).toHaveBeenCalledTimes(2);
		expect(onProgress).toHaveBeenNthCalledWith(1, { stage: 'parsing', percent: 30, label: undefined });
		expect(onProgress).toHaveBeenNthCalledWith(2, { stage: 'normalize', percent: 70, label: undefined });
		expect(worker.terminated).toBe(true);
	});

	it('forwards options including decimalSeparator and dropColumns to the worker', async () => {
		worker.onPost((data, w) => {
			queueMicrotask(() => {
				w.emit({ id: data.id, type: 'done', result: { rows: [], columns: [], precomputedStats: { numeric: [], categorical: [] } } });
			});
		});

		await ingestFile(
			{ kind: 'csv', text: 'x', options: { decimalSeparator: ',', dropColumns: ['drop_me'] } },
		);

		expect(worker.postMessages).toHaveLength(1);
		expect(worker.postMessages[0].kind).toBe('csv');
		expect(worker.postMessages[0].options).toEqual({ decimalSeparator: ',', dropColumns: ['drop_me'] });
	});

	it.each([undefined, ','])('sends join inputs and the %s separator through the worker host', async decimalSeparator => {
		const join = {
			leftRows: [{ id: 1 }],
			rightRows: [{ id: 1 }],
			leftKeys: ['id'],
			rightKeys: ['id'],
		};
		worker.onPost((data, w) => {
			queueMicrotask(() => {
				w.emit({
					id: data.id,
					type: 'done',
					result: {
						rows: [{ id: 1 }],
						columns: [{ name: 'id', type: 'number' }],
						precomputedStats: { numeric: [], categorical: [] },
					},
				});
			});
		});

		const result = await joinDatasetsInWorker(join, { decimalSeparator });

		expect(result.ok).toBe(true);
		expect(result.value.rows).toEqual([{ id: 1 }]);
		expect(worker.postMessages[0]).toEqual(expect.objectContaining({
			kind: 'join',
			join,
			options: decimalSeparator === undefined ? {} : { decimalSeparator },
		}));
	});

	it('uses a counter fallback for worker message ids when crypto.randomUUID is unavailable', async () => {
		const originalCrypto = globalThis.crypto;
		vi.stubGlobal('crypto', {});
		const randomSpy = vi.spyOn(Math, 'random').mockImplementation(() => {
			throw new Error('Math.random should not be called for ingest ids');
		});

		try {
			worker.onPost((data, w) => {
				expect(data.id).toMatch(/^ingest-\d+-\d+$/);
				queueMicrotask(() => {
					w.emit({ id: data.id, type: 'done', result: { rows: [], columns: [], precomputedStats: { numeric: [], categorical: [] } } });
				});
			});

			const result = await ingestFile({ kind: 'csv', text: 'x' });

			expect(result.ok).toBe(true);
			expect(randomSpy).not.toHaveBeenCalled();
		} finally {
			randomSpy.mockRestore();
			vi.stubGlobal('crypto', originalCrypto);
		}
	});

	it('resolves with cancelled when the AbortSignal fires before done', async () => {
		const controller = new AbortController();

		// Worker receives postMessage but never replies, caller will abort.
		worker.onPost(() => {});

		const promise = ingestFile({ kind: 'csv', text: 'x\n1' }, { signal: controller.signal });

		// Yield so the Promise constructor's setup (onmessage assignment, signal listener,
		// initial postMessage) has run before we abort.
		await Promise.resolve();

		controller.abort();

		const result = await promise;
		expect(result.ok).toBe(false);
		expect(result.reason).toBe('cancelled');
		expect(worker.terminated).toBe(true);
	});

	it('resolves cancelled without posting when the signal fires while the worker starts', async () => {
		worker.onPost(data => queueMicrotask(() => worker.emit({ id: data.id, type: 'done', result: { rows: [] } })));
		const controller = new AbortController();

		const promise = ingestFile({ kind: 'csv', text: 'x\n1' }, { signal: controller.signal });
		controller.abort();

		await expect(promise).resolves.toEqual({ ok: false, reason: 'cancelled' });
		expect(worker.postMessages).toEqual([]);
		expect(worker.terminated).toBe(true);
	});

	it('resolves a join cancelled without posting when the signal fires while the worker starts', async () => {
		worker.onPost(data => queueMicrotask(() => worker.emit({ id: data.id, type: 'done', result: { rows: [] } })));
		const controller = new AbortController();

		const promise = joinDatasetsInWorker({}, { signal: controller.signal });
		controller.abort();

		await expect(promise).resolves.toEqual({ ok: false, reason: 'cancelled' });
		expect(worker.postMessages).toEqual([]);
		expect(worker.terminated).toBe(true);
	});

	it('returns cancelled immediately when the signal is already aborted', async () => {
		const controller = new AbortController();
		controller.abort();

		const result = await ingestFile({ kind: 'csv', text: 'x\n1' }, { signal: controller.signal });
		expect(result.ok).toBe(false);
		expect(result.reason).toBe('cancelled');
	});

	it('resolves with the message reason when the worker posts type=error', async () => {
		worker.onPost((data, w) => {
			queueMicrotask(() => {
				w.emit({ id: data.id, type: 'error', message: 'parse-failed' });
			});
		});

		const result = await ingestFile({ kind: 'csv', text: 'invalid' });
		expect(result.ok).toBe(false);
		expect(result.reason).toBe('parse-failed');
		expect(worker.terminated).toBe(true);
	});

	it('prefers the reason field over message on a type=error', async () => {
		worker.onPost((data, w) => {
			queueMicrotask(() => {
				w.emit({ id: data.id, type: 'error', reason: 'csv-empty', message: 'legacy-text' });
			});
		});

		const result = await ingestFile({ kind: 'csv', text: 'invalid' });
		expect(result.reason).toBe('csv-empty');
	});

	it('falls back to message when reason is not a string', async () => {
		worker.onPost((data, w) => {
			queueMicrotask(() => {
				w.emit({ id: data.id, type: 'error', reason: 123, message: 'legacy-text' });
			});
		});

		const result = await ingestFile({ kind: 'csv', text: 'invalid' });
		expect(result.reason).toBe('legacy-text');
	});

	it('falls back to ingest-error for a garbage error payload', async () => {
		worker.onPost((data, w) => {
			queueMicrotask(() => {
				w.emit({ id: data.id, type: 'error', reason: 123, message: null });
			});
		});

		const result = await ingestFile({ kind: 'csv', text: 'invalid' });
		expect(result.reason).toBe('ingest-error');
	});

	it('ignores stale messages whose id does not match the in-flight request', async () => {
		const onProgress = vi.fn();

		worker.onPost((data, w) => {
			queueMicrotask(() => {
				w.emit({ id: 'wrong-id', type: 'progress', stage: 'parsing', percent: 50 });
				w.emit({ id: data.id, type: 'done', result: { rows: [], columns: [], precomputedStats: { numeric: [], categorical: [] } } });
			});
		});

		const result = await ingestFile({ kind: 'csv', text: 'x' }, { onProgress });
		expect(result.ok).toBe(true);
		expect(onProgress).not.toHaveBeenCalled();
	});

	it('handles worker.onerror as a fail result', async () => {
		worker.onPost((_, w) => {
			queueMicrotask(() => w.emitError({ message: 'spawn-died' }));
		});

		const result = await ingestFile({ kind: 'csv', text: 'x' });
		expect(result.ok).toBe(false);
		expect(result.reason).toBe('spawn-died');
		expect(worker.terminated).toBe(true);
	});
});

describe('ingestFile message validation', () => {
	let worker;

	beforeEach(() => {
		worker = new MockWorker();
		__setIngestWorkerFactoryForTesting(() => worker);
	});

	afterEach(() => {
		__setIngestWorkerFactoryForTesting(null);
	});

	function validResult() {
		return { rows: [], columns: [], precomputedStats: { numeric: [], categorical: [] } };
	}

	it('skips a progress message with a non-string stage', async () => {
		const onProgress = vi.fn();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

		worker.onPost((data, w) => {
			queueMicrotask(() => {
				w.emit({ id: data.id, type: 'progress', stage: 42, percent: 50 });
				w.emit({ id: data.id, type: 'done', result: validResult() });
			});
		});

		const result = await ingestFile({ kind: 'csv', text: 'x' }, { onProgress });

		expect(result.ok).toBe(true);
		expect(onProgress).not.toHaveBeenCalled();
		expect(warn).toHaveBeenCalledWith('[chive:ingest] skipping malformed progress message', expect.any(Object));
		warn.mockRestore();
	});

	it('skips a progress message with non-finite percent', async () => {
		const onProgress = vi.fn();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

		worker.onPost((data, w) => {
			queueMicrotask(() => {
				w.emit({ id: data.id, type: 'progress', stage: 'parsing', percent: NaN });
				w.emit({ id: data.id, type: 'done', result: validResult() });
			});
		});

		const result = await ingestFile({ kind: 'csv', text: 'x' }, { onProgress });

		expect(result.ok).toBe(true);
		expect(onProgress).not.toHaveBeenCalled();
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});

	it('skips a progress message with out-of-range percent', async () => {
		const onProgress = vi.fn();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

		worker.onPost((data, w) => {
			queueMicrotask(() => {
				w.emit({ id: data.id, type: 'progress', stage: 'parsing', percent: 150 });
				w.emit({ id: data.id, type: 'done', result: validResult() });
			});
		});

		const result = await ingestFile({ kind: 'csv', text: 'x' }, { onProgress });

		expect(result.ok).toBe(true);
		expect(onProgress).not.toHaveBeenCalled();
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});

	it('forwards a progress message with a non-string label but coerces label to undefined', async () => {
		const onProgress = vi.fn();

		worker.onPost((data, w) => {
			queueMicrotask(() => {
				w.emit({ id: data.id, type: 'progress', stage: 'parsing', percent: 30, label: 42 });
				w.emit({ id: data.id, type: 'done', result: validResult() });
			});
		});

		const result = await ingestFile({ kind: 'csv', text: 'x' }, { onProgress });

		expect(result.ok).toBe(true);
		expect(onProgress).toHaveBeenCalledTimes(1);
		expect(onProgress).toHaveBeenCalledWith({ stage: 'parsing', percent: 30, label: undefined });
	});

	it('resolves fail when done.result is null', async () => {
		worker.onPost((data, w) => {
			queueMicrotask(() => {
				w.emit({ id: data.id, type: 'done', result: null });
			});
		});

		const result = await ingestFile({ kind: 'csv', text: 'x' });

		expect(result.ok).toBe(false);
		expect(result.reason).toBe('ingest-malformed-result');
		expect(worker.terminated).toBe(true);
	});

	it('resolves fail when done.result is a non-object', async () => {
		worker.onPost((data, w) => {
			queueMicrotask(() => {
				w.emit({ id: data.id, type: 'done', result: 'oops' });
			});
		});

		const result = await ingestFile({ kind: 'csv', text: 'x' });

		expect(result.ok).toBe(false);
		expect(result.reason).toBe('ingest-malformed-result');
		expect(worker.terminated).toBe(true);
	});

	it('resolves fail when done.result is an array', async () => {
		worker.onPost((data, w) => {
			queueMicrotask(() => {
				w.emit({ id: data.id, type: 'done', result: [{ x: 1 }] });
			});
		});

		const result = await ingestFile({ kind: 'csv', text: 'x' });

		expect(result.ok).toBe(false);
		expect(result.reason).toBe('ingest-malformed-result');
		expect(worker.terminated).toBe(true);
	});
});

describe('ingestFile when the worker misbehaves', () => {
	let worker;

	beforeEach(() => {
		vi.useFakeTimers();
		worker = new MockWorker();
		__setIngestWorkerFactoryForTesting(() => worker);
	});

	afterEach(() => {
		__setIngestWorkerFactoryForTesting(null);
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it.each([
		{
			outcome: 'its request cannot be cloned',
			reason: 'worker-post-failed',
			warnings: 1,
			misbehave: w => {
				w.postMessage = () => {
					const err = new Error('could not be cloned');
					err.name = 'DataCloneError';
					throw err;
				};
			},
		},
		{
			outcome: 'it never replies',
			reason: 'worker-timeout',
			warnings: 0,
			misbehave: () => {},
		},
		{
			outcome: 'its reply cannot be deserialized',
			reason: 'worker-message-error',
			warnings: 0,
			misbehave: w => w.onPost(() => queueMicrotask(() => w.onmessageerror?.({ data: null }))),
		},
		{
			outcome: 'it replies with an unknown type',
			reason: 'ingest-unknown-message',
			warnings: 0,
			misbehave: w => w.onPost(data => queueMicrotask(() => w.emit({ id: data.id, type: 'surprise' }))),
		},
	])('resolves $reason and cleans up when $outcome', async ({ reason, warnings, misbehave }) => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const controller = new AbortController();
		const removeListener = vi.spyOn(controller.signal, 'removeEventListener');
		misbehave(worker);

		const promise = ingestFile({ kind: 'csv', text: 'x\n1' }, { signal: controller.signal });
		await vi.advanceTimersByTimeAsync(120000);

		await expect(promise).resolves.toEqual({ ok: false, reason });
		expect(worker.terminated).toBe(true);
		expect(removeListener).toHaveBeenCalledWith('abort', expect.any(Function));
		expect(vi.getTimerCount()).toBe(0);
		expect(warn).toHaveBeenCalledTimes(warnings);
	});

	it('restarts the two-minute wait on every progress message', async () => {
		const promise = ingestFile({ kind: 'csv', text: 'x\n1' });
		await vi.advanceTimersByTimeAsync(100000);
		const { id } = worker.postMessages[0];
		worker.emit({ id, type: 'progress', stage: 'parsing', percent: 30 });
		await vi.advanceTimersByTimeAsync(100000);
		worker.emit({ id, type: 'done', result: { rows: [], columns: [], precomputedStats: { numeric: [], categorical: [] } } });

		await expect(promise).resolves.toMatchObject({ ok: true });
		expect(vi.getTimerCount()).toBe(0);
	});
});

describe('ingestFile with a row count question', () => {
	let worker;
	const result = { rows: [], columns: [], precomputedStats: { numeric: [], categorical: [] } };

	beforeEach(() => {
		vi.useFakeTimers();
		worker = new MockWorker();
		__setIngestWorkerFactoryForTesting(() => worker);
	});

	afterEach(() => {
		__setIngestWorkerFactoryForTesting(null);
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	/** Reply to the request with a row count; reply to `continue` with `done`. */
	function countThenFinish(rowCount = 300, columnCount = 4) {
		worker.onPost((data, w) => queueMicrotask(() => {
			if (data.type === 'continue') w.emit({ id: data.id, type: 'done', result });
			else w.emit({ id: data.id, type: 'row-count', rowCount, columnCount });
		}));
	}

	it('asks the worker to stop after parsing only when a callback can answer', async () => {
		countThenFinish();
		await ingestFile({ kind: 'csv', text: 'x', options: { decimalSeparator: ',' } }, { onRowCount: () => true });
		expect(worker.postMessages[0].options).toEqual({ decimalSeparator: ',', awaitRowCount: true });

		worker = new MockWorker();
		worker.onPost((data, w) => queueMicrotask(() => w.emit({ id: data.id, type: 'done', result })));
		await ingestFile({ kind: 'csv', text: 'x' });
		expect(worker.postMessages[0].options).toEqual({});
	});

	it('passes the counts to the callback and continues the same worker on approval', async () => {
		countThenFinish(300, 4);
		const onRowCount = vi.fn(() => true);
		const promise = ingestFile({ kind: 'csv', text: 'x' }, { onRowCount });

		await expect(promise).resolves.toEqual({ ok: true, value: result });
		expect(onRowCount).toHaveBeenCalledExactlyOnceWith({ rowCount: 300, columnCount: 4 });
		expect(worker.postMessages.map(message => message.type ?? 'request')).toEqual(['request', 'continue']);
		expect(worker.postMessages[1].id).toBe(worker.postMessages[0].id);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('terminates the worker and resolves cancelled when the answer is no', async () => {
		countThenFinish();
		const promise = ingestFile({ kind: 'csv', text: 'x' }, { onRowCount: async () => false });

		await expect(promise).resolves.toEqual({ ok: false, reason: 'cancelled' });
		expect(worker.terminated).toBe(true);
		expect(worker.postMessages).toHaveLength(1);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('does not time out while the answer is pending, and waits again after it', async () => {
		worker.onPost((data, w) => {
			if (!data.type) queueMicrotask(() => w.emit({ id: data.id, type: 'row-count', rowCount: 1, columnCount: 1 }));
		});
		let answer;
		const promise = ingestFile({ kind: 'csv', text: 'x' }, { onRowCount: () => new Promise(resolve => { answer = resolve; }) });
		await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
		expect(worker.terminated).toBe(false);

		answer(true);
		await vi.advanceTimersByTimeAsync(0);
		expect(worker.postMessages.at(-1).type).toBe('continue');
		await vi.advanceTimersByTimeAsync(120000);
		await expect(promise).resolves.toEqual({ ok: false, reason: 'worker-timeout' });
	});

	it.each([
		['throws', () => { throw new Error('dialog broke'); }],
		['rejects', () => Promise.reject(new Error('dialog broke'))],
	])('resolves row-count-confirm-failed when the callback %s', async (_label, onRowCount) => {
		countThenFinish();
		await expect(ingestFile({ kind: 'csv', text: 'x' }, { onRowCount })).resolves.toEqual({ ok: false, reason: 'row-count-confirm-failed' });
		expect(worker.terminated).toBe(true);
	});

	it.each([
		{ rowCount: -1, columnCount: 2 },
		{ rowCount: 1.5, columnCount: 2 },
		{ rowCount: 3, columnCount: '2' },
	])('rejects a malformed count %o', async counts => {
		worker.onPost((data, w) => queueMicrotask(() => w.emit({ id: data.id, type: 'row-count', ...counts })));
		const onRowCount = vi.fn(() => true);

		await expect(ingestFile({ kind: 'csv', text: 'x' }, { onRowCount })).resolves.toEqual({ ok: false, reason: 'ingest-malformed-row-count' });
		expect(onRowCount).not.toHaveBeenCalled();
		expect(worker.terminated).toBe(true);
	});

	it('ignores an answer that arrives after a cancel', async () => {
		worker.onPost((data, w) => {
			if (!data.type) queueMicrotask(() => w.emit({ id: data.id, type: 'row-count', rowCount: 1, columnCount: 1 }));
		});
		const controller = new AbortController();
		let answer;
		const promise = ingestFile({ kind: 'csv', text: 'x' }, {
			signal: controller.signal,
			onRowCount: () => new Promise(resolve => { answer = resolve; }),
		});
		await vi.advanceTimersByTimeAsync(0);
		controller.abort();

		await expect(promise).resolves.toEqual({ ok: false, reason: 'cancelled' });
		answer(true);
		await vi.advanceTimersByTimeAsync(0);
		expect(worker.postMessages).toHaveLength(1);
	});

	it('reports a continue that cannot be sent', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		countThenFinish();
		const post = worker.postMessage.bind(worker);
		worker.postMessage = data => {
			if (data.type === 'continue') throw new Error('gone');
			post(data);
		};

		await expect(ingestFile({ kind: 'csv', text: 'x' }, { onRowCount: () => true })).resolves.toEqual({ ok: false, reason: 'worker-post-failed' });
		expect(worker.terminated).toBe(true);
		expect(warn).toHaveBeenCalledTimes(1);
	});
});

describe('progressLabelForStage', () => {
	it('maps each known stage to a non-empty string', () => {
		const fileName = 'iris.csv';
		expect(progressLabelForStage('parsing', fileName)).toBeTruthy();
		expect(progressLabelForStage('joining', fileName)).toBeTruthy();
		expect(progressLabelForStage('decimal-detection', fileName)).toBeTruthy();
		expect(progressLabelForStage('type-detection', fileName)).toBeTruthy();
		expect(progressLabelForStage('normalize', fileName)).toBeTruthy();
		expect(progressLabelForStage('stats', fileName)).toBeTruthy();
	});

	it('returns undefined for unknown stages', () => {
		expect(progressLabelForStage('mystery', 'x')).toBeUndefined();
	});
});

describe('ingestErrorMessage', () => {
	it('accepts an explicit fallback for untranslated reasons without replacing known details', () => {
		expect(ingestErrorMessage('worker-error', '')).toBe('');
		expect(ingestErrorMessage('constructor', '')).toBe('');
		expect(ingestErrorMessage(undefined, 'fallback')).toBe('fallback');
		expect(ingestErrorMessage('csv-empty', '')).toBe(t('chive-ingest-error-csv-empty'));
	});
	it('maps a known parse reason to its localized message', () => {
		// Compare against t(key) (not an English literal) so it is locale-independent.
		expect(ingestErrorMessage('csv-empty')).toBe(t('chive-ingest-error-csv-empty'));
		expect(ingestErrorMessage('json-syntax')).toBe(t('chive-ingest-error-json-syntax'));
		expect(ingestErrorMessage('json-unrecognized')).toBe(t('chive-ingest-error-json-unrecognized'));
	});

	it('returns an unknown non-empty reason unchanged as a diagnostic', () => {
		expect(ingestErrorMessage('worker-error')).toBe('worker-error');
	});

	it('returns the neutral ingest-error id for a falsy reason (never undefined)', () => {
		expect(ingestErrorMessage('')).toBe('ingest-error');
		expect(ingestErrorMessage(undefined)).toBe('ingest-error');
	});
});
