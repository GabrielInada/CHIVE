// @ts-check

import { t } from '../../services/i18nService.js';
import { openConfirmDialog } from '../../ui/confirmDialog.js';

const LIMIT_LABELS = {
	scatter: 'chive-chart-toggle-scatter',
	scatter3d: 'chive-chart-toggle-scatter3d',
	network: 'chive-chart-toggle-network',
	tin: 'chive-settings-limits-tin',
};

/** @param {HTMLElement} element @param {string} key */
function translate(element, key) {
	element.dataset.i18n = key;
	element.textContent = t(key);
}

/**
 * Checked boxes keep automatic limits on. Removing a limit can immediately
 * redraw several large charts, so ask before applying the entire change.
 * @param {Record<string, boolean>} limits
 * @param {(changes: Record<string, boolean>) => void} onChange
 */
export function createRenderLimitsField(limits, onChange) {
	const field = document.createElement('fieldset');
	field.className = 'settings-fieldset settings-limits';
	const legend = document.createElement('legend');
	legend.className = 'settings-control-label';
	translate(legend, 'chive-settings-limits');
	const hint = document.createElement('p');
	hint.id = 'settings-limits-hint';
	hint.className = 'settings-hint';
	translate(hint, 'chive-settings-limits-hint');
	field.setAttribute('aria-describedby', hint.id);

	const choices = document.createElement('div');
	choices.className = 'settings-limit-options';
	const bulk = document.createElement('button');
	bulk.type = 'button';
	bulk.className = 'btn-secondary settings-limits-all';

	const inputs = Object.entries(LIMIT_LABELS).map(([type, key]) => {
		const label = document.createElement('label');
		const input = document.createElement('input');
		input.type = 'checkbox';
		input.value = type;
		input.checked = limits[type] !== false;
		input.addEventListener('change', () => {
			const enabled = input.checked;
			// Keep the effective check state until the warning is confirmed.
			if (!enabled) input.checked = true;
			void apply([input], enabled);
		});
		const text = document.createElement('span');
		translate(text, key);
		label.append(input, text);
		choices.appendChild(label);
		return input;
	});

	const allOff = () => inputs.every(input => !input.checked);
	function updateBulkLabel() {
		translate(bulk, allOff() ? 'chive-settings-limits-enable-all' : 'chive-settings-limits-disable-all');
	}

	/** @param {HTMLInputElement[]} targets @param {boolean} enabled */
	async function apply(targets, enabled) {
		if (!enabled) {
			const confirmed = await openConfirmDialog({
				title: t('chive-settings-limits'),
				message: t('chive-settings-limits-warning'),
				confirmLabel: t(targets.length === 1 ? 'chive-settings-limits-disable' : 'chive-settings-limits-disable-all'),
				cancelLabel: t('chive-confirm-cancel'),
			});
			if (!confirmed || !field.isConnected) return;
		}
		for (const input of targets) input.checked = enabled;
		updateBulkLabel();
		onChange(Object.fromEntries(targets.map(input => [input.value, enabled])));
	}

	updateBulkLabel();
	bulk.addEventListener('click', () => void apply(inputs, allOff()));
	field.append(legend, hint, choices, bulk);
	return field;
}
