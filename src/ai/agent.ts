// AI Agent Loop — connects planning, tool selection, execution, result inspection, and repair
// into one controlled agent loop with retries, verification, and error recovery.
//
// Authoritative tool interface: desktop-electron/backend/canonical-tool-registry.js
// Used by: Electron AI backend, Editor AI, CLI agent, MCP server

import type { ToolRegistry, ToolDef, ToolCtx, SceneDoc, CallResult, Client, Scope, ToolPlan, AuditEntry } from "./registry.js";
import { ToolRegistry as ToolRegistryClass, operationHash } from "./registry.js";
import { createSession, executeStep, verifyExecution, shouldContinue, approveStep, getSessionState, buildPlan } from "../../desktop-electron/backend/ai-tool-router.js";

export interface AgentConfig {
  maxRetries: number;
  retryDelayMs: number;
  maxStepsPerSession: number;
  stepTimeoutMs: number;
  verifyAfterEachStep: boolean;
  autoApproveReadOnly: boolean;
  /** Callback for approval requests. Return true to approve, false to deny. */
  approvalCallback?: (request: {
    stepNumber: number;
    tool: string;
    args: Record<string, unknown>;
    reason: string;
    resources: string[];
    opHash: string;
    version: number;
  }) => Promise<boolean> | boolean;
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
    const sessionId = createSession(projectRoot);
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
    const basePlan = buildPlan(task);
    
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
   * Validates required arguments against the schema before returning.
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

    // Track which required args we've filled
    const filledRequired = new Set<string>();

