/** Evaluated in the raw app. Resolve real controls before starting the clock. */
export async function prepareTarget(operation, { visible, frame }, previewMs) {
	const { document, chiveDebug, chartBenchmark, Event } = globalThis;
	const { root, chart } = chartBenchmark ?? {};
	const find = selector => document.querySelector(selector);

	async function prepareFilter() {
		const { t, getLocale } = await import('../../src/services/i18nService.js');
		const { rows } = chiveDebug.getActiveDataset();
		// Check the final count independently of CHIVE's filter implementation.
		let filteredRows = 0;
		for (const { x, y } of rows) {
			if (Number.isFinite(x) && Number.isFinite(y) && x < 500 && y > 500) filteredRows++;
		}
		const total = t('chive-filter-strip-rows', filteredRows.toLocaleString(getLocale()), rows.length.toLocaleString(getLocale()));
		const expected = `${t('chive-filter-strip-rules', 2)} · ${total}`;
		find('#btn-global-filter').click();
		find('.gf-add-rule').click();
		const set = (field, value, event = 'change') => {
			field.value = value;
			field.dispatchEvent(new Event(event, { bubbles: true }));
		};
		const cards = document.querySelectorAll('.gf-rule-card');
		for (const [index, column, operator] of [[0, 'x', 'lt'], [1, 'y', 'gt']]) {
			const card = cards[index];
			set(card.querySelector('.gf-rule-column'), column);
			set(card.querySelector('.gf-rule-operator'), operator);
			set(card.querySelector('input[type="number"]'), '500', 'input');
		}
		const element = find('.gf-apply');
		await frame();
		await frame();
		const count = find('.filter-strip-count');
		return {
			element, point: center(element), filteredRows,
			ready: () => !element.isConnected && visible(count) && count.textContent === expected
				&& chiveDebug.getActiveDataset().chartConfig.globalFilter.rules.length === 2,
		};
	}

	function center(element) {
		const { left, top, width, height } = element.getBoundingClientRect();
		return { x: Math.round(left + width / 2), y: Math.round(top + height / 2) };
	}

	function tooltip() {
		// Later SVG points can obscure an earlier point even at its center.
		const marks = root.getElementsByClassName('scatter-point');
		for (let i = marks.length - 1; i >= 0; i--) {
			const element = marks[i];
			const point = center(element);
			if (document.elementFromPoint(point.x, point.y) !== element) continue;
			const selector = operation === 'click' ? '.chart-tooltip--fixado' : '.chart-tooltip:not(.chart-tooltip--fixado)';
			return { element, point, ready: () => visible(find(selector)) && Boolean(find(selector).textContent) };
		}
		throw new Error('No exposed scatter point');
	}

	async function colorControl() {
		if (Number.isFinite(previewMs)) {
			// The override lasts only for this browser context. Resize uses its own callback.
			const { setLiveRenderCallback } = await import('../../src/features/datasetWorkspace/chartControls/livePreviewBridge.js');
			const { livePreviewRender } = await import('../../src/app/renderCoordinator.js');
			const { throttle } = await import('../../src/utils/throttle.js');
			setLiveRenderCallback(throttle(livePreviewRender, previewMs));
		}
		const tin = chart === 'tin';
		const input = find(tin ? '#viz-input-tin-edge-color' : '#viz-input-bar-color');
		input.closest('.chart-control-section').querySelector('.chart-section-header[aria-expanded="false"]')?.click();
		input.scrollIntoView({ block: 'nearest' });
		await frame();
		await frame();
		if (!visible(input) || input.disabled || !visible(root.querySelector('svg'))) throw new Error('Color preview unavailable');
		const read = () => root.querySelector(tin ? '.tin-edges line' : 'svg rect')?.getAttribute(tin ? 'stroke' : 'fill');
		if (read() !== input.value) throw new Error('Unexpected initial color');
		return {
			read,
			preview(step) {
				input.value = `#${(32 + 6 * step).toString(16)}649c`;
				input.dispatchEvent(new Event('input', { bubbles: true }));
				return input.value;
			},
		};
	}

	function gesture() {
		if (chart === 'scatter3d') {
			const element = root.querySelector('canvas.chart-canvas-3d');
			const point = center(element);
			// Capture just the central canvas, excluding controls and focus outlines.
			const clip = { x: point.x - 128 + globalThis.scrollX, y: point.y - 96 + globalThis.scrollY, width: 256, height: 192, scale: 1 };
			return { element, point, clip, ready: () => visible(element) };
		}
		const element = root.querySelector('svg');
		const viewport = element.querySelector(':scope > g');
		const initial = viewport.getAttribute('transform');
		const { left, top, width, height } = element.getBoundingClientRect();
		const point = { x: Math.round(left + width / 4), y: Math.round(top + height / 4) };
		return { element, point, ready: () => visible(element) && viewport.getAttribute('transform') !== initial };
	}

	async function resolve() {
		switch (operation) {
			case 'filter': return prepareFilter();
			case 'click':
			case 'hover': return tooltip();
			case 'color': return colorControl();
			case 'simulation': {
				const node = root.querySelector('.network-node');
				if (!visible(root.querySelector('svg'))) throw new Error('Network is hidden');
				return { read: () => node.getAttribute('cx') };
			}
			default: return gesture();
		}
	}

	const target = await resolve();
	const { point, element, clip } = target;
	if (point && !element.contains(document.elementFromPoint(point.x, point.y))) throw new Error(`Obscured ${operation} target`);
	globalThis.interactionTarget = { ...target, operation, start: null, inputs: 0 };
	return { point, clip };
}
