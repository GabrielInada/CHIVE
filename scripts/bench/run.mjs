/** Local capacity search. See docs/development/performance-standard.md. */
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { arch, cpus, release, totalmem, type } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { withRawChrome } from '../lib/rawChrome.mjs';
import { measureChart } from './chart.mjs';
import { selectCharts } from './chartCases.mjs';
import { chartCapacity, formatChartReport, runCharts } from './chartResults.mjs';
import { measureCsv, VIEWPORT } from './csv.mjs';
import { loadCoreInputs } from './inputs.mjs';
import { capacity, formatReport, runSeries } from './results.mjs';

function environment(refreshHz) {
	const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
	const processors = cpus();
	return {
		date: new Date().toISOString(),
		commit: git('rev-parse', 'HEAD'),
		dirty: Boolean(git('status', '--porcelain')),
		cpu: processors[0]?.model,
		logicalCores: processors.length,
		ramBytes: totalmem(),
		os: `${type()} ${release()} ${arch()}`,
		displayRefreshHz: refreshHz,
		viewport: VIEWPORT,
	};
}

async function main() {
	const { values } = parseArgs({ options: {
		'data-dir': { type: 'string', default: 'bench-results/datasets' },
		sizes: { type: 'string' },
		charts: { type: 'string' },
		'refresh-hz': { type: 'string' },
		help: { type: 'boolean' },
	} });
	if (values.help) {
		console.log('npm run bench -- [--data-dir bench-results/datasets] [--sizes 100,300] [--refresh-hz 60] [--charts all|bar,line]');
		return;
	}
	const directory = path.resolve(values['data-dir']);
	const charts = values.charts === undefined ? null : selectCharts(values.charts);
	const sizes = values.sizes?.split(',').map(Number);
	const refreshHz = values['refresh-hz'] === undefined ? null : Number(values['refresh-hz']);
	if (refreshHz !== null && (!Number.isFinite(refreshHz) || refreshHz <= 0)) throw new Error('Expected a positive --refresh-hz');
	const inputs = await loadCoreInputs(directory, sizes);
	const machine = environment(refreshHz);
	const problems = [];
	const cases = await withRawChrome(async browser => {
		machine.chrome = (await browser.cdp.send('Browser.getVersion')).product;
		const measure = async (file, rate, variant) => {
			const label = charts ? `${variant.chart} (${variant.mode})` : 'CSV';
			console.log(`Measuring ${label} on ${file.file} at ${rate}× CPU slowdown`);
			problems.length = 0;
			const result = charts
				? await measureChart(browser, directory, file, rate, variant)
				: await measureCsv(browser, directory, file, rate);
			if (problems.length) throw new Error(problems.join(', '));
			return result;
		};
		return charts ? runCharts(inputs.files, charts, measure) : runSeries(inputs.files, measure);
	}, (where, message) => problems.push(`${where} ${message}`));

	const run = { machine, inputs, cases, capacity: charts ? chartCapacity(cases) : capacity(cases) };
	const report = charts ? formatChartReport(run) : formatReport(run);
	const output = `bench-results/${charts ? 'charts' : 'csv'}-${machine.date.replaceAll(':', '-')}`;
	await mkdir('bench-results', { recursive: true });
	await writeFile(`${output}.json`, JSON.stringify(run, null, 4) + '\n');
	await writeFile(`${output}.md`, report);
	console.log(`\n${report}\nWrote ${output}.json and ${output}.md`);
	if (cases.some(item => item.error)) process.exitCode = 1;
}

main().catch(error => {
	console.error(`Benchmark stopped: ${error.message}`);
	process.exitCode = 1;
});
