// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openGlobalFilterDialog } from '../../../../src/features/datasetWorkspace/dialogs/globalFilterDialog.js';

const translate = (key, ...args) => {
	if (args.length === 0) return key;
	return `${key}:${args.join(',')}`;
};

const rows = [
	{ region: 'North', age: 18 },
	{ region: 'North', age: 22 },
	{ region: 'South', age: 30 },
	{ region: 'East', age: 50 },
	{ region: null, age: null },
];

const allColumns = ['region', 'age'];
const numericColumns = ['age'];

beforeEach(() => {
	document.body.innerHTML = '';
});

afterEach(() => {
	document.querySelectorAll('.gf-overlay').forEach(el => el.remove());
});

describe('openGlobalFilterDialog (multi-rule)', () => {
	it('focuses the requested rule and keeps a newly added rule in the cancellable draft', async () => {
		const initialFilter = { rules: [{ column: 'region', include: ['v:North'] }, { column: 'age', operator: 'eq', value: 18 }] };
		const args = { rows, allColumns, numericColumns, translate, initialFilter };
		const edit = openGlobalFilterDialog({ ...args, focusRuleIndex: 1 });
		expect(document.activeElement).toBe(document.querySelectorAll('.gf-rule-column')[1]);
		document.querySelector('.gf-cancel').click();
		await edit;
		const add = openGlobalFilterDialog({ ...args, addRule: true });
		expect(document.querySelectorAll('.gf-rule-column')).toHaveLength(3);
		expect(document.activeElement).toBe(document.querySelectorAll('.gf-rule-column')[2]);
		expect(document.activeElement.value).toBe('');
		document.querySelector('.gf-cancel').click();
		expect((await add).filter).toBeNull();
		expect(initialFilter.rules).toHaveLength(2);
	});

	it('opens an exclude-only rule with its effective checked values and batches edits until Apply', async () => {
		const initialFilter = { rules: [{ column: 'region', include: [], exclude: ['v:North'] }] };
		const edit = openGlobalFilterDialog({ rows, allColumns, numericColumns, translate, initialFilter, focusRuleIndex: 0 });
		expect(document.querySelector('[data-token="v:North"]').checked).toBe(false);
		const south = document.querySelector('[data-token="v:South"]');
		expect(south.checked).toBe(true);
		south.click();
		expect(initialFilter.rules[0].exclude).toEqual(['v:North']);
		document.querySelector('.gf-apply').click();
		expect((await edit).filter.rules[0]).toMatchObject({ include: [], exclude: ['v:North', 'v:South'] });
	});
	it('associates numeric and categorical fields with tappable labels', () => {
		openGlobalFilterDialog({
			rows, allColumns, numericColumns, translate,
			initialFilter: { rules: [
				{ column: 'region', mode: 'categorical', include: [] },
				{ column: 'age', mode: 'numeric', operator: 'between', min: 18, max: 50 },
			] },
		});
		const fields = [...document.querySelectorAll('.gf-control input, .gf-control select')];
		expect(fields).toHaveLength(6);
		expect(new Set(fields.map(field => field.id)).size).toBe(fields.length);
		fields.forEach(field => expect(field.labels).toHaveLength(1));
	});

	it('opens an empty rules state when initial filter has no rules', () => {
		openGlobalFilterDialog({
			rows,
			allColumns,
			numericColumns,
			initialFilter: { rules: [] },
			translate,
		});

		expect(document.querySelector('.gf-dialog')).not.toBeNull();
		expect(document.querySelector('.gf-add-rule')).not.toBeNull();
		expect(document.querySelector('.gf-rule-card')).toBeNull();
		expect(document.querySelector('dialog[open]').getAttribute('aria-labelledby'))
			.toBe('global-filter-dialog-title');
	});

	it('adds a new empty rule card when Add rule is clicked', () => {
		openGlobalFilterDialog({
			rows,
			allColumns,
			numericColumns,
			initialFilter: { rules: [] },
			translate,
		});

		document.querySelector('.gf-add-rule').click();
		expect(document.querySelectorAll('.gf-rule-card').length).toBe(1);

		document.querySelector('.gf-add-rule').click();
		expect(document.querySelectorAll('.gf-rule-card').length).toBe(2);
	});

	it('removes a specific rule when its remove button is clicked', () => {
		openGlobalFilterDialog({
			rows,
			allColumns,
			numericColumns,
			initialFilter: {
				rules: [
					{ column: 'region', mode: 'categorical', include: ['v:North'] },
					{ column: 'age', mode: 'numeric', operator: 'gt', value: '20' },
				],
			},
			translate,
		});

		expect(document.querySelectorAll('.gf-rule-card').length).toBe(2);
		const removeButtons = document.querySelectorAll('.gf-rule-remove');
		removeButtons[0].click();
		expect(document.querySelectorAll('.gf-rule-card').length).toBe(1);
	});

	describe('numeric input domain', () => {
		// The advertised min/max must match what filterRule would actually
		// keep. Coerced with plain Number(), a missing cell reads as 0 and the
		// dialog offers a bound for a row the filter then excludes.
		const openWith = numericRows => openGlobalFilterDialog({
			rows: numericRows,
			allColumns,
			numericColumns,
			initialFilter: {
				rules: [{ column: 'age', mode: 'numeric', operator: 'gt', value: '20' }],
			},
			translate,
		});

		it('ignores a missing cell when deriving the bounds', () => {
			openWith([{ age: 18 }, { age: 50 }, { age: null }]);

			const input = document.querySelector('.gf-numeric-inputs input[type="number"]');
			expect(input.min).toBe('18');
			expect(input.max).toBe('50');
		});

		it('still offers a genuine zero as the lower bound', () => {
			openWith([{ age: 0 }, { age: 50 }, { age: null }]);

			const input = document.querySelector('.gf-numeric-inputs input[type="number"]');
			expect(input.min).toBe('0');
			expect(input.max).toBe('50');
		});
	});

	it('Clear all closes with empty rules', async () => {
		const pending = openGlobalFilterDialog({
			rows,
			allColumns,
			numericColumns,
			initialFilter: {
				rules: [{ column: 'region', mode: 'categorical', include: ['v:North'] }],
			},
			translate,
		});

		document.querySelector('.gf-clear-all').click();
		const result = await pending;
		expect(result.action).toBe('clear');
		expect(result.filter.rules).toEqual([]);
		expect(result.filter.combine).toBe('AND');
	});

	it('Apply returns only fully-formed rules', async () => {
		const pending = openGlobalFilterDialog({
			rows,
			allColumns,
			numericColumns,
			initialFilter: { rules: [] },
			translate,
		});

		document.querySelector('.gf-add-rule').click();
		const columnSelect = document.querySelector('.gf-rule-card .gf-rule-column');
		columnSelect.value = 'age';
		columnSelect.dispatchEvent(new Event('change'));

		const opSelect = document.querySelector('.gf-rule-card .gf-rule-operator');
		opSelect.value = 'gt';
		opSelect.dispatchEvent(new Event('change'));
		const valueInput = document.querySelector('.gf-rule-card input[type="number"]');
		valueInput.value = '25';
		valueInput.dispatchEvent(new Event('input'));

		// Add a second (incomplete) rule, should be skipped in the final output.
		document.querySelector('.gf-add-rule').click();

		document.querySelector('.gf-apply').click();
		const result = await pending;
		expect(result.action).toBe('apply');
		expect(result.filter.rules).toHaveLength(1);
		expect(result.filter.rules[0].column).toBe('age');
		expect(result.filter.rules[0].operator).toBe('gt');
		expect(result.filter.rules[0].value).toBe('25');
	});

	it('Cancel discards unsaved draft edits', async () => {
		const pending = openGlobalFilterDialog({
			rows,
			allColumns,
			numericColumns,
			initialFilter: { rules: [] },
			translate,
		});

		document.querySelector('.gf-add-rule').click();
		document.querySelector('.gf-cancel').click();
		const result = await pending;
		expect(result.action).toBe('cancel');
		expect(result.filter).toBeNull();
	});

	it('Escape cancels without applying changes', async () => {
		const pending = openGlobalFilterDialog({
			rows,
			allColumns,
			numericColumns,
			initialFilter: { rules: [] },
			translate,
		});

		document.querySelector('.gf-add-rule').click();
		document.querySelector('dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
		const result = await pending;
		expect(result.action).toBe('cancel');
	});

	it('Overlay click cancels', async () => {
		const pending = openGlobalFilterDialog({
			rows,
			allColumns,
			numericColumns,
			initialFilter: { rules: [] },
			translate,
		});

		const overlay = document.querySelector('.gf-overlay');
		overlay.click();
		const result = await pending;
		expect(result.action).toBe('cancel');
	});

	it('drops initial rules referencing missing columns', () => {
		openGlobalFilterDialog({
			rows,
			allColumns: ['region'],
			numericColumns: [],
			initialFilter: {
				rules: [
					{ column: 'gone', mode: 'categorical', include: ['v:x'] },
					{ column: 'region', mode: 'categorical', include: ['v:North'] },
				],
			},
			translate,
		});

		expect(document.querySelectorAll('.gf-rule-card').length).toBe(1);
		const columnSelect = document.querySelector('.gf-rule-card .gf-rule-column');
		expect(columnSelect.value).toBe('region');
	});

	it('migrates legacy single-filter input into one preloaded rule', () => {
		openGlobalFilterDialog({
			rows,
			allColumns,
			numericColumns,
			initialFilter: { column: 'region', mode: 'categorical', include: ['v:North'] },
			translate,
		});

		expect(document.querySelectorAll('.gf-rule-card').length).toBe(1);
	});

	it('toggles categorical checkboxes from an empty include set', () => {
		openGlobalFilterDialog({
			rows,
			allColumns,
			numericColumns,
			initialFilter: {
				rules: [{ column: 'region', mode: 'categorical' }],
			},
			translate,
		});

		const checkbox = document.querySelector('.gf-list-item input[type="checkbox"]');
		expect(checkbox.checked).toBe(false);

		checkbox.checked = true;
		checkbox.dispatchEvent(new Event('change', { bubbles: true }));
		expect(checkbox.dataset.token).toBeTruthy();

		checkbox.checked = false;
		checkbox.dispatchEvent(new Event('change', { bubbles: true }));
		expect(document.querySelector('.gf-summary')?.textContent).toContain('chive-chart-filter-showing');
	});

	it('searches categorical options, selects all, then clears the selection', () => {
		openGlobalFilterDialog({
			rows,
			allColumns,
			numericColumns,
			initialFilter: {
				rules: [{ column: 'region', mode: 'categorical', include: [] }],
			},
			translate,
		});

		const search = document.querySelector('.gf-rule-search');
		search.value = 'no';
		search.dispatchEvent(new Event('input', { bubbles: true }));
		expect(document.querySelectorAll('.gf-list-item').length).toBe(1);

		document.querySelector('.gf-rule-select-all').click();
		expect(Array.from(document.querySelectorAll('.gf-list-item input')).every(input => input.checked)).toBe(true);

		document.querySelector('.gf-rule-clear-selection').click();
		expect(Array.from(document.querySelectorAll('.gf-list-item input')).every(input => input.checked === false)).toBe(true);
	});

	it('renders numeric between values and switches to a single-value operator', () => {
		openGlobalFilterDialog({
			rows,
			allColumns,
			numericColumns,
			initialFilter: {
				rules: [{ column: 'age', mode: 'numeric', operator: 'between', min: 10, max: 40 }],
			},
			translate,
		});

		const inputs = document.querySelectorAll('.gf-numeric-inputs input[type="number"]');
		expect(inputs[0].value).toBe('10');
		expect(inputs[1].value).toBe('40');
		expect(inputs[0].min).toBe('18');
		expect(inputs[0].max).toBe('50');
		expect(inputs[0].step).toBe('any');

		const opSelect = document.querySelector('.gf-rule-operator');
		opSelect.value = 'eq';
		opSelect.dispatchEvent(new Event('change', { bubbles: true }));
		const valueInput = document.querySelector('.gf-numeric-inputs input[type="number"]');
		valueInput.value = '22';
		valueInput.dispatchEvent(new Event('input', { bubbles: true }));
		expect(document.querySelectorAll('.gf-numeric-inputs input[type="number"]').length).toBe(1);
	});

	it('clears a rule column and renders the empty rule body', () => {
		openGlobalFilterDialog({
			rows,
			allColumns,
			numericColumns,
			initialFilter: {
				rules: [{ column: 'region', mode: 'categorical', include: ['v:North'], exclude: ['v:South'], search: 'x' }],
			},
			translate,
		});

		const columnSelect = document.querySelector('.gf-rule-column');
		columnSelect.value = '';
		columnSelect.dispatchEvent(new Event('change', { bubbles: true }));

		expect(document.querySelector('.gf-rule-body .gf-empty')?.textContent).toBe('chive-global-filter-empty');
	});

	it('invokes apply and clear callbacks when provided', async () => {
		const onApply = vi.fn();
		const applyPending = openGlobalFilterDialog({
			rows,
			allColumns,
			numericColumns,
			initialFilter: {
				rules: [{ column: 'age', mode: 'numeric', operator: 'eq', value: 22 }],
			},
			translate,
			onApply,
		});

		document.querySelector('.gf-apply').click();
		const applyResult = await applyPending;
		expect(onApply).toHaveBeenCalledWith(applyResult.filter);

		const onClear = vi.fn();
		const clearPending = openGlobalFilterDialog({
			rows,
			allColumns,
			numericColumns,
			initialFilter: {
				rules: [{ column: 'region', mode: 'categorical', include: ['v:North'] }],
			},
			translate,
			onClear,
		});

		document.querySelector('.gf-clear-all').click();
		const clearResult = await clearPending;
		expect(onClear).toHaveBeenCalledWith(clearResult.filter);
	});
});
