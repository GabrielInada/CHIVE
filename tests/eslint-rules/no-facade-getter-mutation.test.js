import { RuleTester } from 'eslint';
import { describe, expect, it } from 'vitest';
import rule, { TRACKED_GETTERS } from '../../eslint-rules/no-facade-getter-mutation.js';
import * as appState from '../../src/state/appState.js';

// appState.js getters that return primitives, so their results cannot be
// mutated. Every other `get*` export must be in the rule's TRACKED_GETTERS.
const PRIMITIVE_GETTERS = ['getActiveDatasetIndex', 'getPreviewRows'];

describe('tracked getter list', () => {
	const getterExports = Object.keys(appState)
		.filter(name => /^get[A-Z]/.test(name) && typeof appState[name] === 'function');

	it('classifies every appState.js get* export', () => {
		const unclassified = getterExports
			.filter(name => !TRACKED_GETTERS.has(name) && !PRIMITIVE_GETTERS.includes(name));
		// An object- or array-returning getter belongs in TRACKED_GETTERS
		// (eslint-rules/no-facade-getter-mutation.js); a primitive one here.
		expect(unclassified).toEqual([]);
	});

	it('names only live appState.js exports', () => {
		const stale = [...TRACKED_GETTERS, ...PRIMITIVE_GETTERS]
			.filter(name => !getterExports.includes(name));
		expect(stale).toEqual([]);
	});

	it.each(PRIMITIVE_GETTERS)('%s returns a primitive', name => {
		const value = appState[name]();
		expect(value === null || typeof value !== 'object').toBe(true);
	});
});

// RuleTester drives test cases through describe/it; Vitest does not expose
// those as globals (tests import them), so wire them up explicitly.
RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({
	languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
});

const FROM_APPSTATE = "import { getActiveDataset, getAllDatasets, getPanelBlocks, getState } from '../state/appState.js';";

