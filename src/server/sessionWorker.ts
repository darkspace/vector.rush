/***********************************************************************************
Description: Worker Thread Simulation Entrypoint for vector.rush.
Runs assigned GameSession instances (30 Hz physics/collision/AI/binary packing)
inside an isolated V8 worker isolate, communicating with the main thread via
typed messages and zero-copy transferable ArrayBuffers.
***********************************************************************************/

import { parentPort, workerData } from 'node:worker_threads';
import { GameSession, type SessionHostCallbacks, type TickWriteBuffer } from '../sim/gameSession.js';
import type { LeaderboardEntry } from '../sim/leaderboard.js';
import type { PersistedBotConfig } from '../sim/roomConfig.js';
import { PUBLIC_SESSION_RULES } from '../sim/sessionRules.js';
import type { SessionSummary } from '../sim/sessionTypes.js';
import { resolveConfiguredInactivityTimeoutMs } from './inactivityConfig.js';
import { createPrivateRoomRules } from './privateRoomRules.js';
import type {
	MainToWorkerMessage,
	SessionWorkerData,
	WorkerToMainMessage
} from './workerProtocol.js';

if (!parentPort) {
	throw new Error('sessionWorker.ts must be executed inside a Node.js worker_threads Worker');
}

const port = parentPort;
const initData = (workerData ?? { workerIndex: 0, initialLeaderboard: [] }) as SessionWorkerData;
const workerIndex = initData.workerIndex ?? 0;

let cachedLeaderboard: LeaderboardEntry[] = Array.isArray(initData.initialLeaderboard)
	? initData.initialLeaderboard
	: [];

const sessions: Map<string, GameSession> = new Map<string, GameSession>();
const roomLeaderboards: Map<string, LeaderboardEntry[]> = new Map<string, LeaderboardEntry[]>();
const connLookup: Map<number, { session: GameSession; playerId: number }> = new Map();

/** Bounded reusable ArrayBuffer pool to avoid per-tick heap allocations across ping-pong transfers. */
const MAX_POOL_BUFFERS = 32;
const INITIAL_BUFFER_BYTES = 4096;
const freeBuffers: TickWriteBuffer[] = [];
for (let i = 0; i < 4; i++) {
	const buf = new ArrayBuffer(INITIAL_BUFFER_BYTES);
	freeBuffers.push({
		buffer: buf,
		bytes: new Uint8Array(buf),
		view: new DataView(buf)
	});
}

function nextPowerOfTwo(n: number): number {
	let cap = INITIAL_BUFFER_BYTES;
	while (cap < n) cap *= 2;
	return cap;
}

function allocateTickWriteBuffer(minBytes: number): TickWriteBuffer {
	const size = nextPowerOfTwo(minBytes);
	const buf = new ArrayBuffer(size);
	return {
		buffer: buf,
		bytes: new Uint8Array(buf),
		view: new DataView(buf)
	};
}

let inFlightAcquired: TickWriteBuffer | null = null;

function recycleSlot(slot: TickWriteBuffer): void {
	if (slot.buffer.byteLength <= 0) return;
	if (freeBuffers.length < MAX_POOL_BUFFERS) {
		freeBuffers.push(slot);
	}
}

function postToMain(msg: WorkerToMainMessage, transferList?: ArrayBuffer[]): void {
	if (transferList && transferList.length > 0) {
		port.postMessage(msg, transferList);
	} else {
		port.postMessage(msg);
	}
}

