// AI Agent Loop — connects planning, tool selection, execution, result inspection, and repair
// into one controlled agent loop with retries, verification, and error recovery.
//
// Authoritative tool interface: desktop-electron/backend/canonical-tool-registry.js
// Used by: Electron AI backend, Editor AI, CLI agent, MCP server

import type { ToolRegistry, ToolDef, ToolCtx, SceneDoc, CallResult, Client, Scope, ToolPlan, AuditEntry } from "./registry.js";
import { ToolRegistry as ToolRegistryClass } from "./registry.js";
import { router, createSession, executeStep, verifyExecution, shouldContinue, approveStep, getSessionState } from "../../../desktop-electron/backend/ai-tool-router.js";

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
      autoApprove: false // Agent does NOT auto-approve its own write steps; approval required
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

    // Build initial plan from task with argument filling
    const plan = await this.buildPlanWithArgs(task);
    
    // Execute the plan
    return await this.executePlan(sessionId, plan);
  }

  /**
   * Build an execution plan with filled tool arguments based on the task.
   * Uses the router's buildPlan for tool selection, then fills arguments
   * using the tool schemas and task context.
   */
  private async buildPlanWithArgs(task: string): Promise<{ task: string; plan: Array<{ step: number; tool: string; reason: string; args: Record<string, unknown> }> }> {
    const basePlan = router.buildPlan(task);
    
    // Fill in arguments for each step based on tool schemas and task
    const filledPlan = await Promise.all(basePlan.plan.map(async (p, i) => {
      const tool = this.registry.def(p.tool);
      let args: Record<string, unknown> = {};
      
      if (tool) {
        const schema = tool.input_schema as any;
        if (schema && schema.properties) {
          // Fill arguments based on tool type and task context
          args = this.fillToolArgs(tool.name, task, schema);
        }
      }
      
      return {
        step: i + 1,
        tool: p.tool,
        reason: p.reason,
        args
      };
    }));

    return { task: basePlan.task, plan: filledPlan };
  }

  /**
   * Fill tool arguments based on tool name, task context, and schema.
   * This is a basic heuristic - in production, a model would generate these.
   */
  private fillToolArgs(toolName: string, task: string, schema: any): Record<string, unknown> {
    const lower = task.toLowerCase();
    const args: Record<string, unknown> = {};
    const props = schema.properties || {};
    const required = schema.required || [];

    // Extract common parameters from task
    const positionMatch = task.match(/position[:\s]*\[?(-?\d+\.?\d*)\s*,\s*(-?\d+\.?\d*)\s*,\s*(-?\d+\.?\d*)\]?/i);
    const position = positionMatch ? [parseFloat(positionMatch[1]), parseFloat(positionMatch[2]), parseFloat(positionMatch[3])] : [0, 0, 0];
    
    const nameMatch = task.match(/(?:create|name)[:\s]*["']?([a-zA-Z0-9_\-]+)["']?/i);
    const entityName = nameMatch ? nameMatch[1] : "entity";

    switch (toolName) {
      case "inspect_project":
        // No required args
        break;
        
      case "create_entity":
        if ("name" in props) args.name = entityName;
        if ("type" in props) args.type = "object";
        if ("position" in props && !("name" in props)) args.position = position;
        break;
        
      case "set_transform":
        if ("id" in props) args.id = 1; // Will be filled from previous step result
        if ("position" in props) args.position = position;
        if ("rotation" in props) args.rotation = [0, 0, 0, 1];
        if ("scale" in props) args.scale = [1, 1, 1];
        break;
        
      case "set_component":
        if ("entity_id" in props) args.entity_id = 1;
        if ("component" in props) {
          if (lower.includes("character") || lower.includes("player") || lower.includes("hero")) {
            args.component = "character";
            args.config = { radius: 0.4, halfHeight: 0.9, moveSpeed: 4, jumpSpeed: 6 };
          } else if (lower.includes("enemy") || lower.includes("monster")) {
            args.component = "enemy";
            args.config = { radius: 0.4, halfHeight: 0.9, patrolRadius: 6, damage: 10 };
          } else if (lower.includes("terrain") || lower.includes("ground")) {
            args.component = "terrain";
            args.config = { size: [100, 100], resolution: 65, height: 10 };
          } else if (lower.includes("light") || lower.includes("torch")) {
            args.component = "light";
            args.config = { type: "point", color: [1, 0.9, 0.8], intensity: 2.0, range: 10 };
          } else {
            args.component = "mesh";
            args.config = { path: "models/cube.glb" };
          }
        }
        break;
        
      case "add_terrain":
        if ("size" in props) args.size = [100, 100];
        if ("resolution" in props) args.resolution = 65;
        if ("height" in props) args.height = 10;
        break;
        
      case "save_scene":
        if ("scene" in props) args.scene = "scenes/main.scene.json";
        break;
        
      case "run_build":
        if ("target" in props) args.target = "browser";
        break;
        
      case "generate_3d_model":
        if ("prompt" in props) args.prompt = task;
        if ("output_dir" in props) args.output_dir = "assets/generated";
        break;
        
      case "generate_texture":
        if ("prompt" in props) args.prompt = task;
        if ("output_dir" in props) args.output_dir = "assets/generated";
        break;
        
      case "create_game_from_story":
        if ("story" in props) args.story = task;
        if ("output_dir" in props) args.output_dir = "projects/generated";
        break;
        
      case "inspect_scene":
        if ("scene" in props) args.scene = "scenes/main.scene.json";
        break;
        
      case "get_diagnostics":
        // No required args
        break;
        
      default:
        // For unknown tools, fill required fields with defaults
        for (const req of required) {
          if (req in props) {
            const propType = props[req].type;
            switch (propType) {
              case "string":
                args[req] = "";
                break;
              case "number":
                args[req] = 0;
                break;
              case "boolean":
                args[req] = false;
                break;
              case "array":
                args[req] = [];
                break;
              case "object":
                args[req] = {};
                break;
            }
          }
        }
        break;
    }

    return args;
  }

  /**
   * Execute a plan step by step with retries and verification
   */
  private async executePlan(sessionId: string, plan: { task: string; plan: Array<{ step: number; tool: string; reason: string; args: Record<string, unknown> }> }): Promise<AgentResult> {
    const context = this.context!;
    const steps = plan.plan.map((p, i) => ({
      stepNumber: i + 1,
      tool: p.tool,
      args: p.args,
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

      // If this step created an entity, update subsequent steps with the entity ID
      if (step.tool === "create_entity" && step.result && step.result.id) {
        const entityId = step.result.id;
        // Update subsequent steps that reference this entity
        for (let j = i + 1; j < steps.length; j++) {
          if (steps[j].args.entity_id === 1 || steps[j].args.id === 1) {
            steps[j].args.entity_id = entityId;
            steps[j].args.id = entityId;
          }
        }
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
      }
    }
    context.status = "completed";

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
        const result = await router.executeStep(this.context!.sessionId, step.tool, step.args, false);
        
        if (result.status === "completed") {
          step.status = "completed";
          step.result = result.result;
          step.completedAt = Date.now();
          return { success: true };
        } else if (result.status === "pending_approval") {
          // For agent-initiated steps, we don't auto-approve write tools
          // Read-only tools can be auto-approved
          const tool = this.registry.def(step.tool);
          if (tool && tool.kind === "read" && this.config.autoApproveReadOnly) {
            const approved = await router.approveStep(this.context!.sessionId, step.stepNumber);
            if (!approved.ok) {
              throw new Error(`Approval failed: ${approved.message}`);
            }
            // Re-execute after approval
            continue;
          } else {
            throw new Error(`Tool "${step.tool}" requires user approval`);
          }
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
  
  const result = await agent.start(task, projectRoot);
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