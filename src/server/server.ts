/***********************************************************************************
Description: Authoritative Node.js Multiplayer Server Coordinator for vector.rush
(HTTP + WebSocket + Worker Thread Pool).
Runs HTTP static/API endpoints, WebSocket framing, matchmaking/slot reservation,
leaderboard persistence, and routes per-session 30 Hz simulation & binary packing
across a persistent `node:worker_threads` pool (`SessionWorkerPool`).
***********************************************************************************/

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { getVehicleSpeedTier } from '../shared/gridDefs.js';
import {
	MAX_PLAYERS_PER_MATCH,
	PROTOCOL_VERSION,
	WS_CLOSE_PROTOCOL_MISMATCH,
	type PlayStyleWire
} from '../shared/protocol.js';
import { DEFAULT_SPEED_TIER, type VehicleSpeedTier } from '../sim/gridCore.js';
import { parseJoinRequest } from '../sim/joinRequest.js';
import { toPublicLeaderboard } from '../sim/leaderboard.js';
import type { RoomInitialConfig } from '../sim/roomConfig.js';
import type { SessionSummary } from '../sim/sessionTypes.js';
import { createFileLeaderboard } from './fileLeaderboard.js';
import { resolveConfiguredInactivityTimeoutMs } from './inactivityConfig.js';
import { PrivateRoomStore, derivePrivateRoomCode, normalizeRoomCode } from './privateRoomStore.js';
import { SessionWorkerPool } from './workerPool.js';
import type { WorkerToMainMessage } from './workerProtocol.js';

// Preserve existing external imports from `./server.js`
export {
	GameSession,
	ServerPlayer,
	BUILDING_FOOTPRINTS,
	SPEEDPAD_CORRIDORS,
	OBSTACLE_PLACEMENTS,
	PICKUP_PLACEMENTS,
	BUILDING_COLLAPSE_SCHEDULE,
	BUILDING_COLLAPSE_BY_END,
	BOT_VEHICLES,
	sanitizePlayerName
} from '../sim/gameSession.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// Project root is vector.rush/ (two levels up from dist/server/server.js)
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
// HTTP static files are served strictly from vector.rush/public/
const WEB_ROOT = path.join(PROJECT_ROOT, 'public');

const PORT = process.env.PORT !== undefined ? Number(process.env.PORT) : 8000;
const IS_HEADLESS_TEST = Boolean(process.env.HEADLESS_TEST);
const SERVER_REGION = (process.env.SERVER_REGION || 'local').trim();
const FRONTEND_URL = (process.env.FRONTEND_URL || '').trim().replace(/\/+$/, '');

const API_CORS_HEADERS: Record<string, string> = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
	'Access-Control-Allow-Headers': 'Content-Type'
};

const LEADERBOARD_PATH =
	process.env.LEADERBOARD_FILE || path.join(PROJECT_ROOT, 'data', 'leaderboard.json');
const PRIVATE_ROOMS_DIR =
	process.env.PRIVATE_ROOMS_DIR || path.join(PROJECT_ROOT, 'data', 'rooms');

export const leaderboardManager = createFileLeaderboard(LEADERBOARD_PATH);
export const privateRoomStore = new PrivateRoomStore(PRIVATE_ROOMS_DIR);

interface ClientConnRecord {
	connId: number;
	ws: WebSocket;
	ip: string;
	matchId: string | null;
	workerIndex: number;
	playerId: number | null;
	joinEpoch: number;
}

interface SessionRecord {
	matchId: string;
	roomCode?: string;
	workerIndex: number;
	isPrivate: boolean;
	startTime: number;
	knownPlayerCount: number;
	humanCount: number;
	botCount: number;
	activeConnIds: Set<number>;
	pendingConnIds: Set<number>;
	conns: Map<number, ClientConnRecord>;
}

const FORWARDED_CLIENT_MSG_TYPES = new Set<string>([
	'set_play_style',
	'menu_state',
	'input',
	'respawn',
	'reset_session',
	'set_spectate',
	'rewind',
	'time_scale',
	'update_profile',
	'chat',
	'add_bot',
	'remove_bot',
	'summary_ack'
]);

export class MatchManager {
	private sessions: Map<string, SessionRecord> = new Map<string, SessionRecord>();
	private sessionsByRoomCode: Map<string, SessionRecord> = new Map<string, SessionRecord>();
	private connsById: Map<number, ClientConnRecord> = new Map<number, ClientConnRecord>();
	private connsByWs: Map<WebSocket, ClientConnRecord> = new Map<WebSocket, ClientConnRecord>();
	private pool: SessionWorkerPool | null = null;
	private nextConnId = 1;
	private nextMatchCounter = 1;
	private heartbeatTimer: NodeJS.Timeout | null = null;
	private shuttingDown = false;

	constructor(startWorkers = !IS_HEADLESS_TEST) {
		if (startWorkers) {
			this.ensureWorkerPool();
			this.heartbeatTimer = setInterval(() => this.logHeartbeat(), 10 * 60 * 1000);
			if (this.heartbeatTimer.unref) {
				this.heartbeatTimer.unref();
			}
		}
	}

