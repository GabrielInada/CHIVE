import { describe, expect, it } from 'vitest';
import {
	checkChromeAffinity,
	performanceMask,
	resolveCpuAffinity,
} from '../../scripts/lib/cpuAffinity.mjs';

const HYBRID = [
	...[0, 1, 2, 3].map(logicalProcessor => ({ logicalProcessor, efficiencyClass: 1 })),
	...[4, 5, 6, 7, 8, 9, 10, 11].map(logicalProcessor => ({ logicalProcessor, efficiencyClass: 0 })),
];
const windows = { platform: 'win32', logicalCores: 12, readCpuSets: () => HYBRID };

describe('resolveCpuAffinity', () => {
	it('leaves Chrome unpinned without the option', () => {
		expect(resolveCpuAffinity(undefined, windows)).toBeNull();
	});

	it('accepts a hexadecimal mask with or without 0x and normalizes it', () => {
		expect(resolveCpuAffinity('0xF', windows)).toBe('0xf');
		expect(resolveCpuAffinity('30', windows)).toBe('0x30');
	});

	it('builds the mask of the fastest core class for "performance"', () => {
		expect(resolveCpuAffinity('performance', windows)).toBe('0xf');
	});

	it.each(['0', '0x0', 'zz', '-1', '0xF0F0F0F0F0F0F0F0F'])('rejects the mask %s', value => {
		expect(() => resolveCpuAffinity(value, windows)).toThrow(/--cpu-affinity/);
	});

	it('rejects a mask naming a logical processor the machine does not have', () => {
		expect(() => resolveCpuAffinity('0x1000', windows)).toThrow(/12 logical processors/);
	});

	it('is Windows only', () => {
		expect(() => resolveCpuAffinity('0xf', { ...windows, platform: 'linux' })).toThrow(/Windows/);
	});
});

describe('performanceMask', () => {
	it('selects every logical processor in the highest efficiency class', () => {
		expect(performanceMask([
			{ logicalProcessor: 0, efficiencyClass: 0 },
			{ logicalProcessor: 1, efficiencyClass: 2 },
			{ logicalProcessor: 2, efficiencyClass: 1 },
			{ logicalProcessor: 3, efficiencyClass: 2 },
		])).toBe(0b1010);
	});

	it('refuses a CPU whose cores all share one class', () => {
		expect(() => performanceMask(HYBRID.map(set => ({ ...set, efficiencyClass: 0 }))))
			.toThrow(/one core class/);
	});
});

describe('checkChromeAffinity', () => {
	it('passes when every Chrome process has the mask', () => {
		expect(() => checkChromeAffinity([{ type: 'browser', id: 1, mask: 15 }, { type: 'renderer', id: 2, mask: 15 }], '0xf'))
			.not.toThrow();
	});

	it('names each process outside the mask', () => {
		expect(() => checkChromeAffinity([{ type: 'browser', id: 1, mask: 15 }, { type: 'GPU', id: 7, mask: 4095 }], '0xf'))
			.toThrow('Chrome processes outside CPU affinity 0xf: GPU 7 (0xfff)');
	});
});
