import type OpenAI from "openai";
import type { ModelProvider, RepairContext } from "@aegis/core";
import { FakeProvider, ScriptedProvider } from "@aegis/testkit";
import { describe, expect, it } from "vitest";
import { OpenAIProvider } from "./index.js";

const context: RepairContext = {
  baselineSha: "fixture",
  attempt: 1,
  checks: [],
  files: [],
  instruction: "fixture",
};

const response = {
  type: "cannot_repair" as const,
  reason: "fixture",
  recommendedAction: "manual review",
};

const openAIClient = {
  responses: { parse: () => Promise.resolve({ output_parsed: response }) },
} as unknown as OpenAI;

describe("shared provider contract", () => {
  it.each([
    ["OpenAIProvider", new OpenAIProvider({ apiKey: "not-live", client: openAIClient })],
    ["FakeProvider", new FakeProvider(() => response)],
    ["ScriptedProvider", new ScriptedProvider([response])],
  ] as Array<[string, ModelProvider]>)("is satisfied by %s", async (_name, provider) => {
    const result = await provider.proposeRepair(context);
    expect(["context_request", "patch_proposal", "cannot_repair"]).toContain(result.type);
    expect(result).not.toHaveProperty("confidence");
  });
});
