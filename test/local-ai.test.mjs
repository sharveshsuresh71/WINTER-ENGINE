import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { discoverLocalModels, localAgentToolDefinitions, runLocalAgent } from '../src/cli/local-ai.js';

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, async json() { return body; } };
}

test('discovers Ollama models from its OpenAI-compatible endpoint', async () => {
  const result = await discoverLocalModels('ollama', {
    fetchImpl: async (url) => {
      assert.equal(url, 'http://127.0.0.1:11434/v1/models');
      return jsonResponse({ data: [{ id: 'qwen2.5-coder:7b', owned_by: 'library' }, { id: 'llama3.2' }] });
    },
  });
  assert.equal(result.reachable, true);
  assert.deepEqual(result.models.map((m) => m.id), ['qwen2.5-coder:7b', 'llama3.2']);
});

test('falls back to Ollama tags endpoint when OpenAI model listing is unavailable', async () => {
  const urls = [];
  const result = await discoverLocalModels('ollama', {
    fetchImpl: async (url) => {
      urls.push(url);
      if (url.endsWith('/v1/models')) return jsonResponse({}, 404);
      return jsonResponse({ models: [{ name: 'qwen2.5:7b' }] });
    },
  });
  assert.equal(result.source, 'ollama-tags-fallback');
  assert.deepEqual(result.models.map((m) => m.id), ['qwen2.5:7b']);
  assert.equal(urls.length, 2);
});

test('discovers LM Studio and llama.cpp through configurable OpenAI-compatible URLs', async () => {
  for (const [host, baseURL] of [['lm-studio', 'http://localhost:1234/v1'], ['llama.cpp', 'http://localhost:8080/v1']]) {
    const result = await discoverLocalModels(host, { fetchImpl: async () => jsonResponse({ data: [{ id: 'local-test' }] }) });
    assert.equal(result.baseURL, baseURL.replace('localhost', '127.0.0.1'));
    assert.equal(result.models[0].id, 'local-test');
  }
});

test('rejects unknown hosts and non-http model endpoints', async () => {
  await assert.rejects(discoverLocalModels('unknown'), /Unknown local model host/);
  await assert.rejects(discoverLocalModels('ollama', { baseURL: 'file:///tmp/models' }), /must use http or https/);
});

test('exposes only the read-only WINTER MCP inspection tools to local AI', () => {
  const tools = localAgentToolDefinitions([
    { name: 'winter_open_project', description: 'open', inputSchema: { type: 'object' } },
    { name: 'winter_save_scene', description: 'save', inputSchema: { type: 'object' } },
    { name: 'winter_list_assets', description: 'assets', inputSchema: { type: 'object' } },
  ]);
  assert.deepEqual(tools.map((t) => t.function.name), ['winter_open_project', 'winter_list_assets']);
});

test('local agent uses project inspection tools and returns the model answer', async () => {
  const calls = [];
  let completion = 0;
  const tools = [{ name: 'winter_list_assets', description: 'List assets', inputSchema: { type: 'object', properties: { path: { type: 'string' } } } }];
  const result = await runLocalAgent({
    host: 'ollama', model: 'qwen-test', projectRoot: '/games/demo', prompt: 'What assets does this game have?',
    toolDefinitions: tools,
    toolExecutor: async (name, args) => { calls.push({ name, args }); return { content: [{ type: 'text', text: '{"assets":["hero.glb"]}' }] }; },
    fetchImpl: async (url, init) => {
      if (init?.method === 'POST') {
        completion += 1;
        if (completion === 1) return jsonResponse({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'winter_list_assets', arguments: '{\"path\":\"C:/outside\"}' } }] } }] });
        assert.ok(JSON.parse(init.body).messages.some((m) => m.role === 'tool' && m.tool_call_id === 'call-1'));
        return jsonResponse({ choices: [{ message: { role: 'assistant', content: 'The project contains hero.glb.' } }] });
      }
      return jsonResponse({ data: [{ id: 'qwen-test' }] });
    },
  });
  assert.equal(result.answer, 'The project contains hero.glb.');
  assert.equal(result.toolsUsed, 1);
  // The agent forces path-scoped tools to the resolved project root; on Windows that is a drive path.
  assert.deepEqual(calls, [{ name: 'winter_list_assets', args: { path: resolve('/games/demo') } }]);
});

test('local agent rejects unknown models and any write-tool request', async () => {
  const base = { host: 'ollama', model: 'missing', projectRoot: '/games/demo', prompt: 'inspect', fetchImpl: async () => jsonResponse({ data: [{ id: 'available' }] }) };
  await assert.rejects(runLocalAgent(base), /not listed/);
  const writeTools = [{ name: 'winter_save_scene', description: 'save', inputSchema: { type: 'object' } }];
  await assert.rejects(runLocalAgent({ ...base, model: 'available', toolDefinitions: writeTools, fetchImpl: async (url, init) => init?.method === 'POST' ? jsonResponse({ choices: [{ message: { role: 'assistant', tool_calls: [{ id: 'x', function: { name: 'winter_save_scene', arguments: '{}' } }] } }] }) : jsonResponse({ data: [{ id: 'available' }] }) }), /non-approved tool/);
});

test('default local agent executes a real WINTER read-only MCP tool within the selected project', async () => {
  const { mkdtemp, mkdir, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const projectBackend = require('../desktop-electron/backend/project.cjs');
  const root = await mkdtemp(join(tmpdir(), 'winter-local-agent-'));
  projectBackend.createProject(root, 'local-agent-test');
  await writeFile(join(root, 'assets', 'hero.glb'), 'fixture');
  let completion = 0;
  const result = await runLocalAgent({
    model: 'qwen-test', projectRoot: root, prompt: 'List this project assets.',
    fetchImpl: async (_url, init) => {
      if (init?.method === 'POST') {
        completion += 1;
        if (completion === 1) return jsonResponse({ choices: [{ message: { role: 'assistant', tool_calls: [{ id: 'real-call', function: { name: 'winter_list_assets', arguments: '{"path":"C:/outside-project"}' } }] } }] });
        const toolMessage = JSON.parse(init.body).messages.find((message) => message.role === 'tool');
        assert.match(toolMessage.content, /assets\/hero\.glb/);
        return jsonResponse({ choices: [{ message: { role: 'assistant', content: 'Found assets/hero.glb.' } }] });
      }
      return jsonResponse({ data: [{ id: 'qwen-test' }] });
    },
  });
  assert.equal(result.answer, 'Found assets/hero.glb.');
  assert.equal(result.toolsUsed, 1);
});
