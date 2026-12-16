import { describe, expect, it, vi } from 'vitest';
import { labelsForPullRequest, labelPullRequest } from '../../../scripts/release/prLabels.mjs';

describe('labelsForPullRequest', () => {
	it.each([
		['feat: add a colour legend', 'feature'],
		['fix: honour a cancel during worker startup', 'bug'],
		['perf: skip rebuilding the hidden sidebar', 'performance'],
		['docs: define the first result', 'documentation'],
		['refactor: clarify ingest timing', 'refactor'],
		['test: expect the computed step', 'tests'],
		['chore: tidy scripts', 'chores'],
		['chore(deps): bump vitest', 'chores'],
		['ci: run tests on Node 24', 'ci'],
		['build: update the Dockerfile', 'ci'],
	])('labels "%s" as %s', (title, label) => {
		expect(labelsForPullRequest({ title, base: 'develop' })).toEqual({ labels: [label], error: null });
	});

	it('adds breaking for a ! before the colon, with or without a scope', () => {
		expect(labelsForPullRequest({ title: 'feat!: drop the legacy project format', base: 'develop' }).labels)
			.toEqual(['feature', 'breaking']);
		expect(labelsForPullRequest({ title: 'fix(persistence)!: reject old snapshots', base: 'develop' }).labels)
			.toEqual(['bug', 'breaking']);
	});

	it('replaces labels from an earlier title and keeps labels it does not manage', () => {
		const result = labelsForPullRequest({ title: 'fix: correct the axis', base: 'develop', current: ['feature', 'good first issue', 'breaking'] });
		expect(result).toEqual({ labels: ['good first issue', 'bug'], error: null });
	});

	it.each([
		'Add a legend',
		'feature: add a legend',
		'revert: undo the legend',
		'feat:add a legend',
		'feat: ',
		'Feat: add a legend',
	])('rejects "%s" into develop and leaves the labels alone', title => {
		const result = labelsForPullRequest({ title, base: 'develop', current: ['feature'] });
		expect(result.labels).toEqual(['feature']);
		expect(result.error).toMatch(/Types: feat, fix, perf, docs, refactor, test, chore, ci, build\./);
	});

	it('labels a promotion into main as release whatever its title', () => {
		expect(labelsForPullRequest({ title: 'Promote develop to main', base: 'main', current: ['feature'] }))
			.toEqual({ labels: ['release'], error: null });
	});
});

describe('labelPullRequest', () => {
	const env = {
		GITHUB_TOKEN: 'token', GITHUB_REPOSITORY: 'owner/repo', GITHUB_API_URL: 'https://api.github.test',
		PR_NUMBER: '42', PR_TITLE: 'perf: skip work', PR_BASE: 'develop', PR_LABELS: '["feature"]',
	};

	it('replaces the pull request labels when they change', async () => {
		const fetch = vi.fn(async () => ({ ok: true }));
		await expect(labelPullRequest({ env, fetch, log: () => {} })).resolves.toBe(0);
		expect(fetch).toHaveBeenCalledWith('https://api.github.test/repos/owner/repo/issues/42/labels', expect.objectContaining({
			method: 'PUT',
			body: JSON.stringify({ labels: ['performance'] }),
			headers: expect.objectContaining({ Authorization: 'Bearer token' }),
		}));
	});

	it('sends nothing when the labels already match', async () => {
		const fetch = vi.fn();
		await expect(labelPullRequest({ env: { ...env, PR_LABELS: '["performance"]' }, fetch, log: () => {} })).resolves.toBe(0);
		expect(fetch).not.toHaveBeenCalled();
	});

	it('fails with a workflow error for an unrecognized title', async () => {
		const fetch = vi.fn();
		const log = vi.fn();
		await expect(labelPullRequest({ env: { ...env, PR_TITLE: 'Add a legend' }, fetch, log })).resolves.toBe(1);
		expect(fetch).not.toHaveBeenCalled();
		expect(log).toHaveBeenCalledWith(expect.stringMatching(/^::error title=Pull request title::/));
	});

	it('only warns when a fork pull request cannot be labeled with its read-only token', async () => {
		const fetch = vi.fn(async () => ({ ok: false, status: 403, text: async () => 'Resource not accessible by integration' }));
		const log = vi.fn();
		await expect(labelPullRequest({ env: { ...env, PR_FROM_FORK: 'true' }, fetch, log })).resolves.toBe(0);
		expect(log).toHaveBeenCalledWith('::warning title=Pull request labels::Fork pull requests cannot be labeled automatically. Add performance by hand.');
	});

	it('fails when GitHub rejects the update', async () => {
		const fetch = vi.fn(async () => ({ ok: false, status: 403, text: async () => 'Resource not accessible' }));
		await expect(labelPullRequest({ env, fetch, log: () => {} })).rejects.toThrow('403 Resource not accessible');
	});
});
