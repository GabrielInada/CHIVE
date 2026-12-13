// @ts-check
/**
 * Settings dialog component.
 *
 * Callback-driven modal for global preferences, opened by the settings
 * controller from the shared header on every page. Renders up to four sections
 * in one scrollable body: General (interface language), Performance (chart limits
 * and TIN colors), Storage (quota status), and Data (clearing stored project data).
 * Changes apply immediately through the provided callbacks; there is no
 * Save/Cancel transaction, and the component owns no storage.
 *
 * The Data section appears only when the host passes `onClearStoredData`, which
 * only the application page does. That keeps the About page's copy of this
 * dialog free of any path into persistence or state.
 *
 * Every label carries a `data-i18n` (or `data-i18n-title`) attribute, so a
 * locale change made from the open dialog is refreshed in place by the i18n
 * service's static retranslation pass: no DOM rebuild, which also keeps focus
 * on the language control.
 */

import { showNativeModal } from '../../ui/nativeDialog.js';
import { t } from '../../services/i18nService.js';
import { SUPPORTED_LOCALES, LOCALE_LABELS } from '../../config/locale.js';
import { TIN_COLOR_RENDERING_MODES } from '../../config/settings.js';
import { formatFileSize } from '../../utils/formatters.js';

const TIN_MODE_LABEL_KEYS = {
	'optimized': 'chive-settings-tin-optimized',
	'full-ramp': 'chive-settings-tin-full-ramp',
};

/**
 * Build a section heading + control container.
 *
 * @private
 * @param {string} titleKey - i18n key for the section heading.
 * @returns {{ section: HTMLElement }}
 */
function createSection(titleKey) {
	const section = document.createElement('section');
	section.className = 'settings-section';
	const title = document.createElement('h4');
	title.className = 'settings-section-title';
	title.dataset.i18n = titleKey;
	title.textContent = t(titleKey);
	section.appendChild(title);
	return { section };
}

/**
 * Open the settings dialog. The caller (settings controller) supplies the
 * current values and the service-backed callbacks; close is triggered by the
 * close button, Escape, or a backdrop click.
 *
 * @param {Object} args
 * @param {string} args.locale - Currently active locale code.
 * @param {string} args.tinColorRendering - Current TIN color-rendering mode.
 * @param {HTMLFieldSetElement} [args.renderLimitsField] - Application page only.
 * @param {(locale: string) => Promise<{ ok: boolean }>} args.onLocaleChange - Applied asynchronously; the dialog stays open.
 * @param {(mode: string) => void} args.onTinColorRenderingChange - Applied immediately.
 * @param {() => Promise<{ ok: boolean, usage?: number, quota?: number, persisted?: boolean, reason?: string }>} args.onGetStorageStatus
 * @param {() => Promise<{ ok: boolean, granted?: boolean, reason?: string }>} args.onRequestPersistentStorage
 * @param {() => Promise<{ ok: boolean, cancelled?: boolean }>} [args.onClearStoredData] - Owns its own confirmation. Omit to leave the Data section out.
 * @param {() => void} [args.onClose] - Called once after any close path.
 * @returns {{ close: () => void }}
 */
