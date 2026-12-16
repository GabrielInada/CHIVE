/** Run by .github/workflows/publish-release.yml on push to main. Never pushes commits. */
import { execFileSync } from 'node:child_process';
import { git, readFiles, releaseNotesFile } from './io.mjs';
import { publishRelease } from './release.mjs';

const tag = publishRelease({
	files: readFiles(),
	sha: process.env.GITHUB_SHA,
	tagExists: name => git('ls-remote', '--tags', 'origin', `refs/tags/${name}`) !== '',
	notesFile: releaseNotesFile,
	gh: args => execFileSync('gh', args, { stdio: 'inherit' }),
});
console.log(`Published ${tag}.`);
