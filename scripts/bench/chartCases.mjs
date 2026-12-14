import { SUPPORTED_WORKSPACE_CHART_TYPES } from '../../src/charts/registries/workspace.js';

// ADR-001 fixes the columns before activation. Keep all other chart defaults.
const category = { category: 'category', measureMode: 'sum', valueColumn: 'value', topN: 0 };
const xyz = { x: 'x', y: 'y', z: 'z' };
export const CORE_BINDINGS = {
	bar: category,
	line: { x: 'x', y: 'y', sortX: true, aggregateMode: 'none' },
	scatter: {
		x: 'x', y: 'y', sizeMode: 'numeric', sizeField: 'value',
		colorMode: 'category', colorField: 'category', colorFieldType: 'category',
	},
	scatter3d: xyz,
	pie: category,
	bubble: { ...category, nestingMode: 'grouped', nestingColumns: ['group'] },
	network: { source: 'source', target: 'target', weight: 'value', group: null },
	treemap: category,
	tin: xyz,
};

export function selectCharts(value) {
	const charts = value === 'all' ? SUPPORTED_WORKSPACE_CHART_TYPES : [...new Set(value.split(','))];
	for (const chart of charts) {
		if (!SUPPORTED_WORKSPACE_CHART_TYPES.includes(chart) || !Object.hasOwn(CORE_BINDINGS, chart)) {
			throw new Error(`Unsupported benchmark chart "${chart}". Use all or ${SUPPORTED_WORKSPACE_CHART_TYPES.join(',')}`);
		}
	}
	return charts;
}
