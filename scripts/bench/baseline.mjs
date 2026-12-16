import { isDeepStrictEqual } from 'node:util';
import { collectInputs, machineProfile } from './baselineInputs.mjs';
import { selectCharts } from './chartCases.mjs';
import { chartModes } from './chartResults.mjs';
import { compareTrials, selectComparisons } from './comparisons.mjs';
import { selectInteractions } from './interactionResults.mjs';
import { CPU_RATES } from './results.mjs';
import { analyzeTrials, completedTrial, distribution, METRICS, seriesKey, trialPlan } from './trials.mjs';

const interactionTargets = selectInteractions('all');
const charts = selectCharts('all');
const stopped = item => item.error || item.stopReason;
const sizeKey = item => `${seriesKey(item)}/${item.rows}`;

function recordSettings(settings, item) {
	const { chart, mode, operation } = item;
	if (!chart || chart === 'preview' || item.error) return;
	const { config, limits } = (operation ? item.setup : item)?.observation ?? {};
	if (!config || !limits) throw new Error(`Missing ${chart} settings`);
	const entry = settings[chart] ??= { config, limits: {} };
	entry.limits[mode] ??= limits;
	if (!isDeepStrictEqual(config, entry.config) || !isDeepStrictEqual(limits, entry.limits[mode])) {
		throw new Error(`Conflicting ${chart} settings`);
	}
}

function checkSeries(item, series) {
	const { chart, operation, rate, mode } = item;
	const valid = operation
		? interactionTargets.some(target => target.chart === chart && target.operation === operation)
		: chart === undefined || charts.includes(chart);
	const modes = chart ? chartModes(chart) : [undefined];
	if (!valid || !modes.includes(mode) || !CPU_RATES.includes(rate)) throw new Error('Unknown benchmark workload, mode or CPU profile');
	for (const expected of modes) {
		for (const profile of CPU_RATES) {
			if (!series.has(seriesKey({ ...item, mode: expected, rate: profile }))) {
				throw new Error('Missing rendering mode or CPU profile');
			}
		}
	}
}

const workload = ({ dataset, chart, operation }) => JSON.stringify([dataset, chart, operation]);

function comparisonSizes(comparisons) {
	const sizes = new Map();
	for (const pair of comparisons) {
		const { dataset, control, property, targets } = pair;
		const [expected] = selectComparisons(dataset, targets);
		if (!isDeepStrictEqual(expected, { dataset, control, property, targets })) throw new Error('Invalid dataset comparison');
		for (const target of targets) {
			for (const name of [dataset, control]) {
				const key = workload({ ...target, dataset: name });
				if (!sizes.has(key)) sizes.set(key, new Set());
				for (const rows of pair.sizes) sizes.get(key).add(rows);
			}
		}
	}
	return sizes;
}

