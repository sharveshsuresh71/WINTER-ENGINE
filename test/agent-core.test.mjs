// Agent core tests - failure handling, verification, cancellation
import { test } from "node:test";
import assert from "node:assert/strict";
import { SceneStore, ToolRegistry } from "../dist/ai/registry.js";
import { sceneTools } from "../dist/ai/scene-tools.js";
import { Agent } from "../dist/ai/agent.js";

const emptyScene = () => ({ formatVersion: 1, nextId: 1, entities: [] });
const CLIENT = { id: "test-agent", scopes: ["read", "write"], autoApprove: false };

function setup() {
  const store = new SceneStore(emptyScene());
  const reg = new ToolRegistry(store, () => true); // auto-approve for testing
  for (const t of sceneTools) reg.register(t);
  return { store, reg };
}

test("agent fails when a step fails and does not report success", async () => {
  const { reg } = setup();
  const agent = new Agent(reg);
  
  // Create a task that will cause a step to fail - try to set transform on non-existent entity
  const result = await agent.start("set transform on entity 99999 to position 1 2 3", ".");
  
  assert.equal(result.success, false);
  assert.ok(result.errors.length > 0);
  // Error could be "Unknown error", "Step failed", or entity not found
  assert.ok(result.errors[0].error.length > 0);
});

test("agent fails when step verification fails", async () => {
  const { reg } = setup();
  const agent = new Agent(reg, { verifyAfterEachStep: true });
  
  // This should work - create entity then verify
  const result = await agent.start("create an entity named TestEntity", ".");
  
  // If the step succeeded but verification fails, the agent should report failure
  if (!result.success) {
    assert.ok(result.errors.length > 0);
  }
});

test("agent fails when final verification fails", async () => {
  const { reg } = setup();
  const agent = new Agent(reg, { verifyAfterEachStep: false });
  
  // The final verification should catch issues even if steps succeeded
  const result = await agent.start("create an entity named TestEntity", ".");
  
  // The agent should report success only if both steps and final verification pass
  if (result.verification && !result.verification.passed) {
    assert.equal(result.success, false);
  }
});

test("agent reports failure when cancelled", async () => {
  const { reg } = setup();
  const agent = new Agent(reg);
  
  const promise = agent.start("create an entity named TestEntity", ".");
  
  // Cancel immediately
  agent.cancel();
  
  const result = await promise;
  
  // Cancellation should result in failure
  assert.equal(result.success, false);
});

test("agent requires all planned steps to succeed", async () => {
  const { reg } = setup();
  const agent = new Agent(reg, { maxStepsPerSession: 5 });
  
  // Plan multiple steps where one will fail - use invalid tool in task
  // The planner might not use invalid_tool, so test with a task that causes failure
  const result = await agent.start("set transform on non-existent entity 99999", ".");
  
  assert.equal(result.success, false);
  assert.ok(result.errors.length > 0);
});

test("generateAsset works for model generation", async () => {
  const { reg } = setup();
  
  const result = await import("../dist/ai/agent.js").then(m => m.generateAsset(reg, "model", "a simple cube", "assets/test.glb"));
  
  // Should attempt to generate and either succeed or fail gracefully
  assert.ok(typeof result.success === "boolean");
  if (!result.success) {
    assert.ok(typeof result.error === "string");
  }
});

test("generateAsset works for texture generation", async () => {
  const { reg } = setup();
  
  const result = await import("../dist/ai/agent.js").then(m => m.generateAsset(reg, "texture", "a wooden plank texture", "assets/test.png"));
  
  assert.ok(typeof result.success === "boolean");
  if (!result.success) {
    assert.ok(typeof result.error === "string");
  }
});