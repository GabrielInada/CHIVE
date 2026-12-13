import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { SUPPORTED_WORKSPACE_CHART_TYPES } from '../../../src/charts/registries/workspace.js';

it('assigns benchmark properties to every workspace chart', () => {
	const url = new URL('../../../scripts/bench/datagen/workloads.json', import.meta.url);
	const { charts } = JSON.parse(readFileSync(url, 'utf8'));
	expect(Object.keys(charts).sort()).toEqual([...SUPPORTED_WORKSPACE_CHART_TYPES].sort());
	for (const properties of Object.values(charts)) {
		expect(properties).toContain('rows');
	}
});
