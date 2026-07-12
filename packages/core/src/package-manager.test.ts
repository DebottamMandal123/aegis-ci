import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertBootstrapSupported,
  detectPackageManager,
  immutableInstallCommand,
} from "./package-manager.js";

const roots: string[] = [];
afterEach(async () =>
  Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))),
);

describe("package manager", () => {
  it("prefers a matching packageManager declaration", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aegis-pm-"));
    roots.push(root);
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ packageManager: "pnpm@10.0.0" }),
    );
    await writeFile(path.join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    expect(await detectPackageManager(root)).toBe("pnpm");
    expect(immutableInstallCommand("pnpm")).toContain("--ignore-scripts");
  });

  it("rejects conflicting lockfiles", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aegis-pm-"));
    roots.push(root);
    await writeFile(path.join(root, "package.json"), "{}");
    await writeFile(path.join(root, "package-lock.json"), "{}");
    await writeFile(path.join(root, "yarn.lock"), "");
    await expect(detectPackageManager(root)).rejects.toThrow("Conflicting lockfiles");
  });

  it.each([
    ["npm", "package-lock.json", "{}", "npm ci --ignore-scripts"],
    ["pnpm", "pnpm-lock.yaml", "lockfileVersion: '9.0'\n", "--frozen-lockfile"],
    ["yarn", "yarn.lock", "# yarn lockfile\n", "--immutable --mode=skip-build"],
  ] as const)(
    "detects %s from its lockfile and uses an immutable install",
    async (manager, lock, contents, commandPart) => {
      const root = await mkdtemp(path.join(os.tmpdir(), "aegis-pm-"));
      roots.push(root);
      await writeFile(
        path.join(root, "package.json"),
        JSON.stringify({ workspaces: ["packages/*"] }),
      );
      await writeFile(path.join(root, lock), contents);
      expect(await detectPackageManager(root)).toBe(manager);
      expect(immutableInstallCommand(manager)).toContain(commandPart);
    },
  );

  it("rejects a packageManager declaration that disagrees with the lockfile", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aegis-pm-"));
    roots.push(root);
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ packageManager: "yarn@4.9.0" }),
    );
    await writeFile(path.join(root, "package-lock.json"), "{}");
    await expect(detectPackageManager(root)).rejects.toThrow("declares yarn");
  });

  it.each([
    [".npmrc", "//registry.npmjs.org/:_authToken=secret"],
    [".yarnrc.yml", "npmAuthToken: secret"],
    [".yarnrc.yml", "plugins:\n  - path: .yarn/plugins/plugin.cjs"],
    [".pnpmfile.cjs", "module.exports = {}"],
  ])("rejects unsafe bootstrap configuration in %s", async (relative, contents) => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aegis-pm-safe-"));
    roots.push(root);
    await writeFile(path.join(root, relative), contents);
    await expect(assertBootstrapSupported(root)).rejects.toThrow("unsupported");
  });

  it("allows credential-free registry configuration", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aegis-pm-safe-"));
    roots.push(root);
    await writeFile(path.join(root, ".npmrc"), "registry=https://registry.npmjs.org/\n");
    await expect(assertBootstrapSupported(root)).resolves.toBeUndefined();
  });

  it.each(["npm", "pnpm", "yarn"] as const)(
    "detects the checked-in %s integration fixture",
    async (manager) => {
      expect(
        await detectPackageManager(path.resolve("examples", "package-managers", manager)),
      ).toBe(manager);
    },
  );

  it("detects the checked-in pnpm workspace fixture from its root", async () => {
    expect(
      await detectPackageManager(path.resolve("examples", "package-managers", "pnpm-workspace")),
    ).toBe("pnpm");
  });
});
