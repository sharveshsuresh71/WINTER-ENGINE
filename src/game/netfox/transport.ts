/**
 * Netfox WebSocket Transport Layer
 *
 * Provides client/server WebSocket communication for the netfox deterministic simulation.
 * Uses JSON messages with the following types:
 *
 * Client -> Server:
 *   { type: "join", room: string, playerId: string }
 *   { type: "input", tick: number, input: unknown }
 *   { type: "sync", tick: number }
 *
 * Server -> Client:
 *   { type: "welcome", playerId: string, tick: number, state: unknown, players: string[] }
 *   { type: "snapshot", tick: number, state: unknown }
 *   { type: "inputAck", tick: number, playerId: string }
 *   { type: "playerJoined", playerId: string }
 *   { type: "playerLeft", playerId: string }
 *   { type: "error", message: string }
 *
 * The server is authoritative and runs the RollbackSession.
 */

export interface TransportMessage {
  type: string;
  [key: string]: unknown;
}

export interface JoinMessage extends TransportMessage {
  type: "join";
  room: string;
  playerId: string;
}

export interface InputMessage<I> extends TransportMessage {
  type: "input";
  tick: number;
  input: I;
}

export interface SyncMessage extends TransportMessage {
  type: "sync";
  tick: number;
}

export interface WelcomeMessage<S> extends TransportMessage {
  type: "welcome";
  playerId: string;
  tick: number;
  state: S;
  players: string[];
}

export interface SnapshotMessage<S> extends TransportMessage {
  type: "snapshot";
  tick: number;
  state: S;
}

export interface InputAckMessage extends TransportMessage {
  type: "inputAck";
  tick: number;
  playerId: string;
}

export interface PlayerJoinedMessage extends TransportMessage {
  type: "playerJoined";
  playerId: string;
}

export interface PlayerLeftMessage extends TransportMessage {
  type: "playerLeft";
  playerId: string;
}

export interface ErrorMessage extends TransportMessage {
  type: "error";
  message: string;
}

export type ClientMessage<I> = JoinMessage | InputMessage<I> | SyncMessage;
export type ServerMessage<S> = WelcomeMessage<S> | SnapshotMessage<S> | InputAckMessage | PlayerJoinedMessage | PlayerLeftMessage | ErrorMessage;

/**
 * JSON serializer for transport messages.
 * Uses structured clone for state to handle complex objects.
 */
export function serializeMessage(message: TransportMessage): string {
  return JSON.stringify(message);
}

export function deserializeMessage(text: string): TransportMessage {
  return JSON.parse(text);
}

/**
 * WebSocket client for connecting to a netfox relay server.
 */
export class NetfoxClient<S, I> {
  private ws: WebSocket | null = null;
  private url: string;
  private room: string;
  private playerId: string;
  private reconnecting = false;
  private reconnectDelay = 1000;
  private maxReconnectDelay = 30000;
  private listeners = new Map<string, Set<(msg: unknown) => void>>();

  constructor(url: string, room: string, playerId: string) {
    this.url = url;
    this.room = room;
    this.playerId = playerId;
  }

  on<T>(type: string, handler: (msg: T) => void): () => void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(handler as (msg: unknown) => void);
    return () => set?.delete(handler as (msg: unknown) => void);
  }

  private emit(type: string, data: unknown): void {
    const set = this.listeners.get(type);
    if (set) {
      for (const handler of set) {
        try {
          handler(data);
        } catch (e) {
          console.error(`Error in ${type} handler:`, e);
        }
      }
    }
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        resolve();
        return;
      }

      this.ws = new WebSocket(this.url);
      this.ws.binaryType = "arraybuffer";

      this.ws.onopen = () => {
        this.reconnecting = false;
        this.reconnectDelay = 1000;
        // Send join message
        this.send({ type: "join", room: this.room, playerId: this.playerId });
        resolve();
      };

      this.ws.onmessage = (event) => {
        try {
          const text = typeof event.data === "string" ? event.data : new TextDecoder().decode(event.data);
          const msg = deserializeMessage(text);
          this.emit(msg.type, msg);
        } catch (e) {
          console.error("Failed to parse message:", e);
        }
      };

      this.ws.onclose = () => {
        this.ws = null;
        this.emit("close", undefined);
        if (!this.reconnecting) this.scheduleReconnect();
      };

      this.ws.onerror = (err) => {
        this.emit("error", err);
        if (this.ws?.readyState !== WebSocket.OPEN) {
          reject(new Error("Connection failed"));
        }
      };
    });
  }

  private scheduleReconnect(): void {
    this.reconnecting = true;
    setTimeout(() => {
      this.connect().catch(() => this.scheduleReconnect());
      this.reconnectDelay = Math.min(this.reconnectDelay * 2, this.maxReconnectDelay);
    }, this.reconnectDelay);
  }

  send(message: TransportMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(serializeMessage(message));
    }
  }

  sendInput(tick: number, input: I): void {
    this.send({ type: "input", tick, input });
  }

  requestSync(tick: number): void {
    this.send({ type: "sync", tick });
  }

  disconnect(): void {
    this.reconnecting = false;
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }
}

/**
 * Netfox relay server for the desktop editor.
 * Runs the authoritative RollbackSession and broadcasts snapshots.
 */
