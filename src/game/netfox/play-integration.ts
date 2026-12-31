/**
 * Netfox PlaySession Integration
 *
 * Connects the Netfox transport layer (WebSocket client + relay server) with the
 * PlaySession deterministic simulation for multiplayer gameplay.
 *
 * The integration provides:
 * - NetfoxPlayClient: client-side integration that sends inputs and receives snapshots
 * - NetfoxPlayServer: server-side integration that runs the authoritative PlaySession
 * - State serialization for network transmission
 */

import { PlaySession, PlayInput, PlayPose } from '../runtime/play-session.js';
import { NetfoxClient } from './index.js';
import { RollbackSession } from './index.js';

// ---------------------------------------------------------------------------
// State serialization for network transmission
// ---------------------------------------------------------------------------

/** Serializable subset of PlaySession state for snapshots. */
export interface PlaySnapshotState {
  tick: number;
  entities: Map<string, { pose: PlayPose; grounded?: boolean }>;
  characterEntityId: string | null;
  animationStates: Map<string, { state: string; phase: number; transitionProgress: number }>;
  crowdStates: Map<string, { position: [number, number, number]; velocity: [number, number, number]; destination: [number, number, number] | null; moving: boolean }>;
}

/** Serializable input for network transmission. */
export interface PlayNetworkInput {
  direction?: [number, number];
  jump?: boolean;
}

/** Network message types for PlaySession integration. */
export interface PlayJoinMessage {
  type: 'playJoin';
  room: string;
  playerId: string;
}

export interface PlayInputMessage {
  type: 'playInput';
  tick: number;
  input: PlayNetworkInput;
}

export interface PlaySnapshotMessage {
  type: 'playSnapshot';
  state: PlaySnapshotState;
}

export interface PlayWelcomeMessage {
  type: 'playWelcome';
  playerId: string;
  tick: number;
  state: PlaySnapshotState;
  players: string[];
}

export interface PlayPlayerJoinedMessage {
  type: 'playPlayerJoined';
  playerId: string;
}

export interface PlayPlayerLeftMessage {
  type: 'playPlayerLeft';
  playerId: string;
}

export interface PlaySyncMessage {
  type: 'playSync';
  tick: number;
}

export interface PlayErrorMessage {
  type: 'playError';
  message: string;
}

export type PlayClientMessage = PlayJoinMessage | PlayInputMessage | PlaySyncMessage;
export type PlayServerMessage = PlayWelcomeMessage | PlaySnapshotMessage | PlayPlayerJoinedMessage | PlayPlayerLeftMessage | PlayErrorMessage;

// ---------------------------------------------------------------------------
// Client-side integration
// ---------------------------------------------------------------------------

export interface NetfoxPlayClientOptions {
  /** Netfox transport client. */
  transport: NetfoxClient<PlaySnapshotState, PlayNetworkInput>;
  /** Local player's entity ID in the scene. */
  localPlayerEntityId: string;
  /** Called when a snapshot is received from the server. */
  onSnapshot?: (state: PlaySnapshotState) => void;
  /** Called when another player joins. */
  onPlayerJoined?: (playerId: string) => void;
  /** Called when another player leaves. */
  onPlayerLeft?: (playerId: string) => void;
  /** Called on connection error. */
  onError?: (message: string) => void;
}

/**
 * Client-side Netfox integration for PlaySession.
 * Handles sending local inputs and receiving authoritative snapshots from the server.
 */
export class NetfoxPlayClient {
  private transport: NetfoxClient<PlaySnapshotState, PlayNetworkInput>;
  private pendingInputs = new Map<number, PlayNetworkInput>();
  private lastAckedTick = -1;
  private lastReceivedTick = -1;
  private interpolatedState: PlaySnapshotState | null = null;

  private onSnapshotCb?: (state: PlaySnapshotState) => void;
  private onPlayerJoinedCb?: (playerId: string) => void;
  private onPlayerLeftCb?: (playerId: string) => void;
  private onErrorCb?: (message: string) => void;

