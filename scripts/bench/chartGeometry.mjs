import { isDeepStrictEqual } from 'node:util';
import { getRenderLimits } from '../../src/charts/shared/renderBudget.js';
import { resolveSurfaceDepth } from '../../src/charts/tin/math.js';
import { NETWORK_GRAPH } from '../../src/config/charts/definitions/network.js';
import { SCATTER_PLOT } from '../../src/config/charts/definitions/scatter.js';
import { SCATTER3D_CHART } from '../../src/config/charts/definitions/scatter3d.js';
import { DEFAULT_TIN_COLOR_RENDERING } from '../../src/config/settings.js';
import { CORE_BINDINGS } from './chartCases.mjs';

// Evaluated in the page after reading memory. Avoid serializing the SVG or dataset.
export function readGeometry(root, chart, trial, t) {
	const count = selector => root.querySelectorAll(selector).length;
	const bound = selector => Array.from(root.querySelectorAll(selector)).filter(mark => mark.__data__ !== undefined).length;
	switch (chart) {
		case 'bar':
		case 'treemap': return { categories: bound('svg rect') };
		case 'pie': return { categories: bound('svg path') };
		case 'bubble': return { categories: count('.bubble-node circle'), groups: count('.bubble-parent') };
		case 'line': {
			const path = root.querySelector('.line-path-main').getAttribute('d');
			return { points: path.match(/[ML]/g)?.length ?? 0 };
		}
		case 'scatter':
		case 'scatter3d': {
			const valid = trial.file.rows;
			const is3d = chart === 'scatter3d';
			let drawn;
			if (is3d) {
				const label = root.querySelector('.chart-canvas-3d').getAttribute('aria-label');
				const { x, y, z } = trial.observation.config;
				const [prefix, suffix] = t('chive-chart-scatter3d-aria-label', x, y, z, '#').split('#');
				drawn = Number(label.slice(prefix.length, label.length - suffix.length));
				if (label !== prefix + drawn + suffix) throw new Error('Missing 3D scatter point count');
			} else {
				drawn = count('.scatter-point');
			}
			const notice = root.querySelector(is3d ? '.chart-sampling-notice' : '.chart-render-budget-notice span');
			if (notice && notice.textContent !== t(`chive-chart-${chart}-sampling-notice`, String(drawn), String(valid))) {
				throw new Error('Unexpected scatter sampling notice');
			}
			return { valid, drawn, sampled: Boolean(notice) };
		}
		case 'network': {
			const notice = root.querySelector('.chart-render-budget-notice--blocked span');
			if (notice) {
				const { nodes, links } = trial.file.profile.graph;
				const { maxNodes, maxLinks } = trial.networkLimits;
				if (notice.textContent !== t('chive-chart-network-budget-notice', ...[nodes, links, maxNodes, maxLinks].map(String))) {
					throw new Error('Unexpected network budget notice');
				}
				return { nodes, links, drawn: false };
			}
			return { nodes: count('.network-node'), links: count('.network-link'), drawn: true };
		}
		case 'tin': {
			// For a connected planar mesh the bounded faces equal edges - vertices + 1.
			// Each color path contains one closed subpath per rendered leaf.
			// Coincident rows each have a marker but share a vertex in the mesh.
			const markers = root.querySelectorAll('.tin-points circle');
			const points = markers.length;
			const positions = new Set();
			for (const marker of markers) positions.add(`${marker.getAttribute('cx')},${marker.getAttribute('cy')}`);
			const vertices = positions.size;
			const triangles = root.querySelector('.tin-edges').childElementCount - vertices + 1;
			let leaves = 0;
			for (const path of root.querySelectorAll('.tin-triangles path')) {
				leaves += path.getAttribute('d').match(/M/g)?.length ?? 0;
			}
			const { config, colorMode } = trial.observation;
			const effectiveDepth = Math.log2(leaves / triangles) / 2;
			return { points, vertices, triangles, leaves, requestedDepth: config.subdivisionDepth, effectiveDepth, colorMode };
		}
		default: throw new Error(`No geometry check for ${chart}`);
	}
}

export function validateChart({ chart, mode, file, observation }, geometry) {
	const { config, limits, prompt } = observation;
	const expectedLimits = getRenderLimits();
	if (mode === 'full') expectedLimits[chart] = false;
	if (!isDeepStrictEqual(limits, expectedLimits)) throw new Error('Unexpected rendering limits');
	for (const [name, value] of Object.entries({ ...CORE_BINDINGS[chart], enabled: true })) {
		if (!isDeepStrictEqual(config[name], value)) throw new Error(`Unexpected ${chart} setting: ${name}`);
	}

	const { rows, profile } = file;
	switch (chart) {
		case 'scatter':
		case 'scatter3d': {
			const { maxPoints } = chart === 'scatter' ? SCATTER_PLOT : SCATTER3D_CHART;
			const sampled = mode === 'automatic' && rows > maxPoints;
			const { valid, drawn } = geometry;
			if (valid !== rows || sampled !== geometry.sampled || !Number.isInteger(drawn) || drawn <= 0
				|| (sampled ? drawn > maxPoints : drawn !== rows)) {
				throw new Error(`Unexpected ${chart} points`);
			}
			break;
		}
		case 'network': {
			const { nodes, links } = profile.graph;
			const blocked = mode === 'automatic' && (nodes > NETWORK_GRAPH.maxNodes || links > NETWORK_GRAPH.maxLinks);
			if (prompt !== blocked || geometry.drawn !== !blocked || geometry.nodes !== nodes || geometry.links !== links) {
				throw new Error('Unexpected network geometry or prompt');
			}
			break;
		}
		case 'tin': {
			const { triangles, points, leaves, requestedDepth, effectiveDepth, colorMode } = geometry;
			const { min, max } = profile.columns.z;
			const depth = resolveSurfaceDepth({
				requestedDepth, fillMode: config.fillMode, zMin: min, zMax: max, triangleCount: triangles, allowFullRender: mode === 'full',
			});
			if (points !== rows || triangles < 1 || requestedDepth !== config.subdivisionDepth || effectiveDepth !== depth
				|| leaves !== triangles * 4 ** depth || colorMode !== DEFAULT_TIN_COLOR_RENDERING) {
				throw new Error('Unexpected TIN mesh or color mode');
			}
			break;
		}
		case 'line':
			if (geometry.points !== rows) throw new Error('Missing line points');
			break;
		default:
			if (geometry.categories !== profile.columns.category.distinct) throw new Error('Missing categories');
			if (chart === 'bubble' && geometry.groups !== profile.columns.group.distinct) throw new Error('Missing bubble groups');
	}
}
