/**
 * Raw-ESM smoke test: boots CHIVE in headless Chrome from a plain static
 * server, the way production serves it, with no Vite in between.
 *
 * The server only serves the runtime manifest (index.html, about.html, src/,
 * vendor/), so a runtime reference to node_modules or any other file outside
 * the deployed set fails here the same way it would on GitHub Pages.
 *
 * It automates the "Local Static Test" checklist in
 * docs/deployment/static-hosting.md: the shell loads, a CSV upload reaches the
 * table, a chart renders, the auto-save lands in the SQLite worker, and a
 * reload restores the dataset. Any console error, uncaught exception, failed
 * request, or HTTP error on the page or in a worker fails the run.
 *
 * Chrome is found through CHROME_PATH or the usual install locations.
 * Usage: npm run smoke
 */

import { spawn } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';
import { fileURLToPath, URL } from 'node:url';
import { RUNTIME_FILE_SET } from './runtime-manifest.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const STEP_TIMEOUT_MS = 30_000;
// Late errors, such as a worker failing after the page reports ready, need a
// moment to arrive before a step counts as clean.
const SETTLE_MS = 750;

const MIME_TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.ico': 'image/x-icon',
	'.woff2': 'font/woff2',
	'.wasm': 'application/wasm',
	'.txt': 'text/plain; charset=utf-8',
	'.md': 'text/plain; charset=utf-8',
};

const SAMPLE_CSV = 'region,sales\nNorth,10\nSouth,20\nEast,15\n';

const problems = [];
const report = (where, message) => problems.push(`[${where}] ${message}`);

// --- Static server -----------------------------------------------------------

function resolveRuntimePath(urlPath) {
	let relative;
	try {
		relative = decodeURIComponent(urlPath.split('?')[0]).replace(/^\/+/, '');
	} catch {
		return null;
	}
	if (relative === '') relative = 'index.html';
	const normalized = path.posix.normalize(relative);
	const [top] = normalized.split('/');
	if (normalized.startsWith('..') || !RUNTIME_FILE_SET.includes(top)) return null;
	return path.join(ROOT, normalized);
}

async function startServer() {
	const server = createServer(async (req, res) => {
		const file = resolveRuntimePath(req.url || '/');
		const info = file && await stat(file).catch(() => null);
		if (!info?.isFile()) {
			// The favicon request is the browser's own, not the app's.
			if (req.url !== '/favicon.ico') report('server', `404 ${req.url}`);
			res.writeHead(404).end();
			return;
		}
		const type = MIME_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
		res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
		createReadStream(file).pipe(res);
	});
	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
	return server;
}

// --- Chrome ------------------------------------------------------------------

function findChrome() {
	const candidates = [
		process.env.CHROME_PATH,
		'C:/Program Files/Google/Chrome/Application/chrome.exe',
		'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
		'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
		'/usr/bin/google-chrome',
		'/usr/bin/google-chrome-stable',
		'/usr/bin/chromium',
		'/usr/bin/chromium-browser',
	];
	const found = candidates.find(candidate => candidate && existsSync(candidate));
	if (!found) throw new Error('Chrome not found. Set CHROME_PATH to a Chrome or Chromium binary.');
	return found;
}

async function launchChrome(profileDir) {
	const args = [
		'--headless=new',
		'--remote-debugging-port=0',
		`--user-data-dir=${profileDir}`,
		'--no-first-run',
		'--no-default-browser-check',
		'--disable-extensions',
		'--window-size=1366,768',
		'about:blank',
	];
	// Ubuntu runners block the user namespaces Chrome's sandbox needs. The page
	// is our own code from 127.0.0.1, so CI runs without it.
	if (process.env.CI) args.unshift('--no-sandbox');
	const chrome = spawn(findChrome(), args, { stdio: 'ignore' });

	// Port 0 lets Chrome pick a free port; it writes the choice to this file.
	const portFile = path.join(profileDir, 'DevToolsActivePort');
	const deadline = Date.now() + STEP_TIMEOUT_MS;
	while (Date.now() < deadline) {
		const text = await readFile(portFile, 'utf8').catch(() => '');
		const [port, browserPath] = text.split(/\r?\n/);
		if (port && browserPath) return { chrome, wsUrl: `ws://127.0.0.1:${port}${browserPath}` };
		if (chrome.exitCode !== null) break;
		await delay(100);
	}
	chrome.kill();
	throw new Error('Chrome did not open a DevTools port.');
}

