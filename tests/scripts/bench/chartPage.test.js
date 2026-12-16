// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { waitForChart } from '../../../scripts/bench/chartPage.mjs';

async function play(chart, frames) {
	const root = document.createElement('div');
	document.body.replaceChildren(root);
	let now = 100;
	const clock = () => now;
	const frame = async () => {
		if (!frames.length) throw new Error('Unexpected extra frame');
		const [time, content] = frames.shift();
		now = time;
		if (content !== undefined) root.innerHTML = content;
	};
	const visible = element => Boolean(element && !element.hasAttribute('hidden'));
	return waitForChart(root, chart, { frame, visible, clock }, now, 10000);
}

it('waits through loading, a hidden canvas and an opportunity to paint', async () => {
	const result = await play('scatter3d', [
		[110, '<div class="chart-empty chart-loading">loading</div>'],
		[130],
		[150, '<canvas hidden class="chart-canvas-3d" aria-label="3D"></canvas>'],
		[170, '<canvas class="chart-canvas-3d" aria-label="3D"></canvas>'],
		[190],
	]);
	expect(result).toEqual({ feedback: 130, visible: 190, prompt: false });
});

it('waits for the selected chart and distinguishes network prompts from results', async () => {
	const result = await play('network', [[140, '<div class="chart-render-budget-notice--blocked"></div>'], [180]]);
	expect(result).toEqual({ feedback: null, visible: 180, prompt: true });
	const drawn = await play('scatter', [[120, '<svg></svg><div class="chart-render-budget-notice"></div>'], [130]]);
	expect(drawn).toEqual({ feedback: null, visible: 130, prompt: false });
});

it('rejects failed charts and a renderer that never finishes', async () => {
	await expect(play('scatter3d', [[130, '<div class="chart-empty">no WebGL</div>']])).rejects.toThrow(/no WebGL/);
	await expect(play('bar', [[10101, '']])).rejects.toThrow(/10 s/);
});

it('does not time a transient result that disappears before the paint check', async () => {
	const result = await play('scatter3d', [
		[130, '<canvas class="chart-canvas-3d" aria-label="3D"></canvas>'],
		[140, '<div class="chart-loading">loading</div>'],
		[160, '<canvas class="chart-canvas-3d" aria-label="3D"></canvas>'],
		[180],
	]);
	expect(result.visible).toBe(180);
});
