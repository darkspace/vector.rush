/***********************************************************************************
Description: Strongly-typed IPC message definitions and host interfaces shared between
the Main Thread (MatchManager / SessionWorkerPool) and Worker Threads (sessionWorker).
***********************************************************************************/

import type { PlayStyleWire, VehicleSpeedTier } from '../shared/protocol.js';
import type { LeaderboardEntry } from '../sim/leaderboard.js';
import type { PersistedBotConfig, RoomInitialConfig } from '../sim/roomConfig.js';
import type { SessionMetaUpdate, SessionSummary } from '../sim/sessionTypes.js';

export type MainToWorkerMessage =
	| {
			type: 'create_session';
			reqId: number;
			matchId: string;
			/** Set for private rooms; public sessions have none. */
			roomCode?: string;
			initialRoomConfig?: RoomInitialConfig;
	  }
	| {
			type: 'dispose_session';
			matchId: string;
	  }
	| {
			type: 'join_player';
			reqId: number;
			matchId: string;
			connId: number;
			name: string;
			preferredColor: number;
			vehicle: string;
			speed: VehicleSpeedTier;
			clientId: string;
			playStyle: PlayStyleWire;
			ip: string;
	  }
	| {
			type: 'remove_player';
			matchId: string;
			connId: number;
			reason: string;
	  }
	| {
			type: 'client_message';
			matchId: string;
			connId: number;
			msg: any;
	  }
	| {
			type: 'sync_leaderboard';
			leaderboard: LeaderboardEntry[];
	  }
	| {
			type: 'sync_room_leaderboard';
			matchId: string;
			leaderboard: LeaderboardEntry[];
	  }
	| {
			type: 'get_sessions_summary';
			reqId: number;
	  }
	| {
			type: 'recycle_tick_buffer';
			buffer: ArrayBuffer;
	  };

export type WorkerToMainMessage =
	| {
			type: 'rpc_reply';
			reqId: number;
			ok: boolean;
			error?: string;
			playerId?: number;
			summary?: SessionSummary[];
	  }
	| {
			type: 'out_json';
			matchId: string;
			target: 'one' | 'all' | 'except';
			targetPlayerId?: number;
			targetConnId?: number;
			jsonStr: string;
	  }
	| {
			type: 'out_binary_tick';
			matchId: string;
			buffer: ArrayBuffer;
			byteLength: number;
	  }
	| {
			type: 'session_meta';
			meta: SessionMetaUpdate;
	  }
	| {
			type: 'record_score';
			matchId: string;
			roomCode?: string;
			clientId: string;
			displayName: string;
			score: number;
			runId: string;
			playStyle: PlayStyleWire;
	  }
	| {
			type: 'update_leaderboard_name';
			matchId: string;
			roomCode?: string;
			clientId: string;
			displayName: string;
			runId: string;
	  }
	| {
			type: 'room_bots_update';
			matchId: string;
			roomCode: string;
			bots: PersistedBotConfig[];
	  }
	| {
			type: 'clear_room_leaderboard';
			matchId: string;
			roomCode: string;
	  }
	| {
			type: 'eject_player';
			matchId: string;
			playerId: number;
			targetConnId?: number;
			reason: string;
			minsLabel: string;
	  }
	| {
			type: 'player_removed';
			matchId: string;
			playerId: number;
			empty: boolean;
	  };

export interface SessionWorkerData {
	workerIndex: number;
	initialLeaderboard: LeaderboardEntry[];
}
