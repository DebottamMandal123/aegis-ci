import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { FileRunStore, type RepairRunResult } from "@aegis/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createProgram, exitCodeForResult } from "./index.js";

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("CLI surface", () => {
  it("exposes the four public commands", () => {
    expect(createProgram().commands.map((command) => command.name())).toEqual([
      "init",
      "check",
      "repair",
      "explain",
    ]);
  });

  it.each([
    ["passed", 0],
    ["repaired", 0],
    ["unrepaired", 2],
    ["report-only", 2],
    ["error", 4],
  ] as const)("maps %s to exit code %s", (status, expected) => {
    expect(exitCodeForResult({ status } as RepairRunResult)).toBe(expected);
  });

  it("maps unsupported projects to exit code 3", () => {
    expect(
      exitCodeForResult({ status: "error", errorCode: "PROJECT_UNSUPPORTED" } as RepairRunResult),
    ).toBe(3);
  });

  it("explains a persisted run through a fresh store instance", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aegis-cli-explain-"));
    roots.push(root);
    const store = new FileRunStore(path.join(root, ".aegis", "runs"));
    await store.create({
      schemaVersion: 1,
      id: "run_12345678",
      repoPath: root,
      baselineSha: "abc",
      startedAt: "now",
      status: "running",
      provider: "fake",
    });
    await store.appendEvent("run_12345678", {
      timestamp: "now",
      type: "fixture",
      message: "persisted event",
    });
    let rendered = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      rendered += String(chunk);
      return true;
    });
    await createProgram().parseAsync([
      process.execPath,
      "aegis",
      "explain",
      "run_12345678",
      "--repo",
      root,
      "--format",
      "json",
    ]);
    expect(rendered).toContain("persisted event");
  });
});
