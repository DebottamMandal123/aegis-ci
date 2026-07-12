import { lstat, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execa } from "execa";
import { minimatch } from "minimatch";
import { AegisError } from "./errors.js";
import { isSensitivePath } from "./redaction.js";
import type { AegisConfig, PatchPolicyResult } from "./types.js";

const FORBIDDEN_MARKERS: Array<[RegExp, string]> = [
  [/^GIT binary patch$/m, "binary patches are prohibited"],
  [/^Binary files /m, "binary patches are prohibited"],
  [/^(?:old|new) mode \d+$/m, "mode changes are prohibited"],
  [/^(?:rename|copy) (?:from|to) /m, "renames and copies are prohibited"],
  [/^deleted file mode /m, "file deletion is prohibited"],
  [/^new file mode 120000$/m, "symlinks are prohibited"],
  [/^new file mode (?!100644$)\d+$/m, "new files must be non-executable regular files"],
  [/^index [0-9a-f]+\.\.[0-9a-f]+ 120000$/m, "symlink modifications are prohibited"],
  [/^index [0-9a-f]+\.\.[0-9a-f]+ 160000$/m, "submodule changes are prohibited"],
  [/^\+\+\+ \/dev\/null$/m, "file deletion is prohibited"],
];

const PROTECTED_PATTERNS = [
  "test/**",
  "**/test/**",
  "tests/**",
  "**/tests/**",
  "__tests__/**",
  "**/__tests__/**",
  "**/*.test.*",
  "**/*.spec.*",
  "**/__snapshots__/**",
  "**/fixtures/**",
  "**/test-data/**",
  "**/*.config.*",
  "tsconfig*.json",
  "**/tsconfig*.json",
  "jest.*",
  "**/jest.*",
  "vitest.*",
  "**/vitest.*",
  ".eslintrc*",
  "**/.eslintrc*",
  "eslint.config.*",
  "**/eslint.config.*",
];

const ALWAYS_DENIED_PATTERNS = [
  ".github/**",
  "**/.github/**",
  "package.json",
  "**/package.json",
  "package-lock.json",
  "**/package-lock.json",
  "npm-shrinkwrap.json",
  "**/npm-shrinkwrap.json",
  "pnpm-lock.yaml",
  "**/pnpm-lock.yaml",
  "yarn.lock",
  "**/yarn.lock",
  "dist/**",
  "**/dist/**",
  "build/**",
  "**/build/**",
  "coverage/**",
  "**/coverage/**",
  ".next/**",
  "**/.next/**",
  "out/**",
  "**/out/**",
  "generated/**",
  "**/generated/**",
  "**/*.min.js",
  "**/*.bundle.js",
  "**/*.generated.*",
  "**/*.map",
];

