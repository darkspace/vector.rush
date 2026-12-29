/***********************************************************************************
Description: Multiplayer client for vector.rush.
Handles matchmaking requests ('private' and 'public'), authoritative 30 Hz state
ticks, turn/jump request packets (the server is the sole authority over vehicle
mechanics), profile/color updates, respawning, and chat. A `GameBackend` carries
the messages.
***********************************************************************************/

import {
	BINARY_MSG_STATE_TICK,
	INTERP_DELAY_TICKS,
	PROTOCOL_VERSION,
	STATE_TICK_HEADER_BYTES,
	TICK_RATE_HZ,
	decodeStateTickBinary,
	type PlayStyleWire
} from '../shared/protocol.js';
import type { GameBackend, GameBackendHandlers } from './gameBackend.js';

/** A turn / strafe / jump request for the authoritative server. */
export interface DriveRequestMsg {
	/** Relative turn: 1 = left, -1 = right, 0 = none. */
	turnDir: number;
	/** Absolute target heading (overhead camera), or null. */
	targetDir: number | null;
	jump: boolean;
	/** True when Shift strafe modifier is held to teleport 1 lane laterally on a speedpad. */
	strafe?: boolean;
	/** True when holding Down / Left Trigger to reduce base speed by 50%. */
	slowdown?: boolean;
	/** True when holding Up / Right Trigger to increase base speed by 50%. */
	speedup?: boolean;
}

/**
 * Maps local time onto the server's fixed-rate tick timeline and produces a smooth,
 * monotonic fractional render tick that trails the newest received tick by
 * INTERP_DELAY_TICKS, so vehicles interpolate between samples at constant velocity.
 * Network jitter only moves a target offset; the applied offset slews toward it at
 * no more than MAX_CLOCK_SLEW of real-time rate, keeping on-screen speed constant.
 */
const MAX_CLOCK_SLEW = 0.005;
const JITTER_DEADBAND_TICKS = 0.5;
const PROPORTIONAL_CLOCK_SLEW = 0.08;
const MAX_OFFSET_DRIFT_TICKS = 2.0;

export class ServerTickClock {
	private targetOffset = 0.0; // filtered estimate of serverTick - localTicks(now)
	private offset = 0.0; // applied (slew-limited) offset
	private initialized = false;
	private latestTick = 0;
	private lastRenderTick = 0.0;
	private lastLocalTicks = 0.0;
	private lastPacketLocalTicks = 0.0;
	private timeScale = 1.0;
	private baseLocalTicks = 0.0;
	private baseNowMs = 0.0;
	private interpDelayTicks: number = INTERP_DELAY_TICKS;

	public setTimeScale(scale: number, nowMs: number): void {
		if (scale < 0 || isNaN(scale)) return;
		if (this.initialized) {
			this.baseLocalTicks = this.localTicks(nowMs);
			this.baseNowMs = nowMs;
			this.lastLocalTicks = this.baseLocalTicks;
			this.lastPacketLocalTicks = this.baseLocalTicks;
			this.targetOffset = this.latestTick - this.baseLocalTicks;
			this.offset = this.targetOffset;
		}
		this.timeScale = scale;
	}

	public getTimeScale(): number {
		return this.timeScale;
	}

	public setInterpDelayTicks(ticks: number): void {
		if (isNaN(ticks) || ticks < 0 || ticks > 10) return;
		this.interpDelayTicks = ticks;
	}

	public getInterpDelayTicks(): number {
		return this.interpDelayTicks;
	}

	public getDefaultInterpDelayTicks(): number {
		return INTERP_DELAY_TICKS;
	}

	public resetToDefaultInterpDelayTicks(): number {
		this.interpDelayTicks = INTERP_DELAY_TICKS;
		return this.interpDelayTicks;
	}

	public getInitialInterpDelayTicks(): number {
		return this.getDefaultInterpDelayTicks();
	}

	public resetToInitialInterpDelayTicks(): number {
		return this.resetToDefaultInterpDelayTicks();
	}

