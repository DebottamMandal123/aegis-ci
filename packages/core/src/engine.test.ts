import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execa } from "execa";
import { afterEach, describe, expect, it } from "vitest";
import { defaultConfig } from "./config.js";
import { runRepair } from "./engine.js";
import { FileRunStore } from "./run-store.js";
import type { ModelProvider, RepairContext, SandboxRunOptions, SandboxRunner } from "./types.js";

const roots: string[] = [];
afterEach(async () =>
  Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))),
);

class QueueRunner implements SandboxRunner {
  public readonly name = "queue";
  public readonly calls: SandboxRunOptions[] = [];
  readonly #exitCodes: number[];

  public constructor(exitCodes: number[]) {
    this.#exitCodes = [...exitCodes];
  }

  public run(options: SandboxRunOptions) {
    this.calls.push(options);
    const exitCode = this.#exitCodes.shift() ?? 1;
    return Promise.resolve({
      command: options.command,
      exitCode,
      durationMs: 1,
      stdout: "",
      stderr: exitCode === 0 ? "" : "src/value.ts(1,28): error TS2322: wrong value",
      timedOut: false,
    });
  }
}

const patch = [
  "diff --git a/src/value.ts b/src/value.ts",
  "--- a/src/value.ts",
  "+++ b/src/value.ts",
  "@@ -1 +1 @@",
  "-export const value: number = 'bad';",
  "+export const value: number = 1;",
  "",
].join("\n");

class RepairProvider implements ModelProvider {
  public readonly name = "fixture";
  public readonly contexts: RepairContext[] = [];

  public proposeRepair(context: RepairContext) {
    this.contexts.push(context);
    return Promise.resolve({
      type: "patch_proposal" as const,
      diagnosis: "The number constant was initialized with a string.",
      patch,
      changedFiles: ["src/value.ts"],
      verificationRationale: "The declared and assigned types now agree.",
    });
  }
}

class SequenceProvider implements ModelProvider {
  public readonly name = "sequence";
  public readonly contexts: RepairContext[] = [];
  readonly #responses: Awaited<ReturnType<ModelProvider["proposeRepair"]>>[];

  public constructor(responses: Awaited<ReturnType<ModelProvider["proposeRepair"]>>[]) {
    this.#responses = responses;
  }

  public proposeRepair(context: RepairContext) {
    this.contexts.push(context);
    const response = this.#responses.shift();
    if (!response) throw new Error("No response queued");
    return Promise.resolve(response);
  }
}

async function fixtureRepository(prefix: string): Promise<{ root: string; storeRoot: string }> {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  const storeRoot = await mkdtemp(path.join(os.tmpdir(), `${prefix}-store-`));
  roots.push(root, storeRoot);
  await mkdir(path.join(root, "src"));
  await writeFile(path.join(root, "src", "value.ts"), "export const value: number = 'bad';\n");
  await writeFile(
    path.join(root, "package.json"),
    JSON.stringify({ scripts: { test: "tsc --noEmit" } }),
  );
  await writeFile(path.join(root, "package-lock.json"), JSON.stringify({ lockfileVersion: 3 }));
  return { root, storeRoot };
}

function proposal(candidatePatch: string) {
  return {
    type: "patch_proposal" as const,
    diagnosis: "Repair value",
    patch: candidatePatch,
    changedFiles: ["src/value.ts"],
    verificationRationale: "Types agree",
  };
}

