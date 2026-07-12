import path from "node:path";
import { execa } from "execa";
import type { AegisConfig, CheckResult, SandboxRunOptions, SandboxRunner } from "./types.js";

function allowedEnvironment(environment: Record<string, string> | undefined): string[] {
  if (!environment) return [];
  const allowed = new Set(["CI", "NODE_ENV", "TZ", "LANG", "LC_ALL", "FORCE_COLOR"]);
  return Object.entries(environment)
    .filter(([key]) => allowed.has(key))
    .map(([key, value]) => `${key}=${value}`);
}

export function dockerRunArguments(
  config: AegisConfig["sandbox"],
  options: SandboxRunOptions,
  identity = {
    uid: process.platform === "win32" ? 10001 : (process.getuid?.() ?? 10001),
    gid: process.platform === "win32" ? 10001 : (process.getgid?.() ?? 10001),
  },
): string[] {
  const workspace = path.resolve(options.cwd);
  const uid = identity.uid === 0 ? 10001 : identity.uid;
  const gid = identity.gid === 0 ? 10001 : identity.gid;
  const args = [
    "run",
    "--rm",
    "--init",
    "--user",
    `${uid}:${gid}`,
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--pids-limit",
    String(config.pidsLimit),
    "--cpus",
    String(config.cpus),
    "--memory",
    `${config.memoryMb}m`,
    "--read-only",
    "--tmpfs",
    "/tmp:rw,noexec,nosuid,size=256m",
    "--network",
    options.network === "none" ? "none" : "bridge",
    "--mount",
    `type=bind,source=${workspace},target=/workspace`,
    "--workdir",
    "/workspace",
  ];
  for (const env of allowedEnvironment(options.environment)) args.push("--env", env);
  args.push(config.image, "/bin/sh", "-lc", options.command);
  return args;
}

export class DockerSandboxRunner implements SandboxRunner {
  public readonly name = "docker";
  readonly #config: AegisConfig["sandbox"];

  public constructor(config: AegisConfig["sandbox"]) {
    this.#config = config;
  }

  public async run(options: SandboxRunOptions): Promise<Omit<CheckResult, "name" | "locations">> {
    const started = performance.now();
    const args = dockerRunArguments(this.#config, options);

    try {
      const result = await execa("docker", args, {
        timeout: options.timeoutSeconds * 1_000,
        reject: false,
        maxBuffer: 256_000,
        env: { PATH: process.env.PATH ?? "" },
      });
      return {
        command: options.command,
        exitCode: result.exitCode ?? 1,
        durationMs: Math.round(performance.now() - started),
        stdout: result.stdout,
        stderr: result.stderr,
        timedOut: result.timedOut,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        command: options.command,
        exitCode: 1,
        durationMs: Math.round(performance.now() - started),
        stdout: "",
        stderr: message,
        timedOut: /timed out|timeout/i.test(message),
      };
    }
  }
}

export class LocalSandboxRunner implements SandboxRunner {
  public readonly name = "local-test-only";

  public async run(options: SandboxRunOptions): Promise<Omit<CheckResult, "name" | "locations">> {
    const started = performance.now();
    const shell = process.platform === "win32" ? "powershell.exe" : "/bin/sh";
    const shellArgs = process.platform === "win32" ? ["-NoProfile", "-Command"] : ["-lc"];
    const result = await execa(shell, [...shellArgs, options.command], {
      cwd: options.cwd,
      timeout: options.timeoutSeconds * 1_000,
      reject: false,
      maxBuffer: 256_000,
      env: { CI: "true", NODE_ENV: "test", PATH: process.env.PATH ?? "" },
    });
    return {
      command: options.command,
      exitCode: result.exitCode ?? 1,
      durationMs: Math.round(performance.now() - started),
      stdout: result.stdout,
      stderr: result.stderr,
      timedOut: result.timedOut,
    };
  }
}
