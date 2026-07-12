import type {
  CheckResult,
  ModelProvider,
  ModelResponse,
  RepairContext,
  SandboxRunOptions,
  SandboxRunner,
} from "@aegis/core";

export type RepairResolver = (context: RepairContext) => ModelResponse | Promise<ModelResponse>;

export class FakeProvider implements ModelProvider {
  public readonly name = "fake";
  readonly #resolver: RepairResolver;
  public readonly calls: RepairContext[] = [];

  public constructor(
    resolver: RepairResolver = () => ({
      type: "cannot_repair",
      reason: "No deterministic repair was registered for this fixture.",
      recommendedAction: "Provide a fixture resolver or use the OpenAI provider.",
    }),
  ) {
    this.#resolver = resolver;
  }

  public async proposeRepair(context: RepairContext): Promise<ModelResponse> {
    this.calls.push(structuredClone(context));
    return await this.#resolver(context);
  }
}

export interface ScriptedProviderFailure {
  type: "provider_failure";
  message: string;
}

export type ScriptedProviderStep = ModelResponse | ScriptedProviderFailure;

export class ScriptedProvider implements ModelProvider {
  public readonly name = "scripted";
  readonly #responses: ScriptedProviderStep[];
  #index = 0;
  public readonly calls: RepairContext[] = [];

  public constructor(responses: ScriptedProviderStep[]) {
    if (responses.length === 0) throw new Error("ScriptedProvider requires at least one response");
    this.#responses = structuredClone(responses);
  }

  public proposeRepair(context: RepairContext): Promise<ModelResponse> {
    this.calls.push(structuredClone(context));
    const response = this.#responses[Math.min(this.#index, this.#responses.length - 1)];
    this.#index += 1;
    if (!response) throw new Error("ScriptedProvider has no response");
    if (response.type === "provider_failure") return Promise.reject(new Error(response.message));
    return Promise.resolve(structuredClone(response));
  }
}

type QueuedResult = Omit<CheckResult, "name" | "locations">;

export class QueueSandboxRunner implements SandboxRunner {
  public readonly name = "queue-test-runner";
  readonly #results: QueuedResult[];
  public readonly calls: SandboxRunOptions[] = [];

  public constructor(results: QueuedResult[]) {
    this.#results = structuredClone(results);
  }

  public run(options: SandboxRunOptions): Promise<QueuedResult> {
    this.calls.push(structuredClone(options));
    const result = this.#results.shift();
    if (!result) throw new Error("QueueSandboxRunner has no result queued");
    return Promise.resolve(result);
  }
}
