/***********************************************************************************
Description: Shared network protocol messages, constants & snapshot types.
The server is the sole authority over vehicle mechanics: clients send turn / jump
requests and render the authoritative events and odometer samples broadcast here.
***********************************************************************************/

import {
	ALL_SQUARES_POWERED_MASK,
	FLOOR_TRAIL_LENGTH,
	GRID_SPACING,
	REACTOR_PHASE,
	type CollisionReason,
	type SwitchKeyState,
	type VehicleSpeedTier,
	createEmptySwitchKeys
} from './gridDefs.js';
export { REACTOR_PHASE };
export type { CollisionReason, SwitchKeyState, VehicleSpeedTier };

export const PROTOCOL_VERSION = 4; // Manually bump when making breaking protocol changes
export const WS_CLOSE_PROTOCOL_MISMATCH = 4001;

export const BINARY_MSG_STATE_TICK = 0x01;
export const STATE_TICK_HEADER_BYTES = 44;
export const STATE_TICK_PLAYER_BYTES = 39;
export const STATE_TICK_EVENT_BYTES = 25;

export interface MinigameSpireState {
	slot: number;
	ownerId: number;
	color: number;
	claimed: boolean;
	/** Per-player spire stage within the current 3-spire mini-game (0, 1, 2 = active stage; 3 = all 3 claimed). */
	stage: number;
}

export interface RestoreSpireState {
	/** Slot index `armId * 4 + quadrant` in `0..15`. */
	id: number;
	armId: number;
	/** 0=NW, 1=NE, 2=SW, 3=SE */
	quadrant: number;
	ownerId: number;
	color: number;
	gx: number;
	gz: number;
	worldX: number;
	worldZ: number;
	collected: boolean;
}

/** 'held': the white spire is still inside a living creature of rounds 2-4 and has no cell yet. */
export type GridWormPhase = 'held' | 'falling' | 'active' | 'transforming' | 'spire' | 'collected';

/** One white spire of a Worm Hunt round, from the worm or creature that holds it to its collection. */
export interface GridWormState {
	/** Slot index `0..15` (maps 1:1 to pooled spire slot once transformed). */
	id: number;
	/** Worm Hunt round index `0..3` (0=NE, 1=SE, 2=SW, 3=NW). */
	round: number;
	state: GridWormPhase;
	/** Current leading/anchored grid intersection (and white spire intersection once transformed). */
	gx: number;
	gz: number;
	/** Trailing/other suction-ring grid intersection (adjacent to gx,gz while active). */
	prevGX: number;
	prevGZ: number;
	/** Previous trailing cell that the flipping ring departed from during the current Slinky step. */
	fromGX: number;
	fromGZ: number;
	/** Monotonic Slinky flip step count (parity alternates which end ring is anchored vs flipping). */
	stepCount: number;
	/** Delay before this worm starts falling from the sky (staggered over WORM_DROP_WINDOW_SEC). */
	fallDelaySec: number;
	/** Total elapsed seconds since round start for fall/touchdown interpolation. */
	fallElapsedSec: number;
	/** Elapsed seconds into the current Slinky step animation (`>= WORM_STEP_ANIM_DURATION_SEC` when resting). */
	stepAnimElapsedSec: number;
	/** Elapsed seconds into the stand-up & transform-to-spire animation (`0..WORM_TRANSFORM_DURATION_SEC`). */
	transformElapsedSec: number;
	/** Player ID that collected the transformed white spire (0 until collected). */
	collectedBy?: number;
}

export interface WormUpdateMsg {
	type: 'worm_update';
	round: number;
	worms: GridWormState[];
	/** Optional event hint for client SFX/VFX ('spawn' | 'step' | 'land' | 'lasso' | 'spire' | 'collect'). */
	reason?: 'spawn' | 'step' | 'land' | 'lasso' | 'spire' | 'collect';
	/** Worm IDs affected by the current event (e.g. newly lassoed worms for transform SFX). */
	eventIds?: number[];
}

