# Contributor Reference

Detailed contributor notes for CHIVE. Start with
[CONTRIBUTING.md](../../CONTRIBUTING.md); use this file when a change needs the
deeper rules behind documentation, JSDoc, architecture lint guards, testing,
or debugging.

| Field | Value |
|---|---|
| Audience | Contributors and maintainers changing code, tests, or documentation. |
| Source of truth | Detailed JSDoc conventions, lint guard explanations, testing notes, and debugging helpers. |
| Update when | Architecture guards, JSDoc style, test setup, or debug exports change. |

## Documentation And JSDoc Conventions

Public functions on the state core, services, and orchestrators carry JSDoc so
the IDE can read each function's contract without re-reading the file. Match the
existing style.

When moving, renaming, or adding documentation:

- Search for old file names and paths with `rg`.
- Check Markdown links changed by the edit.
- Update issue templates when a top-level or user-facing doc target changes.
- Update [Documentation hub](../README.md) when a user-facing or top-level doc
  is added, moved, or renamed.
- Update [Architecture reference](architecture-reference.md) when adding,
  removing, or renaming a state field, `appState.js` export, facade method,
  `STATE_EVENTS` constant, production emitter/subscriber, persistence schema
  identifier, guarded getter, or supported panel chart.

JSDoc rules:

- **Format:** `/** ... */` blocks, tab-indented. Use
  `@param {Type} name - description`. Use `@returns {Type} description` and
  omit it only when the function is `void`.
- **Minimum verbosity:** a 1-line summary plus `@param`/`@returns`. Add
  `@example`, `@fires`, `@throws`, `@deprecated`, or `@private` only where they
  convey something a reader could not infer from the signature.
- **Project typedefs** live in [`src/types.js`](../../src/types.js)
  (`AppState`, `Dataset`, `ChartConfig`, `PanelBlock`, `ChartSnapshot`,
  `StateEventType`, ...). Import via
  `@typedef {import('../types.js').Foo} Foo` at the top of the consuming file,
  then reference `Foo` unqualified downstream. Barrels do not propagate
  typedefs; always import from `src/types.js` directly. The path is relative
  to the consuming file, and `tests/lint/importPaths.test.js` fails when a
  move leaves one pointing at a missing file.
- **Type checking is opt-in per file.** `npm run typecheck` runs TypeScript
  over [`jsconfig.json`](../../jsconfig.json) in non-strict mode and reports
  errors only in files whose first line is `// @ts-check`. VS Code reads the
  same config, so the editor shows the same errors in those files. Today that
  covers `src/config/`, `src/data/`, `src/domain/charts/`,
  `src/domain/filters/`, `src/domain/panel/`, `src/features/settings/`,
  the files directly in `src/charts/`, and `src/types.js`. A new file in one of
  those folders starts with `// @ts-check`; any other file gets it once it type
  checks clean. A typedef is only verified where a checked file uses it, so
  opting in a file is also what protects the typedefs it reads. The direction
  is to turn `checkJs` on for all of `src/` once most files pass, marking the
  few that still fail with `// @ts-nocheck`. The check runs only in
  development and CI; production still serves `src/` unbuilt.
- **Mutable vs cloned returns:** functions that return a live state reference
  must say `"Live reference, do not mutate."` in the `@returns` description.
  Cloned returns say `"Deep clone."` Mutating a getter return bypasses the
  facade and breaks reactivity. See
  [`appState.js`](../../src/state/appState.js) for examples.
- **Captured vs frozen:** use “captured” or “detached” for panel data/config
  copied with `structuredClone`. Do not call the state object frozen unless the
  implementation actually applies `Object.freeze`; panel getters remain live
  references under the read-only policy.
- **Events:** use `@fires STATE_EVENTS.FOO`, with the constant name rather than
  the string literal. Functions that conditionally emit must say so in the
  description.
- **Facade-only-write invariant:** facade module banners reference
  `@see docs/development/architecture.md`. Exact state/facade/event details
  live in [Architecture reference](architecture-reference.md). Mutation helpers
  under `src/state/panel/` are `@internal` and must not be imported from
  outside `panelStateFacade.js`.
- **`@ts-check` is not enabled**, by choice. JSDoc here is documentation only;
  editors can use it for hover/intellisense without type validation.
- **No HTML site generation:** no typedoc or jsdoc CLI. Hover and source reading
  are the deliverable.

## Architecture Guard Details

The architecture invariants in [CONTRIBUTING.md](../../CONTRIBUTING.md) are
enforced partly by lint and partly by review.

