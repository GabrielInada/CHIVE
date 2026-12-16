import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { buildBaseline } from './baseline.mjs';
import { formatBaseline } from './baselineReport.mjs';

async function readJson(file) {
	return JSON.parse(await readFile(file, 'utf8'));
}

// Chart names contain no colon, so the first one separates the chart from a path such as C:/x.json.
function exclusion(value, files) {
	const split = value.indexOf(':');
	if (split < 1) throw new Error('Use --exclude chart:report.json');
	const target = path.resolve(value.slice(split + 1));
	const report = files.findIndex(file => path.resolve(file) === target);
	if (report < 0) throw new Error(`${value.slice(split + 1)} is not among the reports`);
	return { report, chart: value.slice(0, split) };
}

async function main() {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			output: { type: 'string', default: 'bench-results/baseline' },
			exclude: { type: 'string', multiple: true },
			check: { type: 'boolean' },
			help: { type: 'boolean' },
		},
	});
	if (values.help) {
		console.log('npm run bench:baseline -- [--output directory] report.json [report.json ...]');
		console.log('Use clean 5- or 10-trial reports from one commit and machine. Output defaults to bench-results/baseline.');
		console.log('  [--exclude chart:report.json] Drop one chart from a listed report, for example after rerunning that chart.');
		console.log('npm run bench:baseline -- [--output directory] --check');
		console.log('Check the Markdown against the baseline JSON without the local reports.');
		return;
	}

	const base = path.join(values.output, 'performance-baseline');
	if (values.check) {
		if (positionals.length || values.exclude) throw new Error('Use --check without raw reports or exclusions');
		const expected = formatBaseline(await readJson(base + '.json'));
		const table = await readFile(base + '.md', 'utf8');
		if (table.replaceAll('\r\n', '\n') !== expected) throw new Error('Baseline Markdown does not match the JSON');
		console.log('Baseline Markdown matches the JSON');
		return;
	}

	const reports = [];
	for (const file of positionals) reports.push(await readJson(file));
	const baseline = buildBaseline(reports, { exclusions: (values.exclude ?? []).map(value => exclusion(value, positionals)) });
	const table = formatBaseline(baseline);
	await mkdir(values.output, { recursive: true });
	await writeFile(base + '.json', JSON.stringify(baseline, null, 4) + '\n');
	await writeFile(base + '.md', table);
	console.log(`Wrote ${base}.json and ${base}.md for ${baseline.machine.commit}`);
}

main().catch(error => {
	console.error(`Baseline stopped: ${error.message}`);
	process.exitCode = 1;
});