/** A Seeker: glides along straight legs on its own, follows `ownerId`, or hovers in front of a crab to distract it. */
export interface SeekerState {
	id: number;
	/** Player it is following (0 while roaming). */
	ownerId: number;
	/** Current roaming leg in world units. */
	fromX: number;
	fromZ: number;
	toX: number;
	toZ: number;
	legElapsedSec: number;
	legDurationSec: number;
	/** Creature id this Seeker is currently hovering in front of to distract, if any. */
	distractCreatureId?: number;
	/** Fixed world spot where it hovers while distracting a creature. */
	distractX?: number;
	distractZ?: number;
	/** World spot of the creature it faces while distracting it. */
	distractLookX?: number;
	distractLookZ?: number;
}

export type SeekerUpdateReason = 'spawn' | 'roam' | 'befriend' | 'lost' | 'distract' | 'return';

export interface SeekerEvent {
	reason: SeekerUpdateReason;
	seekerId: number;
}

export interface SeekerUpdateMsg {
	type: 'seeker_update';
	seekers: SeekerState[];
	events: SeekerEvent[];
}

export interface SessionSummaryPlayerStats {
	key: string;
	playerId: number; // 1..4 if currently connected, 0 if departed
	name: string;
	color: number;
	vehicle: string;
	playStyle: PlayStyleWire;
	isBot: boolean;
	status: 'active' | 'spectating' | 'left';
	ready: boolean;
	points: number;
	bestSpireTimeSec: number | null;
	bestSpireSector: number | null; // 1..12
	sessionTimeSec: number;
	chargesCollected: number;
	coloredSpiresCaptured: number;
	firstPlaceFinishes: number;
	centerSpiresCaptured: number;
	wormSpiresCaptured: number;
	crashes: number;
	rewinds: number;
	leaderboardRank: number | null; // 1..10 if placed on Top-10 leaderboard
	isNewHighScore: boolean;
}

export interface SessionSummaryPayload {
	cycleDurationSec: number;
	totalWaitSec: number;
	remainingSec: number;
	requiredHumanIds: number[];
	readyPlayerIds: number[];
	players: SessionSummaryPlayerStats[];
}

export function createEmptyMinigameSpires(): MinigameSpireState[] {
	return [
		{ slot: 0, ownerId: 0, color: 0, claimed: false, stage: 0 },
		{ slot: 1, ownerId: 0, color: 0, claimed: false, stage: 0 },
		{ slot: 2, ownerId: 0, color: 0, claimed: false, stage: 0 },
		{ slot: 3, ownerId: 0, color: 0, claimed: false, stage: 0 }
	];
}

export const MINIGAME_FLAG_RACE_STARTED = 0x01;
export const MINIGAME_FLAG_FADING_OUT = 0x02;
export const MINIGAME_RISING_SQ_SHIFT = 2;
export const MINIGAME_RISING_SQ_MASK = 0xfc; // 6 bits (0..15 squares, 63 = none)
export const MINIGAME_NO_RISING_SQUARE = 63;

export function decodeMinigameRisingSquare(minigameFlags: number): number {
	return (minigameFlags & MINIGAME_RISING_SQ_MASK) >>> MINIGAME_RISING_SQ_SHIFT;
}

export const COLLISION_REASONS: readonly CollisionReason[] = [
	'None',
	'Wall',
	'Building',
	'Trail',
	'Obstacle',
	'PowerTower',
	'ColorMismatch'
];

export const SPEED_TIER_CODES: readonly VehicleSpeedTier[] = [
	'SLOWER',
	'STANDARD',
	'HURRY'
];

export function collisionReasonToCode(reason: CollisionReason): number {
	switch (reason) {
		case 'Wall': return 1;
		case 'Building': return 2;
		case 'Trail': return 3;
		case 'Obstacle': return 4;
		case 'PowerTower': return 5;
		case 'ColorMismatch': return 6;
		default: return 0;
	}
}

export function speedTierToCode(tier: VehicleSpeedTier): number {
	if (tier === 'SLOWER') return 0;
	if (tier === 'HURRY') return 2;
	return 1;
}

export function encodeSignedDir(dir: number): number {
	if (dir === 1) return 1;
	if (dir === -1) return 2;
	return 0;
}

