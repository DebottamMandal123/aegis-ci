import { access, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Command } from "commander";
import {
  DockerSandboxRunner,
  FileRunStore,
  defaultConfig,
  detectPackageManager,
  loadConfig,
  runRepair,
  serializeConfig,
  type AegisConfig,
  type RepairRunResult,
} from "@aegis/core";
import { OpenAIProvider } from "@aegis/provider-openai";
import { FakeProvider, ScriptedProvider } from "@aegis/testkit";

function output(value: unknown, format: "human" | "json"): void {
  if (format === "json") {
    process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
    return;
  }
  const result = value as RepairRunResult;
  process.stdout.write(
    [
      `Aegis ${result.status}: ${result.runId}`,
      result.diagnosis ? `Diagnosis: ${result.diagnosis}` : undefined,
      result.error ? `Error: ${result.error}` : undefined,
      `Report: ${result.reportPath}`,
      result.patchPath ? `Patch: ${result.patchPath}` : undefined,
    ]
      .filter(Boolean)
      .join("\n") + "\n",
  );
}

export function exitCodeForResult(result: RepairRunResult): 0 | 2 | 3 | 4 {
  if (result.status === "passed" || result.status === "repaired") return 0;
  if (result.status === "unrepaired" || result.status === "report-only") return 2;
  if (result.errorCode === "CONFIG_INVALID" || result.errorCode === "PROJECT_UNSUPPORTED") return 3;
  return 4;
}

function setExitCode(result: RepairRunResult): void {
  process.exitCode = exitCodeForResult(result);
}

function assertFormat(format: string): asserts format is "human" | "json" {
  if (format !== "human" && format !== "json") throw new Error("format must be human or json");
}

async function providerFor(config: AegisConfig) {
  if (config.provider.name === "fake") return new FakeProvider();
  if (config.provider.name === "scripted") {
    const scriptPath = process.env.AEGIS_SCRIPTED_RESPONSES;
    if (!scriptPath)
      throw new Error("AEGIS_SCRIPTED_RESPONSES must point to a JSON response array");
    const responses = JSON.parse(
      await readFile(path.resolve(scriptPath), "utf8"),
    ) as ConstructorParameters<typeof ScriptedProvider>[0];
    return new ScriptedProvider(responses);
  }
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY is required when provider.name is openai");
  return new OpenAIProvider({
    apiKey,
    model: config.provider.model,
    reasoningEffort: config.provider.reasoningEffort,
  });
}

async function execute(
  repo: string,
  options: {
    format: "human" | "json";
    mode: "patch" | "apply";
    maxAttempts?: number;
    checkOnly?: boolean;
  },
): Promise<void> {
  const repoPath = path.resolve(repo);
  let config = await loadConfig(repoPath);
  if (options.maxAttempts !== undefined) {
    config = { ...config, repair: { ...config.repair, maxAttempts: options.maxAttempts } };
  }
  const provider = options.checkOnly ? new FakeProvider() : await providerFor(config);
  const result = await runRepair({
    repoPath,
    config,
    provider,
    runner: new DockerSandboxRunner(config.sandbox),
    runStore: new FileRunStore(path.join(repoPath, ".aegis", "runs")),
    mode: options.checkOnly ? "patch" : options.mode,
  });
  output(result, options.format);
  setExitCode(result);
}

export function createProgram(): Command {
  const program = new Command();
  program
    .name("aegis")
    .description("Hardened self-healing CI for JavaScript and TypeScript")
    .version("1.0.0");

  program
    .command("init")
    .option("--repo <path>", "repository path", ".")
    .action(async ({ repo }: { repo: string }) => {
      const repoPath = path.resolve(repo);
      const target = path.join(repoPath, "aegis.config.json");
      try {
        await access(target);
        throw new Error("aegis.config.json already exists");
      } catch (error) {
        if (error instanceof Error && error.message.includes("already exists")) throw error;
      }
      const manager = await detectPackageManager(repoPath);
      const packageJson = JSON.parse(
        await readFile(path.join(repoPath, "package.json"), "utf8"),
      ) as {
        scripts?: Record<string, string>;
      };
      const prefix = manager === "npm" ? "npm run" : manager;
      const names = ["typecheck", "lint", "test"].filter((name) => packageJson.scripts?.[name]);
      const checks = (names.length > 0 ? names : ["test"]).map((name) => ({
        name,
        command: `${prefix} ${name}`,
        timeoutSeconds: name === "test" ? 300 : 180,
      }));
      await writeFile(target, serializeConfig({ ...defaultConfig, checks }), {
        encoding: "utf8",
        flag: "wx",
      });
      process.stdout.write(`Created ${target}\n`);
    });

  program
    .command("check")
    .option("--repo <path>", "repository path", ".")
    .option("--format <format>", "human or json", "human")
    .action(async ({ repo, format }: { repo: string; format: string }) => {
      assertFormat(format);
      await execute(repo, { format, mode: "patch", checkOnly: true });
    });

  program
    .command("repair")
    .option("--repo <path>", "repository path", ".")
    .option("--format <format>", "human or json", "human")
    .option("--mode <mode>", "patch or apply", "patch")
    .option("--max-attempts <number>", "maximum semantic attempts", (value) => Number(value))
    .action(
      async ({
        repo,
        format,
        mode,
        maxAttempts,
      }: {
        repo: string;
        format: "human" | "json";
        mode: "patch" | "apply";
        maxAttempts?: number;
      }) => {
        assertFormat(format);
        if (!(["patch", "apply"] as const).includes(mode))
          throw new Error("mode must be patch or apply");
        if (
          maxAttempts !== undefined &&
          (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 3)
        ) {
          throw new Error("max-attempts must be an integer from 1 to 3");
        }
        await execute(repo, {
          format,
          mode,
          ...(maxAttempts === undefined ? {} : { maxAttempts }),
        });
      },
    );

  program
    .command("explain")
    .argument("<run-id>")
    .option("--repo <path>", "repository path", ".")
    .option("--format <format>", "human or json", "human")
    .action(async (runId: string, { repo, format }: { repo: string; format: string }) => {
      assertFormat(format);
      const store = new FileRunStore(path.join(path.resolve(repo), ".aegis", "runs"));
      const stored = await store.get(runId);
      if (format === "json") process.stdout.write(`${JSON.stringify(stored, null, 2)}\n`);
      else if (stored.result)
        process.stdout.write(await readFile(stored.result.reportPath, "utf8"));
      else process.stdout.write(`Run ${runId} is still ${stored.record.status}.\n`);
    });
  return program;
}
