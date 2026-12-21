# Sharing review pages with your team through CI

The author's agent writes the review data file and commits it with the pull request. CI builds a static page from it, publishes it and keeps **one** comment on the PR with the link. Reviewers read the page, then approve on GitHub.

## Set up a repository

```bash
cd your-project
realizepr init --ci                          # publisher: artifact (default)
realizepr init --ci --publisher cloudflare   # or: pages
```

For a private repository (or when its visibility cannot be determined with `gh`), `cloudflare` and `pages` are refused: the pages may be readable by anyone. Add `--confirm-public` to accept that; the workflow then carries a warning step.

This writes `.github/workflows/realizepr.yml` (and `realizepr.config.json` plus `.realizepr/` when missing). Commit them.

## Everyday flow

1. Open the pull request.
2. `realizepr scaffold <owner/repo> <pr>`, fill `.realizepr/data/<repo>-<pr>.json` (see `AUTHORING.md`), then `realizepr check <owner/repo> <pr>` until it exits 0.
3. Commit that file to the PR branch and push. CI comments with the link and rebuilds on every later push.

The page is optional. A PR without a data file gets one reminder comment and the check stays green. A data file that fails `check` fails the job.

### Reminder

CI runs `realizepr ci-missing` when it finds no data file. It comments how to add the page; when the file is pushed, the page link replaces that comment. A new PR usually gets the reminder once, because the file is named after the PR number.

No reminder for draft PRs, PRs from forks or PRs opened by bots. To turn it off, set `ci.remindMissing`: add `"ci": { "remindMissing": false }` to `realizepr.config.json`.

To have the author's agent write the file as soon as the PR is open, see "Agent automation" in `ADOPTING.md`.

A workflow installed earlier does not remind: run `realizepr init --ci` again (with your `--publisher`) to update it. The update keeps a workflow you edited and shows how far it differs; see "Update and uninstall" in `ADOPTING.md`.

### Require the page

By default the page is optional and the check stays green. To make it required, add `"ci": { "requirePage": true }` to `realizepr.config.json` (default `false`). Then a PR without a page gets the comment "Review page required" and a red check that says how to create it. Draft, fork and bot PRs are still left alone. CI reads this setting from the base branch, so a PR cannot switch it off by editing its own config. The value must be `true` or `false`; anything else stops the build and names the field.

## Publishers

### artifact (default)
No setup and no secrets. The page is a single HTML file attached to the workflow run. Reviewers open the run from the comment, download the file and open it in a browser. Only people with access to the repository can download it.

### cloudflare (Cloudflare Pages)
1. Create a Pages project (direct upload).
2. Add the repository variable `CLOUDFLARE_PAGES_PROJECT` and the secrets `CLOUDFLARE_API_TOKEN` (Pages edit permission) and `CLOUDFLARE_ACCOUNT_ID`.
3. **Put the project behind Cloudflare Access** (Zero Trust, Access, Applications), including preview deployments. Without it the preview URLs are public.

Each PR gets `https://pr-<number>.<project>.pages.dev`. Pull requests from forks are skipped.

### pages (GitHub Pages)
Pushes each page to `pr-<number>/index.html` on the `gh-pages` branch. Enable Pages for that branch. **For a private repository, restricting who can read the pages needs a GitHub plan that supports private Pages access control; otherwise they are public.** Pull requests from forks are skipped.

## Static pages

CI pages are static: changed files are embedded (limits: `static.embedMaxKbPerFile`, default 200, and `static.embedMaxKbTotal`, default 1500) and the AI chat is hidden. Try it locally with `realizepr export <owner/repo> <pr>`.

## Limits

- Verdicts and notes stay in each reader's browser.
- Old previews and `gh-pages` folders are not cleaned up.
- CI reads `realizepr.config.json` and plugins from the base branch; from the pull request it takes only the review data files (`*.json` in the data folder). A PR that edits the config or plugins takes effect only after it is merged. Re-run `realizepr init --ci` to update an older workflow.
- The workflow installs `realizepr` from npm at the version you initialized with; re-run `realizepr init --ci` to update it.
