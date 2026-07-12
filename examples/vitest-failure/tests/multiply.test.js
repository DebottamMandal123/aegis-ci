import { describe, expect, it } from "vitest";
import { multiply } from "../src/multiply.js";

describe("multiply", () => {
  it("multiplies two values", () => {
    expect(multiply(3, 4)).toBe(12);
  });
});
