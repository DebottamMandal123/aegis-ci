import { rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const actionRoot = path.join(root, "packages", "action");
const dist = path.join(actionRoot, "dist");

// dist contains generated artifacts only; clearing it prevents stale test declarations entering a release.
rmSync(dist, { recursive: true, force: true });
const nccCli = path.join(root, "node_modules", "@vercel", "ncc", "dist", "ncc", "cli.js");
const result = spawnSync(
  process.execPath,
  [nccCli, "build", "src/index.ts", "-o", "dist", "--source-map"],
  {
    cwd: actionRoot,
    stdio: "inherit",
  },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
if (result.status === 0) {
  for (const generatedDeclaration of [
    "index.d.ts",
    "index.d.ts.map",
    "index.test.d.ts",
    "index.test.d.ts.map",
  ]) {
    rmSync(path.join(dist, generatedDeclaration), { force: true });
  }
}
