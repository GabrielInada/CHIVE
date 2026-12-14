// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { CHART_DEFINITIONS } from '../../../src/config/charts/definitions.js';
import { getRenderLimits } from '../../../src/charts/shared/renderBudget.js';
import { CORE_BINDINGS } from '../../../scripts/bench/chartCases.mjs';
import { readGeometry, validateChart } from '../../../scripts/bench/chartGeometry.mjs';

function fixture(chart, mode = 'automatic', rows = 100) {
	const config = { ...CHART_DEFINITIONS[chart].createDefaultConfig(), ...CORE_BINDINGS[chart], enabled: true };
	const limits = getRenderLimits();
	if (mode === 'full') limits[chart] = false;
	const file = { rows, profile: {
		columns: { category: { distinct: 40 }, group: { distinct: 5 }, z: { min: 2, max: 9 } },
		graph: { nodes: 50, links: rows },
	} };
	const observation = { config, limits, prompt: false };
	return { chart, mode, file, observation };
}

function container(markup) {
	const node = document.createElement('div');
	node.innerHTML = markup;
	return node;
}

describe('benchmark geometry', () => {
	it('counts categories with bound data, excluding background rectangles', () => {
		const root = container('<svg><rect/><rect/><rect/></svg>');
		root.querySelector('rect').__data__ = { value: 50 };
		expect(readGeometry(root, 'bar')).toEqual({ categories: 1 });
		const trial = fixture('bar');
		expect(() => validateChart(trial, { categories: 10 })).toThrow(/categories/);
		expect(() => validateChart(trial, { categories: 40 })).not.toThrow();
	});

	it('requires all groups on bubble and data points on the sorted line', () => {
		const bubble = fixture('bubble');
		expect(() => validateChart(bubble, { categories: 40, groups: 0 })).toThrow(/groups/);
		const root = container('<svg><path class="line-path-main" d="M0,0L20,30L60,70"/></svg>');
		expect(readGeometry(root, 'line')).toEqual({ points: 3 });
		expect(() => validateChart(fixture('line'), { points: 99 })).toThrow(/points/);
	});

	it('rejects wrong bindings, inactive charts and additional limit changes', () => {
		const trial = fixture('network', 'full');
		const graph = { nodes: 50, links: 100, drawn: true };
		expect(() => validateChart(trial, graph)).not.toThrow();
		trial.observation.config.source = 'category';
		expect(() => validateChart(trial, graph)).toThrow(/source/);
		trial.observation.config.source = 'source';
		trial.observation.config.enabled = false;
		expect(() => validateChart(trial, graph)).toThrow(/enabled/);
		trial.observation.config.enabled = true;
		trial.observation.limits.scatter = false;
		expect(() => validateChart(trial, graph)).toThrow(/limits/);
	});

	it('accepts a prompt only when automatic rendering exceeds the network budget', () => {
		const trial = fixture('network', 'automatic', 3000);
		trial.observation.prompt = true;
		const prompt = { nodes: 50, links: 3000, drawn: false };
		expect(() => validateChart(trial, prompt)).not.toThrow();
		expect(() => validateChart(trial, { ...prompt, links: 2000 })).toThrow(/network/);
		expect(() => validateChart(fixture('network', 'full', 3000), prompt)).toThrow(/network/);
		expect(() => validateChart(fixture('network'), { ...prompt, links: 100 })).toThrow(/network/);
	});

	it('checks the counts in the network prompt against the verified input', () => {
		const root = container('<div class="chart-render-budget-notice--blocked"><span>50,3000,1000,2000</span></div>');
		const trial = fixture('network', 'automatic', 3000);
		trial.networkLimits = { maxNodes: 1000, maxLinks: 2000 };
		const t = (_key, ...counts) => counts.join(',');
		expect(readGeometry(root, 'network', trial, t)).toEqual({ nodes: 50, links: 3000, drawn: false });
		root.querySelector('span').textContent = '50,2999,1000,2000';
		expect(() => readGeometry(root, 'network', trial, t)).toThrow(/notice/);
	});

	it.each([['scatter', 5000], ['scatter3d', 50000]])('checks the actual %s sample without assuming the limit is filled', (chart, limit) => {
		const valid = limit + 1;
		const sample = { valid, drawn: limit - 2, sampled: true };
		const automatic = fixture(chart, 'automatic', valid);
		expect(() => validateChart(automatic, sample)).not.toThrow();
		expect(() => validateChart(automatic, { ...sample, drawn: valid })).toThrow(/points/);
		const full = fixture(chart, 'full', valid);
		expect(() => validateChart(full, sample)).toThrow(/points/);
		expect(() => validateChart(full, { valid, drawn: valid, sampled: false })).not.toThrow();
	});

	it('reads the point count from the localized 3D canvas and checks its sample notice', () => {
		const root = container('<canvas class="chart-canvas-3d" aria-label="3D scatter with 49998 dots"></canvas><div class="chart-sampling-notice">49998 of 60000</div>');
		const t = (key, ...args) => key.endsWith('aria-label') ? `3D scatter with ${args[3]} dots` : args.join(' of ');
		const trial = fixture('scatter3d', 'automatic', 60000);
		expect(readGeometry(root, 'scatter3d', trial, t)).toEqual({ valid: 60000, drawn: 49998, sampled: true });
		root.querySelector('div').textContent = '50000 of 60000';
		expect(() => readGeometry(root, 'scatter3d', trial, t)).toThrow(/notice/);
	});

	it('counts TIN subpaths across color buckets and verifies the requested subdivision depth', () => {
		const trial = fixture('tin', 'automatic', 3);
		trial.observation.config.subdivisionDepth = 1;
		trial.observation.colorMode = 'optimized';
		const root = container(`<svg>
			<g class="tin-edges"><line/><line/><line/></g>
			<g class="tin-points"><circle cx="0" cy="0"/><circle cx="1" cy="0"/><circle cx="0" cy="1"/></g>
			<g class="tin-triangles"><path d="M1ZM2Z"/><path d="M3ZM4Z"/></g>
		</svg>`);
		const mesh = readGeometry(root, 'tin', trial);
		expect(mesh).toMatchObject({ triangles: 1, leaves: 4, requestedDepth: 1, effectiveDepth: 1, colorMode: 'optimized' });
		expect(() => validateChart(trial, mesh)).not.toThrow();
		expect(() => validateChart(trial, { ...mesh, leaves: 3 })).toThrow(/TIN/);
	});

	it('counts duplicate TIN markers separately from distinct mesh vertices on a flat surface', () => {
		const trial = fixture('tin', 'automatic', 4);
		trial.observation.colorMode = 'optimized';
		trial.file.profile.columns.z = { min: 500, max: 500 };
		const root = container(`<svg>
			<g class="tin-edges"><line/><line/><line/></g>
			<g class="tin-points">
				<circle cx="1" cy="2"/><circle cx="3" cy="2"/><circle cx="1" cy="3"/><circle cx="1" cy="3"/>
			</g>
			<g class="tin-triangles"><path d="M1Z"/></g>
		</svg>`);
		const mesh = readGeometry(root, 'tin', trial);
		expect(mesh).toMatchObject({ points: 4, vertices: 3, triangles: 1, leaves: 1, effectiveDepth: 0 });
		expect(() => validateChart(trial, mesh)).not.toThrow();
		expect(() => validateChart(trial, { ...mesh, points: 3 })).toThrow(/TIN/);
	});

	it('accepts reduced TIN detail only when the setting allows it', () => {
		const mesh = { points: 3000, triangles: 5974, leaves: 95584, requestedDepth: 3, effectiveDepth: 2, colorMode: 'optimized' };
		expect(() => validateChart(fixture('tin', 'automatic', 3000), mesh)).not.toThrow();
		expect(() => validateChart(fixture('tin', 'full', 3000), mesh)).toThrow(/TIN/);
	});
});
