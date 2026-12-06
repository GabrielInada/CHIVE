/**
 * Global-filter dialog DOM and lifecycle.
 *
 * Lets the user compose multiple AND-combined categorical or numeric rules.
 * Draft identity and transformations are delegated to globalFilterDraft.js.
 *
 * The dialog works on draft copies of the rules; commits return one of
 * three actions:
 *   - `{ action: 'apply', filter }`, Apply was clicked.
 *   - `{ action: 'clear', filter }`, Clear was clicked (filter is empty).
 *   - `{ action: 'cancel', filter: null }`, Cancel / Escape / backdrop click.
 */

import { createOption, renderRuleBody } from '../filters/filterRuleControls.js';
import { createEmptyGlobalFilter } from '../../../domain/filters/globalFilter.js';
import { showNativeModal } from '../../../ui/nativeDialog.js';
import {
	applyRuleColumnChange,
	createEmptyRuleDraft,
	createInitialDraftRules,
	finalizeGlobalFilterDraft,
} from './globalFilterDraft.js';

/**
 * Build one rule card: header (column select + remove button) + body
 * (numeric or categorical, swapped when the column changes type).
 *
 * @private
 */
function renderRuleCard({ rule, index, rows, allColumns, numericColumns, translate, onRemove }) {
	const card = document.createElement('div');
	card.className = 'gf-rule-card';
	card.dataset.ruleUid = String(rule._uid);

	const header = document.createElement('div');
	header.className = 'gf-rule-header';

	const title = document.createElement('span');
	title.className = 'gf-rule-title';
	title.textContent = translate('chive-global-filter-rule-title', index + 1);
	header.appendChild(title);

	const removeBtn = document.createElement('button');
	removeBtn.type = 'button';
	removeBtn.className = 'btn-secondary gf-rule-remove';
	removeBtn.textContent = translate('chive-global-filter-remove-rule');
	removeBtn.addEventListener('click', () => onRemove(rule._uid));
	header.appendChild(removeBtn);

	card.appendChild(header);

	const columnWrap = document.createElement('div');
	columnWrap.className = 'gf-control';
	const columnLabel = document.createElement('label');
	columnLabel.textContent = translate('chive-chart-filter-column');
	const columnSelect = document.createElement('select');
	columnSelect.id = `gf-${rule._uid}-column`;
	columnLabel.htmlFor = columnSelect.id;
	columnSelect.className = 'rows-select gf-rule-column';
	columnSelect.appendChild(createOption('', translate('chive-chart-option-none'), !rule.column));
	allColumns.forEach(name => columnSelect.appendChild(createOption(name, name, rule.column === name)));
	columnWrap.appendChild(columnLabel);
	columnWrap.appendChild(columnSelect);
	card.appendChild(columnWrap);

	const body = document.createElement('div');
	body.className = 'gf-rule-body';
	card.appendChild(body);

	renderRuleBody({ body, rule, rows, numericColumns, translate });

	columnSelect.addEventListener('change', () => {
		const nextColumn = columnSelect.value || null;
		applyRuleColumnChange(rule, nextColumn, {
			rows,
			numericColumns,
			missingLabel: translate('chive-chart-filter-missing'),
		});
		renderRuleBody({ body, rule, rows, numericColumns, translate });
	});

	return card;
}

/**
 * Open the global-filter dialog. Returns a Promise that resolves with
 * the user's action:
 *
 *   - `{ action: 'apply', filter }`, Apply was clicked. `filter` is the
 *     normalized `GlobalFilter` (possibly empty if all rules were
 *     deleted).
 *   - `{ action: 'clear', filter: GlobalFilter }`, Clear was clicked;
 *     `filter` is an empty filter.
 *   - `{ action: 'cancel', filter: null }`, Cancel / Escape / backdrop click.
 *
 * @param {Object} args
 * @param {Array<Object<string, *>>} args.rows
 * @param {string[]} args.allColumns
 * @param {string[]} args.numericColumns
 * @param {Object} args.initialFilter - Existing global filter; normalized on open.
 * @param {number} [args.focusRuleIndex] - Rule to bring into view on open.
 * @param {boolean} [args.addRule] - Append and focus an empty draft rule.
 * @param {(key: string, ...args: *) => string} args.translate
 * @param {(filter: Object) => void} [args.onApply]
 * @param {(filter: Object) => void} [args.onClear]
 * @returns {Promise<{ action: 'apply' | 'clear' | 'cancel', filter: Object | null }>}
 */