**The renderer write-facade boundary is enforced by lint.** ESLint (`npm run lint`)
restricts renderer and DOM-builder files (the dataset workspace views and
dialogs, the panel feature presentation paths under `src/features/panel/`, and
the settings dialog; see
[`eslint.config.js`](../../eslint.config.js))
to the members listed in `APP_STATE_READS` in `eslint.config.js`: the current
focused getters (excluding persistence-only `getPersistenceStateView`),
`getState`, `onStateChange`, `STATE_EVENTS`, and `sanitizeChartName`. Importing
any write function from those directories is an error. If you need a write from
a renderer or DOM builder, route it through a feature controller (`panelController.js`,
the `ChartConfigWriter` a chart's controls write through, or an `app/bindings/`
workflow module), all outside the linted scope.
When a new renderer-safe read is added, update `APP_STATE_READS` in
`eslint.config.js`; reads meant for persistence, debug, or internal use are
not added there (`getPersistenceStateView` is the precedent).

**The browser entrypoint boundary is enforced by lint.** `src/entries/*.js`
import only from `src/app/` (and not from each other). Put initialization order in
`app/applicationInitializer.js`, render scheduling in
`app/renderCoordinator.js`, and debug-surface construction in
`app/debugApi.js`; do not wire features or services back into the entrypoint.

**Mutation of facade getter returns is blocked outside `src/state/`.** The
local `chive/no-facade-getter-mutation` rule
([`eslint-rules/no-facade-getter-mutation.js`](../../eslint-rules/no-facade-getter-mutation.js))
covers the mutable-ref getters in its `TRACKED_GETTERS` list: `getActiveDataset`,
`getAllDatasets`, `getPanelCharts`, `getChartSnapshot`, `getPanelPlacement`,
`getPanelBlocks`, `getState`, and `getPersistenceStateView`.
`getPersistenceStateView` is the save path's read-only live-reference view; treat
it exactly like the other live getters. The rule follows a getter result within
one module, inline (`getActiveDataset().X = y`), through variables and
destructuring (`const { rows } = getActiveDataset(); rows.push(x)`), through
further property hops, and into array elements (`[i]`, `.find()`, `for...of`,
and `forEach`-style callbacks). It reports assignment, update, `delete`,
in-place array methods, and `Object.assign`. It is scope-aware and
import-gated, and it exempts the facade internals under `src/state/` that
legitimately write the objects they own. It does not follow a live value into a
call argument, a return value, an object literal, or the elements of a shallow
copy. Those hand-offs are normal, so treat any value received from them as
read-only too and route writes through a facade method. When a getter is added
to `appState.js`, put it in `TRACKED_GETTERS` if it returns an object or array,
or in `PRIMITIVE_GETTERS` in the rule's test if it returns a primitive; that
test fails until the getter is classified.

**The state fence backs the rule up at test time.**
[`src/state/stateFence.js`](../../src/state/stateFence.js), turned on for every
test file by `tests/setup/stateFence.js`, fingerprints the state when a
sanctioned write finishes and compares it at the next checkpoint: the start of a
facade call, `getState` or `getPersistenceStateView`, the return of an event's
subscribers, and the end of each test. Subscribers run inside the write that
dispatched them, but they are checked on their own. The fingerprint includes the
identity of dataset rows and chart and placement snapshots, because persistence
deduplicates those by reference. A test fails when state changed in between,
whatever syntax did it, so the hand-offs the rule cannot follow are covered
wherever tests exercise them. The message names the checkpoints on either side
of the change, not the line that made it. Outside tests the fence is inert and facades are not wrapped.
A test that trips the fence on purpose must call `takeStateFenceViolations()`
before it ends.

