// Netfox multiplayer end-to-end: one real relay server (the ws package) plus two independent
// clients over real WebSockets, and session-level prediction/rollback reconciliation. The unit
// tests in netfox-transport.test.js only checked message shapes and never started the server;
// these prove the paths that were broken before the fix: snapshot broadcast (the relay called a
// RollbackSession method that did not exist, so no state ever reached a client), disconnect vs
// auto-reconnect, the bounded outbox for inputs sent during a dropout, and survival under
// injected latency and packet loss.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NetfoxClient,
  NetfoxRelayServer,
  RollbackSession,
  serializeMessage,
} from "../dist/game/netfox/index.js";

// Simple authoritative game: each player's X coordinate advances by moveX * 0.1 per tick.
const initialState = () => ({ x: { p1: 0, p2: 0 } });
const simulate = (state, inputs) => {
  const x = { ...state.x };
  for (const [p, input] of inputs) x[p] = (x[p] ?? 0) + (input?.moveX ?? 0) * 0.1;
  return { x };
};
const predict = (previous) => previous ?? { moveX: 0 };
const roomOptions = () => ({ initialState: initialState(), simulate, predict, players: ["p1", "p2"], tickRate: 30 });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeoutMs, label) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = fn();
    if (v) return v;
    await sleep(25);
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function startServer() {
  const server = new NetfoxRelayServer(() => roomOptions());
  const port = await server.start(0); // 0 = ephemeral; the fix made start() report the bound port
  assert.ok(Number.isInteger(port) && port > 0, `start() resolves the bound port, got ${port}`);
  return { server, url: `ws://127.0.0.1:${port}` };
}

test("two clients join one server, drive the authoritative sim, and see replicated state", async () => {
  const { server, url } = await startServer();
  const c1 = new NetfoxClient(url, "room", "p1");
  const c2 = new NetfoxClient(url, "room", "p2");
  const s1 = { welcome: null, snapshots: [], acks: [], joined: [], left: [] };
  const s2 = { welcome: null, snapshots: [], joined: [], left: [] };
  c1.on("welcome", (m) => { s1.welcome = m; });
  c1.on("snapshot", (m) => s1.snapshots.push(m));
  c1.on("inputAck", (m) => s1.acks.push(m));
  c1.on("playerJoined", (m) => s1.joined.push(m));
  c1.on("playerLeft", (m) => s1.left.push(m));
  c2.on("welcome", (m) => { s2.welcome = m; });
  c2.on("snapshot", (m) => s2.snapshots.push(m));
  c2.on("playerJoined", (m) => s2.joined.push(m));
  c2.on("playerLeft", (m) => s2.left.push(m));
  try {
    await Promise.all([c1.connect(), c2.connect()]);
    await waitFor(() => s1.welcome && s2.welcome, 8000, "welcomes");
    // The roster is the connected clients: p1 joined first (alone), p2's welcome lists both.
    assert.ok(s1.welcome.players.includes("p1"), "p1's welcome lists itself");
    assert.ok(s2.welcome.players.includes("p1") && s2.welcome.players.includes("p2"), "p2's welcome lists both connected clients");
    // playerJoined goes to clients already in the room: p1 sees p2 arrive (p2 joined later, so
    // p2 cannot receive a "p1 joined" event — the welcome roster is how it learns about p1).
    await waitFor(() => s1.joined.some((m) => m.playerId === "p2"), 8000, "playerJoined broadcast to the earlier client");

    // Pre-confirm inputs for the ticks the room will reach (welcome.tick is the session tick and
    // the room advances at 30 Hz, so sending a little ahead lands confirmed inputs).
    const base = Math.max(s1.welcome.tick, s2.welcome.tick) + 2;
    for (let k = 0; k < 20; k++) c1.sendInput(base + k, { moveX: 1 });
    for (let k = 0; k < 5; k++) c2.sendInput(base + k, { moveX: -1 });

    await waitFor(() => s1.acks.length >= 10, 8000, "input acks");
    await waitFor(() => (s1.snapshots.at(-1)?.state.x.p1 ?? 0) > 1.0, 10000, "p1 moved right in replicated state");
    await waitFor(() => (s2.snapshots.at(-1)?.state.x.p2 ?? 0) < -0.3, 10000, "p2 moved left in replicated state");
    await waitFor(() => (s1.snapshots.at(-1)?.state.x.p2 ?? 0) < -0.3, 10000, "c1 replicated c2's movement");

    // Disconnect p1: the server broadcasts playerLeft, and a deliberate disconnect stays down
    // (before the fix, onclose scheduled a reconnect right after disconnect cleared the flag).
    c1.disconnect();
    await waitFor(() => s2.left.some((m) => m.playerId === "p1"), 8000, "playerLeft broadcast");
    await sleep(1500); // longer than the first reconnect delay (1 s): the fix must hold it down
    assert.equal(c1.connected, false, "disconnect() must not auto-reconnect");

    // A manual reconnect works and re-welcomes the player.
    s1.welcome = null;
    await c1.connect();
    await waitFor(() => s1.welcome !== null, 8000, "reconnect welcome");
    assert.equal(s1.welcome.playerId, "p1");
  } finally {
    c1.disconnect();
    c2.disconnect();
    await server.stop();
  }
});

