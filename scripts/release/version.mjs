/**
 * Release version rules from #371. Every develop to main promotion is a
 * release; the labels of the pull requests merged since the last tag decide
 * the bump. 1.0.0 is set by hand after a recorded decision, never computed.
 */

const VERSION_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;
const FIRST_VERSION = '0.0.1';

function parseTag(tag) {
	const match = VERSION_TAG.exec(tag);
	return match ? match.slice(1).map(Number) : null;
}

/** The highest vX.Y.Z tag, or null. Pre-release and other tags are ignored. */
export function latestTag(tags) {
	const versions = tags.map(tag => [tag, parseTag(tag)]).filter(([, version]) => version);
	versions.sort(([, a], [, b]) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]);
	return versions[0]?.[0] ?? null;
}

/**
 * @param {string | null} lastTag
 * @param {{ number: number, labels: string[] }[]} pullRequests Merged since lastTag.
 */
export function nextVersion(lastTag, pullRequests) {
	if (!lastTag) return FIRST_VERSION;
	const [major, minor, patch] = parseTag(lastTag);
	const labels = new Set(pullRequests.flatMap(pullRequest => pullRequest.labels));
	if (major >= 1 && labels.has('breaking')) return `${major + 1}.0.0`;
	if (labels.has('feature') || labels.has('breaking')) return `${major}.${minor + 1}.0`;
	return `${major}.${minor}.${patch + 1}`;
}

/** The computed version, plus a hand-set 1.0.0 while releases are below it. */
export function acceptedVersions(lastTag, pullRequests) {
	const computed = nextVersion(lastTag, pullRequests);
	return lastTag && parseTag(lastTag)[0] === 0 ? [computed, '1.0.0'] : [computed];
}

/** Pull request numbers from merge commits and squash merges, in order, without repeats. */
export function pullRequestNumbers(subjects) {
	const numbers = subjects.map(subject => /^Merge pull request #(\d+) /.exec(subject) ?? / \(#(\d+)\)$/.exec(subject))
		.filter(Boolean)
		.map(match => Number(match[1]));
	return [...new Set(numbers)];
}

const TOP_LEVEL_VERSION = /^( {2}"version": ")[^"]*(")/m;
const CITATION_FIELD = field => new RegExp(`^${field}:.*$`, 'm');

/**
 * @param {{ packageJson: string, packageLock: string, citation: string }} files
 */
export function readVersions({ packageJson, packageLock, citation }) {
	const lock = JSON.parse(packageLock);
	const cited = /^version:\s*"?([^"\s]+)"?\s*$/m.exec(citation);
	return {
		packageJson: JSON.parse(packageJson).version,
		packageLock: lock.version === lock.packages?.['']?.version ? lock.version : `${lock.version} / ${lock.packages?.['']?.version}`,
		citation: cited ? cited[1] : null,
	};
}

function setCitationField(text, field, value) {
	const line = `${field}: ${value}`;
	if (CITATION_FIELD(field).test(text)) return text.replace(CITATION_FIELD(field), line);
	const eol = text.includes('\r\n') ? '\r\n' : '\n';
	return `${text.endsWith(eol) ? text : text + eol}${line}${eol}`;
}

/** Write the version without reformatting the files. `date` is YYYY-MM-DD for CITATION.cff. */
export function writeVersions({ packageJson, packageLock, citation }, version, date) {
	const rootPackage = packageLock.indexOf('"": {');
	if (!TOP_LEVEL_VERSION.test(packageJson) || !TOP_LEVEL_VERSION.test(packageLock) || rootPackage < 0) {
		throw new Error('Could not find the version fields in package.json and package-lock.json');
	}
	const lockHead = packageLock.slice(0, rootPackage).replace(TOP_LEVEL_VERSION, `$1${version}$2`);
	const lockTail = packageLock.slice(rootPackage).replace(/("version": ")[^"]*(")/, `$1${version}$2`);
	return {
		packageJson: packageJson.replace(TOP_LEVEL_VERSION, `$1${version}$2`),
		packageLock: lockHead + lockTail,
		citation: setCitationField(setCitationField(citation, 'version', version), 'date-released', date),
	};
}
