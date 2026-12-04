# Security

## Supported versions

Only the latest `0.x` release receives fixes.

## Reporting a vulnerability

Use GitHub private vulnerability reporting on this repository ("Security" tab, "Report a vulnerability"). Please do not open a public issue for a vulnerability.

## Threat model

- `realizepr serve` binds to `127.0.0.1` only. Do not expose its port to a network or the internet.
- The chat endpoint (`POST /__ask`) runs the command configured in `chat.command` on your machine, passing file content and the question. Only requests from `http://127.0.0.1:<port>`, `http://localhost:<port>` or an origin listed in `allowedOrigins` are accepted, and only for PRs that have a data file.
- Add an origin to `allowedOrigins` only for a proxy you control (for example a private tailnet URL).
- Set `"chat": { "enabled": false }` to turn the feature off.
- Review data files and diffs may contain private code. They stay on your machine; the tool sends them only to the chat command you configure.
- Plugins listed in `plugins` run with your user's permissions. Install only plugins you trust.
