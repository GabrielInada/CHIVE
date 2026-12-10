/**
 * Backend registry and project lifecycle.
 *
 * Owns the single mutable `activeBackend` and every function that reads or
 * writes it (configure, availability, hydrate, persist, export, import, clear,
 * legacy migration). Co-locating the singleton with its readers keeps backend
 * swapping correct: callers and the auto-save controller observe a swapped
 * backend through the live `persistState` binding without any accessor.
 *
 * @typedef {import('../../types.js').AppState} AppState
 */

import { workerBackend } from './backends/workerBackend.js';
import {
	deleteLegacyState,
	hasLegacyMigrationMarker,
	readLegacyState,
	setLegacyMigrationMarker,
} from './backends/legacyIndexedDbReader.js';
import {
	createEmptyPanelSnapshot,
	hasHydratableState,
	hasWorkOnlyDatasets,
	normalizeStoredSnapshot,
} from './snapshot.js';
import { errorFrom, namedError, PROJECT_IMPORT_ERROR_NAMES } from './errors.js';
import { buildProjectFileName } from './projectFile.js';
import { clearUiPrefs, readUiPrefs } from './uiPrefs.js';
import { recordDiagnosticError } from '../diagnostics.js';
import { isNewerChartConfigVersion } from '../../domain/charts/chartConfigMigrations.js';

// The worker backend runs SQLite off the main thread. It does NOT statically
// import sqlite, so this default keeps SQLite-WASM off the boot/main bundle
// (it loads in the worker chunk, or via the worker backend's dynamic-import
// fallback only when a worker is unavailable).
let activeBackend = workerBackend;
let lastLoad = { status: 'not-started', t: null };
let lastSave = { status: 'not-started', t: null };

function recordLoad(status, error) {
	lastLoad = { status, t: Date.now() };
	if (error) recordDiagnosticError('persistence-load-error', error);
}

function finishSave(status, error) {
	lastSave = { status, t: Date.now() };
	if (error) recordDiagnosticError('persistence-save-error', error);
	return error ? { ok: false, error } : { ok: true };
}

/** Metadata only. Availability is capability, not proof that the last save succeeded. */
export function getPersistenceDiagnostics() {
	return {
		available: isPersistenceAvailable(),
		backend: activeBackend === workerBackend ? workerBackend.getDiagnostics() : { mode: 'custom' },
		load: { ...lastLoad },
		save: { ...lastSave },
	};
}

/**
 * Swap the storage backend. Used by tests and future storage strategies.
 *
 * @param {{ available: () => boolean, hydrate: () => Promise<*>, persist: (snapshot: Partial<AppState>) => Promise<void>, exportBytes?: (snapshot: Partial<AppState>, options?: { omitDataPayloads?: boolean }) => Promise<Uint8Array>, importBytes?: (bytes: Uint8Array | ArrayBuffer) => Promise<*>, clear: () => Promise<{ ok: boolean, reason?: string } | void> } | null} backend
 */
export function configurePersistenceBackend(backend) {
	activeBackend = backend || workerBackend;
	lastLoad = { status: 'not-started', t: null };
	lastSave = { status: 'not-started', t: null };
}

/**
 * @returns {boolean} `true` when the active project backend can persist.
 */
export function isPersistenceAvailable() {
	try {
		return Boolean(activeBackend?.available?.());
	} catch {
		return false;
	}
}

async function importLegacyStateIfNeeded() {
	if (hasLegacyMigrationMarker()) return null;

	let shouldMarkMigrated = false;
	try {
		const legacySnapshot = await readLegacyState();
		if (!legacySnapshot) {
			shouldMarkMigrated = true;
			return null;
		}

		const normalized = normalizeStoredSnapshot(legacySnapshot);
		const result = await persistState({
			data: normalized.data,
			panel: normalized.panel,
			ui: {},
		});
		if (result.ok) {
			await deleteLegacyState();
			shouldMarkMigrated = true;
		} else {
			console.warn('[chive:persist] legacy import could not be written to SQLite:', result.error);
		}
		return legacySnapshot;
	} catch (err) {
		recordLoad('failed');
		recordDiagnosticError('persistence-legacy-error', err);
		console.warn('[chive:persist] legacy import failed:', err);
		return null;
	} finally {
		if (shouldMarkMigrated) setLegacyMigrationMarker();
	}
}

