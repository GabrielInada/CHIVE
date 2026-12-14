// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { prepareTarget } from '../../../scripts/bench/interactionTargets.mjs';
import { openGlobalFilterDialog } from '../../../src/features/datasetWorkspace/dialogs/globalFilterDialog.js';

vi.mock('../../../src/services/i18nService.js', () => ({
	getLocale: () => 'en',
	t: (key, count, total) => key === 'chive-filter-strip-rules' ? `${count} rules` : `${count}/${total} rows`,
}));

const tools = { frame: async () => {}, visible: element => Boolean(element?.isConnected && !element.hidden) };

beforeEach(() => {
	vi.stubGlobal('interactionTarget', null);
});

afterEach(() => {
	vi.unstubAllGlobals();
	document.body.replaceChildren();
	delete document.elementFromPoint;
});

it('prepares the real filter draft and checks the whole count after applying it', async () => {
	const rows = [
		{ x: 100, y: 501 }, { x: null, y: 600 }, { x: '', y: 600 }, { x: 1, y: null },
		...Array(8).fill({ x: 500, y: 600 }),
	];
	const dataset = { rows, chartConfig: {} };
	vi.stubGlobal('chiveDebug', { getActiveDataset: () => dataset });
	document.body.innerHTML = '<button id="btn-global-filter"></button><span class="filter-strip-count"></span>';
	document.querySelector('button').onclick = () => {
		openGlobalFilterDialog({
			rows, allColumns: ['x', 'y'], numericColumns: ['x', 'y'], addRule: true, translate: key => key,
			onApply: filter => { dataset.chartConfig = { globalFilter: filter }; },
		});
	};
	document.elementFromPoint = () => document.querySelector('.gf-apply');
	await prepareTarget('filter', tools);
	const target = globalThis.interactionTarget;
	expect(target.filteredRows).toBe(1);
	expect(target.ready()).toBe(false);
	target.element.click();
	expect(dataset.chartConfig.globalFilter.rules).toMatchObject([
		{ column: 'x', operator: 'lt', value: '500' },
		{ column: 'y', operator: 'gt', value: '500' },
	]);
	const count = document.querySelector('.filter-strip-count');
	count.textContent = '2 rules · 11/12 rows';
	expect(target.ready()).toBe(false);
	count.textContent = '2 rules · 1/12 rows';
	expect(target.ready()).toBe(true);
});

it('requires a pinned tooltip for a click and rejects obscured points', async () => {
	document.body.innerHTML = '<svg><circle class="scatter-point"></circle></svg><div class="chart-tooltip">point</div>';
	vi.stubGlobal('chartBenchmark', { chart: 'scatter', root: document.body });
	document.elementFromPoint = () => null;
	await expect(prepareTarget('hover', tools)).rejects.toThrow(/exposed/);
	document.elementFromPoint = () => document.querySelector('circle');
	await prepareTarget('click', tools);
	const { ready } = globalThis.interactionTarget;
	expect(ready()).toBe(false);
	document.querySelector('.chart-tooltip').classList.add('chart-tooltip--fixado');
	expect(ready()).toBe(true);
});

it('sends preview values through the color control without committing them', async () => {
	document.body.innerHTML = `<div class="chart-control-section">
		<input id="viz-input-bar-color" type="color" value="#123456">
	</div><svg><rect fill="#123456"></rect></svg>`;
	vi.stubGlobal('chartBenchmark', { chart: 'bar', root: document.body });
	const input = document.querySelector('input');
	input.scrollIntoView = () => {};
	input.oninput = () => document.querySelector('rect').setAttribute('fill', input.value);
	input.onchange = vi.fn();
	await prepareTarget('color', tools);
	const { read, preview } = globalThis.interactionTarget;
	const colors = new Set();
	for (let i = 1; i <= 24; i++) {
		colors.add(preview(i));
		expect(read()).toBe(input.value);
	}
	expect(colors.size).toBe(24);
	expect(input.onchange).not.toHaveBeenCalled();
});
