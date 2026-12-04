# Contributing to RealizePR

Thanks for helping. realizepr stays small on purpose: a zero-dependency core that turns a pull request into a readable review page. Larger features (hosting, team dashboards) belong in plugins or separate projects.

## Run the tests

```bash
npm test
```

Node 20 or newer. There are no dependencies to install.

## Add or fix a language

Copy `locales/en.json` to `locales/<code>.json`, translate the values, keep every key. `npm test` checks that `en` and `vi` have the same keys.

## Sign your commits (DCO)

Every commit needs a `Signed-off-by` line that says you wrote the change or have the right to submit it, under the Developer Certificate of Origin 1.1 (https://developercertificate.org). Add it with:

```bash
git commit -s -m "fix: describe the change"
```

This adds `Signed-off-by: Your Name <you@example.com>`. CI rejects pull requests with unsigned commits.

By contributing you agree that your contribution is licensed under the Apache License 2.0 (see `LICENSE`).

## Pull requests

- One focused change per pull request, with a test when behavior changes.
- Use descriptive names in code; no single-letter variables.
- No new runtime dependencies without a prior discussion in an issue.

## Reporting problems

Bugs and ideas: open an issue. Security problems: see `SECURITY.md`. Conduct: see `CODE_OF_CONDUCT.md`.
