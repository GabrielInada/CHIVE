/** npm run release:prepare: write the next version to package.json, package-lock.json and CITATION.cff. */
import { git, pullRequestReader, readFiles, writeFiles } from './io.mjs';
import { collectRelease, prepareRelease } from './release.mjs';

git('fetch', '--tags', '--quiet');
// Created on first use: before the first release there is no history to read.
let reader;
const readPullRequest = number => (reader ??= pullRequestReader())(number);
const release = await collectRelease({ git, readPullRequest });
const { version, files, notes } = prepareRelease(release, readFiles(), new Date().toISOString().slice(0, 10));
writeFiles(files);
if (!release.lastTag) {
	console.log(`No release tag yet. Wrote the first version, ${version}.`);
} else {
	console.log(`Wrote ${version} from ${release.pullRequests.length} pull requests since ${release.lastTag}:`);
	for (const { number, title, labels } of release.pullRequests) console.log(`  #${number} ${title} [${labels.join(', ')}]`);
}
for (const note of notes) console.warn(`Warning: ${note}`);
console.log(`Commit as "chore: prepare release ${version}" and merge it into develop before the promotion PR.`);
