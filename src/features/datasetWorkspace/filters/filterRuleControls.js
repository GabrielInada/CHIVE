/** Draft rule editors and the labeled category checkboxes shared with the filter strip. */

import {
	FILTER_CATEGORY_LIMIT,
	getCategoricalFilterOptions,
	getNumericFilterDomain,
} from '../../../domain/filters/filterRule.js';
import { getCategorySelection, setCategoryTokenChecked } from '../../../domain/filters/globalFilter.js';

export function createCategoryCheckbox(item, checked, onChange) {
	const label = document.createElement('label');
	label.className = 'gf-list-item';
	const input = document.createElement('input');
	input.type = 'checkbox';
	input.dataset.token = item.token;
	input.checked = checked;
	input.addEventListener('change', () => onChange(item.token, input.checked));
	const text = document.createElement('span');
	text.className = 'gf-list-item-text';
	text.textContent = `${item.label} (${item.count})`;
	label.append(input, text);
	return label;
}

export function createOption(value, label, selected = false) {
	const option = document.createElement('option');
	option.value = String(value);
	option.textContent = label;
	option.selected = selected;
	return option;
}

/**
 * Build the body of a numeric rule card: operator select + value
 * input(s). The "between" operator shows two inputs; everything else
 * shows one.
 *
 * @private
 */
function renderNumericRuleBody({ body, rule, rows, translate }) {
	body.replaceChildren();
	const domain = getNumericFilterDomain(rows, rule.column);

	const opWrap = document.createElement('div');
	opWrap.className = 'gf-control';
	const opLabel = document.createElement('label');
	opLabel.textContent = translate('chive-chart-filter-operator');
	const opSelect = document.createElement('select');
	opSelect.className = 'rows-select gf-rule-operator';
	opSelect.id = `gf-${rule._uid}-operator`;
	opLabel.htmlFor = opSelect.id;
	[
		{ value: 'between', label: translate('chive-chart-filter-op-between') },
		{ value: 'lt', label: translate('chive-chart-filter-op-lt') },
		{ value: 'gt', label: translate('chive-chart-filter-op-gt') },
		{ value: 'eq', label: translate('chive-chart-filter-op-eq') },
	].forEach(option => opSelect.appendChild(createOption(option.value, option.label, option.value === rule.operator)));
	opWrap.appendChild(opLabel);
	opWrap.appendChild(opSelect);
	body.appendChild(opWrap);

	const inputsWrap = document.createElement('div');
	inputsWrap.className = 'gf-numeric-inputs';

	const renderInputs = () => {
		inputsWrap.replaceChildren();
		const fields = rule.operator === 'between' ? ['min', 'max'] : ['value'];
		for (const field of fields) {
			const wrap = document.createElement('div');
			wrap.className = 'gf-control';
			const label = document.createElement('label');
			label.textContent = translate(`chive-chart-filter-${field}`);
			const input = document.createElement('input');
			input.type = 'number';
			input.id = `gf-${rule._uid}-${field}`;
			input.className = 'rows-select';
			input.step = 'any';
			if (domain) {
				input.min = String(domain.min);
				input.max = String(domain.max);
			}
			label.htmlFor = input.id;
			input.value = String(rule[field] ?? '');
			input.addEventListener('input', () => { rule[field] = input.value; });
			wrap.append(label, input);
			inputsWrap.appendChild(wrap);
		}
	};

	renderInputs();
	body.appendChild(inputsWrap);

	opSelect.addEventListener('change', () => {
		rule.operator = opSelect.value;
		renderInputs();
	});
}

/**
 * Build the body of a categorical rule card: searchable include/exclude
 * chip lists with token suggestions sourced from the underlying rows.
 * Caps the unique-token list at `FILTER_CATEGORY_LIMIT` for performance.
 *
 * @private
 */
