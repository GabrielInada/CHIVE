import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execPath } from 'node:process';
import { fileURLToPath } from 'node:url';
import { beforeEach, expect, it } from 'vitest';
import { csv } from './baselineFixtures.js';

const script = fileURLToPath(new URL('../../../scripts/bench/generateBaseline.mjs', import.meta.url));
let directory;

beforeEach(async ({ onTestFinished }) => {
	directory = await mkdtemp(path.join(tmpdir(), 'chive-baseline-'));
	onTestFinished(() => rm(directory, { recursive: true, force: true }));
});

function run(...args) {
	return spawnSync(execPath, [script, ...args], { cwd: directory, encoding: 'utf8' });
}

it('writes stable local results by default and checks the table offline without raw reports', async () => {
	await writeFile(path.join(directory, 'report.json'), JSON.stringify(await csv()));
	const result = run('report.json');
	expect(result.status, result.stderr).toBe(0);
	const base = path.join(directory, 'bench-results/baseline/performance-baseline');
	const json = await readFile(base + '.json', 'utf8');
	expect(JSON.parse(json).screening.capacity[0].loadRows).toBe(100);
	expect(json).not.toContain('report.json');
	expect(json).not.toContain('"cases"');
	const table = await readFile(base + '.md', 'utf8');
	expect(table).toContain('## Screening');
	expect(run('--check').status).toBe(0);
	await writeFile(base + '.md', 'edited');
	const check = run('--check');
	expect(check.status).toBe(1);
	expect(check.stderr).toMatch(/does not match/i);
	expect(await readFile(base + '.md', 'utf8')).toBe('edited');
});

it('validates all selected reports before replacing an existing baseline', async () => {
	await writeFile(path.join(directory, 'first.json'), JSON.stringify(await csv()));
	const other = await csv(300);
	other.machine.dirty = true;
	await writeFile(path.join(directory, 'second.json'), JSON.stringify(other));
	expect(run('--output', 'review', 'first.json').status).toBe(0);
	const file = path.join(directory, 'review/performance-baseline.json');
	const previous = await readFile(file, 'utf8');
	const rejected = run('--output', 'review', 'first.json', 'second.json');
	expect(rejected.status).toBe(1);
	expect(rejected.stderr).toMatch(/clean/i);
	expect(await readFile(file, 'utf8')).toBe(previous);
});