test("a client survives injected latency and 30% packet loss and stays consistent", async () => {
  const { server, url } = await startServer();
  // Fault-injecting uplink: every send is delayed 60-180 ms and 30% are dropped. The wsFactory
  // hook exists precisely so tests (and harnesses) can wrap the socket; production uses the
  // global WebSocket.
  const faulty = (u) => {
    const ws = new WebSocket(u);
    const origSend = ws.send.bind(ws);
    ws.send = (data, opts) => {
      if (Math.random() < 0.3) return; // dropped
      setTimeout(() => origSend(data, opts), 60 + Math.random() * 120);
    };
    return ws;
  };
  const c1 = new NetfoxClient(url, "room", "p1", faulty);
  const s1 = { welcome: null, snapshots: [], acks: [] };
  c1.on("welcome", (m) => { s1.welcome = m; });
  c1.on("snapshot", (m) => s1.snapshots.push(m));
  c1.on("inputAck", (m) => s1.acks.push(m));
  try {
    // The faulty uplink can drop the join handshake itself; real clients retry joining until the
    // server welcomes them, so the test does the same instead of treating one dropped join as a
    // product failure.
    let welcomed = false;
    for (let attempt = 0; attempt < 4 && !welcomed; attempt++) {
      try {
        await c1.connect();
        await waitFor(() => s1.welcome, 4000, "welcome");
        welcomed = true;
      } catch {
        c1.disconnect();
        await sleep(200);
      }
    }
    assert.ok(welcomed, "the handshake survives the faulty uplink with client-side retries");
    // 40 inputs, ~30% dropped; the server's prediction repeats the last confirmed input for the
    // gaps, and late-arriving confirmations roll the session forward — either way x must advance.
    const base = s1.welcome.tick + 2;
    for (let k = 0; k < 40; k++) c1.sendInput(base + k, { moveX: 1 });
    await waitFor(() => (s1.snapshots.at(-1)?.state.x.p1 ?? 0) > 1.5, 25000, "state advanced despite loss");
    await waitFor(() => s1.acks.length >= 5, 25000, "acks survived the lossy uplink");
  } finally {
    c1.disconnect();
    await server.stop();
  }
});

test("inputs sent while disconnected are queued and delivered after reconnect", async () => {
  const { server, url } = await startServer();
  const c1 = new NetfoxClient(url, "room", "p1");
  const s1 = { welcome: null, acks: [] };
  c1.on("welcome", (m) => { s1.welcome = m; });
  c1.on("inputAck", (m) => s1.acks.push(m));
  try {
    await c1.connect();
    await waitFor(() => s1.welcome, 8000, "welcome");
    c1.disconnect();
    const base = s1.welcome.tick + 2;
    c1.sendInput(base, { moveX: 1 }); // no socket: the outbox holds it
    await sleep(150);
    assert.equal(s1.acks.length, 0, "nothing is acknowledged while disconnected");
    s1.welcome = null;
    await c1.connect(); // join + outbox flush on open
    await waitFor(() => s1.acks.length >= 1, 10000, "queued input delivered after reconnect");
  } finally {
    c1.disconnect();
    await server.stop();
  }
});

test("malformed client traffic gets an error response and the server stays healthy", async () => {
  const { server, url } = await startServer();
  const ws = new WebSocket(url);
  const errors = [];
  ws.onmessage = (ev) => {
    try {
      const m = JSON.parse(typeof ev.data === "string" ? ev.data : new TextDecoder().decode(ev.data));
      if (m.type === "error") errors.push(String(m.message));
    } catch { /* not JSON: ignore in the collector */ }
  };
  try {
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("ws open failed")); });
    ws.send("this is not json{{{");
    await waitFor(() => errors.length >= 1, 8000, "error response to garbage input");
    // An unknown message type is ignored without crashing the room handling.
    ws.send(serializeMessage({ type: "bogus" }));
    await sleep(100);
    // A well-formed client can still join and be welcomed afterwards.
    const c1 = new NetfoxClient(url, "room", "p1");
    let welcome = null;
    c1.on("welcome", (m) => { welcome = m; });
    await c1.connect();
    await waitFor(() => welcome !== null, 8000, "healthy server after garbage");
    c1.disconnect();
  } finally {
    try { ws.close(); } catch { /* best effort */ }
    await server.stop();
  }
});

test("prediction, reconciliation and rollback converge to the authoritative state", () => {
  // Session-level (no sockets): the client predicted ahead with no input yet, the server holds
  // the true confirmed input, and confirming it for a past predicted tick must roll the client
  // back and re-simulate to exactly the server's state.
  const server = new RollbackSession(initialState(), simulate, predict, ["p1"], 120);
  const client = new RollbackSession(initialState(), simulate, predict, ["p1"], 120);
  server.submitInput("p1", 1, { moveX: 1 });
  for (let t = 0; t < 5; t++) server.advance();
  for (let t = 0; t < 5; t++) client.advance();
  assert.equal(client.currentState.x.p1, 0, "the client predicted moveX 0 and stayed put");
  client.submitInput("p1", 1, { moveX: 1 }); // was predicted and tick <= client tick -> rollback
  assert.deepEqual(client.currentState, server.currentState, "rollback converged to the server state");
});
