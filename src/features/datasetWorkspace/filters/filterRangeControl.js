import { getNumericFilterDomain } from '../../../domain/filters/filterRule.js';
import { formatNumber, toFiniteNumber } from '../../../utils/formatters.js';

/**
 * Native thumbs share a track for between. Dragging reports bounds through
 * `onPreview` and writes nothing; only a change commits. A thumb released on its
 * starting value fires no change, so the preview ends with `onPreview(null)`.
 */
export function createFilterRangeControl(container, operator, { onCommit, onPreview = null }) {
	const track = document.createElement('div');
	track.className = 'filter-range';
	const readout = document.createElement('span');
	readout.className = 'filter-range-value';
	container.append(track, readout);

	const fields = operator === 'between' ? ['min', 'max'] : [operator === 'gt' ? 'min' : 'max'];
	const inputs = new Map();
	let sourceRows;
	let domain;
	let previewing = false;
	let format;
	let unset;
	let rule;
	let context;

	function display(preview) {
		const values = operator === 'between' ? [rule.min, rule.max] : [rule.value];
		if (operator === 'between' && toFiniteNumber(values[0]) > toFiniteNumber(values[1])) values.reverse();
		const labels = fields.map((field, index) => {
			const input = inputs.get(field);
			const value = preview ? input.valueAsNumber : toFiniteNumber(values[index]);
			const label = Number.isFinite(value) ? format(value) : unset;
			input.setAttribute('aria-valuetext', label);
			return label;
		});
		readout.textContent = operator === 'between' ? labels.join(' – ') : `${operator === 'gt' ? '>' : '<'} ${labels[0]}`;
		if (operator === 'between' && domain) {
			const lower = inputs.get('min');
			const upper = inputs.get('max');
			lower.setAttribute('aria-valuemax', upper.value);
			upper.setAttribute('aria-valuemin', lower.value);
			// At the right endpoint the lower thumb must be reachable to widen again.
			lower.classList.toggle('filter-range-front', lower.valueAsNumber === domain.max);
			const percent = value => domain.max === domain.min ? 0 : 100 * (value - domain.min) / (domain.max - domain.min);
			track.style.setProperty('--range-start', `${percent(lower.valueAsNumber)}%`);
			track.style.setProperty('--range-end', `${percent(upper.valueAsNumber)}%`);
		}
	}

	function constrain(field) {
		if (operator !== 'between') return;
		const lower = inputs.get('min');
		const upper = inputs.get('max');
		if (lower.valueAsNumber <= upper.valueAsNumber) return;
		if (field === 'min') lower.value = upper.value;
		else upper.value = lower.value;
	}

	const bounds = () => ({ min: inputs.get('min')?.value, max: inputs.get('max')?.value });

	function endAbandonedPreview() {
		if (!previewing) return;
		previewing = false;
		update(rule, context);
		onPreview?.(null);
	}

	// The change event of a release lands before a task queued from its pointerup.
	function release() {
		document.removeEventListener('pointerup', release);
		document.removeEventListener('pointercancel', release);
		setTimeout(endAbandonedPreview);
	}

	for (const field of fields) {
		const input = document.createElement('input');
		input.type = 'range';
		input.addEventListener('input', () => {
			previewing = true;
			constrain(field);
			display(true);
			onPreview?.(bounds());
		});
		input.addEventListener('change', () => {
			previewing = false;
			constrain(field);
			onCommit(bounds());
		});
		// Listening on the document catches a release outside the track. Re-adding
		// the same function is a no-op, so repeated presses cannot stack listeners.
		input.addEventListener('pointerdown', () => {
			document.addEventListener('pointerup', release);
			document.addEventListener('pointercancel', release);
		});
		input.addEventListener('blur', () => setTimeout(endAbandonedPreview));
		inputs.set(field, input);
		track.appendChild(input);
	}
	track.classList.toggle('filter-range-pair', operator === 'between');

	function update(nextRule, nextContext) {
		rule = nextRule;
		context = nextContext;
		const { rows, column, translate, locale, writable } = nextContext;
		if (sourceRows !== rows) {
			sourceRows = rows;
			domain = getNumericFilterDomain(rows, column.name);
			previewing = false;
		}
		format = value => formatNumber(value, locale, column.currency);
		unset = translate('chive-filter-unset');
		let lower = toFiniteNumber(rule.min);
		let upper = toFiniteNumber(rule.max);
		if (lower > upper) [lower, upper] = [upper, lower];
		for (const [field, input] of inputs) {
			input.setAttribute('aria-label', translate(field === 'min' ? 'chive-filter-lower' : 'chive-filter-upper', column.name));
			input.disabled = !writable || !domain || domain.min === domain.max;
			if (!domain || previewing) continue;
			input.min = String(domain.min);
			input.max = String(domain.max);
			input.step = String(domain.step);
			const bound = operator === 'between' ? (field === 'min' ? lower : upper) : toFiniteNumber(rule.value);
			input.value = String(Number.isFinite(bound) ? bound : domain[field]);
		}
		display(previewing);
	}

	return update;
}