	private localTicks(nowMs: number): number {
		return this.baseLocalTicks + ((nowMs - this.baseNowMs) * TICK_RATE_HZ * this.timeScale) / 1000.0;
	}

	public reset(serverTick: number, nowMs: number): void {
		this.baseNowMs = nowMs;
		this.baseLocalTicks = 0.0;
		this.lastLocalTicks = this.localTicks(nowMs);
		this.lastPacketLocalTicks = this.lastLocalTicks;
		this.targetOffset = serverTick - this.lastLocalTicks;
		this.offset = this.targetOffset;
		this.latestTick = serverTick;
		this.lastRenderTick = serverTick - this.interpDelayTicks;
		this.initialized = true;
	}

	public onServerTick(serverTick: number, nowMs: number): void {
		if (!this.initialized || serverTick < this.latestTick - TICK_RATE_HZ) {
			this.reset(serverTick, nowMs);
			return;
		}
		if (serverTick < this.latestTick) {
			return;
		}
		const local = this.localTicks(nowMs);
		const elapsedLocal = Math.max(0.0, local - this.lastPacketLocalTicks);
		const elapsedServer = Math.max(0, serverTick - this.latestTick);
		this.lastPacketLocalTicks = local;

		const est = serverTick - local;
		const diff = est - this.targetOffset;
		const isBurstCatchup = elapsedServer > 0 && elapsedLocal < elapsedServer * 0.5;

		if (Math.abs(diff) > 10.0 || Math.abs(est - this.offset) > 10.0) {
			// Large discontinuity (e.g. tab was suspended): re-sync immediately
			this.targetOffset = est;
			this.offset = est;
		} else if (diff > 0.0) {
			if (isBurstCatchup) {
				// Draining a queued packet burst: newer packet supersedes stale earlier packet in the burst
				this.targetOffset = est;
				if (this.offset < est) {
					this.offset = Math.min(est, this.offset + diff);
				}
			} else {
				// Earliest-arriving packets define the timeline (quick adapt upward)
				this.targetOffset += diff * (diff > 2.0 ? 0.25 : 0.1);
			}
		} else {
			// Late (jittered) packets only nudge the timeline very slowly
			this.targetOffset += diff * 0.01;
		}

		const offsetErr = this.targetOffset - this.offset;
		if (Math.abs(offsetErr) > MAX_OFFSET_DRIFT_TICKS) {
			this.offset =
				offsetErr > 0.0
					? this.targetOffset - MAX_OFFSET_DRIFT_TICKS
					: this.targetOffset + MAX_OFFSET_DRIFT_TICKS;
		}

		this.latestTick = Math.max(this.latestTick, serverTick);
	}

	public getRenderTick(nowMs: number): number {
		if (!this.initialized) return 0.0;
		const local = this.localTicks(nowMs);
		const deltaLocal = Math.max(0.0, local - this.lastLocalTicks);
		this.lastLocalTicks = local;

		const err = this.targetOffset - this.offset;
		if (Math.abs(err) > MAX_OFFSET_DRIFT_TICKS) {
			this.offset =
				err > 0.0
					? this.targetOffset - MAX_OFFSET_DRIFT_TICKS
					: this.targetOffset + MAX_OFFSET_DRIFT_TICKS;
		}
		const clampedErr = this.targetOffset - this.offset;
		const absClampedErr = Math.abs(clampedErr);
		const slewRate =
			absClampedErr > JITTER_DEADBAND_TICKS
				? MAX_CLOCK_SLEW + (absClampedErr - JITTER_DEADBAND_TICKS) * PROPORTIONAL_CLOCK_SLEW
				: MAX_CLOCK_SLEW;
		const maxSlew = deltaLocal * slewRate;
		this.offset += Math.max(-maxSlew, Math.min(maxSlew, clampedErr));

		let t = local + this.offset - this.interpDelayTicks;
		if (t > this.latestTick) t = this.latestTick;
		if (t < this.lastRenderTick) t = this.lastRenderTick;
		this.lastRenderTick = t;
		return t;
	}
}

