import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execa } from "execa";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDraftPullRequest, prepareDraftBranch, validateWorkflowTrust } from "./index.js";
const roots = [];
afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
function repairResult(patchPath) {
    return {
        schemaVersion: 1,
        runId: "run_12345678",
        status: "repaired",
        baselineChecks: [],
        finalChecks: [
            {
                name: "test",
                command: "npm test",
                exitCode: 0,
                durationMs: 1,
                stdout: "",
                stderr: "",
                timedOut: false,
                locations: [],
            },
        ],
        attempts: [
            {
                semanticAttempt: 1,
                technicalRetry: 0,
                providerResponse: {
                    type: "cannot_repair",
                    reason: "fixture metadata",
                    recommendedAction: "none",
                },
                outcome: "all checks pass",
                createdAt: "now",
            },
        ],
        changedFiles: ["src/value.ts"],
        protectedFiles: [],
        integrityFindings: [],
        patchPath,
        reportPath: "report.md",
        diagnosis: "Correct the value.",
        completedAt: "now",
    };
}
describe("GitHub workflow trust gate", () => {
    it("accepts a failed same-repository workflow", () => {
        expect(validateWorkflowTrust("workflow_run", {
            repository: { full_name: "owner/repo" },
            workflow_run: { conclusion: "failure", head_repository: { full_name: "owner/repo" } },
        })).toBeUndefined();
    });
    it("rejects fork-originated workflow runs", () => {
        expect(() => validateWorkflowTrust("workflow_run", {
            repository: { full_name: "owner/repo" },
            workflow_run: { conclusion: "failure", head_repository: { full_name: "fork/repo" } },
        })).toThrow("fork-originated");
    });
    it("accepts manual dispatch", () => {
        expect(validateWorkflowTrust("workflow_dispatch", {})).toBeUndefined();
    });
    it.each(["pull_request", "pull_request_target", "push"])("rejects the %s event", (event) => {
        expect(() => validateWorkflowTrust(event, {})).toThrow("does not run");
    });
    it("rejects a workflow run that did not fail", () => {
        expect(() => validateWorkflowTrust("workflow_run", {
            repository: { full_name: "owner/repo" },
            workflow_run: { conclusion: "success", head_repository: { full_name: "owner/repo" } },
        })).toThrow("requires a failed");
    });
    it("creates and pushes a repair branch to a real local Git remote", async () => {
        const root = await mkdtemp(path.join(os.tmpdir(), "aegis-action-"));
        roots.push(root);
        const seed = path.join(root, "seed");
        const remote = path.join(root, "remote.git");
        const workspace = path.join(root, "workspace");
        await mkdir(path.join(seed, "src"), { recursive: true });
        await writeFile(path.join(seed, "src", "value.ts"), "export const value = 1;\n");
        await execa("git", ["init", "-b", "main"], { cwd: seed });
        await execa("git", ["add", "."], { cwd: seed });
        await execa("git", ["-c", "user.name=fixture", "-c", "user.email=fixture@example.com", "commit", "-m", "seed"], { cwd: seed });
        await execa("git", ["init", "--bare", remote]);
        await execa("git", ["remote", "add", "origin", remote], { cwd: seed });
        await execa("git", ["push", "-u", "origin", "main"], { cwd: seed });
        await execa("git", ["clone", "--branch", "main", remote, workspace]);
        const sha = (await execa("git", ["rev-parse", "HEAD"], { cwd: workspace })).stdout;
        const patchPath = path.join(root, "repair.patch");
        await writeFile(patchPath, [
            "diff --git a/src/value.ts b/src/value.ts",
            "--- a/src/value.ts",
            "+++ b/src/value.ts",
            "@@ -1 +1 @@",
            "-export const value = 1;",
            "+export const value = 2;",
            "",
        ].join("\n"));
        const result = repairResult(patchPath);
        const branch = await prepareDraftBranch(result, workspace, sha);
        const published = await execa("git", ["--git-dir", remote, "show", `refs/heads/${branch}:src/value.ts`], { cwd: root });
        expect(published.stdout).toContain("value = 2");
    }, 30_000);
    it("sends a draft-only pull request through the mocked API boundary", async () => {
        const create = vi
            .fn()
            .mockResolvedValue({ data: { html_url: "https://example.test/pr/1" } });
        const result = repairResult("repair.patch");
        await expect(createDraftPullRequest({ rest: { pulls: { create } } }, result, { owner: "owner", repo: "repo", base: "main" }, "aegis/abcdef12-12345678", "abcdef1234567890")).resolves.toBe("https://example.test/pr/1");
        const request = create.mock.calls[0]?.[0];
        expect(request).toMatchObject({
            draft: true,
            base: "main",
            head: "aegis/abcdef12-12345678",
        });
        if (typeof request?.body !== "string")
            throw new Error("Draft PR body was not a string");
        expect(request.body).toContain("### Limitations");
    });
    it("refuses a forged repaired result containing protected files", async () => {
        const result = repairResult("repair.patch");
        result.protectedFiles = ["tests/value.test.ts"];
        await expect(prepareDraftBranch(result, process.cwd(), "a".repeat(40))).rejects.toThrow("validated source-only");
    });
});
//# sourceMappingURL=index.test.js.map