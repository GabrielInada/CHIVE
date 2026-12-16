import { isDeepStrictEqual } from 'node:util';

const positive = value => Number.isSafeInteger(value) && value > 0;
const text = value => typeof value === 'string' && value.trim() && !/[\r\n]/.test(value);

// Publish only the machine fields specified in the standard. Dates belong to the individual runs.
export function machineProfile(machine) {
	if (machine?.dirty !== false) throw new Error('Use reports from a clean working tree');
	if (machine.cpuAffinityLost) throw new Error('Use reports where Chrome kept its CPU affinity');
	const { commit, date, cpu, logicalCores, ramBytes, os, chrome, displayRefreshHz, viewport, cpuAffinity = null } = machine;
	if (!text(commit) || !/^[a-f0-9]{40}$/.test(commit) || !text(date) || new Date(date).toJSON() !== date) {
		throw new Error('Missing or invalid commit or measurement date');
	}
	if (!Number.isFinite(displayRefreshHz) || displayRefreshHz <= 0) throw new Error('Measure with --refresh-hz');
	if (cpuAffinity !== null && !/^0x[0-9a-f]+$/.test(cpuAffinity)) throw new Error('Invalid CPU affinity');
	const { width, height, deviceScaleFactor, mobile } = viewport ?? {};
	if (![cpu, os, chrome].every(text) || ![logicalCores, ramBytes, width, height].every(positive)
		|| !Number.isFinite(deviceScaleFactor) || deviceScaleFactor <= 0 || typeof mobile !== 'boolean') {
		throw new Error('Incomplete benchmark machine profile');
	}
	return {
		commit, cpu, logicalCores, cpuAffinity, ramBytes, os, chrome, displayRefreshHz,
		viewport: { width, height, deviceScaleFactor, mobile },
	};
}

function fileProfile(dataset, columns, { file, rows, bytes, sha256, profile }) {
	if (!positive(rows) || !positive(bytes) || file !== `${dataset}-${rows}.csv` || !text(sha256) || !/^[a-f0-9]{64}$/.test(sha256)) {
		throw new Error(`Invalid input file or hash for ${dataset}`);
	}
	if (!positive(profile?.graph?.nodes) || !columns.every(key => Number.isFinite(profile.columns?.[key]?.missingRate))) {
		throw new Error(`Missing input profile for ${file}`);
	}
	return { file, rows, bytes, sha256, profile: { columns: profile.columns, graph: profile.graph } };
}

/** Each report embeds only the manifest sizes it requested. Merge identical files once. */
export function collectInputs(reports) {
	const datasets = new Map();
	let generator;
	for (const { inputs, comparisons } of reports) {
		const manifests = comparisons ? inputs : { core: inputs };
		for (const [name, manifest] of Object.entries(manifests)) {
			const { dataset, property, columns, parameters, seed, versions, files } = manifest;
			if (name !== dataset || !/^[a-z0-9-]+$/.test(name) || !text(property) || !parameters
				|| !Array.isArray(columns) || !columns.length || !Array.isArray(files) || !files.length) {
				throw new Error(`Invalid ${name} input manifest`);
			}
			const { datagen, python, numpy, scipy } = versions ?? {};
			const source = { seed, versions: { datagen, python, numpy, scipy } };
			generator ??= source;
			if (!Number.isSafeInteger(seed) || !Object.values(source.versions).every(text) || !isDeepStrictEqual(source, generator)) {
				throw new Error('Missing or conflicting seed or generator versions');
			}
			const metadata = { dataset, property, ...source, columns, parameters };
			if (!datasets.has(name)) datasets.set(name, { metadata, bySize: new Map() });
			const entry = datasets.get(name);
			if (!isDeepStrictEqual(metadata, entry.metadata)) throw new Error(`Conflicting parameters for ${name}`);
			for (const file of files) {
				const selected = fileProfile(name, columns, file);
				const previous = entry.bySize.get(file.rows);
				if (previous && !isDeepStrictEqual(previous, selected)) throw new Error(`Conflicting inputs for ${file.file}`);
				entry.bySize.set(file.rows, selected);
			}
		}
	}
	return Object.fromEntries([...datasets.keys()].sort().map(name => {
		const { metadata, bySize } = datasets.get(name);
		return [name, { ...metadata, files: [...bySize.values()].sort((a, b) => a.rows - b.rows) }];
	}));
}
