import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { defaultConfig } from "./config.js";
import { validatePatchPolicy } from "./patch.js";

describe("patch path fuzzing", () => {
  it("never authorizes traversal paths", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 30 }), (suffix) => {
        const unsafe = `../${suffix.replaceAll("\n", "_")}`;
        const patch = `diff --git a/${unsafe} b/${unsafe}\n--- a/${unsafe}\n+++ b/${unsafe}\n@@ -1 +1 @@\n-a\n+b\n`;
        expect(validatePatchPolicy(patch, defaultConfig).valid).toBe(false);
      }),
      { numRuns: 100 },
    );
  });

  it("never authorizes Windows drives, absolute paths, or backslash traversal", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("C:\\outside\\", "D:/outside/", "/etc/", "..\\outside\\"),
        fc.string({ minLength: 1, maxLength: 20 }),
        (prefix, suffix) => {
          const unsafe = `${prefix}${suffix.replace(/[\r\n]/g, "_")}`;
          const patch = `diff --git a/${unsafe} b/${unsafe}\n--- a/${unsafe}\n+++ b/${unsafe}\n@@ -1 +1 @@\n-a\n+b\n`;
          expect(validatePatchPolicy(patch, defaultConfig).valid).toBe(false);
        },
      ),
      { numRuns: 100 },
    );
  });
});
