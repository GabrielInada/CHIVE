<!-- Start the title with feat:, fix:, perf:, docs:, refactor:, test:, chore:, ci: or build:, and add ! before the colon for a breaking change. The prefix sets the label and the release-note category. -->

## Summary

<!-- Describe what changed, why it changed, and any user-visible effect. -->

## Related issue

<!-- Write Closes #123 only when this PR fully resolves the issue, and Refs #123 when it is part of the work. Use the same keyword in the commit message. GitHub closes the issue when the commit reaches main at the next promotion. Use N/A only for a develop -> main promotion PR. -->

Refs #123

## Verification

<!-- Report the command or check performed and its result. Use N/A with a reason only when a check does not apply. -->

- `npm run check`:
- Browser smoke test (`npm run dev`):
- Focused tests:
- Raw-static smoke test (`python -m http.server 8080`):

<!-- The raw-static smoke test is required for changes to imports, workers, assets, deployment, or runtime dependency loading. Otherwise, explain why it is N/A. -->

## Performance evidence (`perf:` PRs only)

<!-- Paired rounds as described in docs/development/performance-standard.md#proven-improvements. Write N/A for other PRs. -->

- Case (operation, chart, size, CPU profile, metric):
- Median new/old ratio and interval (second smallest to second largest):
- Rounds faster by more than t:
- t and its calibration date:
- Order scheme:
- Old and new commits:
- Chrome version and CPU affinity:
- Command or script:

## Screenshots or recordings

<!-- Attach screenshots or recordings for UI changes. Otherwise, write N/A and explain why. -->

## Checklist

- [ ] The base branch is `develop`, or this PR promotes `develop` to `main`.
- [ ] The changes are scoped; unrelated cleanup is kept in a separate PR.
- [ ] The related issue is referenced above, or marked `N/A` only for a `develop` to `main` promotion.
- [ ] Tests were added or updated when behavior changed.
- [ ] Applicable documentation was updated, and UI text changes include all three files in `src/i18n/`.
- [ ] Generated `dist/` and `coverage/` files are not included.