const workerHostCallbacks: SessionHostCallbacks = {
	sendJson(matchId, playerId, jsonStr, connId) {
		postToMain({
			type: 'out_json',
			matchId,
			target: 'one',
			targetPlayerId: playerId,
			targetConnId: connId,
			jsonStr
		});
	},
	broadcastJson(matchId, jsonStr, excludePlayerId, excludeConnId) {
		if (excludePlayerId !== undefined) {
			postToMain({
				type: 'out_json',
				matchId,
				target: 'except',
				targetPlayerId: excludePlayerId,
				targetConnId: excludeConnId,
				jsonStr
			});
		} else {
			postToMain({
				type: 'out_json',
				matchId,
				target: 'all',
				jsonStr
			});
		}
	},
	acquireTickBuffer(minBytes) {
		while (freeBuffers.length > 0) {
			const slot = freeBuffers.pop()!;
			if (slot.buffer.byteLength >= minBytes) {
				inFlightAcquired = slot;
				return slot;
			}
		}
		const fresh = allocateTickWriteBuffer(minBytes);
		inFlightAcquired = fresh;
		return fresh;
	},
	sendBinaryTick(matchId, buffer, byteLength) {
		const session = sessions.get(matchId);
		const acquired = inFlightAcquired;
		inFlightAcquired = null;

		if (!session || !session.hasHumanPlayers()) {
			// No human recipients in this session; keep the buffer local for reuse.
			if (acquired && acquired.buffer === buffer) {
				recycleSlot(acquired);
			}
			return;
		}
		postToMain(
			{
				type: 'out_binary_tick',
				matchId,
				buffer,
				byteLength
			},
			[buffer]
		);
	},
	getLeaderboardTop10() {
		return cachedLeaderboard;
	},
	recordScore(clientId, displayName, score, runId, playStyle) {
		postToMain({
			type: 'record_score',
			matchId: '',
			clientId,
			displayName,
			score,
			runId,
			playStyle
		});
		// Main Thread owns authoritative leaderboard persistence & cross-session broadcast.
		return false;
	},
	updateLeaderboardName(clientId, displayName, runId) {
		postToMain({
			type: 'update_leaderboard_name',
			matchId: '',
			clientId,
			displayName,
			runId
		});
		return false;
	},
	onMetaChanged(meta) {
		postToMain({
			type: 'session_meta',
			meta
		});
	},
	onPlayerEjected(matchId, playerId, reason, minsLabel, connId) {
		postToMain({
			type: 'eject_player',
			matchId,
			playerId,
			targetConnId: connId,
			reason,
			minsLabel
		});
	}
};

function createSessionHostCallbacks(matchId: string, roomCode?: string): SessionHostCallbacks {
	const host: SessionHostCallbacks = {
		...workerHostCallbacks,
		recordScore(clientId, displayName, score, runId, playStyle) {
			postToMain({
				type: 'record_score',
				matchId,
				roomCode,
				clientId,
				displayName,
				score,
				runId,
				playStyle
			});
			return false;
		},
		updateLeaderboardName(clientId, displayName, runId) {
			postToMain({
				type: 'update_leaderboard_name',
				matchId,
				roomCode,
				clientId,
				displayName,
				runId
			});
			return false;
		}
	};
	if (!roomCode) return host;

	// Private rooms keep their own leaderboard and remember their CPUs
	return {
		...host,
		getLeaderboardTop10() {
			return roomLeaderboards.get(matchId) ?? [];
		},
		onRoomBotsChanged(bots: PersistedBotConfig[]) {
			postToMain({
				type: 'room_bots_update',
				matchId,
				roomCode,
				bots
			});
		},
		clearRoomLeaderboard() {
			roomLeaderboards.set(matchId, []);
			postToMain({
				type: 'clear_room_leaderboard',
				matchId,
				roomCode
			});
		}
	};
}

function disposeWorkerSession(matchId: string): void {
	const sess = sessions.get(matchId);
	if (!sess) return;
	for (const [connId, entry] of connLookup.entries()) {
		if (entry.session === sess) {
			connLookup.delete(connId);
		}
	}
	sess.dispose();
	sessions.delete(matchId);
	roomLeaderboards.delete(matchId);
}

const inactivityTimer = setInterval(() => {
	const now = Date.now();
	for (const sess of sessions.values()) {
		sess.checkInactivityTimeouts(now);
	}
}, 5000);
if (typeof inactivityTimer.unref === 'function') {
	inactivityTimer.unref();
}