function connect(wsUrl) {
	const socket = new WebSocket(wsUrl);
	let nextId = 0;
	const pending = new Map();
	const listeners = new Set();

	socket.addEventListener('message', event => {
		const message = JSON.parse(event.data);
		if (message.id !== undefined) {
			const waiter = pending.get(message.id);
			pending.delete(message.id);
			if (message.error) waiter?.reject(new Error(`${waiter.method}: ${message.error.message}`));
			else waiter?.resolve(message.result);
			return;
		}
		for (const listener of listeners) listener(message);
	});

	const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
		const id = ++nextId;
		pending.set(id, { resolve, reject, method });
		socket.send(JSON.stringify({ id, method, params, sessionId }));
	});

	const opened = new Promise((resolve, reject) => {
		socket.addEventListener('open', resolve, { once: true });
		socket.addEventListener('error', () => reject(new Error('DevTools socket failed.')), { once: true });
	});

	const onEvent = fn => {
		listeners.add(fn);
		return () => listeners.delete(fn);
	};

	return { opened, send, onEvent, close: () => socket.close() };
}

// --- Problem capture ----------------------------------------------------------

function describeRemote(arg) {
	if (arg.type === 'string') return arg.value;
	return arg.description ?? arg.value ?? arg.type;
}

/** Turn on error reporting for a page or worker session. */
async function watchSession(cdp, sessionId) {
	await Promise.all([
		cdp.send('Runtime.enable', {}, sessionId),
		cdp.send('Log.enable', {}, sessionId),
		cdp.send('Network.enable', {}, sessionId).catch(() => {}),
	]);
}

function captureProblems(cdp, sessionNames) {
	cdp.onEvent(({ method, params, sessionId }) => {
		const where = sessionNames.get(sessionId) || 'browser';
		if (method === 'Runtime.exceptionThrown') {
			const details = params.exceptionDetails;
			report(where, `uncaught: ${details.exception?.description || details.text}`);
		} else if (method === 'Runtime.consoleAPICalled' && (params.type === 'error' || params.type === 'assert')) {
			report(where, `console.${params.type}: ${params.args.map(describeRemote).join(' ')}`);
		} else if (method === 'Log.entryAdded' && params.entry.level === 'error') {
			report(where, `${params.entry.source}: ${params.entry.text} ${params.entry.url || ''}`.trim());
		} else if (method === 'Network.responseReceived' && params.response.status >= 400) {
			report(where, `HTTP ${params.response.status} ${params.response.url}`);
		} else if (method === 'Network.loadingFailed' && !params.canceled) {
			report(where, `request failed: ${params.errorText}`);
		}
	});
}

// --- Page helpers -------------------------------------------------------------

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function evaluate(cdp, sessionId, expression) {
	const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
		expression,
		awaitPromise: true,
		returnByValue: true,
	}, sessionId);
	if (exceptionDetails) throw new Error(`evaluate failed: ${exceptionDetails.exception?.description || exceptionDetails.text}`);
	return result.value;
}

async function waitFor(cdp, sessionId, label, expression) {
	const deadline = Date.now() + STEP_TIMEOUT_MS;
	let last;
	while (Date.now() < deadline) {
		// Any reported problem fails the run, so stop instead of waiting out
		// the timeout on a page that will never get there.
		if (problems.length > stepProblemsBefore) {
			await delay(SETTLE_MS);
			throw new Error(`stopped waiting for ${label} after a reported problem`);
		}
		last = await evaluate(cdp, sessionId, expression).catch(error => error.message);
		if (last === true) return;
		if (typeof last === 'string' && last.startsWith('fail:')) throw new Error(`${label}: ${last}`);
		await delay(100);
	}
	throw new Error(`Timed out waiting for ${label} (last: ${JSON.stringify(last)})`);
}

async function navigate(cdp, sessionId, url) {
	const loaded = new Promise(resolve => {
		cdp.onEvent(function onLoad({ method, sessionId: from }) {
			if (method === 'Page.loadEventFired' && from === sessionId) resolve();
		});
	});
	await cdp.send('Page.navigate', { url }, sessionId);
	await loaded;
}

async function click(cdp, sessionId, selector) {
	await waitFor(cdp, sessionId, `${selector} to exist`, `Boolean(document.querySelector(${JSON.stringify(selector)}))`);
	await evaluate(cdp, sessionId, `document.querySelector(${JSON.stringify(selector)}).click()`);
}

