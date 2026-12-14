// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	appendRenderBudgetNotice,
	approveFullRender,
	getRenderLimits,
	hasFullRenderApproval,
	setRenderLimits,
} from '../../../src/charts/shared/renderBudget.js';

const defaults = { scatter: true, scatter3d: true, network: true, tin: true };

describe('chart render budgets', () => {
	afterEach(() => setRenderLimits(defaults));

	it('starts each page with all limits on and keeps overrides out of storage', async () => {
		const limits = getRenderLimits();
		expect(limits).toEqual(defaults);
		limits.network = false;
		expect(getRenderLimits()).toEqual(defaults);
		expect(setRenderLimits({ network: false, tin: false })).toBe(true);
		expect(setRenderLimits({ network: false, scatter: 'false', bar: false })).toBe(false);
		expect(getRenderLimits()).toEqual({ ...defaults, network: false, tin: false });
		expect(localStorage.length).toBe(0);
		expect(window.sessionStorage.length).toBe(0);
		vi.resetModules();
		const nextPage = await import('../../../src/charts/shared/renderBudget.js');
		expect(nextPage.getRenderLimits()).toEqual(defaults);
	});

	it('restores the limit across containers without revoking other chart approvals', () => {
		const first = document.createElement('div');
		const second = document.createElement('div');
		approveFullRender(first, 'scatter');
		approveFullRender(first, 'network');
		setRenderLimits({ scatter: false });
		expect(hasFullRenderApproval(second, 'scatter')).toBe(true);
		expect(hasFullRenderApproval(second, 'network')).toBe(false);
		setRenderLimits({ scatter: true });
		expect(hasFullRenderApproval(first, 'scatter')).toBe(false);
		expect(hasFullRenderApproval(second, 'scatter')).toBe(false);
		expect(hasFullRenderApproval(first, 'network')).toBe(true);
	});

	it('keeps approvals scoped to one container and chart type', () => {
		const first = document.createElement('div');
		const second = document.createElement('div');

		approveFullRender(first, 'scatter');

		expect(hasFullRenderApproval(first, 'scatter')).toBe(true);
		expect(hasFullRenderApproval(first, 'network')).toBe(false);
		expect(hasFullRenderApproval(second, 'scatter')).toBe(false);
	});

	it('builds one actionable status notice', () => {
		const container = document.createElement('div');
		const onApprove = vi.fn();

		appendRenderBudgetNotice(container, {
			message: 'Showing a sample',
			actionLabel: 'Render all',
			onApprove,
			blocked: true,
		});
		appendRenderBudgetNotice(container, {
			message: 'Updated',
			actionLabel: 'Continue',
			onApprove,
		});

		expect(container.querySelectorAll('.chart-render-budget-notice')).toHaveLength(1);
		expect(container.querySelector('[role="status"]').textContent).toContain('Updated');
		container.querySelector('button').click();
		container.querySelector('button').click();
		expect(onApprove).toHaveBeenCalledTimes(1);
	});
});
