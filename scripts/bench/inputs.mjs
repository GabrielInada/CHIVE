import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const GENERATE = 'uv run --locked --project scripts/bench/datagen python -m scripts.bench.datagen';

async function verify(directory, { file, bytes, sha256 }) {
	const hash = createHash('sha256');
	const stream = createReadStream(path.join(directory, file));
	for await (const chunk of stream) hash.update(chunk);
	if (stream.bytesRead !== bytes) throw new Error(`Byte count mismatch for ${file}`);
	if (hash.digest('hex') !== sha256) throw new Error(`SHA-256 mismatch for ${file}`);
}

/** Verify every selected file before starting Chrome. Ignore old CSVs outside the manifest. */
export async function loadCoreInputs(directory, sizes) {
	const manifest = JSON.parse(await readFile(path.join(directory, 'manifest.json'), 'utf8').catch(error => {
		if (error.code !== 'ENOENT') throw error;
		throw new Error(`Missing core manifest in ${directory}. Generate the default inputs with ${GENERATE}`);
	}));
	if (manifest.dataset !== 'core' || !Array.isArray(manifest.files) || !manifest.files.length) {
		throw new Error('Expected a core manifest with at least one file');
	}
	const bySize = new Map();
	for (const entry of manifest.files) {
		const { rows, file } = entry;
		if (!Number.isSafeInteger(rows) || rows <= 0 || file !== `core-${rows}.csv` || bySize.has(rows)) {
			throw new Error(`Invalid or duplicate file in core manifest: ${file}`);
		}
		bySize.set(rows, entry);
	}
	const files = [...new Set(sizes ?? bySize.keys())].sort((a, b) => a - b).map(rows => {
		if (!bySize.has(rows)) throw new Error(`Missing size ${rows} in core manifest`);
		return bySize.get(rows);
	});
	for (const entry of files) await verify(directory, entry);
	return { ...manifest, files };
}
