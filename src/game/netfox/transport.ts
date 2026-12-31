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
export interface NetfoxClientRetryOptions {
  /** How long to wait for the server's welcome after joining before resending the join (ms). */
  joinRetryMs?: number;
  /** Join resends before the socket is dropped and the reconnect path takes over. */
  maxJoinRetries?: number;
}

export class NetfoxClient<S, I> {
  private ws: WebSocket | null = null;
  private url: string;
  private room: string;
  private playerId: string;
  private reconnecting = false;
  private closedByUser = false;
  private reconnectDelay = 1000;
  private maxReconnectDelay = 30000;
  private listeners = new Map<string, Set<(msg: unknown) => void>>();
  /** Messages sent while disconnected, flushed on the next open (bounded; oldest dropped first). */
  private outbox: TransportMessage[] = [];
  private wsFactory: ((url: string) => WebSocket) | null;
  /** Join handshake watchdog state: a lost join must not leave the client connected but unknown. */
  private joinRetries = 0;
  private joinWatchdog: ReturnType<typeof setTimeout> | null = null;
  private awaitingWelcome = false;
  private readonly retryOptions: Required<NetfoxClientRetryOptions>;

  constructor(url: string, room: string, playerId: string, wsFactory?: (url: string) => WebSocket, retryOptions?: NetfoxClientRetryOptions) {
    this.url = url;
    this.room = room;
    this.playerId = playerId;
    this.wsFactory = wsFactory ?? null;
    this.retryOptions = {
      joinRetryMs: retryOptions?.joinRetryMs ?? 3000,
      maxJoinRetries: retryOptions?.maxJoinRetries ?? 3,
    };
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

      // The factory hook exists so tests (and fault-injection harnesses) can wrap the socket with
      // latency/loss; production uses the global WebSocket.
      this.ws = this.wsFactory ? this.wsFactory(this.url) : new WebSocket(this.url);
      this.ws.binaryType = "arraybuffer";

      this.ws.onopen = () => {
        this.closedByUser = false;
        this.reconnecting = false;
        this.reconnectDelay = 1000;
        this.joinRetries = 0;
        // Send join message, then anything queued during the dropout.
        this.send({ type: "join", room: this.room, playerId: this.playerId });
        this.flushOutbox();
        // Production join retry: a lost join message means no welcome ever arrives, so watch for
        // it and resend — the caller and the tests never have to retry the handshake.
        this.armJoinWatchdog();
        resolve();
      };

      this.ws.onmessage = (event) => {
        try {
          const text = typeof event.data === "string" ? event.data : new TextDecoder().decode(event.data);
          const msg = deserializeMessage(text);
          if (msg.type === "welcome") this.disarmJoinWatchdog();
          this.emit(msg.type, msg);
        } catch (e) {
          console.error("Failed to parse message:", e);
        }
      };

      this.ws.onclose = () => {
        this.ws = null;
        this.disarmJoinWatchdog();
        this.emit("close", undefined);
        // A deliberate disconnect() must stay disconnected; only unexpected drops reconnect.
        if (!this.reconnecting && !this.closedByUser) this.scheduleReconnect();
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
    if (this.closedByUser) return;
    this.reconnecting = true;
    setTimeout(() => {
      this.connect().catch(() => this.scheduleReconnect());
      this.reconnectDelay = Math.min(this.reconnectDelay * 2, this.maxReconnectDelay);
    }, this.reconnectDelay);
  }

  send(message: TransportMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(serializeMessage(message));
      return;
    }
    // Queue while disconnected (bounded; oldest dropped first) and flush on the next open, so
    // inputs sent during a brief dropout are not silently lost.
    this.outbox.push(message);
    if (this.outbox.length > 256) this.outbox.splice(0, this.outbox.length - 256);
  }

  private flushOutbox(): void {
    const pending = this.outbox;
    this.outbox = [];
    for (const message of pending) this.send(message);
  }

  /**
   * Production join retry. The server answers a join with a welcome; if the join message (or the
   * answer) is lost, no welcome means the room does not know we exist. After joinRetryMs the join
   * is resent, up to maxJoinRetries times; after that the socket is dropped and the existing
   * reconnect path takes over — every reconnect re-joins on open, so a client behind a lossy
   * network gets into the room without any caller-side retry logic.
   */
  private armJoinWatchdog(): void {
    this.disarmJoinWatchdog();
    this.awaitingWelcome = true;
    this.joinWatchdog = setTimeout(() => this.onJoinWatchdog(), this.retryOptions.joinRetryMs);
  }

  private disarmJoinWatchdog(): void {
    this.awaitingWelcome = false;
    if (this.joinWatchdog !== null) {
      clearTimeout(this.joinWatchdog);
      this.joinWatchdog = null;
    }
  }

  private onJoinWatchdog(): void {
    this.joinWatchdog = null;
    if (!this.awaitingWelcome || this.closedByUser) return;
    if (this.joinRetries >= this.retryOptions.maxJoinRetries) {
      // Give up on this socket; onclose schedules the reconnect, which re-joins on open.
      const ws = this.ws;
      if (ws) ws.close();
      return;
    }
    this.joinRetries++;
    this.send({ type: "join", room: this.room, playerId: this.playerId });
    this.armJoinWatchdog();
  }

  sendInput(tick: number, input: I): void {
    this.send({ type: "input", tick, input });
  }

  requestSync(tick: number): void {
    this.send({ type: "sync", tick });
  }

  disconnect(): void {
    this.closedByUser = true;
    this.reconnecting = false;
    this.disarmJoinWatchdog();
    this.outbox.length = 0;
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.close();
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

  /** Starts listening and resolves with the actually bound port (0 asks the OS for an ephemeral one). */
  async start(port: number): Promise<number> {
    return new Promise((resolve, reject) => {
      // Dynamic import for ws package (Node.js only)
      import("ws").then(({ WebSocketServer }) => {
      this.wss = new WebSocketServer({ port });
      this.wss.on("error", reject);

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

      this.wss.on("listening", () => {
        const address = this.wss.address();
        resolve(address && typeof address === "object" ? address.port : port);
      });
      }).catch(reject);
    });
  }

  stop(): Promise<void> {
    // Rooms run their own tick timers; stop them with the server so nothing keeps ticking or
    // broadcasting after shutdown.
    for (const room of this.rooms.values()) room.close();
    this.rooms.clear();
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

    // Send welcome message with current state. The roster lists the clients actually connected to
    // the room (the joiner included — it was added just above), not the session's configured
    // player list: a late joiner needs to know who is really here.
    const welcome = {
      type: "welcome",
      playerId,
      tick: this.session.currentTick,
      state: this.session.currentState,
      players: [...this.clients.keys()],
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
    const state = this.session.stateAt(tick);
    if (state !== undefined) {
      const client = this.clients.get(playerId);
      if (client) {
        client.ws.send(serializeMessage({ type: "snapshot", tick, state }));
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