import process from "node:process";
import { OpenAIProvider } from "../packages/provider-openai/dist/index.js";

const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) throw new Error("OPENAI_API_KEY is required for the opt-in live provider test");

const provider = new OpenAIProvider({ apiKey, model: process.env.AEGIS_MODEL ?? "gpt-5.6" });
const response = await provider.proposeRepair({
  baselineSha: "live-provider-contract",
  attempt: 1,
  checks: [],
  files: [],
  instruction:
    "There is no repository failure to repair. Return cannot_repair with a concise reason.",
});
process.stdout.write(`Live OpenAI provider response: ${response.type}\n`);
