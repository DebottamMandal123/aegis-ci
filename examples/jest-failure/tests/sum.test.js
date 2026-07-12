const { sum } = require("../src/sum.js");

test("adds two values", () => {
  expect(sum(2, 3)).toBe(5);
});
