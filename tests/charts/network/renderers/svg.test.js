// @vitest-environment jsdom

import { renderContext } from '../../renderContext.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderNetworkGraph } from '../../../../src/charts/network/renderers/svg.js';
import { CHART_DISPOSE_HOOK, clearChartContainer } from '../../../../src/charts/shared/containerLifecycle.js';
import { hideChartTooltip } from '../../../../src/charts/shared/tooltip/tooltip.js';

function drawOneLink(container) {
	const config = { source: 'source', target: 'target' };
	renderNetworkGraph(container, [{ source: 'A', target: 'B' }], config, renderContext(config));
	return container.__chive_network_simulation__;
}

function stubScreenCTM(container) {
	const identity = {
		a: 1, b: 0, c: 0, d: 1, e: 0, f: 0,
	};
	container.querySelectorAll('svg, g').forEach(node => {
		node.getScreenCTM = () => identity;
	});
	const svg = container.querySelector('svg');
	if (svg && typeof svg.createSVGPoint !== 'function') {
		svg.createSVGPoint = () => ({
			x: 0,
			y: 0,
			matrixTransform(matrix) {
				return {
					x: matrix.a * this.x + matrix.c * this.y + matrix.e,
					y: matrix.b * this.x + matrix.d * this.y + matrix.f,
				};
			},
		});
	}
}

function fireMouseEvent(target, type) {
	const event = new MouseEvent(type, { bubbles: true, cancelable: true });
	target.dispatchEvent(event);
}

function waitForTooltipPosition() {
	return new Promise(resolve => requestAnimationFrame(resolve));
}

