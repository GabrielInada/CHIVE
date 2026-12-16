import { describe, expect, it } from 'vitest';
import {
	acceptedVersions,
	latestTag,
	nextVersion,
	pullRequestNumbers,
	readVersions,
	writeVersions,
} from '../../../scripts/release/version.mjs';

const pr = (number, ...labels) => ({ number, labels });

describe('nextVersion', () => {
	it('starts at 0.0.1 when no release tag exists', () => {
		expect(nextVersion(null, [pr(1, 'feature'), pr(2, 'breaking')])).toBe('0.0.1');
	});

	it.each([
		['fixes, docs and maintenance bump the patch', [pr(1, 'bug'), pr(2, 'documentation'), pr(3, 'tests')], '0.3.5'],
		['a feature bumps the minor below 1.0.0', [pr(1, 'bug'), pr(2, 'feature')], '0.4.0'],
		['a breaking change bumps the minor below 1.0.0', [pr(1, 'feature', 'breaking')], '0.4.0'],
		['a promotion with no pull requests still bumps the patch', [], '0.3.5'],
		['an unlabeled pull request bumps the patch', [pr(1)], '0.3.5'],
	])('%s', (_name, pullRequests, expected) => {
		expect(nextVersion('v0.3.4', pullRequests)).toBe(expected);
	});

	it('bumps the major for a breaking change from 1.0.0 and the minor for a feature', () => {
		expect(nextVersion('v1.2.3', [pr(1, 'breaking')])).toBe('2.0.0');
		expect(nextVersion('v1.2.3', [pr(1, 'feature')])).toBe('1.3.0');
		expect(nextVersion('v1.2.3', [pr(1, 'performance')])).toBe('1.2.4');
	});

	it('never produces 1.0.0 on its own', () => {
		expect(nextVersion('v0.9.9', [pr(1, 'breaking')])).toBe('0.10.0');
	});
});

describe('acceptedVersions', () => {
	it('also accepts a hand-set 1.0.0 while the last release is below it', () => {
		expect(acceptedVersions('v0.4.2', [pr(1, 'bug')])).toEqual(['0.4.3', '1.0.0']);
		expect(acceptedVersions('v1.0.0', [pr(1, 'bug')])).toEqual(['1.0.1']);
		expect(acceptedVersions(null, [])).toEqual(['0.0.1']);
	});
});

describe('latestTag', () => {
	it('picks the highest version tag and ignores other tags', () => {
		expect(latestTag(['v0.0.9', 'v0.0.10', 'nightly', 'v0.1.0-rc.1', 'v0.0.2'])).toBe('v0.0.10');
		expect(latestTag(['nightly'])).toBeNull();
	});
});

describe('pullRequestNumbers', () => {
	it('reads merge and squash commit subjects and skips other commits', () => {
		expect(pullRequestNumbers([
			'Merge pull request #382 from GabrielInada/ci/pr-labels-and-release-notes',
			'ci: label pull requests from their titles and group release notes',
			'fix: correct the axis (#390)',
			'Merge branch develop into feat/x',
			'Merge pull request #382 from GabrielInada/ci/pr-labels-and-release-notes',
		])).toEqual([382, 390]);
	});
});

describe('readVersions and writeVersions', () => {
	const files = {
		packageJson: '{\r\n  "name": "chive-dataviz",\r\n  "version": "1.0.0",\r\n  "dependencies": {\r\n    "d3": "^7.9.0"\r\n  }\r\n}\r\n',
		packageLock: '{\r\n  "name": "chive-dataviz",\r\n  "version": "1.0.0",\r\n  "lockfileVersion": 3,\r\n  "packages": {\r\n    "": {\r\n      "name": "chive-dataviz",\r\n      "version": "1.0.0"\r\n    },\r\n    "node_modules/x": {\r\n      "version": "1.0.0"\r\n    }\r\n  }\r\n}\r\n',
		citation: 'cff-version: 1.2.0\ntitle: "CHIVE"\nlicense: MIT\n',
	};

	it('writes the version to all three files, keeping line endings and dependency versions', () => {
		const written = writeVersions(files, '0.0.2', '2026-12-16');
		expect(readVersions(written)).toEqual({ packageJson: '0.0.2', packageLock: '0.0.2', citation: '0.0.2' });
		expect(written.packageJson).toContain('"version": "0.0.2",\r\n');
		expect(written.packageLock).toContain('"node_modules/x": {\r\n      "version": "1.0.0"');
		expect(written.citation).toBe('cff-version: 1.2.0\ntitle: "CHIVE"\nlicense: MIT\nversion: 0.0.2\ndate-released: 2026-12-16\n');
		expect(writeVersions(written, '0.0.3', '2026-12-20').citation)
			.toBe('cff-version: 1.2.0\ntitle: "CHIVE"\nlicense: MIT\nversion: 0.0.3\ndate-released: 2026-12-20\n');
	});

	it('reads a missing citation version as null', () => {
		expect(readVersions(files)).toEqual({ packageJson: '1.0.0', packageLock: '1.0.0', citation: null });
	});
});
