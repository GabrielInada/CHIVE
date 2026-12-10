/**
 * @fileoverview Forbid mutating a value returned by a CHIVE facade getter,
 * inline (`getActiveDataset().x = y`) or through a variable
 * (`const d = getActiveDataset(); d.x = y`).
 *
 * This rule is the only facade mutation guard, so TRACKED_GETTERS and
 * MUTATING_METHODS below are the single copy of both lists.
 * tests/eslint-rules/no-facade-getter-mutation.test.js fails when an
 * appState.js `get*` export is neither tracked nor known to return a primitive.
 *
 * Within one module the rule follows a getter result, and anything reached
 * from it, as a live value:
 *   - member reads at any depth, optional chains included, since a property
 *     of a live object is live too;
 *   - variables: plain and destructuring declarations, reassignment
 *     (`d = getActiveDataset()`), and further hops (`const c = d.chartConfig`);
 *   - elements: `[i]`, `.find()`, `.findLast()`, `.at()`, `for...of`
 *     variables, and the element parameter of array callbacks
 *     (`getAllDatasets().forEach(ds => ...)`).
 * It reports assignment, update, or `delete` of a live value's property, an
 * in-place array method call (MUTATING_METHODS) on a live value, and
 * `Object.assign(live, ...)`.
 *
 * It stops at copies (`slice()`, spread, rest elements, `structuredClone`),
 * even shallow ones whose elements are still live, and it does not follow a
 * live value into a call argument, a return value, or an object literal. Those hand-offs are common and legitimate (renderers
 * receive live datasets), so the read-only contract there rests on the
 * getters' JSDoc. Variables are tracked without control flow: a `let` once
 * bound to a live value stays live after it is reassigned to a copy.
 *
 * The rule is deliberately both scope-aware and import-gated:
 *   - Scope-aware: it flags only values derived from a facade getter call,
 *     resolved via scope references. A name/AST matcher on `.dataset.*` or
 *     `.push(` would wrongly flag the many DOM `el.dataset.x = y` writes
 *     across the codebase.
 *   - Import-gated: the getter must be imported from state/appState.js, and
 *     the call must resolve to that import. A DI-injected param named like a
 *     getter (as in state/panel/mutations.js) is not a facade getter.
 */

// Object- and array-returning appState.js getters whose results are read-only
// views. getState returns a clone, but its result is still not a legal write
// target. Primitive-returning getters are listed in the rule's test instead.
export const TRACKED_GETTERS = new Set([
	'getActiveDataset',
	'getAllDatasets',
	'getPanelCharts',
	'getChartSnapshot',
	'getPanelPlacement',
	'getPanelBlocks',
	'getState',
	'getPersistenceStateView',
]);

// A getter only counts as a facade getter when imported from the state core.
// This pattern is path-shaped, so it must be updated whenever the state core
// moves: a stale pattern matches nothing and silently disables the rule while
// this rule's own tests keep passing against the old fixture paths.
const FACADE_SOURCE_RE = /(?:^|\/)state\/appState\.js$/;

// Array methods that mutate the receiver in place.
export const MUTATING_METHODS = new Set([
	'push', 'pop', 'shift', 'unshift', 'splice',
	'sort', 'reverse', 'fill', 'copyWithin',
]);

// Array methods that return one element of the receiver.
const ELEMENT_METHODS = new Set(['find', 'findLast', 'at']);

// Array methods whose callback receives elements of the receiver, mapped to
// the position of the element parameter.
const CALLBACK_ELEMENT_PARAM = new Map([
	['forEach', 0], ['map', 0], ['flatMap', 0], ['filter', 0],
	['find', 0], ['findLast', 0], ['findIndex', 0], ['findLastIndex', 0],
	['some', 0], ['every', 0], ['reduce', 1], ['reduceRight', 1],
]);

// Called without an initial value, these pass an element as the first
// accumulator, so their parameter 0 is live as well.
const REDUCE_METHODS = new Set(['reduce', 'reduceRight']);

// Assignment operators that can store the right-hand value in the left
// target. Arithmetic forms such as += produce a new value instead.
const BINDING_OPERATORS = new Set(['=', '||=', '??=', '&&=']);

function isObjectAssign(callee) {
	return (
		callee.type === 'MemberExpression' &&
		!callee.computed &&
		callee.object.type === 'Identifier' &&
		callee.object.name === 'Object' &&
		callee.property.type === 'Identifier' &&
		callee.property.name === 'assign'
	);
}

function staticPropertyName(member) {
	return !member.computed && member.property.type === 'Identifier'
		? member.property.name
		: null;
}

function isFunction(node) {
	return node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression';
}