	public ensureWorkerPool(): SessionWorkerPool {
		if (!this.pool) {
			this.pool = new SessionWorkerPool({
				onMessage: (workerIndex, msg) => this.handleWorkerMessage(workerIndex, msg),
				onWorkerCrashed: (workerIndex, affectedMatchIds, reason) =>
					this.handleWorkerCrashed(workerIndex, affectedMatchIds, reason),
				getLeaderboardTop10: () => leaderboardManager.getTop10()
			});
		}
		return this.pool;
	}

	public getWorkerPool(): SessionWorkerPool | null {
		return this.pool;
	}

	public getSessionWorkerIndex(matchId: string): number {
		return this.sessions.get(matchId)?.workerIndex ?? -1;
	}

	public registerConnection(ws: WebSocket, ip: string): number {
		const existing = this.connsByWs.get(ws);
		if (existing) return existing.connId;
		const connId = this.nextConnId++;
		const rec: ClientConnRecord = {
			connId,
			ws,
			ip,
			matchId: null,
			workerIndex: -1,
			playerId: null,
			joinEpoch: 0
		};
		this.connsById.set(connId, rec);
		this.connsByWs.set(ws, rec);
		return connId;
	}

	public unregisterConnection(ws: WebSocket, reason = 'disconnect'): void {
		const conn = this.connsByWs.get(ws);
		if (!conn) return;
		this.detachFromSession(conn, reason);
		this.connsByWs.delete(ws);
		this.connsById.delete(conn.connId);
	}

	private logHeartbeat(): void {
		const counts = this.pool
			? this.pool.getAggregateCounts()
			: { sessions: this.sessions.size, players: 0, bots: 0 };
		const memMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
		const uptimeMin = Math.round(process.uptime() / 60);
		console.log(
			`[HEARTBEAT] sessions=${counts.sessions} players=${counts.players} bots=${counts.bots} workers=${this.pool?.getPoolSize() ?? 0} mem_rss=${memMb}MB uptime=${uptimeMin}m`
		);
	}

	private resolveRoomCodeFromMsg(matchId: string, explicitRoomCode?: string): string {
		if (explicitRoomCode) {
			const norm = normalizeRoomCode(explicitRoomCode);
			if (norm) return norm;
		}
		if (matchId.startsWith('private_')) {
			return normalizeRoomCode(matchId.slice('private_'.length));
		}
		return '';
	}

	private hasOpenSlot(s: SessionRecord): boolean {
		let unconfirmedPending = 0;
		for (const cid of s.pendingConnIds) {
			if (!s.activeConnIds.has(cid)) {
				unconfirmedPending++;
			}
		}
		return s.knownPlayerCount + unconfirmedPending < MAX_PLAYERS_PER_MATCH;
	}

	private isOpenForPublic(s: SessionRecord): boolean {
		if (s.isPrivate) return false;
		return this.hasOpenSlot(s);
	}

	private sendJoinRejected(ws: WebSocket, reason: 'room_not_found' | 'room_full', roomCode: string): void {
		if (ws.readyState !== WebSocket.OPEN) return;
		const message =
			reason === 'room_full'
				? 'Private session is full (4/4).'
				: 'Private session not found or has ended.';
		try {
			ws.send(
				JSON.stringify({
					type: 'join_rejected',
					reason,
					roomCode,
					message
				})
			);
		} catch {
			// ignore send failures on closing socket
		}
	}

	private closeSessionIfNoHumans(record: SessionRecord): void {
		if (record.activeConnIds.size > 0 || record.pendingConnIds.size > 0) return;
		if (!this.sessions.has(record.matchId)) return;

		const sessDuration = Math.max(0, Math.round((Date.now() - record.startTime) / 1000));
		this.sessions.delete(record.matchId);
		if (record.roomCode) {
			this.sessionsByRoomCode.delete(record.roomCode);
		}
		this.pool?.removeSessionLoad(record.workerIndex, record.matchId);
		this.pool?.sendToWorker(record.workerIndex, {
			type: 'dispose_session',
			matchId: record.matchId
		});
		console.log(
			`[SESSION CLOSE] ${record.matchId} duration=${sessDuration}s remaining_sessions=${this.sessions.size}`
		);
	}

	private detachFromSession(conn: ClientConnRecord, reason: string): void {
		const matchId = conn.matchId;
		if (!matchId) return;

		const workerIndex = conn.workerIndex;
		conn.matchId = null;
		conn.workerIndex = -1;
		conn.playerId = null;
		conn.joinEpoch++;

		const record = this.sessions.get(matchId);
		if (record) {
			record.pendingConnIds.delete(conn.connId);
			record.activeConnIds.delete(conn.connId);
			record.conns.delete(conn.connId);
		}

		this.pool?.sendToWorker(workerIndex, {
			type: 'remove_player',
			matchId,
			connId: conn.connId,
			reason
		});

		if (record) {
			this.closeSessionIfNoHumans(record);
		}
	}

