/** Run by .github/workflows/release-version.yml on pull requests into main. */
import { git, pullRequestReader, readFiles } from './io.mjs';
import { checkVersion, collectRelease } from './release.mjs';

const release = await collectRelease({ git, readPullRequest: pullRequestReader() });
const { ok, message } = checkVersion(release, readFiles());
console.log(ok ? message : `::error title=Release version::${message}`);
process.exitCode = ok ? 0 : 1;
