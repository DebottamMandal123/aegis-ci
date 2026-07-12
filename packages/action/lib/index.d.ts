import { type RepairRunResult } from "@aegis/core";
export declare function validateWorkflowTrust(eventName: string, payload: Record<string, unknown>): void;
export declare function prepareDraftBranch(result: RepairRunResult, workspace: string, sha: string, remote?: string): Promise<string>;
export interface DraftPullRequestClient {
    rest: {
        pulls: {
            create(input: Record<string, unknown>): Promise<{
                data: {
                    html_url: string;
                };
            }>;
        };
    };
}
export declare function createDraftPullRequest(client: DraftPullRequestClient, result: RepairRunResult, repository: {
    owner: string;
    repo: string;
    base: string;
}, branch: string, sha: string): Promise<string>;
export declare function run(): Promise<void>;
//# sourceMappingURL=index.d.ts.map