export interface RelayRoomOptions<S, I> {
  initialState: S;
  simulate: (state: S, inputs: ReadonlyMap<string, I>, tick: number) => S;
  predict: (previous: I | undefined) => I;
  players: string[];
  tickRate?: number;
}

export interface RelayClient {
  id: string;
  ws: WebSocket;
  playerId: string;
}

export class NetfoxRelayServer<S, I> {
  private rooms = new Map<string, RelayRoom<any, any>>();
  private wss: any = null; // WebSocket.Server from ws package

  constructor(private readonly createRoom: (roomId: string) => RelayRoomOptions<any, any>) {}

  async start(port: number): Promise<void> {
    return new Promise(async (resolve) => {
      // Dynamic import for ws package (Node.js only)
      const { WebSocketServer } = await import("ws");
      this.wss = new WebSocketServer({ port });

      this.wss.on("connection", (ws: any, req: any) => {
        let clientId = "";
        let currentRoom: RelayRoom<any, any> | null = null;

        ws.on("message", async (data: Buffer) => {
          try {
            const text = data.toString();
            const msg = deserializeMessage(text);

            switch (msg.type) {
              case "join": {
                const { room, playerId } = msg as JoinMessage;
                clientId = playerId;

                let roomInstance = this.rooms.get(room);
                if (!roomInstance) {
                  const options = this.createRoom(room);
                  roomInstance = new RelayRoom(room, options);
                  await roomInstance.init(options);
                  this.rooms.set(room, roomInstance);
                }
                currentRoom = roomInstance;
                roomInstance.addClient(clientId, ws);
                break;
              }
              case "input": {
                if (currentRoom && clientId) {
                  currentRoom.handleInput(clientId, (msg as InputMessage<I>).tick, (msg as InputMessage<I>).input);
                }
                break;
              }
              case "sync": {
                if (currentRoom && clientId) {
                  currentRoom.handleSync(clientId, (msg as SyncMessage).tick);
                }
                break;
              }
            }
          } catch (e) {
            console.error("Relay message error:", e);
            ws.send(serializeMessage({ type: "error", message: String(e) }));
          }
        });

        ws.on("close", () => {
          if (currentRoom && clientId) {
            currentRoom.removeClient(clientId);
          }
        });
      });

      this.wss.on("listening", () => resolve());
    });
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      if (this.wss) {
        this.wss.close(() => resolve());
      } else {
        resolve();
      }
    });
  }

  getRoom(roomId: string): RelayRoom<S, I> | undefined {
    return this.rooms.get(roomId);
  }
}

export class RelayRoom<S, I> {
  private session: any; // RollbackSession<S, I>
  private clients = new Map<string, RelayClient>();
  private tickTimer: any = null;
  private tickRate: number;

  constructor(
    public readonly roomId: string,
    options: RelayRoomOptions<S, I>
  ) {
    this.tickRate = options.tickRate ?? 60;
  }

  async init(options: RelayRoomOptions<S, I>): Promise<void> {
    const { RollbackSession } = await import("./index.js");
    this.session = new RollbackSession(
      options.initialState,
      options.simulate,
      options.predict,
      options.players,
      120
    );
    this.startTickLoop();
  }

  private startTickLoop(): void {
    const dt = 1 / this.tickRate;
    this.tickTimer = setInterval(() => {
      this.session.advance();
      this.broadcastSnapshot();
    }, dt * 1000);
  }

  addClient(playerId: string, ws: any): void {
    const client: RelayClient = { id: playerId, ws, playerId };
    this.clients.set(playerId, client);

    // Send welcome message with current state
    const welcome = {
      type: "welcome",
      playerId,
      tick: this.session.currentTick,
      state: this.session.currentState,
      players: this.session["players"] as string[],
    };
    ws.send(serializeMessage(welcome));

    // Notify other players
    this.broadcastToOthers(playerId, { type: "playerJoined", playerId });
  }

  removeClient(playerId: string): void {
    this.clients.delete(playerId);
    this.broadcast({ type: "playerLeft", playerId });
  }

  handleInput(playerId: string, tick: number, input: I): void {
    this.session.submitInput(playerId, tick, input);
    // Acknowledge input
    const client = this.clients.get(playerId);
    if (client) {
      client.ws.send(serializeMessage({ type: "inputAck", tick, playerId }));
    }
  }

  handleSync(playerId: string, tick: number): void {
    const snapshot = this.session["history"].get(tick);
    if (snapshot) {
      const client = this.clients.get(playerId);
      if (client) {
        client.ws.send(serializeMessage({ type: "snapshot", tick, state: snapshot }));
      }
    }
  }

  broadcast(message: TransportMessage): void {
    const data = serializeMessage(message);
    for (const client of this.clients.values()) {
      if (client.ws.readyState === 1) { // WebSocket.OPEN
        client.ws.send(data);
      }
    }
  }

  broadcastToOthers(excludePlayerId: string, message: TransportMessage): void {
    const data = serializeMessage(message);
    for (const [playerId, client] of this.clients) {
      if (playerId !== excludePlayerId && client.ws.readyState === 1) {
        client.ws.send(data);
      }
    }
  }

  private broadcastSnapshot(): void {
    const snapshot = this.session.latest();
    if (snapshot) {
      this.broadcast({ type: "snapshot", tick: snapshot.tick, state: snapshot.state });
    }
  }

  close(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    for (const client of this.clients.values()) {
      client.ws.close();
    }
    this.clients.clear();
  }
}