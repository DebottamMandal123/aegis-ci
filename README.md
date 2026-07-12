# Aegis CI

Aegis is a self-healing CI repair engine for JavaScript and TypeScript projects. It reproduces a
failure in a locked-down Docker container, builds a bounded dependency-aware context, asks a model
for a complete Git patch, validates that patch as untrusted input, and reruns the entire check suite.
Only a source-only repair that passes every policy and check can be applied or published as a draft
pull request.

## Safety model

- Repository commands run without credentials, the Docker socket, Linux capabilities, or network.
- Dependency installation is a separate secret-free phase with lifecycle scripts disabled.
- Model output is parsed as hostile data and must pass path, size, file-type, and `git apply --check`
  validation.
- Tests, fixtures, snapshots, and validation configuration are protected verification assets. A
  passing patch that touches one is report-only.
- Every semantic attempt starts from the same immutable baseline. Failed patches never accumulate.
- Aegis never pushes to the default branch and never merges its own draft PR.

See [the threat model](docs/threat-model.md), [architecture](docs/architecture.md), and
[acceptance evidence](docs/acceptance.md) for the trust boundaries and requirement-level proof.

## Packages

| Package                  | Responsibility                                                                          |
| ------------------------ | --------------------------------------------------------------------------------------- |
| `@aegis/core`            | Repair state machine, diagnostics, context graph, policies, persistence, sandbox runner |
| `@aegis/cli`             | `aegis init`, `check`, `repair`, and `explain`                                          |
| `@aegis/provider-openai` | OpenAI Responses API structured-output adapter                                          |
| `@aegis/testkit`         | Fake/scripted providers and deterministic runners                                       |
| `@aegis/action`          | GitHub Action, job summary, and draft-PR publisher                                      |

## Quick start

Requirements: Node.js 24, pnpm 11, Git, and Docker.

```sh
pnpm install
docker build --pull -t aegis-sandbox:node24 sandbox
pnpm build
node packages/cli/dist/bin.js init --repo /path/to/project
```

Check a project without contacting a model:

```sh
aegis check --repo /path/to/project
```

Generate a validated patch with OpenAI:

```sh
export OPENAI_API_KEY="..."
aegis repair --repo /path/to/project --mode patch
```

`--mode apply` is accepted only for a clean Git worktree and a source-only patch. Protected-file
changes remain report-only regardless of mode.

## Configuration

`aegis init` creates `aegis.config.json`. The complete schema is in
[`packages/core/schema/aegis.schema.json`](packages/core/schema/aegis.schema.json).

```json
{
  "version": 1,
  "checks": [
    { "name": "typecheck", "command": "pnpm typecheck", "timeoutSeconds": 180 },
    { "name": "test", "command": "pnpm test", "timeoutSeconds": 300 }
  ],
  "repair": {
    "maxAttempts": 3,
    "maxChangedFiles": 10,
    "maxPatchBytes": 100000,
    "allowedGlobs": ["src/**", "test/**"],
    "deniedGlobs": [".github/**", ".env*", "package.json", "**/*.lock"]
  },
  "provider": { "name": "openai", "model": "gpt-5.6", "reasoningEffort": "medium" }
}
```

Paths are normalized to repository-relative POSIX form. A path must match an allowed glob; matching
nothing is a rejection, and a denied glob always wins.

## CLI

```text
aegis init [--repo <path>]
aegis check [--repo <path>] [--format human|json]
aegis repair [--repo <path>] [--mode patch|apply] [--max-attempts 1..3]
aegis explain <run-id> [--repo <path>] [--format human|json]
```

Runs persist under `.aegis/runs/<run-id>` with the event stream, attempts, bounded logs, report, and
final patch. Exit codes are `0` for passing or repaired, `2` for no automatically accepted repair
(including report-only results), `3` for invalid configuration or unsupported projects, and `4`
for provider/sandbox/infrastructure errors.

## GitHub Action

The reference workflow is [`examples/workflows/aegis.yml`](examples/workflows/aegis.yml). It reacts
to a failed trusted workflow, checks out the exact failing SHA, reruns the checks in isolation, and
opens a draft PR only after objective validation. Fork-originated runs are rejected.

Repository permissions required for draft-PR mode:

```yaml
permissions:
  contents: write
  pull-requests: write
  actions: read
```

## Deterministic demos and benchmarks

The `examples/` directory contains intentionally broken TypeScript, ESLint, Jest, Vitest, and
two-hop import-graph projects. Each includes a scripted provider response so the complete repair
path can be exercised without credentials. Locked npm, pnpm, Yarn, and pnpm-workspace bootstrap
fixtures are exercised by the Ubuntu Docker smoke job.

Yarn 4 uses `--immutable --mode=skip-build`; lifecycle/build scripts remain disabled. The earlier
plural `skip-builds` spelling is rejected by current Yarn and is intentionally not used.

```sh
pnpm benchmark
```

The import-graph benchmark passes only if Aegis discovers `src/helper.js` from a stack location in
`test/service.test.js`, two dependency edges away.

![Aegis v1 verification](docs/demo-terminal.png)

## Scope

v1 repairs deterministic TypeScript, ESLint, Jest, Vitest, and `node:test` failures. It intentionally
does not repair dependency resolution, lockfiles, deployment infrastructure, secrets, migrations,
flaky tests, binary assets, workflows, or production incidents.

The OpenAI integration follows the official [model](https://developers.openai.com/api/docs/guides/latest-model),
[code-generation](https://developers.openai.com/api/docs/guides/code-generation), and
[structured-output](https://developers.openai.com/api/docs/guides/structured-outputs) guidance.

## Development

```sh
pnpm typecheck
pnpm test
pnpm lint
pnpm build
pnpm action:package
pnpm package:check
```

The live provider contract is intentionally excluded from ordinary CI. After `pnpm build`, opt in
with `OPENAI_API_KEY` by running `pnpm test:live-openai`; no source changes are required.

See [CONTRIBUTING.md](CONTRIBUTING.md). Aegis is available under the MIT license.
