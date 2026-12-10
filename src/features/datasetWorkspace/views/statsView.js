/**
 * Stats view, renders the numeric and categorical stat strips below the
 * table preview. Reuses worker-precomputed stats when possible (see
 * {@link getNumericStats}); falls back to live computation for joined
 * datasets or filtered slices.
 *
 * @typedef {import('../../../types.js').ShownDataset} ShownDataset
 * @typedef {Pick<ShownDataset, 'dataset' | 'rows' | 'visibleColumns'>} StatsInput
 */

import { calculateNumericStatistics, calculateCategoricalStatistics } from '../../../domain/datasets/statistics.js';
import { t, getLocale } from '../../../services/i18nService.js';
import { formatNumber } from '../../../utils/formatters.js';
import { STATS_CATEGORICAL_VERSION, STATS_NUMERIC_VERSION } from '../../../config/statistics.js';
import { VIEW_IDS, BADGE_IDS } from '../domIds.js';

/**
 * Numeric stats recomputed for a dataset whose cached blob was dropped at
 * hydrate. Keyed by the rows array itself, so a dataset that stays loaded pays
 * the scan once instead of on every render. Entries die with their rows array.
 *
 * @private
 * @type {WeakMap<Array<Object<string, *>>, import('../../../types.js').NumericColumnStats[]>}
 */
const recomputedNumericStats = new WeakMap();

/**
 * Categorical counterpart of {@link recomputedNumericStats}.
 *
 * @private
 * @type {WeakMap<Array<Object<string, *>>, import('../../../types.js').CategoricalColumnStats[]>}
 */
const recomputedCategoricalStats = new WeakMap();

/**
 * Reuse worker-computed numeric stats when the rows we're rendering are the
 * dataset's own full rows and the cache was produced by the current
 * statistics implementation. Falls back to live calc for filtered slices,
 * and for restored datasets whose stale cache was dropped at hydrate (see
 * `withValidStats` in services/persistence/snapshot.js).
 *
 * The full-rows test is by identity: `deriveShownDataset` hands back the
 * dataset's own `rows` array when no global filter rule applies.
 *
 * @private
 * @param {StatsInput} input
 */
function getNumericStats({ dataset, rows, visibleColumns }) {
	const isFullDatasetRows = dataset.rows === rows;
	const visibleNames = new Set(
		visibleColumns.filter(c => c.type === 'number').map(c => c.name),
	);

	if (isFullDatasetRows) {
		const stats = dataset.precomputedStats;
		if (Array.isArray(stats?.numeric) && stats.numericVersion === STATS_NUMERIC_VERSION) {
			return stats.numeric.filter(stat => visibleNames.has(stat.name));
		}
		// Compute over every column, not just the visible ones, so toggling
		// column visibility reuses the same cache entry.
		let recomputed = recomputedNumericStats.get(rows);
		if (!recomputed) {
			recomputed = calculateNumericStatistics(rows, dataset.columns || visibleColumns);
			recomputedNumericStats.set(rows, recomputed);
		}
		return recomputed.filter(stat => visibleNames.has(stat.name));
	}

	return calculateNumericStatistics(rows, visibleColumns);
}

/**
 * Categorical counterpart of {@link getNumericStats}, with the same cache
 * rules.
 *
 * @private
 * @param {StatsInput} input
 */
function getCategoricalStats({ dataset, rows, visibleColumns }) {
	const isFullDatasetRows = dataset.rows === rows;
	const visibleNames = new Set(
		visibleColumns.filter(c => c.type !== 'number').map(c => c.name),
	);

	if (isFullDatasetRows) {
		const stats = dataset.precomputedStats;
		if (Array.isArray(stats?.categorical) && stats.categoricalVersion === STATS_CATEGORICAL_VERSION) {
			return stats.categorical.filter(stat => visibleNames.has(stat.name));
		}
		let recomputed = recomputedCategoricalStats.get(rows);
		if (!recomputed) {
			recomputed = calculateCategoricalStatistics(rows, dataset.columns || visibleColumns);
			recomputedCategoricalStats.set(rows, recomputed);
		}
		return recomputed.filter(stat => visibleNames.has(stat.name));
	}

	return calculateCategoricalStatistics(rows, visibleColumns);
}

/** @private */
function createStatLine(label, value) {
	const row = document.createElement('div');
	row.className = 'stat-row';
	const spanLabel = document.createElement('span');
	spanLabel.textContent = label;
	const spanValue = document.createElement('span');
	spanValue.textContent = value;
	row.appendChild(spanLabel);
	row.appendChild(spanValue);
	return row;
}

/** @private */
function formatPct(rate) {
	if (!Number.isFinite(rate)) return '0%';
	return `${(rate * 100).toFixed(1)}%`;
}

