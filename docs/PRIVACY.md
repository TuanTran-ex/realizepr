# Privacy: what leaves your machine

RealizePR sends **no telemetry**. It collects nothing about you or your project, and `realizepr stats` counts pull requests on your own machine from one `gh` query and prints the result there.

The tool reaches the network through exactly **four paths**, and `test/network-audit.test.mjs` fails when the code adds another:

| # | Path | What it is | When |
|---|---|---|---|
| 1 | `gh` (GitHub CLI) | Reads pull requests, their files and review data from GitHub with your own login (`open`, `scaffold <owner/repo> <pr>`, `stats`, the visibility check of `init --ci`). | Only when you run those commands. |
| 2 | The AI command you configured | The code of one file and its diff, written to the command's standard input (`chat.command`, `chat.custom`). | Only after you agree on the page (and again if the command changes). Turn it off with `"chat": { "enabled": false }`. |
| 3 | Your own CI steps | The workflow that `init --ci` writes runs in your CI: it installs the package and posts one comment on the pull request. | On your pull requests, with your CI's token (`contents: read`, `pull-requests: write`). |
| 4 | Installing the package from npm | `npm i -g realizepr` (and the same line in the workflow). | When you install or update. |

Everything else stays local:

- The local server listens on `127.0.0.1` only and refuses other hosts and origins.
- The page makes requests only to that local server (live reload, file contents, chat).
- Your choice about chat is stored in `.realizepr/local.json`, which git ignores; no API key or token is stored.
- Other commands the tool starts are `git` (local), your configured chat command, and the program that opens your browser.

Support is best effort from the community; see the README.