export interface NetworkCallbacks {
	onMatchJoined?: (msg: any) => void;
	onJoinRejected?: (msg: any) => void;
	onStateTick?: (msg: any) => void;
	onStateTickBinary?: (view: DataView, byteLength: number) => void;
	onPlayerJoined?: (msg: any) => void;
	onPlayerLeft?: (msg: any) => void;
	onPlayerUpdated?: (msg: any) => void;
	onPlayerRespawned?: (msg: any) => void;
	onPlayerRewound?: (msg: any) => void;
	onMinigameRoundStart?: (msg: any) => void;
	onWormUpdate?: (msg: any) => void;
	onSeekerUpdate?: (msg: any) => void;
	onCreatureUpdate?: (msg: any) => void;
	onSessionSummary?: (msg: any) => void;
	onSessionSummaryReady?: (msg: any) => void;
	onSessionReset?: (msg: any) => void;
	onTimeScale?: (msg: any) => void;
	onColorRejected?: (msg: any) => void;
	onChat?: (msg: any) => void;
	onPointAward?: (msg: any) => void;
	onLeaderboard?: (msg: any) => void;
	onEjected?: (msg: any) => void;
	onPong?: (rttMs: number, msg: any) => void;
	onConnect?: () => void;
	onDisconnect?: () => void;
	onProtocolMismatch?: (serverVersion: number | undefined, clientVersion: number) => void;
}

export function getOrCreateClientId(): string {
	if (typeof window === 'undefined' || !window.localStorage) {
		return 'vr_anonymous_client';
	}
	const KEY = 'vector_rush_client_id';
	let id = window.localStorage.getItem(KEY);
	if (!id || id.trim().length === 0) {
		if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
			id = crypto.randomUUID();
		} else {
			id = 'vr_' + Math.random().toString(36).substring(2, 12) + '_' + Date.now().toString(36);
		}
		window.localStorage.setItem(KEY, id);
	}
	return id;
}

export class MultiplayerClient {
	private protocolMismatch = false;
	private serverProtocolVersion: number | undefined = undefined;
	private seq = 0;
	private pingSeq = 0;
	private pendingPings: Map<number, { sentAt: number; callback?: (rttMs: number) => void }> = new Map();
	private pendingJoinMsg: any = null;
	private callbacks: NetworkCallbacks = {};
	private localPlayerId = 1;
	private currentMatchId = '';
	private currentMode = 'private';
	private readonly backendHandlers: GameBackendHandlers = {
		onReady: () => this.handleReady(),
		onMessage: (msg) => this.handleServerMessage(msg),
		onBinary: (view) => this.handleBinaryServerMessage(view),
		onClose: () => {
			this.clearMatch();
			if (this.callbacks.onDisconnect) {
				this.callbacks.onDisconnect();
			}
		},
		onProtocolMismatch: (serverVersion) => {
			this.clearMatch();
			this.pendingJoinMsg = null;
			this.protocolMismatch = true;
			this.serverProtocolVersion = serverVersion;
			this.reportProtocolMismatch();
		}
	};

	constructor(private readonly backend: GameBackend) {}

	public setCallbacks(callbacks: NetworkCallbacks): void {
		this.callbacks = { ...this.callbacks, ...callbacks };
	}

	public isConnected(): boolean {
		return this.backend.isReady();
	}

	public hasProtocolMismatch(): boolean {
		return this.protocolMismatch;
	}

	/** Name of the server region in use, if there is one. */
	public getRegionName(): string | null {
		return this.backend.getRegionName();
	}

	public getLocalPlayerId(): number {
		return this.localPlayerId;
	}

	public getCurrentMatchId(): string {
		return this.currentMatchId;
	}

	public getCurrentMode(): string {
		return this.currentMode;
	}

	private clearMatch(): void {
		this.currentMatchId = '';
		this.currentMode = '';
		this.pendingPings.clear();
	}

