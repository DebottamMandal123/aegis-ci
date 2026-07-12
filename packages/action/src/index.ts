import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import * as core from "@actions/core";
import * as github from "@actions/github";
import {
  DockerSandboxRunner,
  FileRunStore,
  loadConfig,
  runRepair,
  type RepairRunResult,
} from "@aegis/core";
import { OpenAIProvider } from "@aegis/provider-openai";
import { FakeProvider } from "@aegis/testkit";
import { execa } from "execa";

export function validateWorkflowTrust(eventName: string, payload: Record<string, unknown>): void {
  if (eventName === "workflow_dispatch") return;
  if (eventName !== "workflow_run") {
    throw new Error(`Aegis does not run for the ${eventName || "unknown"} event`);
  }
  const workflowRun = payload.workflow_run as
    { head_repository?: { full_name?: string }; conclusion?: string } | undefined;
  const repository = payload.repository as { full_name?: string } | undefined;
  if (workflowRun?.conclusion !== "failure")
    throw new Error("Aegis workflow_run requires a failed source workflow");
  if (workflowRun.head_repository?.full_name !== repository?.full_name) {
    throw new Error("Automatic repair is disabled for fork-originated workflow runs");
  }
}

function targetSha(): string {
  if (github.context.eventName !== "workflow_run") return github.context.sha;
  const workflowRun = github.context.payload.workflow_run as { head_sha?: string } | undefined;
  if (!workflowRun?.head_sha || !/^[0-9a-f]{40}$/i.test(workflowRun.head_sha)) {
    throw new Error("Source workflow head SHA is unavailable or invalid");
  }
  return workflowRun.head_sha;
}

async function prepareCheckout(workspace: string, sha: string): Promise<void> {
  await execa("git", ["fetch", "--no-tags", "--depth=1", "origin", sha], { cwd: workspace });
  await execa("git", ["checkout", "--detach", sha], { cwd: workspace });
}

export async function prepareDraftBranch(
  result: RepairRunResult,
  workspace: string,
  sha: string,
  remote = "origin",
): Promise<string> {
  if (
    result.status !== "repaired" ||
    !result.patchPath ||
    result.changedFiles.length === 0 ||
    result.protectedFiles.length > 0 ||
    result.finalChecks.length === 0 ||
    result.finalChecks.some((check) => check.exitCode !== 0 || check.timedOut)
  ) {
    throw new Error("Only a validated source-only repair can create a branch");
  }
  const branch = `aegis/${sha.slice(0, 8)}-${result.runId.slice(-8)}`;
  const patch = await readFile(result.patchPath, "utf8");
  const patchCopy = path.join(process.env.RUNNER_TEMP ?? workspace, `${result.runId}.patch`);
  await writeFile(patchCopy, patch, { mode: 0o600 });
  await execa("git", ["checkout", "-b", branch], { cwd: workspace });
  await execa("git", ["apply", "--whitespace=error-all", patchCopy], { cwd: workspace });
  await execa("git", ["add", "--", ...result.changedFiles], { cwd: workspace });
  await execa(
    "git",
    [
      "-c",
      "user.name=aegis-ci[bot]",
      "-c",
      "user.email=41898282+github-actions[bot]@users.noreply.github.com",
      "commit",
      "-m",
      `fix: Aegis repair ${result.runId}`,
    ],
    { cwd: workspace },
  );
  await execa("git", ["push", "--set-upstream", remote, branch], { cwd: workspace });
  return branch;
}

export interface DraftPullRequestClient {
  rest: {
    pulls: {
      create(input: Record<string, unknown>): Promise<{ data: { html_url: string } }>;
    };
  };
}