export function openGlobalFilterDialog({
	rows,
	allColumns,
	numericColumns,
	initialFilter,
	focusRuleIndex,
	addRule = false,
	translate,
	onApply,
	onClear,
}) {
	return new Promise(resolve => {
		const dialog = document.createElement('dialog');
		dialog.className = 'app-dialog gf-overlay';
		dialog.setAttribute('aria-labelledby', 'global-filter-dialog-title');

		const surface = document.createElement('form');
		surface.method = 'dialog';
		surface.className = 'join-dialog gf-dialog';

		const title = document.createElement('h3');
		title.className = 'join-title';
		title.id = 'global-filter-dialog-title';
		title.textContent = translate('chive-global-filter-dialog-title');
		surface.appendChild(title);

		const content = document.createElement('div');
		content.className = 'gf-dialog-content';
		surface.appendChild(content);

		const hint = document.createElement('p');
		hint.className = 'gf-hint';
		hint.textContent = translate('chive-global-filter-combine-hint');
		content.appendChild(hint);

		const draftRules = createInitialDraftRules(initialFilter, {
			numericColumns,
			allColumns,
		});
		if (addRule) draftRules.push(createEmptyRuleDraft());

		const rulesContainer = document.createElement('div');
		rulesContainer.className = 'gf-rules-container';
		content.appendChild(rulesContainer);

		const emptyState = document.createElement('div');
		emptyState.className = 'gf-empty';
		emptyState.textContent = translate('chive-global-filter-no-rules');

		const topActions = document.createElement('div');
		topActions.className = 'gf-top-actions';

		const addRuleBtn = document.createElement('button');
		addRuleBtn.type = 'button';
		addRuleBtn.className = 'btn-secondary gf-add-rule';
		addRuleBtn.textContent = translate('chive-global-filter-add-rule');
		topActions.appendChild(addRuleBtn);

		const clearAllBtn = document.createElement('button');
		clearAllBtn.type = 'button';
		clearAllBtn.className = 'btn-secondary gf-clear-all';
		clearAllBtn.textContent = translate('chive-global-filter-clear-all');
		topActions.appendChild(clearAllBtn);

		content.appendChild(topActions);

		const footer = document.createElement('div');
		footer.className = 'join-footer gf-footer';
		const cancelBtn = document.createElement('button');
		cancelBtn.type = 'button';
		cancelBtn.className = 'btn-secondary gf-cancel';
		cancelBtn.textContent = translate('chive-global-filter-cancel');
		const applyBtn = document.createElement('button');
		applyBtn.type = 'button';
		applyBtn.className = 'btn-primary gf-apply';
		applyBtn.textContent = translate('chive-global-filter-apply');
		footer.appendChild(cancelBtn);
		footer.appendChild(applyBtn);
		surface.appendChild(footer);
		dialog.appendChild(surface);

		let settled = false;
		const closeDialog = (action, filterOut) => {
			if (settled) return;
			settled = true;
			lifecycle.close(action);
			resolve({ action, filter: filterOut });
		};

		const renderRules = focusIndex => {
			rulesContainer.replaceChildren();
			if (draftRules.length === 0) {
				rulesContainer.appendChild(emptyState);
				return;
			}
			if (emptyState.parentElement) emptyState.remove();
			draftRules.forEach((rule, index) => {
				const card = renderRuleCard({
					rule,
					index,
					rows,
					allColumns,
					numericColumns,
					translate,
					onRemove: uid => {
						const idx = draftRules.findIndex(r => r._uid === uid);
						if (idx >= 0) {
							draftRules.splice(idx, 1);
							renderRules();
						}
					},
				});
				rulesContainer.appendChild(card);
			});
			const field = rulesContainer.children[focusIndex]?.querySelector('.gf-rule-column');
			if (field) {
				field.scrollIntoView?.({ block: 'nearest' });
				field.focus();
			}
		};

		addRuleBtn.addEventListener('click', () => {
			draftRules.push(createEmptyRuleDraft());
			renderRules(draftRules.length - 1);
		});

		clearAllBtn.addEventListener('click', () => {
			draftRules.splice(0, draftRules.length);
			renderRules();
			const cleared = createEmptyGlobalFilter();
			if (typeof onClear === 'function') onClear(cleared);
			closeDialog('clear', cleared);
		});

		cancelBtn.addEventListener('click', () => closeDialog('cancel', null));

		applyBtn.addEventListener('click', () => {
			const applied = finalizeGlobalFilterDraft(draftRules, allColumns);
			if (typeof onApply === 'function') onApply(applied);
			closeDialog('apply', applied);
		});

		const lifecycle = showNativeModal(dialog, {
			onDismiss: () => closeDialog('cancel', null),
		});

		renderRules(addRule ? draftRules.length - 1 : focusRuleIndex);
	});
}