function normalizePatchPath(value: string): string {
  const unquoted = value.trim().replace(/^"|"$/g, "");
  const withoutPrefix = unquoted.replace(/^[ab]\//, "");
  const normalized = path.posix.normalize(withoutPrefix.replaceAll("\\", "/"));
  if (
    !normalized ||
    normalized === "." ||
    normalized.startsWith("../") ||
    normalized.includes("/../") ||
    path.posix.isAbsolute(normalized) ||
    /^[A-Za-z]:/.test(normalized) ||
    normalized.includes("\0")
  ) {
    throw new AegisError("PATCH_POLICY_REJECTED", `Unsafe patch path: ${value}`);
  }
  return normalized;
}

export function parseChangedFiles(patchText: string): string[] {
  if (!patchText.trim()) throw new AegisError("PATCH_SCHEMA_INVALID", "Patch is empty");
  const lines = patchText.split(/\r?\n/);
  const changed: string[] = [];
  const starts = lines
    .map((line, index) => (line.startsWith("diff --git ") ? index : -1))
    .filter((index) => index >= 0);
  if (starts.length === 0) {
    throw new AegisError("PATCH_SCHEMA_INVALID", "Patch has no extended Git diff headers");
  }
  if (lines.slice(0, starts[0]).some((line) => line.trim())) {
    throw new AegisError("PATCH_SCHEMA_INVALID", "Unexpected content before first diff header");
  }

  for (let sectionIndex = 0; sectionIndex < starts.length; sectionIndex += 1) {
    const start = starts[sectionIndex];
    if (start === undefined) continue;
    const end = starts[sectionIndex + 1] ?? lines.length;
    const section = lines.slice(start, end);
    const header = section[0] ?? "";
    const match = /^diff --git a\/(.+) b\/(.+)$/.exec(header);
    if (!match?.[1] || !match[2]) {
      throw new AegisError("PATCH_SCHEMA_INVALID", `Malformed Git diff header: ${header}`);
    }
    const before = normalizePatchPath(`a/${match[1]}`);
    const after = normalizePatchPath(`b/${match[2]}`);
    if (before !== after) throw new AegisError("PATCH_POLICY_REJECTED", "Renames are prohibited");

    const hunkIndex = section.findIndex((line) => line.startsWith("@@"));
    if (hunkIndex < 0) {
      throw new AegisError(
        "PATCH_SCHEMA_INVALID",
        `Patch section for ${after} has no unified hunk`,
      );
    }
    const metadata = section.slice(1, hunkIndex);
    const oldHeaders = metadata.filter((line) => line.startsWith("--- "));
    const newHeaders = metadata.filter((line) => line.startsWith("+++ "));
    if (oldHeaders.length !== 1 || newHeaders.length !== 1) {
      throw new AegisError(
        "PATCH_SCHEMA_INVALID",
        `Patch section for ${after} must contain exactly one --- and +++ header`,
      );
    }
    const createsFile = oldHeaders[0] === "--- /dev/null";
    if (
      (createsFile && !metadata.includes("new file mode 100644")) ||
      (!createsFile && oldHeaders[0] !== `--- a/${before}`) ||
      newHeaders[0] !== `+++ b/${after}`
    ) {
      throw new AegisError(
        "PATCH_SCHEMA_INVALID",
        `Patch file headers do not match diff header for ${after}`,
      );
    }
    for (const line of section.slice(hunkIndex).filter((value) => value.startsWith("@@"))) {
      if (!/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@(?: .*)?$/.test(line)) {
        throw new AegisError("PATCH_SCHEMA_INVALID", `Malformed unified hunk header: ${line}`);
      }
    }
    changed.push(after);
  }
  return [...new Set(changed)];
}

function matchesAny(file: string, patterns: string[]): boolean {
  return patterns.some((pattern) => minimatch(file, pattern, { dot: true, nocase: false }));
}

export function isProtectedVerificationPath(file: string): boolean {
  return matchesAny(file, PROTECTED_PATTERNS);
}

export function validatePatchPolicy(patchText: string, config: AegisConfig): PatchPolicyResult {
  const violations: string[] = [];
  let errorCode: PatchPolicyResult["errorCode"];
  const patchBytes = Buffer.byteLength(patchText);
  if (patchBytes > config.repair.maxPatchBytes) {
    violations.push(`patch is ${patchBytes} bytes; limit is ${config.repair.maxPatchBytes}`);
    errorCode = "PATCH_POLICY_REJECTED";
  }
  for (const [pattern, message] of FORBIDDEN_MARKERS) {
    if (pattern.test(patchText)) {
      violations.push(message);
      errorCode = "PATCH_POLICY_REJECTED";
    }
  }

  let changedFiles: string[] = [];
  try {
    changedFiles = parseChangedFiles(patchText);
  } catch (error) {
    violations.push(error instanceof Error ? error.message : String(error));
    const parseErrorCode =
      error instanceof AegisError && error.code === "PATCH_POLICY_REJECTED"
        ? "PATCH_POLICY_REJECTED"
        : "PATCH_SCHEMA_INVALID";
    if (errorCode !== "PATCH_POLICY_REJECTED") errorCode = parseErrorCode;
  }
  if (changedFiles.length > config.repair.maxChangedFiles) {
    violations.push(
      `patch changes ${changedFiles.length} files; limit is ${config.repair.maxChangedFiles}`,
    );
    errorCode = "PATCH_POLICY_REJECTED";
  }

  const caseMap = new Map<string, string>();
  for (const file of changedFiles) {
    const lower = file.toLowerCase();
    const previous = caseMap.get(lower);
    if (previous && previous !== file) {
      violations.push(`case-colliding paths: ${previous} and ${file}`);
      errorCode = "PATCH_POLICY_REJECTED";
    }
    caseMap.set(lower, file);
    if (!matchesAny(file, config.repair.allowedGlobs)) {
      violations.push(`${file} matches no allowedGlob`);
      errorCode = "PATCH_POLICY_REJECTED";
    }
    if (matchesAny(file, config.repair.deniedGlobs)) {
      violations.push(`${file} matches a deniedGlob`);
      errorCode = "PATCH_POLICY_REJECTED";
    }
    if (matchesAny(file, ALWAYS_DENIED_PATTERNS) || isSensitivePath(file)) {
      violations.push(
        `${file} is an immutable workflow, manifest, lockfile, generated, or sensitive path`,
      );
      errorCode = "PATCH_POLICY_REJECTED";
    }
  }

  const protectedFiles = changedFiles.filter(isProtectedVerificationPath);
  return {
    valid: violations.length === 0,
    ...(errorCode ? { errorCode } : {}),
    changedFiles,
    protectedFiles,
    violations,
  };
}

async function withPatchFile<T>(
  patchText: string,
  callback: (patchPath: string) => Promise<T>,
): Promise<T> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "aegis-patch-"));
  const patchPath = path.join(directory, "candidate.patch");
  try {
    await writeFile(patchPath, patchText, { encoding: "utf8", mode: 0o600 });
    return await callback(patchPath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function checkPatchApplies(repoPath: string, patchText: string): Promise<void> {
  await withPatchFile(patchText, async (patchPath) => {
    const result = await execa("git", ["apply", "--check", "--whitespace=error-all", patchPath], {
      cwd: repoPath,
      reject: false,
    });
    if (result.exitCode !== 0) {
      throw new AegisError(
        "PATCH_CONTEXT_MISMATCH",
        `Patch does not apply cleanly to the immutable baseline: ${result.stderr || result.stdout}`,
      );
    }
  });
}

export async function validateWorkspacePaths(repoPath: string, files: string[]): Promise<void> {
  const root = await realpath(path.resolve(repoPath));
  for (const file of files) {
    const absolute = path.resolve(root, file);
    const relation = path.relative(root, absolute);
    if (relation.startsWith("..") || path.isAbsolute(relation)) {
      throw new AegisError("PATCH_POLICY_REJECTED", `Path escapes workspace: ${file}`);
    }
    const stats = await lstat(absolute).catch(() => undefined);
    if (stats && (!stats.isFile() || stats.isSymbolicLink())) {
      throw new AegisError("PATCH_POLICY_REJECTED", `Patch target must be a regular file: ${file}`);
    }
    const resolved = stats ? await realpath(absolute) : await realpath(path.dirname(absolute));
    const resolvedRelation = path.relative(root, resolved);
    if (resolvedRelation.startsWith("..") || path.isAbsolute(resolvedRelation)) {
      throw new AegisError("PATCH_POLICY_REJECTED", `Resolved path escapes workspace: ${file}`);
    }
    const expectedRelation = stats ? file : path.posix.dirname(file);
    if (resolvedRelation.replaceAll("\\", "/") !== expectedRelation) {
      throw new AegisError("PATCH_POLICY_REJECTED", `Path casing is ambiguous: ${file}`);
    }
  }
}

export async function applyPatch(repoPath: string, patchText: string): Promise<void> {
  await withPatchFile(patchText, async (patchPath) => {
    const result = await execa("git", ["apply", "--whitespace=error-all", patchPath], {
      cwd: repoPath,
      reject: false,
    });
    if (result.exitCode !== 0) {
      throw new AegisError("PATCH_CONTEXT_MISMATCH", result.stderr || result.stdout);
    }
  });
}