export function decodeSignedDir(code: number): number {
	if (code === 1) return 1;
	if (code === 2) return -1;
	return 0;
}

export const TICK_RATE_HZ = 30;
export const TICK_INTERVAL_MS = 1000 / TICK_RATE_HZ;
/** Fixed simulation timestep (seconds) used for every server tick. */
export const TICK_DT = 1 / TICK_RATE_HZ;
/**
 * Clients render the authoritative timeline this many ticks behind the newest server
 * tick so that vehicles always interpolate between received samples (constant velocity,
 * no extrapolation past an intersection whose turn has not been reported yet).
 * 2 ticks at 30 Hz = 66.7 ms interpolation buffer.
 */
export const INTERP_DELAY_TICKS = 2;
export const MAX_PLAYERS_PER_MATCH = 4;
export const MATERIALIZE_PERIOD = 5.0;
export const RESPAWN_COOLDOWN_TIME = 0.25; // Eat spawn/jump input for 250 ms after a vehicle crash

export enum VEHICLE_STATE {
	DRIVING = 0,
	MATERIALIZING = 1,
	DEREZ = 2,
	EXPLODING = 3,
	REWINDING = 4,
	SPECTATING = 5
}

export const AVAILABLE_COLORS: number[] = [
	0xff1a1a, // RED
	0x0070e0, // BLUE
	0xffea00, // YELLOW
	0xff2a9d, // PINK
	0x00cc36  // GREEN
];

export interface TrailSegmentSnapshot {
	startX: number;
	startZ: number;
	endX: number;
	endZ: number;
	dir: number;
	startTurn: number;
	endTurn: number;
}

export interface PlayerSnapshot {
	playerId: number;
	name: string;
	color: number;
	vehicle: string;
	speedTier?: VehicleSpeedTier;
	isBot?: boolean;
	state: VEHICLE_STATE;
	materializeFraction: number;
	gx: number;
	gz: number;
	segmentProgress: number;
	worldX: number;
	worldY: number;
	worldZ: number;
	cardinalDir: number;
	speed: number;
	/** Total distance driven since spawn. */
	dist: number;
	airborne: boolean;
	jumpStep: number;
	/** Odometer at the current jump's launch intersection (-1 when grounded). */
	jumpLaunchDist: number;
	/** Odometer launch distances for all jumps in the current run. */
	jumps?: number[];
	pendingTurns: number[];
	pendingJump: boolean;
	collisionReason: CollisionReason;
	speedpadBoosted?: boolean;
	trailLengthLimit?: number;
	/** Length the trail limit is moving toward (Seekers raise it 5x; Light Moths and Hunters lower/cap it). */
	trailTarget?: number;
	trailSegments: TrailSegmentSnapshot[];
	score: number;
}

/** Per-player authoritative state included in every `state_tick`. */
export interface PlayerTickState {
	playerId: number;
	state: VEHICLE_STATE;
	materializeFraction: number;
	dist: number;
	speed: number;
	gx: number;
	gz: number;
	worldX: number;
	worldZ: number;
	cardinalDir: number;
	airborne: boolean;
	pendingTurns: number[];
	pendingJump: boolean;
	speedpadBoosted?: boolean;
	speedTier?: VehicleSpeedTier;
	/** Highest input sequence number the server has processed for this player. */
	lastSeq: number;
	score: number;
	finishedMinigame?: boolean;
	braking?: boolean;
	trailTarget?: number;
}

/**
 * Authoritative intersection event. Every turn / jump / landing / collision carries the
 * intersection grid coordinates (gx, gz), its world position and the vehicle odometer there.
 */
export interface ServerVehicleEvent {
	playerId: number;
	tick: number;
	gx: number;
	gz: number;
	worldX: number;
	worldZ: number;
	dist: number;
	landed: boolean;
	turnDir: number;
	strafeDir?: number;
	newCardinalDir: number;
	jumped: boolean;
	collided: boolean;
	wrapped?: boolean;
	collisionReason: CollisionReason;
}

export type PlayStyleWire = 'manual' | 'autojump' | 'guardian';

