/***********************************************************************************
Description: The standalone edition, which plays against CPUs in the browser without
a game server. It takes the place of edition.ts in the standalone build.
***********************************************************************************/

import { isDebugMode } from './debugMode.js';
import type { GameEdition } from './gameEdition.js';
import { LocalBackend } from './localBackend.js';

export const edition: GameEdition = {
	createBackend: () => new LocalBackend(),
	sessionChoices: [{ mode: 'private', label: 'START SESSION' }],
	hasRoomLinks: false,
	// Nobody to talk to, but the /commands are useful for debugging
	hasChat: isDebugMode(),
	text: {
		sessionStarted: 'Session started',
		sessionLeaderboard: 'ALL-TIME LEADERBOARD',
		disconnected: 'SIMULATION STOPPED'
	}
};
