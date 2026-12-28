/***********************************************************************************
Description: The online edition, which plays on a game server. The standalone build
replaces this module with editionStandalone.ts (see vite.config.ts).
***********************************************************************************/

import type { GameEdition } from './gameEdition.js';
import { WebSocketBackend } from './webSocketBackend.js';

export const edition: GameEdition = {
	createBackend: () => new WebSocketBackend(),
	sessionChoices: [
		{ mode: 'private', label: 'START PRIVATE SESSION' },
		{ mode: 'public', label: 'JOIN PUBLIC SESSION' }
	],
	hasRoomLinks: true,
	hasChat: true,
	text: {
		sessionStarted: 'Started Private Session',
		sessionLeaderboard: 'PRIVATE ROOM LEADERBOARD',
		disconnected: 'SERVER DISCONNECTED'
	}
};
