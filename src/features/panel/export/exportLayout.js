import { renderSlotForExport, teardownAllSlots } from '../slots/lifecycle.js';

/**
 * Lay out only the blocks, grids and slots on a fixed-width canvas. Their
 * template classes and inline proportions are shared with the editor.
 * Chart renderers need a connected, sized host before drawing their axes.
 */
export function withPanelExportLayout(source, download) {
	const canvas = document.createElement('div');
	canvas.className = 'panel-canvas panel-export-canvas';
	canvas.inert = true;
	const stack = document.createElement('div');
	stack.className = 'panel-block-stack';
	canvas.append(stack);
	const charts = [];

	for (const grid of source.querySelectorAll('.panel-layout')) {
		const block = document.createElement('section');
		block.className = 'panel-block';
		const exportGrid = grid.cloneNode(false);
		block.append(exportGrid);
		stack.append(block);
		for (const slot of grid.querySelectorAll('[data-panel-slot]')) {
			const exportSlot = slot.cloneNode(false);
			exportGrid.append(exportSlot);
			const host = slot.querySelector('.panel-chart-container');
			if (host) {
				const exportHost = host.cloneNode(false);
				exportSlot.append(exportHost);
				charts.push([host, exportHost]);
			}
		}
	}

	document.body.append(canvas);
	try {
		for (const [host, exportHost] of charts) renderSlotForExport(host, exportHost);
		return download(canvas);
	} finally {
		teardownAllSlots(canvas);
		canvas.remove();
	}
}