  private unsubscribeWelcome: (() => void) | null = null;
  private unsubscribeSnapshot: (() => void) | null = null;
  private unsubscribeInputAck: (() => void) | null = null;
  private unsubscribePlayerJoined: (() => void) | null = null;
  private unsubscribePlayerLeft: (() => void) | null = null;
  private unsubscribeError: (() => void) | null = null;

  constructor(options: NetfoxPlayClientOptions) {
    this.transport = options.transport;
    this.onSnapshotCb = options.onSnapshot;
    this.onPlayerJoinedCb = options.onPlayerJoined;
    this.onPlayerLeftCb = options.onPlayerLeft;
    this.onErrorCb = options.onError;

    this.setupListeners();
  }

  private setupListeners(): void {
    this.unsubscribeWelcome = this.transport.on<PlayWelcomeMessage>('welcome', (msg) => {
      this.lastReceivedTick = msg.tick;
      this.interpolatedState = msg.state;
      if (this.onSnapshotCb) this.onSnapshotCb(msg.state);
    });

    this.unsubscribeSnapshot = this.transport.on<PlaySnapshotMessage>('snapshot', (msg) => {
      this.lastReceivedTick = msg.state.tick;
      this.interpolatedState = msg.state;
      if (this.onSnapshotCb) this.onSnapshotCb(msg.state);
    });

    this.unsubscribeInputAck = this.transport.on<any>('inputAck', (msg) => {
      this.lastAckedTick = Math.max(this.lastAckedTick, msg.tick);
      // Clean up acknowledged inputs
      for (const [tick] of this.pendingInputs) {
        if (tick <= msg.tick) this.pendingInputs.delete(tick);
      }
    });

    this.unsubscribePlayerJoined = this.transport.on<PlayPlayerJoinedMessage>('playerJoined', (msg) => {
      if (this.onPlayerJoinedCb) this.onPlayerJoinedCb(msg.playerId);
    });

    this.unsubscribePlayerLeft = this.transport.on<PlayPlayerLeftMessage>('playerLeft', (msg) => {
      if (this.onPlayerLeftCb) this.onPlayerLeftCb(msg.playerId);
    });

    this.unsubscribeError = this.transport.on<PlayErrorMessage>('error', (msg) => {
      if (this.onErrorCb) this.onErrorCb(msg.message);
    });
  }

  /** Connect to the Netfox relay server. */
  async connect(): Promise<void> {
    await this.transport.connect();
  }

  /** Send local input for the current tick. */
  sendInput(tick: number, input: PlayInput): void {
    const netInput: PlayNetworkInput = {
      direction: input.direction,
      jump: input.jump,
    };
    this.pendingInputs.set(tick, netInput);
    this.transport.sendInput(tick, netInput);
  }

  /** Request a state sync from the server (for late join or desync recovery). */
  requestSync(tick: number): void {
    this.transport.requestSync(tick);
  }

  /** Get the latest authoritative state from the server. */
  getLatestState(): PlaySnapshotState | null {
    return this.interpolatedState;
  }

  /** Get the last acknowledged tick from the server. */
  getLastAckedTick(): number {
    return this.lastAckedTick;
  }

  /** Get the last received snapshot tick. */
  getLastReceivedTick(): number {
    return this.lastReceivedTick;
  }

  /** Get pending (unacknowledged) inputs for rollback. */
  getPendingInputs(): Map<number, PlayNetworkInput> {
    return new Map(this.pendingInputs);
  }

  /** Disconnect from the server. */
  disconnect(): void {
    this.transport.disconnect();
    this.cleanup();
  }

  /** Check if connected to the server. */
  get connected(): boolean {
    return this.transport.connected;
  }

  private cleanup(): void {
    this.unsubscribeWelcome?.();
    this.unsubscribeSnapshot?.();
    this.unsubscribeInputAck?.();
    this.unsubscribePlayerJoined?.();
    this.unsubscribePlayerLeft?.();
    this.unsubscribeError?.();
    this.unsubscribeWelcome = null;
    this.unsubscribeSnapshot = null;
    this.unsubscribeInputAck = null;
    this.unsubscribePlayerJoined = null;
    this.unsubscribePlayerLeft = null;
    this.unsubscribeError = null;
  }
}