/**
 * Restore persisted state into appState. No-op on first visit, when storage is
 * unavailable, or when `applyStateSnapshot` is not a function.
 *
 * @param {Object} hooks
 * @param {(snapshot: Partial<AppState>) => void} hooks.applyStateSnapshot
 * @param {(panel: Object) => Object} [hooks.transformPanel]
 * @param {(error: unknown) => void} [hooks.onError]
 * @returns {Promise<void>}
 */
export async function hydrateState({ applyStateSnapshot, transformPanel, onError } = {}) {
	if (typeof applyStateSnapshot !== 'function') return;
	recordLoad(isPersistenceAvailable() ? 'pending' : 'unavailable');
	try {
		await restoreState({ applyStateSnapshot, transformPanel, onError });
	} catch (error) {
		recordLoad('failed', error);
		throw error;
	}
}

async function restoreState({ applyStateSnapshot, transformPanel, onError }) {
	let storedSnapshot = null;
	if (isPersistenceAvailable()) {
		try {
			storedSnapshot = await activeBackend.hydrate();
		} catch (err) {
			recordLoad('failed', err);
			console.warn('[chive:persist] could not read SQLite persistence:', err);
			if (typeof onError === 'function') onError(err);
			return;
		}
	}

	if (!storedSnapshot && isPersistenceAvailable()) {
		storedSnapshot = await importLegacyStateIfNeeded();
	}

	const ui = readUiPrefs();
	if (!storedSnapshot && !ui) {
		if (lastLoad.status === 'pending') recordLoad('empty');
		return;
	}

	const normalized = normalizeStoredSnapshot(storedSnapshot, { transformPanel });
	if (!hasHydratableState(normalized, ui)) {
		if (lastLoad.status === 'pending') recordLoad('empty');
		return;
	}

	applyStateSnapshot({
		data: normalized.data,
		panel: normalized.panel,
		ui,
	});
	if (lastLoad.status === 'pending') recordLoad('restored');
}

/**
 * Persist a state snapshot to the active project backend.
 *
 * @param {Partial<AppState>} snapshot
 * @returns {Promise<{ ok: boolean, error?: Error }>}
 */
export async function persistState(snapshot) {
	if (!snapshot || typeof snapshot !== 'object') {
		return finishSave('failed', new Error('No state snapshot was provided'));
	}
	if (!isPersistenceAvailable()) {
		return finishSave('unavailable', new Error('IndexedDB is unavailable'));
	}

	lastSave = { status: 'pending', t: Date.now() };
	try {
		await activeBackend.persist(snapshot);
		return finishSave('saved');
	} catch (err) {
		const error = errorFrom(err);
		console.warn('[chive:persist] save failed:', error);
		return finishSave('failed', error);
	}
}

/**
 * Serialize the current project to SQLite bytes.
 *
 * @param {Partial<AppState>} snapshot
 * @param {{ omitDataPayloads?: boolean }} [options] - `omitDataPayloads` leaves dataset rows and Panel capture payloads out, producing a work-only project file.
 * @returns {Promise<{ ok: boolean, bytes?: Uint8Array, fileName?: string, error?: Error }>}
 */
export async function exportProject(snapshot, { omitDataPayloads = false } = {}) {
	if (!snapshot || typeof snapshot !== 'object') {
		return { ok: false, error: new Error('No state snapshot was provided') };
	}
	if (!isPersistenceAvailable()) {
		return { ok: false, error: new Error('IndexedDB is unavailable') };
	}
	if (typeof activeBackend?.exportBytes !== 'function') {
		return { ok: false, error: new Error('Project export is unavailable') };
	}

	try {
		const bytes = await activeBackend.exportBytes(snapshot, { omitDataPayloads: Boolean(omitDataPayloads) });
		return {
			ok: true,
			bytes,
			fileName: buildProjectFileName({ omitDataPayloads: Boolean(omitDataPayloads) }),
		};
	} catch (err) {
		const error = errorFrom(err, 'Project export failed');
		console.warn('[chive:persist] project export failed:', error);
		return { ok: false, error };
	}
}

