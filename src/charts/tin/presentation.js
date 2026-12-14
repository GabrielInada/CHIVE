/**
 * Shared TIN presentation flow.
 *
 * Workspace and Panel pass stored config unchanged to the same renderer,
 * alongside presentation-owned text and runtime context. This flow also shows
 * localized empty states on both surfaces.
 * Supply localized labels, the browser's color preference and the page's
 * full-detail approval through the context so the renderer stays stateless.
 */

import { getChartCurrencies } from '../shared/currency.js';
import { t, getLocale } from '../../services/i18nService.js';
import { showChartMessage } from '../shared/containerLifecycle.js';
import { getTinColorRendering } from '../../services/settingsService.js';
import { hasFullRenderApproval } from '../shared/renderBudget.js';
import { renderTinChart } from './renderers/svg.js';

/**
 * Render a TIN surface from a live config block or captured panel snapshot.
 *
 * @param {HTMLElement} container
 * @param {import('../../types.js').ChartInput} input
 * @returns {import('../../types.js').Result}
 */
export function renderTinInto(container, { rows, config, columnCurrencyByName = {} }) {
	const result = renderTinChart(container, rows, config, {
		allowFullRender: hasFullRenderApproval(container, 'tin'),
		colorRenderingMode: getTinColorRendering(),
		axisLabels: {
			x: config.x || t('chive-chart-control-tin-x'),
			y: config.y || t('chive-chart-control-tin-y'),
			z: config.z || t('chive-chart-control-tin-z'),
		},
		locale: getLocale(),
		currencies: getChartCurrencies(config, columnCurrencyByName),
	});

	if (!result.ok) {
		const key = result.reason === 'insufficient-points'
			? 'chive-chart-empty-tin-insufficient-points'
			: 'chive-chart-empty-tin';
		showChartMessage(container, t(key));
	}
	return result;
}
