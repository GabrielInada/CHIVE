// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	renderEmptyState: vi.fn(),
	showFeedback: vi.fn(),
	renderDatasetWorkspace: vi.fn(),
	previewDatasetWorkspace: vi.fn(),
	renderFileList: vi.fn(),
	renderCharts: vi.fn(),
	renderChartControlsSidebar: vi.fn(),
	getActiveDataset: vi.fn(),
	getActiveDatasetIndex: vi.fn(),
	getPreviewRows: vi.fn(),
	onStateChange: vi.fn(),
	STATE_EVENTS: {
		ACTIVE_DATASET_CHANGED: 'active-dataset',
		DATASET_ADDED: 'dataset-added',
		DATASET_REMOVED: 'dataset-removed',
		COLUMN_SELECTION_CHANGED: 'columns-updated',
		DATASET_COLUMNS_CHANGED: 'dataset-columns-changed',
		DATASET_CONFIG_UPDATED: 'config-updated',
		PANEL_PLACEMENTS_UPDATED: 'placements-updated',
		STATE_HYDRATED: 'state-hydrated',
		PREVIEW_ROWS_CHANGED: 'preview-rows-changed',
	},
	setPreviewRows: vi.fn(),
	setActiveDatasetColumnSelection: vi.fn(),
	setDatasetColumnCurrency: vi.fn(),
	updateActiveDatasetConfig: vi.fn(),
	renderSidebarPanel: vi.fn(),
	renderCanvasPanel: vi.fn(),
	previewPanelPlacements: vi.fn(),
	restorePanelPlacements: vi.fn(),
	getLoadedDatasets: vi.fn(),
	selectDataset: vi.fn(),
	removeDatasetByIndex: vi.fn(),
	handleJoinDatasetRequest: vi.fn(),
	handleSampleDatasetRequest: vi.fn(),
	syncSidebarToTab: vi.fn(),
}));

vi.mock('../../src/features/datasetWorkspace/workspaceView.js', () => ({
	renderDatasetWorkspace: mocks.renderDatasetWorkspace,
	previewDatasetWorkspace: mocks.previewDatasetWorkspace,
}));

vi.mock('../../src/features/datasetWorkspace/views/fileListView.js', () => ({
	renderFileList: mocks.renderFileList,
}));

vi.mock('../../src/features/datasetWorkspace/views/emptyWorkspaceView.js', () => ({
	renderEmptyState: mocks.renderEmptyState,
}));

vi.mock('../../src/features/datasetWorkspace/views/chartsView.js', () => ({
	renderCharts: mocks.renderCharts,
}));

vi.mock('../../src/features/datasetWorkspace/chartControls/chartControlsController.js', () => ({
	renderChartControlsSidebar: mocks.renderChartControlsSidebar,
}));

vi.mock('../../src/state/appState.js', () => ({
	getActiveDataset: mocks.getActiveDataset,
	getActiveDatasetIndex: mocks.getActiveDatasetIndex,
	getPreviewRows: mocks.getPreviewRows,
	onStateChange: mocks.onStateChange,
	STATE_EVENTS: mocks.STATE_EVENTS,
	setPreviewRows: mocks.setPreviewRows,
	setActiveDatasetColumnSelection: mocks.setActiveDatasetColumnSelection,
	setDatasetColumnCurrency: mocks.setDatasetColumnCurrency,
	updateActiveDatasetConfig: mocks.updateActiveDatasetConfig,
}));

vi.mock('../../src/features/panel/panelController.js', () => ({
	renderSidebarPanel: mocks.renderSidebarPanel,
	renderCanvasPanel: mocks.renderCanvasPanel,
	previewPanelPlacements: mocks.previewPanelPlacements,
	restorePanelPlacements: mocks.restorePanelPlacements,
}));

vi.mock('../../src/features/datasetWorkspace/datasetController.js', () => ({
	getLoadedDatasets: mocks.getLoadedDatasets,
	selectDataset: mocks.selectDataset,
	removeDatasetByIndex: mocks.removeDatasetByIndex,
	handleJoinDatasetRequest: mocks.handleJoinDatasetRequest,
	handleSampleDatasetRequest: mocks.handleSampleDatasetRequest,
}));