/**
 * Import a full CHIVE SQLite project, persist it as the current browser
 * project, then apply it to in-memory state. Work-only imports are
 * intentionally rejected in v1 because dataset re-linking semantics are not
 * implemented.
 *
 * @param {Uint8Array | ArrayBuffer} bytes
 * @param {Object} hooks
 * @param {(snapshot: Partial<AppState>) => void} hooks.applyStateSnapshot
 * @param {(panel: Object) => Object} [hooks.transformPanel]
 * @returns {Promise<{ ok: boolean, snapshot?: Partial<AppState>, error?: Error }>}
 */
export async function importProjectBytes(bytes, { applyStateSnapshot, transformPanel } = {}) {
	if (typeof applyStateSnapshot !== 'function') {
		return { ok: false, error: new Error('applyStateSnapshot hook is required') };
	}
	if (!isPersistenceAvailable()) {
		return { ok: false, error: new Error('IndexedDB is unavailable') };
	}
	if (typeof activeBackend?.importBytes !== 'function') {
		return { ok: false, error: new Error('Project import is unavailable') };
	}

	try {
		const storedSnapshot = await activeBackend.importBytes(bytes);
		if (hasWorkOnlyDatasets(storedSnapshot)) {
			throw namedError(
				PROJECT_IMPORT_ERROR_NAMES.WORK_ONLY,
				'Work-only project imports are not supported yet',
			);
		}
		// Refuse rather than load: settings this build does not know would fall
		// back to defaults, and the import saves that lossy copy as the browser
		// project.
		if (isNewerChartConfigVersion(storedSnapshot?.chartConfigVersion)) {
			throw namedError(
				PROJECT_IMPORT_ERROR_NAMES.NEWER_VERSION,
				`Project chart config version ${storedSnapshot.chartConfigVersion} is newer than this build reads`,
			);
		}

		const normalized = normalizeStoredSnapshot(storedSnapshot, { transformPanel });
		if (!hasHydratableState(normalized, null)) {
			throw namedError(PROJECT_IMPORT_ERROR_NAMES.EMPTY_PROJECT, 'Project file does not contain importable data');
		}
		const importPanel = normalized.panel || createEmptyPanelSnapshot();

		const persistResult = await persistState({
			data: normalized.data,
			panel: importPanel,
			ui: {},
		});
		if (!persistResult.ok) {
			return { ok: false, error: errorFrom(persistResult.error, 'Project import save failed') };
		}

		applyStateSnapshot({
			data: normalized.data,
			panel: importPanel,
		});
		return { ok: true, snapshot: { ...normalized, panel: importPanel } };
	} catch (err) {
		const error = errorFrom(err, 'Project import failed');
		console.warn('[chive:persist] project import failed:', error);
		return { ok: false, error };
	}
}

/**
 * Wipe all persisted project state and UI prefs. The selected locale is not
 * touched. The legacy migration tombstone is set even if old-IDB deletion is
 * blocked by another tab.
 *
 * Never rejects, but it does report failure. A deletion blocked by another tab
 * leaves the project database in place, and a caller that told the user their
 * data was removed would be lying; `blocked` is the outcome that a second open
 * tab produces, and it is actionable in a way a generic failure is not.
 *
 * The legacy database is best-effort and does not affect the reported outcome:
 * the tombstone above already prevents it from being read again.
 *
 * @returns {Promise<{ ok: boolean, reason?: 'blocked' | 'error' | 'unavailable' }>}
 */
export async function clearPersistedState() {
	clearUiPrefs();
	setLegacyMigrationMarker();

	const [projectOutcome] = await Promise.all([
		(activeBackend?.clear?.() || Promise.resolve({ ok: true }))
			.catch(error => ({ ok: false, reason: 'error', error })),
		deleteLegacyState().catch(() => ({ ok: false, reason: 'error' })),
	]);

	// A backend that resolves without an outcome predates the reporting contract;
	// treat a clean resolution as success rather than inventing a failure.
	if (!projectOutcome || projectOutcome.ok !== false) return { ok: true };
	return { ok: false, reason: projectOutcome.reason || 'error' };
}
