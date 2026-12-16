/** Paired rounds of two checkouts. See docs/decisions/005-paired-performance-claims.md. */
import { CPU_RATES, measureTrial } from './results.mjs';
import { workloadLabel } from './trialReport.mjs';
import { distribution, METRICS, seriesFields, seriesKey, stepTotal, targetFor } from './trials.mjs';

export const ARMS = ['base', 'head'];
export const THRESHOLD_FLOOR = 0.05;
const STEP_METRICS = { renderStepMs: 'render', filterStepMs: 'filter' };
export const PAIRED_METRICS = [...METRICS.filter(name => name.endsWith('Ms')), ...Object.keys(STEP_METRICS)];

/** A claim needs `required` of `rounds` ratios beyond the threshold. Five rounds can only screen. */
export function pairedPlan(value = '10') {
	switch (value) {
		case '5': return { rounds: 5, required: 5, warmups: 1 };
		case '10': return { rounds: 10, required: 9, warmups: 1 };
		case '20': return { rounds: 20, required: 16, warmups: 1 };
		default: throw new Error('Expected --rounds 5, 10 or 20');
	}
}

/** Random order in which each arm goes first in half of the rounds. */
export function roundOrders(rounds, random = Math.random) {
	const half = rounds / 2;
	const baseFirst = Number.isInteger(half) ? half : random() < 0.5 ? Math.floor(half) : Math.ceil(half);
	const firsts = Array.from({ length: rounds }, (_, index) => index < baseFirst);
	for (let index = firsts.length - 1; index > 0; index--) {
		const other = Math.floor(random() * (index + 1));
		[firsts[index], firsts[other]] = [firsts[other], firsts[index]];
	}
	return firsts.map(first => first ? ARMS : [...ARMS].reverse());
}

/** Run one case at a time: a warm-up per arm, then the rounds. A failure stops that case at larger sizes too. */
export async function runPaired(series, measure, plan, random = Math.random) {
	const entries = series.flatMap(({ files, variant }) => files.map(file => ({ file, variant })));
	const sizes = [...new Set(entries.map(entry => entry.file.rows))].sort((a, b) => a - b);
	const cases = [];
	for (const rate of CPU_RATES) {
		const stopped = new Set();
		for (const rows of sizes) {
			for (const { file, variant } of entries.filter(entry => entry.file.rows === rows && !stopped.has(entry.variant))) {
				const schedule = [ARMS.map(arm => [arm, 0]), ...roundOrders(plan.rounds, random)
					.map((order, index) => order.map(arm => [arm, index + 1]))].flat();
				for (const [arm, round] of schedule) {
					const result = await measureTrial(file, rate, { ...variant, arm }, round, measure);
					cases.push(result);
					if (result.error || result.stopReason) {
						stopped.add(variant);
						break;
					}
				}
			}
		}
	}
	return cases;
}

export function metricValue(item, metric) {
	if (item.error || Number.isFinite(item.promptMs)) return null;
	return STEP_METRICS[metric] ? stepTotal(item, STEP_METRICS[metric]) : item[metric];
}

export const calibrationKey = (item, metric) => `${seriesKey(item)}/${item.rows}/${metric}`;

function decide(interval, threshold, rounds) {
	if (!interval) return 'incomplete';
	const strength = rounds < 10 ? 'promising' : 'proven';
	if (interval[1] < 1 - threshold) return `${strength} improvement`;
	if (interval[0] > 1 + threshold) return `${strength} regression`;
	return 'no proven change';
}

/**
 * Ratio = head / base within each round. The interval runs between the order
 * statistics the decision uses, so a proven improvement has its upper end below 1 - t.
 * @param {Map<string, number>} [thresholds] A/A excursions by calibrationKey.
 */
export function analyzePaired(cases, plan, { metric, thresholds } = {}) {
	const comparisons = [];
	const { rounds, required } = plan;
	for (const batch of Map.groupBy(cases, item => `${seriesKey(item)}/${item.rows}`).values()) {
		const first = batch[0];
		const name = metric ?? targetFor(first).metric;
		const values = { base: [], head: [] };
		const ratios = [];
		for (const round of Map.groupBy(batch.filter(item => item.trial > 0), item => item.trial).values()) {
			const [base, head] = ARMS.map(arm => metricValue(round.find(item => item.arm === arm) ?? {}, name));
			if (!Number.isFinite(base) || !Number.isFinite(head) || base <= 0) continue;
			values.base.push(base);
			values.head.push(head);
			ratios.push(head / base);
		}
		ratios.sort((a, b) => a - b);
		const interval = ratios.length === rounds ? [ratios[rounds - required], ratios[required - 1]] : null;
		const excursion = thresholds?.get(calibrationKey(first, name));
		const threshold = Math.max(THRESHOLD_FLOOR, excursion ?? 0);
		comparisons.push({
			...seriesFields(first), rows: first.rows, metric: name,
			rounds: ratios.length, complete: Boolean(interval), ratios,
			medianRatio: distribution(ratios)?.median ?? null, interval,
			excursion: interval && Math.max(1 - interval[0], interval[1] - 1),
			threshold, calibrated: excursion !== undefined,
			faster: ratios.filter(ratio => ratio < 1 - threshold).length,
			slower: ratios.filter(ratio => ratio > 1 + threshold).length,
			verdict: decide(interval, threshold, rounds),
			base: distribution(values.base), head: distribution(values.head),
		});
	}
	return comparisons;
}

