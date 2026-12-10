import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ESLint } from 'eslint';
import globals from 'globals';
import { staticClosure } from '../helpers/importGraph.js';

/**
 * Guard for eslint.config.js block (A1), which turns window-only globals off
 * for every module that runs in a dedicated worker.
 *
 * (A1) lists some persistence modules by name, and a name list goes stale
 * without failing: a worker that starts importing a new module would lint it
 * with DOM globals again. So the worker entries and their import graphs are
 * derived from source here, and every module reached must resolve to the
 * same disabled globals as a file directly under src/workers/.
 *
 * SHARED_GLOBALS and WINDOW_ONLY_GLOBALS are sorted by hand, so they are also
 * checked against the `globals` package's browser data. Lint never reads that
 * package: no-undef stays limited to the names src/ uses.
 */

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const srcRoot = path.join(repoRoot, 'src');
const abs = relPath => path.join(repoRoot, relPath);
const toRepoPath = absolutePath => path.relative(repoRoot, absolutePath).split(path.sep).join('/');

const eslint = new ESLint({ cwd: repoRoot });

// Matches the worker construction form CLAUDE.md requires:
// new Worker(new URL('<relative path>', import.meta.url), { type: 'module' })
const WORKER_URL = /new\s+Worker\(\s*new\s+URL\(\s*(['"])(\.{1,2}\/[^'"]+)\1\s*,\s*import\.meta\.url/g;

function collectJavaScriptFiles(directory) {
	return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
		const absolutePath = path.join(directory, entry.name);
		if (entry.isDirectory()) return collectJavaScriptFiles(absolutePath);
		return entry.isFile() && entry.name.endsWith('.js') ? [absolutePath] : [];
	});
}

function findWorkerEntries() {
	const entries = new Set();
	for (const file of collectJavaScriptFiles(srcRoot)) {
		for (const match of readFileSync(file, 'utf8').matchAll(WORKER_URL)) {
			entries.add(toRepoPath(path.resolve(path.dirname(file), match[2])));
		}
	}
	return [...entries].sort();
}

// Static imports plus literal dynamic imports, since a module a worker loads
// with import() also runs in the worker.
function workerModules(entry) {
	const modules = new Set();
	const pending = [entry];
	while (pending.length > 0) {
		const { visited, dynamicReached } = staticClosure(repoRoot, pending.pop());
		for (const relPath of visited) modules.add(relPath);
		for (const relPath of dynamicReached) {
			if (!modules.has(relPath)) pending.push(relPath);
		}
	}
	return [...modules].filter(relPath => relPath.startsWith('src/') && relPath.endsWith('.js')).sort();
}

async function disabledGlobals(relPath) {
	const config = await eslint.calculateConfigForFile(abs(relPath));
	return Object.entries(config.languageOptions.globals ?? {})
		.filter(([, value]) => value === 'off')
		.map(([name]) => name)
		.sort();
}

// Globals that dedicated workers expose but CHIVE still treats as
// window-only, each with the reason. The test fails once an entry stops
// disagreeing with the data, so remove it then.
const WINDOW_ONLY_BY_POLICY = {
	Worker: 'the nested-worker constructor is not Baseline (api.Worker.worker_support)',
};

const inWorkerScope = name => name in globals.worker || name in globals.builtin;
const inAnyScope = name => inWorkerScope(name) || name in globals.browser;

async function globalsByScope() {
	const { languageOptions } = await eslint.calculateConfigForFile(abs('src/workers/probe.js'));
	const entries = Object.entries(languageOptions.globals ?? {});
	return {
		shared: entries.filter(([, value]) => value !== 'off').map(([name]) => name).sort(),
		windowOnly: entries.filter(([, value]) => value === 'off').map(([name]) => name).sort(),
	};
}

const lintProbe = async (virtualFile, code) => {
	const [result] = await eslint.lintText(code, { filePath: abs(virtualFile) });
	return result.messages.filter(message => message.ruleId === 'no-undef');
};

describe('worker globals', () => {
	const entries = findWorkerEntries();

	it('finds every worker the app constructs', () => {
		expect(entries).toEqual([
			'src/workers/dataIngestWorker.js',
			'src/workers/persistWorker.js',
		]);
	});

	it('disables the window-only globals in worker files', async () => {
		const disabled = await disabledGlobals('src/workers/probe.js');
		expect(disabled).toContain('document');
		expect(disabled).toContain('window');
		expect(disabled).toContain('localStorage');
		expect(await disabledGlobals('src/app/probe.js')).toEqual([]);
	});

	it.each(entries)('lints every module %s reaches with the worker globals', async entry => {
		const expected = await disabledGlobals('src/workers/probe.js');
		const uncovered = [];
		for (const relPath of workerModules(entry)) {
			const disabled = await disabledGlobals(relPath);
			if (disabled.join() !== expected.join()) uncovered.push(relPath);
		}
		expect(uncovered, 'add these modules to eslint.config.js block (A1)').toEqual([]);
	});

	it.each([
		['src/workers/probe.js', 'export const a = document.body;', 'document'],
		['src/workers/probe.js', 'export const a = window.location;', 'window'],
		['src/services/persistence/backends/blobBackend.js', 'export const a = localStorage;', 'localStorage'],
		['src/domain/probe.js', 'export const a = new XMLSerializer();', 'XMLSerializer'],
	])('%s rejects %s', async (file, code, name) => {
		const messages = await lintProbe(file, code);
		expect(messages.map(message => message.message)).toEqual([`'${name}' is not defined.`]);
	});

	it.each([
		['src/workers/probe.js', 'export const a = [self, DedicatedWorkerGlobalScope, new Blob([]), indexedDB, new TextEncoder()];', 'worker files keep the worker scope'],
		['src/services/probe.js', 'export const a = [document.body, window, localStorage];', 'main-thread files keep the window globals'],
	])('%s accepts its globals (%s)', async (file, code) => {
		expect(await lintProbe(file, code)).toEqual([]);
	});
});

describe('global classification against browser data', () => {
	it('lists only names that exist in a browser or worker scope', async () => {
		const { shared, windowOnly } = await globalsByScope();
		expect([...shared, ...windowOnly].filter(name => !inAnyScope(name)), 'misspelled or nonexistent globals').toEqual([]);
	});

	it('puts in SHARED_GLOBALS only names a dedicated worker exposes', async () => {
		const { shared } = await globalsByScope();
		expect(shared.filter(name => !inWorkerScope(name)), 'move these to WINDOW_ONLY_GLOBALS').toEqual([]);
	});

	it('puts in WINDOW_ONLY_GLOBALS only names a worker lacks, unless policy says otherwise', async () => {
		const { windowOnly } = await globalsByScope();
		const exposedInWorkers = windowOnly.filter(name => inWorkerScope(name) && !(name in WINDOW_ONLY_BY_POLICY));
		expect(exposedInWorkers, 'move these to SHARED_GLOBALS, or add a reason to WINDOW_ONLY_BY_POLICY').toEqual([]);
	});

	it('keeps WINDOW_ONLY_BY_POLICY limited to live exceptions', async () => {
		const { windowOnly } = await globalsByScope();
		const stale = Object.keys(WINDOW_ONLY_BY_POLICY)
			.filter(name => !windowOnly.includes(name) || !inWorkerScope(name));
		expect(stale, 'remove these from WINDOW_ONLY_BY_POLICY').toEqual([]);
	});
});