	private reportProtocolMismatch(): void {
		if (this.callbacks.onProtocolMismatch) {
			this.callbacks.onProtocolMismatch(this.serverProtocolVersion, PROTOCOL_VERSION);
		}
	}

	public connect(): void {
		if (this.protocolMismatch) {
			this.pendingJoinMsg = null;
			this.reportProtocolMismatch();
			return;
		}
		this.backend.connect(this.backendHandlers);
	}

	public disconnect(): void {
		this.pendingJoinMsg = null;
		this.clearMatch();
		this.backend.disconnect();
	}

	public leaveMatch(): void {
		this.pendingJoinMsg = null;
		this.currentMatchId = '';
		this.currentMode = '';
		if (this.isConnected()) {
			this.backend.send({ type: 'leave_match' });
		}
	}

	public joinMatch(
		mode: string,
		name: string,
		preferredColor: number,
		vehicle = 'PROTOTYPE',
		playStyle: PlayStyleWire = 'manual',
		roomCode = ''
	): void {
		if (this.protocolMismatch) {
			this.reportProtocolMismatch();
			return;
		}
		this.currentMode = mode;
		const clientId = getOrCreateClientId();
		const cleanRoomCode = roomCode.trim().toUpperCase();
		const msg: Record<string, unknown> = {
			type: 'join_match',
			mode,
			name,
			preferredColor,
			vehicle,
			playStyle,
			clientId,
			protocolVersion: PROTOCOL_VERSION
		};
		if (cleanRoomCode.length > 0) {
			msg.roomCode = cleanRoomCode;
		}

		if (this.isConnected()) {
			this.backend.send(msg);
		} else {
			this.pendingJoinMsg = msg;
			this.connect();
		}
	}

	public setPlayStyle(playStyle: PlayStyleWire): void {
		if (this.isConnected()) {
			this.backend.send({
				type: 'set_play_style',
				playStyle
			});
		}
	}

	public getClientId(): string {
		return getOrCreateClientId();
	}

	public requestLeaderboard(): void {
		if (this.isConnected()) {
			this.backend.send({ type: 'get_leaderboard' });
			return;
		}
		if (this.currentMatchId && this.currentMode === 'private') {
			return;
		}
		void this.backend
			.fetchLeaderboard()
			.then((data) => {
				if (this.currentMatchId && this.currentMode === 'private') {
					return;
				}
				if (data && Array.isArray(data.leaderboard) && this.callbacks.onLeaderboard) {
					this.callbacks.onLeaderboard(data);
				}
			})
			.catch(() => {});
	}

	/** Sends a turn / strafe / jump request; returns its sequence number (acknowledged via `lastSeq`). */
	public sendInput(req: DriveRequestMsg): number {
		this.seq++;
		if (this.isConnected()) {
			this.backend.send({
				type: 'input',
				seq: this.seq,
				turnDir: req.turnDir,
				targetDir: req.targetDir,
				jump: req.jump,
				strafe: Boolean(req.strafe),
				slowdown: Boolean(req.slowdown),
				speedup: Boolean(req.speedup),
				skipMaterialize: false
			});
		}
		return this.seq;
	}

	/** Asks the server to skip the remaining materialization and start driving. */
	public sendSkipMaterialize(): void {
		this.seq++;
		if (this.isConnected()) {
			this.backend.send({
				type: 'input',
				seq: this.seq,
				turnDir: 0,
				targetDir: null,
				jump: false,
				skipMaterialize: true
			});
		}
	}

	public sendRespawn(name?: string): void {
		if (this.isConnected()) {
			const msg: { type: 'respawn'; name?: string } = { type: 'respawn' };
			if (typeof name === 'string' && name.trim().length > 0) {
				msg.name = name.trim();
			}
			this.backend.send(msg);
		}
	}

	public sendResetSession(): void {
		if (this.isConnected()) {
			this.backend.send({ type: 'reset_session' });
		}
	}

