import {
	getCategorySelection,
	replaceFilterRule,
	setCategoryTokenChecked,
	setNumericRuleBounds,
} from '../../../domain/filters/globalFilter.js';
import { getCategoricalFilterOptions } from '../../../domain/filters/filterRule.js';
import { formatNumber, toFiniteNumber } from '../../../utils/formatters.js';
import { createCategoryCheckbox } from '../filters/filterRuleControls.js';
import { createFilterRangeControl } from '../filters/filterRangeControl.js';

const CATEGORY_LIMIT = 8;
const strips = new WeakMap();

// Leaving connected nodes in place preserves both focus and native slider drags.
function syncChildren(parent, children) {
	const keep = new Set(children);
	for (const child of [...parent.children]) {
		if (!keep.has(child)) child.remove();
	}
	children.forEach((child, index) => {
		if (parent.children[index] !== child) parent.insertBefore(child, parent.children[index] || null);
	});
}

function button(className, text, onClick) {
	const element = document.createElement('button');
	element.type = 'button';
	element.className = className;
	element.textContent = text;
	element.addEventListener('click', onClick);
	return element;
}

function createCategoryList(container, onChange, onEdit) {
	const list = document.createElement('div');
	list.className = 'filter-category-list';
	const more = button('filter-strip-more', '', onEdit);
	more.setAttribute('aria-haspopup', 'dialog');
	container.append(list, more);
	let sourceRows;
	let missingLabel;
	let optionsByToken = new Map();
	let topOptions = [];
	let categoryCount = 0;

	return (rule, { rows, translate, writable }) => {
		const missing = translate('chive-chart-filter-missing');
		const selected = new Set([...rule.include, ...rule.exclude]);
		if (rows !== sourceRows || missing !== missingLabel || [...selected].some(token => !optionsByToken.has(token))) {
			sourceRows = rows;
			missingLabel = missing;
			const { options } = getCategoricalFilterOptions(rows, rule.column, {
				limit: Infinity, missingLabel, retainedTokens: selected,
			});
			optionsByToken = new Map(options.map(item => [item.token, item]));
			const present = options.filter(item => item.count > 0);
			topOptions = present.slice(0, CATEGORY_LIMIT);
			categoryCount = present.length;
		}
		const visible = new Set(topOptions.map(item => item.token));
		for (const token of [...selected].slice(0, CATEGORY_LIMIT)) visible.add(token);
		const checked = getCategorySelection(rule);
		const existing = new Map([...list.children].map(label => [label.firstElementChild.dataset.token, label]));
		const labels = [];
		for (const token of visible) {
			const item = optionsByToken.get(token);
			const label = existing.get(token) || createCategoryCheckbox(item, checked(token), onChange);
			label.firstElementChild.checked = checked(token);
			label.firstElementChild.disabled = !writable;
			label.lastElementChild.textContent = `${item.label} (${item.count})`;
			labels.push(label);
		}
		syncChildren(list, labels);
		const absent = [...selected].filter(token => optionsByToken.get(token).count === 0).length;
		more.hidden = visible.size >= categoryCount + absent;
		more.disabled = !writable;
		more.textContent = translate('chive-filter-more');
	};
}

function createRuleCard(rule, { editRule, changeRule, previewRule }) {
	const element = document.createElement('div');
	element.className = 'filter-rule-card';
	element.setAttribute('role', 'group');
	element.setAttribute('aria-label', rule.column);
	const header = document.createElement('div');
	header.className = 'filter-rule-header';
	const title = document.createElement('strong');
	title.textContent = rule.column;
	let index;
	const onEdit = event => editRule(index, event.currentTarget);
	// The gear is a CSS icon; update() gives the button its accessible name.
	const edit = button('filter-rule-edit', '', onEdit);
	edit.setAttribute('aria-haspopup', 'dialog');
	const remove = button('filter-rule-remove', '×', () => changeRule(index, () => null));
	header.append(title, edit, remove);
	const body = document.createElement('div');
	body.className = 'filter-rule-values';
	element.append(header, body);

	let updateValues;
	if (rule.mode === 'categorical') {
		updateValues = createCategoryList(body, (token, checked) => {
			changeRule(index, current => setCategoryTokenChecked(current, token, checked));
		}, onEdit);
	} else if (rule.operator === 'eq') {
		updateValues = (current, { locale, column, translate }) => {
			const value = toFiniteNumber(current.value);
			body.textContent = `= ${Number.isFinite(value) ? formatNumber(value, locale, column.currency) : translate('chive-filter-unset')}`;
		};
	} else {
		updateValues = createFilterRangeControl(body, rule.operator, {
			onCommit: bounds => changeRule(index, current => setNumericRuleBounds(current, bounds)),
			onPreview: bounds => previewRule(index, bounds && (current => setNumericRuleBounds(current, bounds))),
		});
	}

	return {
		element, edit,
		update(current, nextIndex, context) {
			index = nextIndex;
			edit.title = context.translate('chive-filter-edit-rule', current.column);
			edit.setAttribute('aria-label', edit.title);
			remove.title = context.translate('chive-filter-remove-rule', current.column);
			remove.setAttribute('aria-label', remove.title);
			edit.disabled = remove.disabled = !context.writable;
			updateValues(current, context);
		},
	};
}

