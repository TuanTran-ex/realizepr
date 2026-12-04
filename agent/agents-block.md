<!-- realizepr:start -->
## Review page (optional)
After opening a pull request, add its review page: run `realizepr guide`, then `realizepr scaffold <owner/repo> <pr>`,
fill `__DATA_DIR__/<repo>-<pr>.json`, and run `realizepr check <owner/repo> <pr>` until it exits 0. Commit that file to
the pull request branch and push, following this repository's rules. Details: the
`realizepr-review-page` skill (`.claude/skills/realizepr-review-page/SKILL.md` or
`.agents/skills/realizepr-review-page/SKILL.md`).
<!-- realizepr:end -->
