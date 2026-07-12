# Benchmark baseline

Environment: Windows, Node.js 24.14.0, pnpm 11.7.0. Results are a smoke baseline rather than a
cross-machine performance guarantee.

| Scenario                      | Result |    Metric |
| ----------------------------- | -----: | --------: |
| Import-graph target discovery |   pass | 242.08 ms |
| Patch policy validation       |   pass |   7.33 ms |
| Context budget                |   pass | 437 bytes |
| Validated demo repair         |   pass | 424.24 ms |
| Two-attempt orchestration     |   pass | 918.23 ms |

The import-graph case begins at `test/service.test.js` and succeeds only when context selection
reaches `src/helper.js` through `src/service.js`. The retry scenario succeeds only when the second
proposal is a complete patch against the untouched baseline and the recorded semantic attempts are
exactly `1,2`.
