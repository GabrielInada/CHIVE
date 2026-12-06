/**
 * CHIVE panel SVG exporter.
 *
 * Composes a standalone SVG from the saved block templates, borders and slot
 * charts. Canvas-only charts and failed renders are counted as omissions.
 *
 * Pure with respect to user feedback: returns Results only. panelController
 * owns every user-facing message.
 *
 * @typedef {import('../../../types.js').Result} Result
 */

import { downloadSvgMarkup, ensureSvgAttributes } from '../../../services/downloads/svg.js';
import { normalizeHexColor } from '../layout/resizeMath.js';
import { ok, fail } from '../../../utils/result.js';
import { PANEL_DOM_IDS } from '../domIds.js';
import { withPanelExportLayout } from './exportLayout.js';

/**
 * Export at a fixed canvas width so the editor's responsive breakpoints and
 * open controls do not affect the downloaded layout.
 *
 * @returns {Result} `ok({ fileName, omittedChartCount })` on success, where
 *   `omittedChartCount` is the number of chart-bearing slots that had no
 *   SVG to include. `{ ok: false, reason }` where reason is
 *   `'canvas-not-found'`, `'empty-canvas'`, `'no-exportable-charts'`
 *   (chart slots exist but none contains an SVG, nothing is downloaded),
 *   or `'export-error'`.
 */
export function exportPanelLayoutSvg() {
	const canvas = document.getElementById(PANEL_DOM_IDS.canvas);
	if (!canvas) {
		return fail('canvas-not-found');
	}

	const rectCanvas = canvas.getBoundingClientRect();
	if (rectCanvas.width <= 0 || rectCanvas.height <= 0) {
		return fail('empty-canvas');
	}

	try {
		return withPanelExportLayout(canvas, downloadPanelCanvasSvg);
	} catch {
		return fail('export-error');
	}
}

function setSvgBounds(element, rect, origin) {
	element.setAttribute('x', String(rect.left - origin.left));
	element.setAttribute('y', String(rect.top - origin.top));
	element.setAttribute('width', String(rect.width));
	element.setAttribute('height', String(rect.height));
}

/** Compose the charts and borders at their measured positions on the export canvas. */
function downloadPanelCanvasSvg(canvas) {
	const bounds = canvas.getBoundingClientRect();
	const svgNamespace = 'http://www.w3.org/2000/svg';
	const docSvg = document.implementation.createDocument(svgNamespace, 'svg', null);
	const root = docSvg.documentElement;
	const width = Math.round(bounds.width);
	const height = Math.round(bounds.height);
	root.setAttribute('width', String(width));
	root.setAttribute('height', String(height));
	root.setAttribute('viewBox', `0 0 ${width} ${height}`);

	const background = docSvg.createElementNS(svgNamespace, 'rect');
	background.setAttribute('width', '100%');
	background.setAttribute('height', '100%');
	background.setAttribute('fill', '#fbfaf6');
	root.append(background);

	for (const slot of canvas.querySelectorAll('[data-panel-slot][data-panel-border-enabled="1"]')) {
		const border = docSvg.createElementNS(svgNamespace, 'rect');
		setSvgBounds(border, slot.getBoundingClientRect(), bounds);
		border.setAttribute('fill', 'none');
		border.setAttribute('stroke', normalizeHexColor(slot.dataset.panelBorderColor));
		border.setAttribute('stroke-width', '2');
		border.setAttribute('rx', '8');
		border.setAttribute('ry', '8');
		if (slot.classList.contains('empty')) border.setAttribute('stroke-dasharray', '6 4');
		root.append(border);
	}

	const slots = canvas.querySelectorAll('[data-panel-slot][data-panel-chart-id]');
	let omittedChartCount = 0;
	for (const slot of slots) {
		const host = slot.querySelector('.panel-chart-container');
		const svg = host?.querySelector('svg');
		if (!svg) {
			omittedChartCount += 1;
			continue;
		}
		const chart = docSvg.importNode(svg, true);
		ensureSvgAttributes(chart);
		setSvgBounds(chart, host.getBoundingClientRect(), bounds);
		if (!chart.hasAttribute('preserveAspectRatio')) chart.setAttribute('preserveAspectRatio', 'xMidYMid meet');
		root.append(chart);
	}

	if (slots.length > 0 && omittedChartCount === slots.length) return fail('no-exportable-charts');

	const markup = new XMLSerializer().serializeToString(root);
	const download = downloadSvgMarkup(markup, 'panel-layout');
	return download.ok ? ok({ fileName: download.fileName, omittedChartCount }) : download;
}