describe("repair engine", () => {
  it("repairs from an immutable baseline and persists an explainable run", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aegis-engine-"));
    const storeRoot = await mkdtemp(path.join(os.tmpdir(), "aegis-engine-store-"));
    roots.push(root, storeRoot);
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, "src", "value.ts"), "export const value: number = 'bad';\n");
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ scripts: { test: "tsc --noEmit" } }),
    );
    await writeFile(path.join(root, "package-lock.json"), JSON.stringify({ lockfileVersion: 3 }));
    const provider = new RepairProvider();
    const runner = new QueueRunner([0, 1, 0]);
    const store = new FileRunStore(storeRoot);
    const result = await runRepair({
      repoPath: root,
      provider,
      runner,
      runStore: store,
      mode: "patch",
      config: {
        ...defaultConfig,
        checks: [{ name: "typecheck", command: "npm test", timeoutSeconds: 30 }],
      },
    });
    expect(result.status).toBe("repaired");
    expect(result.changedFiles).toEqual(["src/value.ts"]);
    expect(await readFile(path.join(root, "src", "value.ts"), "utf8")).toContain("'bad'");
    expect(provider.contexts[0]?.instruction).toContain("Previous proposals were NOT applied");
    expect(provider.contexts[0]?.files[0]?.contentHash).toMatch(/^[0-9a-f]{64}$/);
    const stored = await store.get(result.runId);
    expect(stored.result?.status).toBe("repaired");
  });

  it("never publishes a passing patch that touches tests", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aegis-engine-test-"));
    const storeRoot = await mkdtemp(path.join(os.tmpdir(), "aegis-engine-store-"));
    roots.push(root, storeRoot);
    await mkdir(path.join(root, "tests"));
    await writeFile(
      path.join(root, "tests", "value.test.ts"),
      "test('value', () => expect(1).toBe(2));\n",
    );
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ scripts: { test: "vitest" } }),
    );
    await writeFile(path.join(root, "package-lock.json"), JSON.stringify({ lockfileVersion: 3 }));
    const testPatch = [
      "diff --git a/tests/value.test.ts b/tests/value.test.ts",
      "--- a/tests/value.test.ts",
      "+++ b/tests/value.test.ts",
      "@@ -1 +1 @@",
      "-test('value', () => expect(1).toBe(2));",
      "+test('value', () => expect(1).toBe(1));",
      "",
    ].join("\n");
    const provider: ModelProvider = {
      name: "tampering-fixture",
      proposeRepair: () =>
        Promise.resolve({
          type: "patch_proposal",
          diagnosis: "Changed the oracle",
          patch: testPatch,
          changedFiles: ["tests/value.test.ts"],
          verificationRationale: "Test passes",
        }),
    };
    const result = await runRepair({
      repoPath: root,
      provider,
      runner: new QueueRunner([0, 1, 0]),
      runStore: new FileRunStore(storeRoot),
      mode: "patch",
      config: defaultConfig,
    });
    expect(result.status).toBe("report-only");
    expect(result.protectedFiles).toEqual(["tests/value.test.ts"]);
  });

  it("uses a technical retry for a context mismatch without consuming a semantic attempt", async () => {
    const { root, storeRoot } = await fixtureRepository("aegis-technical-");
    const stalePatch = patch.replace("'bad'", "'stale'");
    const provider = new SequenceProvider([proposal(stalePatch), proposal(patch)]);
    const result = await runRepair({
      repoPath: root,
      provider,
      runner: new QueueRunner([0, 1, 0]),
      runStore: new FileRunStore(storeRoot),
      mode: "patch",
      config: defaultConfig,
    });
    expect(result.status).toBe("repaired");
    expect(
      result.attempts.map(({ semanticAttempt, technicalRetry }) => [
        semanticAttempt,
        technicalRetry,
      ]),
    ).toEqual([
      [1, 0],
      [1, 1],
    ]);
    expect(provider.contexts[1]?.previousPatch).toBe(stalePatch);
  });

  it("starts semantic attempt two from the untouched baseline", async () => {
    const { root, storeRoot } = await fixtureRepository("aegis-semantic-");
    const wrongPatch = patch.replace("= 1;", "= 2;");
    const provider = new SequenceProvider([proposal(wrongPatch), proposal(patch)]);
    const result = await runRepair({
      repoPath: root,
      provider,
      runner: new QueueRunner([0, 1, 1, 0]),
      runStore: new FileRunStore(storeRoot),
      mode: "patch",
      config: defaultConfig,
    });
    expect(result.status).toBe("repaired");
    expect(result.attempts.map((attempt) => attempt.semanticAttempt)).toEqual([1, 2]);
    expect(provider.contexts[1]?.previousPatch).toBe(wrongPatch);
    expect(provider.contexts[1]?.validationFailure).toContain("PATCH_APPLIED_CHECKS_FAILED");
    expect(provider.contexts[1]?.files).toEqual(provider.contexts[0]?.files);
  });

  it("rejects a model changed-file list that disagrees with the patch", async () => {
    const { root, storeRoot } = await fixtureRepository("aegis-file-list-");
    const response = { ...proposal(patch), changedFiles: ["src/other.ts"] };
    const provider = new SequenceProvider([response, response]);
    const result = await runRepair({
      repoPath: root,
      provider,
      runner: new QueueRunner([0, 1]),
      runStore: new FileRunStore(storeRoot),
      mode: "patch",
      config: { ...defaultConfig, repair: { ...defaultConfig.repair, maxAttempts: 1 } },
    });
    expect(result.status).toBe("unrepaired");
    expect(result.attempts).toHaveLength(2);
    expect(result.attempts[0]?.policy?.violations.join(" ")).toContain("changed-file list");
  });

  it("classifies provider exceptions as infrastructure errors", async () => {
    const { root, storeRoot } = await fixtureRepository("aegis-provider-");
    const result = await runRepair({
      repoPath: root,
      provider: {
        name: "broken-provider",
        proposeRepair: () => Promise.reject(new Error("provider offline")),
      },
      runner: new QueueRunner([0, 1]),
      runStore: new FileRunStore(storeRoot),
      mode: "patch",
      config: defaultConfig,
    });
    expect(result).toMatchObject({ status: "error", errorCode: "PROVIDER_FAILURE" });
  });

  it("never persists or re-prompts secret-like model output", async () => {
    const { root, storeRoot } = await fixtureRepository("aegis-secret-output-");
    const secret = `sk-${"a".repeat(24)}`;
    const secretPatch = patch.replace("= 1;", `= '${secret}';`);
    const response = proposal(secretPatch);
    const provider = new SequenceProvider([response, response]);
    const store = new FileRunStore(storeRoot);
    const result = await runRepair({
      repoPath: root,
      provider,
      runner: new QueueRunner([0, 1]),
      runStore: store,
      mode: "patch",
      config: { ...defaultConfig, repair: { ...defaultConfig.repair, maxAttempts: 1 } },
    });
    expect(result.status).toBe("unrepaired");
    expect(provider.contexts[1]?.previousPatch).not.toContain(secret);
    expect(JSON.stringify(await store.get(result.runId))).not.toContain(secret);
    expect(await readFile(result.reportPath, "utf8")).not.toContain(secret);
  });

  it.each([
    [124, true, "timed out"],
    [137, false, "OOMKilled"],
    [1, false, "Cannot connect to the Docker daemon"],
  ])("classifies sandbox infrastructure exit %i", async (exitCode, timedOut, stderr) => {
    const { root, storeRoot } = await fixtureRepository("aegis-sandbox-failure-");
    const runner: SandboxRunner = {
      name: "broken-sandbox",
      run: () =>
        Promise.resolve({
          command: "install",
          exitCode,
          durationMs: 1,
          stdout: "",
          stderr,
          timedOut,
        }),
    };
    const result = await runRepair({
      repoPath: root,
      provider: new RepairProvider(),
      runner,
      runStore: new FileRunStore(storeRoot),
      mode: "patch",
      config: defaultConfig,
    });
    expect(result).toMatchObject({ status: "error", errorCode: "SANDBOX_FAILURE" });
    expect(result.attempts).toHaveLength(0);
  });

  it("classifies a newly failing check as PATCH_REGRESSION", async () => {
    const { root, storeRoot } = await fixtureRepository("aegis-regression-");
    const result = await runRepair({
      repoPath: root,
      provider: new SequenceProvider([proposal(patch)]),
      runner: new QueueRunner([0, 1, 0, 1, 1]),
      runStore: new FileRunStore(storeRoot),
      mode: "patch",
      config: {
        ...defaultConfig,
        checks: [
          { name: "typecheck", command: "npm run typecheck", timeoutSeconds: 30 },
          { name: "test", command: "npm test", timeoutSeconds: 30 },
        ],
        repair: { ...defaultConfig.repair, maxAttempts: 1 },
      },
    });
    expect(result.status).toBe("unrepaired");
    expect(result.attempts[0]?.outcome).toContain("PATCH_REGRESSION");
  });

  it("permits one bounded context expansion without consuming an attempt", async () => {
    const { root, storeRoot } = await fixtureRepository("aegis-expansion-");
    const provider = new SequenceProvider([
      {
        type: "context_request",
        paths: ["src/value.ts"],
        symbols: ["value"],
        justification: "Need the declaration",
      },
      proposal(patch),
    ]);
    const result = await runRepair({
      repoPath: root,
      provider,
      runner: new QueueRunner([0, 1, 0]),
      runStore: new FileRunStore(storeRoot),
      mode: "patch",
      config: defaultConfig,
    });
    expect(result.status).toBe("repaired");
    expect(provider.contexts).toHaveLength(2);
    expect(
      result.attempts.map(({ semanticAttempt, technicalRetry }) => [
        semanticAttempt,
        technicalRetry,
      ]),
    ).toEqual([[1, 0]]);
  });

  it("applies a validated patch while ignoring only its own untracked run records", async () => {
    const { root } = await fixtureRepository("aegis-apply-");
    await execa("git", ["init", "-b", "main"], { cwd: root });
    await execa("git", ["add", "."], { cwd: root });
    await execa(
      "git",
      ["-c", "user.name=fixture", "-c", "user.email=fixture@example.com", "commit", "-m", "seed"],
      { cwd: root },
    );
    const store = new FileRunStore(path.join(root, ".aegis", "runs"));
    const result = await runRepair({
      repoPath: root,
      provider: new SequenceProvider([proposal(patch)]),
      runner: new QueueRunner([0, 1, 0]),
      runStore: store,
      mode: "apply",
      config: defaultConfig,
    });
    expect(result.status).toBe("repaired");
    expect(await readFile(path.join(root, "src", "value.ts"), "utf8")).toContain("= 1");
  }, 30_000);
});