function createStrip(root) {
	const toggle = root.querySelector('.filter-strip-toggle');
	const title = root.querySelector('#global-filter-title');
	const count = root.querySelector('.filter-strip-count');
	const add = root.querySelector('.filter-strip-add');
	const list = root.querySelector('.filter-strip-cards');
	let cards = new Map();
	let current;
	let collapsed = false;
	let dialogOpen = false;

	async function openDialog(options, trigger) {
		if (dialogOpen || !current.onOpen) return;
		dialogOpen = true;
		trigger?.setAttribute('aria-expanded', 'true');
		try {
			await current.onOpen(options);
		} finally {
			dialogOpen = false;
			trigger?.setAttribute('aria-expanded', 'false');
		}
	}

	function changeRule(index, transform) {
		if (!current.onChange || !current.filter.rules[index]) return;
		const next = replaceFilterRule(current.filter, index, transform(current.filter.rules[index]));
		current.filter = next;
		current.onChange(next);
		updateCards();
	}

	// A preview leaves current.filter alone, so the commit edits the stored rules.
	function previewRule(index, transform) {
		if (!current.onPreview) return;
		if (!transform) {
			current.onPreview(null);
			return;
		}
		const rule = current.filter.rules[index];
		if (rule) current.onPreview(replaceFilterRule(current.filter, index, transform(rule)));
	}

	function writeCount(filteredCount) {
		const { dataset, filter, translate, locale } = current;
		const rows = translate('chive-filter-strip-rows', filteredCount.toLocaleString(locale), dataset.rows.length.toLocaleString(locale));
		count.textContent = filter.rules.length ? `${translate('chive-filter-strip-rules', filter.rules.length)} · ${rows}` : rows;
	}

	function updateCards() {
		const { filter, dataset, translate, locale, onChange } = current;
		const focused = document.activeElement;
		const focusIndex = [...list.children].findIndex(card => card.contains(focused));
		if (!filter.rules.length) collapsed = false;
		toggle.disabled = !filter.rules.length;
		list.hidden = collapsed || !filter.rules.length;
		toggle.setAttribute('aria-expanded', String(!list.hidden));
		if (collapsed) return;
		const next = new Map();
		const occurrences = new Map();
		const columns = new Map(dataset.columns.map(column => [column.name, column]));
		filter.rules.forEach((rule, index) => {
			const structure = JSON.stringify([rule.column, rule.mode, rule.mode === 'numeric' ? rule.operator : null]);
			const ordinal = occurrences.get(structure) || 0;
			occurrences.set(structure, ordinal + 1);
			const key = `${structure}:${ordinal}`;
			const card = cards.get(key) || createRuleCard(rule, {
				changeRule, previewRule, editRule: (focusRuleIndex, trigger) => openDialog({ focusRuleIndex }, trigger),
			});
			card.update(rule, index, { rows: dataset.rows, column: columns.get(rule.column), translate, locale, writable: Boolean(onChange) });
			next.set(key, card);
		});
		cards = next;
		const ordered = [...cards.values()];
		syncChildren(list, ordered.map(card => card.element));
		if (focusIndex >= 0 && !focused.isConnected) (ordered[Math.min(focusIndex, ordered.length - 1)]?.edit || add).focus();
	}

	toggle.onclick = () => {
		collapsed = !collapsed;
		updateCards();
	};
	add.onclick = () => openDialog({ addRule: true }, add);

	return {
		render(data) {
			if (current?.dataset.id !== data.dataset.id) {
				cards.clear();
				collapsed = false;
			}
			current = data;
			title.textContent = data.translate('chive-filter-strip-title', data.dataset.name);
			writeCount(data.filteredCount);
			add.disabled = !current.onOpen || !current.onChange;
			updateCards();
		},
		previewCount: writeCount,
	};
}

/** Render the active dataset on every tab and release its rows when the workspace empties. */
export function renderGlobalFilterStrip(root, data) {
	if (!root) return;
	root.hidden = !data;
	if (!data) {
		root.querySelector('.filter-strip-cards').replaceChildren();
		root.querySelector('.filter-strip-toggle').onclick = null;
		root.querySelector('.filter-strip-add').onclick = null;
		strips.delete(root);
		return;
	}
	if (!strips.has(root)) strips.set(root, createStrip(root));
	strips.get(root).render(data);
}

/** Show the row count of a moving control's preview without touching the cards or the drag. */
export function previewGlobalFilterStrip(root, filteredCount) {
	strips.get(root)?.previewCount(filteredCount);
}
