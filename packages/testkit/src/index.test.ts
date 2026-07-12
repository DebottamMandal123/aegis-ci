import type { ModelProvider, RepairContext } from "@aegis/core";
import { describe, expect, it } from "vitest";
import { FakeProvider, ScriptedProvider } from "./index.js";

const context: RepairContext = {
  baselineSha: "abc",
  attempt: 1,
  checks: [],
  files: [],
  instruction: "fixture",
};

async function assertProviderContract(provider: ModelProvider): Promise<void> {
  const response = await provider.proposeRepair(context);
  expect(["context_request", "patch_proposal", "cannot_repair"]).toContain(response.type);
}

describe("provider contract", () => {
  it("is implemented by FakeProvider", async () => {
    await assertProviderContract(new FakeProvider());
  });

  it("is implemented by ScriptedProvider", async () => {
    await assertProviderContract(
      new ScriptedProvider([
        { type: "cannot_repair", reason: "fixture", recommendedAction: "manual" },
      ]),
    );
  });

  it("replays provider failures deterministically", async () => {
    const provider = new ScriptedProvider([{ type: "provider_failure", message: "offline" }]);
    await expect(provider.proposeRepair(context)).rejects.toThrow("offline");
  });
});