	public sendSummaryAck(): void {
		if (this.isConnected()) {
			this.backend.send({ type: 'summary_ack' });
		}
	}

	public sendRewind(seconds = 3.0): void {
		if (this.isConnected()) {
			this.backend.send({ type: 'rewind', seconds });
		}
	}

	public sendTimeScale(scale: number): void {
		if (this.isConnected()) {
			this.backend.send({ type: 'time_scale', scale });
		}
	}

	public sendMenuState(open: boolean, chatOpen = false): void {
		if (this.isConnected()) {
			this.backend.send({ type: 'menu_state', open: Boolean(open), chatOpen: Boolean(chatOpen) });
		}
	}

	public sendUpdateProfile(profile: any): void {
		if (this.isConnected()) {
			this.backend.send({
				type: 'update_profile',
				...profile
			});
		}
	}

	public sendChat(text: string): void {
		const trimmed = text.trim();
		if (!trimmed) return;
		if (this.isConnected()) {
			this.backend.send({
				type: 'chat',
				text: trimmed
			});
		}
	}

	public sendAddBot(
		config?: {
			name?: string;
			vehicle?: string;
			color?: number;
		} | string
	): void {
		if (this.isConnected()) {
			const payload: {
				type: string;
				name?: string;
				vehicle?: string;
				color?: number;
			} = { type: 'add_bot' };

			if (typeof config === 'string') {
				if (config) payload.vehicle = config;
			} else if (config) {
				if (config.name) payload.name = config.name;
				if (config.vehicle) payload.vehicle = config.vehicle;
				if (typeof config.color === 'number') payload.color = config.color;
			}
			this.backend.send(payload);
		}
	}

	public sendRemoveBot(): void {
		if (this.isConnected()) {
			this.backend.send({ type: 'remove_bot' });
		}
	}

	public sendSetSpectate(spectating: boolean): void {
		if (this.isConnected()) {
			this.backend.send({ type: 'set_spectate', spectating: Boolean(spectating) });
		}
	}

	public sendPing(callback?: (rttMs: number) => void): void {
		if (!this.isConnected()) return;
		const id = ++this.pingSeq;
		const sentAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
		this.pendingPings.set(id, { sentAt, callback });
		this.backend.send({
			type: 'ping',
			id,
			clientTime: sentAt
		});
	}

	private handleReady(): void {
		if (this.callbacks.onConnect) {
			this.callbacks.onConnect();
		}
		if (this.pendingJoinMsg) {
			const pending = this.pendingJoinMsg;
			this.pendingJoinMsg = null;
			this.backend.send(pending);
		} else {
			this.backend.send({ type: 'get_leaderboard' });
		}
	}

	private handleBinaryServerMessage(view: DataView): void {
		const byteLength = view.byteLength;
		if (!this.currentMatchId) return;
		if (byteLength < STATE_TICK_HEADER_BYTES) return;
		if (view.getUint8(0) === BINARY_MSG_STATE_TICK) {
			if (this.callbacks.onStateTickBinary) {
				this.callbacks.onStateTickBinary(view, byteLength);
			} else if (this.callbacks.onStateTick) {
				const decoded = decodeStateTickBinary(view, byteLength);
				if (decoded) {
					this.callbacks.onStateTick(decoded);
				}
			}
		}
	}

