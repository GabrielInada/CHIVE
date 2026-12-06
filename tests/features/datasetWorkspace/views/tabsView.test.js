// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

function mountTabsDom() {
	document.body.innerHTML = `
		<div id="result-tabs">
			<div id="result-tabs-group">
				<button id="tab-preview" data-tab="preview"></button>
				<button id="tab-charts" data-tab="charts"></button>
				<button id="tab-panel" data-tab="panel"></button>
			</div>
		</div>
		<section id="tab-content-preview"></section>
		<section id="tab-content-charts"></section>
		<section id="tab-content-dashboard"></section>
	`;
}

describe('tabsView', () => {
	beforeEach(() => {
		vi.resetModules();
		mountTabsDom();
	});

	it('updates active tab and panel classes', async () => {
		const { updateTabs } = await import('../../../../src/features/datasetWorkspace/views/tabsView.js');

		updateTabs('charts', vi.fn());

		expect(document.getElementById('tab-charts').classList.contains('active')).toBe(true);
		expect(document.getElementById('tab-content-charts').classList.contains('active')).toBe(true);
		expect(document.getElementById('tab-preview').classList.contains('active')).toBe(false);
		expect(document.getElementById('tab-content-preview').classList.contains('active')).toBe(false);
		expect(document.getElementById('tab-panel').classList.contains('active')).toBe(false);
		expect(document.getElementById('tab-content-dashboard').classList.contains('active')).toBe(false);
		expect(document.getElementById('tab-charts').getAttribute('aria-selected')).toBe('true');
		expect(document.getElementById('tab-charts').tabIndex).toBe(0);
		expect(document.getElementById('tab-preview').tabIndex).toBe(-1);
		expect(document.getElementById('tab-content-preview').hidden).toBe(true);
		expect(document.getElementById('tab-content-charts').hidden).toBe(false);
	});

	it('uses manual keyboard activation with roving focus', async () => {
		const { updateTabs } = await import('../../../../src/features/datasetWorkspace/views/tabsView.js');
		const onChange = vi.fn();
		updateTabs('preview', onChange);

		const preview = document.getElementById('tab-preview');
		const charts = document.getElementById('tab-charts');
		preview.focus();
		preview.dispatchEvent(new KeyboardEvent('keydown', {
			key: 'ArrowRight',
			bubbles: true,
			cancelable: true,
		}));

		expect(document.activeElement).toBe(charts);
		expect(onChange).not.toHaveBeenCalled();
		expect(preview.getAttribute('aria-selected')).toBe('true');

		charts.dispatchEvent(new KeyboardEvent('keydown', {
			key: 'Enter',
			bubbles: true,
			cancelable: true,
		}));
		expect(onChange).toHaveBeenCalledWith({ activeTab: 'charts' });
	});

	it('supports Home, End, and Space without activating on focus movement', async () => {
		const { updateTabs } = await import('../../../../src/features/datasetWorkspace/views/tabsView.js');
		const onChange = vi.fn();
		updateTabs('charts', onChange);

		const charts = document.getElementById('tab-charts');
		charts.focus();
		charts.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
		expect(document.activeElement).toBe(document.getElementById('tab-panel'));
		document.getElementById('tab-panel').dispatchEvent(new KeyboardEvent('keydown', {
			key: 'Home',
			bubbles: true,
		}));
		expect(document.activeElement).toBe(document.getElementById('tab-preview'));
		expect(onChange).not.toHaveBeenCalled();

		document.getElementById('tab-preview').dispatchEvent(new KeyboardEvent('keydown', {
			key: ' ',
			bubbles: true,
			cancelable: true,
		}));
		expect(onChange).toHaveBeenCalledWith({ activeTab: 'preview' });
	});

	it('registers listeners once and always uses latest callback', async () => {
		const { updateTabs } = await import('../../../../src/features/datasetWorkspace/views/tabsView.js');
		const firstCallback = vi.fn();
		const latestCallback = vi.fn();

		updateTabs('preview', firstCallback);
		updateTabs('preview', latestCallback);
		updateTabs('preview', latestCallback);

		document.getElementById('tab-charts').click();

		expect(firstCallback).not.toHaveBeenCalled();
		expect(latestCallback).toHaveBeenCalledTimes(1);
		expect(latestCallback).toHaveBeenCalledWith({ activeTab: 'charts' });
	});

	it('does nothing on click when callback is missing', async () => {
		const { updateTabs } = await import('../../../../src/features/datasetWorkspace/views/tabsView.js');

		updateTabs('preview');

		expect(() => {
			document.getElementById('tab-preview').click();
			document.getElementById('tab-charts').click();
			document.getElementById('tab-panel').click();
		}).not.toThrow();
	});

});
