import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { loadCoreInputs } from '../../../scripts/bench/inputs.mjs';

let directory;

beforeEach(async () => {
	directory = await mkdtemp(path.join(tmpdir(), 'chive-inputs-'));
});

afterEach(() => rm(directory, { recursive: true, force: true }));

async function fixture(overrides = {}) {
	const files = [];
	for (const rows of [300, 100]) {
		const file = `core-${rows}.csv`;
		const csv = 'x,y\n' + '1,2\n'.repeat(rows);
		await writeFile(path.join(directory, file), csv);
		files.push({ file, rows, bytes: csv.length, sha256: createHash('sha256').update(csv).digest('hex') });
	}
	const manifest = { dataset: 'core', seed: 358, columns: ['x', 'y'], files, ...overrides };
	await writeFile(path.join(directory, 'manifest.json'), JSON.stringify(manifest));
	return manifest;
}

it('verifies the requested series and keeps the generator metadata in ascending size order', async () => {
	const manifest = await fixture();
	const inputs = await loadCoreInputs(directory);
	expect(inputs).toEqual({ ...manifest, files: [...manifest.files].reverse() });
	expect((await loadCoreInputs(directory, [300])).files).toEqual([manifest.files[0]]);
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
