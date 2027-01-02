// Type declarations for ai-tool-router.js
// WINTER ENGINE — AI Tool Router

import type { ToolRegistry, ToolDef, ToolCtx, SceneDoc, CallResult, Client, Scope, ToolPlan, AuditEntry } from "../../../../src/ai/registry.js";

export interface VerificationReport {
  sessionId: string;
  verificationState: "verified" | "failed" | "unavailable";
  verified: boolean; // legacy compatibility
  stepsExecuted: number;
  stepsSucceeded: number;
  stepsFailed: number;
  toolsUsed: string[];
  entitiesExpected: any[];
  warnings: string[];
  errors: string[];
  verificationDetails: Array<{ entity: string; found: boolean }>;
}

export interface RouterModule {
  sessions: Map<string, any>;
  getCompactIndex: () => any;
  getAllToolsCompact: () => any;
  getToolSchema: (name: string) => any;
  searchTools: (query: string) => any[];
  classifyIntent: (message: string) => any;
  getToolsForIntent: (intent: any) => any[];
  selectTools: (message: string, context?: any) => any;
  buildPlan: (task: string) => any;
  createSession: (projectRoot?: string) => string;
  executeStep: (sessionId: string, toolName: string, args: any, approved: boolean) => Promise<any>;
  validateArgs: (tool: any, args: any) => void;
  runTool: (toolName: string, args: any, session: any) => Promise<any>;
  getSessionState: (sessionId: string) => any;
  shouldContinue: (sessionId: string) => boolean;
  approveStep: (sessionId: string, stepNumber: number) => any;
  auditEntry: (sessionId: string, toolName: string, args: any, result: any, approved: boolean) => any;
  verifyExecution: (sessionId: string, expectedEntities: any[]) => Promise<VerificationReport>;
  buildCompactContext: (sessionId: string, projectInfo?: any) => any;
  MAX_STEPS: number;
  STEP_TIMEOUT_MS: number;
  SESSION_TTL_MS: number;
  setExecuteTool: (fn: any) => void;
}

declare const router: RouterModule;
export { router };
export { 
  createSession, 
  executeStep, 
  verifyExecution, 
  shouldContinue, 
  approveStep, 
  getSessionState, 
  buildPlan, 
  selectTools, 
  classifyIntent, 
  getToolsForIntent, 
  getAllToolsCompact, 
  getCompactIndex, 
  getToolSchema, 
  searchTools, 
  MAX_STEPS, 
  STEP_TIMEOUT_MS, 
  SESSION_TTL_MS, 
  setExecuteTool, 
  auditEntry, 
  verifyExecution, 
  buildCompactContext, 
  sessions,
  sessions as sessionsMap 
};