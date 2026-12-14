import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const GENERATE = 'uv run --locked --project scripts/bench/datagen python -m scripts.bench.datagen';

async function verify(directory, { file, bytes, sha256 }) {
	const hash = createHash('sha256');
	const stream = createReadStream(path.join(directory, file));
	for await (const chunk of stream) hash.update(chunk);
	if (stream.bytesRead !== bytes) throw new Error(`Byte count mismatch for ${file}`);
	if (hash.digest('hex') !== sha256) throw new Error(`SHA-256 mismatch for ${file}`);
}

export function datasetDirectory(root, dataset = 'core') {
	if (!/^[a-z0-9-]+$/.test(dataset)) throw new Error(`Invalid dataset name: ${dataset}`);
	return dataset === 'core' ? root : path.join(root, dataset);
}

async function readManifest(root, dataset) {
	const directory = datasetDirectory(root, dataset);
	const manifest = JSON.parse(await readFile(path.join(directory, 'manifest.json'), 'utf8').catch(error => {
		if (error.code !== 'ENOENT') throw error;
		throw new Error(`Missing ${dataset} manifest in ${directory}. Generate inputs with ${GENERATE} --datasets ${dataset} --output "${root}"`);
	}));
	if (manifest.dataset !== dataset || !Array.isArray(manifest.files) || !manifest.files.length) {
		throw new Error(`Expected a ${dataset} manifest with at least one file`);
	}
	const seen = new Set();
	for (const { rows, file } of manifest.files) {
		if (!Number.isSafeInteger(rows) || rows <= 0 || file !== `${dataset}-${rows}.csv` || seen.has(rows)) {
			throw new Error(`Invalid or duplicate file in ${dataset} manifest: ${file}`);
		}
		seen.add(rows);
	}
	return manifest;
}

/** Verify every selected file before starting Chrome. Ignore old CSVs outside the manifest. */
async function verifiedInputs(root, manifest, sizes) {
	const directory = datasetDirectory(root, manifest.dataset);
	const bySize = new Map(manifest.files.map(file => [file.rows, file]));
	const files = [...new Set(sizes ?? bySize.keys())].sort((a, b) => a - b).map(rows => {
		if (!bySize.has(rows)) throw new Error(`Missing size ${rows} in ${manifest.dataset} manifest`);
		return bySize.get(rows);
	});
	for (const entry of files) await verify(directory, entry);
	return { ...manifest, files };
}

export async function loadCoreInputs(directory, sizes) {
	return verifiedInputs(directory, await readManifest(directory, 'core'), sizes);
}

function validateMatch(manifest, { property, targets }, reference) {
	const { dataset, seed, versions, charts, operations } = manifest;
	const versioned = ['datagen', 'python', 'numpy', 'scipy'].every(key => typeof versions?.[key] === 'string' && versions[key].length);
	if (!versioned || !Number.isSafeInteger(seed)) throw new Error(`Missing seed or generator versions in ${dataset} manifest`);
	if (seed !== reference.seed || !isDeepStrictEqual(versions, reference.versions)) {
		throw new Error(`Incompatible seed or generator versions for ${dataset} and ${reference.dataset}`);
	}
	function supported({ chart, operation }) {
		if (chart && chart !== 'preview') return Array.isArray(charts) && charts.includes(chart);
		return Array.isArray(operations) && operations.includes(operation ?? 'ingest');
	}
	if (manifest.property !== (dataset === 'core' ? 'rows' : property) || !targets.every(supported)) {
		throw new Error(`Unexpected property or workload in ${dataset} manifest`);
	}
}

/** Include controls only at the requested variation sizes, even when the core has a full series. */
export async function loadComparisonInputs(directory, pairs, sizes) {
	const manifests = new Map();
	const requested = new Map();
	const comparisons = [];
	for (const pair of pairs) {
		for (const name of [pair.dataset, pair.control]) {
			if (!manifests.has(name)) {
				manifests.set(name, await readManifest(directory, name));
				requested.set(name, new Set());
			}
			validateMatch(manifests.get(name), pair, manifests.get(pairs[0].dataset));
		}
		const rows = sizes ?? manifests.get(pair.dataset).files.map(file => file.rows);
		const selected = [...new Set(rows)].sort((a, b) => a - b);
		comparisons.push({ ...pair, sizes: selected });
		for (const size of selected) {
			requested.get(pair.dataset).add(size);
			requested.get(pair.control).add(size);
		}
	}
	const inputs = {};
	for (const [name, manifest] of manifests) inputs[name] = await verifiedInputs(directory, manifest, requested.get(name));
	return { inputs, comparisons };
}
