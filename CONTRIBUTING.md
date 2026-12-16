# Contributing to CHIVE

Welcome. This document is the contributor's rulebook. Read it before opening your first PR.

For end-user setup and deployment, see [README.md](README.md) and the [documentation hub](docs/README.md). For the architectural shape of the codebase, see [Architecture overview](docs/development/architecture.md). For exact state, facade, event, and subscriber details, see [Architecture reference](docs/development/architecture-reference.md). For source tree layout, naming, and code placement, see the [Source map](docs/development/source-map.md). For detailed JSDoc, lint, testing, and debugging notes, see [Contributor reference](docs/development/contributor-reference.md).

> [!CAUTION]
> Issues and PRs that don't follow the guidelines below may be closed until they match the expected shape.

## Bug report

Open a [bug report issue](https://github.com/GabrielInada/CHIVE/issues/new?template=bug_report.md) and fill in the template: what you observed, what you expected, and the smallest reproduction you can capture (steps, dataset, browser). The `bug` label is attached automatically.

## Feature proposal

Open a [feature proposal issue](https://github.com/GabrielInada/CHIVE/issues/new?template=feature_request.md) and fill in the template: the problem it solves, the user it serves, and how you'd expect it to behave. The `feature` label is attached automatically.

## Question

Not a bug or a feature? Start a [Q&A discussion](https://github.com/GabrielInada/CHIVE/discussions/new) instead of opening an issue.

## Documentation update

Open a [documentation issue](https://github.com/GabrielInada/CHIVE/issues/new?template=documentation-update.md) pointing at the section that needs work and what's wrong (stale, missing, unclear). The `documentation` label is attached automatically.

## Development

CHIVE is plain JavaScript (browser ES modules, no TypeScript) designed for static hosting without a required build step. Vite is the local dev server and optional build/preview tool; Vitest runs the automated test suite. Develop changes in this order:

CHIVE adopts features that are [Baseline Widely available](docs/development/browser-support.md). Baseline Newly available features need a tested feature-detected fallback; do not introduce a polyfill or runtime dependency only to adopt an early feature.

1. Make sure your PR has a bug report, feature proposal, or documentation issue associated with it. If not, open one first.
2. Fork the repo and clone your fork to your machine.
3. Install an active Node.js LTS release that satisfies the engine requirements of the locked dependencies, then install the NPM dependencies with `npm install`. If install or local tooling reports an unsupported Node.js version, switch to a newer active LTS release before continuing.
4. Create a branch from `develop` using the pattern `feat/<short-name>` (see [Branching workflow](#branching-workflow) below).
5. Make your changes in `src/`, then add or update tests in `tests/` mirroring the directory structure.
6. Run the focused checks while iterating: `npm run lint`, `npm run lint:css`, and `npm test`. Fix errors and warnings alike: `npm run lint` fails on any warning, so general hygiene warnings fail CI too.
7. Before opening the PR, run `npm run check`. It executes the complete local CI contract in one command: JavaScript lint, CSS lint, the JSDoc type check, tests with coverage thresholds, and the production build.
8. Run `npm run dev` and smoke-check the affected feature in a browser at <http://localhost:5173>.
9. If your change touches imports, workers, assets, deployment, or runtime dependency loading, run a production-style static smoke test from the project root: `python -m http.server 8080`, then open <http://localhost:8080/>. This catches the raw-static deployment issues described in [ESLint guards](docs/development/contributor-reference.md#eslint-guards).
10. Open a pull request against the **[`develop`](https://github.com/GabrielInada/CHIVE/tree/develop)** branch.

Common commands:

```bash
npm run dev          # Start Vite dev server (http://localhost:5173)
npm run build        # Optional Vite production build -> dist/
npm run preview      # Preview the optional Vite build
npm run check        # Full local CI contract: lint, CSS lint, type check, tests with coverage, build
npm run lint         # Run ESLint architecture/deployment guards
npm run lint:fix     # Apply safe automatic lint fixes; architecture errors usually need manual fixes
npm run lint:css     # Run Stylelint CSS correctness checks
npm run lint:css:fix # Apply safe Stylelint fixes
npm run typecheck    # Check JSDoc types in files that start with // @ts-check
npm run verify:vendor # Check vendored runtime files against package-lock
npm test             # Run all tests once (vitest run)
npm run test:coverage # Run tests, write a coverage report, and enforce the floors in vitest.config.js
npm run test:watch   # Tests in watch mode
npm run smoke        # Boot the raw-static app in headless Chrome (needs Chrome)
```

Before opening a PR, check that:

- The PR links the relevant bug report, feature proposal, or documentation issue: `Closes #123` when it fully resolves the issue, `Refs #123` when it is part of the work. Use the same keyword in the commit message. The issue closes when the commit reaches `main` at the next promotion, so a fixed issue can stay open for a few days after its PR merges.
- Tests were added or updated when behavior changed.
- `npm run lint` passes without errors.
- `npm run lint:css` passes without errors when CSS changed.
- `npm test` passes.
- `npm run check` passes the full CI contract in one command.
- The affected feature was smoke-checked with `npm run dev`.
- `npm run smoke` passes if the change affects raw-static runtime behavior.

## Branching workflow

- `main`: production/stable branch (default)
- `develop`: integration/staging branch for testing before main
- `feat/*`: feature branches; each new feature uses pattern `feat/branchName`
- **Workflow:** Feature branches → PR to `develop` → tested → PR to `main`

## Commit & PR conventions

- Commit messages are in English.
- PR titles into `develop` start with a type: `feat:`, `fix:`, `perf:`, `docs:`, `refactor:`, `test:`, `chore:`, `ci:` or `build:`, with an optional scope such as `chore(deps):`. Add `!` before the colon for a breaking change, such as `feat!:`. A check labels the PR from the prefix and fails without one. PRs from forks are checked but labeled by a maintainer, because their workflow token is read-only. The labels group the [release notes](.github/release.yml).
- PRs target `develop`, never `main` directly. The only thing that lands on `main` is a merge from `develop` after it has been tested.
- Keep PRs scoped; if you discover unrelated cleanup, open a separate branch.

## Releases

Every promotion from `develop` to `main` is a release, tagged `vX.Y.Z` on `main`. The labels of the pull requests merged since the last tag set the version: below 1.0.0, `feature` or `breaking` bumps the minor and anything else bumps the patch. From 1.0.0, `breaking` bumps the major. 1.0.0 itself is set by hand after a recorded decision.

1. On a branch from `develop`, run `npm run release:prepare`. It writes the next version to `package.json`, `package-lock.json` and `CITATION.cff` and lists the pull requests it counted.
2. Open it as `chore: prepare release X.Y.Z` into `develop` and merge it.
3. Open the promotion PR from `develop` to `main`. The "Release version" check recomputes the version and fails if a file disagrees, for example when another PR merged after step 1. Run step 1 again in that case.
4. Merging the promotion tags the version and publishes the release with notes generated from [.github/release.yml](.github/release.yml). A file in [.github/release-notes/](.github/release-notes/) named after the tag replaces the generated notes. The workflow refuses a tag that already exists.

## Code conventions

- **CSS class names use English kebab-case:** `.panel-`, `.table-`, `.chart-`, modifiers like `.active`, `.loaded`, `.empty`
- **CSS architecture:** Cascade layers ordered: foundation → controls → data-view → visual-output → feedback. Stylelint checks project-owned CSS under `src/styles/`; vendor CSS is not linted. See [Stylesheet organization](docs/development/styles.md) for details.
- **Module exports:** camelCase for functions, PascalCase for classes
- **Dependency injection:** Event handlers and render functions are passed as callbacks for testability and to avoid circular dependencies
- **State reads:** when adding or changing a call site that needs only a primitive or small derived value, prefer a focused selector (`getActiveDatasetIndex()`, `getPreviewRows()`) over pulling a whole live object from a getter. See the [live-reference read policy](docs/development/architecture-reference.md#live-reference-read-policy)
- **Result pattern:** Functions returning success/failure use `ok(data)` / `fail(reason)` from `src/utils/result.js`
- **DOM IDs:** Centralize IDs only when multiple modules consume them or static HTML defines the contract. Put shared contracts in the owner's `domIds.js` (`src/charts/workspaceDomIds.js` for chart workspace blocks). A single-module HTML contract may stay as an exported constant in its owner module; other single-use selectors stay literal-local. Update `tests/staticHtml/parity.test.js`
- **Color utilities:** Use shared functions from `src/utils/colorUtils.js`; never duplicate hex/rgb conversion logic
- **Chart controls:** Declare each control once, as a description of its config key, widget, label, options, and when it is disabled; `src/charts/shared/controls/describedControls.js` builds it and wires it to the chart's `ChartConfigWriter`. Bar and treemap are the models (`src/charts/<type>/controls/descriptions.js`); the category charts share their measure, value-column, and Top-N selects through `src/charts/shared/controls/categoryControls.js`, the 3D scatter and TIN their axis selects through `axisControls.js`, and pie and network their Reset Zoom button through `zoomControls.js`. Use `toValue` to store something other than the input's value and `toPatch` for a control that writes more than its own key; an enumerated setting's select takes its values from the chart definition's `allowedValues`, so give only the labels (message keys, or `optionText` for labels that are not messages). A key `block.setting` names a setting inside a block, such as scatter's `regression.mode`. `shownWhen` builds a control only in the states it applies to. A control no widget covers is a `custom` description whose `build` creates and wires its elements, as in pie's and bubble's `controls/customControls.js`. The widget decides how it writes: a color input previews (`writer.preview`) while the picker is open, every other widget commits (`writer.commit`) on `change`. Chart packages never import state
- **Dataset upload, join, and sample dataset flows:** `src/features/datasetWorkspace/datasetController.js` stays the public entry point, and every flow adds its dataset through the shared intake in `src/features/datasetWorkspace/workflows/intake.js`; views and dialogs remain callback-driven and do not write durable state directly
- **No TypeScript:** plain JS with ES modules. ESLint exists, but its config is intentionally narrow and architecture-focused.

## Translations and sample datasets

- For UI strings, update `src/i18n/en.json`, `src/i18n/pt-BR.json`, and `src/i18n/qqq.json` together. See [Translation Contributor Guide](docs/development/i18n.md).
- For bundled sample datasets, add files under `src/data/sampleDatasets/`, register them in `src/data/sampleDatasetCatalog.js`, and add the required translation keys. See [Sample Dataset Contributor Guide](docs/development/sample-datasets.md).

## Documentation conventions

Public functions on the state core, services, and orchestrators carry JSDoc so the IDE can read each function's contract without re-reading the file. Keep JSDoc and docs close to the existing style.

When moving, renaming, or adding documentation:

- Search for old file names and paths with `rg`.
- Check Markdown links changed by the edit.
- Update issue templates when a top-level or user-facing doc target changes.
- Update the documentation hub when a user-facing or top-level doc is added, moved, or renamed.
- Update [Architecture reference](docs/development/architecture-reference.md) when adding, removing, or renaming a state field, `appState.js` export, facade method, `STATE_EVENTS` constant, production emitter/subscriber, persistence schema identifier, guarded getter, or supported panel chart.

For exact JSDoc rules and documentation maintenance notes, see
[Contributor reference](docs/development/contributor-reference.md#documentation-and-jsdoc-conventions).

## Architecture invariants: do not break

These are maintained contributor rules. Some are lint-enforced and the exact
state/event registries are covered by documentation drift tests. See
[Architecture overview](docs/development/architecture.md) for the ownership
model.

- All writes to application state go through a facade. Never assign to `dataset.*`, `appState.*`, or anything returned from a getter (`getActiveDataset()`, `getAllDatasets()`, `getPanelCharts()`, …).
- State-bus callers use `STATE_EVENTS.*` instead of string wire values. The registry in `stateEvents.js` necessarily defines those literals, and tests intentionally use literals when exercising the wire contract.
- Subscribers must not synchronously emit a state event from inside their callback (re-entrancy loop). Use a lint-safe deferred follow-up such as `window.queueMicrotask(() => { ... })` when the owning flow genuinely needs one.
- Make chart config valid at the state boundaries, not during render. `canonicalizeChartConfig` runs during persistence normalization, `addDataset`, the emitting config writes (`updateActiveDatasetConfig`, `setActiveChartType`), and defensively in `applyStateSnapshot`; render never repairs config. Persistence restore canonicalizes memory but does not rewrite existing SQLite bytes until a later successful project save. Reserve `transformActiveDatasetConfigSilently` (writes without emitting) for the intentional non-emitting live-preview writes (color picker, chart-height drag).
- Keep `panel.layout` equal to the authoritative first block's template; it is a persisted compatibility mirror, not an independent layout choice. Panel chart captures survive source-dataset removal with their slot assignments intact.
- Renderers and DOM builders do not call write facades. They read durable state via getters and derive DOM from it; user input is surfaced through callbacks injected by a feature controller or workflow owner (e.g. `panelController`, an `app/bindings/` workflow module, or a chart's controls, which write through their `ChartConfigWriter`). Module-local transient UI state (search query, dialog draft, focus anchor) is allowed; durable application state goes through a facade.
- `STATE_EVENTS.WILDCARD === '*'` is reserved for sink-style state-bus consumers. The only current production subscriber is `src/services/persistence/autoSave.js`, reached publicly through `services/persistence.js`. Do not subscribe from feature controllers/managers, renderers, or `app/renderCoordinator.js`; use a typed subscription.

Lint guard details and the known aliasing gap are documented in
[Contributor reference](docs/development/contributor-reference.md#architecture-guard-details).

## Where do I put new code?

See the [Source map](docs/development/source-map.md#where-do-i-put-new-code)
for the code placement table, the source tree layout, and the naming
vocabulary.

## Testing

Run `npm run lint` and `npm test` while iterating, then run `npm run check`
before opening a PR. Add or update tests in `tests/` when behavior changes,
mirroring the `src/` directory structure. For jsdom setup, mocking patterns, and the
Windows stale-cache workaround, see
[Contributor reference](docs/development/contributor-reference.md#testing).

## Debugging

Use `window.chiveDebug` for state reads, selected facade mutators, UI helpers,
and state-event logging. See
[Contributor reference](docs/development/contributor-reference.md#debugging) for
the exposed entries and state-log workflow.
