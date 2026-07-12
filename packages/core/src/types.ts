import type { AegisErrorCode } from "./errors.js";

export type RunStatus = "running" | "passed" | "repaired" | "unrepaired" | "report-only" | "error";

export type FailureKind = "typescript" | "eslint" | "jest" | "vitest" | "node-test" | "unknown";

export interface CheckDefinition {
  name: string;
  command: string;
  timeoutSeconds: number;
}

export interface FailureLocation {
  path: string;
  line?: number;
  column?: number;
  symbol?: string;
  message: string;
  source: "diagnostic" | "stack";
}

export interface CheckResult {
  name: string;
  command: string;
  exitCode: number;
  durationMs: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  failureKind?: FailureKind;
  locations: FailureLocation[];
}

export interface ContextFile {
  path: string;
  content: string;
  reason: string;
  rank: number;
  contentHash: string;
  truncated: boolean;
}

export interface RepairContext {
  baselineSha: string;
  attempt: number;
  checks: CheckResult[];
  files: ContextFile[];
  previousPatch?: string;
  validationFailure?: string;
  instruction: string;
}

export interface ContextRequest {
  type: "context_request";
  paths: string[];
  symbols: string[];
  justification: string;
}

export interface PatchProposal {
  type: "patch_proposal";
  diagnosis: string;
  patch: string;
  changedFiles: string[];
  verificationRationale: string;
}

export interface CannotRepair {
  type: "cannot_repair";
  reason: string;
  recommendedAction: string;
}

export type ModelResponse = ContextRequest | PatchProposal | CannotRepair;

export interface ModelProvider {
  readonly name: string;
  proposeRepair(context: RepairContext): Promise<ModelResponse>;
}

export interface SandboxRunOptions {
  cwd: string;
  command: string;
  timeoutSeconds: number;
  network: "none" | "bootstrap";
  environment?: Record<string, string>;
}

export interface SandboxRunner {
  readonly name: string;
  run(options: SandboxRunOptions): Promise<Omit<CheckResult, "name" | "locations">>;
}

export interface PatchPolicyResult {
  valid: boolean;
  errorCode?: "PATCH_SCHEMA_INVALID" | "PATCH_POLICY_REJECTED";
  changedFiles: string[];
  protectedFiles: string[];
  violations: string[];
}

export interface TestIntegrityFinding {
  path: string;
  kind:
    | "removed-assertion"
    | "skipped-test"
    | "focused-test"
    | "todo-test"
    | "snapshot-change"
    | "removed-test"
    | "reduced-test-count"
    | "weakened-matcher"
    | "protected-file-change";
  detail: string;
}

export interface RepairAttempt {
  semanticAttempt: number;
  technicalRetry: number;
  providerResponse: ModelResponse;
  policy?: PatchPolicyResult;
  integrityFindings?: TestIntegrityFinding[];
  checks?: CheckResult[];
  outcome: string;
  createdAt: string;
}

export interface RunRecord {
  schemaVersion: 1;
  id: string;
  repoPath: string;
  baselineSha: string;
  startedAt: string;
  status: RunStatus;
  provider: string;
}

export interface RunEvent {
  timestamp: string;
  type: string;
  message: string;
  data?: Record<string, unknown>;
}

export interface RepairRunResult {
  schemaVersion: 1;
  runId: string;
  status: Exclude<RunStatus, "running">;
  baselineChecks: CheckResult[];
  finalChecks: CheckResult[];
  attempts: RepairAttempt[];
  changedFiles: string[];
  protectedFiles: string[];
  integrityFindings: TestIntegrityFinding[];
  patchPath?: string;
  reportPath: string;
  diagnosis?: string;
  error?: string;
  errorCode?: AegisErrorCode;
  completedAt: string;
}

export interface StoredRun {
  record: RunRecord;
  result?: RepairRunResult;
  events: RunEvent[];
  attempts: RepairAttempt[];
}

export interface RunStore {
  create(record: RunRecord): Promise<void>;
  appendEvent(runId: string, event: RunEvent): Promise<void>;
  saveAttempt(runId: string, attempt: RepairAttempt): Promise<void>;
  complete(runId: string, result: RepairRunResult): Promise<void>;
  get(runId: string): Promise<StoredRun>;
  pathFor(runId: string): string;
}

export interface RepairRequest {
  repoPath: string;
  provider: ModelProvider;
  runner: SandboxRunner;
  runStore: RunStore;
  mode: "patch" | "apply";
  config: AegisConfig;
}

export interface AegisConfig {
  version: 1;
  checks: CheckDefinition[];
  repair: {
    maxAttempts: number;
    maxChangedFiles: number;
    maxPatchBytes: number;
    allowedGlobs: string[];
    deniedGlobs: string[];
  };
  context: {
    maxFiles: number;
    maxBytes: number;
    fullFileMaxBytes: number;
    excerptLines: number;
    forwardDepth: number;
    reverseDepth: number;
    sensitiveGlobs: string[];
  };
  sandbox: {
    image: string;
    networkDuringChecks: "none";
    cpus: number;
    memoryMb: number;
    pidsLimit: number;
    timeoutSeconds: number;
  };
  provider: {
    name: "openai" | "fake" | "scripted";
    model: string;
    reasoningEffort: "low" | "medium" | "high" | "xhigh";
  };
}
