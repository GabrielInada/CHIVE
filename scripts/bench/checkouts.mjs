/** The two checkouts a paired comparison serves side by side. */
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ROOT } from '../lib/rawChrome.mjs';

const runGit = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }).trim();

export function resolveCommit(ref, git = runGit) {
	try {
		return git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
	} catch {
		throw new Error(`Unknown commit "${ref}"`);
	}
}

/**
 * Check out base, and head when given, as detached worktrees in temporary folders.
 * Without a head ref the head arm serves this working tree, uncommitted changes included.
 * @returns {Promise<{ arms: Record<'base' | 'head', { ref: string | null, sha: string, dirty: boolean, root: string }>, close: () => Promise<void> }>}
 */
export async function openCheckouts({ base, head }, git = runGit) {
	const created = [];
	async function close() {
		for (const root of created) {
			try {
				git('worktree', 'remove', '--force', root);
			} catch {
				// The folder is removed below; `git worktree prune` clears the stale entry.
			}
			await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
		}
	}
	const arms = {};
	try {
		for (const [arm, ref] of [['base', base], ['head', head]]) {
			if (ref === undefined) {
				arms[arm] = { ref: null, sha: git('rev-parse', 'HEAD'), dirty: Boolean(git('status', '--porcelain')), root: ROOT };
				continue;
			}
			const sha = resolveCommit(ref, git);
			const root = await mkdtemp(path.join(tmpdir(), `chive-${arm}-`));
			created.push(root);
			git('worktree', 'add', '--detach', root, sha);
			arms[arm] = { ref, sha, dirty: false, root };
		}
	} catch (error) {
		await close();
		throw error;
	}
	return { arms, close };
}
