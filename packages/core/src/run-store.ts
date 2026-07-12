import { appendFile, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { AegisError } from "./errors.js";
import type {
  RepairAttempt,
  RepairRunResult,
  RunEvent,
  RunRecord,
  RunStore,
  StoredRun,
} from "./types.js";

async function atomicWrite(filePath: string, content: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${randomUUID()}.tmp`;
  await writeFile(temporary, content, { encoding: "utf8", mode: 0o600 });
  await rename(temporary, filePath);
}

async function readJson<T>(filePath: string): Promise<T> {
  return JSON.parse(await readFile(filePath, "utf8")) as T;
}

export class FileRunStore implements RunStore {
  readonly #root: string;

  public constructor(root: string) {
    this.#root = path.resolve(root);
  }

  public pathFor(runId: string): string {
    if (!/^[a-zA-Z0-9_-]{8,100}$/.test(runId)) {
      throw new AegisError("RUN_NOT_FOUND", "Invalid run ID");
    }
    return path.join(this.#root, runId);
  }

  public async create(record: RunRecord): Promise<void> {
    const directory = this.pathFor(record.id);
    await mkdir(path.join(directory, "logs"), { recursive: true });
    await mkdir(path.join(directory, "proposals"), { recursive: true });
    await atomicWrite(path.join(directory, "run.json"), `${JSON.stringify(record, null, 2)}\n`);
    await atomicWrite(path.join(directory, "events.jsonl"), "");
  }

  public async appendEvent(runId: string, event: RunEvent): Promise<void> {
    await appendFile(path.join(this.pathFor(runId), "events.jsonl"), `${JSON.stringify(event)}\n`, {
      encoding: "utf8",
    });
  }

  public async saveAttempt(runId: string, attempt: RepairAttempt): Promise<void> {
    const name = `${String(attempt.semanticAttempt).padStart(2, "0")}-${attempt.technicalRetry}.json`;
    await atomicWrite(
      path.join(this.pathFor(runId), "proposals", name),
      `${JSON.stringify(attempt, null, 2)}\n`,
    );
  }

  public async complete(runId: string, result: RepairRunResult): Promise<void> {
    await atomicWrite(
      path.join(this.pathFor(runId), "result.json"),
      `${JSON.stringify(result, null, 2)}\n`,
    );
    const recordPath = path.join(this.pathFor(runId), "run.json");
    const record = await readJson<RunRecord>(recordPath);
    await atomicWrite(
      recordPath,
      `${JSON.stringify({ ...record, status: result.status }, null, 2)}\n`,
    );
  }

  public async get(runId: string): Promise<StoredRun> {
    const directory = this.pathFor(runId);
    try {
      const record = await readJson<RunRecord>(path.join(directory, "run.json"));
      const rawEvents = await readFile(path.join(directory, "events.jsonl"), "utf8");
      const events = rawEvents
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => JSON.parse(line) as RunEvent);
      const proposalNames = await readdir(path.join(directory, "proposals"));
      const attempts = await Promise.all(
        proposalNames
          .filter((name) => name.endsWith(".json"))
          .sort()
          .map((name) => readJson<RepairAttempt>(path.join(directory, "proposals", name))),
      );
      let result: RepairRunResult | undefined;
      try {
        result = await readJson<RepairRunResult>(path.join(directory, "result.json"));
      } catch {
        result = undefined;
      }
      return { record, ...(result ? { result } : {}), events, attempts };
    } catch (error) {
      throw new AegisError("RUN_NOT_FOUND", `Run ${runId} was not found: ${String(error)}`);
    }
  }
}
