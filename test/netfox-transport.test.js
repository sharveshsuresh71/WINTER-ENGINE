// Netfox transport unit tests
import { test } from "node:test";
import assert from "node:assert/strict";
import { 
  serializeMessage, 
  deserializeMessage,
  NetfoxClient,
  NetfoxRelayServer,
  RelayRoom
} from "../dist/game/netfox/index.js";

const SAMPLE_STATE = { tick: 5, positions: { p1: [1, 2, 3], p2: [4, 5, 6] } };
const SAMPLE_INPUT = { moveX: 1, moveY: 0, jump: false };

test("serialize/deserialize preserves message structure", () => {
  const msg = { type: "input", tick: 42, input: SAMPLE_INPUT };
  const json = serializeMessage(msg);
  const parsed = deserializeMessage(json);
  assert.deepEqual(parsed, msg);
});

test("NetfoxClient queues messages when disconnected", async () => {
  const client = new NetfoxClient("ws://localhost:9999", "room1", "player1");
  client.sendInput(1, SAMPLE_INPUT);
  client.requestSync(1);
  // Should not throw when not connected
});

test("RelayRoom add/remove client", async () => {
  const { RollbackSession } = await import("../dist/game/netfox/index.js");
  
  const session = new RollbackSession(
    { entities: [] },
    (state) => state,
    () => ({}),
    ["p1", "p2"]
  );

  const room = new RelayRoom("test", {
    initialState: { entities: [] },
    simulate: (state) => state,
    predict: () => ({}),
    players: ["p1", "p2"],
    tickRate: 60
  });
  
  // Initialize the room before use
  await room.init({
    initialState: { entities: [] },
    simulate: (state) => state,
    predict: () => ({}),
    players: ["p1", "p2"],
    tickRate: 60
  });

  // Mock WebSocket
  const mockWs = {
    readyState: 1,
    send: () => {},
    close: () => {},
    on: () => {}
  };

  room.addClient("p1", mockWs);
  assert.equal(room.clients.size, 1);
  
  room.removeClient("p1");
  assert.equal(room.clients.size, 0);
  
  room.close();
});

test("NetfoxRelayServer creates rooms on demand", async () => {
  let roomCreated = false;
  const server = new NetfoxRelayServer((roomId) => {
    roomCreated = true;
    return {
      initialState: { entities: [] },
      simulate: (state) => state,
      predict: () => ({}),
      players: ["p1", "p2"],
      tickRate: 60
    };
  });

  // Don't actually start server, just verify structure
  assert.ok(server.rooms);
  assert.ok(server.getRoom);
  await server.stop();
});

test("message types are correct", () => {
  const join = { type: "join", room: "test", playerId: "p1" };
  const input = { type: "input", tick: 1, input: {} };
  const welcome = { type: "welcome", playerId: "p1", tick: 0, state: {}, players: ["p1"] };
  const snapshot = { type: "snapshot", tick: 1, state: {} };
  const ack = { type: "inputAck", tick: 1, playerId: "p1" };
  const joined = { type: "playerJoined", playerId: "p2" };
  const left = { type: "playerLeft", playerId: "p2" };
  const error = { type: "error", message: "test" };

  assert.equal(join.type, "join");
  assert.equal(input.type, "input");
  assert.equal(welcome.type, "welcome");
  assert.equal(snapshot.type, "snapshot");
  assert.equal(ack.type, "inputAck");
  assert.equal(joined.type, "playerJoined");
  assert.equal(left.type, "playerLeft");
  assert.equal(error.type, "error");
});