/***********************************************************************************
Description: The standalone edition, which plays against CPUs in the browser without
a game server. It takes the place of edition.ts in the standalone build.
***********************************************************************************/

import type { GameEdition } from './gameEdition.js';
import { LocalBackend } from './localBackend.js';

export const edition: GameEdition = {
	createBackend: () => new LocalBackend(),
	sessionChoices: [{ mode: 'private', label: 'START SESSION' }],
	hasRoomLinks: false,
	text: {
		sessionStarted: 'Session started',
		sessionLeaderboard: 'ALL-TIME LEADERBOARD',
		disconnected: 'SIMULATION STOPPED'
	}
};