function validateRun({ cases, policy, inputs, comparisons }, settings) {
	if (!cases?.length) throw new Error('Empty benchmark report');
	if (![5, 10].includes(policy?.trials)) throw new Error('Use --trials 5 or 10 for a baseline');
	if (!isDeepStrictEqual(policy, trialPlan(String(policy.trials)))) throw new Error('Unexpected trial policy');
	if (cases.some(item => item.previewMs !== undefined)) throw new Error('Preview experiments cannot establish baseline capacity');
	const series = Map.groupBy(cases, seriesKey);
	const matched = comparisons && comparisonSizes(comparisons);
	const seen = new Set();
	for (const attempts of series.values()) {
		const first = attempts[0];
		checkSeries(first, series);
		const key = workload(first);
		seen.add(key);
		const manifest = matched ? inputs[first.dataset] : inputs;
		const sizes = matched ? matched.get(key) : new Set(inputs.files.map(file => file.rows));
		if (!manifest || !sizes || (!matched && first.dataset !== undefined)) throw new Error('Unexpected dataset or comparison');
		const measured = new Set();
		for (const item of attempts) {
			const file = manifest.files.find(file => file.rows === item.rows);
			if (!file || !sizes.has(item.rows) || file.sha256 !== item.sha256) throw new Error('Unmatched input size or hash');
			for (const metric of METRICS) {
				const value = item[metric];
				if (value === null || value === undefined) continue;
				if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid ${metric} at ${item.rows} rows`);
			}
			measured.add(item.rows);
			recordSettings(settings, item);
		}
		const stop = attempts.find(stopped);
		for (const size of sizes) {
			if (!measured.has(size) && (!stop || size <= stop.rows)) throw new Error(`Missing trials at ${size} rows`);
		}
	}
	if (matched && seen.size !== matched.size) throw new Error('Missing side of a dataset comparison');
}

function order(a, b) {
	const left = seriesKey(a);
	const right = seriesKey(b);
	if (left !== right) return left < right ? -1 : 1;
	return a.rows - b.rows || (a.trial ?? 0) - (b.trial ?? 0);
}

// Raw failures can include local file paths. Keep the attempt and a public category.
function stopInfo(item) {
	const reason = stopped(item);
	if (!reason) return undefined;
	const known = ['CSV load exceeded 10 s', 'Auto-save exceeded 10 s', 'Chart exceeded 10 s', 'Interaction exceeded 10 s'];
	return { trial: item.trial, reason: known.includes(reason) ? reason : 'error' };
}

function stepTimings(attempts) {
	// A filter can run inside a render. Sum only repeated calls to the same step within a trial.
	const steps = {};
	for (const name of ['ingest', 'persist', 'filter', 'render']) {
		const totals = attempts.map(item => {
			const calls = item.observation?.measures?.filter(entry => entry.name === `chive:${name}`);
			if (!calls?.length) return null;
			return calls.reduce((sum, entry) => sum + entry.duration, 0);
		});
		const stats = distribution(totals);
		if (stats) steps[name] = stats;
	}
	return steps;
}

function summarizeRuns(reports, policy) {
	const dates = new Map();
	const cases = [];
	for (const report of reports) {
		for (const [key, batch] of Map.groupBy(report.cases, sizeKey)) {
			if (dates.has(key)) throw new Error(`Duplicate measurement for ${key}`);
			dates.set(key, report.machine.date);
			cases.push(...batch);
		}
	}
	cases.sort(order);
	const batches = Map.groupBy(cases, sizeKey);
	const { summaries, capacity } = analyzeTrials(cases, policy);
	const ended = new Set();
	for (const item of summaries) {
		const key = sizeKey(item);
		const series = seriesKey(item);
		const batch = batches.get(key);
		if (ended.has(series) || batch.slice(0, -1).some(stopped)) throw new Error(`Trials after stop for ${key}`);
		const stop = stopInfo(batch.at(-1));
		if (batch.some((trial, i) => trial.trial !== i) || (!stop && batch.length !== policy.trials + policy.warmups)) {
			throw new Error(`Incomplete or invalid trials for ${key}`);
		}
		if (stop) {
			ended.add(series);
			item.stop = stop;
		}
		item.date = dates.get(key);
		const completed = batch.filter(trial => completedTrial(trial, item.metric));
		item.stepsMs = stepTimings(completed);
		const idle = distribution(completed.map(trial => trial.observation?.idleFrameHz));
		if (idle) item.metrics.idleFrameHz = idle;
	}
	return { capacity, summaries };
}

function phaseResults(reports) {
	const { policy } = reports[0];
	const core = summarizeRuns(reports.filter(report => !report.comparisons), policy);
	const comparisons = [];
	const compared = new Set();
	// Each variation has its own control measured in the same run, even when its name is "core".
	for (const report of reports.filter(report => report.comparisons)) {
		const { summaries } = summarizeRuns([report], policy);
		const differences = compareTrials(report.comparisons, summaries);
		for (const item of differences) {
			const key = `${sizeKey(item)}/${item.metric}`;
			if (compared.has(key)) throw new Error(`Duplicate comparison for ${key}`);
			compared.add(key);
		}
		comparisons.push({ summaries, differences });
	}
	comparisons.sort((a, b) => order(a.differences[0], b.differences[0]));
	return { policy, ...core, comparisons };
}

// A failed warm-up can change which mode first supplies settings.
function orderedSettings(settings) {
	return Object.fromEntries(Object.keys(settings).sort().map(chart => {
		const { config, limits } = settings[chart];
		const modes = Object.keys(limits).sort().map(mode => [mode, limits[mode]]);
		return [chart, { config, limits: Object.fromEntries(modes) }];
	}));
}

// A rerun of one chart would duplicate its sizes in the earlier report. Dropping that
// chart from the earlier report is recorded by the run's start date, never its path.
function applyExclusions(reports, exclusions) {
	const named = new Set();
	const recorded = exclusions.map(({ report, chart }) => {
		const run = reports[report];
		if (!run) throw new Error('An exclusion must name a supplied report');
		if (!charts.includes(chart)) throw new Error(`Unknown chart "${chart}" in an exclusion`);
		if (named.has(`${report}/${chart}`)) throw new Error(`Repeated exclusion of ${chart}`);
		named.add(`${report}/${chart}`);
		if (!run.cases?.some(item => item.chart === chart)) throw new Error(`No ${chart} measurements in the excluded report`);
		return { chart, date: run.machine?.date ?? '' };
	});
	const kept = reports.map((run, index) => {
		const dropped = exclusions.filter(item => item.report === index).map(item => item.chart);
		return dropped.length ? { ...run, cases: run.cases.filter(item => !dropped.includes(item.chart)) } : run;
	});
	recorded.sort((a, b) => a.date.localeCompare(b.date) || a.chart.localeCompare(b.chart));
	return { kept, recorded };
}

/**
 * @param {object[]} supplied Benchmark reports from one commit and machine.
 * @param {{ exclusions?: { report: number, chart: string }[] }} [options] Charts to drop from the report at each index.
 */
export function buildBaseline(supplied, { exclusions = [] } = {}) {
	if (!supplied.length) throw new Error('Provide at least one benchmark report');
	const { kept: reports, recorded } = applyExclusions(supplied, exclusions);
	const machine = machineProfile(reports[0].machine);
	const settings = {};
	const inputs = collectInputs(reports);
	for (const report of reports) {
		if (!isDeepStrictEqual(machine, machineProfile(report.machine))) {
			throw new Error('Reports must share a commit and machine profile');
		}
		validateRun(report, settings);
	}
	const result = { schemaVersion: 1, machine, inputs, settings: orderedSettings(settings) };
	if (recorded.length) result.exclusions = recorded;
	for (const [name, trials] of [['screening', 5], ['confirmation', 10]]) {
		const runs = reports.filter(report => report.policy.trials === trials);
		if (runs.length) result[name] = phaseResults(runs);
	}
	return result;
}
