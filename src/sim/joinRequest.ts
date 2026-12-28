import type { PlayStyleWire } from '../shared/protocol.js';

/** What a player asks for in a `join_match` message, with defaults for anything missing or invalid. */
export interface JoinRequest {
	name: string;
	preferredColor: number;
	vehicle: string;
	clientId: string;
	playStyle: PlayStyleWire;
}

export function parseJoinRequest(msg: any): JoinRequest {
	return {
		name: typeof msg.name === 'string' ? msg.name : '',
		preferredColor: typeof msg.preferredColor === 'number' ? msg.preferredColor : 0xff1a1a,
		vehicle: typeof msg.vehicle === 'string' && msg.vehicle.trim().length > 0 ? msg.vehicle : 'PROTOTYPE',
		clientId: typeof msg.clientId === 'string' ? msg.clientId : '',
		playStyle: msg.playStyle === 'guardian' || msg.playStyle === 'autojump' ? msg.playStyle : 'manual'
	};
}
