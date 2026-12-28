/***********************************************************************************
Description: Stands in for the game server when playing without one. Runs a single
`GameSession` at a time, for one player, who may do everything in it.
***********************************************************************************/

import { GameSession, type SessionHostCallbacks } from '../sim/gameSession.js';
import { parseJoinRequest } from '../sim/joinRequest.js';
import { LeaderboardManager, toPublicLeaderboard } from '../sim/leaderboard.js';
import type { PersistedBotConfig, RoomInitialConfig } from '../sim/roomConfig.js';
import { OPEN_SESSION_RULES } from '../sim/sessionRules.js';
import type { WorkerToPageMessage } from './localProtocol.js';

/** Tells the player apart from CPUs, whose connection id is 0. */
const PLAYER_CONN_ID = 1;

export class LocalServer {
	private session: GameSession | null = null;
	private playerId = 0;
	private bots: PersistedBotConfig[] | null;
	private readonly leaderboard: LeaderboardManager;
	private readonly host: SessionHostCallbacks;

	constructor(
		private readonly post: (msg: WorkerToPageMessage, transfer?: ArrayBuffer[]) => void,
		saved: RoomInitialConfig
	) {
		this.bots = saved.bots;
		this.leaderboard = new LeaderboardManager({
			initialEntries: saved.leaderboard,
			onSave: () => this.save()
		});
		this.host = this.createSessionHost();
	}

	public handleClientMessage(msg: any): void {
		switch (msg.type) {
			case 'join_match':
				this.join(msg);
				break;
			case 'leave_match':
				this.closeSession();
				this.sendLeaderboard();
				break;
			case 'get_leaderboard':
				this.sendLeaderboard();
				break;
			case 'ping':
				this.send({ type: 'pong', id: msg.id, clientTime: msg.clientTime, serverTime: Date.now() });
				break;
			default:
				this.session?.handleClientMessage(this.playerId, msg);
		}
	}

	/** Continues from a save made by another tab, so that saving here does not undo it. */
	public useSave(saved: RoomInitialConfig): void {
		this.bots = saved.bots;
		this.leaderboard.replaceEntries(saved.leaderboard);
		this.sendLeaderboard();
	}

	private join(msg: any): void {
		this.closeSession();
		const { name, preferredColor, vehicle, clientId, playStyle } = parseJoinRequest(msg);
		const session = new GameSession('local', OPEN_SESSION_RULES, true, this.host, {
			bots: this.bots,
			leaderboard: this.leaderboard.getTop10()
		});
		const player = session.addPlayer(
			null,
			name,
			preferredColor,
			vehicle,
			undefined,
			clientId,
			playStyle,
			PLAYER_CONN_ID
		)!; // a new session always has room
		this.session = session;
		this.playerId = player.playerId;
	}

	private closeSession(): void {
		this.session?.dispose();
		this.session = null;
	}

	private createSessionHost(): SessionHostCallbacks {
		return {
			sendJson: (_matchId, _playerId, json) => this.post({ type: 'server_message', json }),
			broadcastJson: (_matchId, json, _excludePlayerId, excludeConnId) => {
				if (excludeConnId !== PLAYER_CONN_ID) {
					this.post({ type: 'server_message', json });
				}
			},
			// Each tick gets its own buffer, which then moves to the page without being copied
			acquireTickBuffer: (minBytes) => {
				const buffer = new ArrayBuffer(minBytes);
				return { buffer, bytes: new Uint8Array(buffer), view: new DataView(buffer) };
			},
			sendBinaryTick: (_matchId, buffer) => this.post({ type: 'state_tick', buffer }, [buffer]),
			getLeaderboardTop10: () => this.leaderboard.getTop10(),
			recordScore: (clientId, displayName, score, runId, playStyle) =>
				this.leaderboard.recordScore(clientId, displayName, score, runId, playStyle),
			updateLeaderboardName: (clientId, displayName, runId) => {
				const changed = this.leaderboard.updateClientName(clientId, displayName, runId);
				if (changed) this.sendLeaderboard();
				return changed;
			},
			onMetaChanged: () => {},
			onPlayerEjected: () => {}, // there is no inactivity limit
			onRoomBotsChanged: (bots) => {
				this.bots = bots;
				this.save();
			},
			clearRoomLeaderboard: () => this.leaderboard.clear()
		};
	}

	private send(msg: object): void {
		this.post({ type: 'server_message', json: JSON.stringify(msg) });
	}

	private sendLeaderboard(): void {
		this.send({ type: 'leaderboard_update', leaderboard: toPublicLeaderboard(this.leaderboard.getTop10()) });
	}

	private save(): void {
		this.post({ type: 'save', data: { bots: this.bots, leaderboard: this.leaderboard.getTop10() } });
	}
}
