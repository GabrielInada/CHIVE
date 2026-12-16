import { describe, expect, it, vi } from 'vitest';
import { checkVersion, collectRelease, prepareRelease, publishRelease } from '../../../scripts/release/release.mjs';

const FILES = {
	packageJson: '{\n  "name": "chive-dataviz",\n  "version": "0.0.1"\n}\n',
	packageLock: '{\n  "name": "chive-dataviz",\n  "version": "0.0.1",\n  "packages": {\n    "": {\n      "name": "chive-dataviz",\n      "version": "0.0.1"\n    }\n  }\n}\n',
	citation: 'cff-version: 1.2.0\nversion: 0.0.1\ndate-released: 2026-12-16\n',
};

function fakeGit({ tags = 'v0.0.1\nnightly', log = '' } = {}) {
	return vi.fn((...args) => {
		if (args[0] === 'tag') return tags;
		if (args[0] === 'log') return log;
		throw new Error(`unexpected git ${args.join(' ')}`);
	});
}

const labelsOf = map => vi.fn(async number => ({ number, title: `PR ${number}`, labels: map[number] ?? [] }));

describe('collectRelease', () => {
	it('reads the pull requests merged since the last tag and leaves out promotions', async () => {
		const git = fakeGit({ log: 'Merge pull request #12 from a/b\nfeat: x\nMerge pull request #13 from a/c\nMerge pull request #14 from a/develop' });
		const readPullRequest = labelsOf({ 12: ['feature'], 13: ['bug'], 14: ['release'] });
		const release = await collectRelease({ git, readPullRequest });
		expect(git).toHaveBeenCalledWith('log', '--first-parent', '--format=%s', 'v0.0.1..HEAD');
		expect(release).toEqual({
			lastTag: 'v0.0.1',
			pullRequests: [{ number: 12, title: 'PR 12', labels: ['feature'] }, { number: 13, title: 'PR 13', labels: ['bug'] }],
		});
	});

	it('skips numbers that belong to issues', async () => {
		const git = fakeGit({ log: 'Merge pull request #12 from a/b\nfix: something (#374)' });
		const readPullRequest = vi.fn(async number => (number === 374 ? null : { number, title: 'PR', labels: ['bug'] }));
		const release = await collectRelease({ git, readPullRequest });
		expect(release.pullRequests).toEqual([{ number: 12, title: 'PR', labels: ['bug'] }]);
	});

	it('reads no history before the first release', async () => {
		const git = fakeGit({ tags: '' });
		const readPullRequest = vi.fn();
		await expect(collectRelease({ git, readPullRequest })).resolves.toEqual({ lastTag: null, pullRequests: [] });
		expect(readPullRequest).not.toHaveBeenCalled();
	});
});

describe('prepareRelease', () => {
	it('writes the next version and names unlabeled pull requests', () => {
		const release = { lastTag: 'v0.0.1', pullRequests: [{ number: 12, title: 'feat: legend', labels: ['feature'] }, { number: 15, title: 'Old', labels: [] }] };
		const { version, files, notes } = prepareRelease(release, FILES, '2026-12-20');
		expect(version).toBe('0.1.0');
		expect(files.citation).toContain('version: 0.1.0\ndate-released: 2026-12-20\n');
		expect(notes.join('\n')).toContain('#15 Old has no release label and counts as a patch');
	});
});

describe('checkVersion', () => {
	const release = { lastTag: 'v0.0.1', pullRequests: [{ number: 13, title: 'fix: axis', labels: ['bug'] }] };

	it('passes when every file carries the computed version', () => {
		const files = prepareRelease(release, FILES, '2026-12-20').files;
		expect(checkVersion(release, files)).toEqual({ ok: true, message: 'Version 0.0.2 matches the pull requests since v0.0.1.' });
	});

	it('fails and names the files that disagree', () => {
		const result = checkVersion(release, FILES);
		expect(result.ok).toBe(false);
		expect(result.message).toBe('Expected version 0.0.2 from the pull requests since v0.0.1, found package.json 0.0.1, package-lock.json 0.0.1, CITATION.cff 0.0.1. Run npm run release:prepare.');
	});

	it('accepts the first release and a hand-set 1.0.0', () => {
		expect(checkVersion({ lastTag: null, pullRequests: [] }, FILES).ok).toBe(true);
		const one = prepareRelease({ lastTag: null, pullRequests: [] }, FILES, '2027-01-01').files;
		const declared = { packageJson: one.packageJson.replace('0.0.1', '1.0.0'), packageLock: one.packageLock.replaceAll('0.0.1', '1.0.0'), citation: one.citation.replace('0.0.1', '1.0.0') };
		expect(checkVersion(release, declared).ok).toBe(true);
	});
});

describe('publishRelease', () => {
	it('creates the tag and release with generated notes', () => {
		const gh = vi.fn();
		const tag = publishRelease({ files: FILES, sha: 'abc123', tagExists: () => false, notesFile: () => null, gh });
		expect(tag).toBe('v0.0.1');
		expect(gh).toHaveBeenCalledWith(['release', 'create', 'v0.0.1', '--target', 'abc123', '--title', 'v0.0.1', '--generate-notes']);
	});

	it('uses a handwritten note when one exists for the version', () => {
		const gh = vi.fn();
		publishRelease({ files: FILES, sha: 'abc123', tagExists: () => false, notesFile: tag => `.github/release-notes/${tag}.md`, gh });
		expect(gh.mock.calls[0][0]).toEqual(['release', 'create', 'v0.0.1', '--target', 'abc123', '--title', 'v0.0.1', '--notes-file', '.github/release-notes/v0.0.1.md']);
	});

	it('refuses a tag that already exists', () => {
		const gh = vi.fn();
		expect(() => publishRelease({ files: FILES, sha: 'abc123', tagExists: () => true, notesFile: () => null, gh }))
			.toThrow('Tag v0.0.1 already exists. Bump the version with npm run release:prepare before promoting.');
		expect(gh).not.toHaveBeenCalled();
	});

	it('refuses files that disagree on the version', () => {
		const gh = vi.fn();
		const files = { ...FILES, citation: 'cff-version: 1.2.0\nversion: 0.0.2\n' };
		expect(() => publishRelease({ files, sha: 'abc123', tagExists: () => false, notesFile: () => null, gh }))
			.toThrow('package.json, package-lock.json and CITATION.cff disagree: 0.0.1, 0.0.1, 0.0.2');
	});
});
