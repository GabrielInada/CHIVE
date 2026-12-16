/** git, GitHub and file access for the release scripts. Kept out of release.mjs so its logic is testable. */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FILES = { packageJson: 'package.json', packageLock: 'package-lock.json', citation: 'CITATION.cff' };

export const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();

export function readFiles() {
	return Object.fromEntries(Object.entries(FILES).map(([key, name]) => [key, readFileSync(ROOT + name, 'utf8')]));
}

export function writeFiles(files) {
	for (const [key, name] of Object.entries(FILES)) writeFileSync(ROOT + name, files[key]);
}

export function releaseNotesFile(tag) {
	const file = `.github/release-notes/${tag}.md`;
	return existsSync(ROOT + file) ? file : null;
}

function repository(env) {
	if (env.GITHUB_REPOSITORY) return env.GITHUB_REPOSITORY;
	const match = /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/.exec(git('remote', 'get-url', 'origin'));
	if (!match) throw new Error('Set GITHUB_REPOSITORY to owner/name');
	return match[1];
}

/** Reads a pull request's title and labels through the REST API, with GITHUB_TOKEN or the gh login. Returns null for an issue. */
export function pullRequestReader(env = process.env) {
	const repo = repository(env);
	const api = env.GITHUB_API_URL ?? 'https://api.github.com';
	const token = env.GITHUB_TOKEN ?? execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
	return async number => {
		const response = await globalThis.fetch(`${api}/repos/${repo}/issues/${number}`, {
			headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' },
		});
		if (!response.ok) throw new Error(`Reading #${number} failed: ${response.status} ${await response.text()}`);
		const { title, labels, pull_request: pullRequest } = await response.json();
		return pullRequest ? { number, title, labels: labels.map(label => label.name) } : null;
	};
}
