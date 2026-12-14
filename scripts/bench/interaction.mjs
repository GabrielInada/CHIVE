import { delay, evaluate } from '../lib/rawChrome.mjs';
import { renderChart } from './chart.mjs';
import { withDataset } from './csv.mjs';
import { armInteraction, sampleInteraction } from './interactionPage.mjs';
import { summarizeInteraction } from './interactionResults.mjs';
import { prepareTarget } from './interactionTargets.mjs';
import { createPageTools } from './pageTools.mjs';
import { STOP_MS } from './results.mjs';

const STEPS = 24;

export async function drivePointer(cdp, page, operation, point, steps) {
	const send = (type, params) => cdp.send('Input.dispatchMouseEvent', { type, ...point, ...params }, page);
	if (operation === 'hover') return send('mouseMoved');
	const drag = operation === 'pan' || operation === 'drag';
	const zoom = operation === 'zoom';
	const button = { button: 'left', clickCount: 1 };
	if (!zoom) await send('mousePressed', { ...button, buttons: 1 });
	let position = point;
	if (drag || zoom) {
		const started = Date.now();
		for (let i = 1; i <= steps; i++) {
			if (Date.now() - started > STOP_MS) throw new Error('Gesture exceeded 10 s');
			const next = Date.now() + 16;
			if (zoom) {
				await send('mouseWheel', { deltaX: 0, deltaY: -12 });
			} else {
				position = { x: point.x + i * 5, y: point.y + i * 2 };
				await send('mouseMoved', { ...position, button: 'left', buttons: 1 });
			}
			if (i < steps && next > Date.now()) await delay(next - Date.now());
		}
	}
	if (!zoom) await send('mouseReleased', { ...button, ...position, buttons: 0 });
}

async function observeInteraction(cdp, page, { operation, previewMs }) {
	const read = expression => evaluate(cdp, page, expression);
	const { point, clip } = await read(`(${prepareTarget})(${JSON.stringify(operation)}, (${createPageTools})(), ${JSON.stringify(previewMs)})`);
	if (point && operation !== 'hover') {
		await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point }, page);
		await read(`(async () => { const {frame} = (${createPageTools})(); await frame(); await frame(); })()`);
	}
	const capture = async () => (await cdp.send('Page.captureScreenshot', { clip }, page)).data;
	const before = clip && await capture();
	await read(`(${armInteraction})((${createPageTools})(), ${sampleInteraction}, ${STOP_MS}, ${STEPS})`);
	if (point) await drivePointer(cdp, page, operation, point, STEPS);
	const observation = await read('window.interactionResult');
	if (clip && !observation.error) {
		observation.canvasChanged = before !== await capture();
		if (!observation.canvasChanged) observation.error = '3D canvas did not change';
	}
	return observation;
}

export function measureInteraction(browser, directory, file, rate, variant) {
	return withDataset(browser, directory, file, rate, async (cdp, page, upload) => {
		const { operation, chart } = variant;
		const result = {};
		try {
			if (chart !== 'preview') {
				// Sample the running simulation while the graph is still moving.
				const { geometry, renderMs, promptMs, error, ...setup } =
					await renderChart(cdp, page, file, upload, variant, operation !== 'simulation');
				Object.assign(result, { geometry, renderMs, promptMs, setup });
				if (error) return { ...result, error };
				if (setup.observation.prompt || renderMs > STOP_MS) return result;
			}
			const observation = await observeInteraction(cdp, page, variant);
			result.observation = { ...observation, idleFrameHz: upload.idleFrameHz };
			if (observation.error) {
				result.error = observation.error;
				if (Number.isFinite(observation.end)) result.elapsedMs = observation.end - observation.start;
			} else {
				Object.assign(result, summarizeInteraction(operation, observation));
			}
		} catch (error) {
			result.error = error.message;
		}
		return result;
	});
}
