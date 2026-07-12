import { describe, expect, it } from "vitest";
import { analyzeTestIntegrity } from "./integrity.js";
import { isProtectedVerificationPath } from "./patch.js";

function testPatch(removed: string, added: string, file = "tests/value.test.ts"): string {
  return [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    "@@ -1 +1 @@",
    `-${removed}`,
    `+${added}`,
    "",
  ].join("\n");
}

describe("test integrity analysis", () => {
  it.each([
    [
      "focused-test",
      "test('x', () => expect(1).toBe(1));",
      "test.only('x', () => expect(1).toBe(1));",
    ],
    ["todo-test", "test('x', () => expect(1).toBe(1));", "test.todo('x');"],
    ["removed-test", "test('x', () => expect(1).toBe(1));", "// deleted"],
  ])("detects %s", (kind, removed, added) => {
    expect(
      analyzeTestIntegrity(testPatch(removed, added)).map((finding) => finding.kind),
    ).toContain(kind);
  });

  it("reports reduced test counts", () => {
    const findings = analyzeTestIntegrity(
      testPatch("test('removed', () => expect(1).toBe(1));", "// no replacement test"),
    );
    expect(findings.map((finding) => finding.kind)).toContain("reduced-test-count");
  });

  it("detects snapshot replacement", () => {
    const findings = analyzeTestIntegrity(
      testPatch("exports[`x 1`] = `old`;", "exports[`x 1`] = `new`;", "tests/__snapshots__/x.snap"),
    );
    expect(findings.map((finding) => finding.kind)).toContain("snapshot-change");
  });

  it.each([
    "test/value.test.ts",
    "tests/value.spec.ts",
    "packages/app/tests/helper.ts",
    "packages/app/test/helper.ts",
    "src/__tests__/value.ts",
    "src/__snapshots__/value.snap",
    "fixtures/input.json",
    "vitest.config.ts",
    "tsconfig.test.json",
    "packages/app/tsconfig.json",
  ])("classifies %s as protected", (file) => {
    expect(isProtectedVerificationPath(file)).toBe(true);
  });
});
