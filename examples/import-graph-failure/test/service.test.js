import assert from "node:assert/strict";
import test from "node:test";
import { createSlug } from "../src/service.js";

test("creates a normalized slug", () => {
  assert.equal(createSlug(" Hello World "), "hello-world");
});
