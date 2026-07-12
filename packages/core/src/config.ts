import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { AegisError } from "./errors.js";
import type { AegisConfig } from "./types.js";

export const configSchema = z
  .object({
    $schema: z.string().optional(),
    version: z.literal(1),
    checks: z
      .array(
        z
          .object({
            name: z.string().min(1).max(80),
            command: z.string().min(1).max(1_000),
            timeoutSeconds: z.number().int().min(1).max(3_600).default(300),
          })
          .strict(),
      )
      .min(1),
    repair: z
      .object({
        maxAttempts: z.number().int().min(1).max(3).default(3),
        maxChangedFiles: z.number().int().min(1).max(50).default(10),
        maxPatchBytes: z.number().int().min(1_024).max(1_000_000).default(100_000),
        allowedGlobs: z
          .array(z.string())
          .min(1)
          .default([
            "src/**",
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
          ]),
        deniedGlobs: z
          .array(z.string())
          .default([
            ".github/**",
            ".env*",
            "**/*.lock",
            "package.json",
            "dist/**",
            "coverage/**",
            ".git/**",
          ]),
      })
      .strict(),
    context: z
      .object({
        maxFiles: z.number().int().min(1).max(100).default(20),
        maxBytes: z.number().int().min(8_192).max(1_000_000).default(120_000),
        fullFileMaxBytes: z.number().int().min(1_024).max(100_000).default(8_192),
        excerptLines: z.number().int().min(10).max(500).default(80),
        forwardDepth: z.number().int().min(0).max(5).default(2),
        reverseDepth: z.number().int().min(0).max(3).default(1),
        sensitiveGlobs: z.array(z.string()).default([]),
      })
      .strict()
      .default({}),
    sandbox: z
      .object({
        image: z.string().min(1).default("aegis-sandbox:node24"),
        networkDuringChecks: z.literal("none").default("none"),
        cpus: z.number().min(0.25).max(16).default(2),
        memoryMb: z.number().int().min(256).max(32_768).default(2_048),
        pidsLimit: z.number().int().min(16).max(4_096).default(256),
        timeoutSeconds: z.number().int().min(30).max(3_600).default(600),
      })
      .strict()
      .default({}),
    provider: z
      .object({
        name: z.enum(["openai", "fake", "scripted"]).default("openai"),
        model: z.string().min(1).default("gpt-5.6"),
        reasoningEffort: z.enum(["low", "medium", "high", "xhigh"]).default("medium"),
      })
      .strict()
      .default({}),
  })
  .strict();

export const defaultConfig: AegisConfig = configSchema.parse({
  version: 1,
  checks: [{ name: "test", command: "npm test", timeoutSeconds: 300 }],
  repair: {
    maxAttempts: 3,
    maxChangedFiles: 10,
    maxPatchBytes: 100_000,
    allowedGlobs: [
      "src/**",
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
    ],
    deniedGlobs: [
      ".github/**",
      ".env*",
      "**/*.lock",
      "package.json",
      "dist/**",
      "coverage/**",
      ".git/**",
    ],
  },
});

export async function loadConfig(
  repoPath: string,
  configPath = "aegis.config.json",
): Promise<AegisConfig> {
  try {
    const raw: unknown = JSON.parse(await readFile(path.resolve(repoPath, configPath), "utf8"));
    return configSchema.parse(raw);
  } catch (error) {
    if (error instanceof AegisError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new AegisError("CONFIG_INVALID", `Unable to load ${configPath}: ${message}`);
  }
}

export function serializeConfig(config: AegisConfig): string {
  return `${JSON.stringify(config, null, 2)}\n`;
}