ruleTester.run('no-facade-getter-mutation', rule, {
	valid: [
		// Inline read (no alias), never a mutation.
		`${FROM_APPSTATE}\nconst n = getActiveDataset().name;`,

		// Aliased but read-only.
		`${FROM_APPSTATE}\nconst d = getActiveDataset();\nconst n = d.name;\nconst c = d.chartConfig.color;`,

		// KEY false-positive lock: DOM HTMLElement.dataset writes are unrelated
		// to the facade alias and must not be flagged, even alongside a facade
		// read in the same module.
		`${FROM_APPSTATE}\nconst d = getActiveDataset();\nconst label = d.name;\nconst el = document.createElement('div');\nel.dataset.idx = '1';\nel.dataset.action = 'x';`,

		// Mutation of a non-facade local.
		`const obj = {};\nobj.x = 1;\nobj.items = [];`,

		// Import-gating lock: a DI-injected param named like a getter is NOT a
		// facade import, so mutating its (aliased) return is allowed.
		`function build(getChartSnapshot) {\n\tconst c = getChartSnapshot(1);\n\tc.title = 'x';\n}`,

		// Getter with a matching name but imported from an unrelated module.
		`import { getActiveDataset } from '../utils/helpers.js';\nconst d = getActiveDataset();\nd.x = 1;`,

		// Aliased getter, read-only.
		`${FROM_APPSTATE}\nconst s = getState();\nconst mode = s.ui.sidebarMode;`,

		// Passing the alias to a function is not a direct mutation (out of scope).
		`${FROM_APPSTATE}\nconst blocks = getPanelBlocks();\nrender(blocks);\nconst first = blocks[0];`,

		// The live-ref persistence state view getter, read-only.
		`import { getPersistenceStateView } from '../state/appState.js';\nconst s = getPersistenceStateView();\nconst n = s.ui.previewRows;`,

		// Inline reads, including optional chains and element access.
		`${FROM_APPSTATE}\nconst c = getActiveDataset()?.chartConfig?.bar?.color;\nconst first = getPanelBlocks()[0].id;`,

		// Copies stop the trail: slice, spread, rest elements, structuredClone.
		`${FROM_APPSTATE}\nconst sorted = getAllDatasets().slice().sort();\nconst rows = [...getActiveDataset().rows];\nrows.push(1);`,
		`${FROM_APPSTATE}\nconst copy = { ...getActiveDataset() };\ncopy.name = 'x';\nconst clone = structuredClone(getActiveDataset());\nclone.name = 'x';`,
		`${FROM_APPSTATE}\nconst { name, ...rest } = getActiveDataset();\nrest.name = name;\nconst [head, ...tail] = getAllDatasets();\ntail.push(head.id);`,

		// A primitive read into a local, then reassigned, is not a mutation.
		`${FROM_APPSTATE}\nlet count = getActiveDataset().rows.length;\ncount++;\ncount += 1;\ncount = 0;`,

		// Reassigning the variable itself is not a mutation of the getter result.
		`${FROM_APPSTATE}\nlet d = getActiveDataset();\nd = null;`,

		// Hand-offs are out of scope, inline or through an alias.
		`${FROM_APPSTATE}\nrender(getActiveDataset());\nconst blocks = getPanelBlocks();\nlayout(blocks.find(b => b.id === 1));`,

		// A callback passed to a user function is a hand-off too.
		`${FROM_APPSTATE}\nwhen(getActiveDataset(), ds => { ds.name = 'x'; });`,

		// \`live && x\` yields x, not the live value.
		`${FROM_APPSTATE}\nconst el = getActiveDataset() && document.createElement('div');\nel.dataset.x = '1';`,

		// With an initial value the accumulator starts as that value, not an element.
		`${FROM_APPSTATE}\ngetAllDatasets().reduce((acc, ds) => { acc.count = ds.rows.length; return acc; }, {});`,

		// A local function shadowing the imported getter is not the facade.
		`${FROM_APPSTATE}\nfunction run(getActiveDataset) {\n\tgetActiveDataset().name = 'x';\n}`,

		// Known gap (see the rule banner): a shallow copy's elements are still
		// live, but the rule stops at the copy.
		`${FROM_APPSTATE}\nconst found = getAllDatasets().slice().find(d => d.id);\nfound.name = 'x';`,
	],

	invalid: [
		// Aliased assignment, depth 1.
		{
			code: `${FROM_APPSTATE}\nconst d = getActiveDataset();\nd.chartConfig = {};`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		// Aliased assignment, depth 2.
		{
			code: `${FROM_APPSTATE}\nconst d = getActiveDataset();\nd.chartConfig.color = 'red';`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		// Computed assignment.
		{
			code: `${FROM_APPSTATE}\nconst d = getActiveDataset();\nd['chartConfig'] = {};`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		// Update expression.
		{
			code: `${FROM_APPSTATE}\nconst d = getActiveDataset();\nd.count++;`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		// delete.
		{
			code: `${FROM_APPSTATE}\nconst d = getActiveDataset();\ndelete d.chartConfig;`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		// Mutating array method on the alias.
		{
			code: `${FROM_APPSTATE}\nconst all = getAllDatasets();\nall.push({});`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		{
			code: `${FROM_APPSTATE}\nconst all = getAllDatasets();\nall.splice(0, 1);`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		// Object.assign(alias, …).
		{
			code: `${FROM_APPSTATE}\nconst d = getActiveDataset();\nObject.assign(d, { x: 1 });`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		// Aliased getter, mutated via an in-place array method.
		{
			code: `${FROM_APPSTATE}\nconst blocks = getPanelBlocks();\nblocks.sort();`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		// `as`-renamed import is still tracked by its local name.
		{
			code: `import { getState as gs } from '../state/appState.js';\nconst s = gs();\ns.ui = {};`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		// The live-ref persistence state view getter, mutated through an alias.
		{
			code: `import { getPersistenceStateView } from '../state/appState.js';\nconst s = getPersistenceStateView();\ns.data.datasets.push({});`,
			errors: [{ messageId: 'facadeMutation' }],
		},

		// Inline forms, formerly the no-restricted-syntax selectors' job, now at
		// any depth and for every write kind.
		...[
			'getActiveDataset().name = 1;',
			"getActiveDataset()['name'] = 1;",
			'getActiveDataset().a.b.c.d = 1;',
			'getActiveDataset().chartConfig.bar.color ??= 1;',
			'getActiveDataset().count++;',
			'delete getActiveDataset().name;',
			'Object.assign(getActiveDataset(), {});',
			'Object.assign(getActiveDataset().chartConfig, {});',
			'getAllDatasets().push({});',
			'getActiveDataset().a.b.c.rows.sort();',
			'getActiveDataset()?.rows.push(1);',
			'getChartSnapshot(1).title = 1;',
		].map(line => ({
			code: `import { getActiveDataset, getAllDatasets, getChartSnapshot } from '../state/appState.js';\n${line}`,
			errors: [{ messageId: 'facadeMutation' }],
		})),

		// Destructuring, nested and with defaults.
		{
			code: `${FROM_APPSTATE}\nconst { rows } = getActiveDataset();\nrows.push(1);`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		{
			code: `${FROM_APPSTATE}\nconst { chartConfig: { bar = {} } } = getActiveDataset();\nbar.color = 'red';`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		{
			code: `${FROM_APPSTATE}\nconst [first] = getAllDatasets();\nfirst.name = 'x';`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		{
			code: `${FROM_APPSTATE}\nlet rows;\n({ rows } = getActiveDataset());\nrows.length = 0;`,
			errors: [{ messageId: 'facadeMutation' }],
		},

		// Second and third hops (the gap documented before this rule followed them).
		{
			code: `${FROM_APPSTATE}\nconst c = getActiveDataset().chartConfig;\nc.color = 'red';`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		{
			code: `${FROM_APPSTATE}\nconst d = getActiveDataset();\nconst r = d.rows;\nconst again = r;\nagain.push(1);`,
			errors: [{ messageId: 'facadeMutation' }],
		},

		// Reassignment into an existing variable, plain and conditional.
		{
			code: `${FROM_APPSTATE}\nlet d;\nd = getActiveDataset();\nd.name = 'x';`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		{
			code: `${FROM_APPSTATE}\nconst d = flag ? getActiveDataset() : fallback;\nd.name = 'x';`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		{
			code: `${FROM_APPSTATE}\nconst d = getActiveDataset() || {};\nd.name = 'x';`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		// Logical assignment can store the live value: `d &&= live` does when d
		// is truthy, and `||=` and `??=` do when d is falsy or nullish.
		...['||=', '??=', '&&='].map(operator => ({
			code: `${FROM_APPSTATE}\nlet d = {};\nd ${operator} getActiveDataset();\nd.name = 'x';`,
			errors: [{ messageId: 'facadeMutation' }],
		})),

		// Elements: index, element methods, for...of, callback parameters.
		{
			code: `${FROM_APPSTATE}\nconst b = getPanelBlocks()[0];\nb.height = 1;`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		{
			code: `${FROM_APPSTATE}\nconst b = getPanelBlocks().find(x => x.id === 1);\nb.height = 1;`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		{
			code: `${FROM_APPSTATE}\ngetPanelBlocks().at(-1).height = 1;`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		{
			code: `${FROM_APPSTATE}\nfor (const ds of getAllDatasets()) {\n\tds.name = 'x';\n}`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		{
			code: `${FROM_APPSTATE}\ngetAllDatasets().forEach(({ rows }) => rows.pop());`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		{
			code: `${FROM_APPSTATE}\ngetAllDatasets().reduce((sum, ds) => { ds.seen = true; return sum; }, 0);`,
			errors: [{ messageId: 'facadeMutation' }],
		},
		// Without an initial value the accumulator starts as an element.
		...['reduce', 'reduceRight'].map(method => ({
			code: `${FROM_APPSTATE}\ngetAllDatasets().${method}((first, ds) => { first.name = ds.name; return first; });`,
			errors: [{ messageId: 'facadeMutation' }],
		})),
		{
			code: `${FROM_APPSTATE}\nconst blocks = getPanelBlocks();\nblocks.map(function (block) { block.height = 1; });`,
			errors: [{ messageId: 'facadeMutation' }],
		},

		// Namespace import.
		{
			code: `import * as state from '../state/appState.js';\nstate.getActiveDataset().name = 'x';\nconst all = state.getAllDatasets();\nall.pop();`,
			errors: [{ messageId: 'facadeMutation' }, { messageId: 'facadeMutation' }],
		},
	],
});