/** A leaderboard row as clients see it. */
export interface LeaderboardEntry {
	/** From `getPlayerTag`; never the player's `clientId`, which is secret. */
	playerTag: string;
	name: string;
	score: number;
	timestamp: number;
	playStyle?: PlayStyleWire;
}

export interface PointAwardMsg {
	type: 'point_award';
	playerId: number;
	name: string;
	points: number;
	description: string;
	totalScore: number;
	streakTier?: number;
	broadcastToast?: boolean;
}

export interface LeaderboardUpdateMsg {
	type: 'leaderboard_update';
	leaderboard: LeaderboardEntry[];
}

export interface MenuStateMsg {
	type: 'menu_state';
	open: boolean;
}

export interface SetPlayStyleMsg {
	type: 'set_play_style';
	playStyle: PlayStyleWire;
}

export interface AddBotMsg {
	type: 'add_bot';
	name?: string;
	vehicle?: string;
	color?: number;
}

export interface RemoveBotMsg {
	type: 'remove_bot';
}

export interface RespawnMsg {
	type: 'respawn';
	name?: string;
}

export interface ResetSessionMsg {
	type: 'reset_session';
}

export interface LeaveMatchMsg {
	type: 'leave_match';
}

export function isValidPlayerName(name: string): boolean {
	if (!name || typeof name !== 'string') return false;
	const trimmed = name.trim();
	if (trimmed.length === 0 || trimmed.length > 16) return false;
	if (/[^\w\s\-_.]/.test(trimmed)) return false;
	return true;
}

export interface StateTickMsg {
	type: 'state_tick';
	serverTick: number;
	players: PlayerTickState[];
	events: ServerVehicleEvent[];
	collectedPickups: number[];
	collectedObstaclePickups: number[];
	reactorPhase: REACTOR_PHASE;
	switchMask: number;
	switchKeys: SwitchKeyState[];
	cinematicProgress: number;
	collapseElapsedSec: number;
	minigameRound: number;
	minigameFlags: number;
	poweredSquaresMask: number;
	minigameTimerSec: number;
	minigameSpires: MinigameSpireState[];
}

export function resolveKeyColorIndex(colorHex: number): number {
	const idx = AVAILABLE_COLORS.indexOf(colorHex);
	return idx >= 0 ? idx : 0x07;
}

export function resolveKeyColorFromIndex(idx: number): number {
	return idx >= 0 && idx < AVAILABLE_COLORS.length ? AVAILABLE_COLORS[idx] : AVAILABLE_COLORS[0];
}

export function readSwitchKeysFromView(
	view: DataView,
	outKeys: SwitchKeyState[] = createEmptySwitchKeys(),
	headerKeyOffset = 20
): SwitchKeyState[] {
	for (let i = 0; i < 4; i++) {
		const off = headerKeyOffset + i * 2;
		const ownerId = view.getUint8(off);
		const packed = view.getUint8(off + 1);
		const k = outKeys[i];
		k.armId = i;
		k.ownerId = ownerId;
		k.collected = ownerId > 0 && (packed & 0x80) !== 0;
		k.spiresMask = ownerId > 0 ? ((packed >>> 3) & 0x0f) : 0;
		k.color = ownerId > 0 ? resolveKeyColorFromIndex(packed & 0x07) : 0;
	}
	return outKeys;
}

export function readMinigameSpiresFromView(
	view: DataView,
	outSpires: MinigameSpireState[] = createEmptyMinigameSpires(),
	headerSpireOffset = 36
): MinigameSpireState[] {
	for (let i = 0; i < 4; i++) {
		const off = headerSpireOffset + i * 2;
		const ownerId = view.getUint8(off);
		const packed = view.getUint8(off + 1);
		const s = outSpires[i];
		s.slot = i;
		s.ownerId = ownerId;
		s.claimed = ownerId > 0 && (packed & 0x80) !== 0;
		s.stage = ownerId > 0 ? ((packed >>> 3) & 0x03) : 0;
		s.color = ownerId > 0 ? resolveKeyColorFromIndex(packed & 0x07) : 0;
	}
	return outSpires;
}

