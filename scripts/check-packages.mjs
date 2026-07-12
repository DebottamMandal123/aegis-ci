import { spawnSync } from "node:child_process";
import process from "node:process";

const pnpmCli = process.env.npm_execpath;
if (!pnpmCli) throw new Error("npm_execpath is unavailable; run this script through pnpm");

for (const packageDirectory of [
  "packages/core",
  "packages/cli",
  "packages/provider-openai",
  "packages/testkit",
]) {
  const result = spawnSync(
    process.execPath,
    [pnpmCli, "--dir", packageDirectory, "pack", "--dry-run"],
    { encoding: "utf8" },
  );
  const output = `${result.stdout}\n${result.stderr}`;
  if (result.status !== 0) throw new Error(`Unable to inspect ${packageDirectory}:\n${output}`);
  if (/dist[/\\].*\.test\./i.test(output)) {
    throw new Error(`Compiled tests leaked into ${packageDirectory}:\n${output}`);
  }
  process.stdout.write(`package contents verified: ${packageDirectory}\n`);
}
