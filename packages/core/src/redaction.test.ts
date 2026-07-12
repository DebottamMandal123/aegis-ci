import { describe, expect, it } from "vitest";
import { isSensitivePath, redactText } from "./redaction.js";

describe("redaction", () => {
  it("redacts known and token-shaped secrets", () => {
    const token = `sk-${"a".repeat(24)}`;
    expect(redactText(`OPENAI_API_KEY=${token}\npassword=visible`, ["visible"])).not.toContain(
      token,
    );
    expect(redactText("a visible value", ["visible"])).toContain("[REDACTED]");
  });

  it("recognizes sensitive files", () => {
    expect(isSensitivePath("apps/api/.env.production")).toBe(true);
    expect(isSensitivePath("src/index.ts")).toBe(false);
  });

  it("redacts structured secret assignments without redacting ordinary suffixes", () => {
    expect(redactText("password=hunter2\nOPENAI_API_KEY=value")).toBe(
      "password=[REDACTED]\nOPENAI_API_KEY=[REDACTED]",
    );
    expect(redactText("monkey=banana")).toBe("monkey=banana");
  });
});