    switch (toolName) {
      case "inspect_project":
      case "list_scenes":
      case "get_diagnostics":
      case "inspect_assets":
      case "inspect_assets_alias":
      case "get_diagnostics_alias":
      case "list_tools":
        // No required args
        break;
        
      case "read_project_file":
        if ("path" in props) { args.path = ""; filledRequired.add("path"); }
        break;
        
      case "write_project_file":
        if ("files" in props) { args.files = []; filledRequired.add("files"); }
        break;
        
      case "inspect_scene":
      case "validate_scene":
      case "check_missing_assets":
        if ("scene" in props) { args.scene = "scenes/main.scene.json"; filledRequired.add("scene"); }
        break;
        
      case "find_entities":
        if ("scene" in props) { args.scene = "scenes/main.scene.json"; filledRequired.add("scene"); }
        if ("query" in props) { args.query = ""; filledRequired.add("query"); }
        break;
        
      case "inspect_entity":
        if ("scene" in props) { args.scene = "scenes/main.scene.json"; filledRequired.add("scene"); }
        // id or name is required but we don't know which yet
        break;
        
      case "create_entity":
        if ("scene" in props) { args.scene = "scenes/main.scene.json"; filledRequired.add("scene"); }
        if ("name" in props) { args.name = entityName; filledRequired.add("name"); }
        if ("type" in props) { args.type = "object"; }
        if ("parent" in props) { args.parent = null; }
        break;
        
      case "delete_entity":
        if ("scene" in props) { args.scene = "scenes/main.scene.json"; filledRequired.add("scene"); }
        if ("id" in props) { args.id = 1; filledRequired.add("id"); }
        if ("recursive" in props) { args.recursive = false; }
        break;
        
      case "rename_entity":
        if ("scene" in props) { args.scene = "scenes/main.scene.json"; filledRequired.add("scene"); }
        if ("id" in props) { args.id = 1; filledRequired.add("id"); }
        if ("name" in props) { args.name = entityName; filledRequired.add("name"); }
        break;
        
      case "duplicate_entity":
        if ("scene" in props) { args.scene = "scenes/main.scene.json"; filledRequired.add("scene"); }
        if ("id" in props) { args.id = 1; filledRequired.add("id"); }
        if ("name" in props) { args.name = entityName; }
        break;
        
      case "set_transform":
        if ("scene" in props) { args.scene = "scenes/main.scene.json"; filledRequired.add("scene"); }
        if ("id" in props) { args.id = 1; filledRequired.add("id"); } // Will be updated from previous step result
        if ("position" in props) { args.position = position; }
        if ("rotation" in props) { args.rotation = [0, 0, 0, 1]; }
        if ("scale" in props) { args.scale = [1, 1, 1]; }
        break;
        
      case "set_component":
        if ("scene" in props) { args.scene = "scenes/main.scene.json"; filledRequired.add("scene"); }
        if ("id" in props) { args.id = 1; filledRequired.add("id"); }
        if ("component" in props) { filledRequired.add("component"); }
        if ("value" in props) { args.value = {}; }
        
        // Heuristic component selection based on task
        if (lower.includes("character") || lower.includes("player") || lower.includes("hero")) {
          args.component = "character";
          args.value = { radius: 0.4, halfHeight: 0.9, moveSpeed: 4, jumpSpeed: 6 };
        } else if (lower.includes("enemy") || lower.includes("monster")) {
          args.component = "enemy";
          args.value = { radius: 0.4, halfHeight: 0.9, patrolRadius: 6, damage: 10 };
        } else if (lower.includes("terrain") || lower.includes("ground")) {
          args.component = "terrain";
          args.value = { size: [100, 100], resolution: 65, height: 10 };
        } else if (lower.includes("light") || lower.includes("torch")) {
          args.component = "light";
          args.value = { type: "point", color: [1, 0.9, 0.8], intensity: 2.0, range: 10 };
        } else {
          args.component = "mesh";
          args.value = { path: "models/cube.glb" };
        }
        break;
        
      case "add_terrain":
        if ("scene" in props) { args.scene = "scenes/main.scene.json"; filledRequired.add("scene"); }
        if ("name" in props) { args.name = "terrain"; filledRequired.add("name"); }
        if ("size" in props) { args.size = [100, 100]; }
        if ("resolution" in props) { args.resolution = 65; }
        if ("height" in props) { args.height = 10; }
        if ("seed" in props) { args.seed = 42; }
        break;
        
      case "save_scene":
        if ("scene" in props) { args.scene = "scenes/main.scene.json"; filledRequired.add("scene"); }
        if ("data" in props) { args.data = {}; filledRequired.add("data"); }
        break;
        
      case "run_build":
        if ("target" in props) { args.target = "browser"; }
        break;
        
      case "run_tests":
        if ("testFile" in props) { args.testFile = ""; filledRequired.add("testFile"); }
        break;
        
      case "generate_3d_model":
        if ("prompt" in props) { args.prompt = task; filledRequired.add("prompt"); }
        if ("output_path" in props) { args.output_path = "assets/generated/model.glb"; }
        if ("image_path" in props) { args.image_path = ""; }
        break;
        
      case "generate_texture":
        if ("prompt" in props) { args.prompt = task; filledRequired.add("prompt"); }
        if ("output_path" in props) { args.output_path = "assets/generated/texture.png"; }
        if ("model_path" in props) { args.model_path = ""; }
        break;
        
      case "create_game_from_story":
        if ("story" in props) { args.story = task; filledRequired.add("story"); }
        if ("output_dir" in props) { args.output_dir = "projects/generated"; }
        break;
        
      case "modify_project_config":
        if ("patch" in props) { args.patch = {}; filledRequired.add("patch"); }
        break;
        
      case "overwrite_asset":
        if ("path" in props) { args.path = ""; filledRequired.add("path"); }
        if ("content" in props) { args.content = ""; filledRequired.add("content"); }
        if ("encoding" in props) { args.encoding = "utf-8"; }
        break;
        
      default:
        // For unknown tools, fill required fields with appropriate defaults based on type
        for (const req of required) {
          if (req in props) {
            const propType = props[req].type;
            const propSchema = props[req];
            switch (propType) {
              case "string":
                args[req] = propSchema.default ?? "";
                break;
              case "number":
                args[req] = propSchema.default ?? 0;
                break;
              case "boolean":
                args[req] = propSchema.default ?? false;
                break;
              case "array":
                args[req] = propSchema.default ?? [];
                break;
              case "object":
                args[req] = propSchema.default ?? {};
                break;
            }
            filledRequired.add(req);
          }
        }
        break;
    }

    // Validate all required arguments are filled
    const missingRequired = required.filter(req => !filledRequired.has(req) && !(req in args));
    if (missingRequired.length > 0) {
      throw new Error(`Tool "${toolName}" missing required arguments: ${missingRequired.join(", ")}`);
    }