export function writeStateTickHeader(
	view: DataView,
	playerCount: number,
	eventCount: number,
	serverTick: number,
	pickupBitmaskBytes: number,
	obstacleBitmaskBytes: number,
	reactorPhase: REACTOR_PHASE = REACTOR_PHASE.ELEVATED,
	switchMask = 0,
	cinematicProgress = 0,
	collapseElapsedSec = 0,
	switchKeys?: readonly SwitchKeyState[],
	minigameRound = 255,
	minigameFlags = (MINIGAME_NO_RISING_SQUARE << MINIGAME_RISING_SQ_SHIFT),
	poweredSquaresMask = ALL_SQUARES_POWERED_MASK,
	minigameTimerSec = 0,
	minigameSpires?: readonly MinigameSpireState[]
): void {
	const clampedProg = Math.max(0.0, Math.min(1.0, cinematicProgress));
	view.setUint8(0, BINARY_MSG_STATE_TICK);
	view.setUint8(1, playerCount);
	view.setUint16(2, eventCount, true);
	view.setUint32(4, serverTick >>> 0, true);
	view.setUint16(8, pickupBitmaskBytes, true);
	view.setUint16(10, obstacleBitmaskBytes, true);
	view.setUint8(12, reactorPhase & 0xff);
	view.setUint8(13, switchMask & 0xff);
	view.setUint16(14, Math.round(clampedProg * 65535) & 0xffff, true);
	view.setFloat32(16, collapseElapsedSec, true);

	for (let i = 0; i < 4; i++) {
		const off = 20 + i * 2;
		const k = switchKeys && i < switchKeys.length ? switchKeys[i] : undefined;
		if (k && k.ownerId > 0) {
			const cIdx = resolveKeyColorIndex(k.color) & 0x07;
			const spiresBits = (k.spiresMask & 0x0f) << 3;
			const packed = (k.collected ? 0x80 : 0) | spiresBits | cIdx;
			view.setUint8(off, k.ownerId & 0xff);
			view.setUint8(off + 1, packed);
		} else {
			view.setUint8(off, 0);
			view.setUint8(off + 1, 0);
		}
	}

	view.setUint8(28, minigameRound & 0xff);
	view.setUint8(29, minigameFlags & 0xff);
	view.setUint16(30, poweredSquaresMask & 0xffff, true);
	view.setFloat32(32, minigameTimerSec, true);

	for (let i = 0; i < 4; i++) {
		const off = 36 + i * 2;
		const s = minigameSpires && i < minigameSpires.length ? minigameSpires[i] : undefined;
		if (s && s.ownerId > 0) {
			const cIdx = resolveKeyColorIndex(s.color) & 0x07;
			const stageBits = ((s.stage ?? 0) & 0x03) << 3;
			const packed = (s.claimed ? 0x80 : 0) | stageBits | cIdx;
			view.setUint8(off, s.ownerId & 0xff);
			view.setUint8(off + 1, packed);
		} else {
			view.setUint8(off, 0);
			view.setUint8(off + 1, 0);
		}
	}
}

