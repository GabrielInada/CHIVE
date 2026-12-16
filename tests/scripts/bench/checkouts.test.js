import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { openCheckouts, resolveCommit } from '../../../scripts/bench/checkouts.mjs';
import { ROOT } from '../../../scripts/lib/rawChrome.mjs';

/** Records git calls and answers the few that openCheckouts reads. */
function fakeGit({ unknown = [], status = '' } = {}) {
	const calls = [];
	const git = (...args) => {
		calls.push(args);
		if (args[0] === 'rev-parse' && args[1] === 'HEAD') return 'h'.repeat(40);
		if (args[0] === 'rev-parse') {
			const ref = args.at(-1).replace('^{commit}', '');
			if (unknown.includes(ref)) throw new Error('fatal');
			return `${ref}-sha`;
		}
		if (args[0] === 'status') return status;
		return '';
	};
	return { git, calls };
}

describe('paired checkouts', () => {
	it('checks out the base in a detached worktree and serves the working tree as head', async () => {
		const { git, calls } = fakeGit({ status: ' M src/app.js' });
		const { arms, close } = await openCheckouts({ base: 'develop' }, git);
		expect(arms.base).toMatchObject({ ref: 'develop', sha: 'develop-sha', dirty: false });
		expect(arms.head).toEqual({ ref: null, sha: 'h'.repeat(40), dirty: true, root: ROOT });
		expect(calls).toContainEqual(['worktree', 'add', '--detach', arms.base.root, 'develop-sha']);
		expect(existsSync(arms.base.root)).toBe(true);
		await close();
		expect(calls).toContainEqual(['worktree', 'remove', '--force', arms.base.root]);
		expect(existsSync(arms.base.root)).toBe(false);
	});

	it('checks out both refs for an A/A run of one commit', async () => {
		const { git } = fakeGit();
		const { arms, close } = await openCheckouts({ base: 'v0.0.1', head: 'v0.0.1' }, git);
		expect(arms.head).toMatchObject({ ref: 'v0.0.1', sha: arms.base.sha, dirty: false });
		expect(arms.head.root).not.toBe(arms.base.root);
		await close();
	});

	it('names an unknown ref and removes a base it already checked out', async () => {
		expect(() => resolveCommit('nope', fakeGit({ unknown: ['nope'] }).git)).toThrow('Unknown commit "nope"');
		const { git, calls } = fakeGit({ unknown: ['missing'] });
		await expect(openCheckouts({ base: 'develop', head: 'missing' }, git)).rejects.toThrow('Unknown commit "missing"');
		const [, , , root] = calls.find(call => call[0] === 'worktree' && call[1] === 'add');
		expect(calls).toContainEqual(['worktree', 'remove', '--force', root]);
		expect(existsSync(root)).toBe(false);
	});
});
