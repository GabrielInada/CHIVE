/** Local capacity search. See docs/development/performance-standard.md. */
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { arch, cpus, release, totalmem, type } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { resolveCpuAffinity } from '../lib/cpuAffinity.mjs';
import { startServer, withRawChrome } from '../lib/rawChrome.mjs';
import { measureChart } from './chart.mjs';
import { selectCharts } from './chartCases.mjs';
import { chartVariants, formatChartReport, runCharts } from './chartResults.mjs';
import { openCheckouts } from './checkouts.mjs';
import { compareTrials, runComparisons, selectComparisons } from './comparisons.mjs';
import { measureCsv, VIEWPORT } from './csv.mjs';
import { datasetDirectory, loadComparisonInputs, loadCoreInputs } from './inputs.mjs';
import { measureInteraction } from './interaction.mjs';
import {
	formatInteractionReport, interactionVariants, runInteractions, selectInteractions, selectPreviewIntervals,
} from './interactionResults.mjs';
import { analyzePaired, ARMS, formatPairedReport, PAIRED_METRICS, pairedPlan, readCalibration, runPaired } from './paired.mjs';
import { formatReport, runSeries } from './results.mjs';
import { formatTrialReport } from './trialReport.mjs';
import { analyzeTrials, trialPlan } from './trials.mjs';

function environment(refreshHz, cpuAffinity) {
	const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
	const processors = cpus();
	return {
		date: new Date().toISOString(),
		commit: git('rev-parse', 'HEAD'),
		dirty: Boolean(git('status', '--porcelain')),
		cpu: processors[0]?.model,
		logicalCores: processors.length,
		cpuAffinity,
		ramBytes: totalmem(),
		os: `${type()} ${release()} ${arch()}`,
		displayRefreshHz: refreshHz,
		viewport: VIEWPORT,
	};
}

function experiment(values) {
	const previewIntervals = selectPreviewIntervals(values);
	const charts = values.charts === undefined ? null : selectCharts(values.charts);
	if (values.interactions !== undefined) {
		const selected = selectInteractions(values.interactions, charts);
		return {
			name: previewIntervals.length ? 'preview' : 'interactions', targets: selected, measure: measureInteraction,
			variants: selected.flatMap(target => interactionVariants(target, previewIntervals)),
			format: previewIntervals.length ? formatTrialReport : formatInteractionReport,
			run: (files, measure, policy) => runInteractions(files, selected, measure, policy, previewIntervals),
		};
	}
	if (charts) {
		return {
			name: 'charts', targets: charts.map(chart => ({ chart })), measure: measureChart, format: formatChartReport,
			variants: charts.flatMap(chartVariants),
			run: (files, measure, policy) => runCharts(files, charts, measure, policy),
		};
	}
	return {
		name: 'csv', targets: [{}], variants: [{}], measure: measureCsv, format: formatReport,
		run: (files, measure, policy) => runSeries(files, measure, [{}], policy),
	};
}

/** Paired mode compares two checkouts in rounds instead of searching capacity. */
function pairedOptions(values) {
	const options = ['head', 'rounds', 'metric', 'threshold-from'];
	if (values.compare === undefined) {
		const stray = options.find(name => values[name] !== undefined);
		if (stray) throw new Error(`Use --${stray} with --compare`);
		return null;
	}
	if (values.trials !== undefined || values.datasets !== 'core') {
		throw new Error('--compare measures the core datasets in rounds. Leave out --trials and --datasets.');
	}
	if (values.metric !== undefined && !PAIRED_METRICS.includes(values.metric)) {
		throw new Error(`Unknown --metric "${values.metric}". Use one of ${PAIRED_METRICS.join(', ')}`);
	}
	return {
		refs: { base: values.compare, head: values.head }, plan: pairedPlan(values.rounds),
		metric: values.metric, calibrationFile: values['threshold-from'],
	};
}