export function writeStateTickPlayer(
	view: DataView,
	offset: number,
	playerId: number,
	state: VEHICLE_STATE,
	gx: number,
	gz: number,
	cardinalDir: number,
	airborne: boolean,
	pendingJump: boolean,
	speedpadBoosted: boolean,
	speedTier: VehicleSpeedTier,
	turnQueue: number[],
	materializeFraction: number,
	speed: number,
	worldX: number,
	worldZ: number,
	lastSeq: number,
	score: number,
	dist: number,
	finishedMinigame = false,
	braking = false,
	trailTarget = FLOOR_TRAIL_LENGTH
): void {
	const turnCount = turnQueue.length > 2 ? 2 : turnQueue.length;
	const t0 = turnCount > 0 ? encodeSignedDir(turnQueue[0]) : 0;
	const t1 = turnCount > 1 ? encodeSignedDir(turnQueue[1]) : 0;
	const flags =
		(cardinalDir & 0x03) |
		(airborne ? 0x04 : 0) |
		(pendingJump ? 0x08 : 0) |
		(speedpadBoosted ? 0x10 : 0) |
		((speedTierToCode(speedTier) & 0x03) << 5) |
		((turnCount & 0x03) << 7) |
		((t0 & 0x03) << 9) |
		((t1 & 0x03) << 11) |
		(finishedMinigame ? 0x2000 : 0) |
		(braking ? 0x4000 : 0);

	view.setUint8(offset, playerId);
	view.setUint8(offset + 1, state);
	view.setUint8(offset + 2, gx);
	view.setUint8(offset + 3, gz);
	view.setUint16(offset + 4, flags, true);
	view.setFloat32(offset + 6, materializeFraction, true);
	view.setFloat32(offset + 10, speed, true);
	view.setFloat32(offset + 14, worldX, true);
	view.setFloat32(offset + 18, worldZ, true);
	view.setUint32(offset + 22, lastSeq >>> 0, true);
	view.setUint32(offset + 26, score < 0 ? 0 : (score >>> 0), true);
	view.setFloat64(offset + 30, dist, true);
	view.setUint8(offset + 38, Math.max(0, Math.min(255, Math.round(trailTarget * 2))));
}

export function writeStateTickEvent(
	view: DataView,
	offset: number,
	playerId: number,
	gx: number,
	gz: number,
	newCardinalDir: number,
	landed: boolean,
	jumped: boolean,
	collided: boolean,
	turnDir: number,
	strafeDir: number,
	collisionReason: CollisionReason,
	tick: number,
	worldX: number,
	worldZ: number,
	dist: number,
	wrapped = false
): void {
	const flags =
		(newCardinalDir & 0x03) |
		(landed ? 0x04 : 0) |
		(jumped ? 0x08 : 0) |
		(collided ? 0x10 : 0) |
		((encodeSignedDir(turnDir) & 0x03) << 5) |
		((encodeSignedDir(strafeDir) & 0x03) << 7) |
		((collisionReasonToCode(collisionReason) & 0x07) << 9) |
		(wrapped ? 0x1000 : 0);

	view.setUint8(offset, playerId);
	view.setUint8(offset + 1, gx);
	view.setUint8(offset + 2, gz);
	view.setUint16(offset + 3, flags, true);
	view.setUint32(offset + 5, tick >>> 0, true);
	view.setFloat32(offset + 9, worldX, true);
	view.setFloat32(offset + 13, worldZ, true);
	view.setFloat64(offset + 17, dist, true);
}

/**
 * Decodes a binary `state_tick` payload into a `StateTickMsg` object.
 * Used by tests or fallback consumers; live client code reads directly via `DataView`
 * without allocating objects or strings.
 */
