export type AegisErrorCode =
  | "CONFIG_INVALID"
  | "PROJECT_UNSUPPORTED"
  | "INSTALL_FAILED"
  | "SANDBOX_FAILURE"
  | "PROVIDER_FAILURE"
  | "PATCH_SCHEMA_INVALID"
  | "PATCH_POLICY_REJECTED"
  | "PATCH_CONTEXT_MISMATCH"
  | "PATCH_APPLIED_CHECKS_FAILED"
  | "PATCH_REGRESSION"
  | "DIRTY_WORKTREE"
  | "RUN_NOT_FOUND";

export class AegisError extends Error {
  public readonly code: AegisErrorCode;
  public readonly details: Record<string, unknown> | undefined;

  public constructor(code: AegisErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "AegisError";
    this.code = code;
    this.details = details;
  }
}
