import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { execa } from "execa";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";
import { applyPatch, checkPatchApplies, validatePatchPolicy } from "./patch.js";

const roots: string[] = [];
const executable = (name: string): string =>
  path.resolve("node_modules", ".bin", process.platform === "win32" ? `${name}.CMD` : name);

afterEach(async () =>
  Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))),
);

async function fixture(name: string): Promise<{ original: string; copy: string; patch: string }> {
  const original = path.resolve("examples", name);
  const work = path.resolve("work");
  await mkdir(work, { recursive: true });
  const copy = await mkdtemp(path.join(work, `${name}-`));
  roots.push(copy);
  await cp(original, copy, {
    recursive: true,
    filter: (entry) => {
      const relative = path.relative(original, entry).replaceAll("\\", "/");
      return relative !== "node_modules" && !relative.startsWith("node_modules/");
    },
  });
  const script = JSON.parse(
    await readFile(path.join(copy, "repair-script.json"), "utf8"),
  ) as Array<{
    patch: string;
  }>;
  return { original, copy, patch: script[0]?.patch ?? "" };
}

async function verifyDemo(
  name: string,
  command: (repo: string) => Promise<{ exitCode?: number }>,
): Promise<void> {
  const demo = await fixture(name);
  expect((await command(demo.copy)).exitCode).not.toBe(0);
  const config = await loadConfig(demo.copy);
  const policy = validatePatchPolicy(demo.patch, config);
  expect(policy.valid).toBe(true);
  await checkPatchApplies(demo.copy, demo.patch);
  await applyPatch(demo.copy, demo.patch);
  expect((await command(demo.copy)).exitCode).toBe(0);
}

describe("credential-free demo repairs", () => {
  it("repairs the TypeScript fixture", async () => {
    await verifyDemo("typescript-failure", (repo) =>
      execa(executable("tsc"), ["--noEmit", "-p", path.join(repo, "tsconfig.json")], {
        reject: false,
      }),
    );
  }, 60_000);

  it("repairs the ESLint fixture", async () => {
    await verifyDemo("eslint-failure", (repo) =>
      execa(
        executable("eslint"),
        [path.join(repo, "src"), "--config", path.join(repo, "eslint.config.js")],
        { reject: false },
      ),
    );
  }, 60_000);

  it("repairs the two-hop import graph fixture", async () => {
    await verifyDemo("import-graph-failure", (repo) =>
      execa(process.execPath, ["--test", path.join(repo, "test", "service.test.js")], {
        reject: false,
      }),
    );
  });

  it("repairs the Jest fixture", async () => {
    await verifyDemo("jest-failure", (repo) =>
      execa(
        executable("jest"),
        [path.join(repo, "tests", "sum.test.js"), "--runInBand", "--rootDir", repo],
        { reject: false },
      ),
    );
  }, 60_000);

  it("repairs the Vitest fixture", async () => {
    await verifyDemo("vitest-failure", (repo) =>
      execa(
        executable("vitest"),
        ["run", path.join(repo, "tests", "multiply.test.js"), "--root", repo],
        { reject: false },
      ),
    );
  }, 60_000);
});
