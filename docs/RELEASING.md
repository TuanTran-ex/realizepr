# Releasing

Releases are published to npm from CI by `.github/workflows/publish.yml` when a SemVer tag `vMAJOR.MINOR.PATCH` is pushed. The job runs `npm test` on Linux and macOS first and publishes with provenance (`npm publish --provenance`). Versioning rules are in `CHANGELOG.md`.

## One-time maintainer setup (manual)

Only the maintainer can do this. Tick each item and add the date when it is done.

- [ ] npm account exists and owns the `realizepr` package name
- [ ] 2FA is enabled on the npm account
- [ ] An npm automation token is stored as the repository secret `NPM_TOKEN`
- [ ] A test tag (for example `v0.1.1-rc.1`, published under the `next` dist-tag) published from CI and the npm page shows the provenance badge

## Each release

1. Update `version` in `package.json` and add a `## [x.y.z]` section to `CHANGELOG.md`.
2. Make sure `npm test` is green, and run the browser check below.
3. Tag and push: `git tag vX.Y.Z && git push origin vX.Y.Z`. The workflow fails if the tag does not match `package.json`.

## Browser check (NFR-005, NFR-006)

The review page must render correctly on the two latest versions of Chrome, Firefox and Safari. Before a release, open a built review page (for example `realizepr build --static`) in each browser, in both `en` and `vi`, and record the result here. `npm test` already checks that `en` and `vi` have identical keys.

| Date | Release | Chrome | Firefox | Safari | Checked by |
|---|---|---|---|---|---|
| 2026-12-19 | 0.1.1-rc.1 | pass | pass | pass | maintainer |
