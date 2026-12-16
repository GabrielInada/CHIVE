/**
 * Label pull requests from their title prefix, and reject an unrecognized
 * prefix on pull requests into develop. The release notes in
 * .github/release.yml and the version bump group changes by these labels.
 * labelPullRequest.mjs runs this from .github/workflows/pr-labels.yml.
 */

/** Title prefix to label. */
export const TITLE_LABELS = Object.freeze({
	feat: 'feature',
	fix: 'bug',
	perf: 'performance',
	docs: 'documentation',
	refactor: 'refactor',
	test: 'tests',
	chore: 'chores',
	ci: 'ci',
	build: 'ci',
});

const MANAGED_LABELS = new Set([...Object.values(TITLE_LABELS), 'breaking', 'release']);
// type, optional (scope), optional ! for a breaking change, then ": " and a description.
const TITLE = /^([a-z]+)(?:\([^()\s]+\))?(!)?: \S/;

/**
 * @param {{ title: string, base: string, current?: string[] }} pullRequest
 * @returns {{ labels: string[], error: string | null }}
 */
export function labelsForPullRequest({ title, base, current = [] }) {
	const kept = current.filter(label => !MANAGED_LABELS.has(label));
	if (base === 'main') return { labels: [...kept, 'release'], error: null };
	const [, type, breaking] = TITLE.exec(title) ?? [];
	if (!Object.hasOwn(TITLE_LABELS, type ?? '')) {
		const types = Object.keys(TITLE_LABELS).join(', ');
		return { labels: current, error: `Start the title with a type and a colon, such as "fix: ". Types: ${types}. Add ! before the colon for a breaking change.` };
	}
	return { labels: [...kept, TITLE_LABELS[type], ...(breaking ? ['breaking'] : [])], error: null };
}

const sameLabels = (a, b) => a.length === b.length && a.every(label => b.includes(label));

/**
 * Apply the labels through the GitHub REST API. Returns the process exit code.
 */
export async function labelPullRequest({ env = process.env, fetch = globalThis.fetch, log = console.log } = {}) {
	const current = JSON.parse(env.PR_LABELS || '[]');
	const { labels, error } = labelsForPullRequest({ title: env.PR_TITLE ?? '', base: env.PR_BASE, current });
	if (error) {
		log(`::error title=Pull request title::${error}`);
		return 1;
	}
	if (sameLabels(labels, current)) return 0;
	const url = `${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}/issues/${env.PR_NUMBER}/labels`;
	const response = await fetch(url, {
		method: 'PUT',
		headers: {
			Accept: 'application/vnd.github+json',
			Authorization: `Bearer ${env.GITHUB_TOKEN}`,
			'X-GitHub-Api-Version': '2022-11-28',
		},
		body: JSON.stringify({ labels }),
	});
	if (!response.ok) {
		// A fork's pull_request token is read-only; the title check above still applies.
		if (env.PR_FROM_FORK === 'true') {
			log(`::warning title=Pull request labels::Fork pull requests cannot be labeled automatically. Add ${labels.join(', ')} by hand.`);
			return 0;
		}
		throw new Error(`Labeling failed: ${response.status} ${await response.text()}`);
	}
	log(`Labels: ${labels.join(', ')}`);
	return 0;
}
