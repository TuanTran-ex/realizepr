# Reading order: how files are scored

The review page opens with a **Read first** list: every file of the pull request, highest score first, with a short reason for each. The score comes from fixed rules. No AI is used, so the same PR always gives the same order.

## Signals and default points

A file's score is the sum of the points of these signals. Each signal has a **weight** (default `1`) that multiplies its points.

| Signal (`priority.weights` key) | Points at weight 1 | What it looks at |
|---|---|---|
| `lines` | 0 to 20 | Changed lines (added plus removed), linear up to 400 lines |
| `path` | 0 to 40 | The kind of file, from its path (table below) |
| `tests` | 15 | A source, security or migration file whose companion test is not among the changed files |
| `imports` | 0 to 15 | One point for each other changed file that imports it |
| `flag` | 30 | The author flagged the file |

File kinds for `path`:

| Kind | Points | Matches (examples) |
|---|---|---|
| security | 40 | `auth`, `login`, `session`, `token`, `crypto`, `permission`, `password`, `credential`, `secret`, `.env` in the path |
| migration | 35 | `migrations/`, `.sql`, `schema.prisma` |
| config | 20 | `.github/`, `*.yml`, `*.toml`, `Dockerfile`, `package.json`, `tsconfig*.json`, `config` in the name |
| source | 10 | Other code files |
| test, docs, generated, other | 0 | Test files (your `testPattern`), Markdown and text, lockfiles and `dist/`, anything else |

The companion test is found by name: a changed test file whose file name contains the file's name (`auth.mjs` and `auth.test.mjs`). Imports are found in the diff for JavaScript, TypeScript and Python files and only count relative imports between changed files; other languages get no import points. When a kind or an import cannot be determined, that signal is left out without an error.

## The author flag

The author can flag a file that deserves a close look by adding `flag` (a short reason) to the file of a decision:

```json
{ "match": "src/payment.mjs", "what": "Charges the card", "flag": "Changes how refunds are rounded" }
```

The flag adds the `flag` points, and the reason shows "author flag" with your text, so reviewers can tell it from the automatic signals. Files without a flag are scored from the automatic signals alone.

## Tuning the weights

In `realizepr.config.json`:

```json
"priority": { "weights": { "lines": 1, "path": 1, "tests": 1, "imports": 1, "flag": 1 } }
```

Every key is optional and must be a number of `0` or more. `0` turns a signal off (it adds nothing and is never named in a reason); `2` doubles it. A wrong key, a negative number or a non-number stops the build with a message that names the field. In CI the config is read from the base branch, so a pull request cannot change its own weights.

## Ties

Files are ordered by score, highest first, and files with the same score by path, so the order is the same in every build. When all files have the same score, the page lists them by path, shows no priority label and says that the files score alike.
