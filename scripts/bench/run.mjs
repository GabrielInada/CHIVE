/** Local capacity search. See docs/development/performance-standard.md. */
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { arch, cpus, release, totalmem, type } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { resolveCpuAffinity } from '../lib/cpuAffinity.mjs';
import { withRawChrome } from '../lib/rawChrome.mjs';
import { measureChart } from './chart.mjs';
import { selectCharts } from './chartCases.mjs';
import { formatChartReport, runCharts } from './chartResults.mjs';
import { compareTrials, runComparisons, selectComparisons } from './comparisons.mjs';
import { measureCsv, VIEWPORT } from './csv.mjs';
import { datasetDirectory, loadComparisonInputs, loadCoreInputs } from './inputs.mjs';
import { measureInteraction } from './interaction.mjs';
import { formatInteractionReport, runInteractions, selectInteractions, selectPreviewIntervals } from './interactionResults.mjs';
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
			format: previewIntervals.length ? formatTrialReport : formatInteractionReport,
			run: (files, measure, policy) => runInteractions(files, selected, measure, policy, previewIntervals),
		};
	}
	if (charts) {
		return {
			name: 'charts', targets: charts.map(chart => ({ chart })), measure: measureChart, format: formatChartReport,
			run: (files, measure, policy) => runCharts(files, charts, measure, policy),
		};
	}
	return {
		name: 'csv', targets: [{}], measure: measureCsv, format: formatReport,
		run: (files, measure, policy) => runSeries(files, measure, [{}], policy),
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
		return;
	}
	const directory = path.resolve(values['data-dir']);
	const plan = experiment(values);
	const policy = trialPlan(values.trials);
	const sizes = values.sizes?.split(',').map(Number);
	const refreshHz = values['refresh-hz'] === undefined ? null : Number(values['refresh-hz']);
	const cpuAffinity = resolveCpuAffinity(values['cpu-affinity'], { logicalCores: cpus().length });
	if (refreshHz !== null && (!Number.isFinite(refreshHz) || refreshHz <= 0)) throw new Error('Expected a positive --refresh-hz');
	const data = values.datasets === 'core'
		? { inputs: await loadCoreInputs(directory, sizes) }
		: await loadComparisonInputs(directory, selectComparisons(values.datasets, plan.targets), sizes);
	const machine = environment(refreshHz, cpuAffinity);
	const problems = [];
	const cases = await withRawChrome(async browser => {
		machine.chrome = (await browser.cdp.send('Browser.getVersion')).product;
		const measure = async (file, rate, variant, trial) => {
			const label = variant.chart ? `${variant.chart} ${variant.operation ?? 'render'} (${variant.mode})` : 'CSV';
			const attempt = trial === 0 ? 'Warm-up' : `Trial ${trial}/${policy.trials}`;
			const wait = Number.isFinite(variant.previewMs) ? ` with ${variant.previewMs} ms preview` : '';
			console.log(`${attempt} for ${label}${wait} on ${file.file} at ${rate}× CPU slowdown`);
			problems.length = 0;
			const folder = datasetDirectory(directory, variant.dataset);
			const result = await plan.measure(browser, folder, file, rate, variant);
			if (problems.length) throw new Error(problems.join(', '));
			return result;
		};
		const results = data.comparisons
			? await runComparisons(data, measure, policy)
			: await plan.run(data.inputs.files, measure, policy);
		// Keep the measurements if Chrome lost its pinning; the report records it.
		await browser.checkAffinity().catch(error => { machine.cpuAffinityLost = error.message; });
		return results;
	}, (where, message) => problems.push(`${where} ${message}`), { cpuAffinity });

	const run = { machine, ...data, cases, policy, ...analyzeTrials(cases, policy) };
	if (data.comparisons) run.differences = compareTrials(data.comparisons, run.summaries);
	const report = data.comparisons || policy.trials > 1 ? formatTrialReport(run) : plan.format(run);
	const name = data.comparisons ? `variations-${plan.name}` : plan.name;
	const output = `bench-results/${name}-${machine.date.replaceAll(':', '-')}`;
	await mkdir('bench-results', { recursive: true });
	await writeFile(`${output}.json`, JSON.stringify(run, null, 4) + '\n');
	await writeFile(`${output}.md`, report);
	console.log(`\n${report}\nWrote ${output}.json and ${output}.md`);
	if (machine.cpuAffinityLost) console.error(machine.cpuAffinityLost);
	if (cases.some(item => item.error) || machine.cpuAffinityLost) process.exitCode = 1;
}

main().catch(error => {
	console.error(`Benchmark stopped: ${error.message}`);
	process.exitCode = 1;
});