vi.mock('../../src/ui/feedback.js', () => ({ showFeedback: mocks.showFeedback }));
vi.mock('../../src/services/i18nService.js', () => ({ t: (key, ...args) => [key, ...args].join(' ') }));

vi.mock('../../src/app/uiManager.js', () => ({
	syncSidebarToTab: mocks.syncSidebarToTab,
}));

const baseDataset = {
	name: 'Data.csv',
	sizeLabel: '2 KB',
	rows: [
		{ region: 'North', value: 10 },
		{ region: 'South', value: 20 },
	],
	columns: [
		{ name: 'region', type: 'text' },
		{ name: 'value', type: 'number' },
	],
	selectedColumns: ['value'],
	chartConfig: { activeTab: 'charts', bar: { enabled: true } },
};

function setActiveDataset() {
	mocks.getLoadedDatasets.mockReturnValue([baseDataset]);
	mocks.getActiveDataset.mockReturnValue(baseDataset);
	mocks.getActiveDatasetIndex.mockReturnValue(0);
	mocks.getPreviewRows.mockReturnValue(25);
}

function stateCallbacks() {
	return Object.fromEntries(
		mocks.onStateChange.mock.calls.map(([event, callback]) => [event, callback]),
	);
}

async function importCoordinator() {
	return import('../../src/app/renderCoordinator.js');
}

let frames;
let nextFrameId;

function flushFrame() {
	const pending = [...frames.values()];
	frames.clear();
	pending.forEach(callback => callback(16));
}

beforeEach(() => {
	vi.restoreAllMocks();
	vi.resetModules();
	vi.clearAllMocks();
	mocks.getActiveDataset.mockReturnValue(null);
	mocks.getActiveDatasetIndex.mockReturnValue(-1);
	mocks.getPreviewRows.mockReturnValue(10);
	mocks.getLoadedDatasets.mockReturnValue([]);
	frames = new Map();
	nextFrameId = 1;
	vi.stubGlobal('requestAnimationFrame', vi.fn(callback => {
		const id = nextFrameId++;
		frames.set(id, callback);
		return id;
	}));
	vi.stubGlobal('cancelAnimationFrame', vi.fn(id => frames.delete(id)));
});

describe('render coordinator timings', () => {
	let timing;

	beforeEach(async () => {
		timing = await import('../../src/services/performanceMarks.js');
		timing.startPerformanceRecording();
	});

	afterEach(() => {
		timing.stopPerformanceRecording();
	});

	it('measures one filter inside each full or coalesced region pass', async () => {
		setActiveDataset();
		const coordinator = await importCoordinator();
		coordinator.setupStateSubscriptions();
		coordinator.runFullRefreshNow();
		const callbacks = stateCallbacks();
		callbacks[mocks.STATE_EVENTS.COLUMN_SELECTION_CHANGED]();
		callbacks[mocks.STATE_EVENTS.PREVIEW_ROWS_CHANGED]();
		flushFrame();

		const entries = timing.stopPerformanceRecording();
		expect(entries).toMatchObject([
			{ name: 'chive:render', detail: { ok: true, regions: ['list', 'workspace', 'controls', 'panel'] } },
			{ name: 'chive:filter', detail: { ok: true } },
			{ name: 'chive:render', detail: { ok: true, regions: ['workspace', 'controls'] } },
			{ name: 'chive:filter', detail: { ok: true } },
		]);
	});

	it('times both kinds of live derivation without counting previews as scheduled renders', async () => {
		mocks.getActiveDataset.mockReturnValue({ ...baseDataset, id: 'sales' });
		const coordinator = await importCoordinator();
		coordinator.livePreviewRender();
		coordinator.previewGlobalFilter('sales', { rules: [], combine: 'AND' });
		flushFrame();

		expect(timing.stopPerformanceRecording()).toMatchObject([
			{ name: 'chive:filter', detail: { ok: true } },
			{ name: 'chive:filter', detail: { ok: true } },
		]);
	});

	it('skips filtering without a dataset and preserves synchronous render errors', async () => {
		const coordinator = await importCoordinator();
		coordinator.runFullRefreshNow();
		mocks.renderFileList.mockImplementationOnce(() => { throw new Error('render failed'); });
		expect(coordinator.runFullRefreshNow).toThrow('render failed');
		expect(timing.stopPerformanceRecording()).toMatchObject([
			{ name: 'chive:render', detail: { ok: true } },
			{ name: 'chive:render', detail: { ok: false } },
		]);
	});
});

