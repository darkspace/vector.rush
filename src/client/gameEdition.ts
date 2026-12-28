import type { GameBackend } from './gameBackend.js';
import type { SessionMode } from './gameMenu.js';

/** Everything that differs between the online and standalone builds. */
export interface GameEdition {
	createBackend(): GameBackend;
	/** Sessions that ENTER GRID offers. If there is only one, it starts right away. */
	sessionChoices: readonly { mode: SessionMode; label: string }[];
	/** Whether `?room=CODE` in the page address joins that private room. */
	hasRoomLinks: boolean;
	/** Whether players on desktop get the chat, which also takes the /commands. */
	hasChat: boolean;
	text: {
		/** Chat message when the player starts a session of their own. */
		sessionStarted: string;
		/** Leaderboard title during a private session. */
		sessionLeaderboard: string;
		/** Notice shown when the connection to the backend is lost. */
		disconnected: string;
	};
}