	public removeClient(ws: WebSocket, reason = 'disconnect'): void {
		const conn = this.connsByWs.get(ws);
		if (!conn) return;
		this.detachFromSession(conn, reason);
	}

	public async joinMatch(
		ws: WebSocket,
		mode: string,
		name: string,
		preferredColor: number,
		vehicle: string,
		speed: VehicleSpeedTier = DEFAULT_SPEED_TIER,
		clientId = '',
		playStyle: PlayStyleWire = 'manual',
		requestedRoomCode = '',
		retryCount = 0
	): Promise<void> {
		if (this.shuttingDown || ws.readyState !== WebSocket.OPEN) return;

		let conn = this.connsByWs.get(ws);
		if (!conn) {
			const fallbackIp = ((ws as any).remoteAddress as string) || '127.0.0.1';
			this.registerConnection(ws, fallbackIp);
			conn = this.connsByWs.get(ws)!;
		}

		// Remove client from any previous session first (records any active run score cleanly)
		this.detachFromSession(conn, 'switch_match');
		if (ws.readyState !== WebSocket.OPEN) return;

		const pool = this.ensureWorkerPool();
		const isRoomJoin = requestedRoomCode.length > 0;
		const normRequestedRoomCode = normalizeRoomCode(requestedRoomCode);
		const isPrivate = isRoomJoin || mode === 'private';

		let record: SessionRecord | null = null;
		let createdNewSession = false;
		let newPrivateRoomCode: string | undefined;
		let initialRoomConfig: RoomInitialConfig | undefined;

		if (isRoomJoin) {
			if (!normRequestedRoomCode) {
				this.sendJoinRejected(ws, 'room_not_found', requestedRoomCode);
				return;
			}
			const target = this.sessionsByRoomCode.get(normRequestedRoomCode);
			if (target) {
				if (!target.isPrivate) {
					this.sendJoinRejected(ws, 'room_not_found', normRequestedRoomCode);
					return;
				}
				if (!this.hasOpenSlot(target)) {
					this.sendJoinRejected(ws, 'room_full', normRequestedRoomCode);
					return;
				}
				record = target;
			} else {
				const existing = privateRoomStore.loadExistingRoom(normRequestedRoomCode);
				if (!existing) {
					this.sendJoinRejected(ws, 'room_not_found', normRequestedRoomCode);
					return;
				}
				newPrivateRoomCode = normRequestedRoomCode;
				initialRoomConfig = privateRoomStore.getInitialConfig(normRequestedRoomCode);
			}
		} else if (isPrivate) {
			const personalCode = derivePrivateRoomCode(clientId);
			const existingLive = this.sessionsByRoomCode.get(personalCode);
			if (existingLive) {
				if (!this.hasOpenSlot(existingLive)) {
					this.sendJoinRejected(ws, 'room_full', personalCode);
					return;
				}
				record = existingLive;
			} else {
				newPrivateRoomCode = personalCode;
				initialRoomConfig = privateRoomStore.getInitialConfig(personalCode);
			}
		} else {
			for (const candidate of this.sessions.values()) {
				if (this.isOpenForPublic(candidate)) {
					record = candidate;
					break;
				}
			}
		}

		if (!record) {
			const roomCode = isPrivate ? newPrivateRoomCode : undefined;
			const matchId = roomCode ? `private_${roomCode}` : `public_${this.nextMatchCounter++}`;
			const workerIndex = pool.pickLeastLoadedWorker();
			const initialBotEstimate = initialRoomConfig?.bots ? initialRoomConfig.bots.length : 1;
			record = {
				matchId,
				roomCode,
				workerIndex,
				isPrivate,
				startTime: Date.now(),
				knownPlayerCount: initialBotEstimate,
				humanCount: 0,
				botCount: initialBotEstimate,
				activeConnIds: new Set<number>(),
				pendingConnIds: new Set<number>(),
				conns: new Map<number, ClientConnRecord>()
			};
			this.sessions.set(matchId, record);
			if (roomCode) {
				this.sessionsByRoomCode.set(roomCode, record);
			}
			pool.reserveSessionLoad(workerIndex, matchId, 0, initialBotEstimate);
			createdNewSession = true;
			console.log(
				`[SESSION OPEN] ${matchId} mode=${mode} worker=${workerIndex} total_sessions=${this.sessions.size}`
			);
		}

		const myEpoch = ++conn.joinEpoch;
		conn.matchId = record.matchId;
		conn.workerIndex = record.workerIndex;
		conn.playerId = null;
		record.pendingConnIds.add(conn.connId);
		record.conns.set(conn.connId, conn);

		if (createdNewSession) {
			// Fire create_session on the FIFO MessagePort immediately ahead of join_player
			void pool
				.rpcToWorker(record.workerIndex, (reqId) => ({
					type: 'create_session',
					reqId,
					matchId: record!.matchId,
					roomCode: record!.roomCode,
					initialRoomConfig
				}))
				.catch((err) => {
					console.error(`[SESSION OPEN] Failed creating ${record!.matchId}:`, err);
				});
		}

		try {
			const reply = await pool.rpcToWorker(record.workerIndex, (reqId) => ({
				type: 'join_player',
				reqId,
				matchId: record!.matchId,
				connId: conn!.connId,
				name,
				preferredColor,
				vehicle,
				speed,
				clientId,
				playStyle,
				ip: conn!.ip
			}));

			if (conn.joinEpoch !== myEpoch || conn.ws.readyState !== WebSocket.OPEN) {
				// Connection closed or switched matches while join was in flight; remove_player was already queued
				record.pendingConnIds.delete(conn.connId);
				return;
			}

			record.pendingConnIds.delete(conn.connId);

			if (!reply.ok || typeof reply.playerId !== 'number') {
				record.conns.delete(conn.connId);
				if (conn.matchId === record.matchId) {
					conn.matchId = null;
					conn.workerIndex = -1;
					conn.playerId = null;
				}
				this.closeSessionIfNoHumans(record);

				if (isRoomJoin) {
					this.sendJoinRejected(
						ws,
						reply.error === 'session_full' ? 'room_full' : 'room_not_found',
						requestedRoomCode
					);
					return;
				}

				if (
					(reply.error === 'session_full' || reply.error === 'session_not_found') &&
					retryCount < 3
				) {
					await this.joinMatch(
						ws,
						mode,
						name,
						preferredColor,
						vehicle,
						speed,
						clientId,
						playStyle,
						'',
						retryCount + 1
					);
				}
				return;
			}

			conn.playerId = reply.playerId;
			record.activeConnIds.add(conn.connId);
		} catch (err) {
			record.pendingConnIds.delete(conn.connId);
			if (conn.joinEpoch === myEpoch) {
				record.conns.delete(conn.connId);
				if (conn.matchId === record.matchId) {
					conn.matchId = null;
					conn.workerIndex = -1;
					conn.playerId = null;
				}
				this.closeSessionIfNoHumans(record);
			}
			console.error(`[PLAYER JOIN] RPC failed for conn=${conn.connId}:`, err);
		}
	}

