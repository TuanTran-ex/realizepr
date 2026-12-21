# Releasing

Releases are published to npm from CI by `.github/workflows/publish.yml` when a SemVer tag `vMAJOR.MINOR.PATCH` is pushed. The job runs `npm test` on Linux and macOS first and publishes with provenance (`npm publish --provenance`). Versioning rules are in `CHANGELOG.md`.

## One-time maintainer setup (manual)

Only the maintainer can do this. Tick each item and add the date when it is done.

- [ ] npm account exists and owns the `realizepr` package name
- [ ] 2FA is enabled on the npm account
- [ ] An npm automation token is stored as the repository secret `NPM_TOKEN`
- [ ] A test tag (for example `v0.1.1-rc.1`, published under the `next` dist-tag) published from CI and the npm page shows the provenance badge

## Go-live checklist for 1.0 (NFR-004, NFR-008, NFR-011)

Do these before the release steps below. Each item says how to check it.

- [x] `npm test` is green on Linux and macOS (the `test` job of the `ci` workflow on the release commit).
- [x] `docs/TESTING.md` lists every Must requirement and `test/coverage.test.mjs` passes.
- [x] `test/network-audit.test.mjs` passes and `docs/PRIVACY.md` still lists the four network paths.
- [ ] Every action in `.github/workflows/*.yml` and in `ci/templates/*.yml` is pinned by commit SHA (`test/workflows.test.mjs` checks this). Permissions: `ci.yml` asks for `contents: read` (its `secrets` job also `pull-requests: read`); the `artifact` and `cloudflare` templates ask for `contents: read` and `pull-requests: write`; the `pages` template asks for `contents: write` (it pushes the `gh-pages` branch) and `pull-requests: write`; `publish.yml` also asks for `id-token: write`. Check that nothing asks for more.
- [x] A release candidate was published from CI and the npm page shows the provenance badge (see the one-time setup above). Checked 2026-12-20: `0.1.1-rc.1` was published by the `publish` workflow on 2026-12-19 from tag `v0.1.1-rc.1`, and the registry holds a provenance attestation for it.
- [ ] The browser check below is filled in for this release.
- [ ] The Windows through WSL trial is recorded in the README support table.
- [ ] `CHANGELOG.md` has the 1.0 notes (under "Unreleased" until the release commit).
- [ ] The install time on a clean machine is under 5 minutes (NFR-003); write the measured time and date here: `____`

## Each release

1. Update `version` in `package.json` and add a `## [x.y.z]` section to `CHANGELOG.md`.
2. Make sure `npm test` is green, and run the browser check below.
3. Tag and push: `git tag vX.Y.Z && git push origin vX.Y.Z`. The workflow fails if the tag does not match `package.json`.

## Browser check (NFR-005, NFR-006)

The review page must render correctly on the two latest versions of Chrome, Firefox and Safari. Before a release, open a built review page (for example `realizepr build --static`) in each browser, in both `en` and `vi`, and record the result here. `npm test` already checks that `en` and `vi` have identical keys.

| Date | Release | Chrome | Firefox | Safari | Checked by |
|---|---|---|---|---|---|
| 2026-12-19 | 0.1.1-rc.1 | pass | pass | pass | maintainer |
