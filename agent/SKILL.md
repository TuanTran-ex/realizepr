---
name: realizepr-review-page
description: Use right after opening a pull request in this repository, or when asked to add or update its review page.
---

# Review page for a pull request

The page helps a reviewer understand the pull request before approving it. You write one short JSON file; CI builds the
page and links it on the pull request.

1. Check that the pull request belongs to this repository. If it does not, stop.
2. Run `realizepr guide` and follow its writing style.
3. Run `realizepr scaffold <owner/repo> <pr>`. It lists the changed files and creates `__DATA_DIR__/<repo>-<pr>.json`.
4. Fill that file.
5. Run `realizepr check <owner/repo> <pr>` and fix the file until it exits 0.
6. Commit only that data file to the pull request branch and push it. Follow this repository's rules for committing and
   pushing; ask the user when you are not sure you may.
7. Tell the user that CI will post the page link on the pull request.

The page is optional: if the user does not want one, skip these steps.
