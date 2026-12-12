// Turns on the state fence (src/state/stateFence.js) before any test module
// imports appState.js, then fails a test when state changed outside a facade
// write during it. This is the runtime backstop behind the
// chive/no-facade-getter-mutation lint rule: it sees mutation forms the rule
// cannot, such as a getter result passed into a helper that edits it.
import { afterEach } from 'vitest';
import { checkStateFences, installStateFence, takeStateFenceViolations } from '../../src/state/stateFence.js';

installStateFence();

afterEach(() => {
	checkStateFences('the end of the test');
	const violations = takeStateFenceViolations();
	if (violations.length > 0) throw new Error(violations.join('\n'));
});
