# Demo walkthrough

## Credential-free repair

```text
$ AEGIS_SCRIPTED_RESPONSES=./repair-script.json aegis repair --repo . --mode patch
Aegis repaired: run_...
Diagnosis: normalize removes the first valid character after trimming.
Report: .aegis/runs/run_.../report.md
Patch: .aegis/runs/run_.../final.patch
```

The original working tree remains unchanged in `patch` mode. The run directory records the
immutable baseline metadata, bounded command output, proposals, policy results, event stream, and
verification checks.

## Protected test change

```text
Aegis report-only: run_...
Changed files: tests/value.test.ts
Reason: verification asset changed
```

Even when every check passes, Aegis does not apply or publish that proposal.
