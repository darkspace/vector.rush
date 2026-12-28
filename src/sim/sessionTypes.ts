/***********************************************************************************
Description: Session metadata & summary shapes that `GameSession` reports to its host.
***********************************************************************************/

export interface SessionPlayerSummary {
	playerId: number;
	name: string;
	color: number;
	state: number;
	gx: number;
	gz: number;
}

export interface SessionSummary {
	matchId: string;
	isPrivate: boolean;
	playerCount: number;
	players: SessionPlayerSummary[];
}

export interface SessionMetaUpdate {
	matchId: string;
	playerCount: number;
	humanCount: number;
	botCount: number;
	activeConnIds: number[];
}
