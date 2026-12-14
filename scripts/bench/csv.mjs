import path from 'node:path';
import { APP_READY, evaluate, navigate, selectFile, waitFor } from '../lib/rawChrome.mjs';
import { prepareCsv } from './csvPage.mjs';
import { createPageTools } from './pageTools.mjs';
import { summarizeCsv } from './results.mjs';

export const VIEWPORT = { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false };

export function validateCsv(input, evidence) {
	const { backend, load, save } = evidence.persistence;
	if (load.status !== 'empty' || backend.mode !== 'worker' || backend.fallbackCount !== 0 || save.status !== 'saved') {
		throw new Error('Expected an empty project and an acknowledged worker save without fallback');
	}
	if (evidence.errors || evidence.datasets !== 1 || evidence.file !== input.file || evidence.rows !== input.rows) {
		throw new Error(`Expected one complete upload of ${input.file}`);
	}
	if (!evidence.previewRows || evidence.previewRows !== evidence.expectedPreviewRows) {
		throw new Error('Incomplete table preview');
	}
}

export async function readMemory(cdp, page) {
	const { metrics } = await cdp.send('Performance.getMetrics', {}, page);
	const value = name => metrics.find(metric => metric.name === name)?.value ?? null;
	return { jsHeapUsedBytes: value('JSHeapUsedSize'), nodes: value('Nodes') };
}

export async function withDataset({ cdp, origin }, directory, file, rate, measure) {
	// A new tab alone would share the previous case's persisted project.
	const { browserContextId } = await cdp.send('Target.createBrowserContext', { disposeOnDetach: true });
	try {
		const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
		const { sessionId: page } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
		await cdp.send('Page.enable', {}, page);
		await cdp.send('Performance.enable', {}, page);
		await cdp.send('Emulation.setDeviceMetricsOverride', VIEWPORT, page);
		await cdp.send('Emulation.setCPUThrottlingRate', { rate }, page);
		await navigate(cdp, page, `${origin}/`);
		await waitFor(cdp, page, 'app ready', APP_READY);
		await evaluate(cdp, page, `(${prepareCsv})((${createPageTools})())`);
		await selectFile(cdp, page, path.join(directory, file.file));
		await waitFor(cdp, page, 'table and auto-save', 'window.csvBenchmark.done()', { timeoutMs: 120_000 });
		const observation = await evaluate(cdp, page, 'window.csvBenchmark.finish()');
		validateCsv(file, observation.evidence);
		return await measure(cdp, page, observation);
	} finally {
		await cdp.send('Target.disposeBrowserContext', { browserContextId });
	}
}

export function measureCsv(browser, directory, file, rate) {
	return withDataset(browser, directory, file, rate, async (cdp, page, observation) => {
		const memory = await readMemory(cdp, page);
		return { ...summarizeCsv(observation), ...memory, observation };
	});
}