port.on('message', (msg: MainToWorkerMessage) => {
	switch (msg.type) {
		case 'create_session': {
			if (!sessions.has(msg.matchId)) {
				if (msg.roomCode) {
					roomLeaderboards.set(
						msg.matchId,
						Array.isArray(msg.initialRoomConfig?.leaderboard)
							? msg.initialRoomConfig.leaderboard
							: []
					);
				}
				const sess = new GameSession(
					msg.matchId,
					msg.roomCode ? createPrivateRoomRules(msg.roomCode) : PUBLIC_SESSION_RULES,
					true,
					createSessionHostCallbacks(msg.matchId, msg.roomCode),
					msg.initialRoomConfig
				);
				sess.inactivityTimeoutMs = resolveConfiguredInactivityTimeoutMs();
				sessions.set(msg.matchId, sess);
			}
			postToMain({ type: 'rpc_reply', reqId: msg.reqId, ok: true });
			break;
		}
		case 'dispose_session': {
			disposeWorkerSession(msg.matchId);
			break;
		}
		case 'join_player': {
			const sess = sessions.get(msg.matchId);
			if (!sess) {
				postToMain({
					type: 'rpc_reply',
					reqId: msg.reqId,
					ok: false,
					error: 'session_not_found'
				});
				break;
			}
			const existing = connLookup.get(msg.connId);
			if (existing) {
				connLookup.delete(msg.connId);
				existing.session.removePlayer(existing.playerId, 'switch_match');
			}
			const player = sess.addPlayer(
				null,
				msg.name,
				msg.preferredColor,
				msg.vehicle,
				msg.speed,
				msg.clientId,
				msg.playStyle,
				msg.connId,
				msg.ip
			);
			if (!player) {
				postToMain({
					type: 'rpc_reply',
					reqId: msg.reqId,
					ok: false,
					error: 'session_full'
				});
				break;
			}
			connLookup.set(msg.connId, { session: sess, playerId: player.playerId });
			console.log(
				`[PLAYER JOIN] P${player.playerId} (${player.name}) ${sess.matchId} worker=${workerIndex} ip=${player.ip} client_id=${player.clientId || 'none'} play_style=${player.playStyle} speed=${player.speedTier} vehicle=${player.vehicle}`
			);
			postToMain({
				type: 'rpc_reply',
				reqId: msg.reqId,
				ok: true,
				playerId: player.playerId
			});
			break;
		}
		case 'remove_player': {
			const entry = connLookup.get(msg.connId);
			if (entry && entry.session.matchId === msg.matchId) {
				connLookup.delete(msg.connId);
				entry.session.removePlayer(entry.playerId, msg.reason);
				postToMain({
					type: 'player_removed',
					matchId: msg.matchId,
					playerId: entry.playerId,
					empty: entry.session.players.size === 0 || !entry.session.hasHumanPlayers()
				});
			}
			break;
		}
		case 'client_message': {
			const entry = connLookup.get(msg.connId);
			if (entry && entry.session.matchId === msg.matchId) {
				entry.session.handleClientMessage(entry.playerId, msg.msg);
			}
			break;
		}
		case 'sync_leaderboard': {
			cachedLeaderboard = Array.isArray(msg.leaderboard) ? msg.leaderboard : [];
			break;
		}
		case 'sync_room_leaderboard': {
			if (sessions.has(msg.matchId)) {
				roomLeaderboards.set(msg.matchId, Array.isArray(msg.leaderboard) ? msg.leaderboard : []);
			}
			break;
		}
		case 'get_sessions_summary': {
			const summary: SessionSummary[] = [];
			for (const sess of sessions.values()) {
				summary.push(sess.getSummary());
			}
			postToMain({
				type: 'rpc_reply',
				reqId: msg.reqId,
				ok: true,
				summary
			});
			break;
		}
		case 'recycle_tick_buffer': {
			const buf = msg.buffer;
			if (buf && buf.byteLength > 0 && freeBuffers.length < MAX_POOL_BUFFERS) {
				freeBuffers.push({
					buffer: buf,
					bytes: new Uint8Array(buf),
					view: new DataView(buf)
				});
			}
			break;
		}
	}
});
