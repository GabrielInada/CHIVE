// @ts-check
/**
 * Cross-chart configuration shared by multiple chart packages.
 */

export const CHART_COLOR_PALETTES = {
  Tableau10: ['#4e79a7', '#f28e2b', '#e15759', '#76b7b2', '#59a14f', '#edc948', '#b07aa1', '#ff9da7', '#9c755f', '#bab0ac'],
  Pastel: ['#FFB3BA', '#FFCCCB', '#FFFFBA', '#BAE1BA', '#BAC7FF', '#E0BBE4', '#FFDFD3', '#DFF8EB'],
  Bold: ['#FF6B6B', '#4ECDC4', '#45B7D1', '#FFA07A', '#98D8C8', '#F7DC6F', '#BB8FCE', '#85C1E2'],
  'Colorblind-Safe': ['#0173B2', '#029E73', '#ECE133', '#CC78BC', '#CA9161', '#949494', '#ECE2F0', '#A6ACAF'],
};

// The values a chart's `colorScheme` may hold: the palette names.
export const CHART_COLOR_PALETTE_NAMES = Object.keys(CHART_COLOR_PALETTES);

// The values a chart's `gradientDistribution` may hold: spread the gradient
// over the values themselves or over their rank.
export const CHART_GRADIENT_DISTRIBUTIONS = ['value', 'rank'];
