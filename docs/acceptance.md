# v1 acceptance evidence

This document maps the approved Aegis v1 requirements to executable evidence. A green narrow test
is not treated as proof of a broader invariant.

## Verified locally

| Requirement                             | Authoritative evidence                                                                                                                                                                                              |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Immutable baseline and retry accounting | `engine.test.ts`: context-mismatch retry remains attempt 1; semantic attempt 2 receives the original context and a complete baseline patch                                                                          |
| Protected test-oracle policy            | `engine.test.ts`, `integrity.test.ts`, and `patch.test.ts`: nested tests/configs are report-only; skips, focus, todo, snapshots, matcher weakening, removed assertions, and reduced test counts are reported        |
| Strict patch format and policy          | `patch.test.ts` plus FastCheck properties: hunks, paths, casing, traversal, binaries, deletion, rename, modes, symlinks, submodules, hard-denied artifacts, and source creation mode are checked before `git apply` |
| Import graph and bounded symbol context | `context.test.ts`: two-hop imports, referenced-symbol excerpts, custom sensitive globs, redaction, and UTF-8 byte limits                                                                                            |
| Failure classification                  | `diagnostics.test.ts`: TypeScript, ESLint, Jest, Vitest, and `node:test`, plus byte-bounded redacted output                                                                                                         |
| Infrastructure error taxonomy           | `engine.test.ts`: provider, timeout, OOM, Docker-daemon, policy, schema, context mismatch, failed checks, and regression paths                                                                                      |
| Secret containment                      | context, diagnostics, sandbox, OpenAI-adapter, and engine tests prove seeded values do not enter prompts, persisted proposals, retry prompts, reports, or container arguments                                       |
| Package managers                        | locked npm, pnpm, Yarn, and pnpm-workspace fixtures; conflicting locks, unsafe hooks/plugins, and authenticated registries are rejected                                                                             |
| Persistent explainability               | `run-store.test.ts` and the CLI `explain` integration test reload runs through fresh store instances                                                                                                                |
| CLI apply safety                        | real Git integration test proves validated apply mode works while excluding only Aegis-owned run records from the cleanliness recheck                                                                               |
| GitHub publication boundary             | Action tests reject forks and unapproved events, push a repair branch to a real local bare remote, mock the draft-PR API, and reject forged protected results                                                       |
| Provider neutrality                     | one shared contract suite runs against OpenAI, fake, and scripted providers; scripted provider failures are replayable                                                                                              |
| Representative repairs                  | five executable demos repair TypeScript, ESLint, Jest, Vitest, and a two-hop `node:test` failure without credentials                                                                                                |
| Benchmarks                              | graph latency, patch-policy latency, context bytes, validated demo quality, and two-attempt orchestration all have executable pass/fail gates                                                                       |
| Release packaging                       | strict typecheck, ESLint, Prettier, build, npm tarball inspection, CLI smoke test, frozen offline install, and the bundled Node 24 Action pass locally                                                              |
| Docker runtime                          | pinned Node 24 image builds locally; npm, pnpm, pnpm-workspace, and Yarn 4 immutable installs pass; baked isolation verifier passes with network disabled                                                           |

Current local automated result: **123 tests in 17 files passed**. The benchmark harness reports all
five scenarios as passing.

## Verified Docker runtime gate

The Ubuntu `sandbox` job builds the Node 24 image, runs immutable installs for all four package
manager fixtures, then asserts non-root execution, a read-only root, writable temporary storage,
zero effective capabilities, `no-new-privileges`, resource limits, and disabled check networking.

The same gate passed locally through Docker Desktop on 2026-07-12. Yarn 4.9.2 required the accepted
`--mode=skip-build` value; the rejected plural spelling was removed from the engine and CI script.

## Verified documentation capture

The reproducible source is `docs/demo-terminal.html`; the browser-rendered 1280×720 artifact is
`docs/demo-terminal.png`. It was captured from an approved localhost server on 2026-07-12 and then
visually inspected at its original resolution for clipping, scrollbar artifacts, and text clarity.
The file has a valid PNG signature.

![Aegis v1 verification](demo-terminal.png)