	private broadcastLeaderboardUpdate(): void {
		const top10 = leaderboardManager.getTop10();
		this.pool?.broadcastAllWorkers({
			type: 'sync_leaderboard',
			leaderboard: top10
		});

		const raw = JSON.stringify({
			type: 'leaderboard_update',
			leaderboard: toPublicLeaderboard(top10)
		});
		for (const conn of this.connsById.values()) {
			if (conn.ws.readyState !== WebSocket.OPEN) continue;
			if (conn.matchId !== null) {
				const sess = this.sessions.get(conn.matchId);
				if (sess?.isPrivate) continue;
			}
			conn.ws.send(raw);
		}
	}

	private broadcastRoomLeaderboardUpdate(matchId: string, roomCode: string): void {
		const top10 = privateRoomStore.getLeaderboardManager(roomCode).getTop10();
		const session = this.sessions.get(matchId);
		if (!session) return;

		this.pool?.sendToWorker(session.workerIndex, {
			type: 'sync_room_leaderboard',
			matchId,
			leaderboard: top10
		});

		const raw = JSON.stringify({
			type: 'leaderboard_update',
			leaderboard: toPublicLeaderboard(top10)
		});
		for (const conn of session.conns.values()) {
			if (conn.ws.readyState === WebSocket.OPEN) {
				conn.ws.send(raw);
			}
		}
	}

	private ejectConn(
		conn: ClientConnRecord,
		playerName: string,
		reason: string,
		minsLabel: string
	): void {
		if (conn.ws.readyState === WebSocket.OPEN) {
			try {
				conn.ws.send(JSON.stringify({ type: 'ejected', reason }));
			} catch {}
		}

		this.detachFromSession(conn, 'inactivity');

		if (conn.ws.readyState === WebSocket.OPEN || conn.ws.readyState === WebSocket.CONNECTING) {
			try {
				conn.ws.close(4000, reason);
			} catch {}
		}
		console.log(
			`[INACTIVITY] Ejected conn=${conn.connId} (${playerName}) after ${minsLabel} min inactivity`
		);
	}

