/**
 * Runs in the inspected page via Runtime.evaluate. Keep browser clocks and
 * observers here so a DevTools round trip never determines a duration.
 */
export async function prepareCsv({ frame, visible, startObservers }) {
	const { document, chiveDebug, performance, MutationObserver } = globalThis;
	const timing = await import('./src/services/performanceMarks.js');
	const { t } = await import('./src/services/i18nService.js');
	const { getRenderLimits } = await import('./src/charts/shared/renderBudget.js');
	const initial = chiveDebug.getDiagnosticReport();
	if (initial.state.datasetsCount || initial.persistence.load.status !== 'empty' || initial.persistence.backend.mode !== 'worker') {
		throw new Error('Expected an empty workspace with worker persistence');
	}

	await document.fonts.ready;
	const intervals = [];
	let previous = await frame();
	for (let i = 0; i < 11; i++) {
		const now = await frame();
		intervals.push(now - previous);
		previous = now;
	}
	const observation = {
		idleFrameHz: 1000 / intervals.sort((a, b) => a - b)[5],
		limits: getRenderLimits(),
		start: null, feedback: null, table: null, confirmations: 0,
		longTasks: null, longFrames: null,
	};

	let stopObservers;
	// The preview fades in from zero opacity. Wait for visible content and
	// one paint opportunity before sampling the page clock.
	async function recordVisible(element, key) {
		while (element.isConnected) {
			await frame();
			if (!visible(element)) continue;
			await frame();
			if (element.isConnected) observation[key] = performance.now();
			return;
		}
	}

	const container = document.getElementById('table-container');
	const tableObserver = new MutationObserver(() => {
		const cell = container.querySelector('tbody td:not(.row-index)');
		if (!cell || container.getAttribute('aria-busy') === 'true') return;
		tableObserver.disconnect();
		void recordVisible(cell, 'table');
	});
	const bodyObserver = new MutationObserver(records => {
		for (const record of records) {
			for (const node of record.addedNodes) {
				if (node.matches?.('.toast-progress')) void recordVisible(node, 'feedback');
				if (node.matches?.('dialog[open]') && node.querySelector('.confirm-dialog-title')?.textContent === t('chive-large-data-confirm-title')) {
					observation.confirmations++;
					node.querySelector('.confirm-dialog-actions .btn-primary').click();
				}
			}
		}
	});

	document.getElementById('file-input').addEventListener('change', () => {
		observation.start = performance.now();
		timing.startPerformanceRecording();
		stopObservers = startObservers(observation);
		tableObserver.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-busy'] });
		bodyObserver.observe(document.body, { childList: true });
	}, { capture: true, once: true });

	globalThis.csvBenchmark = {
		done() {
			if (document.querySelector('.error-notice') || chiveDebug.getErrorLog().length) return 'fail: application error during upload';
			return observation.table !== null && performance.getEntriesByName('chive:persist', 'measure').length > 0;
		},
		async finish() {
			await frame();
			await frame();
			await stopObservers();
			bodyObserver.disconnect();
			tableObserver.disconnect();
			const measures = timing.stopPerformanceRecording();
			const { persistence, state, errors } = chiveDebug.getDiagnosticReport();
			const dataset = chiveDebug.getActiveDataset();
			return {
				...observation, measures,
				evidence: {
					file: dataset.name, rows: dataset.rows.length, datasets: state.datasetsCount,
					previewRows: container.querySelectorAll('tbody tr').length,
					expectedPreviewRows: Math.min(dataset.rows.length, Number(document.getElementById('select-preview-rows').value)),
					persistence, errors: errors.length,
				},
			};
		},
	};
}
