# Security

## Supported versions

Only the latest `0.x` release receives fixes.

## Reporting a vulnerability

Use GitHub private vulnerability reporting on this repository ("Security" tab, "Report a vulnerability"). Please do not open a public issue for a vulnerability.

## Threat model

- **Running realizepr in a repository means you trust that repository.** Its `realizepr.config.json` chooses commands that run on your machine with your permissions: `chat.command` (run by the chat drawer, and by `doctor` to check that it exists) and `plugins` (loaded by almost every command). Read the config before running any command in a repository or on a branch you do not trust.
- Review data files are treated as untrusted: `pr` must be a number, and their text is escaped in the pages. A git-source review reads only normal clones (git data in a `.git` folder) inside the project or listed in `allowedRepoPaths`, and runs no diff or textconv drivers.
- `realizepr serve` binds to `127.0.0.1` only and answers only requests whose `Host` is `127.0.0.1`, `localhost` or the host of an entry in `allowedOrigins`. Do not expose its port to a network or the internet.
- The chat endpoint (`POST /__ask`) runs the command configured in `chat.command` on your machine, passing file content and the question. Only requests from `http://127.0.0.1:<port>`, `http://localhost:<port>` or an origin listed in `allowedOrigins` are accepted, and only for PRs that have a data file.
- In CI the workflow runs with the pull request's config and plugins; do not give it secrets that the pull request's author must not use.
- Add an origin to `allowedOrigins` only for a proxy you control (for example a private tailnet URL).
- Set `"chat": { "enabled": false }` to turn the feature off.
- Review data files and diffs may contain private code. They stay on your machine; the tool sends them only to the chat command you configure.
- Plugins listed in `plugins` run with your user's permissions. Install only plugins you trust.