	private handleWorkerMessage(workerIndex: number, msg: WorkerToMainMessage): void {
		switch (msg.type) {
			case 'out_json': {
				const record = this.sessions.get(msg.matchId);
				if (!record) return;

				if (msg.target === 'one') {
					let targetConn: ClientConnRecord | undefined;
					if (msg.targetConnId !== undefined && msg.targetConnId > 0) {
						const c = this.connsById.get(msg.targetConnId);
						if (c && c.matchId === msg.matchId) {
							targetConn = c;
						}
					}
					if (!targetConn && msg.targetPlayerId !== undefined) {
						for (const c of record.conns.values()) {
							if (c.playerId === msg.targetPlayerId) {
								targetConn = c;
								break;
							}
						}
					}
					if (targetConn && targetConn.ws.readyState === WebSocket.OPEN) {
						targetConn.ws.send(msg.jsonStr);
					}
					return;
				}

				for (const c of record.conns.values()) {
					if (msg.target === 'except') {
						if (msg.targetConnId !== undefined && c.connId === msg.targetConnId) continue;
						if (msg.targetPlayerId !== undefined && c.playerId === msg.targetPlayerId) continue;
					}
					if (c.ws.readyState === WebSocket.OPEN) {
						c.ws.send(msg.jsonStr);
					}
				}
				break;
			}
			case 'out_binary_tick': {
				const record = this.sessions.get(msg.matchId);
				if (!record || record.conns.size === 0) {
					this.pool?.recycleTickBuffer(workerIndex, msg.buffer);
					return;
				}

				const recipients: WebSocket[] = [];
				for (const c of record.conns.values()) {
					if (c.playerId !== null && c.ws.readyState === WebSocket.OPEN) {
						recipients.push(c.ws);
					}
				}

				if (recipients.length === 0) {
					this.pool?.recycleTickBuffer(workerIndex, msg.buffer);
					return;
				}

				const view = new Uint8Array(msg.buffer, 0, msg.byteLength);
				let pending = recipients.length;
				const onSendDone = (): void => {
					pending--;
					if (pending === 0) {
						this.pool?.recycleTickBuffer(workerIndex, msg.buffer);
					}
				};

				for (let i = 0; i < recipients.length; i++) {
					try {
						recipients[i].send(view, onSendDone);
					} catch {
						onSendDone();
					}
				}
				break;
			}
			case 'session_meta': {
				const { matchId, playerCount, humanCount, botCount, activeConnIds } = msg.meta;
				const record = this.sessions.get(matchId);
				if (!record) return;
				record.knownPlayerCount = playerCount;
				record.humanCount = humanCount;
				record.botCount = botCount;
				record.activeConnIds.clear();
				for (let i = 0; i < activeConnIds.length; i++) {
					const cid = activeConnIds[i];
					if (record.conns.has(cid)) {
						record.activeConnIds.add(cid);
					}
				}
				this.pool?.updateSessionLoad(record.workerIndex, matchId, humanCount, botCount);
				break;
			}
			case 'record_score': {
				const roomCode = this.resolveRoomCodeFromMsg(msg.matchId, msg.roomCode);
				if (roomCode) {
					const updated = privateRoomStore
						.getLeaderboardManager(roomCode)
						.recordScore(
							msg.clientId,
							msg.displayName,
							msg.score,
							msg.runId,
							msg.playStyle
						);
					if (updated) {
						this.broadcastRoomLeaderboardUpdate(msg.matchId, roomCode);
					}
				} else {
					const updated = leaderboardManager.recordScore(
						msg.clientId,
						msg.displayName,
						msg.score,
						msg.runId,
						msg.playStyle
					);
					if (updated) {
						this.broadcastLeaderboardUpdate();
					}
				}
				break;
			}
			case 'update_leaderboard_name': {
				const roomCode = this.resolveRoomCodeFromMsg(msg.matchId, msg.roomCode);
				if (roomCode) {
					const changed = privateRoomStore
						.getLeaderboardManager(roomCode)
						.updateClientName(msg.clientId, msg.displayName, msg.runId);
					if (changed) {
						this.broadcastRoomLeaderboardUpdate(msg.matchId, roomCode);
					}
				} else {
					const changed = leaderboardManager.updateClientName(
						msg.clientId,
						msg.displayName,
						msg.runId
					);
					if (changed) {
						this.broadcastLeaderboardUpdate();
					}
				}
				break;
			}
			case 'room_bots_update': {
				const roomCode = normalizeRoomCode(msg.roomCode);
				if (roomCode) {
					privateRoomStore.saveBots(roomCode, msg.bots);
				}
				break;
			}
			case 'clear_room_leaderboard': {
				const roomCode = this.resolveRoomCodeFromMsg(msg.matchId, msg.roomCode);
				if (roomCode) {
					privateRoomStore.clearLeaderboard(roomCode);
					this.broadcastRoomLeaderboardUpdate(msg.matchId, roomCode);
				}
				break;
			}
			case 'eject_player': {
				const record = this.sessions.get(msg.matchId);
				if (!record) return;
				let targetConn: ClientConnRecord | undefined;
				if (msg.targetConnId !== undefined && msg.targetConnId > 0) {
					const c = this.connsById.get(msg.targetConnId);
					if (c && c.matchId === msg.matchId) {
						targetConn = c;
					}
				}
				if (!targetConn) {
					for (const c of record.conns.values()) {
						if (c.playerId === msg.playerId) {
							targetConn = c;
							break;
						}
					}
				}
				if (targetConn) {
					this.ejectConn(targetConn, `P${msg.playerId}`, msg.reason, msg.minsLabel);
				}
				break;
			}
			case 'player_removed': {
				// Session disposal is orchestrated authoritatively by Main Thread in closeSessionIfNoHumans
				break;
			}
		}
	}