    // Validate argument types against schema
    for (const [key, value] of Object.entries(args)) {
      if (key in props) {
        const propSchema = props[key];
        const expectedType = propSchema.type;
        if (expectedType === "string" && typeof value !== "string") {
          throw new Error(`Tool "${toolName}" argument "${key}" must be a string`);
        }
        if (expectedType === "number" && typeof value !== "number") {
          throw new Error(`Tool "${toolName}" argument "${key}" must be a number`);
        }
        if (expectedType === "boolean" && typeof value !== "boolean") {
          throw new Error(`Tool "${toolName}" argument "${key}" must be a boolean`);
        }
        if (expectedType === "array" && !Array.isArray(value)) {
          throw new Error(`Tool "${toolName}" argument "${key}" must be an array`);
        }
        if (expectedType === "object" && (typeof value !== "object" || value === null || Array.isArray(value))) {
          throw new Error(`Tool "${toolName}" argument "${key}" must be an object`);
        }
      }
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
      // Check for cancellation BEFORE each step
      if (context.status === "cancelled") {
        context.status = "failed";
        context.errors.push({
          step: i + 1,
          tool: steps[i]?.tool || "unknown",
          error: "Session cancelled by user",
          timestamp: Date.now(),
          recovered: false
        });
        break;
      }
      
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
          // Only fail on "failed" state, not on "unavailable"
          if (verification.verificationState === "failed") {
            // Attempt to recover
            const recovered = await this.attemptRecovery(step, context, verification);
            if (!recovered) {
              context.status = "failed";
              context.errors.push({
                step: step.stepNumber,
                tool: step.tool,
                error: `Verification failed: ${verification.details.join(", ")}`,
                timestamp: Date.now(),
                recovered: false
              });
              break;
            }
          } else if (verification.verificationState === "unavailable") {
            // Log warning but continue
            console.warn("Step verification unavailable:", verification.details);
          }
        }
      }
      
      // Check for cancellation AFTER each step too
      if (context.status === "cancelled") {
        context.status = "failed";
        context.errors.push({
          step: i + 1,
          tool: step.tool,
          error: "Session cancelled by user",
          timestamp: Date.now(),
          recovered: false
        });
        break;
      }
    }
    
    // Only mark as completed if no steps failed AND not cancelled
    if (context.status !== "failed" && context.status !== "cancelled") {
      context.status = "completed";
    }
    
    // Final verification - skip if cancelled
    let finalVerification: { passed: boolean; verificationState: "verified" | "failed" | "unavailable"; details: string[] };
    if (context.status === "cancelled") {
      finalVerification = { passed: false, verificationState: "failed", details: ["Session cancelled by user"] };
      context.status = "failed";
    } else {
      finalVerification = await this.finalVerification();
      
      // Session fails if final verification fails or is unavailable
      if (finalVerification.verificationState === "failed" || finalVerification.verificationState === "unavailable") {
        context.status = "failed";
        context.errors.push({
          step: context.steps.length + 1,
          tool: "final_verification",
          error: `Final verification ${finalVerification.verificationState}: ${finalVerification.details.join(", ")}`,
          timestamp: Date.now(),
          recovered: false
        });
      }
    }

    return {
      success: context.status === "completed",
      steps: context.steps,
      errors: context.errors,
      verification: finalVerification
    };
  }

  /**
   * Execute a single step with retries and proper approval handling
   */
  private async executeStepWithRetry(step: AgentStep, context: AgentContext): Promise<{ success: boolean; error?: string }> {
    while (step.attempts < this.config.maxRetries) {
      // Check for cancellation before each attempt
      if (context.status === "cancelled") {
        return { success: false, error: "Session cancelled" };
      }
      
      step.status = "running";
      step.attempts++;
      step.startedAt = Date.now();

      try {
        // Execute the step
        const result = await executeStep(this.context!.sessionId, step.tool, step.args, false);
        
        if (result.status === "completed") {
          step.status = "completed";
          step.result = result.result;
          step.completedAt = Date.now();
          
          // Update entity ID references for subsequent steps
          if (step.tool === "create_entity" && step.result && step.result.id) {
            const entityId = step.result.id;
            for (let j = context.currentStep + 1; j < context.steps.length; j++) {
              const subsequentStep = context.steps[j];
              if (subsequentStep.args.entity_id === 1 || subsequentStep.args.id === 1) {
                subsequentStep.args.entity_id = entityId;
                subsequentStep.args.id = entityId;
                if (subsequentStep.args.scene === undefined && "scene" in this.registry.def(subsequentStep.tool)?.input_schema?.properties) {
                  subsequentStep.args.scene = "scenes/main.scene.json";
                }
              }
            }
          }
          
          return { success: true };
        } else if (result.status === "pending_approval") {
          // For agent-initiated steps, check if we can auto-approve
          const tool = this.registry.def(step.tool);
          const isReadOnly = tool && tool.kind === "read";
          
          if (isReadOnly && this.config.autoApproveReadOnly) {
            const approved = await approveStep(this.context!.sessionId, step.stepNumber);
            if (!approved.ok) {
              throw new Error(`Approval failed: ${approved.message}`);
            }
            // Re-execute after approval by continuing the loop (will increment attempts)
            continue;
          } else {
            // Write tools require explicit user approval
            // Check if there's an approval callback
            const approvalResult = await this.waitForApproval(step.stepNumber);
            if (approvalResult.approved) {
              // Call the router's approveStep to record the approval in the session
              const routerApproved = await approveStep(this.context!.sessionId, step.stepNumber);
              if (!routerApproved.ok) {
                throw new Error(`Router approval failed: ${routerApproved.message}`);
              }
              // Re-execute after approval by continuing the loop
              continue;
            } else {
              throw new Error(`Tool "${step.tool}" requires user approval but was not granted: ${approvalResult.reason}`);
            }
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
   * Wait for user approval for a step that requires it
   * Uses the approvalCallback if provided, otherwise denies by default
   */
  private async waitForApproval(stepNumber: number): Promise<{ approved: boolean; reason?: string }> {
    const step = this.context!.steps[stepNumber - 1];
    if (!step) {
      return { approved: false, reason: `Step ${stepNumber} not found` };
    }

    const toolDef = this.registry.def(step.tool);
    const opHash = toolDef ? operationHash(step.tool, step.args, this.context!.sessionId, this.context!.steps.length) : "";

    if (this.config.approvalCallback) {
      try {
        const approved = await this.config.approvalCallback({
          stepNumber,
          tool: step.tool,
          args: step.args,
          reason: step.label,
          resources: toolDef?.plan ? (await toolDef.plan(step.args, this.registry.read().scene)).resources : [step.tool],
          opHash,
          version: this.registry.read().version,
        });
        return { approved, reason: approved ? "Approved by callback" : "Denied by callback" };
      } catch (err) {
        return { approved: false, reason: `Approval callback error: ${(err as Error).message}` };
      }
    }

    // No callback registered - deny by default
    return { 
      approved: false, 
      reason: `Step ${stepNumber} (${step.tool}) requires user approval. Provide an approvalCallback in AgentConfig to handle this.` 
    };
  }

  /**
   * Verify a step's result by checking the session state and expected entities
   * Uses the new three-state verification: verified | failed | unavailable
   */
  private async verifyStep(step: AgentStep, context: AgentContext): Promise<{ passed: boolean; verificationState: "verified" | "failed" | "unavailable"; details: string[] }> {
    const details: string[] = [];
    
    try {
      // Build expected entities based on the tool that was executed
      const expectedEntities = this.getExpectedEntitiesForTool(step.tool, step.result);
      
      // Verify the step's tool execution
      const verification = await verifyExecution(this.context!.sessionId, expectedEntities);
      
      // Use the new three-state verification
      if (verification.verificationState === "failed") {
        details.push(...(verification.errors || ["Verification failed"]));
        return { passed: false, verificationState: "failed", details };
      }
      
      if (verification.verificationState === "unavailable") {
        // Cannot verify - report as unavailable, not passed
        details.push("Could not independently verify step result (backend unavailable)");
        if (verification.warnings && verification.warnings.length > 0) {
          details.push(...verification.warnings.map(w => `Warning: ${w}`));
        }
        return { passed: false, verificationState: "unavailable", details };
      }
      
      // verificationState === "verified"
      if (verification.warnings && verification.warnings.length > 0) {
        details.push(...verification.warnings.map(w => `Warning: ${w}`));
      }
      
      return { passed: true, verificationState: "verified", details: ["Step verified successfully"] };
    } catch (error) {
      return { passed: false, verificationState: "failed", details: [`Verification error: ${error}`] };
    }
  }

  /**
   * Get expected entities for a tool to pass to verification
   */
  private getExpectedEntitiesForTool(tool: string, result: any): Array<{ name?: string; id?: number }> {
    const entities: Array<{ name?: string; id?: number }> = [];
    
    switch (tool) {
      case "create_entity":
        if (result && result.id) {
          entities.push({ id: result.id, name: result.name });
        }
        break;
      case "set_transform":
      case "set_component":
        // These modify existing entities, verification will check the scene state
        break;
      case "add_terrain":
        entities.push({ name: "terrain" });
        break;
      case "save_scene":
        // Scene saved, verification checks scene file exists
        break;
    }
    
    return entities;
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
  private async finalVerification(): Promise<{ passed: boolean; verificationState: "verified" | "failed" | "unavailable"; details: string[] }> {
    try {
      // Collect all expected entities from completed steps
      const expectedEntities: Array<{ name?: string; id?: number }> = [];
      for (const step of this.context!.steps) {
        if (step.status === "completed" && step.result) {
          const entities = this.getExpectedEntitiesForTool(step.tool, step.result);
          expectedEntities.push(...entities);
        }
      }
      
      const verification = await verifyExecution(this.context!.sessionId, expectedEntities);
      
      // Use the new three-state verification
      if (verification.verificationState === "verified") {
        return { passed: true, verificationState: "verified", details: ["All steps verified successfully"] };
      } else if (verification.verificationState === "failed") {
        return { passed: false, verificationState: "failed", details: verification.errors || ["Final verification failed"] };
      } else {
        // unavailable - report as unavailable, not passed
        return { passed: false, verificationState: "unavailable", details: ["Final verification: backend unavailable for independent verification"] };
      }
    } catch (error) {
      return { passed: false, verificationState: "failed", details: [`Final verification error: ${error}`] };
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
    return this.context ? getSessionState(this.context.sessionId) : null;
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

export async function generateAsset(registry: ToolRegistry, type: "model" | "texture", prompt: string, outputPath: string, projectRoot?: string): Promise<{ success: boolean; asset?: string; error?: string }> {
  const root = projectRoot ?? ".";
  // Use the canonical generation tools directly with structured arguments
  // This bypasses the agent's heuristic planner and uses the correct tool with explicit arguments
  
  const client = { id: "generate-asset", scopes: ["read", "write"] as const, autoApprove: true };
  
  // Resolve output path relative to project root
  const path = await import("node:path");
  const fs = await import("node:fs/promises");
  
  // Resolve output path relative to project root
  const resolvedOutputPath = path.isAbsolute(outputPath) ? outputPath : path.join(root, outputPath);
  
  // Ensure output directory exists
  const outputDir = path.dirname(resolvedOutputPath);
  await fs.mkdir(outputDir, { recursive: true });
  
  if (type === "model") {
    // Use the canonical generate_3d_model tool with correct schema
    const result = await registry.call({ id: "generate-asset", scopes: ["read", "write"], autoApprove: true }, "generate_3d_model", {
      prompt,
      output_path: outputPath,  // Use relative path as expected by tool
      // Note: image_path not provided for text-to-3D
    });
    
    if (!result.ok) {
      return { success: false, error: result.error?.message || "Model generation failed" };
    }
    
    // Verify the output file exists and has content
    // The tool returns the actual output path in result.asset or result.output_path
    const actualOutputPath = result.asset || result.output_path || outputPath;
    const resolvedAssetPath = path.isAbsolute(actualOutputPath) ? actualOutputPath : path.join(root, actualOutputPath);
    
    try {
      const stats = await fs.stat(resolvedAssetPath);
      if (stats.size === 0) {
        return { success: false, error: "Generated model file is empty" };
      }
      return { success: true, asset: resolvedAssetPath };
    } catch {
      return { success: false, error: "Generated model file not found" };
    }
  } else {
    // Use the canonical generate_texture tool with correct schema
    const result = await registry.call({ id: "generate-asset", scopes: ["read", "write"], autoApprove: true }, "generate_texture", {
      prompt,
      output_path: outputPath,  // Use output_path as per schema
      // Note: model_path is optional
    });
    
    if (!result.ok) {
      return { success: false, error: result.error?.message || "Texture generation failed" };
    }
    
    // Verify the output file exists
    const actualOutputPath = result.asset || result.output_path || outputPath;
    const resolvedAssetPath = path.isAbsolute(actualOutputPath) ? actualOutputPath : path.join(root, actualOutputPath);
    
    try {
      const stats = await fs.stat(resolvedAssetPath);
      if (stats.size === 0) {
        return { success: false, error: "Generated texture file is empty" };
      }
      return { success: true, asset: resolvedAssetPath };
    } catch {
      return { success: false, error: "Generated texture file not found" };
    }
  }
}

/**
 * Repair loop - attempts to fix issues found during verification
 * Implements diagnose → propose → approve → apply → verify → rollback cycle
 * Integrates with the shared registry's approval, audit, and undo systems
 */
export async function repairLoop(
  registry: ToolRegistry,
  client: Client,
  verify: (ctx: any) => Promise<{ ok: boolean; errors?: string[]; diagnostics?: unknown[] }>,
  propose: (issues: any[], ctx: any) => Promise<Array<{ tool: string; args: Record<string, unknown>; reason: string; requiresApproval?: boolean }>>,
  options: { maxRounds?: number; rollbackOnFailure?: boolean } = {}
) {
  const maxRounds = options.maxRounds ?? 3;
  const rollbackOnFailure = options.rollbackOnFailure !== false;
  const applied: { tool: string; args: Record<string, unknown>; round: number; approved: boolean }[] = [];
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

  // Get the current scene context for verification
  const ctx = { registry, client };

  for (round = 1; round <= maxRounds; round++) {
    // Verify current state
    const verification = await verify({ registry, client, registry: registry });
    
    if (verification.ok) {
      return { ok: true, rounds: round, issues: [], applied: [], rolledBack: 0, version: registry.read().version };
    }

    // Collect issues from verification
    issues = verification.errors?.map(e => ({ message: e })) ?? [];
    if (verification.diagnostics) {
      issues.push(...verification.diagnostics);
    }
    history.push({ round, issues: [...issues], verification });

    // Propose fixes for the issues
    const proposedFixes = await propose(issues, { registry, client, registry: registry });
    
    if (!proposedFixes || proposedFixes.length === 0) {
      // No fixes proposed - cannot repair
      if (rollbackOnFailure) {
        const rolledBack = await rollback();
        return { 
          ok: false, 
          rounds: round, 
          issues, 
          applied: [], 
          rolledBack, 
          version: registry.read().version,
          error: "No fixes proposed for detected issues"
        };
      }
      return { ok: false, rounds: round, issues, applied: [], rolledBack: 0, version: registry.read().version };
    }

    // Apply each proposed fix with approval handling
    let allApplied = true;
    for (const fix of proposedFixes) {
      if (!fix.tool || !fix.args) continue;
      
      const requiresApproval = fix.requiresApproval ?? true;
      let approved = false;
      
      if (requiresApproval) {
        // For approval-required tools, we need explicit approval
        // In a real implementation, this would prompt the user or use an approval callback
        // For now, we auto-approve if client has autoApprove
        approved = client.autoApprove === true;
        if (!approved) {
          // Log that approval was required but not granted
          history.push({ round, fix, approved: false, reason: "Approval required but not granted" });
          allApplied = false;
          break;
        }
      } else {
        approved = true;
      }
      
      if (!approved) continue;
      
      try {
        const result = await registry.call(client, fix.tool, fix.args);
        if (!result.ok) {
          allApplied = false;
          history.push({ round, fix, applied: false, error: result.error?.message });
          break;
        }
        applied.push({ tool: fix.tool, args: fix.args, round, approved: true });
        history.push({ round, fix, applied: true, result: result.result });
      } catch (e) {
        allApplied = false;
        history.push({ round, fix, applied: false, error: String(e) });
        break;
      }
    }

    if (!allApplied) {
      // Rollback on failure
      if (rollbackOnFailure) {
        const rolledBack = await rollback();
        return { 
          ok: false, 
          rounds: round, 
          issues, 
          applied, 
          rolledBack, 
          version: registry.read().version,
          error: "Failed to apply one or more fixes"
        };
      }
      return { ok: false, rounds: round, issues, applied, rolledBack: 0, version: registry.read().version };
    }

    // Re-verify after applying fixes
    const reVerification = await verify({ registry, client, registry: registry });
    if (!reVerification.ok) {
      // Verification still fails - continue to next round
      continue;
    }
    
    // All fixes applied and verified successfully
    return { ok: true, rounds: round, issues: [], applied, rolledBack: 0, version: registry.read().version };
  }

  // Max rounds exceeded
  if (rollbackOnFailure) {
    const rolledBack = await rollback();
    return { 
      ok: false, 
      rounds: maxRounds, 
      issues, 
      applied, 
      rolledBack, 
      version: registry.read().version,
      error: `Max repair rounds (${maxRounds}) exceeded`
    };
  }
  return { ok: false, rounds: maxRounds, issues, applied, rolledBack: 0, version: registry.read().version };
}

// Helper function - needs to be imported from registry
function isSceneWrite(registry: ToolRegistry, toolName: string): boolean {
  const tool = registry.def(toolName);
  return !!tool && tool.kind === "write" && tool.sceneChange !== false;
}

export { Agent, AgentConfig, AgentContext, AgentStep, AgentError, AgentResult };