/**
 * Run `trigger` and resolve with the download it starts, once Chrome reports
 * it complete. The file can exist on disk before Chrome finishes writing it,
 * so its appearance is not a completion signal. Needs
 * `Browser.setDownloadBehavior` with `allowAndName` and `eventsEnabled`, which
 * saves each file under its guid.
 *
 * The trigger and the download are awaited together, and a failure in either
 * drops the listener and the timer, so no rejection outlives the step.
 */
async function downloadFrom(cdp, workDir, trigger) {
	let dispose;
	const finished = new Promise((resolve, reject) => {
		let suggestedName = null;
		const timer = setTimeout(() => {
			dispose();
			reject(new Error('Timed out waiting for the download to finish'));
		}, STEP_TIMEOUT_MS);
		const stop = cdp.onEvent(({ method, params }) => {
			if (method === 'Browser.downloadWillBegin') suggestedName = params.suggestedFilename;
			if (method !== 'Browser.downloadProgress' || params.state === 'inProgress') return;
			dispose();
			if (params.state === 'completed') resolve({ file: path.join(workDir, params.guid), suggestedName });
			else reject(new Error(`Download ${params.state}`));
		});
		dispose = () => {
			stop();
			clearTimeout(timer);
		};
	});
	try {
		const [download] = await Promise.all([finished, trigger()]);
		return download;
	} catch (error) {
		dispose();
		throw error;
	}
}

async function downloadPanelGeometry(cdp, page, workDir) {
	// Find the button first, so the download timer only counts the export.
	const button = '#btn-export-panel';
	await waitFor(cdp, page, `${button} to exist`, `Boolean(document.querySelector(${JSON.stringify(button)}))`);
	const { file, suggestedName } = await downloadFrom(cdp, workDir, () => click(cdp, page, button));
	if (suggestedName !== 'panel-layout.svg') throw new Error(`Expected panel-layout.svg, got ${suggestedName}`);
	const markup = await readFile(file, 'utf8');
	await rm(file);
	return evaluate(cdp, page, `(() => {
		const svg = new DOMParser().parseFromString(${JSON.stringify(markup)}, 'image/svg+xml').documentElement;
		return {
			viewBox: svg.getAttribute('viewBox'),
			charts: [...svg.children].filter(el => el.localName === 'svg').map(chart => ({
				x: Number(chart.getAttribute('x')), y: Number(chart.getAttribute('y')),
				width: Number(chart.getAttribute('width')), height: Number(chart.getAttribute('height')),
				viewBox: chart.getAttribute('viewBox'),
			})),
		};
	})()`);
}

let stepProblemsBefore = 0;

async function step(name, fn) {
	stepProblemsBefore = problems.length;
	await fn();
	await delay(SETTLE_MS);
	const fresh = problems.length - stepProblemsBefore;
	console.log(`${fresh ? 'FAIL' : 'ok  '} ${name}`);
}

const APP_READY = `(() => {
	const status = window.chiveDebug?.getStartupStatus?.();
	if (status?.status === 'failed') return 'fail: startup ' + JSON.stringify(status);
	return status?.status === 'ready'
		&& document.getElementById('app-shell')?.hidden === false
		&& document.getElementById('startup-screen')?.hidden === true;
})()`;

const persistence = expression => `(() => {
	const p = window.chiveDebug.getDiagnosticReport().persistence;
	return ${expression};
})()`;

// --- Run ------------------------------------------------------------------------

/** A worker's errors are only seen if the run attached to it. */
function expectWorker(sessionNames, file) {
	const names = [...sessionNames.values()];
	if (!names.some(name => name.startsWith('worker ') && name.includes(file))) {
		report('smoke', `never attached to ${file}; attached: ${names.join(', ')}`);
	}
}