	private handleWorkerCrashed(
		workerIndex: number,
		affectedMatchIds: string[],
		reason: string
	): void {
		const affectedSet = new Set(affectedMatchIds);
		for (const [matchId, record] of Array.from(this.sessions.entries())) {
			if (record.workerIndex !== workerIndex && !affectedSet.has(matchId)) continue;

			this.sessions.delete(matchId);
			if (record.roomCode) {
				this.sessionsByRoomCode.delete(record.roomCode);
			}
			for (const conn of Array.from(record.conns.values())) {
				conn.matchId = null;
				conn.workerIndex = -1;
				conn.playerId = null;
				conn.joinEpoch++;
				if (
					conn.ws.readyState === WebSocket.OPEN ||
					conn.ws.readyState === WebSocket.CONNECTING
				) {
					try {
						conn.ws.close(1011, `Worker ${workerIndex} terminated (${reason})`);
					} catch {}
				}
			}
			record.conns.clear();
			record.activeConnIds.clear();
			record.pendingConnIds.clear();
		}
	}

	public handleMessage(ws: WebSocket, data: string): void {
		let msg: any;
		try {
			msg = JSON.parse(data);
		} catch {
			return;
		}
		if (!msg || typeof msg.type !== 'string') return;

		if (msg.type === 'ping') {
			if (ws.readyState === WebSocket.OPEN) {
				ws.send(
					JSON.stringify({
						type: 'pong',
						id: msg.id,
						clientTime: msg.clientTime,
						serverTime: Date.now()
					})
				);
			}
			return;
		}

		if (msg.type === 'get_leaderboard') {
			if (ws.readyState === WebSocket.OPEN) {
				const conn = this.connsByWs.get(ws);
				const session = conn?.matchId ? this.sessions.get(conn.matchId) : undefined;
				const leaderboard =
					session?.isPrivate && session.roomCode
						? privateRoomStore.getLeaderboardManager(session.roomCode).getTop10()
						: leaderboardManager.getTop10();
				ws.send(
					JSON.stringify({
						type: 'leaderboard_update',
						leaderboard: toPublicLeaderboard(leaderboard)
					})
				);
			}
			return;
		}

		if (msg.type === 'join_match') {
			if (typeof msg.protocolVersion === 'number' && msg.protocolVersion !== PROTOCOL_VERSION) {
				if (ws.readyState === WebSocket.OPEN) {
					ws.close(WS_CLOSE_PROTOCOL_MISMATCH, 'protocol_mismatch');
				}
				return;
			}
			const mode = msg.mode === 'public' ? 'public' : 'private';
			const { name, preferredColor, vehicle, clientId, playStyle } = parseJoinRequest(msg);
			const speed: VehicleSpeedTier = getVehicleSpeedTier(vehicle);
			const rawRoomCode = typeof msg.roomCode === 'string' ? msg.roomCode.trim().toUpperCase() : '';
			if (rawRoomCode.length > 0 && !normalizeRoomCode(rawRoomCode)) {
				this.sendJoinRejected(ws, 'room_not_found', rawRoomCode);
				return;
			}
			void this.joinMatch(ws, mode, name, preferredColor, vehicle, speed, clientId, playStyle, rawRoomCode);
			return;
		}

		if (msg.type === 'leave_match') {
			this.removeClient(ws, 'leave_menu');
			if (ws.readyState === WebSocket.OPEN) {
				ws.send(
					JSON.stringify({
						type: 'leaderboard_update',
						leaderboard: toPublicLeaderboard(leaderboardManager.getTop10())
					})
				);
			}
			return;
		}

		const conn = this.connsByWs.get(ws);
		if (!conn || !conn.matchId || conn.workerIndex < 0) return;

		if (FORWARDED_CLIENT_MSG_TYPES.has(msg.type)) {
			this.pool?.sendToWorker(conn.workerIndex, {
				type: 'client_message',
				matchId: conn.matchId,
				connId: conn.connId,
				msg
			});
		}
	}

	public async getSessionsSummary(): Promise<SessionSummary[]> {
		if (!this.pool || this.sessions.size === 0) {
			return [];
		}
		const live = await this.pool.getAllSessionsSummary(1500);
		if (live.length > 0 || this.sessions.size === 0) {
			return live;
		}
		// Fallback to cached metadata if all workers timed out under extreme load
		const fallback: SessionSummary[] = [];
		for (const s of this.sessions.values()) {
			fallback.push({
				matchId: s.matchId,
				isPrivate: s.isPrivate,
				playerCount: s.knownPlayerCount,
				players: []
			});
		}
		return fallback;
	}

	public async shutdown(): Promise<void> {
		if (this.shuttingDown) return;
		this.shuttingDown = true;

		if (this.heartbeatTimer) {
			clearInterval(this.heartbeatTimer);
			this.heartbeatTimer = null;
		}
		if (this.pool) {
			await this.pool.shutdown();
			this.pool = null;
		}
		this.sessions.clear();
		this.connsById.clear();
		this.connsByWs.clear();
	}
}

const MIME_TYPES: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'application/javascript; charset=utf-8',
	'.mjs': 'application/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.gltf': 'model/gltf+json',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.svg': 'image/svg+xml',
	'.mp3': 'audio/mpeg',
	'.wav': 'audio/wav',
	'.ico': 'image/x-icon'
};

