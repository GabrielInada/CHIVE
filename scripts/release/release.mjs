/**
 * Release steps around version.mjs: collect the pull requests since the last
 * tag, prepare the version files, check them on a promotion PR and publish
 * the tagged release from main. The CLI files beside this one supply git,
 * GitHub and the file system. See CONTRIBUTING.md, "Releases".
 */
import { acceptedVersions, latestTag, nextVersion, pullRequestNumbers, readVersions, writeVersions } from './version.mjs';

const FILE_NAMES = { packageJson: 'package.json', packageLock: 'package-lock.json', citation: 'CITATION.cff' };
const lines = text => text.split(/\r?\n/).filter(Boolean);

/**
 * Run on develop or a branch from it, so the first-parent line is develop's merge history.
 *
 * @param {{ git: (...args: string[]) => string, readPullRequest: (number: number) => Promise<{ number: number, title: string, labels: string[] } | null> }} io
 */
export async function collectRelease({ git, readPullRequest }) {
	const lastTag = latestTag(lines(git('tag', '--list', 'v*')));
	if (!lastTag) return { lastTag: null, pullRequests: [] };
	// develop's own line only: commits inside merged branches can mention issues as (#N).
	const numbers = pullRequestNumbers(lines(git('log', '--first-parent', '--format=%s', `${lastTag}..HEAD`)));
	const pullRequests = (await Promise.all(numbers.map(readPullRequest))).filter(Boolean);
	// Promotions into main carry the release label; their changes are listed through their own PRs.
	return { lastTag, pullRequests: pullRequests.filter(pullRequest => !pullRequest.labels.includes('release')) };
}

const RELEASE_LABELS = ['breaking', 'feature', 'performance', 'bug', 'documentation', 'refactor', 'tests', 'chores', 'ci'];

export function prepareRelease(release, files, date) {
	const version = nextVersion(release.lastTag, release.pullRequests);
	const notes = release.pullRequests
		.filter(pullRequest => !pullRequest.labels.some(label => RELEASE_LABELS.includes(label)))
		.map(pullRequest => `#${pullRequest.number} ${pullRequest.title} has no release label and counts as a patch.`);
	return { version, files: writeVersions(files, version, date), notes };
}

export function checkVersion(release, files) {
	const accepted = acceptedVersions(release.lastTag, release.pullRequests);
	const found = readVersions(files);
	const since = release.lastTag ? `the pull requests since ${release.lastTag}` : 'no earlier release';
	const values = Object.values(found);
	if (values.every(value => value === values[0]) && accepted.includes(values[0])) {
		return { ok: true, message: `Version ${values[0]} matches ${since}.` };
	}
	const listed = Object.entries(found).map(([key, value]) => `${FILE_NAMES[key]} ${value ?? 'missing'}`).join(', ');
	return { ok: false, message: `Expected version ${accepted[0]} from ${since}, found ${listed}. Run npm run release:prepare.` };
}

/**
 * Tag the version from the files and publish its release. Returns the tag.
 *
 * @param {{ files: object, sha: string, tagExists: (tag: string) => boolean, notesFile: (tag: string) => string | null, gh: (args: string[]) => void }} io
 */
export function publishRelease({ files, sha, tagExists, notesFile, gh }) {
	const found = Object.values(readVersions(files));
	if (!found.every(value => value === found[0])) {
		throw new Error(`package.json, package-lock.json and CITATION.cff disagree: ${found.join(', ')}`);
	}
	const tag = `v${found[0]}`;
	if (tagExists(tag)) throw new Error(`Tag ${tag} already exists. Bump the version with npm run release:prepare before promoting.`);
	const notes = notesFile(tag);
	gh(['release', 'create', tag, '--target', sha, '--title', tag, ...(notes ? ['--notes-file', notes] : ['--generate-notes'])]);
	return tag;
}
