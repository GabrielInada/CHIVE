// @ts-check
/**
 * Versioned chart-config migrations.
 *
 * A project file stamps the chart config version it was saved with. Loading
 * runs every step from that version up to {@link CHART_CONFIG_VERSION}, so
 * old shapes are recognized by their stamp rather than by their values, and
 * the rest of the app only ever sees the current shape. A field added with a
 * default needs no step: `mergeChartConfigWithDefaults` fills it.
 *
 * Steps receive configs straight from storage, so each one tolerates
 * malformed input and leaves what it does not understand untouched. This
 * module is pure and DOM-free.
 */

/**
 * The chart config shape this build writes. Bump it, and append one step to
 * `CHART_CONFIG_MIGRATIONS`, when a saved config needs rewriting to be read
 * correctly.
 */
export const CHART_CONFIG_VERSION = 1;

function isNonArrayObject(value) {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const LEGACY_BAR_SORTS = Object.freeze({ 'count-desc': 'value-desc', 'count-asc': 'value-asc' });

// Version 0 to 1: the shapes that were recognized by value before configs
// carried a version.
function migrateToVersion1(config) {
	const migrated = { ...config };

	// Bar sort names became measure-neutral when sum and mean measures arrived.
	if (isNonArrayObject(config.bar) && Object.hasOwn(LEGACY_BAR_SORTS, config.bar.sort)) {
		migrated.bar = { ...config.bar, sort: LEGACY_BAR_SORTS[config.bar.sort] };
	}

	// Bubble's single group column became the first of several nesting levels.
	if (isNonArrayObject(config.bubble)) {
		const { groupColumn, ...bubble } = config.bubble;
		const hasLevels = Array.isArray(bubble.nestingColumns) && bubble.nestingColumns.length > 0;
		if (!hasLevels && typeof groupColumn === 'string' && groupColumn) {
			bubble.nestingColumns = [groupColumn];
		}
		migrated.bubble = bubble;
	}

	// The global filter held one rule before it held a list of them.
	if (isNonArrayObject(config.globalFilter) && !Array.isArray(config.globalFilter.rules)) {
		migrated.globalFilter = { rules: [config.globalFilter], combine: 'AND' };
	}

	return migrated;
}

/** Step `i` turns a config saved at version `i` into version `i + 1`. */
export const CHART_CONFIG_MIGRATIONS = Object.freeze([migrateToVersion1]);

/**
 * Read a stored version stamp. A missing or malformed stamp means the config
 * predates versioning, which is version 0.
 *
 * @param {*} version
 * @returns {number}
 */
export function normalizeChartConfigVersion(version) {
	return Number.isInteger(version) && version > 0 ? version : 0;
}

/**
 * Whether a stored stamp names a version newer than this build can read.
 *
 * @param {*} version
 * @returns {boolean}
 */
export function isNewerChartConfigVersion(version) {
	return normalizeChartConfigVersion(version) > CHART_CONFIG_VERSION;
}

/**
 * Bring a saved chart config up to {@link CHART_CONFIG_VERSION}. A config
 * from a newer version is returned unchanged, since no step knows its shape.
 *
 * @param {*} chartConfig - A whole saved config, as stored per dataset.
 * @param {*} fromVersion - The stored stamp; absent for unversioned data.
 * @returns {*} The migrated config, or `chartConfig` itself when it is not an object or needs no step.
 */
export function migrateChartConfig(chartConfig, fromVersion) {
	if (!isNonArrayObject(chartConfig)) return chartConfig;
	return CHART_CONFIG_MIGRATIONS
		.slice(normalizeChartConfigVersion(fromVersion))
		.reduce((config, step) => step(config), chartConfig);
}

/**
 * Migrate one chart's block, as a Panel capture stores it, through the same
 * steps as a whole config.
 *
 * @param {string} type - The chart type key, such as `bar`.
 * @param {*} block - The captured config block for that chart.
 * @param {*} fromVersion - The stored stamp; absent for unversioned data.
 * @returns {*}
 */
export function migrateChartConfigBlock(type, block, fromVersion) {
	if (typeof type !== 'string' || !isNonArrayObject(block)) return block;
	return migrateChartConfig({ [type]: block }, fromVersion)[type];
}