export function decodeStateTickBinary(view: DataView, byteLength: number): StateTickMsg | null {
	if (byteLength < STATE_TICK_HEADER_BYTES) return null;
	if (view.getUint8(0) !== BINARY_MSG_STATE_TICK) return null;

	const playerCount = view.getUint8(1);
	const eventCount = view.getUint16(2, true);
	const serverTick = view.getUint32(4, true);
	const pickupByteCount = view.getUint16(8, true);
	const obstacleByteCount = view.getUint16(10, true);
	const reactorPhase = view.getUint8(12) as REACTOR_PHASE;
	const switchMask = view.getUint8(13);
	const cinematicProgress = view.getUint16(14, true) / 65535;
	const collapseElapsedSec = view.getFloat32(16, true);
	const switchKeys = readSwitchKeysFromView(view);
	const minigameRound = view.getUint8(28);
	const minigameFlags = view.getUint8(29);
	const poweredSquaresMask = view.getUint16(30, true);
	const minigameTimerSec = view.getFloat32(32, true);
	const minigameSpires = readMinigameSpiresFromView(view);

	const pickupOffset = STATE_TICK_HEADER_BYTES;
	const obstacleOffset = pickupOffset + pickupByteCount;
	const playersOffset = obstacleOffset + obstacleByteCount;
	const eventsOffset = playersOffset + playerCount * STATE_TICK_PLAYER_BYTES;
	const expectedBytes = eventsOffset + eventCount * STATE_TICK_EVENT_BYTES;
	if (byteLength < expectedBytes) return null;

	const collectedPickups: number[] = [];
	for (let b = 0; b < pickupByteCount; b++) {
		const mask = view.getUint8(pickupOffset + b);
		if (mask === 0) continue;
		for (let bit = 0; bit < 8; bit++) {
			if ((mask & (1 << bit)) !== 0) {
				collectedPickups.push((b << 3) + bit);
			}
		}
	}

	const collectedObstaclePickups: number[] = [];
	for (let b = 0; b < obstacleByteCount; b++) {
		const mask = view.getUint8(obstacleOffset + b);
		if (mask === 0) continue;
		for (let bit = 0; bit < 8; bit++) {
			if ((mask & (1 << bit)) !== 0) {
				collectedObstaclePickups.push((b << 3) + bit);
			}
		}
	}

	const players: PlayerTickState[] = [];
	for (let i = 0; i < playerCount; i++) {
		const pOff = playersOffset + i * STATE_TICK_PLAYER_BYTES;
		const flags = view.getUint16(pOff + 4, true);
		const turnCount = (flags >> 7) & 0x03;
		const pendingTurns: number[] = [];
		if (turnCount > 0) pendingTurns.push(decodeSignedDir((flags >> 9) & 0x03));
		if (turnCount > 1) pendingTurns.push(decodeSignedDir((flags >> 11) & 0x03));

		players.push({
			playerId: view.getUint8(pOff),
			state: view.getUint8(pOff + 1) as VEHICLE_STATE,
			gx: view.getUint8(pOff + 2),
			gz: view.getUint8(pOff + 3),
			cardinalDir: flags & 0x03,
			airborne: (flags & 0x04) !== 0,
			pendingJump: (flags & 0x08) !== 0,
			speedpadBoosted: (flags & 0x10) !== 0,
			speedTier: SPEED_TIER_CODES[(flags >> 5) & 0x03] ?? 'STANDARD',
			pendingTurns,
			materializeFraction: view.getFloat32(pOff + 6, true),
			speed: view.getFloat32(pOff + 10, true),
			worldX: view.getFloat32(pOff + 14, true),
			worldZ: view.getFloat32(pOff + 18, true),
			lastSeq: view.getUint32(pOff + 22, true),
			score: view.getUint32(pOff + 26, true),
			dist: view.getFloat64(pOff + 30, true),
			finishedMinigame: (flags & 0x2000) !== 0,
			braking: (flags & 0x4000) !== 0,
			trailTarget: view.getUint8(pOff + 38) * 0.5
		});
	}

	const events: ServerVehicleEvent[] = [];
	for (let i = 0; i < eventCount; i++) {
		const eOff = eventsOffset + i * STATE_TICK_EVENT_BYTES;
		const flags = view.getUint16(eOff + 3, true);
		events.push({
			playerId: view.getUint8(eOff),
			gx: view.getUint8(eOff + 1),
			gz: view.getUint8(eOff + 2),
			newCardinalDir: flags & 0x03,
			landed: (flags & 0x04) !== 0,
			jumped: (flags & 0x08) !== 0,
			collided: (flags & 0x10) !== 0,
			wrapped: (flags & 0x1000) !== 0,
			turnDir: decodeSignedDir((flags >> 5) & 0x03),
			strafeDir: decodeSignedDir((flags >> 7) & 0x03),
			collisionReason: COLLISION_REASONS[(flags >> 9) & 0x07] ?? 'None',
			tick: view.getUint32(eOff + 5, true),
			worldX: view.getFloat32(eOff + 9, true),
			worldZ: view.getFloat32(eOff + 13, true),
			dist: view.getFloat64(eOff + 17, true)
		});
	}

	return {
		type: 'state_tick',
		serverTick,
		players,
		events,
		collectedPickups,
		collectedObstaclePickups,
		reactorPhase,
		switchMask,
		switchKeys,
		cinematicProgress,
		collapseElapsedSec,
		minigameRound,
		minigameFlags,
		poweredSquaresMask,
		minigameTimerSec,
		minigameSpires
	};
}

