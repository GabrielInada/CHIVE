// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import * as state from '../../src/state/appState.js';
import {
	checkStateFences,
	createStateFence,
	installStateFence,
	takeStateFenceViolations,
} from '../../src/state/stateFence.js';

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

	it('checks subscribers apart from the write that dispatched them', () => {
		const store = { items: [] };
		const listeners = [];
		const fence = createStateFence(store);
		const emit = fence.wrapEmit(event => listeners.forEach(listener => listener(event)));
		const facade = fence.wrapFacade('list', {
			add(item) {
				store.items.push(item);
				emit('added');
				store.items.push(`${item}-after`);
			},
			read() { return store.items; },
		});
		listeners.push(() => facade.read());
		listeners.push(() => facade.read().push('from a subscriber'));

		facade.add('a');

		expect(store.items).toEqual(['a', 'from a subscriber', 'a-after']);
		expect(takeStateFenceViolations()).toEqual([
			'State changed outside a facade write, after list.read and before the added subscribers returned. '
			+ 'A live getter result was probably mutated.',
		]);
	});

	it('lets subscribers write through facades during a dispatch', () => {
		const store = { count: 0, log: [] };
		const listeners = [];
		const fence = createStateFence(store);
		const emit = fence.wrapEmit(event => listeners.forEach(listener => listener(event)));
		const facade = fence.wrapFacade('counter', {
			increment() {
				store.count += 1;
				emit('incremented');
			},
			log(entry) { store.log.push(entry); },
		});
		listeners.push(() => facade.log(`count ${store.count}`));

		facade.increment();
		facade.increment();

		expect(store.log).toEqual(['count 1', 'count 2']);
		expect(takeStateFenceViolations()).toEqual([]);
	});

	it('treats an equal copy of a listed payload array as a change', () => {
		const store = { rows: [{ x: 1 }], other: [1] };
		const facade = createStateFence(store, { listPayloads: state => [state.rows] })
			.wrapFacade('data', { read: () => store });

		const swap = target => { target.rows = target.rows.slice(); };
		swap(facade.read());
		facade.read();
		const copyOther = target => { target.other = target.other.slice(); };
		copyOther(facade.read());
		facade.read();

		// Only the listed array is tracked by identity; an unlisted copy keeps
		// the same JSON and passes.
		expect(takeStateFenceViolations()).toEqual([
			'State changed outside a facade write, after data.read and before data.read. '
			+ 'A live getter result was probably mutated.',
		]);
	});

	it('keeps existing trackers when the fence is installed again', () => {
		const store = { count: 0 };
		const facade = createStateFence(store).wrapFacade('counter', createCounterFacade(store));
		facade.read();

		installStateFence();
		store.count = 1;
		checkStateFences('the end of the test');

		expect(takeStateFenceViolations()).toHaveLength(1);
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
			const emit = () => {};
			expect(fence.wrapEmit(emit)).toBe(emit);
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

	it('catches a subscriber that mutates a getter result during a write', () => {
		state.applyStateSnapshot({ data: { datasets: [], activeIndex: -1 }, panel: { charts: [], blocks: [] } });
		const unsubscribe = state.onStateChange(state.STATE_EVENTS.DATASET_ADDED, () => {
			const append = rows => rows.push({ x: 99 });
			append(state.getAllDatasets()[0].rows);
		});
		try {
			state.addDataset({ id: 'a', name: 'Sales.csv', rows: [{ x: 1 }], columns: [{ name: 'x', type: 'number' }], chartConfig: {} });
		} finally {
			unsubscribe();
		}

		expect(takeStateFenceViolations()).toEqual([
			`State changed outside a facade write, after data.getAllDatasets and before the ${state.STATE_EVENTS.DATASET_ADDED} subscribers returned. `
			+ 'A live getter result was probably mutated.',
		]);
	});

	it('catches dataset rows replaced by an equal copy', () => {
		loadDataset();
		const swap = dataset => { dataset.rows = dataset.rows.slice(); };
		swap(state.getAllDatasets()[0]);
		state.getPreviewRows();

		expect(takeStateFenceViolations()).toEqual([
			'State changed outside a facade write, after data.getAllDatasets and before ui.getPreviewRows. '
			+ 'A live getter result was probably mutated.',
		]);
	});

	it('accepts the partial writes of a hydration that throws', () => {
		loadDataset();
		expect(() => state.applyStateSnapshot({ panel: { charts: [null] } })).toThrow(TypeError);
		state.getAllDatasets();
		checkStateFences('the end of the test');

		expect(takeStateFenceViolations()).toEqual([]);
		state.applyStateSnapshot({ data: { datasets: [], activeIndex: -1 }, panel: { charts: [], blocks: [] } });
	});

	it('checks the direct readers getState and getPersistenceStateView', () => {
		loadDataset();
		const dataset = state.getAllDatasets()[0];
		const saved = dataset.rows;
		const clear = target => { target.rows = []; };

		clear(dataset);
		state.getState();
		dataset.rows = saved;
		state.getPersistenceStateView();

		expect(takeStateFenceViolations()).toEqual([
			'State changed outside a facade write, after data.getAllDatasets and before getState. '
			+ 'A live getter result was probably mutated.',
			'State changed outside a facade write, after data.getAllDatasets and before getPersistenceStateView. '
			+ 'A live getter result was probably mutated.',
		]);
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
