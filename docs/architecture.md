# Architecture

## Repair pipeline

1. Aegis snapshots the repository without `.git` or prior `.aegis` runs.
2. It detects npm, pnpm, or Yarn from `packageManager` and the lockfile. Conflicts are rejected.
3. Dependencies are installed in a secret-free container with lifecycle scripts disabled.
4. Every configured check is run without network access.
5. Diagnostics seed a TypeScript import graph. Forward imports are traversed to depth two and
   reverse imports to depth one. TypeScript AST analysis resolves imported identifiers, ranks their
   declarations, and centers large-file excerpts on those symbols.
6. The provider returns a context request, complete patch, or refusal through a provider-neutral
   contract.
7. A custom parser enforces extended Git patch format, hard-denied artifact categories, realpath
   containment, and protected verification policies before Git sees it.
8. The candidate is applied to a fresh baseline copy, and every check runs again.
9. Source-only success becomes a patch or draft PR. Verification-asset changes become report-only.

## Retry invariants

- At most three semantic repair attempts.
- Each semantic attempt starts from the original baseline.
- One malformed/context-mismatch correction is allowed without spending a semantic attempt.
- The prompt carries the baseline SHA, content hashes, previous complete patch, and exact failure.
- The prompt explicitly says the previous patch was never applied and the replacement must be
  complete against the original baseline.

## Data contracts

`ModelProvider` accepts `RepairContext` and returns `context_request`, `patch_proposal`, or
`cannot_repair`. `SandboxRunner` owns process isolation. `RunStore` owns versioned persistence.
`RepairPublisher` behavior is isolated in the GitHub Action and receives only a validated patch.

No provider confidence score exists. Objective checks and policy decide publication.
