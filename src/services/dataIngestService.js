/**
 * CHIVE Data Ingest Service.
 *
 * Host-side wrapper for the data-ingest Web Worker. Spawns one worker per
 * call, forwards progress messages via the supplied callback, and resolves
 * with an ok/fail result when the worker reports `done` or `error`. Any other
 * outcome resolves with a failure too: the caller's AbortSignal fires, the
 * worker errors or goes silent, or a message cannot be sent, read or
 * recognized. The call never rejects.
 *
 * A caller that passes `onRowCount` has the worker stop after parsing and
 * report its row and column counts. The callback's answer decides whether
 * the same worker continues or is terminated, so a file is never parsed
 * twice to ask about its size.
 *
 * The worker is spawned lazily with the browser-native
 * `new Worker(new URL(...), { type: 'module' })` pattern so the app runs
 * unchanged under both raw static hosting (nginx) and Vite dev. Tests
 * pre-empt the spawn via `__setIngestWorkerFactoryForTesting`.
 *
 * @typedef {import('../types.js').IngestPayload} IngestPayload
 * @typedef {import('../types.js').IngestProgress} IngestProgress
 * @typedef {import('../types.js').IngestRowCount} IngestRowCount
 * @typedef {import('../types.js').Result} Result
 */

import { ok, fail } from '../utils/result.js';
import { t } from './i18nService.js';
import { startPerformanceStep } from './performanceMarks.js';

/**
 * Map a worker progress stage to a localized user-facing label.
 * Caller passes the file (or sample dataset) name so the parsing label can include it.
 *
 * @param {string} stage - One of `'parsing'`, `'decimal-detection'`, `'type-detection'`, `'normalize'`, `'stats'`.
 * @param {string} fileName - Used to interpolate into the `'parsing'` label.
 * @returns {string | undefined} Localized label, or `undefined` for unknown stages so the caller can keep the previous label visible.
 */
export function progressLabelForStage(stage, fileName) {
	if (stage === 'parsing') return t('chive-progress-parsing', [fileName]);
	if (stage === 'joining') return t('chive-progress-joining');
	if (stage === 'decimal-detection' || stage === 'type-detection') return t('chive-progress-detecting-types');
	if (stage === 'normalize') return t('chive-progress-normalizing');
	if (stage === 'stats') return t('chive-progress-computing-stats');
	return undefined;
}

/** Parser reason code -> i18n key for the localized parse-error detail. @private */
const INGEST_ERROR_KEYS = {
	'csv-empty': 'chive-ingest-error-csv-empty',
	'json-syntax': 'chive-ingest-error-json-syntax',
	'json-empty': 'chive-ingest-error-json-empty',
	'json-array-empty': 'chive-ingest-error-json-array-empty',
	'json-unrecognized': 'chive-ingest-error-json-unrecognized',
};

/**
 * Map an ingest failure `reason` (from {@link ingestFile}) to a user-facing
 * detail string. Known parse reasons resolve to a localized message; any other
 * non-empty reason is returned as-is (a diagnostic id like `'worker-error'`);
 * a falsy reason yields the neutral `'ingest-error'`.
 * Callers may supply a localized fallback (or an empty string) to avoid exposing
 * diagnostic ids for unknown reasons. Known parse reasons keep their detail.
 * The dataset intake passes an empty string and words the failure itself.
 *
 * Never returns `undefined`.
 *
 * @param {string} [reason]
 * @param {string} [fallbackMessage] - Used only when the reason has no translation.
 * @returns {string}
 */
export function ingestErrorMessage(reason, fallbackMessage) {
	const key = Object.hasOwn(INGEST_ERROR_KEYS, reason) ? INGEST_ERROR_KEYS[reason] : null;
	if (key) return t(key);
	if (fallbackMessage !== undefined) return fallbackMessage;
	if (reason) return String(reason);
	return 'ingest-error';
}

/**
 * How long the worker may stay silent before the call fails. A healthy worker
 * reports progress between stages, so each progress message restarts the wait.
 * The wait is stopped while the worker waits for an answer about its row
 * count, which is the user's to give.
 * @private
 */
const WORKER_IDLE_TIMEOUT_MS = 120000;

let workerFactory = null;
let ingestIdCounter = 0;

/**
 * Test seam, replace the worker constructor with a stub that mimics the
 * postMessage / onmessage / terminate surface. Called by Vitest suites; not
 * used in production code.
 *
 * @internal
 * @param {(() => Worker) | null} factory - Pass `null` to restore the real spawner.
 */