function renderCategoricalRuleBody({ body, rule, rows, translate }) {
	body.replaceChildren();

	const searchWrap = document.createElement('div');
	searchWrap.className = 'gf-control';
	const searchLabel = document.createElement('label');
	searchLabel.textContent = translate('chive-chart-filter-search');
	const searchInput = document.createElement('input');
	searchInput.id = `gf-${rule._uid}-search`;
	searchLabel.htmlFor = searchInput.id;
	searchInput.type = 'search';
	searchInput.className = 'rows-select gf-rule-search';
	searchInput.value = rule.search || '';
	searchWrap.appendChild(searchLabel);
	searchWrap.appendChild(searchInput);
	body.appendChild(searchWrap);

	const actions = document.createElement('div');
	actions.className = 'gf-actions';
	const selectAllBtn = document.createElement('button');
	selectAllBtn.type = 'button';
	selectAllBtn.className = 'btn-secondary gf-action-btn gf-rule-select-all';
	selectAllBtn.textContent = translate('chive-chart-filter-select-all');
	const clearSelectionBtn = document.createElement('button');
	clearSelectionBtn.type = 'button';
	clearSelectionBtn.className = 'btn-secondary gf-action-btn gf-rule-clear-selection';
	clearSelectionBtn.textContent = translate('chive-chart-filter-clear');
	actions.appendChild(selectAllBtn);
	actions.appendChild(clearSelectionBtn);
	body.appendChild(actions);

	const list = document.createElement('div');
	list.className = 'gf-list';
	body.appendChild(list);

	const summary = document.createElement('div');
	summary.className = 'gf-summary';
	body.appendChild(summary);

	const renderList = () => {
		const query = String(searchInput.value || '').trim();
		const options = getCategoricalFilterOptions(rows, rule.column, {
			search: query,
			limit: query.length > 0 ? Number.MAX_SAFE_INTEGER : FILTER_CATEGORY_LIMIT,
			missingLabel: translate('chive-chart-filter-missing'),
			retainedTokens: [...rule.include, ...rule.exclude],
		});

		const selected = getCategorySelection(rule);
		list.replaceChildren();
		for (const item of options.options) {
			list.appendChild(createCategoryCheckbox(item, selected(item.token), (token, checked) => {
				const next = setCategoryTokenChecked(rule, token, checked);
				if (next) Object.assign(rule, next);
				else selectAllBtn.click();
			}));
		}

		summary.textContent = options.hasMore
			? `${translate('chive-chart-filter-showing', options.options.length, options.matchingCategoryCount)} · ${translate('chive-chart-filter-more', options.matchingCategoryCount - options.options.length)}`
			: translate('chive-chart-filter-showing', options.options.length, options.matchingCategoryCount);

		return options;
	};

	searchInput.addEventListener('input', () => {
		rule.search = searchInput.value;
		renderList();
	});

	selectAllBtn.addEventListener('click', () => {
		const options = getCategoricalFilterOptions(rows, rule.column, {
			search: '',
			limit: Number.MAX_SAFE_INTEGER,
			missingLabel: translate('chive-chart-filter-missing'),
		});
		rule.include = options.matchingTokens;
		rule.exclude = [];
		renderList();
	});

	clearSelectionBtn.addEventListener('click', () => {
		rule.include = [];
		rule.exclude = [];
		renderList();
	});

	renderList();
}

/**
 * Dispatch to the numeric or categorical body builder based on the rule's
 * mode (auto-detected by whether the column is in `numericColumns`).
 */
export function renderRuleBody({ body, rule, rows, numericColumns, translate }) {
	if (!rule.column) {
		body.replaceChildren();
		const empty = document.createElement('div');
		empty.className = 'gf-empty';
		empty.textContent = translate('chive-global-filter-empty');
		body.appendChild(empty);
		return;
	}

	if (numericColumns.includes(rule.column)) {
		rule.mode = 'numeric';
		renderNumericRuleBody({ body, rule, rows, translate });
	} else {
		rule.mode = 'categorical';
		renderCategoricalRuleBody({ body, rule, rows, translate });
	}
}