	private handleServerMessage(msg: any): void {
		switch (msg.type) {
			case 'match_joined':
				this.localPlayerId = msg.playerId;
				this.currentMatchId = msg.matchId;
				this.currentMode = msg.mode;
				if (this.callbacks.onMatchJoined) {
					this.callbacks.onMatchJoined(msg);
				}
				break;
			case 'join_rejected':
				this.currentMatchId = '';
				this.currentMode = '';
				if (this.callbacks.onJoinRejected) {
					this.callbacks.onJoinRejected(msg);
				}
				break;
			case 'state_tick':
				if (!this.currentMatchId) break;
				if (this.callbacks.onStateTick) {
					this.callbacks.onStateTick(msg);
				}
				break;
			case 'player_joined':
				if (!this.currentMatchId) break;
				if (this.callbacks.onPlayerJoined) {
					this.callbacks.onPlayerJoined(msg);
				}
				break;
			case 'player_left':
				if (!this.currentMatchId) break;
				if (this.callbacks.onPlayerLeft) {
					this.callbacks.onPlayerLeft(msg);
				}
				break;
			case 'player_updated':
				if (!this.currentMatchId) break;
				if (this.callbacks.onPlayerUpdated) {
					this.callbacks.onPlayerUpdated(msg);
				}
				break;
			case 'player_respawned':
				if (!this.currentMatchId) break;
				if (this.callbacks.onPlayerRespawned) {
					this.callbacks.onPlayerRespawned(msg);
				}
				break;
			case 'player_rewound':
				if (!this.currentMatchId) break;
				if (this.callbacks.onPlayerRewound) {
					this.callbacks.onPlayerRewound(msg);
				}
				break;
			case 'minigame_round_start':
				if (!this.currentMatchId) break;
				if (this.callbacks.onMinigameRoundStart) {
					this.callbacks.onMinigameRoundStart(msg);
				}
				break;
			case 'worm_update':
				if (!this.currentMatchId) break;
				if (this.callbacks.onWormUpdate) {
					this.callbacks.onWormUpdate(msg);
				}
				break;
			case 'seeker_update':
				if (!this.currentMatchId) break;
				if (this.callbacks.onSeekerUpdate) {
					this.callbacks.onSeekerUpdate(msg);
				}
				break;
			case 'creature_update':
				if (!this.currentMatchId) break;
				if (this.callbacks.onCreatureUpdate) {
					this.callbacks.onCreatureUpdate(msg);
				}
				break;
			case 'session_summary':
				if (!this.currentMatchId) break;
				if (this.callbacks.onSessionSummary) {
					this.callbacks.onSessionSummary(msg);
				}
				break;
			case 'session_summary_ready':
				if (!this.currentMatchId) break;
				if (this.callbacks.onSessionSummaryReady) {
					this.callbacks.onSessionSummaryReady(msg);
				}
				break;
			case 'session_reset':
				if (!this.currentMatchId) break;
				if (this.callbacks.onSessionReset) {
					this.callbacks.onSessionReset(msg);
				}
				break;
			case 'time_scale':
				if (this.callbacks.onTimeScale) {
					this.callbacks.onTimeScale(msg);
				}
				break;
			case 'color_rejected':
				if (!this.currentMatchId) break;
				if (this.callbacks.onColorRejected) {
					this.callbacks.onColorRejected(msg);
				}
				break;
			case 'chat':
				if (!this.currentMatchId) break;
				if (this.callbacks.onChat) {
					this.callbacks.onChat(msg);
				}
				break;
			case 'point_award':
				if (!this.currentMatchId) break;
				if (this.callbacks.onPointAward) {
					this.callbacks.onPointAward(msg);
				}
				break;
			case 'ejected':
				if (this.callbacks.onEjected) {
					this.callbacks.onEjected(msg);
				}
				break;
			case 'leaderboard':
			case 'leaderboard_update':
				if (this.callbacks.onLeaderboard) {
					this.callbacks.onLeaderboard(msg);
				}
				break;
			case 'pong': {
				const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
				const id = typeof msg.id === 'number' ? msg.id : -1;
				const pending = this.pendingPings.get(id);
				let rttMs = 0;
				if (pending) {
					this.pendingPings.delete(id);
					rttMs = Math.max(0, now - pending.sentAt);
					if (pending.callback) {
						pending.callback(rttMs);
					}
				} else if (typeof msg.clientTime === 'number') {
					rttMs = Math.max(0, now - msg.clientTime);
				}
				if (this.callbacks.onPong) {
					this.callbacks.onPong(rttMs, msg);
				}
				break;
			}
		}
	}
}
