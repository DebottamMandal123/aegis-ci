# Threat model

## Assets

- GitHub and model-provider credentials.
- Host filesystem and Docker daemon.
- Repository integrity and protected branches.
- Test oracle and validation configuration.
- Source code that may be disclosed to the model.

## Trust boundaries

Repository code, test output, Git patches, model responses, workflow payloads, and downloaded
dependencies are untrusted. The Aegis host process, checked-in Aegis configuration on the trusted
branch, and publisher boundary are trusted components.

## Principal abuse cases and controls

| Threat                                   | Control                                                                                    |
| ---------------------------------------- | ------------------------------------------------------------------------------------------ |
| Repository script steals credentials     | No credentials enter the container; explicit environment allowlist                         |
| Container escapes through Docker         | No socket mount; capabilities dropped; non-root; no-new-privileges                         |
| Malicious dependency lifecycle           | Immutable install with scripts/builds disabled in a secret-free phase                      |
| Package-manager hook executes on install | Executable pnpm hooks, Yarn plugins, and authenticated registry configs rejected           |
| Prompt injection in source or logs       | Repository text is labeled untrusted; system/host instructions are separate                |
| Model changes the test oracle            | Protected-path classification and unconditional report-only publication gate               |
| Path traversal or symlink escape         | POSIX normalization, default deny, realpath containment, symlink rejection                 |
| Patch changes workflows or credentials   | Denied globs plus marker/file-type policy before `git apply`                               |
| Patch passes by deleting tests           | File deletion rejected and integrity analyzer reports removed assertions/tests             |
| Fork uses elevated workflow token        | Fork-originated `workflow_run` rejected; no `pull_request_target`                          |
| Failed patches corrupt later attempts    | Disposable attempt workspaces rebuilt from the immutable baseline                          |
| Secret appears in logs/model context     | Sensitive globs excluded; model responses and token-shaped values redacted; output bounded |
| Resource exhaustion                      | CPU, memory, PID, output, file-count, context-size, and wall-time limits                   |

## Residual risks

- Docker and the host kernel remain part of the trusted computing base.
- Disabling lifecycle scripts makes some legitimate projects unsupported.
- Passing existing tests does not prove semantic correctness; every automated PR remains a draft.
- Redaction is defense-in-depth, not a guarantee for arbitrary unknown secret formats.
- A compromised trusted-branch Aegis configuration can authorize dangerous commands; changes to it
  must receive normal code review.

## Security invariants

1. Aegis never merges.
2. The default branch is never a publication target.
3. Model keys and GitHub tokens are never passed to repository processes.
4. A protected-file patch is never applied or published automatically.
5. A rejected or failed patch leaves the source repository byte-for-byte unchanged.
