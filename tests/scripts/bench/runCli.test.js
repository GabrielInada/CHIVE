import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { execPath } from 'node:process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const script = fileURLToPath(new URL('../../../scripts/bench/run.mjs', import.meta.url));

// Option errors stop the runner before it reads inputs or opens Chrome.
function run(...args) {
	return spawnSync(execPath, [script, ...args], { cwd: tmpdir(), encoding: 'utf8' });
}

it.each([
	[['--head', 'develop'], 'Use --head with --compare'],
	[['--rounds', '10'], 'Use --rounds with --compare'],
	[['--threshold-from', 'aa.json'], 'Use --threshold-from with --compare'],
	[['--compare', 'develop', '--trials', '5'], 'Leave out --trials and --datasets'],
	[['--compare', 'develop', '--datasets', 'all'], 'Leave out --trials and --datasets'],
	[['--compare', 'develop', '--metric', 'colorsShown'], 'Unknown --metric "colorsShown"'],
	[['--compare', 'develop', '--rounds', '9'], 'Expected --rounds 5, 10 or 20'],
])('rejects paired options %j', (args, message) => {
	const result = run(...args);
	expect(result.status).toBe(1);
	expect(result.stderr).toContain(message);
});