export default {
	meta: {
		type: 'problem',
		docs: {
			description:
				'Disallow mutating a value returned by a CHIVE facade getter.',
		},
		schema: [],
		messages: {
			facadeMutation:
				'Mutating a facade getter return is forbidden, these are read-only views. ' +
				'Use the corresponding facade write method (updateActiveDatasetConfig, ' +
				'addChartSnapshot, …). See CONTRIBUTING.md §Architecture invariants.',
		},
	},

	create(context) {
		const sourceCode = context.sourceCode;
		const getterImports = new Set();
		const namespaceImports = new Set();
		const liveVariables = new Set();
		const pending = [];
		const reported = new Set();

		function report(node) {
			if (reported.has(node)) return;
			reported.add(node);
			context.report({ node, messageId: 'facadeMutation' });
		}

		function resolve(identifier) {
			for (let scope = sourceCode.getScope(identifier); scope; scope = scope.upper) {
				const variable = scope.set.get(identifier.name);
				if (variable) return variable;
			}
			return null;
		}

		function markLive(variable) {
			if (!variable || liveVariables.has(variable)) return;
			liveVariables.add(variable);
			pending.push(variable);
		}

		// Bind every name in a pattern that receives a live value. Rest
		// elements collect into a fresh object or array, so they are copies.
		function bindPattern(pattern) {
			if (!pattern) return;
			if (pattern.type === 'Identifier') {
				markLive(resolve(pattern));
			} else if (pattern.type === 'ObjectPattern') {
				for (const property of pattern.properties) {
					if (property.type === 'Property') bindPattern(property.value);
				}
			} else if (pattern.type === 'ArrayPattern') {
				for (const element of pattern.elements) {
					if (element?.type !== 'RestElement') bindPattern(element);
				}
			} else if (pattern.type === 'AssignmentPattern') {
				bindPattern(pattern.left);
			}
		}

		// Walk up from a live expression and report the mutation it reaches,
		// or record the variables it flows into.
		function follow(start) {
			let node = start;
			for (;;) {
				const parent = node.parent;
				switch (parent.type) {
					case 'ChainExpression':
						node = parent;
						continue;

					case 'MemberExpression':
						if (parent.object !== node) return;
						node = parent;
						continue;

					case 'CallExpression': {
						if (parent.callee !== node) {
							if (parent.arguments[0] === node && isObjectAssign(parent.callee)) {
								report(parent);
							}
							return;
						}
						if (node.type !== 'MemberExpression') return;
						const method = staticPropertyName(node);
						if (MUTATING_METHODS.has(method)) {
							report(parent);
							return;
						}
						if (CALLBACK_ELEMENT_PARAM.has(method) && isFunction(parent.arguments[0])) {
							const params = parent.arguments[0].params;
							bindPattern(params[CALLBACK_ELEMENT_PARAM.get(method)]);
							if (REDUCE_METHODS.has(method) && parent.arguments.length === 1) bindPattern(params[0]);
						}
						if (!ELEMENT_METHODS.has(method)) return;
						node = parent;
						continue;
					}

					case 'AssignmentExpression':
						if (parent.left === node) {
							if (node !== start) report(parent);
						} else if (BINDING_OPERATORS.has(parent.operator)) {
							bindPattern(parent.left);
						}
						return;

					case 'UpdateExpression':
						if (node !== start) report(parent);
						return;

					case 'UnaryExpression':
						if (parent.operator === 'delete' && node !== start) report(parent);
						return;

					case 'VariableDeclarator':
						if (parent.init === node) bindPattern(parent.id);
						return;

					case 'ForOfStatement':
						if (parent.right === node) {
							bindPattern(parent.left.type === 'VariableDeclaration'
								? parent.left.declarations[0].id
								: parent.left);
						}
						return;

					// `live && x` never yields the live left operand.
					case 'LogicalExpression':
						if (parent.operator === '&&' && parent.left === node) return;
						node = parent;
						continue;

					case 'ConditionalExpression':
						if (parent.test === node) return;
						node = parent;
						continue;

					default:
						return;
				}
			}
		}

		return {
			ImportDeclaration(node) {
				if (typeof node.source.value !== 'string') return;
				if (!FACADE_SOURCE_RE.test(node.source.value)) return;
				for (const spec of node.specifiers) {
					if (
						spec.type === 'ImportSpecifier' &&
						spec.imported.type === 'Identifier' &&
						TRACKED_GETTERS.has(spec.imported.name)
					) {
						for (const variable of sourceCode.getDeclaredVariables(spec)) getterImports.add(variable);
					} else if (spec.type === 'ImportNamespaceSpecifier') {
						for (const variable of sourceCode.getDeclaredVariables(spec)) namespaceImports.add(variable);
					}
				}
			},

			// Seed from every call that resolves to a getter import (a shadowing
			// local of the same name has its own variable), then follow the
			// variables those results flow into until no new one appears.
			'Program:exit'() {
				for (const variable of getterImports) {
					for (const { identifier } of variable.references) {
						const call = identifier.parent;
						if (call.type === 'CallExpression' && call.callee === identifier) follow(call);
					}
				}
				for (const variable of namespaceImports) {
					for (const { identifier } of variable.references) {
						const member = identifier.parent;
						if (
							member.type === 'MemberExpression' &&
							member.object === identifier &&
							TRACKED_GETTERS.has(staticPropertyName(member)) &&
							member.parent.type === 'CallExpression' &&
							member.parent.callee === member
						) {
							follow(member.parent);
						}
					}
				}
				while (pending.length > 0) {
					for (const ref of pending.pop().references) {
						if (ref.isRead()) follow(ref.identifier);
					}
				}
			},
		};
	},
};