async function run(cdp, page, origin, workDir, sessionNames) {
	await step('index.html boots to ready', async () => {
		await navigate(cdp, page, `${origin}/`);
		await waitFor(cdp, page, 'app ready', APP_READY);
		await waitFor(cdp, page, 'empty load from the SQLite worker', persistence(
			"p.load.status === 'empty' && p.backend.mode === 'worker' || 'load ' + JSON.stringify(p)",
		));
	});

	await step('sample datasets are reachable without scrolling the empty workspace', async () => {
		const visible = await evaluate(cdp, page, `(() => {
			const button = document.querySelector('#empty-state button');
			const rect = button?.getBoundingClientRect();
			return rect?.height > 0 && rect.top >= 0 && rect.bottom <= innerHeight;
		})()`);
		if (!visible) return report('empty workspace', 'sample action is outside the viewport or missing');
		await click(cdp, page, '#empty-state button');
		await waitFor(cdp, page, 'sample picker', "Boolean(document.querySelector('dialog[open] [data-sample-dataset-id]'))");
		await click(cdp, page, '.sample-datasets-dialog .join-footer .btn-secondary');
	});

	await step('CSV upload reaches the table', async () => {
		const csvPath = path.join(workDir, 'smoke.csv');
		await writeFile(csvPath, SAMPLE_CSV);
		const { root } = await cdp.send('DOM.getDocument', {}, page);
		const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#file-input' }, page);
		await cdp.send('DOM.setFileInputFiles', { nodeId, files: [csvPath] }, page);
		await waitFor(cdp, page, 'one dataset', 'window.chiveDebug.getStateSummary()?.datasetsCount === 1');
		await waitFor(cdp, page, 'three table rows', "document.querySelectorAll('#table-container table tbody tr').length === 3");
		expectWorker(sessionNames, 'dataIngestWorker.js');
	});

	await step('collapsed sidebar hides expanded controls on every tab', async () => {
		await click(cdp, page, '#btn-toggle-sidebar');
		await waitFor(cdp, page, 'narrow sidebar', "document.querySelector('.panel-left').clientWidth <= 120");
		const visible = [];
		for (const tab of ['preview', 'charts', 'panel']) {
			await click(cdp, page, `#tab-${tab}`);
			await waitFor(cdp, page, tab, `document.querySelector('#tab-${tab}').getAttribute('aria-selected') === 'true'`);
			const controls = await evaluate(cdp, page, `[...document.querySelectorAll('.sidebar-expanded-only')]
				.filter(el => el.getClientRects().length).map(el => el.id || el.className)`);
			visible.push(...controls.map(label => `${tab}: ${label}`));
		}
		await click(cdp, page, '#btn-toggle-sidebar');
		if (visible.length) report('collapsed sidebar', visible.join(', '));
	});

	await step('a bar chart renders', async () => {
		await click(cdp, page, '#tab-charts');
		await click(cdp, page, '#btn-advance');
		await click(cdp, page, '#viz-chart-picker-trigger');
		await click(cdp, page, '.chart-picker-card[data-chart-type="bar"]');
		// D3 keeps each mark's datum on the element, which tells bars apart
		// from background and legend rects.
		await waitFor(cdp, page, 'a bar per region', `[...document.querySelectorAll('#charts-grid svg rect')]
			.filter(rect => rect.__data__ !== undefined).length >= 3`);
	});

	await step('one-, two- and three-column screens download the same saved template', async () => {
		await click(cdp, page, '#chart-block-bar [data-chart-action="add-panel"]');
		await click(cdp, page, '#tab-panel');
		await evaluate(cdp, page, `(async () => {
			const panel = await import('./src/state/appState.js');
			const block = panel.getPanelBlocks()[0].id;
			const chart = panel.getPanelCharts()[0].id;
			panel.setPanelBlockTemplate(block, 'template-3col');
			panel.updatePanelBlockProportions(block, { a: 25, b: 35, c: 40 });
			panel.updatePanelBlockHeight(block, 420);
			for (const slot of ['slot-1', 'slot-2', 'slot-3']) panel.assignChartToPanelBlockSlot(block, slot, chart);
		})()`);
		await waitFor(cdp, page, 'three chart slots', "document.querySelectorAll('.template-3col [data-panel-chart-id]').length === 3");
		await cdp.send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: workDir, eventsEnabled: true });
		let firstExport;
		for (const [width, columns] of [[1366, 2], [600, 1], [1920, 3]]) {
			await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 673, deviceScaleFactor: 1, mobile: false }, page);
			await waitFor(cdp, page, `${columns}-column preview with matching reflow hint`, `(() => {
				const grid = document.querySelector('.panel-layout.template-3col');
				const hint = grid.parentElement.querySelector('.panel-reflow-hint');
				return getComputedStyle(grid).gridTemplateColumns.split(' ').length === ${columns}
					&& Boolean(hint?.getClientRects().length) === ${columns < 3};
			})()`);
			const geometry = await downloadPanelGeometry(cdp, page, workDir);
			const { charts } = geometry;
			if (charts.length !== 3 || new Set(charts.map(chart => chart.y)).size !== 1
				|| !(charts[0].x < charts[1].x && charts[1].x < charts[2].x)
				|| !(charts[0].width < charts[1].width && charts[1].width < charts[2].width)
				|| charts.some(chart => Math.abs(Number(chart.viewBox?.split(' ')[2]) - chart.width) > 1)) {
				throw new Error(`Expected three side-by-side charts drawn at export width: ${JSON.stringify(geometry)}`);
			}
			if (firstExport && JSON.stringify(geometry) !== JSON.stringify(firstExport)) {
				throw new Error(`Export geometry changed at viewport width ${width}: ${JSON.stringify(geometry)}`);
			}
			firstExport = geometry;
		}
		await cdp.send('Emulation.clearDeviceMetricsOverride', {}, page);
	});

	await step('auto-save lands in the SQLite worker', async () => {
		await waitFor(cdp, page, 'saved', persistence(
			"p.save.status === 'saved' && p.backend.mode === 'worker' && p.backend.fallbackCount === 0 || 'save ' + JSON.stringify(p)",
		));
		expectWorker(sessionNames, 'persistWorker.js');
	});

	await step('reload restores the dataset', async () => {
		await navigate(cdp, page, `${origin}/`);
		await waitFor(cdp, page, 'app ready', APP_READY);
		await waitFor(cdp, page, 'restored load', persistence(
			"p.load.status === 'restored' || 'load ' + JSON.stringify(p)",
		));
		await waitFor(cdp, page, 'one restored dataset', 'window.chiveDebug.getStateSummary()?.datasetsCount === 1');
	});

	await step('the debug console API installs', async () => {
		await waitFor(cdp, page, 'chiveDebug.getState', "typeof window.chiveDebug?.getState === 'function'");
		const errors = await evaluate(cdp, page, 'window.chiveDebug.getErrorLog()');
		for (const entry of errors) report('app', `error log: ${entry.type} ${entry.name}: ${entry.message}`);
	});

	await step('render timings retain their details when read from Chrome', async () => {
		const entries = await evaluate(cdp, page, `(async () => {
			const timing = await import('./src/services/performanceMarks.js');
			timing.startPerformanceRecording();
			window.chiveDebug.refreshView();
			return timing.stopPerformanceRecording();
		})()`);
		const render = entries.find(entry => entry.name === 'chive:render');
		const filter = entries.find(entry => entry.name === 'chive:filter');
		if (!render?.detail?.ok || !render.detail.regions?.includes('workspace') || !filter?.detail?.ok) {
			report('timing', 'missing render regions or step outcome after serialization');
		}
	});

	await step('about.html boots', async () => {
		await navigate(cdp, page, `${origin}/about.html`);
		await waitFor(cdp, page, 'about shell', `(() => document.getElementById('app-shell')?.hidden === false
			&& document.getElementById('startup-screen')?.hidden === true)()`);
	});
}

