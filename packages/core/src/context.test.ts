import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defaultConfig } from "./config.js";
import { expandContext, selectContext } from "./context.js";
import type { CheckResult } from "./types.js";

const roots: string[] = [];
afterEach(async () =>
  Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))),
);

describe("context selection", () => {
  it("traverses imports beyond the failing test", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aegis-context-"));
    roots.push(root);
    await mkdir(path.join(root, "src"));
    await mkdir(path.join(root, "tests"));
    await writeFile(
      path.join(root, "tests", "service.test.ts"),
      "import { service } from '../src/service.js';\nservice();\n",
    );
    await writeFile(
      path.join(root, "src", "service.ts"),
      "import { helper } from './helper.js';\nexport const service = () => helper();\n",
    );
    await writeFile(path.join(root, "src", "helper.ts"), "export const helper = () => 1;\n");
    const check: CheckResult = {
      name: "test",
      command: "npm test",
      exitCode: 1,
      durationMs: 1,
      stdout: "",
      stderr: "",
      timedOut: false,
      failureKind: "vitest",
      locations: [
        {
          path: path.join(root, "tests", "service.test.ts"),
          line: 2,
          message: "failed",
          source: "stack",
        },
      ],
    };
    const context = await selectContext(root, [check], defaultConfig.context);
    expect(context.map((file) => file.path)).toEqual(
      expect.arrayContaining(["tests/service.test.ts", "src/service.ts", "src/helper.ts"]),
    );
  });

  it("centers large dependency context on referenced symbol definitions", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aegis-context-symbol-"));
    roots.push(root);
    await mkdir(path.join(root, "src"));
    await mkdir(path.join(root, "tests"));
    await writeFile(
      path.join(root, "tests", "service.test.ts"),
      "import { service } from '../src/service.js';\nservice();\n",
    );
    await writeFile(
      path.join(root, "src", "service.ts"),
      "import { criticalHelper as helper } from './large-helper.js';\nexport const service = () => helper();\n",
    );
    const filler = Array.from(
      { length: 350 },
      (_, index) => `export const filler${index} = ${index};`,
    );
    filler.splice(250, 0, "export function criticalHelper() { return 42; }");
    await writeFile(path.join(root, "src", "large-helper.ts"), `${filler.join("\n")}\n`);
    const check: CheckResult = {
      name: "test",
      command: "npm test",
      exitCode: 1,
      durationMs: 1,
      stdout: "",
      stderr: "",
      timedOut: false,
      failureKind: "node-test",
      locations: [
        {
          path: path.join(root, "tests", "service.test.ts"),
          line: 2,
          message: "failed",
          source: "stack",
        },
      ],
    };
    const context = await selectContext(root, [check], defaultConfig.context);
    const helper = context.find((file) => file.path === "src/large-helper.ts");
    expect(helper?.content).toContain("criticalHelper");
    expect(helper?.reason).toContain("referenced imported symbol");
    expect(helper?.truncated).toBe(true);
  });

  it("excludes configured sensitive paths from initial and expanded context", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aegis-context-sensitive-"));
    roots.push(root);
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, "src", "public.ts"), "export const visible = true;\n");
    await writeFile(
      path.join(root, "src", "private-algorithm.ts"),
      "export const secret = 'seeded-secret';\n",
    );
    const config = { ...defaultConfig.context, sensitiveGlobs: ["src/private-*.ts"] };
    const check: CheckResult = {
      name: "test",
      command: "npm test",
      exitCode: 1,
      durationMs: 1,
      stdout: "",
      stderr: "",
      timedOut: false,
      locations: [
        {
          path: path.join(root, "src", "public.ts"),
          line: 1,
          message: "failed",
          source: "diagnostic",
        },
      ],
    };
    const initial = await selectContext(root, [check], config);
    const expanded = await expandContext(
      root,
      initial,
      ["src/private-algorithm.ts"],
      ["secret"],
      config.maxFiles,
      config.maxBytes,
      config.sensitiveGlobs,
    );
    expect(expanded.map((file) => file.path)).not.toContain("src/private-algorithm.ts");
    expect(JSON.stringify(expanded)).not.toContain("seeded-secret");
  });

  it("enforces the aggregate context budget in UTF-8 bytes", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aegis-context-bytes-"));
    roots.push(root);
    await mkdir(path.join(root, "src"));
    await writeFile(
      path.join(root, "src", "emoji.ts"),
      `export const emoji = '${"🔥".repeat(10_000)}';\n`,
    );
    const check: CheckResult = {
      name: "test",
      command: "npm test",
      exitCode: 1,
      durationMs: 1,
      stdout: "",
      stderr: "",
      timedOut: false,
      locations: [
        {
          path: path.join(root, "src", "emoji.ts"),
          line: 1,
          message: "failed",
          source: "diagnostic",
        },
      ],
    };
    const config = { ...defaultConfig.context, maxBytes: 8_192, fullFileMaxBytes: 100_000 };
    const context = await selectContext(root, [check], config);
    const bytes = context.reduce((total, file) => total + Buffer.byteLength(file.content), 0);
    expect(bytes).toBeLessThanOrEqual(config.maxBytes);
  });

  it("redacts token-shaped values before context reaches a provider", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aegis-context-redact-"));
    roots.push(root);
    await mkdir(path.join(root, "src"));
    const secret = `sk-${"z".repeat(24)}`;
    await writeFile(path.join(root, "src", "token.ts"), `export const token = '${secret}';\n`);
    const check: CheckResult = {
      name: "test",
      command: "npm test",
      exitCode: 1,
      durationMs: 1,
      stdout: "",
      stderr: "",
      timedOut: false,
      locations: [
        {
          path: path.join(root, "src", "token.ts"),
          line: 1,
          message: "failed",
          source: "diagnostic",
        },
      ],
    };
    const context = await selectContext(root, [check], defaultConfig.context);
    expect(JSON.stringify(context)).not.toContain(secret);
    expect(JSON.stringify(context)).toContain("[REDACTED]");
  });
});
