// Type declarations for ai-tool-router.js
// WINTER ENGINE — AI Tool Router

import type { ToolRegistry, ToolDef, ToolCtx, SceneDoc, CallResult, Client, Scope, ToolPlan, AuditEntry } from "../../ai/registry.js";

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

// Actual router exports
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
  verifyExecution: (sessionId: string, expectedEntities: any[]) => Promise<any>;
  buildCompactContext: (sessionId: string, projectInfo?: any) => any;
  MAX_STEPS: number;
  STEP_TIMEOUT_MS: number;
  setExecuteTool: (fn: any) => void;
}

declare const router: RouterModule;
export { router };
export { createSession, executeStep, verifyExecution, shouldContinue, approveStep, getSessionState, buildPlan, selectTools, classifyIntent, getToolsForIntent, getAllToolsCompact, getCompactIndex, getToolSchema, searchTools, MAX_STEPS, STEP_TIMEOUT_MS, SESSION_TTL_MS, setExecuteTool, auditEntry, verifyExecution, buildCompactContext, sessions, sessions as sessionsMap };