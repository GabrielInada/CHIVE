/** Entry point for .github/workflows/pr-labels.yml. Reads the pull request from the environment. */
import { labelPullRequest } from './prLabels.mjs';

process.exitCode = await labelPullRequest();
