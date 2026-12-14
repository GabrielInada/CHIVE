/**
 * Session-only chart render approvals and the shared budget notice UI.
 *
 * The page owns both the settings and individual container approvals.
 * Neither travels with a dataset, a panel snapshot or a saved project.
 */

/** @type {Record<string, boolean>} */
const limits = { scatter: true, scatter3d: true, network: true, tin: true };
/** @type {Map<string, WeakSet<HTMLElement>>} */
const approvalsByType = new Map();

/** Return a copy for the settings dialog. */
export function getRenderLimits() {
	return { ...limits };
}

/**
 * Apply one or more limits together so the caller can schedule one redraw.
 * @param {Record<string, boolean>} changes
 * @returns {boolean} Whether the rendering policy changed.
 */
export function setRenderLimits(changes) {
	let changed = false;
	for (const type of Object.keys(limits)) {
		const enabled = changes[type];
		if (typeof enabled !== 'boolean' || enabled === limits[type]) continue;
		limits[type] = enabled;
		// Any change to this limit clears prior full-render approvals for this chart type.
		approvalsByType.delete(type);
		changed = true;
	}
	return changed;
}

/**
 * @param {HTMLElement} container
 * @param {string} chartType
 * @returns {boolean}
 */
export function hasFullRenderApproval(container, chartType) {
	return limits[chartType] === false || approvalsByType.get(chartType)?.has(container) === true;
}

/**
 * @param {HTMLElement} container
 * @param {string} chartType
 */
export function approveFullRender(container, chartType) {
	let approvals = approvalsByType.get(chartType);
	if (!approvals) {
		approvals = new WeakSet();
		approvalsByType.set(chartType, approvals);
	}
	approvals.add(container);
}

/**
 * Append a localized render-budget notice and an explicit full-render action.
 *
 * @param {HTMLElement} container
 * @param {Object} options
 * @param {string} options.message
 * @param {string} options.actionLabel
 * @param {() => void} options.onApprove
 * @param {boolean} [options.blocked=false]
 * @returns {HTMLElement}
 */
export function appendRenderBudgetNotice(
	container,
	{ message, actionLabel, onApprove, blocked = false },
) {
	container.querySelector('.chart-render-budget-notice')?.remove();

	const notice = document.createElement('div');
	notice.className = 'chart-render-budget-notice';
	notice.classList.toggle('chart-render-budget-notice--blocked', blocked);
	notice.setAttribute('role', 'status');

	const text = document.createElement('span');
	text.textContent = message;

	const button = document.createElement('button');
	button.type = 'button';
	button.className = 'btn-secondary chart-render-budget-action';
	button.textContent = actionLabel;
	button.addEventListener('click', () => {
		button.disabled = true;
		onApprove();
	}, { once: true });

	notice.append(text, button);
	container.appendChild(notice);
	return notice;
}
