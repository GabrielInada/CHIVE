// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deriveShownDataset } from '../../../../src/domain/datasets/shownDataset.js';
import { createGlobalFilterActions } from '../../../../src/features/datasetWorkspace/filters/globalFilterActions.js';
import { previewGlobalFilterStrip, renderGlobalFilterStrip } from '../../../../src/features/datasetWorkspace/views/globalFilterStrip.js';
import { setLocale, t } from '../../../../src/services/i18nService.js';

const html = readFileSync('index.html', 'utf8');
const columns = [{ name: 'species', type: 'text' }, { name: 'price', type: 'number', currency: 'USD' }];
const rows = [{ species: 'A', price: 1.25 }, { species: 'B', price: 2.5 }, { species: 'C', price: 5 }];
const numeric = (operator, fields) => ({ column: 'price', operator, ...fields });
const category = (include, exclude = []) => ({ column: 'species', include, exclude });
let root;

function workspace(rules, source = rows) {
	const dataset = { id: 'iris', name: 'Iris', columns, rows: source, chartConfig: { globalFilter: { rules } } };
	const onOpen = vi.fn();
	const onPreview = vi.fn();
	const onChange = vi.fn(filter => { dataset.chartConfig.globalFilter = filter; });
	const render = () => {
		const shown = deriveShownDataset(dataset);
		renderGlobalFilterStrip(root, { dataset, filter: shown.filter, filteredCount: shown.rows.length, onChange, onPreview, onOpen, translate: t, locale: 'en' });
	};
	render();
	return { dataset, onChange, onPreview, onOpen, render };
}

const inputs = () => [...root.querySelectorAll('input[type="range"]')];
const checkbox = token => root.querySelector(`input[data-token="${token}"]`);
const change = element => element.dispatchEvent(new Event('change', { bubbles: true }));

beforeEach(async () => {
	await setLocale('en');
	const page = document.implementation.createHTMLDocument('');
	page.documentElement.innerHTML = html;
	root = page.getElementById('global-filter-strip');
	document.body.replaceChildren(root);
});