async function main() {
	const { values } = parseArgs({ options: {
		'data-dir': { type: 'string', default: 'bench-results/datasets' },
		datasets: { type: 'string', default: 'core' },
		sizes: { type: 'string' },
		charts: { type: 'string' },
		interactions: { type: 'string' },
		'preview-ms': { type: 'string' },
		trials: { type: 'string' },
		'refresh-hz': { type: 'string' },
		'cpu-affinity': { type: 'string' },
		compare: { type: 'string' },
		head: { type: 'string' },
		rounds: { type: 'string' },
		metric: { type: 'string' },
		'threshold-from': { type: 'string' },
		help: { type: 'boolean' },
	} });
	if (values.help) {
		console.log('npm run bench -- [--data-dir bench-results/datasets] [--sizes 100,300] [--refresh-hz 60] [--trials 1|5|10]');
		console.log('  [--charts all|bar,line] [--interactions all|hover,click,filter,pan,zoom,drag,color,simulation]');
		console.log('  [--preview-ms 16,50] Compare preview waits with the app default using --interactions color on core data.');
		console.log('  [--datasets core|all|categories|name,name] Use the core series by default or compare variations with matching controls.');
		console.log('See scripts/bench/datagen/README.md for dataset names. Without --charts or --interactions the runner measures CSV loading.');
		console.log('Use 1 trial for exploration (default), 5 for screening or 10 for confirmation. Repeated runs add one warm-up per case.');
		console.log('  [--cpu-affinity performance|0xF] Windows only: run Chrome on the fastest core class or on the logical processors in a hex mask.');
		console.log('  [--compare <base-ref> [--head <ref>] [--rounds 5|10|20] [--metric renderMs] [--threshold-from <A/A report.json>]]');
		console.log('    Compare the working tree, or --head, with a base commit in paired rounds. The same commit in both arms is an A/A run.');
		return;
	}
	const directory = path.resolve(values['data-dir']);
	const plan = experiment(values);
	const paired = pairedOptions(values);
	const policy = paired ? paired.plan : trialPlan(values.trials);
	const aaRun = paired?.calibrationFile && JSON.parse(await readFile(paired.calibrationFile, 'utf8'));
	const sizes = values.sizes?.split(',').map(Number);
	const refreshHz = values['refresh-hz'] === undefined ? null : Number(values['refresh-hz']);
	const cpuAffinity = resolveCpuAffinity(values['cpu-affinity'], { logicalCores: cpus().length });
	if (refreshHz !== null && (!Number.isFinite(refreshHz) || refreshHz <= 0)) throw new Error('Expected a positive --refresh-hz');
	const data = values.datasets === 'core'
		? { inputs: await loadCoreInputs(directory, sizes) }
		: await loadComparisonInputs(directory, selectComparisons(values.datasets, plan.targets), sizes);
	const machine = environment(refreshHz, cpuAffinity);
	const problems = [];
	const report = (where, message) => problems.push(`${where} ${message}`);
	const checkouts = paired && await openCheckouts(paired.refs);
	let thresholds;
	const cases = await withRawChrome(async browser => {
		machine.chrome = (await browser.cdp.send('Browser.getVersion')).product;
		if (aaRun) thresholds = readCalibration(aaRun, policy, machine);
		const origins = {};
		const measure = async (file, rate, variant, trial) => {
			const label = variant.chart ? `${variant.chart} ${variant.operation ?? 'render'} (${variant.mode})` : 'CSV';
			const arm = variant.arm ? ` of ${variant.arm}` : '';
			const attempt = trial === 0 ? `Warm-up${arm}` : paired ? `Round ${trial}/${policy.rounds}${arm}` : `Trial ${trial}/${policy.trials}`;
			const wait = Number.isFinite(variant.previewMs) ? ` with ${variant.previewMs} ms preview` : '';
			console.log(`${attempt} for ${label}${wait} on ${file.file} at ${rate}× CPU slowdown`);
			problems.length = 0;
			const folder = datasetDirectory(directory, variant.dataset);
			const result = await plan.measure({ ...browser, origin: paired ? origins[variant.arm] : browser.origin }, folder, file, rate, variant);
			if (problems.length) throw new Error(problems.join(', '));
			return result;
		};
		let results;
		if (paired) {
			const servers = [];
			try {
				for (const name of ARMS) {
					servers.push(await startServer(report, checkouts.arms[name].root));
					origins[name] = `http://127.0.0.1:${servers.at(-1).address().port}`;
				}
				const series = plan.variants.map(variant => ({ variant, files: data.inputs.files }));
				results = await runPaired(series, measure, policy);
			} finally {
				for (const server of servers) server.close();
			}
		} else {
			results = data.comparisons
				? await runComparisons(data, measure, policy)
				: await plan.run(data.inputs.files, measure, policy);
		}
		// Keep the measurements if Chrome lost its pinning; the report records it.
		await browser.checkAffinity().catch(error => { machine.cpuAffinityLost = error.message; });
		return results;
	}, report, { cpuAffinity }).finally(() => checkouts?.close());

	let run;
	let text;
	let name;
	if (paired) {
		const { arms } = checkouts;
		const aa = arms.base.sha === arms.head.sha && !arms.head.dirty;
		const strip = ({ ref, sha, dirty }) => ({ ref, sha, dirty });
		run = {
			machine, ...data, cases, policy,
			paired: {
				base: strip(arms.base), head: strip(arms.head), aa, rounds: policy.rounds, required: policy.required,
				metric: paired.metric ?? null,
				calibration: aaRun ? { file: paired.calibrationFile, date: aaRun.machine.date } : null,
			},
			comparisons: analyzePaired(cases, policy, { metric: paired.metric, thresholds }),
		};
		text = formatPairedReport(run);
		name = `${aa ? 'aa' : 'paired'}-${plan.name}`;
	} else {
		run = { machine, ...data, cases, policy, ...analyzeTrials(cases, policy) };
		if (data.comparisons) run.differences = compareTrials(data.comparisons, run.summaries);
		text = data.comparisons || policy.trials > 1 ? formatTrialReport(run) : plan.format(run);
		name = data.comparisons ? `variations-${plan.name}` : plan.name;
	}
	const output = `bench-results/${name}-${machine.date.replaceAll(':', '-')}`;
	await mkdir('bench-results', { recursive: true });
	await writeFile(`${output}.json`, JSON.stringify(run, null, 4) + '\n');
	await writeFile(`${output}.md`, text);
	console.log(`\n${text}\nWrote ${output}.json and ${output}.md`);
	if (machine.cpuAffinityLost) console.error(machine.cpuAffinityLost);
	if (cases.some(item => item.error) || machine.cpuAffinityLost) process.exitCode = 1;
}

main().catch(error => {
	console.error(`Benchmark stopped: ${error.message}`);
	process.exitCode = 1;
});
