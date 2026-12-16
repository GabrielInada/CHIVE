/**
 * Pin benchmark Chrome to chosen logical processors on Windows.
 *
 * On hybrid CPUs Windows can move Chrome between performance and efficiency
 * cores from one page to the next, so the same code runs at two speeds. A
 * child process inherits its parent's affinity, so the launcher pins the Node
 * process, starts Chrome and restores Node. See docs/development/performance-standard.md.
 */
import { execFileSync } from 'node:child_process';

const MAX_SAFE_MASK = 2 ** 53 - 1;

function runPowerShell(command) {
	return execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8' }).trim();
}

// GetSystemCpuSetInformation reports an efficiency class per logical
// processor; a higher class is a faster core.
const READ_CPU_SETS = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ChiveCpuSets {
	[DllImport("kernel32.dll", SetLastError = true)]
	static extern bool GetSystemCpuSetInformation(IntPtr info, uint length, out uint returned, IntPtr process, uint flags);
	public static string Read() {
		uint length;
		GetSystemCpuSetInformation(IntPtr.Zero, 0, out length, IntPtr.Zero, 0);
		IntPtr buffer = Marshal.AllocHGlobal((int)length);
		var text = new System.Text.StringBuilder();
		try {
			if (!GetSystemCpuSetInformation(buffer, length, out length, IntPtr.Zero, 0)) return "";
			for (int offset = 0; offset < length; offset += Marshal.ReadInt32(buffer, offset)) {
				text.AppendFormat("{0}:{1}\\n", Marshal.ReadByte(buffer, offset + 14), Marshal.ReadByte(buffer, offset + 18));
			}
		} finally {
			Marshal.FreeHGlobal(buffer);
		}
		return text.ToString();
	}
}
'@
[ChiveCpuSets]::Read()`;

/** @returns {{ logicalProcessor: number, efficiencyClass: number }[]} */
export function readCpuSets(powershell = runPowerShell) {
	return powershell(READ_CPU_SETS).split(/\r?\n/).filter(Boolean).map(line => {
		const [logicalProcessor, efficiencyClass] = line.split(':').map(Number);
		return { logicalProcessor, efficiencyClass };
	});
}

/** The mask of every logical processor in the fastest core class. */
export function performanceMask(cpuSets) {
	const classes = new Set(cpuSets.map(set => set.efficiencyClass));
	if (classes.size < 2) throw new Error('--cpu-affinity performance needs a hybrid CPU; this one has one core class');
	const fastest = Math.max(...classes);
	return cpuSets.filter(set => set.efficiencyClass === fastest)
		.reduce((mask, set) => mask + 2 ** set.logicalProcessor, 0);
}

/**
 * Resolve the --cpu-affinity option to a normalized hex mask, or null to leave
 * Chrome unpinned.
 *
 * @param {string | undefined} value A hex mask such as 0xF, or "performance".
 */
export function resolveCpuAffinity(value, { platform = process.platform, logicalCores, readCpuSets: read = readCpuSets } = {}) {
	if (value === undefined) return null;
	if (platform !== 'win32') throw new Error('--cpu-affinity is supported only on Windows');
	let mask;
	if (value === 'performance') {
		mask = performanceMask(read());
	} else {
		if (!/^(0x)?[0-9a-f]+$/i.test(value)) throw new Error('Expected --cpu-affinity performance or a hex mask such as 0xF');
		mask = Number.parseInt(value.replace(/^0x/i, ''), 16);
		if (mask === 0 || mask > MAX_SAFE_MASK) throw new Error('Expected a nonzero --cpu-affinity mask of at most 53 bits');
	}
	if (Number.isSafeInteger(logicalCores) && mask >= 2 ** logicalCores) {
		throw new Error(`--cpu-affinity ${value} names a processor outside this machine's ${logicalCores} logical processors`);
	}
	return `0x${mask.toString(16)}`;
}

/** Read the affinity masks of the given process ids, skipping processes that have exited. */
export function readAffinities(ids, powershell = runPowerShell) {
	const output = powershell(`foreach ($id in @(${ids.map(Number).join(',')})) { try { '{0}:{1}' -f $id, [int64](Get-Process -Id $id -ErrorAction Stop).ProcessorAffinity } catch {} }`);
	return new Map(output.split(/\r?\n/).filter(Boolean).map(line => line.split(':').map(Number)));
}

export function setAffinity(id, mask, powershell = runPowerShell) {
	powershell(`(Get-Process -Id ${Number(id)}).ProcessorAffinity = ${Number(mask)}`);
}

/**
 * Start a process with the given affinity by pinning this process around the spawn.
 *
 * @template T
 * @param {string} hexMask
 * @param {() => T} start Spawns the child synchronously.
 * @returns {T}
 */
export function startPinned(hexMask, start, powershell = runPowerShell) {
	const original = readAffinities([process.pid], powershell).get(process.pid);
	setAffinity(process.pid, Number.parseInt(hexMask, 16), powershell);
	try {
		return start();
	} finally {
		setAffinity(process.pid, original, powershell);
	}
}

/** Every process Chrome reports, with its current mask. */
export async function chromeAffinities(cdp, powershell = runPowerShell) {
	const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
	const masks = readAffinities(processInfo.map(item => item.id), powershell);
	return processInfo.filter(item => masks.has(item.id))
		.map(item => ({ type: item.type, id: item.id, mask: masks.get(item.id) }));
}

export function checkChromeAffinity(processes, hexMask) {
	const expected = Number.parseInt(hexMask, 16);
	const outside = processes.filter(item => item.mask !== expected);
	if (outside.length) {
		const names = outside.map(item => `${item.type} ${item.id} (0x${item.mask.toString(16)})`).join(', ');
		throw new Error(`Chrome processes outside CPU affinity ${hexMask}: ${names}`);
	}
}
