import { describe, expect, it } from "vitest";
import { classifyFailure, enrichCheckResult, parseLocations } from "./diagnostics.js";

describe("diagnostics", () => {
  it("classifies and parses TypeScript diagnostics", () => {
    const output =
      "src/math.ts(7,12): error TS2322: Type 'string' is not assignable to type 'number'.";
    expect(classifyFailure(output)).toBe("typescript");
    expect(parseLocations(output)).toEqual([
      expect.objectContaining({ path: "src/math.ts", line: 7, column: 12, source: "diagnostic" }),
    ]);
  });

  it("ignores stack frames from dependencies", () => {
    expect(parseLocations("at fn (node_modules/lib/index.js:1:2)")).toEqual([]);
  });

  it.each([
    ["eslint", "src/app.ts:4:9  error  Unexpected any  @typescript-eslint/no-explicit-any"],
    [
      "jest",
      "JestAssertionError: expect(received).toBe(expected)\n    at Object.<anonymous> (tests/app.test.ts:8:4)",
    ],
    [
      "vitest",
      "FAIL tests/app.test.ts > app\nAssertionError: expected 1 to be 2\n at tests/app.test.ts:7:3",
    ],
    [
      "node-test",
      "Subtest: app\nnot ok 1 - app\n  code: 'ERR_TEST_FAILURE'\n  at test/app.test.js:6:2",
    ],
  ] as const)("classifies %s output", (kind, output) => {
    expect(classifyFailure(output)).toBe(kind);
    expect(typeof parseLocations(output)[0]?.line).toBe("number");
  });

  it("bounds multibyte output by bytes after redaction", () => {
    const result = enrichCheckResult(
      {
        command: "test",
        exitCode: 1,
        durationMs: 1,
        stdout: `password=seeded-secret\n${"🔥".repeat(100_000)}`,
        stderr: "",
        timedOut: false,
      },
      "test",
    );
    expect(Buffer.byteLength(result.stdout)).toBeLessThanOrEqual(128_000);
    expect(result.stdout).not.toContain("seeded-secret");
    expect(result.stdout).toContain("[Aegis truncated output]");
  });
});
