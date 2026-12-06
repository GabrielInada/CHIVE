// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const downloadMock = vi.hoisted(() => vi.fn());

vi.mock('../../../../src/services/downloads/svg.js', () => ({
	downloadSvgMarkup: (...args) => downloadMock(...args),
	ensureSvgAttributes: (svg) => {
		if (!svg.getAttribute('xmlns')) svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
	},
}));

import { exportPanelLayoutSvg } from '../../../../src/features/panel/export/svgExporter.js';
import { mountSlot, teardownAllSlots } from '../../../../src/features/panel/slots/lifecycle.js';
import { CHART_DEFINITIONS } from '../../../../src/config/charts/definitions.js';

function rect(left, top, width, height) {
	return {
		left,
		top,
		width,
		height,
		right: left + width,
		bottom: top + height,
		x: left,
		y: top,
		toJSON: () => ({}),
	};
}

/**
 * Build the minimal exporter DOM: the canvas root plus one chart-bearing
 * slot per entry. `content` is 'svg' or 'canvas' (a WebGL chart's slot).
 */
function setupCanvas(slotContents) {
	document.body.innerHTML = '<div id="panel-layout-canvas"></div>';
	const canvas = document.getElementById('panel-layout-canvas');
	canvas.getBoundingClientRect = () => rect(0, 0, 800, 600);
	const grid = document.createElement('div');
	grid.className = 'panel-layout template-3col';
	canvas.append(grid);

	slotContents.forEach((content, index) => {
		const slot = document.createElement('div');
		slot.dataset.panelSlot = `slot-${index + 1}`;
		slot.dataset.panelChartId = String(index + 1);
		slot.getBoundingClientRect = () => rect(10 + index * 210, 10, 200, 150);
		const host = document.createElement('div');
		host.className = 'panel-chart-container';
		if (content === 'svg') {
			const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
			svg.setAttribute('viewBox', '0 0 10 10');
			host.appendChild(svg);
		} else if (content === 'canvas') {
			host.appendChild(document.createElement('canvas'));
		}
		slot.append(host);
		grid.append(slot);
	});
	return canvas;
}

describe('exportPanelLayoutSvg', () => {
	afterEach(() => {
		teardownAllSlots(document.body);
		vi.unstubAllGlobals();
	});
	beforeEach(() => {
		document.body.innerHTML = '';
		downloadMock.mockClear();
		downloadMock.mockReturnValue({ ok: true, fileName: 'panel-layout.svg' });
	});

	it('fails with canvas-not-found when the panel root is missing', () => {
		expect(exportPanelLayoutSvg()).toEqual({ ok: false, reason: 'canvas-not-found' });
		expect(downloadMock).not.toHaveBeenCalled();
	});

	it('exports an SVG slot and reports zero omissions', () => {
		setupCanvas(['svg']);

		const result = exportPanelLayoutSvg();

		expect(result).toEqual({ ok: true, fileName: 'panel-layout.svg', omittedChartCount: 0 });
		expect(downloadMock).toHaveBeenCalledTimes(1);
	});

	it('includes a deferred chart that has never entered the viewport', () => {
		vi.stubGlobal('IntersectionObserver', class {
			observe() {}
			disconnect() {}
		});
		const canvas = setupCanvas(['deferred']);
		const container = canvas.querySelector('.panel-chart-container');
		Object.defineProperties(container, {
			clientWidth: { value: 400 },
			clientHeight: { value: 300 },
		});
		mountSlot(container, {
			id: 1, type: 'bar', name: 'Offscreen chart',
			config: { ...CHART_DEFINITIONS.bar.createDefaultConfig(), category: 'region' },
			dataSnapshot: [{ region: 'North' }, { region: 'South' }], columnsSnapshot: [],
		}, { deferUntilVisible: true });
		expect(container.querySelector('svg')).toBeNull();

		expect(exportPanelLayoutSvg()).toEqual({ ok: true, fileName: 'panel-layout.svg', omittedChartCount: 0 });
		expect(downloadMock.mock.calls[0][0]).toContain('North');
		expect(container.querySelector('svg')).toBeNull();
	});

	it('completes a mixed export, omitting the canvas slot and counting it', () => {
		setupCanvas(['svg', 'canvas']);

		const result = exportPanelLayoutSvg();

		expect(result).toEqual({ ok: true, fileName: 'panel-layout.svg', omittedChartCount: 1 });
		expect(downloadMock).toHaveBeenCalledTimes(1);
		const [svgMarkup] = downloadMock.mock.calls[0];
		const chartTagCount = (svgMarkup.match(/<svg[^>]*\sx="/g) || []).length;
		expect(chartTagCount).toBe(1);
	});

	it('fails with no-exportable-charts and downloads nothing for a canvas-only panel', () => {
		setupCanvas(['canvas', 'canvas']);

		const result = exportPanelLayoutSvg();

		expect(result).toEqual({ ok: false, reason: 'no-exportable-charts' });
		expect(downloadMock).not.toHaveBeenCalled();
	});

	it('still exports the shell for a panel with no chart-bearing slots', () => {
		setupCanvas([]);

		const result = exportPanelLayoutSvg();

		expect(result).toEqual({ ok: true, fileName: 'panel-layout.svg', omittedChartCount: 0 });
		expect(downloadMock).toHaveBeenCalledTimes(1);
	});

	it('propagates a download failure unchanged instead of masking it as success', () => {
		setupCanvas(['svg']);
		downloadMock.mockReturnValue({ ok: false, reason: 'download-failed' });

		const result = exportPanelLayoutSvg();

		expect(result).toEqual({ ok: false, reason: 'download-failed' });
		expect(document.querySelector('.panel-export-canvas')).toBeNull();
	});

	it('removes the export surface if serialization or download throws', () => {
		const canvas = setupCanvas(['svg']);
		const original = canvas.querySelector('svg');
		downloadMock.mockImplementationOnce(() => { throw new Error('download interrupted'); });
		expect(exportPanelLayoutSvg()).toEqual({ ok: false, reason: 'export-error' });
		expect(document.querySelector('.panel-export-canvas')).toBeNull();
		expect(canvas.querySelector('svg')).toBe(original);
	});
});
