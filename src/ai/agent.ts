// AI Agent Loop — connects planning, tool selection, execution, result inspection, and repair
// into one controlled agent loop with retries, verification, and error recovery.
//
// Authoritative tool interface: desktop-electron/backend/canonical-tool-registry.js
// Used by: Electron AI backend, Editor AI, CLI agent, MCP server

import type { ToolRegistry, ToolDef, ToolCtx, SceneDoc, CallResult, Client, Scope, ToolPlan, AuditEntry } from "./registry.js";
import { ToolRegistry as ToolRegistryClass } from "./registry.js";
import { router, createSession, executeStep, verifyExecution, shouldContinue, approveStep, getSessionState } from "../../desktop-electron/backend/ai-tool-router.js";

export interface AgentConfig {
  maxRetries: number;
  retryDelayMs: number;
  maxStepsPerSession: number;
  stepTimeoutMs: number;
  verifyAfterEachStep: boolean;
  autoApproveReadOnly: boolean;
}

export interface AgentContext {
  sessionId: string;
  projectRoot: string;
  client: Client;
  registry: ToolRegistry;
  steps: AgentStep[];
  currentStep: number;
  status: "running" | "completed" | "failed" | "cancelled";
  errors: AgentError[];
}

export interface AgentStep {
  stepNumber: number;
  tool: string;
  args: Record<string, unknown>;
  status: "pending" | "running" | "completed" | "failed" | "retrying";
  attempts: number;
  result?: any;
  error?: string;
  startedAt: number;
  completedAt?: number;
  label: string;
}

export interface AgentError {
  step: number;
  tool: string;
  error: string;
  timestamp: number;
  recovered: boolean;
}

export interface AgentResult {
  success: boolean;
  steps: AgentStep[];
  finalState?: any;
  errors: AgentError[];
  verification?: {
    passed: boolean;
    details: string[];
  };
}

export interface AgentConfig {
  maxRetries: number;
  retryDelayMs: number;
  maxStepsPerSession: number;
  stepTimeoutMs: number;
  verifyAfterEachStep: boolean;
  autoApproveReadOnly: boolean;
}

/**
 * Main Agent class that orchestrates the AI agent loop
 */
export class Agent {
  private config: AgentConfig;
  private context: AgentContext | null = null;
  private registry: ToolRegistry;
  private client: Client;

  constructor(registry: ToolRegistry, config?: Partial<AgentConfig>) {
    this.registry = registry;
    this.client = {
      id: "agent",
      scopes: ["read", "write"],
      autoApprove: true // Agent auto-approves its own steps
    };
    this.config = {
      maxRetries: 3,
      retryDelayMs: 1000,
      maxStepsPerSession: 20,
      stepTimeoutMs: 30000,
      verifyAfterEachStep: true,
      autoApproveReadOnly: true,
      ...config
    };
  }

  /**
   * Create a new agent session with a task
   */
  async start(task: string, projectRoot: string): Promise<AgentResult> {
    // Create session
    const sessionId = router.createSession(projectRoot);
    this.context = {
      sessionId,
      projectRoot,
      client: this.client,
      registry: this.registry,
      steps: [],
      currentStep: 0,
      status: "running",
      errors: []
    };

    // Build initial plan from task
    const plan = router.buildPlan(task);
    
    // Execute the plan
    return await this.executePlan(sessionId, plan);
  }

  /**
   * Execute a plan step by step with retries and verification
   */
  private async executePlan(sessionId: string, plan: { task: string; plan: Array<{ step: number; tool: string; reason: string }> }): Promise<AgentResult> {
    const context = this.context!;
    const steps = plan.plan.map((p, i) => ({
      stepNumber: i + 1,
      tool: p.tool,
      args: {}, // Will be filled by the planner
      status: "pending" as const,
      attempts: 0,
      startedAt: Date.now(),
      label: `Step ${i + 1}: ${p.tool} - ${p.reason}`
    }));

    context.steps = steps;
    context.status = "running";

    for (let i = 0; i < steps.length; i++) {
      context.currentStep = i;
      const step = steps[i];
      
      // Execute step with retries
      const stepResult = await this.executeStepWithRetry(step, context);
      
      if (!stepResult.success) {
        // Step failed after all retries
        context.status = "failed";
        context.errors.push({
          step: step.stepNumber,
          tool: step.tool,
          error: stepResult.error || "Unknown error",
          timestamp: Date.now(),
          recovered: false
        });
        break;
      }

      // Verify step if enabled
      if (this.config.verifyAfterEachStep) {
        const verification = await this.verifyStep(step, context);
        if (!verification.passed) {
          // Attempt to recover
          const recovered = await this.attemptRecovery(step, context, verification);
          if (!recovered) {
            context.status = "failed";
            context.errors.push({
              step: step.stepNumber,
              tool: step.tool,
              error: `Verification failed: ${verification.details}`,
              timestamp: Date.now(),
              recovered: false
            });
            break;
          }
        }
      context.status = "completed";
    }

    // Final verification
    const finalVerification = await this.finalVerification();

    return {
      success: context.status === "completed",
      steps: context.steps,
      errors: context.errors,
      verification: finalVerification
    };
  }

  /**
   * Execute a single step with retries
   */
  private async executeStepWithRetry(step: AgentStep, context: AgentContext): Promise<{ success: boolean; error?: string }> {
    while (step.attempts < this.config.maxRetries) {
      step.status = "running";
      step.attempts++;
      step.startedAt = Date.now();

      try {
        // Execute the step
        const result = await router.executeStep(this.context!.sessionId, step.tool, step.args, true);
        
        if (result.status === "completed") {
          step.status = "completed";
          step.result = result.result;
          step.completedAt = Date.now();
          return { success: true };
        } else if (result.status === "pending_approval") {
          // Auto-approve for agent
          const approved = await router.approveStep(this.context!.sessionId, step.stepNumber);
          if (!approved.ok) {
            throw new Error(`Approval failed: ${approved.message}`);
          }
          // Re-execute after approval
          continue;
        } else {
          throw new Error(result.error || "Step failed");
        }
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error);
        step.error = errorMsg;
        
        if (step.attempts >= this.config.maxRetries) {
          step.status = "failed";
          return { success: false, error: errorMsg };
        }
        
        // Wait before retry with exponential backoff
        await new Promise(resolve => setTimeout(resolve, this.config.retryDelayMs * step.attempts));
      }
    }
    
    return { success: false, error: step.error || "Max retries exceeded" };
  }

