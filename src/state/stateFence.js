/**
 * Test-time backstop for the rule that live getter results are read-only.
 *
 * `chive/no-facade-getter-mutation` catches most mutations of getter results
 * at lint time, but it matches syntax forms inside one module, so forms like
 * `mutate(getActiveDataset().rows)` or a value passed out through an object
 * escape it. The fence closes that gap at runtime without changing any
 * reference: it fingerprints the whole state when a facade call finishes and
 * compares the fingerprint when the next facade call starts. A difference means
 * something changed state outside a facade write.
 *
 * The fence is off unless {@link installStateFence} ran before `appState.js`
 * was evaluated, which only the test setup does. When it is off, facades are
 * returned unwrapped and the check/record hooks do nothing, so production keeps
 * zero-copy live references and pays no fingerprint cost.
 *
 * The registry lives on `globalThis` so a test that resets modules and
 * re-imports `appState.js` is fenced by the same registry as the first
 * instance.
 *
 * Limits: a violation is reported at the next facade call (or by
 * {@link checkStateFences}), not at the line that mutated; only mutations the
 * tests exercise are seen; JSON fingerprints ignore `undefined`-valued keys and
 * non-JSON values; and while state holds a cycle it cannot be fingerprinted, so
 * checks are skipped until it can be again.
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
 * @property {(where: string) => void} check
 *   Compare the current state with the last recorded fingerprint.
 * @property {(name: string) => void} record
 *   Accept the current state as the result of the sanctioned write `name`.
 */

/** @type {StateFence} */
const OFF = Object.freeze({
	wrapFacade: (_prefix, facade) => facade,
	check() {},
	record() {},
});

/**
 * Turn the fence on for state modules evaluated after this call. Replaces any
 * earlier registry, so each test file starts with no trackers or violations.
 */
export function installStateFence() {
	/** @type {StateFenceRegistry} */
	const registry = { trackers: new Set(), violations: [] };
	globalThis[FENCE_KEY] = registry;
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
 * @param {unknown} state
 * @returns {string | null} `null` when the state cannot be serialized.
 */
function fingerprintOf(state) {
	try {
		return JSON.stringify(state);
	} catch {
		return null;
	}
}

/**
 * Create the fence for one state object. Returns inert hooks when the fence
 * is not installed.
 *
 * @param {Object} state - The private state object the facades write.
 * @returns {StateFence}
 */
export function createStateFence(state) {
	/** @type {StateFenceRegistry | undefined} */
	const registry = globalThis[FENCE_KEY];
	if (!registry) return OFF;

	let depth = 0;
	let fingerprint = fingerprintOf(state);
	let lastWrite = 'the initial state';

	function check(where) {
		// Nested calls run inside a sanctioned write, for example a subscriber
		// reading state during an emit, so only the outermost call compares.
		if (depth !== 0) return;
		const current = fingerprintOf(state);
		if (current !== null && fingerprint !== null && current !== fingerprint) {
			registry.violations.push(
				`State changed outside a facade write, after ${lastWrite} and before ${where}. `
				+ 'A live getter result was probably mutated.',
			);
		}
		fingerprint = current;
	}

	function record(name) {
		fingerprint = fingerprintOf(state);
		lastWrite = name;
	}

	function wrapMethod(name, method) {
		return function fencedFacadeMethod(...args) {
			check(name);
			depth += 1;
			try {
				return method.apply(this, args);
			} finally {
				depth -= 1;
				if (depth === 0) record(name);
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

	registry.trackers.add({ check });
	return { wrapFacade, check, record };
}
