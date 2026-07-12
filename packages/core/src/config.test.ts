import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { configSchema, loadConfig } from "./config.js";

describe("configuration contract", () => {
  it("loads the repository configuration with strict defaults", async () => {
    const config = await loadConfig(process.cwd());
    expect(config).toMatchObject({
      version: 1,
      provider: { name: "openai", model: "gpt-5.6" },
      sandbox: { networkDuringChecks: "none" },
    });
  });

  it("rejects unknown nested properties", () => {
    expect(() =>
      configSchema.parse({
        version: 1,
        checks: [{ name: "test", command: "npm test", timeoutSeconds: 30 }],
        repair: {
          maxAttempts: 3,
          maxChangedFiles: 10,
          maxPatchBytes: 100_000,
          allowedGlobs: ["src/**"],
          deniedGlobs: [],
          unexpected: true,
        },
      }),
    ).toThrow();
  });

  it("publishes a JSON Schema that describes every strict object", async () => {
    const schemaPath = path.resolve("packages/core/schema/aegis.schema.json");
    const schema = JSON.parse(await readFile(schemaPath, "utf8")) as {
      properties: Record<string, { additionalProperties?: boolean }>;
    };
    expect(schema.properties.$schema).toBeDefined();
    for (const key of ["repair", "context", "sandbox", "provider"]) {
      expect(schema.properties[key]?.additionalProperties).toBe(false);
    }
  });
});