export function openSettingsDialog({
	locale,
	tinColorRendering,
	renderLimitsField,
	onLocaleChange,
	onTinColorRenderingChange,
	onGetStorageStatus,
	onRequestPersistentStorage,
	onClearStoredData,
	onClose,
}) {
	const dialog = document.createElement('dialog');
	dialog.className = 'app-dialog';
	dialog.setAttribute('aria-labelledby', 'settings-dialog-title');

	const surface = document.createElement('form');
	surface.method = 'dialog';
	surface.className = 'settings-dialog';
	let refreshStorageStatus = async () => {};

	const header = document.createElement('div');
	header.className = 'settings-dialog-header';

	const title = document.createElement('h3');
	title.className = 'settings-dialog-title';
	title.id = 'settings-dialog-title';
	title.dataset.i18n = 'chive-settings-title';
	title.textContent = t('chive-settings-title');
	header.appendChild(title);

	const closeBtn = document.createElement('button');
	closeBtn.type = 'button';
	closeBtn.className = 'settings-close-btn';
	closeBtn.dataset.i18nTitle = 'chive-settings-close';
	closeBtn.title = t('chive-settings-close');
	closeBtn.setAttribute('aria-label', t('chive-settings-close'));
	closeBtn.textContent = '×';
	header.appendChild(closeBtn);

	surface.appendChild(header);

	const body = document.createElement('div');
	body.className = 'settings-dialog-body';

	// General: interface language.
	const { section: generalSection } = createSection('chive-settings-section-general');
	const languageControl = document.createElement('div');
	languageControl.className = 'settings-control';
	const languageLabel = document.createElement('label');
	languageLabel.className = 'settings-control-label';
	languageLabel.htmlFor = 'settings-language-select';
	languageLabel.dataset.i18n = 'chive-settings-language';
	languageLabel.textContent = t('chive-settings-language');
	languageControl.appendChild(languageLabel);

	const languageSelect = document.createElement('select');
	languageSelect.className = 'settings-select';
	languageSelect.id = 'settings-language-select';
	SUPPORTED_LOCALES.forEach(code => {
		const option = document.createElement('option');
		option.value = code;
		option.textContent = LOCALE_LABELS[code] || code;
		option.selected = code === locale;
		languageSelect.appendChild(option);
	});
	let appliedLocale = locale;
	languageSelect.addEventListener('change', async () => {
		const requestedLocale = languageSelect.value;
		const restoreFocus = document.activeElement === languageSelect;
		languageSelect.disabled = true;
		try {
			const result = await onLocaleChange(requestedLocale);
			if (result?.ok) {
				appliedLocale = requestedLocale;
				void refreshStorageStatus();
			} else {
				languageSelect.value = appliedLocale;
			}
		} catch {
			languageSelect.value = appliedLocale;
		} finally {
			languageSelect.disabled = false;
			if (restoreFocus) languageSelect.focus({ preventScroll: true });
		}
	});
	languageControl.appendChild(languageSelect);
	generalSection.appendChild(languageControl);
	body.appendChild(generalSection);

	const { section: performanceSection } = createSection('chive-settings-section-performance');
	if (renderLimitsField) performanceSection.appendChild(renderLimitsField);

	const tinField = document.createElement('fieldset');
	tinField.className = 'settings-fieldset';
	const tinLegend = document.createElement('legend');
	tinLegend.className = 'settings-control-label';
	tinLegend.dataset.i18n = 'chive-settings-tin-rendering';
	tinLegend.textContent = t('chive-settings-tin-rendering');
	tinField.appendChild(tinLegend);

	const segmented = document.createElement('div');
	segmented.className = 'settings-segmented';
	TIN_COLOR_RENDERING_MODES.forEach(mode => {
		const segment = document.createElement('label');
		segment.className = 'settings-segment';
		const input = document.createElement('input');
		input.type = 'radio';
		input.name = 'settings-tin-color-rendering';
		input.value = mode;
		input.checked = mode === tinColorRendering;
		input.addEventListener('change', () => {
			if (input.checked) onTinColorRenderingChange(mode);
		});
		const text = document.createElement('span');
		text.dataset.i18n = TIN_MODE_LABEL_KEYS[mode];
		text.textContent = t(TIN_MODE_LABEL_KEYS[mode]);
		segment.appendChild(input);
		segment.appendChild(text);
		segmented.appendChild(segment);
	});
	tinField.appendChild(segmented);

	const hint = document.createElement('p');
	hint.className = 'settings-hint';
	hint.dataset.i18n = 'chive-settings-tin-hint';
	hint.textContent = t('chive-settings-tin-hint');
	tinField.appendChild(hint);

	performanceSection.appendChild(tinField);
	body.appendChild(performanceSection);

	// Storage: read quota status on open, request persistence only from the
	// explicit button below.
	const { section: storageSection } = createSection('chive-settings-section-storage');
	const storageStatus = document.createElement('p');
	storageStatus.className = 'settings-storage-status';
	storageStatus.setAttribute('role', 'status');
	storageStatus.setAttribute('aria-live', 'polite');

	const storageUsage = document.createElement('p');
	storageUsage.className = 'settings-hint settings-storage-usage';
	storageUsage.hidden = true;

	const persistButton = document.createElement('button');
	persistButton.type = 'button';
	persistButton.className = 'btn-secondary settings-storage-persist';
	persistButton.dataset.i18n = 'chive-settings-storage-request';
	persistButton.textContent = t('chive-settings-storage-request');
	persistButton.hidden = true;

	const setStorageStatus = key => {
		storageStatus.dataset.i18n = key;
		storageStatus.textContent = t(key);
	};

	refreshStorageStatus = async () => {
		setStorageStatus('chive-settings-storage-loading');
		storageUsage.hidden = true;
		persistButton.hidden = true;
		if (typeof onGetStorageStatus !== 'function') {
			setStorageStatus('chive-settings-storage-unsupported');
			return;
		}

		const result = await onGetStorageStatus();
		if (!result?.ok) {
			setStorageStatus(result?.reason === 'storage-unsupported'
				? 'chive-settings-storage-unsupported'
				: 'chive-settings-storage-error');
			return;
		}

		setStorageStatus(result.persisted
			? 'chive-settings-storage-persistent'
			: 'chive-settings-storage-best-effort');
		if (result.quota > 0) {
			storageUsage.textContent = t('chive-settings-storage-usage',
				formatFileSize(result.usage || 0),
				formatFileSize(result.quota),
			);
			storageUsage.hidden = false;
		}
		persistButton.hidden = Boolean(result.persisted);
		persistButton.disabled = false;
	};

	persistButton.addEventListener('click', async () => {
		if (typeof onRequestPersistentStorage !== 'function') return;
		persistButton.disabled = true;
		setStorageStatus('chive-settings-storage-requesting');
		try {
			const result = await onRequestPersistentStorage();
			if (!result?.ok) {
				setStorageStatus(result?.reason === 'storage-unsupported'
					? 'chive-settings-storage-unsupported'
					: 'chive-settings-storage-error');
				persistButton.hidden = result?.reason === 'storage-unsupported';
				return;
			}
			if (!result.granted) {
				setStorageStatus('chive-settings-storage-denied');
				return;
			}
			await refreshStorageStatus();
		} finally {
			persistButton.disabled = false;
		}
	});

	storageSection.appendChild(storageStatus);
	storageSection.appendChild(storageUsage);
	storageSection.appendChild(persistButton);
	body.appendChild(storageSection);

	// Data: destructive clear, application page only.
	if (typeof onClearStoredData === 'function') {
		const { section: dataSection } = createSection('chive-settings-section-data');

		const clearHint = document.createElement('p');
		clearHint.className = 'settings-hint';
		clearHint.dataset.i18n = 'chive-settings-data-clear-hint';
		clearHint.textContent = t('chive-settings-data-clear-hint');

		// Terminal outcomes only. A "clearing…" interstitial would be announced as
		// noise and would sit hidden behind the confirmation dialog anyway; the
		// button's busy state carries the in-progress signal instead.
		const clearStatus = document.createElement('p');
		clearStatus.className = 'settings-data-status';
		clearStatus.setAttribute('role', 'status');
		clearStatus.setAttribute('aria-live', 'polite');

		const clearButton = document.createElement('button');
		clearButton.type = 'button';
		clearButton.className = 'btn-secondary settings-data-clear';
		clearButton.dataset.i18n = 'chive-settings-data-clear';
		clearButton.textContent = t('chive-settings-data-clear');

		const setClearStatus = key => {
			if (!key) {
				delete clearStatus.dataset.i18n;
				clearStatus.textContent = '';
				return;
			}
			clearStatus.dataset.i18n = key;
			clearStatus.textContent = t(key);
		};

		// A blocked deletion is the multi-tab case and is the one failure a user can
		// act on, so it does not share the generic error message.
		const clearFailureKey = result => {
			if (result?.busy) return 'chive-settings-data-clear-busy';
			if (result?.reason === 'blocked') return 'chive-settings-data-clear-blocked';
			return 'chive-settings-data-clear-error';
		};

		// aria-disabled rather than the disabled property: a disabled button leaves
		// the focus order, and the confirmation dialog returns focus to whatever was
		// focused when it opened, which is this button.
		let clearing = false;
		clearButton.addEventListener('click', async () => {
			if (clearing) return;
			clearing = true;
			clearButton.setAttribute('aria-disabled', 'true');
			clearButton.setAttribute('aria-busy', 'true');
			setClearStatus(null);
			try {
				const result = await onClearStoredData();
				if (result?.cancelled) return;
				if (!result?.ok) {
					setClearStatus(clearFailureKey(result));
					return;
				}
				setClearStatus('chive-settings-data-cleared');
				await refreshStorageStatus();
			} catch {
				setClearStatus('chive-settings-data-clear-error');
			} finally {
				clearing = false;
				clearButton.removeAttribute('aria-disabled');
				clearButton.removeAttribute('aria-busy');
			}
		});

		dataSection.appendChild(clearHint);
		dataSection.appendChild(clearButton);
		dataSection.appendChild(clearStatus);
		body.appendChild(dataSection);
	}

	surface.appendChild(body);
	dialog.appendChild(surface);

	let closed = false;
	const closeDialog = () => {
		if (closed) return;
		closed = true;
		lifecycle.close();
		if (typeof onClose === 'function') onClose();
	};

	closeBtn.addEventListener('click', closeDialog);
	const lifecycle = showNativeModal(dialog, {
		onDismiss: closeDialog,
	});
	void refreshStorageStatus();

	return { close: closeDialog };
}
