/**
 * CHIVE application initializer.
 *
 * Owns initialization order and the top-level error boundary. Rendering and
 * render-affecting state subscriptions are delegated to renderCoordinator.js.
 */

import { t } from '../services/i18nService.js';
import {
	isPersistenceAvailable,
	hydrateState,
	enablePersistenceAutoSave,
	getPersistenceErrorMessageKey,
	getPersistenceErrorMessageParams,
	getPersistenceDiagnostics,
} from '../services/persistence.js';
import { applyStateSnapshot, getPersistenceStateView } from '../state/appState.js';
import { getStateSummary } from '../state/stateDebug.js';
import { recordStartupFailure, setStartupStage } from '../services/diagnostics.js';
import { configureDiagnosticReaders } from './diagnosticApi.js';
import { mergePanelSnapshotConfigsWithDefaults } from '../domain/panel/rehydration.js';
import { throttle } from '../utils/throttle.js';
import { initChartControls } from '../features/datasetWorkspace/chartControls/chartControlsController.js';
import { initPanelController } from '../features/panel/panelController.js';
import { initDatasetController } from '../features/datasetWorkspace/datasetController.js';
import { VIEW_IDS } from '../features/datasetWorkspace/domIds.js';
import { initializeDomBindings } from './domBindings.js';
import { clearStoredProjectData } from './bindings/clearStoredData.js';
import { initializeSharedPage } from './sharedPageInitializer.js';
import { SETTINGS_CHANGE_EVENT } from '../config/settings.js';
import { getRenderLimits, setRenderLimits } from '../charts/shared/renderBudget.js';
import { createRenderLimitsField } from '../features/settings/renderLimitsField.js';
import { showFeedback, showError, showErrorOnce } from '../ui/feedback.js';
import { observeWidth } from '../ui/observeWidth.js';
import {
	livePreviewRender,
	runFullRefreshNow,
	scheduleFullRefresh,
	setupStateSubscriptions,
} from './renderCoordinator.js';
import {
	failStartupScreen,
	revealPageShell,
	updateStartupScreen,
} from './startupScreen.js';

// Held so the settings dialog's clear action can hold off project saves while it
// wipes stored data. Assigned below, after hydration; the clear callback is a
// closure, so wiring the dialog earlier than this is safe.
let autoSaveController = null;

/**
 * Initialize CHIVE in dependency order. Shared i18n and settings setup is
 * delegated to initializeSharedPage; app-only wiring stops when the main
 * application shell is absent.
 *
 * @returns {Promise<void>}
 */
export async function initializeApplication() {
	setStartupStage('shared-setup');
	// Shared page setup runs first because everything below depends on i18n. The
	// settings dialog it wires is inside the app shell, which stays hidden and
	// inert until revealPageShell() below, so the clear action is not a recovery
	// route for a startup that never completes.
	await initializeSharedPage({
		createRenderLimitsField: () => createRenderLimitsField(getRenderLimits(), changes => {
			if (setRenderLimits(changes)) scheduleFullRefresh();
		}),
		onClearStoredData: () => clearStoredProjectData({
			withSavesSuspended: operation => (
				autoSaveController
					? autoSaveController.runWithSavesSuspended(operation)
					: operation()
			),
		}),
	});

	if (!document.getElementById(VIEW_IDS.fileInfo)) {
		revealPageShell();
		return;
	}

	setStartupStage('restoring-state');
	updateStartupScreen(t('chive-startup-restoring'));
	if (isPersistenceAvailable()) {
		await hydrateState({
			applyStateSnapshot,
			transformPanel: mergePanelSnapshotConfigsWithDefaults,
			onError: reportPersistenceLoadError,
			// Same message as each refused save, so showErrorOnce keeps one
			// notice open instead of stacking a new one per edit.
			onNewerProject: reportPersistenceSaveError,
		});
	}

	setStartupStage('preparing-ui');
	updateStartupScreen(t('chive-startup-preparing'));
	initDatasetController();
	// Live color and height previews are rate-limited because heavy charts can
	// otherwise re-render on every pointer event. Leading and trailing throttle
	// behavior preserves the first and final preview values.
	initChartControls(null, throttle(livePreviewRender, 120));
	initPanelController(showFeedback);

	initializeDomBindings();
	setupStateSubscriptions();

	autoSaveController = enablePersistenceAutoSave(getPersistenceStateView, {
		onSaveError: reportPersistenceSaveError,
	});

	setStartupStage('rendering');
	runFullRefreshNow();
	revealPageShell();
	observeWidth(document.getElementById(VIEW_IDS.chartsGrid), throttle(livePreviewRender, 120));

	window.addEventListener('chive-locale-changed', scheduleFullRefresh);
	window.addEventListener(SETTINGS_CHANGE_EVENT, event => {
		if (event?.detail?.key === 'tinColorRendering') scheduleFullRefresh();
	});
	window.addEventListener('chive-internal-error', event => {
		const message = event?.detail?.message || t('chive-error-internal');
		showError(message);
	});
}

/**
 * Start initialization behind the top-level error boundary. This is the
 * single-start lifecycle entry used by entries/app.js, not an idempotent utility.
 */
export async function startApplication() {
	configureDiagnosticReaders({ getStateSummary, getPersistenceDiagnostics });
	try {
		await initializeApplication();
		setStartupStage('ready');
		return true;
	} catch (error) {
		recordStartupFailure(error);
		reportInitializationError(error);
		return false;
	}
}

/**
 * Autosave reports a failure on every attempt, so an identical notice that is
 * still open is not shown again.
 *
 * @param {unknown} error
 */
function reportPersistenceSaveError(error) {
	showErrorOnce(t(getPersistenceErrorMessageKey(error), ...getPersistenceErrorMessageParams(error)));
}

function reportPersistenceLoadError() {
	showError(t('chive-load-failed'));
}

function internalErrorMessage() {
	try {
		return t('chive-error-internal');
	} catch {
		return 'An internal application error occurred.';
	}
}

/**
 * @param {unknown} error
 */
function reportInitializationError(error) {
	console.error('CHIVE initialization failed:', error);
	const message = internalErrorMessage();
	failStartupScreen(message);
	showError(message);
}