/** @private */
function truncateText(text, maxLength = 18) {
	const str = String(text ?? '');
	return str.length > maxLength ? `${str.slice(0, maxLength - 1)}…` : str;
}

/**
 * Render the numeric stats card (one column per numeric field with N,
 * min, max, mean, median). Hides the card when no numeric columns are
 * visible.
 *
 * @param {StatsInput} shown - The dataset, the rows to summarize, and the visible columns.
 * @returns {void}
 */
export function renderNumericStats(shown) {
	const { visibleColumns } = shown;
	const stats = getNumericStats(shown);
	const cardStats = document.getElementById(VIEW_IDS.statsCard);

	if (stats.length > 0) {
		cardStats.hidden = false;
		document.getElementById(BADGE_IDS.numColumns).textContent = t('chive-stats-badge', stats.length);
		const containerStats = document.getElementById(VIEW_IDS.statsContainer);
		containerStats.replaceChildren();
		const locale = getLocale();

		stats.forEach(stat => {
			const currency = visibleColumns.find(item => item.name === stat.name)?.currency;
			const column = document.createElement('div');
			column.className = 'stat-col';

			const name = document.createElement('div');
			name.className = 'stat-col-name';
			name.title = stat.name;
			name.textContent = stat.name;

			column.appendChild(name);
			column.appendChild(createStatLine(t('chive-stat-valid'), stat.n.toLocaleString(locale)));
			column.appendChild(createStatLine(t('chive-stat-min'), formatNumber(stat.min, locale, currency)));
			column.appendChild(createStatLine(t('chive-stat-max'), formatNumber(stat.max, locale, currency)));
			column.appendChild(createStatLine(t('chive-stat-mean'), formatNumber(stat.mean, locale, currency)));
			column.appendChild(createStatLine(t('chive-stat-median'), formatNumber(stat.median, locale, currency)));

			containerStats.appendChild(column);
		});
		return;
	}

	cardStats.hidden = true;
	document.getElementById(VIEW_IDS.statsContainer).replaceChildren();
}

/**
 * Render the categorical stats card (one column per non-numeric field
 * with non-empty count, missing count, distinct count, mode, top-5%).
 * Hides the card when no categorical columns are visible. Empty columns
 * render an "empty" placeholder line.
 *
 * @param {StatsInput} shown - The dataset, the rows to summarize, and the visible columns.
 * @returns {void}
 */
export function renderCategoricalStats(shown) {
	const card = document.getElementById(VIEW_IDS.categoricalStatsCard);
	if (!card) return;

	const stats = getCategoricalStats(shown);
	const container = document.getElementById(VIEW_IDS.categoricalStatsContainer);
	const badge = document.getElementById('badge-cat-columns');

	if (stats.length === 0) {
		card.hidden = true;
		if (container) container.replaceChildren();
		return;
	}

	card.hidden = false;
	if (badge) badge.textContent = t('chive-cat-stats-badge', stats.length);
	if (!container) return;
	container.replaceChildren();

	const locale = getLocale();

	stats.forEach(stat => {
		const column = document.createElement('div');
		column.className = 'stat-col';

		const name = document.createElement('div');
		name.className = 'stat-col-name';
		name.title = stat.name;
		name.textContent = stat.name;
		column.appendChild(name);

		if (stat.empty) {
			column.appendChild(createStatLine(t('chive-cat-stat-non-empty'), '0'));
			column.appendChild(createStatLine(
				t('chive-cat-stat-missing'),
				`${stat.missing.toLocaleString(locale)} (${formatPct(stat.missingFraction)})`,
			));
			const empty = document.createElement('div');
			empty.className = 'stat-row';
			const span = document.createElement('span');
			span.textContent = t('chive-cat-stat-empty');
			empty.appendChild(span);
			column.appendChild(empty);
			container.appendChild(column);
			return;
		}

		column.appendChild(createStatLine(t('chive-cat-stat-non-empty'), stat.n.toLocaleString(locale)));
		column.appendChild(createStatLine(
			t('chive-cat-stat-missing'),
			`${stat.missing.toLocaleString(locale)} (${formatPct(stat.missingFraction)})`,
		));
		column.appendChild(createStatLine(
			t('chive-cat-stat-unique'),
			`${stat.unique.toLocaleString(locale)} (${formatPct(stat.uniquenessRate)})`,
		));
		const modeLine = createStatLine(
			t('chive-cat-stat-mode'),
			`${truncateText(stat.mode)} · ${stat.modeCount.toLocaleString(locale)} (${formatPct(stat.modeFraction)})`,
		);
		modeLine.title = String(stat.mode ?? '');
		column.appendChild(modeLine);
		column.appendChild(createStatLine(t('chive-cat-stat-top5-pct'), formatPct(stat.top5Fraction)));

		container.appendChild(column);
	});
}
