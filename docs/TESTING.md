# Which test covers which requirement (NFR-008)

Every **Must** functional requirement has at least one automated test (or a manual procedure written down). The table below is the map. `test/coverage.test.mjs` fails when a Must requirement is missing here, when a test file does not exist, or when the named test is no longer in that file, so the map cannot go stale. Run all tests with `npm test`.

The "Test (part of its name)" column is a piece of the test's title, as written in the file. Should requirements are listed after the Must ones; they are tested too.

| Requirement | Test file | Test (part of its name) |
|---|---|---|
| FR-001 | test/review-page.test.mjs | a valid review file builds a page with summary, risks, per-file explanations, diagram and diff |
| FR-002 | test/review-page.test.mjs | every page shows the commit hash and the build time |
| FR-003 | test/review-page.test.mjs | KB-1: a commit newer than the review file shows the stale warning |
| FR-004 | test/review-page.test.mjs | the source label follows the declared author and the diff reminder is always shown |
| FR-005 | test/schema.test.mjs | wrong types and missing required fields name the offending field |
| FR-006 | test/priority.test.mjs | KB-1: a migration ranks above a test file, with a reason |
| FR-007 | test/priority.test.mjs | KB-2: a flagged file ranks higher than without the flag, and the reason names the author |
| FR-008 | test/priority-page.test.mjs | KB-3: with no author flag the page still has an order and a reason for each file |
| FR-009 | test/priority.test.mjs | a weight of 0 turns a signal off and removes it from the reasons |
| FR-010 | test/chat-consent.test.mjs | nothing is sent before consent, a refusal sends nothing, and agreeing once is remembered |
| FR-011 | test/chat-consent.test.mjs | the picker lists claude and a custom command, the full command and the data that is sent |
| FR-014 | test/chat-consent.test.mjs | a missing chat command is explained with how to fix it, and the page still works |
| FR-015 | test/chat-consent.test.mjs | a static page built for CI has no chat box and no consent panel |
| FR-016 | test/install.test.mjs | FR-016: the default command lists the files, asks once, and writes only the listed files |
| FR-017 | test/install.test.mjs | FR-017: declining writes nothing and says so in the page language |
| FR-018 | test/install.test.mjs | FR-018: without gh the config and agent parts are installed and the missing part is named |
| FR-022 | test/ci-comment.test.mjs | CI runs twice: the PR has exactly one comment and its link belongs to the latest run |
| FR-023 | test/init-ci.test.mjs | a private repo choosing pages or cloudflare without confirmation stops and writes nothing |
| FR-024 | test/init-ci.test.mjs | a PR that edits the config or plugins does not change what CI reads |
| FR-025 | test/open.test.mjs | KB-1: open from main shows the PR page, leaves the branch alone |
| FR-026 | test/open.test.mjs | with a server already running, open reuses it, says so, and leaves it running |
| FR-027 | test/open.test.mjs | a PR without a review file stops with how to create one and opens nothing |
| FR-028 | test/local-server.test.mjs | up says it started, status shows PID, port and project, up again says it is already running |
| FR-029 | test/reminder.test.mjs | WBS-8.1 / KB-1: a PR without a data file gets one reminder over two CI runs |
| FR-030 | test/reminder.test.mjs | WBS-8.2 / KB-3: no reminder for a draft, a fork or a bot |
| FR-031 | test/reminder.test.mjs | WBS-8.3 / KB-2: required mode asks for the page and turns the check red |
| FR-032 | test/reminder.test.mjs | WBS-8.4: after the agent opens a PR the hook reminds it to create the data file |
| FR-012 | test/chat-consent.test.mjs | another provider with a CLI works through chat.custom |
| FR-013 | test/chat-consent.test.mjs | the consent is stored per person in .realizepr/local.json |
| FR-019 | test/install.test.mjs | FR-019: an edited workflow is kept and the difference is listed |
| FR-020 | test/install.test.mjs | FR-020: uninstall removes every file, hook and block of the tool and nothing else |
| FR-021 | test/install.test.mjs | FR-021: the privacy note comes after install, in the page language |
| FR-033 | test/stats.test.mjs | KB-1: counts and ratio from one gh call |
| FR-034 | test/stats.test.mjs | FR-034: reaching the limit says the result is incomplete |

## Manual procedures

Some requirements about the look of the page on real browsers cannot be run in `npm test`. They are recorded in `docs/RELEASING.md`, section "Browser check" (NFR-005, NFR-006). They are not functional requirements and are not in the table above.