interface CachedEtagEntry {
	size: number;
	mtimeMs: number;
	etag: string;
}

const fileEtagCache = new Map<string, CachedEtagEntry>();
const fileEtagInFlight = new Map<string, Promise<string>>();

function getFileContentEtag(filePath: string, size: number, mtimeMs: number): Promise<string> {
	const cached = fileEtagCache.get(filePath);
	if (cached && cached.size === size && cached.mtimeMs === mtimeMs) {
		return Promise.resolve(cached.etag);
	}
	const inflightKey = `${filePath}:${size}:${mtimeMs}`;
	const existing = fileEtagInFlight.get(inflightKey);
	if (existing) {
		return existing;
	}
	const promise = new Promise<string>((resolve, reject) => {
		const hash = crypto.createHash('sha256');
		const stream = fs.createReadStream(filePath);
		stream.on('data', (chunk) => hash.update(chunk));
		stream.on('end', () => {
			const digest = hash.digest('base64url').slice(0, 22);
			const etag = `"${digest}"`;
			fileEtagCache.set(filePath, { size, mtimeMs, etag });
			fileEtagInFlight.delete(inflightKey);
			resolve(etag);
		});
		stream.on('error', (err) => {
			fileEtagInFlight.delete(inflightKey);
			reject(err);
		});
	});
	fileEtagInFlight.set(inflightKey, promise);
	return promise;
}

export const matchManager = new MatchManager(!IS_HEADLESS_TEST);

