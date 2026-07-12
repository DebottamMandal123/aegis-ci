import { access, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { AegisError } from "./errors.js";

export type PackageManager = "npm" | "pnpm" | "yarn";

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function detectPackageManager(repoPath: string): Promise<PackageManager> {
  const packageJsonPath = path.join(repoPath, "package.json");
  let packageManagerField: string | undefined;
  try {
    const parsed = JSON.parse(await readFile(packageJsonPath, "utf8")) as {
      packageManager?: unknown;
    };
    if (typeof parsed.packageManager === "string") packageManagerField = parsed.packageManager;
  } catch (error) {
    throw new AegisError("PROJECT_UNSUPPORTED", `Unable to read package.json: ${String(error)}`);
  }

  const locks = (
    await Promise.all([
      exists(path.join(repoPath, "package-lock.json")).then((value) => (value ? "npm" : undefined)),
      exists(path.join(repoPath, "pnpm-lock.yaml")).then((value) => (value ? "pnpm" : undefined)),
      exists(path.join(repoPath, "yarn.lock")).then((value) => (value ? "yarn" : undefined)),
    ])
  ).filter((value): value is PackageManager => value !== undefined);

  const declared = packageManagerField?.split("@")[0];
  if (declared && !["npm", "pnpm", "yarn"].includes(declared)) {
    throw new AegisError("PROJECT_UNSUPPORTED", `Unsupported package manager: ${declared}`);
  }
  if (locks.length > 1) {
    throw new AegisError(
      "PROJECT_UNSUPPORTED",
      `Conflicting lockfiles detected: ${locks.join(", ")}`,
    );
  }
  if (declared && locks[0] && declared !== locks[0]) {
    throw new AegisError(
      "PROJECT_UNSUPPORTED",
      `packageManager declares ${declared}, but the lockfile belongs to ${locks[0]}`,
    );
  }
  const selected = (declared ?? locks[0]) as PackageManager | undefined;
  if (!selected) {
    throw new AegisError(
      "PROJECT_UNSUPPORTED",
      "No supported package manager or lockfile detected",
    );
  }
  return selected;
}

export function immutableInstallCommand(manager: PackageManager): string {
  switch (manager) {
    case "npm":
      return "npm ci --ignore-scripts";
    case "pnpm":
      return "corepack pnpm install --frozen-lockfile --ignore-scripts";
    case "yarn":
      return "corepack yarn install --immutable --mode=skip-build";
  }
}

export async function assertBootstrapSupported(repoPath: string): Promise<void> {
  const executableHooks = [".pnpmfile.cjs", "pnpmfile.cjs", ".yarn/plugins"];
  for (const relative of executableHooks) {
    const target = path.join(repoPath, relative);
    const present = await stat(target)
      .then(() => true)
      .catch(() => false);
    if (present) {
      throw new AegisError(
        "PROJECT_UNSUPPORTED",
        `Executable package-manager hook or plugin is unsupported: ${relative}`,
      );
    }
  }

  for (const relative of [".npmrc", ".yarnrc.yml"]) {
    const target = path.join(repoPath, relative);
    const content = await readFile(target, "utf8").catch(() => undefined);
    if (content === undefined) continue;
    if (/(_authToken|_auth|_password|npmAuthToken|npmAuthIdent|username)\s*[:=]/i.test(content)) {
      throw new AegisError(
        "PROJECT_UNSUPPORTED",
        `Authenticated registry configuration is unsupported: ${relative}`,
      );
    }
    if (relative === ".yarnrc.yml" && /^plugins\s*:/m.test(content)) {
      throw new AegisError("PROJECT_UNSUPPORTED", "Yarn plugins are unsupported during bootstrap");
    }
  }
}
