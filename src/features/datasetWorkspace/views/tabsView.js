/**
 * Preview, charts, and panel tab navigation.
 *
 * Listeners are wired exactly once (module-local flag); subsequent
 * `updateTabs` calls just swap the current callbacks. This avoids
 * accumulating duplicate listeners across re-renders.
 */

import { DATASET_TAB_NAMES } from '../../../config/datasetWorkspace.js';
import { TAB_CONTENT_IDS } from '../domIds.js';

let listenersRegistered = false;
let currentOnDatasetConfigChange = null;

/** @private */
function getTabElements() {
	return {
		tabPreview: document.getElementById('tab-preview'),
		tabCharts: document.getElementById('tab-charts'),
		tabPanel: document.getElementById('tab-panel'),
		previewPanel: document.getElementById(TAB_CONTENT_IDS.preview),
		chartsPanel: document.getElementById(TAB_CONTENT_IDS.charts),
		dashboardPanel: document.getElementById(TAB_CONTENT_IDS.panel),
	};
}

/**
 * Wire the tab buttons. Idempotent, listeners
 * are attached once, and subsequent calls only swap the currently-active
 * callbacks.
 *
 * @param {(partial: Object) => void} onDatasetConfigChange
 * @returns {void}
 */
export function setupTabListeners(onDatasetConfigChange) {
	currentOnDatasetConfigChange = onDatasetConfigChange || null;

	if (listenersRegistered) return;

	const { tabPreview, tabCharts, tabPanel } = getTabElements();
	const tabList = document.getElementById('result-tabs-group');
	if (!tabPreview || !tabCharts || !tabPanel) return;

	if (!tabList) return;
	tabList.setAttribute('role', 'tablist');

	tabList.addEventListener('click', event => {
		const tab = event.target.closest('[role="tab"]');
		if (!tab || !tabList.contains(tab) || !currentOnDatasetConfigChange) return;
		currentOnDatasetConfigChange({ activeTab: tab.dataset.tab });
	});

	tabList.addEventListener('keydown', event => {
		const currentTab = event.target.closest('[role="tab"]');
		if (!currentTab || !tabList.contains(currentTab)) return;
		const tabs = [tabPreview, tabCharts, tabPanel];
		const currentIndex = tabs.indexOf(currentTab);

		let nextIndex = null;
		if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length;
		if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
		if (event.key === 'Home') nextIndex = 0;
		if (event.key === 'End') nextIndex = tabs.length - 1;

		if (nextIndex !== null) {
			event.preventDefault();
			tabs[nextIndex].focus();
			return;
		}

		if ((event.key === 'Enter' || event.key === ' ') && currentOnDatasetConfigChange) {
			event.preventDefault();
			currentOnDatasetConfigChange({ activeTab: currentTab.dataset.tab });
		}
	});

	listenersRegistered = true;
}

/**
 * Apply the active-tab class to the right tab button + its panel. Hides
 * the other panels via the same toggle.
 *
 * @param {'preview' | 'charts' | 'panel'} activeTab
 * @returns {void}
 */
export function updateTabsUI(activeTab) {
	const { tabPreview, tabCharts, tabPanel, previewPanel, chartsPanel, dashboardPanel } = getTabElements();
	if (!tabPreview || !tabCharts || !tabPanel || !previewPanel || !chartsPanel || !dashboardPanel) return;

	const normalizedTab = DATASET_TAB_NAMES.includes(activeTab) ? activeTab : 'preview';
	const pairs = [
		['preview', tabPreview, previewPanel],
		['charts', tabCharts, chartsPanel],
		['panel', tabPanel, dashboardPanel],
	];

	pairs.forEach(([name, tab, panel]) => {
		const active = name === normalizedTab;
		tab.classList.toggle('active', active);
		tab.setAttribute('role', 'tab');
		tab.setAttribute('aria-controls', panel.id);
		tab.setAttribute('aria-selected', active ? 'true' : 'false');
		tab.tabIndex = active ? 0 : -1;
		panel.classList.toggle('active', active);
		panel.setAttribute('role', 'tabpanel');
		panel.setAttribute('aria-labelledby', tab.id);
		panel.hidden = !active;
	});
}

export function updateTabs(activeTab, onDatasetConfigChange) {
	setupTabListeners(onDatasetConfigChange);
	updateTabsUI(activeTab);
}