async function main() {
	const server = await startServer();
	const origin = `http://127.0.0.1:${server.address().port}`;
	const workDir = await mkdtemp(path.join(tmpdir(), 'chive-smoke-'));
	const profileDir = path.join(workDir, 'profile');
	let chrome;
	let cdp;
	let failure = null;

	try {
		const launched = await launchChrome(profileDir);
		chrome = launched.chrome;
		cdp = connect(launched.wsUrl);
		await cdp.opened;

		const sessionNames = new Map();
		captureProblems(cdp, sessionNames);

		// Workers start paused so their console and network are watched from
		// the first line. The persistence worker falls back to the main thread
		// silently, so a page-only capture would miss its failures.
		cdp.onEvent(async ({ method, params }) => {
			if (method !== 'Target.attachedToTarget') return;
			const { sessionId, targetInfo } = params;
			sessionNames.set(sessionId, `${targetInfo.type} ${targetInfo.url.replace(origin, '')}`);
			try {
				await watchSession(cdp, sessionId);
				await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId).catch(() => {});
			} finally {
				await cdp.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
			}
		});

		const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
		const { sessionId: page } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
		sessionNames.set(page, 'page');
		await watchSession(cdp, page);
		await cdp.send('Page.enable', {}, page);
		await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, page);

		await run(cdp, page, origin, workDir, sessionNames);
	} catch (error) {
		failure = error;
	} finally {
		await cdp?.send('Browser.close').catch(() => {});
		cdp?.close();
		chrome?.kill();
		server.close();
		await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
	}

	if (failure) console.error(`\nSmoke test stopped: ${failure.message}`);
	if (problems.length) {
		console.error(`\n${problems.length} problem(s):`);
		for (const problem of problems) console.error(`  ${problem}`);
	}
	if (failure || problems.length) {
		process.exitCode = 1;
	} else {
		console.log('\nRaw-ESM smoke test passed.');
	}
}

await main();
