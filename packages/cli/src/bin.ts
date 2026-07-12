#!/usr/bin/env node
import { createProgram } from "./index.js";

createProgram()
  .parseAsync(process.argv)
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Aegis error: ${message}\n`);
    process.exitCode = /config|unsupported|package manager/i.test(message) ? 3 : 4;
  });