**State-bus routing is a reviewed contract with drift coverage.** Callers of
`emitStateChange` and `onStateChange` use `STATE_EVENTS.*`; the registry itself
necessarily defines the string wire values, and tests may exercise literals.
Do not synchronously emit from a subscriber. When an owner truly needs a
follow-up mutation, use a lint-safe deferral such as
`window.queueMicrotask(() => { ... })`. The only production wildcard
subscription is in `src/services/persistence/autoSave.js`; feature/render
owners use typed subscriptions. Subscribing or unsubscribing from inside a
listener is safe and follows `EventTarget`-like rules, so teardown code can
detach without worrying about the emission in flight; the exact contract is in
[Event Registry](architecture-reference.md#event-registry).

**CI runs the full local check on every push and PR** through
`.github/workflows/lint-and-test.yml`, targeting `main` and `develop`.

CI runs `npm run check`, which executes JavaScript lint, CSS lint, the JSDoc
type check, tests, and the production build. The tests run with coverage, and the run fails when
statement, branch, function, or line coverage drops below the floors in
`vitest.config.js`. A coverage run over a subset of tests fails those floors,
so scope ad hoc runs with plain `npx vitest run <path>`. The CSS lint step is owned by
[Stylesheet organization](styles.md): it checks `src/styles/**/*.css`, ignores
vendored CSS, blocks on correctness errors, and keeps selector/custom property
naming conventions warning-only under the current policy.

CI then runs `npm run smoke`, which serves only the runtime file set and boots
the app in headless Chrome with no Vite in between. See
[Static hosting](../deployment/static-hosting.md#local-static-test).

## ESLint Guards

Beyond the no-write-during-render invariant (renderers do not write state during
render; chart config is canonicalized at the state boundaries via
`canonicalizeChartConfig`, so render never repairs it), `npm run lint` enforces
these rule classes in [`eslint.config.js`](../../eslint.config.js):

- **Raw-static deployment guards.** CHIVE is meant to run served raw from `src/`
  and `vendor/` with no build step, so bundler-/Vite-only import forms are hard
  errors. Banned forms include bare `d3` / `banana-i18n` imports, `https://esm.sh`
  runtime imports, the `?worker` / `?url` / `?raw` suffixes, and
  `import.meta.glob` / `import.meta.env`. `import.meta.url` stays allowed for
  workers and sample dataset asset URLs. Browser runtime dependencies should be vendored
  into `vendor/` with license files committed, then smoke-tested with a plain
  static server.
- **Pure-layer boundaries.** `utils/` and `config/` are leaf layers and may not
  import `app/`, `state/`, `features/`, `services/`, or `ui/`. Ownership-neutral
  `utils/` additionally may not import `domain/` or `charts/`. `domain/` has the
  higher-layer boundary and may not import the chart presentation layer under
  `src/charts/`; domain owner directories such as `domain/charts/` may depend
  on one another. Both `utils/` and `domain/` reject direct `document` and
  `window` access.
- **Composition-layer dependency direction.** `entries/` and `app/` are the composition
  layers: `features/` and `ui/` may not import either of them. `ui/` (ownerless
  browser UI mechanics such as feedback toasts and the dialog focus trap) is a
  strict leaf that imports only `config/`, `utils/`, `types.js`, or vendored
  modules. `tests/lint/boundaries.test.js` proves each boundary still fires,
  guarding against flat-config blocks silently dropping a pattern group.
  Reverse edges from general `state/`, `services/`, `workers/`, and `data/`
  modules into `ui/` are not yet lint-banned; no such edge exists today, and
  enforcing them requires careful flat-config restatements around
  `persistWorker.js`, so it is deferred to a later tranche. These restrictions
  do not claim that the complete repository import graph is a DAG.
- **DOM ID ownership.** Centralize an ID only when multiple modules consume it
  or it forms a contract with static HTML. Put that contract in the owner's
  `domIds.js` (`charts/workspaceDomIds.js` for chart workspace blocks). A
  single-module HTML contract may stay as an exported constant in that owner
  module; other single-use selectors stay literal-local. Cover static markup in
  `tests/staticHtml/parity.test.js`.
- **Panel state internals.** `src/state/panel/` may import only state,
  domain, config, utils, shared types, or vendored modules. Presentation,
  feature, chart, service, and legacy panel-subsystem imports are lint errors.
- **General hygiene, as warnings.** `no-unused-vars`, `prefer-const`, `no-var`,
  `eqeqeq`, and `curly` run as warnings, not errors, so editors keep them
  visually apart from the architecture, deployment, and correctness errors.
  They still gate merges: `npm run lint` runs with `--max-warnings 0`, which
  also fails on an `eslint-disable` comment that no longer suppresses anything.
- **`no-undef` is an error.** Browser and Web Worker globals are listed by
  hand in `eslint.config.js`, limited to the names `src/` uses, so an
  undeclared `name` or `event` is not read silently from `window`, and the
  first use of a new browser API is a prompt to check
  [browser support](browser-support.md). When you use a new API, add it to
  `SHARED_GLOBALS` if dedicated workers expose it too, or to
  `WINDOW_ONLY_GLOBALS` if they do not. Window-only globals are off for every
  module that runs in a worker, including the `utils/`, `domain/`, `config/`,
  and persistence modules the workers import, so a DOM reference there fails
  lint instead of throwing in the worker.
  `tests/lint/workerGlobals.test.js` walks each worker's import graph and
  fails when a module it reaches is not covered. It also checks each name's
  map against the `globals` dev dependency's browser data; lint never reads
  that package. If CHIVE stays stricter than the data on purpose, add the
  name and the reason to the test's `WINDOW_ONLY_BY_POLICY`.

## Where Do I Put New Code?

The code placement table, source tree layout, and naming vocabulary live in
the [Source map](source-map.md#where-do-i-put-new-code).

## Testing

- Framework: Vitest with the default Node environment.
- Files needing DOM opt into jsdom by declaring
  `// @vitest-environment jsdom` at the top.
- Tests live in `tests/` and mirror source ownership at the directory or
  package level; not every implementation file needs a one-to-one test file.
- Split multi-concern suites with a dotted concern suffix such as
  `<owner>.<concern>.test.js`.
- Put fixtures shared by sibling suites in `*.testSupport.js` modules. Vitest
  does not collect that suffix as a test suite.
- Patterns: `describe`/`it`/`expect`, `beforeEach` for state reset, and
  `vi.mock()` for mocking.

Vitest on Windows may fail all suites with
`Cannot read properties of undefined (reading 'config')` after file changes.
Clear the Vite/Vitest caches and rerun:

```powershell
Remove-Item -Recurse -Force node_modules/.vite, node_modules/.vitest
npm test
```

Bash equivalent:

```bash
rm -rf node_modules/.vite node_modules/.vitest
npm test
```

## Debugging

`app/applicationBootstrap.js` installs the lightweight `window.chiveDebug`
surface from `app/diagnosticApi.js` before importing the application. Errors
during application module loading or initialization therefore leave diagnostic
reads available. If the bootstrap itself cannot load, the dependency-free
startup guard still exposes recovery, but no diagnostic API can be installed.
The About page does not install this surface.

After successful startup, `app/debugApi.js` adds the full toolkit during an
idle task: state getters (`getState`, `getActiveDataset`, `getLoadedDatasets`),
facade mutators (`setActiveDatasetColumnSelection`, `updateDatasetConfig`), and
UI helpers (`switchTab`, `refreshView`, `showFeedback`, `showError`).

The early surface provides:

| Command | Result |
|---|---|
| `getStateSummary()` | Counts, active index, layout and sidebar mode; no row/snapshot cloning. `null` before its reader is available. |
| `getStartupStatus()` | Startup status, current/failing stage and timestamps. |
| `getErrorLog()` / `clearErrorLog()` | Read detached local error records / discard them. |
| `enableStateLog()` / `disableStateLog()` | Start/stop recording state-event metadata and printing it under `[chive:state]`. |
| `getStateLog()` / `clearStateLog()` | Read detached event records / discard them. Disabling preserves existing records; clearing does not disable recording. |
| `getDiagnosticReport()` | A shareable plain object using report schema version 1. |
| `exportDiagnosticReport()` | The same report serialized as formatted JSON. No download or transmission happens automatically. |

To investigate a surprising render:

```js
chiveDebug.enableStateLog();
// Reproduce the problem in the UI.
chiveDebug.getStateLog();
chiveDebug.getErrorLog(); // Local error messages and stacks.
chiveDebug.disableStateLog();
```

For a bug report, run `chiveDebug.exportDiagnosticReport()`. In a browser
DevTools console with the `copy` helper, use:

```js
copy(chiveDebug.exportDiagnosticReport());
```

Save the copied JSON as `chive-diagnostics.json` and attach it to the issue
alongside reproduction steps. Export before reloading: everything is held only
in memory for this page session, with at most 100 state events and 50 errors.
Event logging starts disabled; enabling it does not recover earlier events.
Error capture runs regardless of that setting, including internal listener,
scheduled-render, startup, persistence, uncaught and unhandled-rejection errors.
The native browser error behavior is not suppressed.

State events contain explicit metadata projections, such as indices, counts
and known configuration field names. They never retain the original payload.
Silent preview writes, arbitrary DOM interactions and render durations are not
captured. This is an event history, not a complete mutation journal or replay.

The report includes startup status, state summary, persistence availability,
latest load/save outcomes, worker mode and fallback history when using the
default backend, browser family/major version, and retained event/error
metadata. `unknown`/`null` means a reader is unavailable; `not-started` means
no operation has been attempted. Storage availability is a capability check,
not a successful-save guarantee. A `fallback` mode is also not proof of success:
check the load/save outcome. Application version is `null` because there is no
runtime build identifier; include the tested commit in the issue separately.

**Export policy:** uploaded rows, dataset/file/column names, arbitrary config
values, full browser URLs, raw exception messages and raw stacks are omitted.
Error reports keep type, timestamp, allowlisted error/event names and whether a
stack exists. Entire message/stack strings are omitted rather than attempting
to guess which substrings are uploaded values. Local `getErrorLog()` retains
up to 2,000 message characters and 8,000 stack characters per error; do not
attach that raw log without reviewing it. Ordinary state getters still expose
uploaded data locally and are not part of the shareable report.