  /**
   * Verify a step's result
   */
  private async verifyStep(step: AgentStep, context: AgentContext): Promise<{ passed: boolean; details: string[] }> {
    const details: string[] = [];
    
    try {
      // Verify the step's tool execution
      const verification = await router.verifyExecution(this.context!.sessionId, []);
      
      if (!verification.verified) {
        details.push(...(verification.errors || ["Verification failed"]));
        return { passed: false, details };
      }
      
      // Check for warnings
      if (verification.warnings && verification.warnings.length > 0) {
        details.push(...verification.warnings.map(w => `Warning: ${w}`));
      }
      
      return { passed: true, details: ["Step verified successfully"] };
    } catch (error) {
      return { passed: false, details: [`Verification error: ${error}`] };
    }
  }

  /**
   * Attempt to recover from a failed verification
   */
  private async attemptRecovery(step: AgentStep, context: AgentContext, verification: { passed: boolean; details: string[] }): Promise<boolean> {
    // Try to re-execute the step
    if (step.attempts < this.config.maxRetries) {
      return await this.executeStepWithRetry(step, context);
    }
    return false;
  }

  /**
   * Final verification after all steps complete
   */
  private async finalVerification(): Promise<{ passed: boolean; details: string[] }> {
    try {
      const verification = await router.verifyExecution(this.context!.sessionId);
      
      if (verification.verified) {
        return { passed: true, details: ["All steps verified successfully"] };
      } else {
        return { passed: false, details: verification.errors || ["Final verification failed"] };
      }
    } catch (error) {
      return { passed: false, details: [`Final verification error: ${error}`] };
    }
  }

  /**
   * Cancel the current session
   */
  cancel(): void {
    if (this.context) {
      this.context.status = "cancelled";
    }
  }

  /**
   * Get current session state
   */
  getState() {
    return this.context ? router.getSessionState(this.context.sessionId) : null;
  }
}

/**
 * High-level agent functions for common workflows
 */
export async function createGameFromStory(registry: ToolRegistry, story: string, projectRoot: string): Promise<{ success: boolean; project?: string; error?: string }> {
  const agent = new Agent(registry);
  
  const task = `Create a complete playable game from this story: "${story}". 
  The game must include:
  1. A proper scene with ground, player character, and camera
  2. Working player controls (movement, camera)
  3. Physics (ground collision, character controller)
  4. At least one enemy with basic AI
  5. Working camera that follows the player
  6. Proper lighting and environment
  7. Exportable build that runs in browser
  
  Verify the game runs by:
  1. Building the project
  2. Running runtime tests
  3. Verifying the scene loads without errors
  4. Checking that the player can move and camera follows`;
  
  const result = await new Agent({}).start(task, ".");
  return { success: result.success, error: result.errors.map(e => e.error).join("; ") };
}

export async function generateAsset(registry: ToolRegistry, type: "model" | "texture", prompt: string, outputPath: string): Promise<{ success: boolean; asset?: string; error?: string }> {
  // This would use the AI generation tools through the registry
  // Implementation depends on the specific asset generation tools
  return { success: false, error: "Not implemented yet" };
}

/**
 * Repair loop - attempts to fix issues found during verification
 */
export async function repairLoop(
  registry: ToolRegistry,
  client: Client,
  verify: (ctx: any) => Promise<{ ok: boolean; errors?: string[]; diagnostics?: unknown[] }>,
  propose: (issues: any[], ctx: any) => Promise<any[]>,
  options: { maxRounds?: number; rollbackOnFailure?: boolean } = {}
) {
  const maxRounds = options.maxRounds ?? 3;
  const rollbackOnFailure = options.rollbackOnFailure !== false;
  const applied: { tool: string; round: number }[] = [];
  const history: any[] = [];
  let issues: any[] = [];
  let error: string | undefined;
  let declined = false;
  let round = 0;

  const rollback = async (): Promise<number> => {
    if (options.rollbackOnFailure === false) return 0;
    let count = 0;
    for (let i = applied.length - 1; i >= 0; i--) {
      if (!isSceneWrite(registry, applied[i]!.tool)) continue;
      const undone = await registry.undo(client);
      if (undone.ok) count++;
      else break;
    }
    return count;
  };

  // This is a placeholder - the actual implementation would use the registry's
  // diagnoseFailures and propose functions
  return { ok: false, rounds: 0, issues: [], applied: [], rolledBack: 0, version: 0 };
}

// Helper function - needs to be imported from registry
function isSceneWrite(registry: ToolRegistry, toolName: string): boolean {
  const tool = registry.def(toolName);
  return !!tool && tool.kind === "write" && tool.sceneChange !== false;
}

export { Agent, AgentConfig, AgentContext, AgentStep, AgentError, AgentResult };