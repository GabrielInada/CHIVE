import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { chartModes } from './chartResults.mjs';
import { runMatchedSeries } from './results.mjs';

const workloads = JSON.parse(readFileSync(new URL('./datagen/workloads.json', import.meta.url), 'utf8'));

// Each pair changes one property at the same row count (ADR-002).
const pairs = {
	categories: [10, 100, 1000].flatMap(count => {
		const uniform = `categories-${count}-uniform`;
		return [[uniform, 'core'], [`categories-${count}-zipf`, uniform]];
	}),
	graph: [
		['graph-50-power-law', 'core'],
		['graph-500-uniform', 'core'],
		['graph-500-power-law', 'graph-500-uniform'],
	],
	order: [['x-shuffled', 'x-sorted']],
	distribution: [['lognormal', 'core'], ['pareto', 'core'], ['gaussian-clusters', 'core']],
	geometry: [['duplicate-points', 'core'], ['collinear', 'core'], ['constant-z', 'core']],
	missing: [['missing-10', 'core']],
	width: [['wide-50', 'core']],
	textLength: [['long-text', 'core']],
};

function properties({ chart, operation }) {
	if (operation === 'filter') return workloads.operations.filter;
	if (!chart) return workloads.operations.ingest;
	return workloads.charts[chart] ?? [];
}

export function selectComparisons(value, targets) {
	const requested = new Set(value.split(',').map(name => name === 'x-sorted' ? 'x-shuffled' : name));
	const selected = [];
	for (const [property, comparisons] of Object.entries(pairs)) {
		const affected = targets.filter(target => properties(target).includes(property));
		const category = property === 'categories' && value === 'categories';
		for (const [dataset, control] of comparisons) {
			if (value !== 'all' && !category && !requested.has(dataset)) continue;
			if (!affected.length && value !== 'all') {
				throw new Error(`No matching workload for dataset ${dataset}. Check --charts and --interactions.`);
			}
			if (affected.length) selected.push({ dataset, control, property, targets: affected });
			requested.delete(dataset);
		}
	}
	if (value !== 'all' && value !== 'categories' && requested.size) {
		throw new Error(`Unknown dataset "${[...requested][0]}". Use core, all, categories or a list of variation names.`);
	}
	if (!selected.length) throw new Error('No matching workload for the selected datasets');
	return selected;
}

/** A control can serve several comparisons of the same operation and chart. */
function groupTargets(comparisons) {
	const groups = new Map();
	for (const { dataset, control, sizes, targets } of comparisons) {
		for (const target of targets) {
			const key = `${target.chart}/${target.operation}`;
			if (!groups.has(key)) groups.set(key, { target, datasets: new Map() });
			const { datasets } = groups.get(key);
			for (const name of [control, dataset]) {
				if (!datasets.has(name)) datasets.set(name, new Set());
				for (const rows of sizes) datasets.get(name).add(rows);
			}
		}
	}
	return groups.values();
}

export async function runComparisons({ inputs, comparisons }, measure, plan) {
	const cases = [];
	for (const { target, datasets } of groupTargets(comparisons)) {
		const series = [];
		const variants = target.chart ? chartModes(target.chart).map(mode => ({ ...target, mode })) : [target];
		for (const [dataset, sizes] of datasets) {
			const files = inputs[dataset].files.filter(file => sizes.has(file.rows));
			for (const variant of variants) series.push({ variant: { ...variant, dataset }, files });
		}
		cases.push(...await runMatchedSeries(series, measure, plan));
	}
	return cases;
}

/** Never substitute a different size, mode or CPU rate when a series stopped early. */
export function compareTrials(comparisons, summaries) {
	const differences = [];
	const groups = Map.groupBy(summaries, item =>
		`${item.operation}/${item.chart}/${item.mode}/${item.rate}/${item.rows}`);
	for (const group of groups.values()) {
		const { operation, chart, mode, rate, rows, metric } = group[0];
		const byDataset = new Map(group.map(item => [item.dataset, item]));
		const sameTarget = target => target.operation === operation && target.chart === chart;
		for (const { dataset, control, sizes, targets } of comparisons) {
			if (!sizes.includes(rows) || !targets.some(sameTarget)) continue;
			const metrics = operation === 'color' ? [metric, 'maxPreviewGapMs'] : [metric];
			for (const name of metrics) {
				const median = item => item?.complete && item.metrics[name]?.count === item.completed
					? item.metrics[name].median : null;
				const controlMs = median(byDataset.get(control));
				const variationMs = median(byDataset.get(dataset));
				const differenceMs = controlMs === null || variationMs === null ? null : variationMs - controlMs;
				differences.push({
					dataset, control, operation, chart, mode, rate, rows, metric: name, controlMs, variationMs, differenceMs,
				});
			}
		}
	}
	return differences;
}
