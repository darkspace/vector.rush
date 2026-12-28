/***********************************************************************************
Description: What players may do in a `GameSession`, decided by whoever creates it.
The simulation follows these rules and never asks what kind of session it is in.
***********************************************************************************/

export interface SessionRules {
	/** Session type reported to clients. The simulation itself never branches on it. */
	mode: 'private' | 'public';
	/** Invite code reported to clients, when the session has one. */
	roomCode?: string;
	/** Whether owners can run commands that change the session (/reset, /time, /minigame...). */
	commandsEnabled: boolean;
	/** Who can add and remove CPUs. */
	cpusManagedBy: 'anyone' | 'owner';
	/** Whether the player with this `clientId` owns the session. */
	isOwner(clientId: string): boolean;
}

/** Every player owns the session, so everything is allowed. */
export const OPEN_SESSION_RULES: SessionRules = {
	mode: 'private',
	commandsEnabled: true,
	cpusManagedBy: 'owner',
	isOwner: () => true
};

/** Nobody owns the session: anyone can manage CPUs, but session commands are off. */
export const PUBLIC_SESSION_RULES: SessionRules = {
	mode: 'public',
	commandsEnabled: false,
	cpusManagedBy: 'anyone',
	isOwner: () => false
};