export function __setIngestWorkerFactoryForTesting(factory) {
	workerFactory = factory;
}

/**
 * @private
 */
async function spawnIngestWorker() {
	// WHY: lazy spawn, workers are only created on the first ingest call, not at
	// module load. A user who never uploads a file should never pay for the
	// worker thread. This is intentional async init, not a missed `init()` call.
	if (workerFactory) return workerFactory();
	return new Worker(
		new URL('../workers/dataIngestWorker.js', import.meta.url),
		{ type: 'module' },
	);
}

/**
 * @private
 */
function generateId() {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return crypto.randomUUID();
	}
	ingestIdCounter += 1;
	return `ingest-${Date.now()}-${ingestIdCounter}`;
}

/**
 * @private
 */
function isFiniteNumber(value) {
	return typeof value === 'number' && Number.isFinite(value);
}

/**
 * @private
 */
function isCount(value) {
	return Number.isInteger(value) && value >= 0;
}

/**
 * Run one data-worker request. On success, the resolved
 * {@link Result} carries the parsed payload at `result.value` (an
 * {@link IngestPayload} or joined-data payload). On failure,
 * `result.reason` is a stable string
 * id (`'cancelled'`, `'worker-spawn-failed'`, `'worker-error'`,
 * `'worker-post-failed'`, `'worker-message-error'`, `'worker-timeout'`,
 * `'ingest-error'`, `'ingest-malformed-result'`, `'ingest-unknown-message'`, …).
 *
 * The call fails with `'worker-timeout'` after two minutes without a message
 * from the worker, not counting the time `onRowCount` takes to answer. The
 * worker is terminated and the abort listener is removed before the Promise
 * settles, regardless of outcome. The Promise never rejects.
 *
 * With `onRowCount`, the request carries `options.awaitRowCount`. When the
 * worker reports its counts, a `true` answer sends it `continue`; `false`
 * settles with `'cancelled'`, and a callback that throws or rejects settles
 * with `'row-count-confirm-failed'`. An answer that arrives after the call
 * has settled, for example after a cancel, is ignored.
 *
 * @param {Object} input
 * @param {{ onProgress?: (progress: IngestProgress) => void, signal?: AbortSignal, onRowCount?: (counts: IngestRowCount) => boolean | Promise<boolean> }} [config]
 * @returns {Promise<Result>} `{ ok: true, value: IngestPayload }` on success; `{ ok: false, reason }` otherwise.
 * @private
 */
