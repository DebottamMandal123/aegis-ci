import path from "node:path";
import { performance } from "node:perf_hooks";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import { spawnSync } from "node:child_process";
import {
  FileRunStore,
  applyPatch,
  checkPatchApplies,
  defaultConfig,
  runRepair,
  selectContext,
  validatePatchPolicy,
  type CheckResult,
  type ModelProvider,
  type ModelResponse,
  type RepairContext,
  type SandboxRunOptions,
  type SandboxRunner,
} from "../packages/core/src/index.js";

class BenchmarkRunner implements SandboxRunner {
  public readonly name = "benchmark";
  readonly #codes = [0, 1, 1, 0];

  public run(options: SandboxRunOptions) {
    const exitCode = this.#codes.shift() ?? 1;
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

class BenchmarkProvider implements ModelProvider {
  public readonly name = "benchmark";
  readonly #responses: ModelResponse[];
  public readonly contexts: RepairContext[] = [];

  public constructor(responses: ModelResponse[]) {
    this.#responses = responses;
  }

  public proposeRepair(context: RepairContext): Promise<ModelResponse> {
    this.contexts.push(context);
    const response = this.#responses.shift();
    if (!response) throw new Error("Benchmark response queue exhausted");
    return Promise.resolve(response);
  }
}

async function main(): Promise<void> {
  const root = path.resolve("examples/import-graph-failure");
  const check: CheckResult = {
    name: "test",
    command: "npm test",
    exitCode: 1,
    durationMs: 25,
    stdout: "",
    stderr: "at TestContext.<anonymous> (test/service.test.js:6:10)",
    timedOut: false,
    failureKind: "node-test",
    locations: [
      {
        path: path.join(root, "test/service.test.js"),
        line: 6,
        column: 10,
        message: "assertion failed",
        source: "stack",
      },
    ],
  };

  const started = performance.now();
  const context = await selectContext(root, [check], defaultConfig.context);
  const contextMs = performance.now() - started;
  const script = JSON.parse(
    await readFile(path.join(root, "repair-script.json"), "utf8"),
  ) as Array<{ patch: string }>;
  const candidatePatch = script[0]?.patch ?? "";
  const policyStarted = performance.now();
  const policy = validatePatchPolicy(candidatePatch, {
    ...defaultConfig,
    repair: { ...defaultConfig.repair, allowedGlobs: ["src/**", "test/**"] },
  });
  const policyMs = performance.now() - policyStarted;
  const targetFound = context.some((file) => file.path === "src/helper.js");
  const contextBytes = context.reduce((total, file) => total + Buffer.byteLength(file.content), 0);

  const demoRoot = await mkdtemp(path.join(os.tmpdir(), "aegis-benchmark-demo-"));
  const retryRoot = await mkdtemp(path.join(os.tmpdir(), "aegis-benchmark-retry-"));
  const storeRoot = await mkdtemp(path.join(os.tmpdir(), "aegis-benchmark-store-"));
  let demoValidated = false;
  let retryValid = false;
  let demoMs = 0;
  let retryMs = 0;
  try {
    await cp(root, demoRoot, { recursive: true });
    const demoStarted = performance.now();
    await checkPatchApplies(demoRoot, candidatePatch);
    await applyPatch(demoRoot, candidatePatch);
    const demoCheck = spawnSync(
      process.execPath,
      ["--test", path.join(demoRoot, "test", "service.test.js")],
      { encoding: "utf8" },
    );
    demoMs = performance.now() - demoStarted;
    demoValidated = demoCheck.status === 0;

    await mkdir(path.join(retryRoot, "src"));
    await writeFile(
      path.join(retryRoot, "src", "value.ts"),
      "export const value: number = 'bad';\n",
    );
    await writeFile(
      path.join(retryRoot, "package.json"),
      JSON.stringify({ scripts: { test: "tsc" } }),
    );
    await writeFile(
      path.join(retryRoot, "package-lock.json"),
      JSON.stringify({ lockfileVersion: 3 }),
    );
    const completePatch = [
      "diff --git a/src/value.ts b/src/value.ts",
      "--- a/src/value.ts",
      "+++ b/src/value.ts",
      "@@ -1 +1 @@",
      "-export const value: number = 'bad';",
      "+export const value: number = 1;",
      "",
    ].join("\n");
    const wrongPatch = completePatch.replace("= 1;", "= 2;");
    const proposal = (patch: string): ModelResponse => ({
      type: "patch_proposal",
      diagnosis: "benchmark repair",
      patch,
      changedFiles: ["src/value.ts"],
      verificationRationale: "benchmark",
    });
    const provider = new BenchmarkProvider([proposal(wrongPatch), proposal(completePatch)]);
    const retryStarted = performance.now();
    const result = await runRepair({
      repoPath: retryRoot,
      provider,
      runner: new BenchmarkRunner(),
      runStore: new FileRunStore(storeRoot),
      mode: "patch",
      config: defaultConfig,
    });
    retryMs = performance.now() - retryStarted;
    retryValid =
      result.status === "repaired" &&
      result.attempts.map((attempt) => attempt.semanticAttempt).join(",") === "1,2";
  } finally {
    await Promise.all(
      [demoRoot, retryRoot, storeRoot].map((directory) =>
        rm(directory, { recursive: true, force: true }),
      ),
    );
  }

  console.log("| Scenario | Result | Metric |");
  console.log("|---|---:|---:|");
  console.log(
    `| Import-graph target discovery | ${targetFound ? "pass" : "fail"} | ${contextMs.toFixed(2)} ms |`,
  );
  console.log(
    `| Patch policy validation | ${policy.valid ? "pass" : "fail"} | ${policyMs.toFixed(2)} ms |`,
  );
  console.log(
    `| Context budget | ${contextBytes <= defaultConfig.context.maxBytes ? "pass" : "fail"} | ${contextBytes} bytes |`,
  );
  console.log(
    `| Validated demo repair | ${demoValidated ? "pass" : "fail"} | ${demoMs.toFixed(2)} ms |`,
  );
  console.log(
    `| Two-attempt orchestration | ${retryValid ? "pass" : "fail"} | ${retryMs.toFixed(2)} ms |`,
  );
  if (
    !targetFound ||
    !policy.valid ||
    contextBytes > defaultConfig.context.maxBytes ||
    !demoValidated ||
    !retryValid
  ) {
    process.exitCode = 1;
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