export async function createDraftPullRequest(
  client: DraftPullRequestClient,
  result: RepairRunResult,
  repository: { owner: string; repo: string; base: string },
  branch: string,
  sha: string,
): Promise<string> {
  const response = await client.rest.pulls.create({
    owner: repository.owner,
    repo: repository.repo,
    head: branch,
    base: repository.base,
    draft: true,
    title: `fix: Aegis repair for ${sha.slice(0, 8)}`,
    body: [
      "## Automated Aegis repair",
      "",
      result.diagnosis ?? "Aegis generated a validated source-only repair.",
      "",
      `- Run: \`${result.runId}\``,
      `- Baseline SHA: \`${sha}\``,
      `- Changed files: ${result.changedFiles.map((file) => `\`${file}\``).join(", ")}`,
      `- Semantic attempts: ${Math.max(0, ...result.attempts.map((attempt) => attempt.semanticAttempt))}`,
      "",
      "### Validation checks",
      "",
      ...result.finalChecks.map(
        (check) => `- \`${check.name}\`: exit ${check.exitCode} in ${check.durationMs} ms`,
      ),
      "",
      "### Attempt audit",
      "",
      ...result.attempts.map(
        (attempt) => `- ${attempt.semanticAttempt}.${attempt.technicalRetry}: ${attempt.outcome}`,
      ),
      "",
      "### Limitations",
      "",
      "- Passing checks establish only the configured validation suite, not complete semantic correctness.",
      "- This PR is intentionally a draft and will never be merged automatically.",
    ].join("\n"),
  });
  return response.data.html_url;
}

async function publishDraft(result: RepairRunResult, token: string, sha: string): Promise<string> {
  if (result.status !== "repaired" || !result.patchPath) return "";
  const workspace = process.env.GITHUB_WORKSPACE;
  if (!workspace) throw new Error("GITHUB_WORKSPACE is unavailable");
  const repositoryPayload = github.context.payload.repository as
    { default_branch?: unknown } | undefined;
  const base =
    typeof repositoryPayload?.default_branch === "string"
      ? repositoryPayload.default_branch
      : "main";
  const branch = await prepareDraftBranch(result, workspace, sha);

  return createDraftPullRequest(
    github.getOctokit(token) as unknown as DraftPullRequestClient,
    result,
    { owner: github.context.repo.owner, repo: github.context.repo.repo, base },
    branch,
    sha,
  );
}

export async function run(): Promise<void> {
  try {
    validateWorkflowTrust(github.context.eventName, github.context.payload);
    const workspace = process.env.GITHUB_WORKSPACE ?? process.cwd();
    const sha = targetSha();
    await prepareCheckout(workspace, sha);
    const config = await loadConfig(workspace, core.getInput("config-path") || "aegis.config.json");
    const model = core.getInput("model") || config.provider.model;
    const maxAttempts = Number(core.getInput("max-attempts") || 3);
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 3) {
      throw new Error("max-attempts must be an integer from 1 to 3");
    }
    const key = core.getInput("openai-api-key");
    if (key) core.setSecret(key);
    const provider = key
      ? new OpenAIProvider({ apiKey: key, model, reasoningEffort: config.provider.reasoningEffort })
      : new FakeProvider();
    const runRoot = path.join(process.env.RUNNER_TEMP ?? workspace, "aegis", "runs");
    const result = await runRepair({
      repoPath: workspace,
      config: {
        ...config,
        repair: {
          ...config.repair,
          maxAttempts,
        },
        provider: { ...config.provider, model },
      },
      provider,
      runner: new DockerSandboxRunner(config.sandbox),
      runStore: new FileRunStore(runRoot),
      mode: "patch",
    });

    let pullRequestUrl = "";
    const mode = core.getInput("mode") || "report";
    if (mode !== "report" && mode !== "draft-pr") {
      throw new Error("mode must be report or draft-pr");
    }
    const token = core.getInput("github-token");
    if (mode === "draft-pr" && result.status === "repaired") {
      if (!token) throw new Error("github-token is required for draft-pr mode");
      core.setSecret(token);
      pullRequestUrl = await publishDraft(result, token, sha);
    }

    core.setOutput("status", result.status);
    core.setOutput("run-id", result.runId);
    core.setOutput("changed-files", JSON.stringify(result.changedFiles));
    core.setOutput("patch-path", result.patchPath ?? "");
    core.setOutput("report-path", result.reportPath);
    core.setOutput("pull-request-url", pullRequestUrl);
    await core.summary
      .addHeading(`Aegis: ${result.status}`)
      .addRaw(await readFile(result.reportPath, "utf8"))
      .write();
    if (result.status === "error") core.setFailed(result.error ?? "Aegis failed");
  } catch (error) {
    core.setFailed(error instanceof Error ? error.message : String(error));
  }
}

if (process.env.NODE_ENV !== "test") void run();