const chromeMajor = product => product?.match(/\/(\d+)\./)?.[1] ?? null;

/** Excursions from an A/A run, after checking it measured under the same conditions. */
export function readCalibration(aaRun, plan, machine) {
	if (!aaRun.paired?.aa) throw new Error('--threshold-from needs an A/A run: the same commit in both arms');
	if (aaRun.paired.rounds !== plan.rounds) {
		throw new Error(`The A/A run used ${aaRun.paired.rounds} rounds. Calibrate with --rounds ${plan.rounds}.`);
	}
	const conditions = [
		['CPU', run => run.cpu],
		['CPU affinity', run => run.cpuAffinity ?? null],
		['Chrome major version', run => chromeMajor(run.chrome)],
	];
	for (const [label, read] of conditions) {
		if (read(aaRun.machine) !== read(machine)) throw new Error(`The A/A run used a different ${label}. Run a new A/A calibration.`);
	}
	const thresholds = new Map();
	for (const item of aaRun.comparisons) {
		if (item.complete) thresholds.set(calibrationKey(item, item.metric), item.excursion);
	}
	return thresholds;
}

function describeArm({ ref, sha, dirty }) {
	const short = sha.slice(0, 7);
	if (ref === null) return `the working tree at ${short}${dirty ? ' with uncommitted changes' : ''}`;
	return `${ref} (${short})`;
}

const ordinal = n => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
const ends = rank => rank === 1 ? 'smallest to the largest' : `${ordinal(rank)} smallest to the ${ordinal(rank)} largest`;
const fixed = (value, digits = 1) => Number.isFinite(value) ? value.toFixed(digits) : 'n/a';
const caseName = item => workloadLabel(item).slice(2, -2).split(' | ').join(', ');
const percent = value => Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : 'n/a';

export function formatPairedReport({ machine, paired, comparisons, cases }) {
	const { base, head, aa, rounds, required, calibration } = paired;
	const lines = [
		aa ? '# A/A calibration' : '# Paired comparison', '',
		`Base: ${describeArm(base)}. Head: ${describeArm(head)}.`,
		`Each case ran ${rounds} rounds after one warm-up per arm. Each arm went first in half of the rounds, in random order, and every trial opened a fresh browser context.`,
		'Ratio is the head time divided by the base time in the same round. Below 1 means the head was faster.',
		`The interval runs from the ${ends(rounds - required + 1)} of ${rounds} ratios.`,
	];
	if (aa) {
		lines.push('Excursion is the larger distance of an interval end from 1. For paired comparisons with the same settings, t is the larger of 5% and the excursion.');
	} else if (calibration) {
		lines.push(`t is the larger of 5% and the excursion of the A/A run from ${calibration.date}. A t marked "floor" had no matching A/A case.`);
	} else {
		lines.push('No A/A run was given, so t is the 5% floor and no verdict counts as a claim. Calibrate with --threshold-from.');
	}
	lines.push(
		`${machine.chrome ?? 'Chrome'} ran ${machine.cpuAffinity ? `on the logical processors in CPU affinity mask ${machine.cpuAffinity}` : 'without CPU affinity'}.`, '',
		'| Operation | View | Mode | CPU slowdown | Rows | Metric | Base median | Head median | Median ratio | Interval | Excursion | Faster by > t | Slower by > t | t | Verdict |',
		'|---|---|---|---:|---:|---|---:|---:|---:|---|---:|---:|---:|---:|---|',
	);
	for (const item of comparisons) {
		const interval = item.interval ? `${fixed(item.interval[0], 3)} to ${fixed(item.interval[1], 3)}` : 'n/a';
		const t = `${percent(item.threshold)}${item.calibrated ? '' : ' floor'}`;
		const verdict = aa || item.calibrated || item.verdict === 'incomplete' ? item.verdict : `${item.verdict} (uncalibrated)`;
		const cells = [item.rows, item.metric, fixed(item.base?.median), fixed(item.head?.median), fixed(item.medianRatio, 3), interval,
			percent(item.excursion), `${item.faster}/${item.rounds}`, `${item.slower}/${item.rounds}`, t, verdict];
		lines.push(`${workloadLabel(item)} ${cells.join(' | ')} |`);
	}
	lines.push('', '## Sorted ratios', '');
	for (const item of comparisons) {
		lines.push(`- ${caseName(item)}, ${item.rows} rows: ${item.ratios.map(ratio => ratio.toFixed(3)).join(' ') || 'none'}`);
	}
	const failures = cases.filter(item => item.error || item.stopReason);
	if (failures.length) {
		lines.push('', '## Failed trials', '');
		for (const item of failures) {
			const round = item.trial === 0 ? 'warm-up' : `round ${item.trial}`;
			lines.push(`- ${caseName(item)}, ${item.rows} rows, ${item.arm} ${round}: ${item.error ?? item.stopReason}`);
		}
	}
	return lines.join('\n') + '\n';
}