// ---------------------------------------------------------------------------
// Server-side integration
// ---------------------------------------------------------------------------

export interface NetfoxPlayServerOptions<S> {
  /** Creates the initial PlaySession state. */
  createInitialState: () => S;
  /** Simulation function for RollbackSession. */
  simulate: (state: S, inputs: ReadonlyMap<string, PlayNetworkInput>, tick: number) => S;
  /** Prediction function for missing inputs. */
  predict: (previous: PlayNetworkInput | undefined) => PlayNetworkInput;
  /** Player IDs that can join this session. */
  players: string[];
  /** Tick rate (default 60 Hz). */
  tickRate?: number;
}

/**
 * Server-side Netfox integration for PlaySession.
 * Runs the authoritative RollbackSession and broadcasts snapshots.
 */
export class NetfoxPlayServer<S extends PlaySnapshotState> {
  private rollbackSession: RollbackSession<S, PlayNetworkInput>;
  private tickRate: number;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private clients = new Map<string, { ws: any; playerId: string }>();
  private onBroadcast: ((message: PlayServerMessage) => void) | null = null;

  constructor(options: NetfoxPlayServerOptions<S>) {
    this.tickRate = options.tickRate ?? 60;
    this.rollbackSession = new RollbackSession<S, PlayNetworkInput>(
      options.createInitialState(),
      options.simulate,
      options.predict,
      options.players,
      120
    );
  }

  /** Set the broadcast callback (called by the relay server). */
  setBroadcastCallback(cb: (message: PlayServerMessage) => void): void {
    this.onBroadcast = cb;
  }

  /** Start the simulation tick loop. */
  start(): void {
    if (this.tickTimer) return;
    const dt = 1 / this.tickRate;
    this.tickTimer = setInterval(() => {
      this.tick();
    }, dt * 1000);
  }

