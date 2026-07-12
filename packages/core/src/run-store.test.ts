import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FileRunStore } from "./run-store.js";

const roots: string[] = [];
afterEach(async () =>
  Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))),
);

describe("FileRunStore", () => {
  it("persists a run across instances", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aegis-store-"));
    roots.push(root);
    const store = new FileRunStore(root);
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
      type: "test",
      message: "persisted",
    });
    const loaded = await new FileRunStore(root).get("run_12345678");
    expect(loaded.events[0]?.message).toBe("persisted");
  });

  it("rejects traversal in run IDs", () => {
    expect(() => new FileRunStore(".").pathFor("../../outside")).toThrow("Invalid run ID");
  });
});
