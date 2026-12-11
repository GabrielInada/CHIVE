// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import * as state from '../../src/state/appState.js';
import { checkStateFences, createStateFence, takeStateFenceViolations } from '../../src/state/stateFence.js';

// tests/setup/stateFence.js installs the fence for every test file, and its
// afterEach fails a test that leaves violations behind. These tests trip the
// fence on purpose, so each one takes its violations before it ends.
afterEach(() => {
	expect(takeStateFenceViolations()).toEqual([]);
});

function createCounterFacade(store) {
	return {
		increment() {
			store.count += 1;
			return store.count;
		},
		incrementTwice() {
			this.increment();
			return this.increment();
		},
		read() {
			return store.count;
		},
	};
}

describe('createStateFence', () => {
	it('accepts writes made inside facade methods and keeps other members as they are', () => {
		const store = { count: 0 };
		const facade = createStateFence(store).wrapFacade('counter', { ...createCounterFacade(store), limit: 10 });

		expect(facade.limit).toBe(10);
		expect(facade.increment()).toBe(1);
		expect(facade.read()).toBe(1);
		expect(takeStateFenceViolations()).toEqual([]);
	});

	it('reports a change made between facade calls, naming both calls', () => {
		const store = { items: [] };
		const facade = createStateFence(store).wrapFacade('list', {
			add(item) { store.items.push(item); },
			read() { return store.items; },
		});

		facade.add('a');
		const mutate = items => items.push('b');
		mutate(facade.read());
		facade.read();

		expect(takeStateFenceViolations()).toEqual([
			'State changed outside a facade write, after list.read and before list.read. '
			+ 'A live getter result was probably mutated.',
		]);
	});

	it('reports a change once, then accepts the changed state', () => {
		const store = { count: 0 };
		const facade = createStateFence(store).wrapFacade('counter', createCounterFacade(store));

		store.count = 5;
		facade.read();
		facade.read();
		facade.increment();

		expect(takeStateFenceViolations()).toHaveLength(1);
		expect(store.count).toBe(6);
	});

	it('compares only at the outermost call, so nested facade calls are fine', () => {
		const store = { count: 0 };
		const fence = createStateFence(store);
		const facade = fence.wrapFacade('counter', createCounterFacade(store));
		// Route the nested calls through the wrapped methods, the way a
		// subscriber calls back into appState during an emit.
		const nested = fence.wrapFacade('outer', {
			run() {
				facade.increment();
				return facade.incrementTwice();
			},
		});

		expect(nested.run()).toBe(3);
		expect(takeStateFenceViolations()).toEqual([]);
	});

	it('records the result of a write even when the method throws', () => {
		const store = { count: 0 };
		const facade = createStateFence(store).wrapFacade('counter', {
			bump() {
				store.count += 1;
				throw new Error('after the write');
			},
			read() { return store.count; },
		});

		expect(() => facade.bump()).toThrow('after the write');
		facade.read();
		expect(takeStateFenceViolations()).toEqual([]);
	});

	it('catches a change after the last facade call through checkStateFences', () => {
		const store = { nested: { name: 'before' } };
		const facade = createStateFence(store).wrapFacade('names', { read: () => store.nested });

		const { d } = { d: facade.read() };
		d.name = 'after';
		checkStateFences('the end of the test');

		expect(takeStateFenceViolations()).toEqual([
			'State changed outside a facade write, after names.read and before the end of the test. '
			+ 'A live getter result was probably mutated.',
		]);
	});

	it('accepts record() as a sanctioned write outside a wrapped method', () => {
		const store = { count: 0 };
		const fence = createStateFence(store);

		fence.check('hydrate');
		store.count = 9;
		fence.record('hydrate');
		fence.check('next call');

		expect(takeStateFenceViolations()).toEqual([]);
	});

	it('skips checks while state holds a cycle', () => {
		const store = { self: null, count: 0 };
		const facade = createStateFence(store).wrapFacade('counter', createCounterFacade(store));

		store.self = store;
		facade.read();
		store.count = 2;
		facade.read();
		store.self = null;
		facade.read();
		store.count = 3;
		facade.read();

		// Only the last change is seen: the earlier ones happened while the
		// state could not be fingerprinted.
		expect(takeStateFenceViolations()).toHaveLength(1);
	});

	it('is inert when the fence is not installed', () => {
		const key = Symbol.for('chive.stateFence');
		const registry = globalThis[key];
		delete globalThis[key];
		try {
			const store = { count: 0 };
			const facadeObject = createCounterFacade(store);
			const fence = createStateFence(store);

			expect(fence.wrapFacade('counter', facadeObject)).toBe(facadeObject);
			store.count = 4;
			fence.check('anything');
			fence.record('anything');
			checkStateFences('the end of the test');
			expect(takeStateFenceViolations()).toEqual([]);
		} finally {
			globalThis[key] = registry;
		}
	});
});

describe('state fence on appState', () => {
	function loadDataset() {
		state.applyStateSnapshot({ data: { datasets: [], activeIndex: -1 }, panel: { charts: [], blocks: [] } });
		state.addDataset({ id: 'a', name: 'Sales.csv', rows: [{ x: 1 }], columns: [{ name: 'x', type: 'number' }], chartConfig: {} });
	}

	it('catches a live getter result mutated through a helper', () => {
		loadDataset();
		const mutate = rows => rows.push({ x: 2 });
		mutate(state.getActiveDataset().rows);
		state.setPreviewRows(20);

		expect(takeStateFenceViolations()).toEqual([
			'State changed outside a facade write, after data.getActiveDataset and before ui.setPreviewRows. '
			+ 'A live getter result was probably mutated.',
		]);
	});

	it('accepts hydration, including subscribers that read during it', () => {
		const unsubscribe = state.onStateChange(state.STATE_EVENTS.STATE_HYDRATED, () => {
			state.getPanelBlocks();
		});
		try {
			loadDataset();
			state.getAllDatasets();
		} finally {
			unsubscribe();
		}
		expect(takeStateFenceViolations()).toEqual([]);
	});

	it('catches a mutation hydration would otherwise hide', () => {
		loadDataset();
		state.getAllDatasets()[0].name = 'renamed';
		state.applyStateSnapshot({ data: { datasets: [], activeIndex: -1 } });

		expect(takeStateFenceViolations()).toEqual([
			'State changed outside a facade write, after data.getAllDatasets and before applyStateSnapshot. '
			+ 'A live getter result was probably mutated.',
		]);
	});
});