describe('workspace filter strip', () => {
	it('names the active dataset, shows full-source counts and keeps collapse local to the view', () => {
		const view = workspace([category(['v:A'])]);
		expect(root.hidden).toBe(false);
		expect(root.querySelector('#global-filter-title').textContent).toBe('Filters · Iris');
		expect(root.querySelector('.filter-strip-count').textContent).toBe('1 rule · 1/3 rows');
		const toggle = root.querySelector('.filter-strip-toggle');
		toggle.click();
		view.render();
		expect(toggle.getAttribute('aria-expanded')).toBe('false');
		expect(root.querySelector('.filter-strip-cards').hidden).toBe(true);
		expect(view.onChange).not.toHaveBeenCalled();
		toggle.click();
		expect(toggle.getAttribute('aria-expanded')).toBe('true');
		const remove = root.querySelector('.filter-rule-remove');
		remove.focus();
		remove.click();
		view.render();
		expect(root.querySelector('.filter-strip-cards').hidden).toBe(true);
		expect(document.activeElement).toBe(root.querySelector('.filter-strip-add'));
		expect(root.querySelector('.filter-strip-count').textContent).toBe('3/3 rows');
		view.dataset.id = 'other';
		view.dataset.name = 'Other.csv';
		view.render();
		expect(root.querySelector('#global-filter-title').textContent).toContain('Other.csv');
		renderGlobalFilterStrip(root, null);
		expect(root.hidden).toBe(true);
	});

	it('previews both native thumbs locally, preserves an active drag across renders, and commits on change', () => {
		const view = workspace([numeric('between', { min: '1.25', max: '5' })]);
		const [low, high] = inputs();
		expect([low.min, high.max, low.step]).toEqual(['1.25', '5', '0.01']);
		expect(low.getAttribute('aria-label')).toContain('price');
		low.focus();
		low.value = '2.5';
		low.dispatchEvent(new Event('input'));
		view.render();
		expect(document.activeElement).toBe(low);
		expect(inputs()[0]).toBe(low);
		expect(low.value).toBe('2.5');
		expect(low.getAttribute('aria-valuetext')).toBe('$2.50');
		expect(view.onChange).not.toHaveBeenCalled();
		change(low);
		expect(view.onChange.mock.calls[0][0].rules[0]).toMatchObject({ operator: 'between', min: '2.5', max: '5' });
		high.value = '1.25';
		high.dispatchEvent(new Event('input'));
		expect(high.value).toBe('2.5');
		change(high);
		expect(deriveShownDataset(view.dataset).rows).toEqual([rows[1]]);
	});

	it('reports a drag as an unsaved filter and ends a release that changed nothing', async () => {
		const view = workspace([numeric('between', { min: '1.25', max: '5' })]);
		const [low] = inputs();
		const readout = root.querySelector('.filter-range-value');
		const nextTask = () => new Promise(resolve => setTimeout(resolve));
		low.dispatchEvent(new Event('pointerdown'));
		low.value = '2.5';
		low.dispatchEvent(new Event('input'));
		expect(view.onPreview.mock.lastCall[0].rules[0]).toMatchObject({ operator: 'between', min: '2.5', max: '5' });
		expect(view.dataset.chartConfig.globalFilter.rules[0].min).toBe('1.25');
		previewGlobalFilterStrip(root, 2);
		expect(root.querySelector('.filter-strip-count').textContent).toBe('1 rule · 2/3 rows');
		expect(inputs()[0]).toBe(low);
		low.value = '1.25';
		low.dispatchEvent(new Event('input'));
		document.dispatchEvent(new Event('pointerup'));
		await nextTask();
		expect(view.onPreview).toHaveBeenLastCalledWith(null);
		expect(readout.textContent).toBe('$1.25 – $5.00');
		expect(view.onChange).not.toHaveBeenCalled();

		low.dispatchEvent(new Event('pointerdown'));
		low.value = '2.5';
		low.dispatchEvent(new Event('input'));
		document.dispatchEvent(new Event('pointerup'));
		change(low);
		await nextTask();
		expect(view.onChange).toHaveBeenCalledTimes(1);
		expect(view.onPreview).toHaveBeenCalledTimes(4);
		expect(view.onPreview).not.toHaveBeenLastCalledWith(null);
	});

	it.each([['gt', [rows[2]]], ['lt', [rows[0]]]])('applies the strict %s threshold to the existing value field', (operator, expected) => {
		const view = workspace([numeric(operator, { value: '1.25' })]);
		const [slider] = inputs();
		slider.value = '2.5';
		change(slider);
		expect(view.onChange.mock.calls[0][0].rules[0]).toMatchObject({ operator, value: '2.5' });
		expect(deriveShownDataset(view.dataset).rows).toEqual(expected);
	});

	it('formats equality as a value and opens the requested rule or a fresh draft from Add', async () => {
		const view = workspace([category(['v:A']), numeric('eq', { value: 2.5 })]);
		expect(inputs()).toHaveLength(0);
		expect(root.querySelectorAll('.filter-rule-values')[1].textContent).toBe('= $2.50');
		const edit = root.querySelectorAll('.filter-rule-edit')[1];
		expect(edit.textContent).toBe('');
		expect(edit.getAttribute('aria-label')).toBe('Edit filter for price');
		let close;
		view.onOpen.mockReturnValueOnce(new Promise(resolve => { close = resolve; }));
		edit.click();
		root.querySelector('.filter-strip-add').click();
		expect(view.onOpen).toHaveBeenCalledExactlyOnceWith({ focusRuleIndex: 1 });
		expect(edit.getAttribute('aria-expanded')).toBe('true');
		close();
		await Promise.resolve();
		expect(edit.getAttribute('aria-expanded')).toBe('false');
		root.querySelector('.filter-strip-add').click();
		expect(view.onOpen).toHaveBeenLastCalledWith({ addRule: true });
	});

	it('retains checkbox focus, full counts and exclude-only semantics through consecutive edits', () => {
		const view = workspace([category([], ['v:A'])]);
		const b = checkbox('v:B');
		expect(checkbox('v:A').checked).toBe(false);
		expect(b.checked).toBe(true);
		b.focus();
		b.click();
		view.render();
		expect(document.activeElement).toBe(b);
		expect(b.parentElement.textContent).toContain('(1)');
		expect(view.dataset.chartConfig.globalFilter.rules[0]).toMatchObject({ include: [], exclude: ['v:A', 'v:B'] });
		b.click();
		checkbox('v:A').click();
		expect(view.dataset.chartConfig.globalFilter.rules).toEqual([]);
	});

	it('bounds large lists and retains rare and absent selected tokens beside frequent options', () => {
		const many = Array.from({ length: 300 }, (_, index) => ({ species: String(index).padStart(3, '0'), price: index }));
		const view = workspace([category(['v:299', 'v:absent'])], many);
		expect(root.querySelectorAll('input[type="checkbox"]')).toHaveLength(10);
		expect(checkbox('v:299').checked).toBe(true);
		expect(checkbox('v:absent').parentElement.textContent).toBe('absent (0)');
		const more = root.querySelector('.filter-strip-more');
		expect(more.hidden).toBe(false);
		more.click();
		expect(view.onOpen).toHaveBeenCalledWith({ focusRuleIndex: 0 });
		view.dataset.chartConfig.globalFilter = { rules: [category(many.map(row => `v:${row.species}`))] };
		view.render();
		expect(root.querySelectorAll('input[type="checkbox"]').length).toBeLessThanOrEqual(16);
	});

	it('reflects each visualization tooltip action while preserving the other column’s slider', () => {
		const view = workspace([numeric('gt', { value: 0 }), category([], ['v:B'])]);
		const slider = inputs()[0];
		function act(handler, token) {
			const filter = view.dataset.chartConfig.globalFilter;
			createGlobalFilterActions({
				globalFilter: filter, safeGlobalFilter: filter, allColumnNames: ['species', 'price'], numericColumnNames: ['price'],
				onDatasetConfigChange: patch => view.onChange(patch.globalFilter),
			})[handler]('species', token);
			view.render();
			expect(inputs()[0]).toBe(slider);
		}
		act('onFocusGlobalFilter', 'v:A');
		expect(checkbox('v:A').checked).toBe(true);
		expect(checkbox('v:C').checked).toBe(false);
		act('onAddToGlobalFilter', 'v:C');
		expect(checkbox('v:C').checked).toBe(true);
		act('onRemoveFromGlobalFilter', 'v:A');
		expect(checkbox('v:A').checked).toBe(false);
		act('onExcludeGlobalFilter', 'v:C');
		expect(checkbox('v:C').checked).toBe(false);
		expect(checkbox('v:A').checked).toBe(true);
		act('onBringBackGlobalFilter', 'v:C');
		expect(root.querySelectorAll('.filter-rule-card')).toHaveLength(1);
	});
});