export const httpServer = http.createServer((req: any, res: any) => {
	const rawUrl = String(req.url || '/');
	const qIdx = rawUrl.indexOf('?');
	const rawPath = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
	let pathname = '/';
	try {
		pathname = decodeURIComponent(rawPath);
	} catch {
		res.writeHead(400, { 'Content-Type': 'text/plain' });
		res.end('Bad Request');
		return;
	}

	if (pathname.startsWith('/api/') && req.method === 'OPTIONS') {
		res.writeHead(204, API_CORS_HEADERS);
		res.end();
		return;
	}

	if (pathname === '/api/ping') {
		res.writeHead(200, {
			...API_CORS_HEADERS,
			'Content-Type': 'application/json; charset=utf-8',
			'Cache-Control': 'no-store'
		});
		res.end(JSON.stringify({ ok: true, region: SERVER_REGION, time: Date.now() }));
		return;
	}

	if (pathname === '/api/sessions') {
		void matchManager
			.getSessionsSummary()
			.then((sessions) => {
				if (!res.writableEnded) {
					res.writeHead(200, {
						...API_CORS_HEADERS,
						'Content-Type': 'application/json; charset=utf-8',
						'Cache-Control': 'no-store'
					});
					res.end(JSON.stringify({ sessions }));
				}
			})
			.catch(() => {
				if (!res.writableEnded) {
					res.writeHead(200, {
						...API_CORS_HEADERS,
						'Content-Type': 'application/json; charset=utf-8',
						'Cache-Control': 'no-store'
					});
					res.end(JSON.stringify({ sessions: [] }));
				}
			});
		return;
	}

	if (pathname === '/api/leaderboard') {
		res.writeHead(200, {
			...API_CORS_HEADERS,
			'Content-Type': 'application/json; charset=utf-8',
			'Cache-Control': 'no-store'
		});
		res.end(JSON.stringify({ leaderboard: toPublicLeaderboard(leaderboardManager.getTop10()) }));
		return;
	}

	const filePathRel = (pathname === '/' ? '/index.html' : pathname).replace(/^\/+/, '');
	const safePath = path.resolve(WEB_ROOT, filePathRel);
	if (!safePath.startsWith(WEB_ROOT + path.sep) || safePath.endsWith('.map')) {
		res.writeHead(403, { 'Content-Type': 'text/plain' });
		res.end('Forbidden');
		return;
	}

	fs.stat(safePath, (err: any, stats: any) => {
		if (err || !stats.isFile()) {
			if (pathname === '/' && FRONTEND_URL) {
				res.writeHead(302, { Location: `${FRONTEND_URL}/` });
				res.end();
				return;
			}
			res.writeHead(404, { 'Content-Type': 'text/plain' });
			res.end('Not Found');
			return;
		}

		const ext = path.extname(safePath).toLowerCase();
		const contentType = MIME_TYPES[ext] || 'application/octet-stream';
		const normalizedRel = filePathRel.replace(/\\/g, '/');
		const isHashedBundle = normalizedRel.startsWith('js/') || normalizedRel.startsWith('libs/');
		const isStaticAsset = normalizedRel.startsWith('assets/');
		const cacheControl = isHashedBundle
			? 'public, max-age=31536000, immutable'
			: isStaticAsset
				? 'public, max-age=3600, must-revalidate'
				: 'public, max-age=0, must-revalidate';

		void getFileContentEtag(safePath, stats.size, stats.mtimeMs)
			.then((etag) => {
				if (res.writableEnded) return;
				const bareEtag = etag.replace(/^W\//, '');
				const ifNoneMatch = req?.headers?.['if-none-match'];
				const etagMatches =
					typeof ifNoneMatch === 'string' &&
					ifNoneMatch
						.split(',')
						.some((tag: string) => {
							const t = tag.trim();
							return t === '*' || t.replace(/^W\//, '') === bareEtag;
						});

				if (etagMatches) {
					res.writeHead(304, {
						ETag: etag,
						'Cache-Control': cacheControl
					});
					res.end();
					return;
				}

				res.writeHead(200, {
					'Content-Type': contentType,
					'Content-Length': stats.size,
					ETag: etag,
					'Cache-Control': cacheControl,
					'Permissions-Policy': 'keyboard-lock=*, fullscreen=*'
				});
				if (req.method === 'HEAD') {
					res.end();
					return;
				}
				const stream = fs.createReadStream(safePath);
				stream.on('error', () => {
					if (!res.headersSent) {
						res.writeHead(500, { 'Content-Type': 'text/plain' });
					}
					res.end('Internal Server Error');
				});
				stream.pipe(res);
			})
			.catch(() => {
				if (!res.writableEnded) {
					if (!res.headersSent) {
						res.writeHead(500, { 'Content-Type': 'text/plain' });
					}
					res.end('Internal Server Error');
				}
			});
	});
});

export const wss = new WebSocketServer({
	server: httpServer,
	perMessageDeflate: false
});

const WS_HEARTBEAT_INTERVAL_MS = 15_000;
const wsHeartbeatTimer = setInterval(() => {
	for (const client of wss.clients) {
		if ((client as any).__vrIsAlive === false) {
			try {
				client.terminate();
			} catch {}
			continue;
		}
		(client as any).__vrIsAlive = false;
		if (client.readyState === WebSocket.OPEN) {
			try {
				client.ping();
			} catch {}
		}
	}
}, WS_HEARTBEAT_INTERVAL_MS);
if (typeof wsHeartbeatTimer.unref === 'function') {
	wsHeartbeatTimer.unref();
}

wss.on('connection', (ws: WebSocket, req: any) => {
	(ws as any).__vrIsAlive = true;
	// Explicitly disable Nagle's algorithm on the underlying TCP socket for minimum latency
	const socket = (ws as any)._socket || req?.socket;
	if (socket && typeof socket.setNoDelay === 'function') {
		socket.setNoDelay(true);
	}

	const forwardedFor = req?.headers?.['x-forwarded-for'];
	const forwardedIp =
		typeof forwardedFor === 'string'
			? forwardedFor.split(',')[0].trim()
			: Array.isArray(forwardedFor) && forwardedFor.length > 0
				? String(forwardedFor[0]).split(',')[0].trim()
				: '';
	const rawIp: string =
		forwardedIp || req?.socket?.remoteAddress || (ws as any)._socket?.remoteAddress || '127.0.0.1';
	const cleanIp = rawIp.replace(/^::ffff:/, '');
	(ws as any).remoteAddress = cleanIp;
	matchManager.registerConnection(ws, cleanIp);

	if (ws.readyState === WebSocket.OPEN) {
		ws.send(JSON.stringify({ type: 'hello', protocolVersion: PROTOCOL_VERSION }));
	}

	ws.on('pong', () => {
		(ws as any).__vrIsAlive = true;
	});
	ws.on('message', (data: any) => {
		(ws as any).__vrIsAlive = true;
		matchManager.handleMessage(ws, data.toString());
	});
	ws.on('close', () => {
		matchManager.unregisterConnection(ws, 'disconnect');
	});
	ws.on('error', () => {
		matchManager.unregisterConnection(ws, 'disconnect');
	});
});

export async function shutdownServer(): Promise<void> {
	clearInterval(wsHeartbeatTimer);
	for (const client of wss.clients) {
		try {
			client.terminate();
		} catch {}
	}
	await matchManager.shutdown();
	await new Promise<void>((resolve) => {
		wss.close(() => {
			if (!httpServer.listening) {
				resolve();
				return;
			}
			if (typeof (httpServer as any).closeAllConnections === 'function') {
				(httpServer as any).closeAllConnections();
			}
			httpServer.close(() => resolve());
		});
	});
}

if (!IS_HEADLESS_TEST) {
	httpServer.listen(PORT, '0.0.0.0', () => {
		const addr = httpServer.address();
		const boundPort = typeof addr === 'object' && addr ? addr.port : PORT;
		console.log(
			`vector.rush Multiplayer Server (HTTP + WebSocket + Worker Pool) listening on http://0.0.0.0:${boundPort}`
		);
		const inactivityTimeoutMs = resolveConfiguredInactivityTimeoutMs();
		if (inactivityTimeoutMs > 0) {
			const mins = Number((inactivityTimeoutMs / 60000).toFixed(1));
			console.log(`[SERVER INACTIVITY] Ejection enabled (${mins} min)`);
		}
	});

	const handleSignal = (): void => {
		void shutdownServer().finally(() => {
			process.exit(0);
		});
	};
	process.on('SIGINT', handleSignal);
	process.on('SIGTERM', handleSignal);
}