describe('renderCoordinator', () => {
	it('renders the empty application path synchronously', async () => {
		const coordinator = await importCoordinator();

		coordinator.runFullRefreshNow();

		expect(mocks.renderFileList).toHaveBeenCalledWith(
			[],
			-1,
			mocks.selectDataset,
			mocks.removeDatasetByIndex,
			mocks.handleJoinDatasetRequest,
			mocks.handleSampleDatasetRequest,
		);
		expect(mocks.renderEmptyState).toHaveBeenCalledTimes(1);
		expect(mocks.renderSidebarPanel).toHaveBeenCalledTimes(1);
		expect(mocks.renderCanvasPanel).toHaveBeenCalledTimes(1);
		expect(mocks.syncSidebarToTab).not.toHaveBeenCalled();
	});

	it('draws live previews from the shown dataset, hidden columns included, with the tooltip filter callback', async () => {
		const dataset = {
			...baseDataset,
			chartConfig: {
				...baseDataset.chartConfig,
				globalFilter: {
					rules: [{ column: 'region', mode: 'categorical', include: ['v:North'], exclude: [] }],
					combine: 'AND',
				},
			},
		};
		mocks.getActiveDataset.mockReturnValue(dataset);
		const coordinator = await importCoordinator();

		coordinator.livePreviewRender();

		expect(mocks.renderCharts).toHaveBeenCalledTimes(1);
		const [shown, onDatasetConfigChange] = mocks.renderCharts.mock.calls[0];
		expect(shown.dataset).toBe(dataset);
		expect(shown.rows).toEqual([{ region: 'North', value: 10 }]);
		expect(shown.visibleColumns).toEqual([{ name: 'value', type: 'number' }]);
		expect(shown.columnTypeByName).toEqual({ region: 'text', value: 'number' });
		// The same callback the full render hands the workspace, so tooltips
		// pinned during a live preview keep their filter actions.
		expect(onDatasetConfigChange).toBe(mocks.updateActiveDatasetConfig);
	});

	it('skips a live preview without an active dataset', async () => {
		const coordinator = await importCoordinator();

		coordinator.livePreviewRender();

		expect(mocks.renderCharts).not.toHaveBeenCalled();
	});

	it('renders the active dataset from one shown dataset and bridges the workspace callbacks', async () => {
		setActiveDataset();
		const coordinator = await importCoordinator();

		coordinator.runFullRefreshNow();

		expect(mocks.renderDatasetWorkspace).toHaveBeenCalledTimes(1);
		const [shown, options] = mocks.renderDatasetWorkspace.mock.calls[0];
		expect(shown.dataset).toBe(baseDataset);
		expect(shown.rows).toBe(baseDataset.rows);
		expect(shown.visibleColumns).toEqual([{ name: 'value', type: 'number' }]);
		expect(options).toEqual({
			previewRows: 25,
			onPreviewRowsChange: expect.any(Function),
			onColumnSelectionChange: mocks.setActiveDatasetColumnSelection,
			onDatasetConfigChange: expect.any(Function),
			onGlobalFilterPreview: expect.any(Function),
			onColumnCurrencyChange: expect.any(Function),
		});
		// The controls sidebar reads the value the workspace drew from.
		expect(mocks.renderChartControlsSidebar).toHaveBeenCalledTimes(1);
		expect(mocks.renderChartControlsSidebar.mock.calls[0][0]).toBe(shown);

		options.onPreviewRowsChange(50);
		options.onColumnSelectionChange(['value']);
		options.onDatasetConfigChange({ activeTab: 'charts' });
		expect(mocks.setPreviewRows).toHaveBeenCalledWith(50);
		expect(mocks.setActiveDatasetColumnSelection).toHaveBeenCalledWith(['value']);
		expect(mocks.updateActiveDatasetConfig).toHaveBeenCalledWith({ activeTab: 'charts' });

		mocks.setPreviewRows.mockImplementationOnce(() => {
			throw new Error('invalid');
		});
		expect(() => options.onPreviewRowsChange(0)).not.toThrow();
	});

	it('previews a moving filter without writing state, at most once per frame and interval, until a commit', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
		try {
			const dataset = { ...baseDataset, id: 'sales', chartConfig: { ...baseDataset.chartConfig, activeTab: 'panel' } };
			mocks.getLoadedDatasets.mockReturnValue([dataset]);
			mocks.getActiveDataset.mockReturnValue(dataset);
			mocks.getActiveDatasetIndex.mockReturnValue(0);
			mocks.getPreviewRows.mockReturnValue(25);
			const coordinator = await importCoordinator();
			coordinator.runFullRefreshNow();
			const options = mocks.renderDatasetWorkspace.mock.calls[0][1];
			const only = region => ({ rules: [{ column: 'region', mode: 'categorical', include: [`v:${region}`], exclude: [] }], combine: 'AND' });

			options.onGlobalFilterPreview(only('South'));
			options.onGlobalFilterPreview(only('North'));
			expect(mocks.previewDatasetWorkspace).not.toHaveBeenCalled();
			flushFrame();
			expect(mocks.previewDatasetWorkspace).toHaveBeenCalledTimes(1);
			const [shown, previewOptions] = mocks.previewDatasetWorkspace.mock.calls[0];
			expect(shown.rows).toEqual([{ region: 'North', value: 10 }]);
			expect(previewOptions.previewRows).toBe(25);
			expect(mocks.previewPanelPlacements).toHaveBeenCalledWith('sales', shown.rows, dataset.columns);
			expect(dataset.chartConfig.globalFilter).toBeUndefined();
			expect(mocks.updateActiveDatasetConfig).not.toHaveBeenCalled();

			// Inside the interval the next preview waits, and a commit drops it.
			options.onGlobalFilterPreview(only('South'));
			flushFrame();
			expect(mocks.previewDatasetWorkspace).toHaveBeenCalledTimes(1);
			options.onDatasetConfigChange({ globalFilter: only('South') });
			vi.advanceTimersByTime(500);
			expect(mocks.previewDatasetWorkspace).toHaveBeenCalledTimes(1);
			expect(mocks.updateActiveDatasetConfig).toHaveBeenCalledWith({ globalFilter: only('South') });

			// A keyboard step commits in the same task as its input, so nothing previews.
			options.onGlobalFilterPreview(only('North'));
			options.onDatasetConfigChange({ globalFilter: only('North') });
			expect(frames.size).toBe(0);

			// A preview that never committed redraws from the stored filter.
			options.onGlobalFilterPreview(only('North'));
			options.onGlobalFilterPreview(null);
			expect(mocks.restorePanelPlacements).toHaveBeenCalledTimes(1);
			flushFrame();
			expect(mocks.renderDatasetWorkspace).toHaveBeenCalledTimes(2);
			expect(mocks.previewDatasetWorkspace).toHaveBeenCalledTimes(1);
		} finally {
			vi.useRealTimers();
		}
	});

	it('wires the render-affecting state events', async () => {
		const coordinator = await importCoordinator();

		coordinator.setupStateSubscriptions();

		expect(mocks.onStateChange).toHaveBeenCalledTimes(9);
		expect(mocks.onStateChange.mock.calls.map(([event]) => event)).toEqual([
			mocks.STATE_EVENTS.ACTIVE_DATASET_CHANGED,
			mocks.STATE_EVENTS.DATASET_ADDED,
			mocks.STATE_EVENTS.DATASET_REMOVED,
			mocks.STATE_EVENTS.COLUMN_SELECTION_CHANGED,
			mocks.STATE_EVENTS.DATASET_COLUMNS_CHANGED,
			mocks.STATE_EVENTS.DATASET_CONFIG_UPDATED,
			mocks.STATE_EVENTS.PANEL_PLACEMENTS_UPDATED,
			mocks.STATE_EVENTS.STATE_HYDRATED,
			mocks.STATE_EVENTS.PREVIEW_ROWS_CHANGED,
		]);
	});

	it('reports filter-driven placement counts only on the matching dataset’s panel tab', async () => {
		const coordinator = await importCoordinator();
		coordinator.setupStateSubscriptions();
		const report = stateCallbacks()[mocks.STATE_EVENTS.PANEL_PLACEMENTS_UPDATED];
		const dataset = { id: 'iris', name: 'Iris', chartConfig: { activeTab: 'charts' } };
		mocks.getActiveDataset.mockReturnValue(dataset);
		const event = { filterDatasetId: 'iris', count: 1, frozenCount: 2 };
		report(event);
		dataset.chartConfig.activeTab = 'panel';
		report({ count: 1 });
		report({ ...event, filterDatasetId: 'other' });
		expect(mocks.showFeedback).not.toHaveBeenCalled();
		const options = { key: 'panel-filter' };
		report(event);
		expect(mocks.showFeedback).toHaveBeenLastCalledWith('chive-panel-filter-updated-frozen Iris 1 2', undefined, options);
		report({ ...event, frozenCount: 0 });
		expect(mocks.showFeedback).toHaveBeenLastCalledWith('chive-panel-filter-updated Iris 1', undefined, options);
		report({ ...event, count: 0 });
		expect(mocks.showFeedback).toHaveBeenLastCalledWith('chive-panel-filter-frozen Iris 2', undefined, options);
		report({ ...event, count: 0, frozenCount: 0 });
		expect(mocks.showFeedback).toHaveBeenLastCalledWith('chive-panel-filter-no-charts Iris', undefined, options);
		expect(frames.size).toBe(0);
	});

	it('reports a scheduled render error and accepts later refreshes', async () => {
		const coordinator = await importCoordinator();
		coordinator.setupStateSubscriptions();
		const callbacks = stateCallbacks();
		const dispatchSpy = vi.spyOn(window, 'dispatchEvent');

		mocks.renderFileList.mockImplementationOnce(() => {
			throw new Error('render boom');
		});
		callbacks[mocks.STATE_EVENTS.ACTIVE_DATASET_CHANGED]();
		flushFrame();
		expect(dispatchSpy).toHaveBeenCalledWith(
			expect.objectContaining({ type: 'chive-internal-error' }),
		);
		const { getErrorLog } = await import('../../src/services/diagnostics.js');
		expect(getErrorLog().at(-1)).toMatchObject({
			type: 'refresh-error', message: 'render boom', stack: expect.stringContaining('render boom'),
		});

		mocks.renderFileList.mockClear();
		callbacks[mocks.STATE_EVENTS.DATASET_ADDED]();
		flushFrame();
		expect(mocks.renderFileList).toHaveBeenCalledTimes(1);
	});

	it('routes columns and preview-row events to their narrow regions', async () => {
		setActiveDataset();
		const coordinator = await importCoordinator();
		coordinator.setupStateSubscriptions();
		const callbacks = stateCallbacks();

		callbacks[mocks.STATE_EVENTS.COLUMN_SELECTION_CHANGED]();
		flushFrame();
		expect(mocks.renderDatasetWorkspace).toHaveBeenCalledTimes(1);
		expect(mocks.renderChartControlsSidebar).toHaveBeenCalledTimes(1);
		expect(mocks.renderFileList).not.toHaveBeenCalled();
		expect(mocks.renderCanvasPanel).not.toHaveBeenCalled();

		mocks.renderDatasetWorkspace.mockClear();
		mocks.renderChartControlsSidebar.mockClear();
		mocks.getPreviewRows.mockReturnValue(40);
		callbacks[mocks.STATE_EVENTS.PREVIEW_ROWS_CHANGED]();
		flushFrame();
		expect(mocks.renderDatasetWorkspace).toHaveBeenCalledTimes(1);
		expect(mocks.renderDatasetWorkspace.mock.calls[0][1].previewRows).toBe(40);
		expect(mocks.renderChartControlsSidebar).not.toHaveBeenCalled();
		expect(mocks.renderCanvasPanel).not.toHaveBeenCalled();
	});

	it.each(['preview', 'panel'])('leaves the hidden chart controls sidebar unbuilt on the %s tab', async activeTab => {
		const dataset = { ...baseDataset, chartConfig: { ...baseDataset.chartConfig, activeTab } };
		setActiveDataset();
		mocks.getActiveDataset.mockReturnValue(dataset);
		const coordinator = await importCoordinator();
		coordinator.setupStateSubscriptions();
		const callbacks = stateCallbacks();

		coordinator.runFullRefreshNow();
		callbacks[mocks.STATE_EVENTS.DATASET_CONFIG_UPDATED]({ globalFilter: { rules: [], combine: 'AND' } });
		flushFrame();

		expect(mocks.renderDatasetWorkspace).toHaveBeenCalledTimes(2);
		expect(mocks.renderChartControlsSidebar).not.toHaveBeenCalled();
	});

	it('builds the chart controls sidebar when the Charts tab opens', async () => {
		const dataset = { ...baseDataset, chartConfig: { ...baseDataset.chartConfig, activeTab: 'preview' } };
		setActiveDataset();
		mocks.getActiveDataset.mockReturnValue(dataset);
		const coordinator = await importCoordinator();
		coordinator.setupStateSubscriptions();
		const callbacks = stateCallbacks();
		coordinator.runFullRefreshNow();

		dataset.chartConfig.activeTab = 'charts';
		callbacks[mocks.STATE_EVENTS.DATASET_CONFIG_UPDATED]({ activeTab: 'charts' });
		flushFrame();

		expect(mocks.renderChartControlsSidebar).toHaveBeenCalledTimes(1);
		expect(mocks.renderChartControlsSidebar.mock.calls[0][0].dataset).toBe(dataset);
	});

	it('routes DATASET_CONFIG_UPDATED by payload and renders the workspace before the panel', async () => {
		setActiveDataset();
		const coordinator = await importCoordinator();
		coordinator.setupStateSubscriptions();
		const callbacks = stateCallbacks();

		callbacks[mocks.STATE_EVENTS.DATASET_CONFIG_UPDATED]({ bar: { enabled: true } });
		flushFrame();
		expect(mocks.renderDatasetWorkspace).toHaveBeenCalledTimes(1);
		expect(mocks.renderChartControlsSidebar).toHaveBeenCalledTimes(1);
		expect(mocks.renderCanvasPanel).not.toHaveBeenCalled();
		// One shown dataset per flush: the controls read the value the workspace drew from.
		const [shown] = mocks.renderDatasetWorkspace.mock.calls[0];
		expect(shown.dataset).toBe(baseDataset);
		expect(mocks.renderChartControlsSidebar.mock.calls[0][0]).toBe(shown);

		mocks.renderDatasetWorkspace.mockClear();
		mocks.renderCanvasPanel.mockClear();
		callbacks[mocks.STATE_EVENTS.DATASET_CONFIG_UPDATED]({ activeTab: 'panel' });
		flushFrame();
		expect(mocks.renderDatasetWorkspace).toHaveBeenCalledTimes(1);
		expect(mocks.renderCanvasPanel).toHaveBeenCalledTimes(1);
		expect(mocks.renderDatasetWorkspace.mock.invocationCallOrder[0])
			.toBeLessThan(mocks.renderCanvasPanel.mock.invocationCallOrder[0]);
	});
});
