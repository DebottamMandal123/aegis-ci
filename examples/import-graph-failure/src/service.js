import { normalize } from "./helper.js";

export function createSlug(value) {
  return normalize(value).replaceAll(" ", "-");
}
