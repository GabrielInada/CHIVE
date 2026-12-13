import { expect, it } from 'vitest';
import { validateCsv } from '../../../scripts/bench/csv.mjs';

const file = { file: 'core-100.csv', rows: 100 };
const evidence = {
	file: file.file, rows: 100, previewRows: 10, expectedPreviewRows: 10, datasets: 1,
	persistence: {
		backend: { mode: 'worker', fallbackCount: 0 },
		load: { status: 'empty' }, save: { status: 'saved' },
	},
	errors: 0,
};

it('accepts the selected input with a complete preview and a successful worker save', () => {
	expect(() => validateCsv(file, evidence)).not.toThrow();
});

it.each([
	{ rows: 99 }, { file: 'core-300.csv' }, { previewRows: 0 }, { previewRows: 1 },
	{ datasets: 2 }, { errors: 1 },
])('rejects a partial or unexpected upload %o', change => {
	expect(() => validateCsv(file, { ...evidence, ...change })).toThrow();
});

it.each([
	{ backend: { mode: 'blob', fallbackCount: 0 } },
	{ backend: { mode: 'worker', fallbackCount: 1 } },
	{ save: { status: 'pending' } },
	{ load: { status: 'restored' } },
])('rejects a substituted backend or a stale save %o', change => {
	const persistence = { ...evidence.persistence, ...change };
	expect(() => validateCsv(file, { ...evidence, persistence })).toThrow();
});