describe('network graph visualization', () => {
	beforeEach(() => {
		document.body.innerHTML = '<div id="network"></div>';
		hideChartTooltip();
	});

	afterEach(() => {
		clearChartContainer(document.getElementById('network'));
	});

	it('renders links and nodes from source/target columns', () => {
		const container = document.getElementById('network');
		const rows = [
			{ origem: 'A', destino: 'B', peso: 2 },
			{ origem: 'B', destino: 'C', peso: 1 },
			{ origem: 'A', destino: 'C', peso: 3 },
		];

		const result = renderNetworkGraph(container, rows, {
			source: 'origem',
			target: 'destino',
			weight: 'peso',
			showNodeLabels: true,
			edgeColorMode: 'gradient',
		}, renderContext({ source: 'origem', target: 'destino' }));

		expect(result.ok).toBe(true);
		expect(result.nodesCount).toBe(3);
		expect(result.linksCount).toBe(3);
		expect(container.querySelectorAll('line').length).toBe(3);
		expect(container.querySelectorAll('circle').length).toBe(3);
		// Geometry must exist synchronously for a newly materialized SVG export.
		expect(container.querySelector('circle').hasAttribute('cx')).toBe(true);
		expect(container.querySelector('line').hasAttribute('x1')).toBe(true);
		expect(container.querySelectorAll('linearGradient stop').length).toBe(6);
	});

	it('keeps gradient elements and color stops while updating edge positions', () => {
		const container = document.getElementById('network');
		renderNetworkGraph(container, [
			{ source: 'A', target: 'B' },
			{ source: 'B', target: 'C' },
		], {
			source: 'source', target: 'target', edgeColorMode: 'gradient',
			sourceNodeColor: '#123456', targetNodeColor: '#654321',
		}, renderContext({ source: 'source', target: 'target' }));
		const simulation = container.__chive_network_simulation__;
		simulation.stop();
		const gradients = [...container.querySelectorAll('linearGradient')];
		const stops = [...container.querySelectorAll('linearGradient stop')];
		const links = [...container.querySelectorAll('.network-link')];
		expect(gradients).toHaveLength(2);
		expect(stops.map(stop => stop.getAttribute('stop-color'))).toEqual([
			'#123456', '#654321', '#123456', '#654321',
		]);
		const initialX = gradients[0].getAttribute('x1');

		for (let tick = 0; tick < 2; tick++) {
			simulation.tick();
			// Manual D3 ticks do not dispatch the rendering listener.
			simulation.on('tick')();
			const currentGradients = container.querySelectorAll('linearGradient');
			const currentStops = container.querySelectorAll('linearGradient stop');
			expect(currentGradients).toHaveLength(gradients.length);
			expect(currentStops).toHaveLength(stops.length);
			gradients.forEach((gradient, index) => {
				expect(currentGradients[index]).toBe(gradient);
				expect(links[index].getAttribute('stroke')).toBe(`url(#${gradient.id})`);
				for (const coordinate of ['x1', 'y1', 'x2', 'y2']) {
					expect(gradient.getAttribute(coordinate)).toBe(links[index].getAttribute(coordinate));
				}
			});
			stops.forEach((stop, index) => {
				expect(currentStops[index] === stop, 'Redrawing must reuse gradient color stops').toBe(true);
			});
		}
		expect(gradients[0].getAttribute('x1')).not.toBe(initialX);
	});

	it('uses configured source/target labels in the legend', () => {
		const container = document.getElementById('network');
		const rows = [
			{ origem: 'A', destino: 'B' },
			{ origem: 'B', destino: 'C' },
		];

		renderNetworkGraph(container, rows, {
			source: 'origem',
			target: 'destino',
			showLegend: true,
		}, renderContext({ source: 'origem', target: 'destino' }, {
			labels: { source: 'Origem', target: 'Destino' },
		}));

		const legendTexts = Array.from(container.querySelectorAll('.network-legend text'))
			.map(node => node.textContent);
		expect(legendTexts).toContain('Origem');
		expect(legendTexts).toContain('Destino');
		expect(legendTexts).not.toContain('Source');
		expect(legendTexts).not.toContain('Target');
	});

	it('falls back to "Source" / "Target" when labels are absent', () => {
		const container = document.getElementById('network');
		const rows = [
			{ origem: 'A', destino: 'B' },
			{ origem: 'B', destino: 'C' },
		];

		renderNetworkGraph(container, rows, {
			source: 'origem',
			target: 'destino',
			showLegend: true,
		}, renderContext({ source: 'origem', target: 'destino' }));

		const legendTexts = Array.from(container.querySelectorAll('.network-legend text'))
			.map(node => node.textContent);
		expect(legendTexts).toContain('Source');
		expect(legendTexts).toContain('Target');
	});

	it('returns explicit failure when there is no valid source-target data', () => {
		const container = document.getElementById('network');
		const rows = [
			{ origem: '', destino: '' },
			{ origem: null, destino: undefined },
		];

		const result = renderNetworkGraph(container, rows, {
			source: 'origem',
			target: 'destino',
		}, renderContext({ source: 'origem', target: 'destino' }));

		expect(result.ok).toBe(false);
		expect(result.reason).toBe('insufficient-data');
	});

	it('refuses geometry above the automatic link budget without explicit approval', () => {
		const container = document.getElementById('network');
		const stop = vi.spyOn(drawOneLink(container), 'stop');
		const rows = Array.from({ length: 2001 }, () => ({ source: 'A', target: 'B' }));

		const result = renderNetworkGraph(container, rows, {
			source: 'source',
			target: 'target',
		}, renderContext({ source: 'source', target: 'target' }));

		expect(result).toEqual({
			ok: false,
			reason: 'render-budget-exceeded',
			nodesCount: 2,
			linksCount: 2001,
		});
		expect(container.querySelector('svg')).toBeNull();
		expect(stop).toHaveBeenCalledOnce();
		expect(container[CHART_DISPOSE_HOOK]).toBeUndefined();
	});

	it('attempts complete over-budget geometry after explicit approval', () => {
		const container = document.getElementById('network');
		const rows = Array.from({ length: 2001 }, () => ({ source: 'A', target: 'B' }));

		const result = renderNetworkGraph(container, rows, {
			source: 'source',
			target: 'target',
		}, renderContext({ source: 'source', target: 'target' }, {
			allowFullRender: true,
		}));

		expect(result).toMatchObject({ ok: true, nodesCount: 2, linksCount: 2001 });
		expect(container.querySelectorAll('.network-link')).toHaveLength(2001);
	});

	it('pins the tooltip when a node is clicked', () => {
		const container = document.getElementById('network');
		const rows = [
			{ origem: 'A', destino: 'B' },
			{ origem: 'B', destino: 'C' },
		];
		renderNetworkGraph(container, rows, {
			source: 'origem',
			target: 'destino',
		}, renderContext({ source: 'origem', target: 'destino' }));
		stubScreenCTM(container);

		const firstNode = container.querySelector('circle');
		fireMouseEvent(firstNode, 'click');

		const tooltip = document.querySelector('.chart-tooltip');
		expect(tooltip).not.toBeNull();
		expect(tooltip.classList.contains('chart-tooltip--fixado')).toBe(true);
		expect(tooltip.hidden).toBe(false);
	});

	it('unpins and hides the tooltip on background click', () => {
		const container = document.getElementById('network');
		const rows = [
			{ origem: 'A', destino: 'B' },
			{ origem: 'B', destino: 'C' },
		];
		renderNetworkGraph(container, rows, {
			source: 'origem',
			target: 'destino',
		}, renderContext({ source: 'origem', target: 'destino' }));
		stubScreenCTM(container);

		const firstNode = container.querySelector('circle');
		fireMouseEvent(firstNode, 'click');

		const svg = container.querySelector('svg');
		fireMouseEvent(svg, 'click');

		const tooltip = document.querySelector('.chart-tooltip');
		expect(tooltip.classList.contains('chart-tooltip--fixado')).toBe(false);
		expect(tooltip.hidden).toBe(true);
	});

	it('delegates tooltip and click interactions to the SVG root', () => {
		const container = document.getElementById('network');
		renderNetworkGraph(container, [
			{ source: 'A', target: 'B' },
			{ source: 'B', target: 'C' },
		], {
			source: 'source',
			target: 'target',
		}, renderContext({ source: 'source', target: 'target' }));

		const tooltipEventTypes = new Set(['mouseover', 'mousemove', 'mouseout', 'click']);
		const link = container.querySelector('.network-link');
		const node = container.querySelector('.network-node');
		const svg = container.querySelector('svg');

		expect((link.__on || []).some(listener => tooltipEventTypes.has(listener.type))).toBe(false);
		expect((node.__on || []).some(listener => tooltipEventTypes.has(listener.type))).toBe(false);
		expect((svg.__on || [])
			.filter(listener => listener.name === 'chart-interaction')
			.map(listener => listener.type)
			.sort()).toEqual(['click', 'mousemove', 'mouseout', 'mouseover']);
	});

	it('repositions the pinned tooltip when the anchored node moves', async () => {
		const container = document.getElementById('network');
		const rows = [
			{ origem: 'A', destino: 'B' },
			{ origem: 'B', destino: 'C' },
		];
		renderNetworkGraph(container, rows, {
			source: 'origem',
			target: 'destino',
		}, renderContext({ source: 'origem', target: 'destino' }));
		stubScreenCTM(container);

		const firstNode = container.querySelector('circle');
		fireMouseEvent(firstNode, 'click');
		await waitForTooltipPosition();

		const tooltip = document.querySelector('.chart-tooltip');
		const initialLeft = tooltip.style.left;

		// Mutate the underlying datum and call repositionPinnedTooltip via tooltip module
		// d3 isn't on window in this test; use d3-selection's internal __data__ instead
		const directDatum = firstNode.__data__;
		expect(directDatum).toBeTruthy();
		directDatum.x = (Number(directDatum.x) || 0) + 250;
		directDatum.y = (Number(directDatum.y) || 0) + 250;

		const { repositionPinnedTooltip } = await import('../../../../src/charts/shared/tooltip/tooltip.js');
		repositionPinnedTooltip();
		await waitForTooltipPosition();

		expect(tooltip.style.left).not.toBe(initialLeft);
	});

	it('covers invalid args, option fallbacks, custom title, uniform edges, and previous simulation cleanup', () => {
		const container = document.getElementById('network');
		expect(renderNetworkGraph(null, [], {
			source: 'source',
			target: 'target',
		}, renderContext({ source: 'source', target: 'target' })).ok).toBe(false);
		expect(renderNetworkGraph(container, [], {
			source: '',
			target: 'target',
		}, renderContext({ source: '', target: 'target' })).ok).toBe(false);
		expect(renderNetworkGraph(container, [], {
			source: 'source',
			target: '',
		}, renderContext({ source: 'source', target: '' })).ok).toBe(false);

		const stop = vi.spyOn(drawOneLink(container), 'stop');
		const rows = [
			{ source: 'A', target: 'B', weight: -1, group: 'Group 1' },
			{ source: 'B', target: 'C', weight: 'bad', group: '' },
			{ source: 'C', target: 'A', weight: 4, group: 'Group 2' },
		];

		const result = renderNetworkGraph(container, rows, {
			source: 'source',
			target: 'target',
			weight: 'weight',
			group: 'group',
			nodeRadius: 'bad',
			linkOpacity: 'bad',
			chargeStrength: 'bad',
			linkDistance: 'bad',
			zoomScale: 'bad',
			alphaDecay: 99,
			sourceNodeColor: 'bad',
			targetNodeColor: 'bad',
			edgeColorMode: 'uniform',
			customTitle: 'Network Title',
			chartHeight: 999,
			showLegend: false,
			showNodeLabels: false,
		}, renderContext({ source: 'source', target: 'target' }));

		expect(result.ok).toBe(true);
		expect(stop).toHaveBeenCalledOnce();
		expect(container.textContent).toContain('Network Title');
		const title = Array.from(container.querySelectorAll('text'))
			.find(node => node.textContent === 'Network Title');
		expect(title.getAttribute('x')).toBe('0');
		expect(title.getAttribute('y')).toBe('-342');
		expect(container.querySelector('.network-legend')).toBeNull();
		expect(container.querySelector('.network-labels')).toBeNull();
		expect(container.querySelector('line').getAttribute('stroke')).toBe('#7d7d7d');
	});

	it('offers one group of node filter actions, headed by the column, when source and target share it', () => {
		const container = document.getElementById('network');
		const calls = [];
		const rows = [
			{ node: 'A' },
			{ node: 'B' },
			{ node: 'A' },
		];

		const result = renderNetworkGraph(container, rows, {
			source: 'node',
			target: 'node',
		}, renderContext({ source: 'node', target: 'node' }, {
			filterCallbacks: {
				onAddToGlobalFilter: (column, token) => calls.push([column, token]),
			},
		}));
		expect(result.ok).toBe(true);
		stubScreenCTM(container);

		container.querySelector('circle').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

		expect(Array.from(document.querySelectorAll('.chart-tooltip__action-set-label')).map(heading => heading.textContent))
			.toEqual(['node']);
		document.querySelector('.chart-tooltip__action').click();
		expect(calls).toEqual([['node', 'v:A']]);
	});

	it('offers node filter actions for the source and the target column under their headings', () => {
		const container = document.getElementById('network');
		const calls = [];
		const rows = [
			{ source: 'A', target: 'B' },
			{ source: 'B', target: 'C' },
		];

		const result = renderNetworkGraph(container, rows, {
			source: 'source',
			target: 'target',
		}, renderContext({ source: 'source', target: 'target' }, {
			filterCallbacks: {
				onAddToGlobalFilter: (column, token) => calls.push([column, token]),
			},
		}));
		expect(result.ok).toBe(true);
		stubScreenCTM(container);

		container.querySelector('circle').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

		expect(Array.from(document.querySelectorAll('.chart-tooltip__action-set-label')).map(heading => heading.textContent))
			.toEqual(['Filter source (source)', 'Filter target (target)']);
		document.querySelectorAll('.chart-tooltip__action').forEach(button => button.click());
		expect(calls).toEqual([['source', 'v:A'], ['target', 'v:A']]);
	});

	it('covers link and node hover branches while a tooltip is pinned', () => {
		const container = document.getElementById('network');
		renderNetworkGraph(container, [
			{ source: 'A', target: 'B', weight: 2 },
			{ source: 'B', target: 'C', weight: 3 },
		], {
			source: 'source',
			target: 'target',
			weight: 'weight',
		}, renderContext({ source: 'source', target: 'target' }));
		stubScreenCTM(container);

		const link = container.querySelector('line');
		link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, pageX: 1, pageY: 2 }));
		expect(document.querySelector('.chart-tooltip').hidden).toBe(false);
		link.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, pageX: 3, pageY: 4 }));
		link.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));

		const node = container.querySelector('circle');
		node.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, pageX: 1, pageY: 2 }));
		node.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, pageX: 3, pageY: 4 }));
		node.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
		node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
		node.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, pageX: 5, pageY: 6 }));
		node.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, pageX: 7, pageY: 8 }));
		node.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
		node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
		expect(document.querySelector('.chart-tooltip').hidden).toBe(true);
	});
});