  /** Stop the simulation tick loop. */
  stop(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  /** Advance the simulation by one tick and broadcast snapshot. */
  tick(): void {
    const state = this.rollbackSession.advance();
    this.broadcastSnapshot(state);
  }

  /** Handle input from a client. */
  handleInput(playerId: string, tick: number, input: PlayNetworkInput): void {
    this.rollbackSession.submitInput(playerId, tick, input);
  }

  /** Handle sync request from a client. */
  handleSync(playerId: string, tick: number): void {
    const state = this.rollbackSession.stateAt(tick);
    if (state !== undefined && this.onBroadcast) {
      // Send sync response directly to requesting client
      this.sendToPlayer(playerId, { type: 'playSnapshot', state });
    }
  }

  /** Add a new player to the session. */
  addPlayer(playerId: string, ws: any): void {
    this.clients.set(playerId, { ws, playerId });
    
    // Send welcome with current state
    const welcome: PlayWelcomeMessage = {
      type: 'playWelcome',
      playerId,
      tick: this.rollbackSession.currentTick,
      state: this.rollbackSession.currentState,
      players: [...this.clients.keys()],
    };
    this.sendToPlayer(playerId, welcome);

    // Notify others
    this.broadcastToOthers(playerId, { type: 'playPlayerJoined', playerId });
  }

  /** Remove a player from the session. */
  removePlayer(playerId: string): void {
    this.clients.delete(playerId);
    this.broadcast({ type: 'playPlayerLeft', playerId });
  }

  /** Get the current rollback session for inspection. */
  getSession(): RollbackSession<S, PlayNetworkInput> {
    return this.rollbackSession;
  }

  private broadcastSnapshot(state: S): void {
    this.broadcast({ type: 'playSnapshot', state });
  }

  private broadcast(message: PlayServerMessage): void {
    if (!this.onBroadcast) return;
    this.onBroadcast(message);
  }

  private broadcastToOthers(excludePlayerId: string, message: PlayServerMessage): void {
    if (!this.onBroadcast) return;
    for (const [playerId, _client] of this.clients) {
      if (playerId !== excludePlayerId) {
        this.sendToPlayer(playerId, message);
      }
    }
  }

  private sendToPlayer(playerId: string, message: PlayServerMessage): void {
    const client = this.clients.get(playerId);
    if (client && client.ws?.readyState === 1) { // WebSocket.OPEN
      client.ws.send(JSON.stringify(message));
    }
  }
}

// ---------------------------------------------------------------------------
// State serialization helpers
// ---------------------------------------------------------------------------

/** Convert PlaySession state to serializable snapshot. */
export function serializePlaySession(session: PlaySession): PlaySnapshotState {
  const entities = new Map<string, { pose: PlayPose; grounded?: boolean }>();
  
  for (const [entityId, pose] of session.overrides) {
    const grounded = entityId === session.characterEntityId ? session.grounded : undefined;
    entities.set(entityId, { pose, grounded });
  }

  const animationStates = new Map<string, { state: string; phase: number; transitionProgress: number }>();
  for (const [entityId] of session.animationMachinesReadonly()) {
    const pose = session.animationState(entityId);
    if (pose) {
      animationStates.set(entityId, pose);
    }
  }

  const crowdStates = new Map<string, { position: [number, number, number]; velocity: [number, number, number]; destination: [number, number, number] | null; moving: boolean }>();
  for (const [entityId] of (session as any).crowdAgents) {
    const state = session.crowdAgentState(entityId);
    if (state) {
      crowdStates.set(entityId, {
        position: state.position as [number, number, number],
        velocity: state.velocity as [number, number, number],
        destination: state.destination as [number, number, number] | null,
        moving: state.moving,
      });
    }
  }

  return {
    tick: 0, // Will be set by RollbackSession
    entities,
    characterEntityId: session.characterEntityId,
    animationStates,
    crowdStates,
  };
}

/** Apply a snapshot to a PlaySession for interpolation/rollback. */
export function applyPlaySnapshot(session: PlaySession, snapshot: PlaySnapshotState): void {
  // Apply entity poses
  for (const [entityId, { pose, grounded }] of snapshot.entities) {
    session.applyEntityPose(entityId, pose);
    if (grounded !== undefined) {
      session.setGrounded(grounded);
    }
  }
  
  // Apply crowd states - update agent destinations
  for (const [entityId, crowdState] of snapshot.crowdStates) {
    session.setCrowdAgentDestination(entityId, crowdState.destination);
  }
  
  // Animation states are read by the renderer via animationState() which reads from the machine's snapshot
  // The animation state machines are updated by the simulation each step
}

// ---------------------------------------------------------------------------
// NetfoxClient type extension for PlaySession
// ---------------------------------------------------------------------------

/** PlaySession-specific message handlers that can be added to a NetfoxClient. */
export interface PlayClientExtensions {
  onPlayWelcome(handler: (msg: PlayWelcomeMessage) => void): () => void;
  onPlaySnapshot(handler: (msg: PlaySnapshotMessage) => void): () => void;
  onPlayPlayerJoined(handler: (msg: PlayPlayerJoinedMessage) => void): () => void;
  onPlayPlayerLeft(handler: (msg: PlayPlayerLeftMessage) => void): () => void;
  onPlayError(handler: (msg: PlayErrorMessage) => void): () => void;
  sendPlayInput(tick: number, input: PlayNetworkInput): void;
  requestPlaySync(tick: number): void;
}

/** Add PlaySession-specific helpers to a NetfoxClient. */
export function extendNetfoxClientForPlay(client: NetfoxClient<PlaySnapshotState, PlayNetworkInput>): PlayClientExtensions {
  return {
    onPlayWelcome: (handler: (msg: PlayWelcomeMessage) => void) => client.on('playWelcome', handler),
    onPlaySnapshot: (handler: (msg: PlaySnapshotMessage) => void) => client.on('playSnapshot', handler),
    onPlayPlayerJoined: (handler: (msg: PlayPlayerJoinedMessage) => void) => client.on('playPlayerJoined', handler),
    onPlayPlayerLeft: (handler: (msg: PlayPlayerLeftMessage) => void) => client.on('playPlayerLeft', handler),
    onPlayError: (handler: (msg: PlayErrorMessage) => void) => client.on('playError', handler),
    sendPlayInput: (tick: number, input: PlayNetworkInput) => client.sendInput(tick, input),
    requestPlaySync: (tick: number) => client.requestSync(tick),
  };
}