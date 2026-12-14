import { NETWORK_GRAPH } from '../../src/config/charts/definitions/network.js';
import { evaluate } from '../lib/rawChrome.mjs';
import { CORE_BINDINGS } from './chartCases.mjs';
import { readGeometry, validateChart } from './chartGeometry.mjs';
import { prepareChart, timeChart, waitForChart } from './chartPage.mjs';
import { summarizeChart } from './chartResults.mjs';
import { readMemory, withDataset } from './csv.mjs';
import { createPageTools } from './pageTools.mjs';
import { STOP_MS } from './results.mjs';

export function measureChart(browser, directory, file, rate, variant) {
	return withDataset(browser, directory, file, rate, (cdp, page, upload) =>
		renderChart(cdp, page, file, upload, variant));
}

export async function renderChart(cdp, page, file, upload, { chart, mode }, waitForSave = false) {
	const setup = { chart, mode, bindings: CORE_BINDINGS[chart] };
	await evaluate(cdp, page, `(${prepareChart})(${JSON.stringify(setup)}, (${createPageTools})())`);
	const observation = await evaluate(cdp, page, `(${timeChart})((${createPageTools})(), ${waitForChart}, ${STOP_MS}, ${waitForSave})`);
	observation.idleFrameHz = upload.idleFrameHz;
	return collectChartResult(cdp, page, { chart, mode, file, observation });
}

/** Keep completed measurements even when a subsequent geometry check fails. */
export async function collectChartResult(cdp, page, trial) {
	const { file, observation } = trial;
	const result = { observation };
	try {
		Object.assign(result, summarizeChart(observation));
		// Chrome counts detached picker and settings nodes until the next collection.
		// Collect after timing, before inspecting geometry adds temporary allocations.
		await cdp.send('HeapProfiler.collectGarbage', {}, page);
		Object.assign(result, await readMemory(cdp, page));
		const { maxNodes, maxLinks } = NETWORK_GRAPH;
		const { config, colorMode } = observation;
		const inputs = { file, observation: { config, colorMode }, networkLimits: { maxNodes, maxLinks } };
		result.geometry = await evaluate(cdp, page, `(async () => {
			const { root, chart } = window.chartBenchmark;
			const { t } = await import('./src/services/i18nService.js');
			return (${readGeometry})(root, chart, ${JSON.stringify(inputs)}, t);
		})()`);
		validateChart(trial, result.geometry);
	} catch (error) {
		result.error = error.message;
	}
	return result;
}
