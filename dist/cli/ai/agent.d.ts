import { type ProviderConfig } from "./provider.js";
import { type Approver } from "./tools.js";
export interface AgentOptions {
    provider: ProviderConfig;
    project: string;
    scenePath: string;
    approve: Approver;
    maxSteps?: number;
    fetchImpl?: typeof fetch;
}
export interface AgentRun {
    done: boolean;
    summary: string;
    steps: number;
    changed: string[];
}
export declare function parseAction(text: string): {
    tool: string;
    input: unknown;
} | {
    done: string;
};
export declare function runAgent(goal: string, opts: AgentOptions): Promise<AgentRun>;
