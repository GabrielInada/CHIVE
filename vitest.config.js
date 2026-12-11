import { defineConfig } from 'vitest/config';

// Per-file environment is set with `// @vitest-environment jsdom` in tests
// that need the DOM. Keeping the global default at `node` preserves existing
// behavior; the setup files pin a time zone west of UTC and install
// fake-indexeddb on globalThis so tests that exercise persistence get a
// working IndexedDB without each test having to register one. They also let
// fetch read `file:` URLs, which is how source modules load their assets.
// The last one turns on the state fence, which fails a test when state changed
// outside a facade write (see src/state/stateFence.js).
export default defineConfig({
	test: {
		setupFiles: [
			'./tests/setup/timezone.js',
			'./tests/setup/indexeddb.js',
			'./tests/setup/fileFetch.js',
			'./tests/setup/stateFence.js',
		],
		coverage: {
			// Report coverage for our own source only. Bundled third-party
			// libraries (d3, sqlite, banana-i18n) are large and barely
			// exercised, so including them buries the real numbers.
			include: ['src/**/*.js'],
			// types.js is JSDoc typedefs only; i18n holds JSON message
			// catalogs. Neither contains testable runtime logic. The page entries (entries/app.js,
			// entries/about.js) are left in deliberately so their real, untested
			// code stays visible.
			exclude: ['src/types.js', 'src/i18n/**'],
			// Floors just under the current totals, so a deleted or skipped
			// test fails `npm run check`. Raise them when coverage rises.
			thresholds: {
				statements: 96,
				branches: 90,
				functions: 97,
				lines: 98,
			},
		},
	},
});
