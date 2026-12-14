import { expect, it } from 'vitest';
import { runSeries } from '../../../scripts/bench/results.mjs';
import { runCharts } from '../../../scripts/bench/chartResults.mjs';
import { runInteractions, selectInteractions } from '../../../scripts/bench/interactionResults.mjs';
import { analyzeTrials, trialPlan } from '../../../scripts/bench/trials.mjs';
import { formatTrialReport } from '../../../scripts/bench/trialReport.mjs';

const files = [{ rows: 100, sha256: 'abc' }];
const policy = trialPlan('5');

function report(cases) {
	return formatTrialReport({ cases, policy, ...analyzeTrials(cases, policy) });
}

it('marks a smaller miss in the affected capacity cell only', async () => {
	const inputs = [100, 300, 1000].map(rows => ({ rows, sha256: String(rows) }));
	const cases = await runSeries(inputs, async ({ rows }, rate) => ({
		loadMs: rate === 4 && rows === 300 ? 1500 : 200,
		blockedMs: rate === 1 && rows === 300 ? 10 : 0,
	}), [{}], policy);
	const table = report(cases);
	expect(table).toContain('| load | CSV | n/a | 1× | 1000 | 1000 | 1000 (first miss at 300) |');
	expect(table).toContain('| load | CSV | n/a | 4× | 1000 | 1000 (first miss at 300) | 1000 |');
});

it('reports measured quartiles, pass counts, independent capacities and the warm-up rule', async () => {
	const cases = await runSeries(files, async (_file, rate, _variant, trial) => ({
		loadMs: trial ? 100 * rate * trial : 9000,
		blockedMs: rate === 4 ? null : trial === 2 ? 100 : 0,
	}), [{}], policy);
	const table = report(cases);
	expect(table).toContain('4 of 5');
	expect(table).toContain('warm-up');
	expect(table).toContain('IQR');
	expect(table).toContain('300.0 (200.0)');
	expect(table).toContain('| Load | Blocked |');
	expect(table).not.toContain('Worst frame');
	expect(table).toContain('4/5');
	expect(table).toContain('2/5');
	expect(table).toContain('none');
	expect(table).toContain('n/a');
	expect(table).not.toContain('9000.0');
});

it('identifies prompts, geometry and the exact failed attempt without inventing a capacity', async () => {
	const cases = await runCharts(files, ['network'], async (_file, _rate, { mode }, trial) => {
		if (mode === 'full' && trial === 3) throw new Error('Chrome | timeout');
		const drawn = mode === 'full';
		return { renderMs: drawn ? 200 : null, promptMs: drawn ? null : 10, geometry: { nodes: 50, links: 100, drawn } };
	}, policy);
	const table = report(cases);
	expect(table).toContain('50 nodes, 100 links (prompt)');
	expect(table).toContain('0/5 (5 prompts)');
	expect(table).toContain('trial 3');
	expect(table).toContain('Chrome \\| timeout');
	expect(table).toContain('2/5');
	expect(table).toContain('incomplete');
});

it('includes preview gaps and distinguishes a failed warm-up from a measured trial', async () => {
	const cases = await runInteractions(files, selectInteractions('color', ['bar']), async (_file, rate) => {
		if (rate === 4) throw new Error('No control');
		return { maxFrameMs: 16, maxPreviewGapMs: 134, blockedMs: 0 };
	}, policy);
	const table = report(cases);
	expect(table).toContain('134.0 (0.0)');
	expect(table).toContain('| Worst frame | Preview gap | Blocked |');
	expect(table).toMatch(/warm-up.*No control/);
	expect(table).toContain('0/5');
});
