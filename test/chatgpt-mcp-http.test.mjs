import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHttpServer } from '../desktop-electron/mcp/http.cjs';

test('ChatGPT MCP HTTP endpoint requires bearer auth and serves MCP discovery', async () => {
  const server = createHttpServer({ token: 'test-token-that-is-long-enough-123456' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const endpoint = `http://127.0.0.1:${address.port}/mcp`;
  try {
    const denied = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) });
    assert.equal(denied.status, 401);
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { authorization: 'Bearer test-token-that-is-long-enough-123456', 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(body.result.tools.some((tool) => tool.name === 'winter_load_scene'));
    assert.ok(!body.result.tools.some((tool) => tool.name === 'winter_save_scene'));
    const blocked = await fetch(endpoint, {
      method: 'POST',
      headers: { authorization: 'Bearer test-token-that-is-long-enough-123456', 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'winter_save_scene', arguments: {} } }),
    });
    const blockedBody = await blocked.json();
    assert.equal(blockedBody.result.isError, true);
    assert.match(blockedBody.result.content[0].text, /approval and rollback/);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('ChatGPT MCP HTTP server rejects weak tokens', () => {
  assert.throws(() => createHttpServer({ token: 'short' }), /at least 16 characters/);
});