async function runDataWorker(input, config = {}) {
	const { onProgress, signal, onRowCount } = config;

	if (signal?.aborted) return fail('cancelled');

	let worker;
	try {
		worker = await spawnIngestWorker();
	} catch (err) {
		return fail(err?.message || 'worker-spawn-failed');
	}

	// The abort listener is added only after this await, so a cancel that
	// arrived while the worker started has to be caught here.
	if (signal?.aborted) {
		try { worker.terminate(); } catch { /* ignore */ }
		return fail('cancelled');
	}

	const id = generateId();

	return new Promise((resolve) => {
		let settled = false;
		let watchdog = null;
		let finishIngest;

		const onAbort = () => {
			if (settled) return;
			finalize();
			resolve(fail('cancelled'));
		};

		const finalize = (succeeded = false) => {
			settled = true;
			finishIngest?.(succeeded);
			clearTimeout(watchdog);
			try { worker.terminate(); } catch { /* ignore */ }
			if (signal && typeof signal.removeEventListener === 'function') {
				signal.removeEventListener('abort', onAbort);
			}
		};

		const restartWatchdog = () => {
			clearTimeout(watchdog);
			watchdog = setTimeout(() => {
				if (settled) return;
				finalize();
				resolve(fail('worker-timeout'));
			}, WORKER_IDLE_TIMEOUT_MS);
		};

		const continueWorker = () => {
			restartWatchdog();
			try {
				worker.postMessage({ id, type: 'continue' });
			} catch (err) {
				console.warn('[chive:ingest] could not tell the worker to continue', err);
				finalize();
				resolve(fail('worker-post-failed'));
			}
		};

		const answerRowCount = (counts) => {
			// The user may take any time to answer; the worker is idle meanwhile.
			clearTimeout(watchdog);
			if (typeof onRowCount !== 'function') {
				continueWorker();
				return;
			}
			Promise.resolve()
				.then(() => onRowCount(counts))
				.then(
					approved => {
						if (settled) return;
						if (approved) {
							continueWorker();
							return;
						}
						finalize();
						resolve(fail('cancelled'));
					},
					() => {
						if (settled) return;
						finalize();
						resolve(fail('row-count-confirm-failed'));
					},
				);
		};

		worker.onmessage = (event) => {
			if (settled) return;
			const message = event.data || {};
			if (message.id !== id) return;

			if (message.type === 'progress') {
				restartWatchdog();
				const stageOk = typeof message.stage === 'string' && message.stage.length > 0;
				const percentOk = isFiniteNumber(message.percent) && message.percent >= 0 && message.percent <= 100;
				if (!stageOk || !percentOk) {
					console.warn('[chive:ingest] skipping malformed progress message', message);
					return;
				}
				if (typeof onProgress === 'function') {
					const label = typeof message.label === 'string' ? message.label : undefined;
					onProgress({ stage: message.stage, percent: message.percent, label });
				}
				return;
			}

			if (message.type === 'row-count') {
				if (!isCount(message.rowCount) || !isCount(message.columnCount)) {
					finalize();
					resolve(fail('ingest-malformed-row-count'));
					return;
				}
				answerRowCount({ rowCount: message.rowCount, columnCount: message.columnCount });
				return;
			}

			if (message.type === 'done') {
				if (!message.result || typeof message.result !== 'object' || Array.isArray(message.result)) {
					finalize();
					resolve(fail('ingest-malformed-result'));
					return;
				}
				finalize(true);
				resolve(ok({ value: message.result }));
				return;
			}

			if (message.type === 'error') {
				finalize();
				// Prefer the stable parser `reason`; fall back to the onmessage catch-all
				// `message`. Stay type-safe so a forged/garbage payload cannot put a
				// non-string on `result.reason`.
				const reason =
					typeof message.reason === 'string' && message.reason
						? message.reason
						: typeof message.message === 'string' && message.message
							? message.message
							: 'ingest-error';
				resolve(fail(reason));
				return;
			}

			finalize();
			resolve(fail('ingest-unknown-message'));
		};

		worker.onerror = (event) => {
			if (settled) return;
			finalize();
			resolve(fail(event?.message || 'worker-error'));
		};

		worker.onmessageerror = () => {
			if (settled) return;
			finalize();
			resolve(fail('worker-message-error'));
		};

		if (signal && typeof signal.addEventListener === 'function') {
			signal.addEventListener('abort', onAbort, { once: true });
		}

		const options = typeof onRowCount === 'function'
			? { ...input.options, awaitRowCount: true }
			: input.options || {};
		if (input.kind !== 'join') finishIngest = startPerformanceStep('ingest');
		try {
			worker.postMessage({ id, ...input, options });
		} catch (err) {
			// Keep the error for diagnosis; the reason id drops it.
			console.warn('[chive:ingest] could not send the request to the worker', err);
			finalize();
			resolve(fail('worker-post-failed'));
			return;
		}
		restartWatchdog();
	});
}

/**
 * Parse and normalize a CSV/JSON file in the data worker.
 *
 * Pass `onRowCount` to be asked about the row and column counts after the
 * file is parsed and before the rest of ingest runs; see {@link runDataWorker}.
 *
 * @param {{ kind: 'csv' | 'json', text: string, options?: { dropColumns?: string[], decimalSeparator?: 'auto' | '.' | ',' } }} input
 * @param {{ onProgress?: (progress: IngestProgress) => void, signal?: AbortSignal, onRowCount?: (counts: IngestRowCount) => boolean | Promise<boolean> }} [config]
 * @returns {Promise<Result>}
 */
export function ingestFile(input, config = {}) {
	return runDataWorker(input, config);
}

/**
 * Join two datasets and normalize the complete output in the data worker.
 *
 * @param {Object} join
 * @param {{ onProgress?: (progress: IngestProgress) => void, signal?: AbortSignal, decimalSeparator?: 'auto' | '.' | ',' }} [config]
 * @returns {Promise<Result>}
 */
export function joinDatasetsInWorker(join, config = {}) {
	const { decimalSeparator, ...workerConfig } = config;
	const options = decimalSeparator === undefined ? {} : { decimalSeparator };
	return runDataWorker({ kind: 'join', join, options }, workerConfig);
}
