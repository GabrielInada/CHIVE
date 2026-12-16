import { runCharts } from '../../../scripts/bench/chartResults.mjs';
import { runSeries } from '../../../scripts/bench/results.mjs';
import { trialPlan } from '../../../scripts/bench/trials.mjs';

export function manifest(rows, dataset = 'core') {
	return {
		dataset, property: dataset === 'core' ? 'rows' : 'missing',
		versions: { datagen: '0.1.0', python: '3.15.3', numpy: '2.5.5', scipy: '1.18.1' },
		seed: 358, parameters: { bitGenerator: 'PCG64' }, columns: ['x'],
		files: [{
			file: `${dataset}-${rows}.csv`, rows, bytes: rows * 4, sha256: String(rows).padStart(64, '0'),
			profile: { columns: { x: { distinct: rows, missingRate: 0 } }, graph: { nodes: 50, links: rows } },
		}],
	};
}

export async function csv(rows = 100, trials = '5') {
	const inputs = manifest(rows);
	const policy = trialPlan(trials);
	const cases = await runSeries(inputs.files, async (_file, rate, _variant, trial) => ({
		loadMs: trial === 0 || (rate === 4 && trial > 3) ? 1200 : 200,
		persistMs: 25, blockedMs: rows === 100 ? 0 : 15, jsHeapUsedBytes: 12345, nodes: 60,
	}), [{}], policy);
	return {
		machine: {
			date: '2026-12-14T10:01:00.000Z', commit: 'a'.repeat(40), dirty: false,
			cpu: 'Test CPU', logicalCores: 8, ramBytes: 8 * 2 ** 30, os: 'Test OS',
			chrome: 'Chrome/150', displayRefreshHz: 60,
			viewport: { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false },
		},
		inputs, policy, cases,
	};
}

/** A 100-row chart report started at `date`, with the same settings in every case. */
export async function chartRun(charts, date) {
	const run = await csv();
	run.machine.date = date;
	run.cases = await runCharts(run.inputs.files, charts, async (_file, _rate, { chart, mode }) => ({
		renderMs: 90, blockedMs: 0,
		observation: { config: { enabled: true }, limits: { [chart]: mode !== 'full' } },
	}), run.policy);
	return run;
}
