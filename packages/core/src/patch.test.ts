import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defaultConfig } from "./config.js";
import { analyzeTestIntegrity } from "./integrity.js";
import { applyPatch, checkPatchApplies, validatePatchPolicy } from "./patch.js";

const roots: string[] = [];
afterEach(async () =>
  Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))),
);

const sourcePatch = [
  "diff --git a/src/math.ts b/src/math.ts",
  "--- a/src/math.ts",
  "+++ b/src/math.ts",
  "@@ -1 +1 @@",
  "-export const add = () => 1;",
  "+export const add = () => 2;",
  "",
].join("\n");

describe("patch policy", () => {
  it("accepts a bounded source patch and applies it", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aegis-policy-"));
    roots.push(root);
    await import("node:fs/promises").then(({ mkdir }) => mkdir(path.join(root, "src")));
    await writeFile(path.join(root, "src", "math.ts"), "export const add = () => 1;\n");
    expect(validatePatchPolicy(sourcePatch, defaultConfig)).toMatchObject({
      valid: true,
      changedFiles: ["src/math.ts"],
    });
    await checkPatchApplies(root, sourcePatch);
    await applyPatch(root, sourcePatch);
    expect(
      await import("node:fs/promises").then(({ readFile }) =>
        readFile(path.join(root, "src", "math.ts"), "utf8"),
      ),
    ).toContain("=> 2");
  });

  it("uses default deny and deniedGlobs wins", () => {
    const patch = sourcePatch.replaceAll("src/math.ts", ".github/workflows/ci.yml");
    const result = validatePatchPolicy(patch, {
      ...defaultConfig,
      repair: { ...defaultConfig.repair, allowedGlobs: ["**"] },
    });
    expect(result.valid).toBe(false);
    expect(result.errorCode).toBe("PATCH_POLICY_REJECTED");
    expect(result.violations.join(" ")).toContain("deniedGlob");
  });

  it("routes test edits to report-only and detects tampering", () => {
    const patch = [
      "diff --git a/tests/math.test.ts b/tests/math.test.ts",
      "--- a/tests/math.test.ts",
      "+++ b/tests/math.test.ts",
      "@@ -1 +1 @@",
      "-test('adds', () => expect(add()).toBe(2));",
      "+test.skip('adds', () => expect(add()).toBeTruthy());",
      "",
    ].join("\n");
    const policy = validatePatchPolicy(patch, defaultConfig);
    expect(policy.valid).toBe(true);
    expect(policy.protectedFiles).toEqual(["tests/math.test.ts"]);
    expect(analyzeTestIntegrity(patch).map((finding) => finding.kind)).toEqual(
      expect.arrayContaining([
        "protected-file-change",
        "removed-assertion",
        "skipped-test",
        "weakened-matcher",
      ]),
    );
  });

  it.each([
    ["binary", `${sourcePatch}GIT binary patch\n`],
    ["rename", `${sourcePatch}rename from src/math.ts\nrename to src/new.ts\n`],
    ["mode", `${sourcePatch}old mode 100644\nnew mode 100755\n`],
    ["deletion", sourcePatch.replace("+++ b/src/math.ts", "+++ /dev/null")],
    ["symlink", `${sourcePatch}new file mode 120000\n`],
    ["symlink modification", `${sourcePatch}index 0000000..1111111 120000\n`],
    ["submodule", `${sourcePatch}index 0000000..1111111 160000\n`],
  ])("rejects %s markers", (_name, patch) => {
    expect(validatePatchPolicy(patch, defaultConfig).valid).toBe(false);
  });

  it.each([
    ["missing file headers", sourcePatch.replace("--- a/src/math.ts\n+++ b/src/math.ts\n", "")],
    ["mismatched old path", sourcePatch.replace("--- a/src/math.ts", "--- a/src/other.ts")],
    ["missing hunk", sourcePatch.replace("@@ -1 +1 @@\n", "")],
    ["malformed hunk", sourcePatch.replace("@@ -1 +1 @@", "@@ nope @@")],
    ["preamble", `untrusted preamble\n${sourcePatch}`],
    ["traversal", sourcePatch.replaceAll("src/math.ts", "../outside.ts")],
  ])("rejects malformed patch schema: %s", (_name, patch) => {
    expect(validatePatchPolicy(patch, defaultConfig).valid).toBe(false);
  });

  it("classifies a missing hunk as a schema failure", () => {
    const result = validatePatchPolicy(sourcePatch.replace("@@ -1 +1 @@\n", ""), defaultConfig);
    expect(result.errorCode).toBe("PATCH_SCHEMA_INVALID");
  });

  it.each([
    "src/.env.production",
    "src/package.json",
    "src/package-lock.json",
    "src/dist/bundle.js",
    "src/generated.js.map",
    ".github/workflows/repair.yml",
  ])("rejects immutable or sensitive path %s even when custom globs allow everything", (file) => {
    const result = validatePatchPolicy(sourcePatch.replaceAll("src/math.ts", file), {
      ...defaultConfig,
      repair: { ...defaultConfig.repair, allowedGlobs: ["**"], deniedGlobs: [] },
    });
    expect(result.valid).toBe(false);
  });

  it("accepts a non-executable source file created under an existing directory", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aegis-policy-new-"));
    roots.push(root);
    await import("node:fs/promises").then(({ mkdir }) => mkdir(path.join(root, "src")));
    const newFilePatch = [
      "diff --git a/src/new.ts b/src/new.ts",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/src/new.ts",
      "@@ -0,0 +1 @@",
      "+export const created = true;",
      "",
    ].join("\n");
    expect(validatePatchPolicy(newFilePatch, defaultConfig).valid).toBe(true);
    await checkPatchApplies(root, newFilePatch);
    await applyPatch(root, newFilePatch);
    expect(await readFile(path.join(root, "src", "new.ts"), "utf8")).toContain("created");
  });

  it("rejects executable source-file creation", () => {
    const executable = [
      "diff --git a/src/tool.ts b/src/tool.ts",
      "new file mode 100755",
      "--- /dev/null",
      "+++ b/src/tool.ts",
      "@@ -0,0 +1 @@",
      "+export const tool = true;",
      "",
    ].join("\n");
    expect(validatePatchPolicy(executable, defaultConfig).valid).toBe(false);
  });

  it("rejects case-colliding patch paths", () => {
    const colliding = `${sourcePatch}${sourcePatch.replaceAll("src/math.ts", "src/Math.ts")}`;
    expect(validatePatchPolicy(colliding, defaultConfig).violations.join(" ")).toContain(
      "case-colliding",
    );
  });
});
