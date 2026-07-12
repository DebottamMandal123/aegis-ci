import type { CheckResult, FailureKind, FailureLocation } from "./types.js";
import { redactText } from "./redaction.js";

const MAX_OUTPUT_BYTES = 128_000;

function bounded(value: string): string {
  const redacted = redactText(value);
  const encoded = Buffer.from(redacted, "utf8");
  if (encoded.byteLength <= MAX_OUTPUT_BYTES) return redacted;
  const suffix = Buffer.from("\n[Aegis truncated output]", "utf8");
  const content = encoded.subarray(0, MAX_OUTPUT_BYTES - suffix.byteLength).toString("utf8");
  return `${content}${suffix.toString("utf8")}`;
}

export function classifyFailure(output: string): FailureKind {
  if (/TS\d{4}:|error TS\d{4}/.test(output)) return "typescript";
  if (/eslint|\d+:\d+\s+(error|warning)\s+/i.test(output)) return "eslint";
  if (/vitest|\bvi\.mock\b|AssertionError:\s+expected|(?:^|\n)\s*❯/i.test(output)) return "vitest";
  if (/jest|expect\(.+\)\.(to|not\.)/i.test(output)) return "jest";
  if (/node:test|Subtest:|ERR_TEST_FAILURE/.test(output)) return "node-test";
  return "unknown";
}

export function parseLocations(output: string): FailureLocation[] {
  const locations: FailureLocation[] = [];
  const seen = new Set<string>();
  const patterns: Array<{ regex: RegExp; source: "diagnostic" | "stack" }> = [
    {
      regex:
        /(?:^|\n)(?<path>[^\n():]+\.[cm]?[jt]sx?)\((?<line>\d+),(?<column>\d+)\):\s*(?<message>[^\n]+)/g,
      source: "diagnostic",
    },
    {
      regex:
        /(?:^|\n)(?<path>[^\n:]+\.[cm]?[jt]sx?):(?<line>\d+):(?<column>\d+)\s+(?<message>[^\n]+)/g,
      source: "diagnostic",
    },
    {
      regex:
        /\bat\s+(?:(?<symbol>[^\s(]+)\s+\()?\(?(?<path>[^\n():]+\.[cm]?[jt]sx?):(?<line>\d+):(?<column>\d+)\)?/g,
      source: "stack",
    },
  ];

  for (const { regex, source } of patterns) {
    for (const match of output.matchAll(regex)) {
      const groups = match.groups;
      if (!groups?.path || !groups.line) continue;
      const normalized = groups.path
        .trim()
        .replaceAll("\\", "/")
        .replace(/^file:\/\//, "");
      if (normalized.includes("node_modules/")) continue;
      const key = `${normalized}:${groups.line}:${groups.column ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      locations.push({
        path: normalized,
        line: Number(groups.line),
        ...(groups.column ? { column: Number(groups.column) } : {}),
        ...(groups.symbol ? { symbol: groups.symbol } : {}),
        message: (groups.message ?? match[0]).trim().slice(0, 1_000),
        source,
      });
    }
  }
  return locations.slice(0, 100);
}

export function enrichCheckResult(
  result: Omit<CheckResult, "name" | "locations">,
  name: string,
): CheckResult {
  const stdout = bounded(result.stdout);
  const stderr = bounded(result.stderr);
  const combined = `${stdout}\n${stderr}`;
  return {
    ...result,
    name,
    stdout,
    stderr,
    ...(result.exitCode === 0 ? {} : { failureKind: classifyFailure(combined) }),
    locations: result.exitCode === 0 ? [] : parseLocations(combined),
  };
}
