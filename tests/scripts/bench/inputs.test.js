import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { loadComparisonInputs, loadCoreInputs } from '../../../scripts/bench/inputs.mjs';

let directory;

beforeEach(async () => {
	directory = await mkdtemp(path.join(tmpdir(), 'chive-inputs-'));
});

afterEach(() => rm(directory, { recursive: true, force: true }));

async function fixture(overrides = {}, name = 'core', sizes = [300, 100]) {
	const folder = name === 'core' ? directory : path.join(directory, name);
	await mkdir(folder, { recursive: true });
	const files = [];
	for (const rows of sizes) {
		const file = `${name}-${rows}.csv`;
		const csv = 'x,y\n' + '1,2\n'.repeat(rows);
		await writeFile(path.join(folder, file), csv);
		files.push({ file, rows, bytes: csv.length, sha256: createHash('sha256').update(csv).digest('hex') });
	}
	const manifest = {
		dataset: name, seed: 358, columns: ['x', 'y'], files, property: 'rows', charts: ['bar'], operations: ['ingest'],
		versions: { datagen: '1', python: '3', numpy: '2', scipy: '1' }, ...overrides,
	};
	await writeFile(path.join(folder, 'manifest.json'), JSON.stringify(manifest));
	return manifest;
}

it('verifies the requested series and keeps the generator metadata in ascending size order', async () => {
	const manifest = await fixture();
	const inputs = await loadCoreInputs(directory);
	expect(inputs).toEqual({ ...manifest, files: [...manifest.files].reverse() });
	expect((await loadCoreInputs(directory, [300])).files).toEqual([manifest.files[0]]);
});

const missing = { dataset: 'missing-10', control: 'core', property: 'missing', targets: [{}] };
const wide = { dataset: 'wide-50', control: 'core', property: 'width', targets: [{}] };

it('verifies just the matching sizes of shared controls and records each comparison', async () => {
	await fixture({}, 'core', [1000, 300, 100]);
	await fixture({ property: 'missing' }, 'missing-10', [300]);
	await fixture({ property: 'width' }, 'wide-50', [100]);
	await rm(path.join(directory, 'core-1000.csv'));
	const { comparisons, inputs } = await loadComparisonInputs(directory, [missing, wide]);
	expect(comparisons).toEqual([{ ...missing, sizes: [300] }, { ...wide, sizes: [100] }]);
	expect(inputs.core.files.map(file => file.rows)).toEqual([100, 300]);
	expect(inputs['missing-10'].files[0].file).toBe('missing-10-300.csv');
	await expect(loadComparisonInputs(directory, [missing], [100])).rejects.toThrow(/100.*missing-10/);
});

it('allows non-core pairs without a core manifest and checks both files', async () => {
	const control = 'categories-10-uniform';
	const dataset = 'categories-10-zipf';
	const property = 'categories';
	const pairs = [{ control, dataset, property, targets: [{ chart: 'bar' }] }];
	await fixture({ property }, dataset);
	await expect(loadComparisonInputs(directory, pairs)).rejects.toThrow(/categories-10-uniform/);
	await fixture({ property }, control, [100]);
	await expect(loadComparisonInputs(directory, pairs)).rejects.toThrow(/300.*uniform/);
	const { inputs } = await loadComparisonInputs(directory, pairs, [100]);
	expect(Object.keys(inputs).sort()).toEqual([control, dataset]);
	for (const name of [control, dataset]) {
		await writeFile(path.join(directory, name, `${name}-100.csv`), 'short');
		await expect(loadComparisonInputs(directory, pairs, [100])).rejects.toThrow(/Byte count/);
		await fixture({ property }, name);
	}
});

it('rejects mixed generator versions, seeds, workload declarations and invalid variation paths', async () => {
	const { versions } = await fixture();
	for (const overrides of [
		{ versions: { ...versions, numpy: '3' } }, { seed: 42 }, { property: 'graph' },
		{ operations: ['filter'] }, { operations: 'ingest' },
		{ dataset: 'wide-50' }, { files: [{ rows: 100, file: '../core-100.csv' }] },
	]) {
		await fixture({ property: 'missing', ...overrides }, 'missing-10');
		await expect(loadComparisonInputs(directory, [missing])).rejects.toThrow(/missing-10/);
	}
});

it('requires the Python and library versions on both sides even when the same fields are missing', async () => {
	const versions = { datagen: '1' };
	await fixture({ versions });
	await fixture({ versions, property: 'missing' }, 'missing-10');
	await expect(loadComparisonInputs(directory, [missing])).rejects.toThrow(/version/i);
});

it('detects changed CSV bytes even when the file size is unchanged', async () => {
	await fixture();
	await writeFile(path.join(directory, 'core-300.csv'), 'x,y\n' + '2,1\n'.repeat(300));
	await expect(loadCoreInputs(directory)).rejects.toThrow(/SHA-256.*core-300\.csv/);
	await expect(loadCoreInputs(directory, [100])).resolves.toMatchObject({ dataset: 'core' });
});

it('rejects missing inputs and tells the user how to generate them', async () => {
	await expect(loadCoreInputs(directory)).rejects.toThrow(/scripts\.bench\.datagen/);
	await fixture();
	await expect(loadCoreInputs(directory, [100, 1000])).rejects.toThrow(/1000/);
	await rm(path.join(directory, 'core-100.csv'));
	await expect(loadCoreInputs(directory)).rejects.toThrow(/core-100\.csv/);
});

it('rejects variants, empty manifests, repeated sizes and unexpected paths before upload', async () => {
	await fixture({ dataset: 'wide-50' });
	await expect(loadCoreInputs(directory)).rejects.toThrow(/core/);
	const { files } = await fixture();
	for (const invalid of [[], [files[0], files[0]], [{ ...files[0], file: '../core-300.csv' }]]) {
		await fixture({ files: invalid });
		await expect(loadCoreInputs(directory)).rejects.toThrow(/manifest/i);
	}
});
