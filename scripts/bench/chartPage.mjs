/** Page-side helpers. Chrome evaluates each function in the raw app. */
export async function waitForChart(root, chart, { frame, clock, visible }, start, stopMs) {
	const selector = chart === 'scatter3d' ? 'canvas.chart-canvas-3d[aria-label]' : 'svg';
	let feedback = null;
	let loading = false;
	let previous = null;
	while (true) {
		await frame();
		const now = clock();
		if (loading && feedback === null) feedback = now;
		const result = root.querySelector(selector);
		if (!result || chart === 'scatter3d') {
			const failure = root.querySelector('.chart-empty:not(.chart-loading), .chart-webgl-status:not([hidden])');
			if (failure) throw new Error(`${chart}: ${failure.textContent}`);
		}
		loading = !result && visible(root.querySelector('.chart-loading'));
		const candidate = result ?? (chart === 'network' ? root.querySelector('.chart-render-budget-notice--blocked') : null);
		const current = visible(candidate) ? candidate : null;
		// rAF runs before paint. Check that the result survived a paint opportunity.
		if (current && previous === current) return { feedback, visible: now, prompt: !result };
		if (now - start > stopMs && (!current || previous)) throw new Error(`No stable ${chart} result within 10 s`);
		previous = current;
	}
}

export async function prepareChart({ chart, mode, bindings }, { frame }) {
	const { document, chiveDebug, performance } = globalThis;
	const timing = await import('../../src/services/performanceMarks.js');
	const { getRenderLimits } = await import('../../src/charts/shared/renderBudget.js');
	const { CHART_CONTAINERS } = await import('../../src/charts/workspaceDomIds.js');
	const { getTinColorRendering } = await import('../../src/services/settingsService.js');
	const root = document.getElementById(CHART_CONTAINERS[chart]);
	const click = selector => {
		const button = document.querySelector(selector);
		if (!button || button.disabled) throw new Error(`Missing control: ${selector}`);
		button.click();
	};
	if (mode === 'full') {
		click('#btn-settings');
		click(`.settings-limits input[value="${chart}"]`);
		click('.confirm-dialog .btn-primary');
		await frame();
		click('.settings-close-btn');
	}

	// Preconfigure the disabled chart. Let the setup save finish before selection.
	timing.startPerformanceRecording();
	const config = chiveDebug.getActiveDataset().chartConfig;
	chiveDebug.updateDatasetConfig({
		activeTab: 'charts',
		[chart]: { ...config[chart], ...bindings, enabled: false },
	});
	while (!performance.getEntriesByName('chive:persist', 'measure').length) await frame();
	const steps = timing.stopPerformanceRecording();
	if (steps.some(step => !step.detail.ok) || chiveDebug.getErrorLog().length) throw new Error('Chart setup failed');
	click('#viz-chart-picker-trigger');
	await document.fonts.ready;
	await frame();
	await frame();
	const card = document.querySelector(`.chart-picker-card[data-chart-type="${chart}"]`);
	if (!card || root.childElementCount) throw new Error(`Expected a fresh picker for ${chart}`);
	const limits = getRenderLimits();
	const colorMode = chart === 'tin' ? getTinColorRendering() : undefined;
	globalThis.chartBenchmark = { chart, root, card, timing, limits, colorMode };
}

export async function timeChart(tools, waitForChart, stopMs, waitForSave = false) {
	const { chart, root, card, timing, limits, colorMode } = globalThis.chartBenchmark;
	delete globalThis.chartBenchmark.card;
	const observation = { limits, colorMode, longTasks: null, longFrames: null };
	const stopObservers = tools.startObservers(observation);
	timing.startPerformanceRecording();
	const start = tools.clock();
	card.click();
	// The picker resolves a promise which schedules the workspace render.
	await Promise.resolve();
	const result = await waitForChart(root, chart, tools, start, stopMs);
	await tools.frame();
	await tools.frame();
	await stopObservers();
	// Let chart activation finish saving before a separate interaction trial.
	if (waitForSave && !result.prompt) {
		while (!globalThis.performance.getEntriesByName('chive:persist', 'measure').length) await tools.frame();
	}
	const measures = timing.stopPerformanceRecording();
	if (globalThis.chiveDebug.getErrorLog().length) throw new Error(`Application error while drawing ${chart}`);
	const config = globalThis.chiveDebug.getActiveDataset().chartConfig[chart];
	return { ...observation, start, ...result, measures, config };
}
