/***********************************************************************************
Description: Saved CPU setup & initial configuration a host can hand to a new
`GameSession`. Storage itself belongs to the host (e.g. server/privateRoomStore.ts).
***********************************************************************************/

import { AVAILABLE_COLORS, type VehicleSpeedTier } from '../shared/protocol.js';
import { getVehicleSpeedTier } from '../shared/gridDefs.js';
import type { LeaderboardEntry } from './leaderboard.js';

const MAX_PERSISTED_BOTS = 3;
const VALID_BOT_VEHICLES = new Set(['PROTOTYPE', 'SPECTRUM', 'INTERCEPTOR', 'HYPERDRONE', 'HOLOCYCLE', 'ROVER']);

export interface PersistedBotConfig {
	name: string;
	vehicle: string;
	color: number;
	speedTier: VehicleSpeedTier;
}

export interface RoomInitialConfig {
	bots: PersistedBotConfig[] | null;
	leaderboard: LeaderboardEntry[];
}

/** Sanitize a persisted bot configuration array while preserving null ("never customized"). */
export function sanitizePersistedBots(raw: unknown): PersistedBotConfig[] | null {
	if (raw === null || raw === undefined) return null;
	if (!Array.isArray(raw)) return null;
	const result: PersistedBotConfig[] = [];
	for (let i = 0; i < raw.length && result.length < MAX_PERSISTED_BOTS; i++) {
		const item = raw[i];
		if (!item || typeof item !== 'object') continue;
		const rec = item as Record<string, unknown>;
		const rawName = typeof rec.name === 'string' ? rec.name.trim() : '';
		const name = (rawName || `CPU ${result.length + 1}`).slice(0, 24);
		const rawVehicle = typeof rec.vehicle === 'string' ? rec.vehicle.trim().toUpperCase() : '';
		const vehicle = VALID_BOT_VEHICLES.has(rawVehicle) ? rawVehicle : 'PROTOTYPE';
		const rawColor = typeof rec.color === 'number' ? rec.color : Number.NaN;
		const color = AVAILABLE_COLORS.includes(rawColor)
			? rawColor
			: (AVAILABLE_COLORS[result.length % AVAILABLE_COLORS.length] ?? AVAILABLE_COLORS[0]);
		// Speed tier is fixed per vehicle (any previously saved value is ignored).
		const speedTier: VehicleSpeedTier = getVehicleSpeedTier(vehicle);
		result.push({ name, vehicle, color, speedTier });
	}
	return result;
}
