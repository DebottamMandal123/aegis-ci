import { isProtectedVerificationPath, parseChangedFiles } from "./patch.js";
import type { TestIntegrityFinding } from "./types.js";

const ASSERTION_PATTERN =
  /\b(?:expect|assert(?:Equal|StrictEqual|DeepEqual|Ok|Throws)?|should)\s*\(/;
const TEST_PATTERN = /\b(?:it|test|describe)\s*\(/;
const SKIP_PATTERN = /\b(?:it|test|describe)\.skip\s*\(|\bxit\s*\(|\bxtest\s*\(/;
const FOCUS_PATTERN = /\b(?:it|test|describe)\.only\s*\(|\bfit\s*\(|\bfdescribe\s*\(/;
const TODO_PATTERN = /\b(?:it|test)\.todo\s*\(/;
const WEAK_MATCHER_PATTERN = /\.(?:toBeTruthy|toBeDefined|toBeAnything)\s*\(/;

export function analyzeTestIntegrity(patchText: string): TestIntegrityFinding[] {
  const findings: TestIntegrityFinding[] = [];
  const testCounts = new Map<string, { removed: number; added: number }>();
  const changedFiles = parseChangedFiles(patchText);
  for (const file of changedFiles) {
    if (isProtectedVerificationPath(file)) {
      findings.push({
        path: file,
        kind: "protected-file-change",
        detail: "Verification asset changed",
      });
    }
  }

  let currentPath = "unknown";
  for (const line of patchText.split(/\r?\n/)) {
    const header = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
    if (header?.[2]) {
      currentPath = header[2];
      continue;
    }
    if (line.startsWith("---") || line.startsWith("+++")) continue;
    if (line.startsWith("-") && ASSERTION_PATTERN.test(line.slice(1))) {
      findings.push({ path: currentPath, kind: "removed-assertion", detail: line.slice(1).trim() });
    }
    if (line.startsWith("-") && TEST_PATTERN.test(line.slice(1))) {
      findings.push({ path: currentPath, kind: "removed-test", detail: line.slice(1).trim() });
      const count = testCounts.get(currentPath) ?? { removed: 0, added: 0 };
      count.removed += 1;
      testCounts.set(currentPath, count);
    }
    if (!line.startsWith("+")) continue;
    const added = line.slice(1);
    if (TEST_PATTERN.test(added)) {
      const count = testCounts.get(currentPath) ?? { removed: 0, added: 0 };
      count.added += 1;
      testCounts.set(currentPath, count);
    }
    if (SKIP_PATTERN.test(added))
      findings.push({ path: currentPath, kind: "skipped-test", detail: added.trim() });
    if (FOCUS_PATTERN.test(added))
      findings.push({ path: currentPath, kind: "focused-test", detail: added.trim() });
    if (TODO_PATTERN.test(added))
      findings.push({ path: currentPath, kind: "todo-test", detail: added.trim() });
    if (WEAK_MATCHER_PATTERN.test(added)) {
      findings.push({ path: currentPath, kind: "weakened-matcher", detail: added.trim() });
    }
    if (currentPath.includes("__snapshots__")) {
      findings.push({
        path: currentPath,
        kind: "snapshot-change",
        detail: "Snapshot content changed",
      });
    }
  }
  for (const [file, count] of testCounts) {
    if (count.removed > count.added) {
      findings.push({
        path: file,
        kind: "reduced-test-count",
        detail: `Removed ${count.removed} test declarations and added ${count.added}`,
      });
    }
  }
  return findings;
}
