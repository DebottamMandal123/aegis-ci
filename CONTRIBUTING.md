# Contributing

1. Use Node.js 24 and the pnpm version declared in `package.json`.
2. Run `pnpm typecheck`, `pnpm test`, `pnpm lint`, and `pnpm build` before opening a PR.
3. Add a regression test for every policy or sandbox change.
4. Never weaken a security invariant to make a fixture pass.
5. Do not commit credentials, live model responses, or proprietary source/log data.

Changes to patch policy, sandbox flags, workflow permissions, protected paths, redaction, or
publisher behavior require explicit security-focused review.
