/**
 * Test-time backstop for the rule that live getter results are read-only.
 *
 * `chive/no-facade-getter-mutation` catches most mutations of getter results
 * at lint time, but it matches syntax forms inside one module, so forms like
 * `mutate(getActiveDataset().rows)` or a value passed out through an object
 * escape it. The fence closes that gap at runtime without changing any
 * reference: it fingerprints the whole state when a sanctioned write finishes
 * and compares the fingerprint at the next checkpoint. A difference means
 * something changed state outside a facade write.
 *
 * Checkpoints are the start of every facade call and every direct state reader,
 * the moment an event's subscribers return, and the end of each test. Events
 * dispatch synchronously inside facade writes, so subscribers are checked on
 * their own: the state is recorded before dispatch, and a subscriber's facade
 * calls are compared like any other top-level call.
 *
 * The fingerprint is the state's JSON plus the identity of its payload arrays
 * (as listed by the caller). Persistence deduplicates those arrays by
 * reference, so replacing one with an equal copy is a write too.
 *
 * The fence is off unless {@link installStateFence} ran before `appState.js`
 * was evaluated, which only the test setup does. When it is off, facades and
 * the emitter are returned unwrapped and the check/record hooks do nothing, so
 * production keeps zero-copy live references and pays no fingerprint cost.
 *
 * The registry lives on `globalThis` and survives a reinstall, so a test that
 * resets modules, or a non-isolated run that keeps `appState.js` cached across
 * files, still reports to the registry the test setup checks.
 *
 * Limits: a violation is reported at the next checkpoint, not at the line that
 * mutated; only mutations the tests exercise are seen; JSON fingerprints ignore
 * `undefined`-valued keys and non-JSON values; and while state holds a cycle it
 * cannot be fingerprinted, so checks are skipped until it can be again.
 *
 * @see https://github.com/GabrielInada/CHIVE/issues/340
 */

const FENCE_KEY = Symbol.for('chive.stateFence');

/**
 * @typedef {{ trackers: Set<{ check: (where: string) => void }>, violations: string[] }} StateFenceRegistry
 *
 * @typedef {Object} StateFence
 * @property {<T extends Object>(prefix: string, facade: T) => T} wrapFacade
 *   Wrap every method so it checks on entry and records on exit.
 * @property {<T extends Function>(emit: T) => T} wrapEmit
 *   Wrap the event emitter so subscribers are checked apart from the write
 *   that dispatched them.
 * @property {(where: string) => void} check
 *   Compare the current state with the last recorded fingerprint.
 * @property {(name: string) => void} record
 *   Accept the current state as the result of the sanctioned write `name`.
 *
 * @typedef {Object} StateFenceOptions
 * @property {(state: Object) => unknown[]} [listPayloads]
 *   Arrays whose identity is part of the fingerprint.
 */

/** @type {StateFence} */
const OFF = Object.freeze({
	wrapFacade: (_prefix, facade) => facade,
	wrapEmit: emit => emit,
	check() {},
	record() {},
});

/**
 * Turn the fence on for state modules evaluated after this call. An existing
 * registry is kept, with its violations cleared, so state modules that are
 * still cached keep reporting to it.
 */
export function installStateFence() {
	/** @type {StateFenceRegistry | undefined} */
	const existing = globalThis[FENCE_KEY];
	if (existing) {
		existing.violations.length = 0;
		return;
	}
	globalThis[FENCE_KEY] = { trackers: new Set(), violations: [] };
}

/** Check every fenced state instance, e.g. at the end of a test. */
export function checkStateFences(where) {
	const registry = globalThis[FENCE_KEY];
	if (!registry) return;
	for (const tracker of registry.trackers) tracker.check(where);
}

/**
 * Return the violations found so far and clear them.
 *
 * @returns {string[]}
 */
export function takeStateFenceViolations() {
	const registry = globalThis[FENCE_KEY];
	if (!registry) return [];
	return registry.violations.splice(0);
}

/**
 * Create the fence for one state object. Returns inert hooks when the fence
 * is not installed.
 *
 * @param {Object} state - The private state object the facades write.
 * @param {StateFenceOptions} [options]
 * @returns {StateFence}
 */
export function createStateFence(state, { listPayloads = () => [] } = {}) {
	/** @type {StateFenceRegistry | undefined} */
	const registry = globalThis[FENCE_KEY];
	if (!registry) return OFF;

	/** @type {WeakMap<object, number>} */
	const payloadIds = new WeakMap();
	let nextPayloadId = 1;
	let depth = 0;
	let currentWrite = null;
	let fingerprint = fingerprintOf();
	let lastWrite = 'the initial state';

	function payloadId(value) {
		if (value === null || typeof value !== 'object') return '-';
		if (!payloadIds.has(value)) payloadIds.set(value, nextPayloadId++);
		return payloadIds.get(value);
	}

	/** @returns {string | null} `null` when the state cannot be serialized. */
	function fingerprintOf() {
		try {
			return `${JSON.stringify(state)}#${listPayloads(state).map(payloadId).join(',')}`;
		} catch {
			return null;
		}
	}

	function check(where) {
		// Inside a facade method the method's own writes are sanctioned; it is
		// compared when it starts and recorded when it returns.
		if (depth !== 0) return;
		const current = fingerprintOf();
		if (current !== null && fingerprint !== null && current !== fingerprint) {
			registry.violations.push(
				`State changed outside a facade write, after ${lastWrite} and before ${where}. `
				+ 'A live getter result was probably mutated.',
			);
		}
		fingerprint = current;
	}

	function record(name) {
		fingerprint = fingerprintOf();
		lastWrite = name;
	}

	function wrapMethod(name, method) {
		return function fencedFacadeMethod(...args) {
			check(name);
			const outermost = depth === 0;
			const previousWrite = currentWrite;
			if (outermost) currentWrite = name;
			depth += 1;
			try {
				return method.apply(this, args);
			} finally {
				depth -= 1;
				if (depth === 0) record(name);
				if (outermost) currentWrite = previousWrite;
			}
		};
	}

	function wrapFacade(prefix, facade) {
		const wrapped = {};
		for (const [key, value] of Object.entries(facade)) {
			wrapped[key] = typeof value === 'function' ? wrapMethod(`${prefix}.${key}`, value) : value;
		}
		return /** @type {typeof facade} */ (wrapped);
	}

	function wrapEmit(emit) {
		return /** @type {typeof emit} */ (function fencedEmit(...args) {
			// Accept the dispatching write so far, then run subscribers as
			// top-level callers: their facade calls are checked on entry, and
			// whatever they leave behind is compared when dispatch returns.
			record(currentWrite ?? lastWrite);
			const savedDepth = depth;
			depth = 0;
			try {
				return emit.apply(this, args);
			} finally {
				check(`the ${String(args[0])} subscribers returned`);
				depth = savedDepth;
			}
		});
	}

	registry.trackers.add({ check });
	return { wrapFacade, wrapEmit, check, record };
}
