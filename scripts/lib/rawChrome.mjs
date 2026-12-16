/** Shared raw-static server and headless Chrome for local tools. */
import { spawn } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';
import { fileURLToPath, URL } from 'node:url';
import { RUNTIME_FILE_SET } from '../runtime-manifest.mjs';
import { checkChromeAffinity, chromeAffinities, startPinned } from './cpuAffinity.mjs';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const STEP_TIMEOUT_MS = 30_000;
export const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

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

// --- Static server -----------------------------------------------------------

function resolveRuntimePath(urlPath, root) {
	let relative;
	try {
		relative = decodeURIComponent(urlPath.split('?')[0]).replace(/^\/+/, '');
	} catch {
		return null;
	}
	if (relative.includes('\\')) return null;
	if (relative === '') relative = 'index.html';
	const normalized = path.posix.normalize(relative);
	const [top] = normalized.split('/');
	if (normalized.startsWith('..') || !RUNTIME_FILE_SET.includes(top)) return null;
	return path.join(root, normalized);
}

/** Serve the runtime files of a checkout. The default is this repository's working tree. */
export async function startServer(report, root = ROOT) {
	const server = createServer(async (req, res) => {
		const file = resolveRuntimePath(req.url || '/', root);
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
	await new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', resolve);
	});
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

async function launchChrome(profileDir, cpuAffinity) {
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
	const start = () => spawn(findChrome(), args, { stdio: 'ignore' });
	const chrome = cpuAffinity ? startPinned(cpuAffinity, start) : start();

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
			clearTimeout(waiter?.timer);
			if (message.error) waiter?.reject(new Error(`${waiter.method}: ${message.error.message}`));
			else waiter?.resolve(message.result);
			return;
		}
		for (const listener of listeners) listener(message);
	});

	const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
		const id = ++nextId;
		if (socket.readyState !== WebSocket.OPEN) return reject(new Error('DevTools socket closed'));
		const timer = setTimeout(() => {
			pending.delete(id);
			reject(new Error(`Timed out waiting for ${method}`));
		}, STEP_TIMEOUT_MS);
		pending.set(id, { resolve, reject, method, timer });
		socket.send(JSON.stringify({ id, method, params, sessionId }));
	});

	socket.addEventListener('close', () => {
		for (const { reject, timer, method } of pending.values()) {
			clearTimeout(timer);
			reject(new Error(`DevTools socket closed during ${method}`));
		}
		pending.clear();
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

/**
 * @param {(browser: { cdp: object, origin: string, workDir: string, checkAffinity: () => Promise<void> }) => Promise<any>} run
 * @param {(where: string, message: string) => void} report
 * @param {{ cpuAffinity?: string | null }} [options] A hex mask from resolveCpuAffinity, or null.
 */
export async function withRawChrome(run, report, { cpuAffinity = null } = {}) {
	const workDir = await mkdtemp(path.join(tmpdir(), 'chive-chrome-'));
	let server;
	let chrome;
	let cdp;
	try {
		server = await startServer(report);
		const origin = `http://127.0.0.1:${server.address().port}`;
		const launched = await launchChrome(path.join(workDir, 'profile'), cpuAffinity);
		chrome = launched.chrome;
		cdp = connect(launched.wsUrl);
		await cdp.opened;
		// Throws if any Chrome process runs outside the requested processors.
		const checkAffinity = async () => {
			if (cpuAffinity) checkChromeAffinity(await chromeAffinities(cdp), cpuAffinity);
		};
		await checkAffinity();
		return await run({ cdp, origin, workDir, checkAffinity });
	} finally {
		await cdp?.send('Browser.close').catch(() => {});
		cdp?.close();
		chrome?.kill();
		server?.close();
		await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
	}
}

// --- Page helpers -------------------------------------------------------------

export const APP_READY = `(() => {
	const status = window.chiveDebug?.getStartupStatus?.();
	if (status?.status === 'failed') return 'fail: startup ' + JSON.stringify(status);
	return status?.status === 'ready'
		&& document.getElementById('app-shell')?.hidden === false
		&& document.getElementById('startup-screen')?.hidden === true;
})()`;

export async function evaluate(cdp, sessionId, expression) {
	const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
		expression,
		awaitPromise: true,
		returnByValue: true,
	}, sessionId);
	if (exceptionDetails) throw new Error(`evaluate failed: ${exceptionDetails.exception?.description || exceptionDetails.text}`);
	return result.value;
}

export async function waitFor(cdp, sessionId, label, expression, { timeoutMs = STEP_TIMEOUT_MS, beforePoll } = {}) {
	const deadline = Date.now() + timeoutMs;
	let last;
	while (Date.now() < deadline) {
		await beforePoll?.();
		last = await evaluate(cdp, sessionId, expression).catch(error => error.message);
		if (last === true) return;
		if (typeof last === 'string' && last.startsWith('fail:')) throw new Error(`${label}: ${last}`);
		await delay(100);
	}
	throw new Error(`Timed out waiting for ${label} (last: ${JSON.stringify(last)})`);
}

export async function navigate(cdp, sessionId, url) {
	let stop;
	let timer;
	const loaded = new Promise((resolve, reject) => {
		timer = setTimeout(() => reject(new Error('Timed out waiting for page load')), STEP_TIMEOUT_MS);
		stop = cdp.onEvent(({ method, sessionId: from }) => {
			if (method === 'Page.loadEventFired' && from === sessionId) resolve();
		});
	});
	try {
		await Promise.all([cdp.send('Page.navigate', { url }, sessionId), loaded]);
	} finally {
		stop();
		clearTimeout(timer);
	}
}

export async function selectFile(cdp, page, csvPath) {
	const { root } = await cdp.send('DOM.getDocument', {}, page);
	const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#file-input' }, page);
	await cdp.send('DOM.setFileInputFiles', { nodeId, files: [csvPath] }, page);
}
