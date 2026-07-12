import path from "node:path";
import { describe, expect, it } from "vitest";
import { defaultConfig } from "./config.js";
import { dockerRunArguments } from "./sandbox.js";

const options = {
  cwd: path.resolve("fixture"),
  command: "pnpm test",
  timeoutSeconds: 30,
  network: "none" as const,
  environment: {
    CI: "true",
    NODE_ENV: "test",
    OPENAI_API_KEY: "must-not-cross-boundary",
    GITHUB_TOKEN: "must-not-cross-boundary",
  },
};

describe("Docker sandbox arguments", () => {
  it("enforces isolation and strips credentials", () => {
    const args = dockerRunArguments(defaultConfig.sandbox, options, { uid: 0, gid: 0 });
    expect(args).toEqual(
      expect.arrayContaining([
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--read-only",
        "--network",
        "none",
        "10001:10001",
      ]),
    );
    expect(args.join(" ")).not.toContain("must-not-cross-boundary");
    expect(args.join(" ")).not.toContain("OPENAI_API_KEY");
    expect(args.join(" ")).not.toContain("GITHUB_TOKEN");
  });

  it("allows network only for dependency bootstrap", () => {
    const args = dockerRunArguments(
      defaultConfig.sandbox,
      { ...options, network: "bootstrap" },
      { uid: 1000, gid: 1000 },
    );
    const networkIndex = args.indexOf("--network");
    expect(args[networkIndex + 1]).toBe("bridge");
  });
});
