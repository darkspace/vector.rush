import type { SessionRules } from '../sim/sessionRules.js';
import { derivePrivateRoomCode } from './privateRoomStore.js';

/** Rules for an invite-code room, owned by the client whose id hashes to `roomCode`. */
export function createPrivateRoomRules(roomCode: string): SessionRules {
	return {
		mode: 'private',
		roomCode,
		commandsEnabled: true,
		cpusManagedBy: 'owner',
		isOwner: (clientId) => clientId.trim().length > 0 && derivePrivateRoomCode(clientId) === roomCode
	};
}
