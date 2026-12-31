/***********************************************************************************
Description: Shared grid constants, cardinal-direction helpers and deterministic city
seed definitions used by both the authoritative server and the WebGL client.
Contains NO simulation logic (the grid simulation lives exclusively in sim/gridCore.ts).
***********************************************************************************/

import {
	ALL_MINIGAME_SPEEDPAD_SEGMENTS,
	ALL_SQUARES_POWERED_MASK,
	CENTER_SQUARE_INDEX,
	CITY_RESTORE_DURATION,
	GRID_SQUARES,
	INNER_SQUARE_COUNT,
	INNER_SQUARE_INDICES,
	MINIGAME_COUNTDOWN_SEC,
	MINIGAME_INTRO_DURATION,
	MINIGAME_INTRO_FLY_BACK_DURATION,
	MINIGAME_INTRO_FLY_TO_DURATION,
	MINIGAME_INTRO_HOLD_RISE_DURATION,
	MINIGAME_ORDER_LABELS,
	MINIGAME_ORDER_POINTS,
	MINIGAME_PARK_COUNTDOWN_DURATION,
	MINIGAME_ROUND_COUNT,
	MINIGAME_SPIRE_RISE_DURATION,
	MINIGAME_VEHICLE_FADE_DURATION,
	CENTERPIECE_OCTAGON_MANHATTAN_GRID,
	CENTERPIECE_RADIUS_GRID,
	isOffsetInsideCenterpiece,
	OUTER_SQUARE_COUNT,
	OUTER_SQUARE_LAYOUTS,
	PERIMETER_MINIGAMES,
	POWER_COLLECTORS,
	POWER_COLLECTOR_COUNT,
	POWER_COLLECTOR_HEIGHT,
	POWER_COLLECTOR_IMPACT_Y,
	POWER_COLLECTOR_RADIUS_GRID,
	POWER_COLLECTOR_RADIUS_WORLD,
	POWER_DOWN_DURATION,
	POWER_DOWN_POST_DELAY,
	POWER_DOWN_TOTAL_DURATION,
	SHORT_WALL_HEIGHT,
	SHORT_WALL_WIDTH,
	SPIRES_PER_MINIGAME,
	SQUARE_POWERUP_DURATION,
	TOTAL_GRID_SQUARES,
	WORMS_PER_PLAYER_BY_ROUND,
	MAX_WORMS_PER_ROUND,
	MAX_ROUND_SPIRES,
	WORM_DROP_WINDOW_SEC,
	WORM_FALL_DURATION_SEC,
	WORM_STEP_INTERVAL_SEC,
	WORM_STEP_ANIM_DURATION_SEC,
	WORM_TRANSFORM_DURATION_SEC,
	WORM_OUTRO_RESTORE_DURATION_SEC,
	WORM_SPIRE_POINTS,
	WORM_HAZARD_CLEARANCE_GRID,
	WORM_INNER_QUADRANT_BOUNDS,
	MAX_SEEKERS,
	SEEKER_BEFRIEND_RADIUS,
	SEEKER_ROAM_SPEED,
	type CustomSpeedpadSegment,
	type GridSquareRegion,
	type InnerPowerCollectorSpec,
	type MinigameSpawnSpec,
	type MinigameSpireSpec,
	type OuterSquareLayoutSpec,
	type PerimeterMinigameSpec,
	type ShortWallCell,
	type WormInnerQuadrantBounds,
	computeMinigamePrizePoints,
	generateShortWallCells,
	getInnerSquareIndexForRound,
	getMinigameSpireSpec,
	getSquareIndexForGrid,
	getSquareIndexForWorld,
	getWormsPerPlayerForRound,
	isGridInWormInnerQuadrant,
	isGridInsidePowerCollector,
	isInnerSquareIndex,
	isWorldInsidePowerCollector
} from './perimeterSquares.js';

export {
	ALL_MINIGAME_SPEEDPAD_SEGMENTS,
	ALL_SQUARES_POWERED_MASK,
	CENTER_SQUARE_INDEX,
	CITY_RESTORE_DURATION,
	GRID_SQUARES,
	INNER_SQUARE_COUNT,
	INNER_SQUARE_INDICES,
	MINIGAME_COUNTDOWN_SEC,
	MINIGAME_INTRO_DURATION,
	MINIGAME_INTRO_FLY_BACK_DURATION,
	MINIGAME_INTRO_FLY_TO_DURATION,
	MINIGAME_INTRO_HOLD_RISE_DURATION,
	MINIGAME_ORDER_LABELS,
	MINIGAME_ORDER_POINTS,
	MINIGAME_PARK_COUNTDOWN_DURATION,
	MINIGAME_ROUND_COUNT,
	MINIGAME_SPIRE_RISE_DURATION,
	MINIGAME_VEHICLE_FADE_DURATION,
	CENTERPIECE_OCTAGON_MANHATTAN_GRID,
	CENTERPIECE_RADIUS_GRID,
	isOffsetInsideCenterpiece,
	OUTER_SQUARE_COUNT,
	OUTER_SQUARE_LAYOUTS,
	PERIMETER_MINIGAMES,
	POWER_COLLECTORS,
	POWER_COLLECTOR_COUNT,
	POWER_COLLECTOR_HEIGHT,
	POWER_COLLECTOR_IMPACT_Y,
	POWER_COLLECTOR_RADIUS_GRID,
	POWER_COLLECTOR_RADIUS_WORLD,
	POWER_DOWN_DURATION,
	POWER_DOWN_POST_DELAY,
	POWER_DOWN_TOTAL_DURATION,
	SHORT_WALL_HEIGHT,
	SHORT_WALL_WIDTH,
	SPIRES_PER_MINIGAME,
	SQUARE_POWERUP_DURATION,
	TOTAL_GRID_SQUARES,
	WORMS_PER_PLAYER_BY_ROUND,
	MAX_WORMS_PER_ROUND,
	MAX_ROUND_SPIRES,
	WORM_DROP_WINDOW_SEC,
	WORM_FALL_DURATION_SEC,
	WORM_STEP_INTERVAL_SEC,
	WORM_STEP_ANIM_DURATION_SEC,
	WORM_TRANSFORM_DURATION_SEC,
	WORM_OUTRO_RESTORE_DURATION_SEC,
	WORM_SPIRE_POINTS,
	WORM_HAZARD_CLEARANCE_GRID,
	WORM_INNER_QUADRANT_BOUNDS,
	MAX_SEEKERS,
	SEEKER_BEFRIEND_RADIUS,
	SEEKER_ROAM_SPEED,
	type CustomSpeedpadSegment,
	type GridSquareRegion,
	type InnerPowerCollectorSpec,
	type MinigameSpawnSpec,
	type MinigameSpireSpec,
	type OuterSquareLayoutSpec,
	type PerimeterMinigameSpec,
	type ShortWallCell,
	type WormInnerQuadrantBounds,
	computeMinigamePrizePoints,
	generateShortWallCells,
	getInnerSquareIndexForRound,
	getMinigameSpireSpec,
	getSquareIndexForGrid,
	getSquareIndexForWorld,
	getWormsPerPlayerForRound,
	isGridInWormInnerQuadrant,
	isGridInsidePowerCollector,
	isInnerSquareIndex,
	isWorldInsidePowerCollector
};

export const GRID_SPACING = 5;
export const GRID_HALF_EXTENT = 100; // 100 intervals * 5 units = 500.0 world halfSize
export const GRID_SIZE = GRID_HALF_EXTENT * 2 + 1; // 201 x 201 intersections

/** Absolute maximum light-trail length in grid intersections (20 intersections = 100 world units); 5x default while a Seeker follows. */
export const MAX_TRAIL_INTERSECTIONS = 20;
/** Absolute maximum light-trail length in world units (100.0); 5x default while a Seeker follows the vehicle. */
export const MAX_TRAIL_LENGTH = MAX_TRAIL_INTERSECTIONS * GRID_SPACING;
/** Default light-trail length in grid intersections (4 intersections = 20 world units) with no modifiers active. */
export const FLOOR_TRAIL_INTERSECTIONS = 4;
/** Default light-trail length in world units (20.0) on regular floor or speedpads with no other mechanics active. */
export const FLOOR_TRAIL_LENGTH = FLOOR_TRAIL_INTERSECTIONS * GRID_SPACING;
/** Minimum light-trail length in grid intersections (4 intersections = 20 world units; moths stop eating at default length). */
export const MIN_TRAIL_INTERSECTIONS = FLOOR_TRAIL_INTERSECTIONS;
/** Minimum light-trail length in world units (20.0). */
export const MIN_TRAIL_LENGTH = FLOOR_TRAIL_LENGTH;
/** Rate (trail-limit units per world unit driven) at which dynamic trail limit smoothly transitions between limits. */
export const TRAIL_LENGTH_TRANSITION_RATE = 1.0;
/** Minimum shrink rate (units/sec) when shortening an over-limit trail (e.g. after a Seeker breaks away). */
export const TRAIL_SHRINK_MIN_RATE_PER_SEC = 20.0;

/** Target trail-length limit for the vehicle's current Seeker state (5x while followed by a Seeker, 20u otherwise). */
export function getTargetTrailLength(seekerBoost: boolean): number {
	return seekerBoost ? MAX_TRAIL_LENGTH : FLOOR_TRAIL_LENGTH;
}

/** Seeker befriending trail-lengthening cinematic timing (seconds). Camera pans back in lockstep with trail growth. */
export const SEEKER_CINEMATIC_PULL_OUT_SEC = 0.0;
export const SEEKER_CINEMATIC_GROW_SEC = 1.90;
export const SEEKER_CINEMATIC_HOLD_SEC = 0.30;
export const SEEKER_CINEMATIC_DURATION_SEC =
	SEEKER_CINEMATIC_PULL_OUT_SEC + SEEKER_CINEMATIC_GROW_SEC + SEEKER_CINEMATIC_HOLD_SEC;
export const SEEKER_CINEMATIC_RETURN_SEC = 0.75;

/**
 * Number of grid intervals spanned by a jump:
 * - Default 4: clears 3 intersections in front of the launch intersection (L+1, L+2, L+3)
 *   and lands on the 4th intersection (L+4).
 * - Set to 3 to clear 2 intersections in front (L+1, L+2) and land on the 3rd (L+3).
 */
export const JUMP_LANDING_INTERVAL = 4;

/** Peak visual height of a jump arch in world units. */
export const JUMP_PEAK_HEIGHT = 3.75;

/**
 * Maximum number of turn requests the server buffers per approach:
 * the 1st executes at the approaching intersection, the 2nd at the subsequent
 * intersection (allowing a U-turn); any further requests are ignored.
 */
export const MAX_QUEUED_TURNS = 2;

export enum CARDINAL_DIR {
	DOWN = 0,
	RIGHT = 1,
	UP = 2,
	LEFT = 3
}

export type CollisionReason = 'None' | 'Wall' | 'Building' | 'Trail' | 'Obstacle' | 'PowerTower' | 'ColorMismatch';

export function dirDeltaX(dir: CARDINAL_DIR): number {
	if (dir === CARDINAL_DIR.RIGHT) return 1;
	if (dir === CARDINAL_DIR.LEFT) return -1;
	return 0;
}

export function dirDeltaZ(dir: CARDINAL_DIR): number {
	if (dir === CARDINAL_DIR.DOWN) return 1;
	if (dir === CARDINAL_DIR.UP) return -1;
	return 0;
}

export function cardinalToDegrees(dir: CARDINAL_DIR): number {
	return (dir * 90) % 360;
}

/** Applies a relative turn (1 = left / +90 deg, -1 = right / -90 deg) to a heading. */
export function applyTurn(dir: CARDINAL_DIR, turnDir: number): CARDINAL_DIR {
	if (turnDir === 1) return ((dir + 1) % 4) as CARDINAL_DIR;
	if (turnDir === -1) return ((dir + 3) % 4) as CARDINAL_DIR;
	return dir;
}

/**
 * Converts an absolute target heading into a relative turn from `fromDir`.
 * Returns 1 (left), -1 (right) or 0 (same heading or a 180 deg reversal, which is not a single turn).
 */
export function relativeTurnTo(fromDir: CARDINAL_DIR, targetDir: CARDINAL_DIR): number {
	const diff = (((targetDir - fromDir) % 4) + 4) % 4;
	if (diff === 1) return 1;
	if (diff === 3) return -1;
	return 0;
}

export function worldToGrid(world: number): number {
	return Math.round(world / GRID_SPACING) + GRID_HALF_EXTENT;
}

export function gridToWorld(g: number): number {
	return (g - GRID_HALF_EXTENT) * GRID_SPACING;
}

/** Jump arch height for normalized jump progress u in [0, 1]. */
export function jumpArchHeight(u: number): number {
	if (u <= 0.0 || u >= 1.0) return 0.0;
	return 4.0 * JUMP_PEAK_HEIGHT * u * (1.0 - u);
}

export type BuildingStyle =
	| 'rectangular'
	| 'tiered'
	| 'cylindrical'
	| 'cone'
	| 'pyramid'
	| 'dome'
	| 'lshape'
	| 'wide_short';

export interface BuildingBoxRect {
	minX: number;
	maxX: number;
	minZ: number;
	maxZ: number;
}

export interface BuildingFootprint {
	type: 'box' | 'cylinder' | 'lshape';
	style?: BuildingStyle;
	minX: number;
	maxX: number;
	minZ: number;
	maxZ: number;
	centerX?: number;
	centerZ?: number;
	radius?: number;
	rects?: BuildingBoxRect[];
	orientation?: number;
	quadrant?: number;
	squareIndex?: number;
	slot?: number;
	district?: 'inner' | 'avenue' | 'outer';
	palette?: number;
	height: number;
	dropDistance?: number;
}

export interface CitySkybridgeSpec {
	b1Idx: number;
	b2Idx: number;
	axis: 'x' | 'z';
	lanes: 2 | 3;
	x1: number;
	z1: number;
	x2: number;
	z2: number;
	y: number;
	width: number;
	height: number;
	palette: number;
}

/** Tests whether a world-space point (wx, wz) lies inside a building footprint (supports box, cylinder, and L-shape). */
export function isPointInsideBuilding(b: BuildingFootprint, wx: number, wz: number, margin = 0.1): boolean {
	if (b.type === 'cylinder') {
		const cx = b.centerX ?? (b.minX + b.maxX) * 0.5;
		const cz = b.centerZ ?? (b.minZ + b.maxZ) * 0.5;
		const r = (b.radius ?? (b.maxX - b.minX) * 0.5) + margin;
		const dx = wx - cx;
		const dz = wz - cz;
		return dx * dx + dz * dz <= r * r + 1e-3;
	}
	if (b.type === 'lshape' && b.rects && b.rects.length > 0) {
		for (let i = 0; i < b.rects.length; i++) {
			const r = b.rects[i];
			if (wx >= r.minX - margin && wx <= r.maxX + margin && wz >= r.minZ - margin && wz <= r.maxZ + margin) {
				return true;
			}
		}
		return false;
	}
	return wx >= b.minX - margin && wx <= b.maxX + margin && wz >= b.minZ - margin && wz <= b.maxZ + margin;
}

export const SEED_BUILDING_PLACEMENT = 19820709;
export const SEED_BUILDING_APPEARANCE = 20101217;
export const SEED_OBSTACLE_PLACEMENT = 19850913;
export const SEED_SPEEDPAD_PLACEMENT = 19890422;
export const SEED_PICKUP_PLACEMENT = 19910815;
export const DEFAULT_OBSTACLE_COUNT = 100;
export const DEFAULT_SPEEDPAD_COUNT = 130;
export const DEFAULT_PICKUP_COUNT = 0;
export const PICKUP_HEIGHT = ((25.0 * 2.0) / 3.0) * 1.15; // ~19.17 units tall (15% taller than 2/3 scale)
/** Base point value for point-pickup spires at standard cruise (20 m/s). Speedpad points scale implicitly with traveling speed. */
export const PICKUP_POINTS = 100;
export const SPEEDPAD_PICKUP_POINTS = PICKUP_POINTS;
/** Base prize awarded for collecting one of the 4 Center Court colored spires. */
export const CENTER_SPIRE_POINTS = 1000;
export const RESTORE_SPIRES_PER_PLAYER = 4;
/** Client spire-instance pool size: 16 center restore spires (4 players x 4) or up to 20 worm spires (4 players x 5). */
export const MAX_RESTORE_SPIRES = 20;
export const ALL_RESTORE_SPIRES_MASK = 0x0f;

export function countBits4(mask: number): number {
	const m = mask & 0x0f;
	return (m & 1) + ((m >>> 1) & 1) + ((m >>> 2) & 1) + ((m >>> 3) & 1);
}

/**
 * Non-player adjusted cruising speed in m/s (Standard tier without slowdown or speedup modifiers, off speedpads).
 */
export const NON_PLAYER_ADJUSTED_SPEED = 20.0;

/**
 * Linear multiplier (points per m/s) that awards 100 base points for picking up a spire
 * not on a speedpad at non-player adjusted speed (20.0 m/s * 5.0 = 100 points).
 * Known as the "based points rate".
 */
export const BASED_POINTS_RATE = PICKUP_POINTS / NON_PLAYER_ADJUSTED_SPEED; // 5.0
export const BASE_POINTS_RATE = BASED_POINTS_RATE;

/**
 * Calculates speed-scaled points for any event based on the speed at which the vehicle was traveling.
 * At non-player adjusted speed (20.0 m/s), awards 100% of base points.
 * For a 100 base point spire pickup, this equals `speed * BASED_POINTS_RATE`.
 */
export function calculateSpeedPoints(basePoints: number, speed: number): number {
	if (basePoints <= 0) return 0;
	const rate = speed / NON_PLAYER_ADJUSTED_SPEED;
	return Math.max(1, Math.round(basePoints * rate));
}

export const POWER_TOWER_CENTER_GX = 100;
export const POWER_TOWER_CENTER_GZ = 100;
export const POWER_TOWER_RADIUS_GRID = 3;
export const POWER_TOWER_DIAMETER_GRID = 6;
export const POWER_TOWER_RADIUS_WORLD = POWER_TOWER_RADIUS_GRID * GRID_SPACING; // 15.0
export const POWER_TOWER_HEIGHT = 140.0;
export const REACTOR_HEIGHT = PICKUP_HEIGHT * 1.5; // ~28.75 units
export const SECOND_TIER_RADIUS_GRID = POWER_TOWER_RADIUS_GRID + 4; // 7 (diameter = 6 + 8 = 14 intersections)
export const SECOND_TIER_DIAMETER_GRID = POWER_TOWER_DIAMETER_GRID + 8; // 14
export const SECOND_TIER_RADIUS_WORLD = SECOND_TIER_RADIUS_GRID * GRID_SPACING; // 35.0
export const SECOND_TIER_HEIGHT = PICKUP_HEIGHT; // ~19.17 units
export const SWITCH_OFFSET_GRID = 6; // ±30.0m, outermost full intersection well inside the 35.0m roof rim
export const RESTORE_SWITCH_EXTRA_GRID = 3; // extend arms +3 intersections (+15.0m) past standard arm stop
export const RESTORE_SWITCH_OFFSET_GRID = SWITCH_OFFSET_GRID + RESTORE_SWITCH_EXTRA_GRID; // 9 (±45.0m, 2 intersections outside 35.0m tier)
export const SWITCH_ARM_EXTENSION_WORLD = RESTORE_SWITCH_EXTRA_GRID * GRID_SPACING; // 15.0m
export const SWITCH_POINTS = 5000;
export const SWITCH_KEYS_COUNTDOWN_DURATION = 45.0;
export const RESTORE_KEYS_COUNTDOWN_DURATION = 60.0;
export const SWITCH_ORDER_POINTS = [20000, 15000, 10000, 5000] as const;
export const SWITCH_ORDER_LABELS = ['1st', '2nd', '3rd', '4th'] as const;
export const CINEMATIC_LOWERING_FLY_IN_DURATION = 3.3;
export const CINEMATIC_LOWERING_WAIT_BEFORE_ARMS = 2.0;
export const CINEMATIC_LOWERING_ARMS_DURATION = 1.8;
export const CINEMATIC_LOWERING_CHARGES_DURATION = 1.2;
export const CINEMATIC_LOWERING_TIER_DROP_DURATION = 2.4;
export const CINEMATIC_LOWERING_WAIT_BEFORE_RETURN = 2.0;
export const CINEMATIC_LOWERING_FLY_BACK_DURATION = 3.0;
export const CINEMATIC_LOWERING_DURATION =
	CINEMATIC_LOWERING_FLY_IN_DURATION +
	CINEMATIC_LOWERING_WAIT_BEFORE_ARMS +
	CINEMATIC_LOWERING_ARMS_DURATION +
	CINEMATIC_LOWERING_CHARGES_DURATION +
	CINEMATIC_LOWERING_TIER_DROP_DURATION +
	CINEMATIC_LOWERING_WAIT_BEFORE_RETURN +
	CINEMATIC_LOWERING_FLY_BACK_DURATION; // 15.7s
export const CINEMATIC_SHUTDOWN_DURATION = 9.5;
export const SPIRE_ARC_DURATION = 1.2;
export const REACTOR_CORE_FLASH_DURATION = 2.0;
export const SPIRE_FINAL_HOLD_DURATION = SPIRE_ARC_DURATION + REACTOR_CORE_FLASH_DURATION; // 3.2s
export const CINEMATIC_RESTORE_CHARGES_FLY_IN = 2.4;
export const CINEMATIC_RESTORE_CHARGES_EXTEND = 1.6;
export const CINEMATIC_RESTORE_CHARGES_WAIT = 0.4;
export const CINEMATIC_RESTORE_CHARGES_APPEAR = 1.2;
export const CINEMATIC_RESTORE_CHARGES_WAIT_AFTER = 0.8;
export const CINEMATIC_RESTORE_CHARGES_FLY_BACK = 2.4;
export const CINEMATIC_RESTORE_CHARGES_DURATION =
	CINEMATIC_RESTORE_CHARGES_FLY_IN +
	CINEMATIC_RESTORE_CHARGES_EXTEND +
	CINEMATIC_RESTORE_CHARGES_WAIT +
	CINEMATIC_RESTORE_CHARGES_APPEAR +
	CINEMATIC_RESTORE_CHARGES_WAIT_AFTER +
	CINEMATIC_RESTORE_CHARGES_FLY_BACK; // 8.8s
export const CINEMATIC_RESTORE_REACTOR_FLY_IN = 2.6;
export const CINEMATIC_RESTORE_POWER_ON_DURATION = 2.4;
export const CINEMATIC_RESTORE_RETRACT_DURATION = 1.6;
export const CINEMATIC_RESTORE_TIER_RISE_DURATION = 2.4;
export const CINEMATIC_RESTORE_ARMS_DURATION = 1.8;
export const CINEMATIC_RESTORE_TOWER_RISE_DURATION = 3.2;
export const CINEMATIC_RESTORE_WAIT_BEFORE_RETURN = 0.6;
export const CINEMATIC_RESTORE_FLY_BACK = 0.0; // Stay high at Reactor orbit for the 360-deg RESTORING_CITY showcase
export const CINEMATIC_RESTORE_REACTOR_DURATION =
	CINEMATIC_RESTORE_REACTOR_FLY_IN +
	CINEMATIC_RESTORE_POWER_ON_DURATION +
	CINEMATIC_RESTORE_RETRACT_DURATION +
	CINEMATIC_RESTORE_TIER_RISE_DURATION +
	CINEMATIC_RESTORE_ARMS_DURATION +
	CINEMATIC_RESTORE_TOWER_RISE_DURATION +
	CINEMATIC_RESTORE_WAIT_BEFORE_RETURN +
	CINEMATIC_RESTORE_FLY_BACK; // 14.6s
export const BUILDING_COLLAPSE_TOTAL_DURATION = POWER_DOWN_DURATION; // 10.0s rapid power-down
export const BUILDING_COLLAPSE_LOWER_SPEED = 24.0;
export const BUILDING_DROP_DURATION = 8.0;
export const SPIRE_RISE_DURATION = MINIGAME_SPIRE_RISE_DURATION; // 2.0s spire rise out of floor
export const SPIRE_VISUAL_HEIGHT = 22.0;
export const COLLAPSE_SPIRE_COUNT = 4; // 4 white spires in the 2x2 Center Court
export const CITY_DIM_DURATION = 10.0;
export const CHARGE_PAD_MOVE_DURATION = 1.0;
export const CHARGE_PAD_DROP_DEPTH = 1.65;
export const MAGNETIC_CHARGE_SPAWN_WINDOW = 10.0;
export const MAGNETIC_CHARGE_APPEAR_DURATION = 0.35;
export const SHUTDOWN_POWER_CUT_SEC = 0.72 * CINEMATIC_SHUTDOWN_DURATION; // 6.84s into CINEMATIC_SHUTDOWN
export const RESTORE_POWER_ON_DONE_SEC = CINEMATIC_RESTORE_REACTOR_FLY_IN + CINEMATIC_RESTORE_POWER_ON_DURATION; // 5.0s into RESTORE_REACTOR_CINEMATIC
export const SEED_BUILDING_COLLAPSE = 19941203;
export const SEED_ROOF_SPIRE_SELECTION = 20051107;
export const SEED_CHARGE_SPAWN_DELAY = 19980717;
export const CENTER_COURT_GRID_MIN = 70;
export const CENTER_COURT_GRID_MAX = 130;
export const CENTER_COURT_HALF_SIZE = 150.0;
export const GRAND_AVENUE_HALF_WIDTH = 15.0;

export const SESSION_SUMMARY_DURATION = 60.0;

export enum REACTOR_PHASE {
	ELEVATED = 0,
	CINEMATIC_LOWERING = 1,
	SWITCHES_ACTIVE = 2,
	CINEMATIC_SHUTDOWN = 3,
	POWER_DOWN = 4,
	MINIGAME_INTRO_CINEMATIC = 5,
	MINIGAME_ACTIVE = 6,
	MINIGAME_OUTRO_POWERUP = 7,
	RESTORE_CHARGES_CINEMATIC = 8,
	RESTORE_SWITCHES_ACTIVE = 9,
	RESTORE_REACTOR_CINEMATIC = 10,
	RESTORING_CITY = 11,
	SESSION_SUMMARY = 12,
	WORM_ROUND_ACTIVE = 13
}

export function isSwitchPhase(phase: REACTOR_PHASE): boolean {
	return phase === REACTOR_PHASE.SWITCHES_ACTIVE || phase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE;
}

export function isMinigamePhase(phase: REACTOR_PHASE): boolean {
	return (
		phase === REACTOR_PHASE.MINIGAME_INTRO_CINEMATIC ||
		phase === REACTOR_PHASE.MINIGAME_ACTIVE ||
		phase === REACTOR_PHASE.MINIGAME_OUTRO_POWERUP
	);
}

export function isWormPhase(phase: REACTOR_PHASE): boolean {
	return phase === REACTOR_PHASE.WORM_ROUND_ACTIVE;
}

export function isCinematicPhase(phase: REACTOR_PHASE): boolean {
	return (
		phase === REACTOR_PHASE.CINEMATIC_LOWERING ||
		phase === REACTOR_PHASE.CINEMATIC_SHUTDOWN ||
		phase === REACTOR_PHASE.MINIGAME_INTRO_CINEMATIC ||
		phase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC ||
		phase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC
	);
}

export interface SwitchPlacement {
	id: number;
	dirName: 'North' | 'East' | 'South' | 'West';
	gx: number;
	gz: number;
	worldX: number;
	worldZ: number;
}

export interface SwitchKeyState {
	armId: number;
	ownerId: number;
	color: number;
	collected: boolean;
	/** 4-bit mask (bits 0..3 = NW/NE/SW/SE) tracking collected colored center spires in RESTORE phases. */
	spiresMask: number;
}

export function createEmptySwitchKeys(): SwitchKeyState[] {
	return [
		{ armId: 0, ownerId: 0, color: 0, collected: false, spiresMask: 0 },
		{ armId: 1, ownerId: 0, color: 0, collected: false, spiresMask: 0 },
		{ armId: 2, ownerId: 0, color: 0, collected: false, spiresMask: 0 },
		{ armId: 3, ownerId: 0, color: 0, collected: false, spiresMask: 0 }
	];
}

export function isRestoreKeyUnlocked(key: SwitchKeyState | undefined): boolean {
	return Boolean(key && key.ownerId > 0 && !key.collected && (key.spiresMask & ALL_RESTORE_SPIRES_MASK) === ALL_RESTORE_SPIRES_MASK);
}

export function isKeyTrackingPhase(phase: REACTOR_PHASE): boolean {
	return (
		phase === REACTOR_PHASE.CINEMATIC_LOWERING ||
		phase === REACTOR_PHASE.SWITCHES_ACTIVE ||
		phase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC ||
		phase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE
	);
}

function buildSwitchPlacements(offsetGrid: number): SwitchPlacement[] {
	return [
		{
			id: 0,
			dirName: 'North',
			gx: POWER_TOWER_CENTER_GX,
			gz: POWER_TOWER_CENTER_GZ - offsetGrid,
			worldX: 0,
			worldZ: -offsetGrid * GRID_SPACING
		},
		{
			id: 1,
			dirName: 'East',
			gx: POWER_TOWER_CENTER_GX + offsetGrid,
			gz: POWER_TOWER_CENTER_GZ,
			worldX: offsetGrid * GRID_SPACING,
			worldZ: 0
		},
		{
			id: 2,
			dirName: 'South',
			gx: POWER_TOWER_CENTER_GX,
			gz: POWER_TOWER_CENTER_GZ + offsetGrid,
			worldX: 0,
			worldZ: offsetGrid * GRID_SPACING
		},
		{
			id: 3,
			dirName: 'West',
			gx: POWER_TOWER_CENTER_GX - offsetGrid,
			gz: POWER_TOWER_CENTER_GZ,
			worldX: -offsetGrid * GRID_SPACING,
			worldZ: 0
		}
	];
}

export const SWITCH_PLACEMENTS: readonly SwitchPlacement[] = buildSwitchPlacements(SWITCH_OFFSET_GRID);

export const RESTORE_SWITCH_PLACEMENTS: readonly SwitchPlacement[] = buildSwitchPlacements(
	RESTORE_SWITCH_OFFSET_GRID
);

export function getSwitchPlacementsForPhase(phase: REACTOR_PHASE): readonly SwitchPlacement[] {
	if (
		phase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC ||
		phase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE ||
		phase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC
	) {
		return RESTORE_SWITCH_PLACEMENTS;
	}
	return SWITCH_PLACEMENTS;
}

export function computeTowerHeightForCharges(
	collectedCount: number,
	totalCount = DEFAULT_OBSTACLE_COUNT
): number {
	const frac = Math.max(0.0, Math.min(1.0, collectedCount / Math.max(1, totalCount)));
	return POWER_TOWER_HEIGHT + (SECOND_TIER_HEIGHT - POWER_TOWER_HEIGHT) * frac;
}

export type VehicleSpeedTier = 'SLOWER' | 'STANDARD' | 'HURRY';

export const PLAYER_BOOST_MULTIPLIER = 1.5;
export const SPEEDPAD_BOOST_MULTIPLIER = 2.0;

export interface SpeedTierConfig {
	id: VehicleSpeedTier;
	name: string;
	multiplier: number;
	maxSpeed: number;
	accel: number;
	decel: number;
}

export const SPEED_TIERS: Record<VehicleSpeedTier, SpeedTierConfig> = {
	SLOWER: {
		id: 'SLOWER',
		name: 'Slower',
		multiplier: 2 / 3,
		maxSpeed: NON_PLAYER_ADJUSTED_SPEED / 1.5,
		accel: 12.5 / 1.5,
		decel: 12.5 / 1.5
	},
	STANDARD: {
		id: 'STANDARD',
		name: 'Standard',
		multiplier: 1.00,
		maxSpeed: NON_PLAYER_ADJUSTED_SPEED,
		accel: 12.5,
		decel: 12.5
	},
	HURRY: {
		id: 'HURRY',
		name: 'Hurry',
		multiplier: 1.5,
		maxSpeed: NON_PLAYER_ADJUSTED_SPEED * 1.5,
		accel: 12.5 * 1.5,
		decel: 12.5 * 1.5
	}
};

export const DEFAULT_SPEED_TIER: VehicleSpeedTier = 'STANDARD';
export const SPEED_TIER_OPTIONS: VehicleSpeedTier[] = ['SLOWER', 'STANDARD', 'HURRY'];

/**
 * Every vehicle has one fixed speed tier (speed is no longer a separate player/CPU option):
 * Spectrum & Rover are 'SLOWER', Prototype & Interceptor are 'STANDARD', VTOL Drone (HYPERDRONE) & Holo Cycle (HOLOCYCLE) are 'HURRY'.
 */
export const VEHICLE_SPEED_TIERS: Readonly<Record<string, VehicleSpeedTier>> = {
	SPECTRUM: 'SLOWER',
	ROVER: 'SLOWER',
	PROTOTYPE: 'STANDARD',
	INTERCEPTOR: 'STANDARD',
	HOLOCYCLE: 'HURRY',
	HYPERDRONE: 'HURRY'
};

export function getVehicleSpeedTier(vehicle: string | null | undefined): VehicleSpeedTier {
	const key = (vehicle || '').trim().toUpperCase();
	return VEHICLE_SPEED_TIERS[key] ?? DEFAULT_SPEED_TIER;
}

/** Converts a MIDI note number (A4 = 69 -> 440 Hz) to equal-tempered frequency in Hz. */
export function midiToFrequency(midi: number): number {
	return 440.0 * Math.pow(2.0, (midi - 69) / 12.0);
}

export interface SpeedNoteAnchor {
	speed: number;
	note: string;
	midi: number;
	frequency: number;
}

export const ENGINE_IDLE_NOTE = 'G1';
export const ENGINE_IDLE_MIDI = 31;
export const ENGINE_IDLE_FREQ = midiToFrequency(ENGINE_IDLE_MIDI);

/**
 * Canonical speed-to-musical-note anchor points (sorted ascending by speed):
 * - Slower:   C2 (13.33 m/s), G2 (20 m/s), C3 (26.67 m/s), G3 (40 m/s)
 * - Standard: G2 (20 m/s),    D3 (30 m/s), G3 (40 m/s),    D4 (60 m/s)
 * - Hurry:    D3 (30 m/s),    A3 (45 m/s), D4 (60 m/s),    A4 (90 m/s)
 */
export const SPEED_NOTE_ANCHORS: readonly SpeedNoteAnchor[] = [
	{ speed: NON_PLAYER_ADJUSTED_SPEED / 1.5, note: 'C2', midi: 36, frequency: midiToFrequency(36) },
	{ speed: NON_PLAYER_ADJUSTED_SPEED, note: 'G2', midi: 43, frequency: midiToFrequency(43) },
	{ speed: (NON_PLAYER_ADJUSTED_SPEED / 1.5) * SPEEDPAD_BOOST_MULTIPLIER, note: 'C3', midi: 48, frequency: midiToFrequency(48) },
	{ speed: NON_PLAYER_ADJUSTED_SPEED * 1.5, note: 'D3', midi: 50, frequency: midiToFrequency(50) },
	{ speed: NON_PLAYER_ADJUSTED_SPEED * SPEEDPAD_BOOST_MULTIPLIER, note: 'G3', midi: 55, frequency: midiToFrequency(55) },
	{ speed: NON_PLAYER_ADJUSTED_SPEED * 1.5 * PLAYER_BOOST_MULTIPLIER, note: 'A3', midi: 57, frequency: midiToFrequency(57) },
	{ speed: NON_PLAYER_ADJUSTED_SPEED * PLAYER_BOOST_MULTIPLIER * SPEEDPAD_BOOST_MULTIPLIER, note: 'D4', midi: 62, frequency: midiToFrequency(62) },
	{ speed: NON_PLAYER_ADJUSTED_SPEED * 1.5 * PLAYER_BOOST_MULTIPLIER * SPEEDPAD_BOOST_MULTIPLIER, note: 'A4', midi: 69, frequency: midiToFrequency(69) }
];

/**
 * Maps vehicle speed (m/s) smoothly and monotonically to an engine fundamental frequency (Hz)
 * aligned with exact 12-TET musical notes at all tier and boost combinations.
 */
export function speedToEngineFrequency(speed: number): number {
	if (!Number.isFinite(speed) || speed <= 0.0) {
		return ENGINE_IDLE_FREQ;
	}
	const first = SPEED_NOTE_ANCHORS[0];
	if (speed < first.speed) {
		const t = speed / first.speed;
		return ENGINE_IDLE_FREQ * Math.pow(first.frequency / ENGINE_IDLE_FREQ, t);
	}
	for (let i = 0; i < SPEED_NOTE_ANCHORS.length - 1; i++) {
		const a = SPEED_NOTE_ANCHORS[i];
		const b = SPEED_NOTE_ANCHORS[i + 1];
		if (speed <= b.speed) {
			if (speed === a.speed) return a.frequency;
			if (speed === b.speed) return b.frequency;
			const u = Math.log(speed / a.speed) / Math.log(b.speed / a.speed);
			return a.frequency * Math.pow(b.frequency / a.frequency, u);
		}
	}
	const last = SPEED_NOTE_ANCHORS[SPEED_NOTE_ANCHORS.length - 1];
	return last.frequency * (speed / last.speed);
}

export interface ObstaclePlacement {
	gx: number;
	gz: number;
	worldX: number;
	worldZ: number;
}

/**
 * Deterministic pseudorandom generator for consistent procedural city layouts
 * shared between the Node.js server and WebGL client.
 */
export class SeededRandom {
	private seed: number;

	constructor(seed: number) {
		this.seed = seed;
	}

	public next(): number {
		this.seed = (this.seed * 9301 + 49297) % 233280;
		return this.seed / 233280;
	}

	public range(min: number, max: number): number {
		return min + this.next() * (max - min);
	}

	public choose(items: any[]): any {
		return items[Math.floor(this.next() * items.length)];
	}
}

export const TARGET_CITY_BUILDINGS = 124;
export const TARGET_CIRCULAR_BUILDINGS = 41;
export const TARGET_RECTANGULAR_BUILDINGS = 83;

export const TIERED_H1_FRAC = 0.36;
export const TIERED_H2_FRAC = 0.72;
export const TIERED_INSET_2 = 3.5;
export const TIERED_INSET_3 = 7.0;

/** Exact 15-unit (3-intersection) setback bounds from surrounding speedpads for the 4 sub-quadrants within each Grand Quadrant (16 sub-quadrants total). */
const SUB_QUADRANT_BOUNDS: readonly { uMin: number; uMax: number; vMin: number; vMax: number; midU: number; midV: number }[] = [
	{ uMin: 20, uMax: 225, vMin: 20, vMax: 225, midU: 125, midV: 125 },   // sq 0: Inner-Inner (Reactor at uMin,vMin)
	{ uMin: 20, uMax: 225, vMin: 265, vMax: 475, midU: 125, midV: 370 },  // sq 1: Along N/S Grand Ave (15m setback from ±250 divider & ±490 N/S seam)
	{ uMin: 265, uMax: 470, vMin: 20, vMax: 225, midU: 365, midV: 125 },  // sq 2: Along E/W Grand Ave (15m setback from ±250 divider & ±485 W/E 3-lane blvd)
	{ uMin: 265, uMax: 470, vMin: 265, vMax: 475, midU: 365, midV: 370 }  // sq 3: Outer-Outer corner (15m setback from ±250 dividers, ±485 W/E & ±490 N/S)
];

type SlotEdgeAnchor = 'min' | 'max' | 'mid';

interface QuadrantSlotDef {
	slot: number;
	subQuad: 0 | 1 | 2 | 3;
	isCorner: boolean;
	uAnchor: SlotEdgeAnchor | readonly [SlotEdgeAnchor, SlotEdgeAnchor, SlotEdgeAnchor, SlotEdgeAnchor];
	vAnchor: SlotEdgeAnchor | readonly [SlotEdgeAnchor, SlotEdgeAnchor, SlotEdgeAnchor, SlotEdgeAnchor];
	/** True when this slot anchors an orthogonal skybridge (fixes 30m footprint / r=15m for exact centerline alignment). */
	bridgeAnchor?: boolean;
	district: 'inner' | 'avenue' | 'outer';
	/** Styles for [NW (0), NE (1), SW (2), SE (3)] yielding exact 120 buildings across all 8 styles. */
	styles: readonly [BuildingStyle, BuildingStyle, BuildingStyle, BuildingStyle];
	/** Preferred cohesive neon accent palette index (0..3) per quadrant. */
	palettes: readonly [number, number, number, number];
}

// 31 master-planned urban parcels per Grand Quadrant (4 center-court sub-quadrants x 7 + 12 outer/avenue sub-quadrants x 8 = 124 buildings total):
// Every building sits at an exact 15-unit setback from surrounding speedpad lanes.
// Every corner and mid-edge of all 16 sub-quadrants has a building placed (excluding the 4 inner corners occupied by the Center Reactor).
// L-shaped buildings (16 total, 1 per sub-quadrant) are placed strictly at corners with their inside corner facing the sub-quadrant center.
// All 10 domes, 10 pyramids, and 12 shortest (wide_short) buildings (32 total, 2 per sub-quadrant) receive rooftop spires.
// Style distribution: 23 tiered, 22 rectangular, 19 cylindrical, 12 cone, 16 lshape, 12 wide_short, 10 pyramid, 10 dome.
const QUADRANT_SLOT_DEFS: readonly QuadrantSlotDef[] = [
	// --- Sub-Quadrant 0: Inner-Inner (u in [20, 225], v in [20, 225]; Reactor corner at (20, 20) kept open) ---
	{
		slot: 0, subQuad: 0, isCorner: true, uAnchor: 'min', vAnchor: 'max', bridgeAnchor: true, district: 'inner',
		styles: ['tiered', 'pyramid', 'dome', 'tiered'],
		palettes: [1, 2, 2, 1]
	},
	{
		slot: 1, subQuad: 0, isCorner: true, uAnchor: 'max', vAnchor: 'min', bridgeAnchor: true, district: 'inner',
		styles: ['dome', 'tiered', 'tiered', 'pyramid'],
		palettes: [2, 1, 1, 2]
	},
	{
		slot: 2, subQuad: 0, isCorner: true, uAnchor: 'max', vAnchor: 'max', district: 'inner',
		styles: ['lshape', 'lshape', 'lshape', 'lshape'],
		palettes: [1, 0, 0, 1]
	},
	{
		slot: 3, subQuad: 0, isCorner: false, uAnchor: 'min', vAnchor: 'mid', bridgeAnchor: true, district: 'inner',
		styles: ['tiered', 'tiered', 'rectangular', 'rectangular'],
		palettes: [1, 1, 0, 0]
	},
	{
		slot: 4, subQuad: 0, isCorner: false, uAnchor: 'mid', vAnchor: 'min', bridgeAnchor: true, district: 'inner',
		styles: ['cylindrical', 'rectangular', 'cylindrical', 'rectangular'],
		palettes: [0, 1, 0, 1]
	},
	{
		slot: 5, subQuad: 0, isCorner: false,
		uAnchor: ['mid', 'max', 'max', 'mid'],
		vAnchor: ['max', 'mid', 'mid', 'max'],
		district: 'inner',
		styles: ['wide_short', 'wide_short', 'wide_short', 'wide_short'],
		palettes: [3, 3, 3, 3]
	},

	// --- Sub-Quadrant 1: N/S Grand Avenue District (u in [20, 225], v in [260, 475]) ---
	{
		slot: 6, subQuad: 1, isCorner: true, uAnchor: 'min', vAnchor: 'min', bridgeAnchor: true, district: 'avenue',
		styles: ['rectangular', 'lshape', 'lshape', 'rectangular'],
		palettes: [0, 1, 1, 0]
	},
	{
		slot: 7, subQuad: 1, isCorner: true, uAnchor: 'max', vAnchor: 'min', bridgeAnchor: true, district: 'avenue',
		styles: ['tiered', 'cylindrical', 'tiered', 'cylindrical'],
		palettes: [2, 1, 2, 1]
	},
	{
		slot: 8, subQuad: 1, isCorner: true, uAnchor: 'min', vAnchor: 'max', district: 'outer',
		styles: ['lshape', 'cone', 'cone', 'lshape'],
		palettes: [2, 2, 2, 2]
	},
	{
		slot: 9, subQuad: 1, isCorner: true, uAnchor: 'max', vAnchor: 'max', district: 'outer',
		styles: ['pyramid', 'dome', 'pyramid', 'dome'],
		palettes: [2, 0, 2, 0]
	},
	{
		slot: 10, subQuad: 1, isCorner: false, uAnchor: 'min', vAnchor: 'mid', bridgeAnchor: true, district: 'avenue',
		styles: ['cylindrical', 'rectangular', 'rectangular', 'cylindrical'],
		palettes: [1, 1, 1, 1]
	},
	{
		slot: 11, subQuad: 1, isCorner: false, uAnchor: 'max', vAnchor: 'mid', district: 'avenue',
		styles: ['wide_short', 'wide_short', 'wide_short', 'wide_short'],
		palettes: [3, 3, 3, 3]
	},

	// --- Sub-Quadrant 2: E/W Grand Avenue District (u in [260, 465], v in [20, 225]) ---
	{
		slot: 12, subQuad: 2, isCorner: true, uAnchor: 'min', vAnchor: 'min', bridgeAnchor: true, district: 'avenue',
		styles: ['lshape', 'rectangular', 'rectangular', 'lshape'],
		palettes: [1, 0, 0, 1]
	},
	{
		slot: 13, subQuad: 2, isCorner: true, uAnchor: 'max', vAnchor: 'min', district: 'outer',
		styles: ['cone', 'lshape', 'lshape', 'cone'],
		palettes: [0, 0, 0, 0]
	},
	{
		slot: 14, subQuad: 2, isCorner: true, uAnchor: 'min', vAnchor: 'max', bridgeAnchor: true, district: 'avenue',
		styles: ['cylindrical', 'tiered', 'cylindrical', 'tiered'],
		palettes: [1, 2, 1, 2]
	},
	{
		slot: 15, subQuad: 2, isCorner: true, uAnchor: 'max', vAnchor: 'max', district: 'outer',
		styles: ['dome', 'pyramid', 'dome', 'pyramid'],
		palettes: [0, 2, 0, 2]
	},
	{
		slot: 16, subQuad: 2, isCorner: false, uAnchor: 'mid', vAnchor: 'min', bridgeAnchor: true, district: 'avenue',
		styles: ['rectangular', 'cylindrical', 'rectangular', 'cylindrical'],
		palettes: [1, 1, 1, 1]
	},
	{
		slot: 17, subQuad: 2, isCorner: false, uAnchor: 'mid', vAnchor: 'max', district: 'avenue',
		styles: ['wide_short', 'wide_short', 'wide_short', 'wide_short'],
		palettes: [3, 3, 3, 3]
	},

	// --- Sub-Quadrant 3: Outer Skyline & Crossroads District (u in [260, 465], v in [260, 475]) ---
	{
		slot: 18, subQuad: 3, isCorner: true, uAnchor: 'min', vAnchor: 'min', bridgeAnchor: true, district: 'avenue',
		styles: ['tiered', 'tiered', 'tiered', 'tiered'],
		palettes: [2, 1, 1, 2]
	},
	{
		slot: 19, subQuad: 3, isCorner: true, uAnchor: 'max', vAnchor: 'min', district: 'outer',
		styles: ['pyramid', 'cone', 'pyramid', 'cone'],
		palettes: [0, 0, 0, 0]
	},
	{
		slot: 20, subQuad: 3, isCorner: true, uAnchor: 'min', vAnchor: 'max', district: 'outer',
		styles: ['cone', 'dome', 'cone', 'dome'],
		palettes: [2, 2, 2, 2]
	},
	{
		slot: 21, subQuad: 3, isCorner: true, uAnchor: 'max', vAnchor: 'max', district: 'outer',
		styles: ['lshape', 'lshape', 'lshape', 'lshape'],
		palettes: [0, 0, 0, 0]
	},
	{
		slot: 22, subQuad: 3, isCorner: false,
		uAnchor: ['min', 'mid', 'min', 'mid'],
		vAnchor: ['mid', 'min', 'mid', 'min'],
		district: 'outer',
		styles: ['dome', 'pyramid', 'dome', 'pyramid'],
		palettes: [0, 2, 0, 2]
	},
	{
		slot: 23, subQuad: 3, isCorner: false,
		uAnchor: ['max', 'mid', 'max', 'mid'],
		vAnchor: ['mid', 'max', 'mid', 'max'],
		district: 'outer',
		styles: ['tiered', 'rectangular', 'rectangular', 'tiered'],
		palettes: [0, 0, 1, 1]
	},

	// --- Additional 2 perimeter mid-edge buildings per non-center-court sub-quadrant (subQuad 1, 2, 3) ---
	{
		slot: 24, subQuad: 1, isCorner: false, uAnchor: 'mid', vAnchor: 'min', district: 'avenue',
		styles: ['cylindrical', 'tiered', 'cylindrical', 'tiered'],
		palettes: [1, 0, 1, 0]
	},
	{
		slot: 25, subQuad: 1, isCorner: false, uAnchor: 'mid', vAnchor: 'max', district: 'outer',
		styles: ['cone', 'rectangular', 'rectangular', 'cone'],
		palettes: [0, 2, 0, 2]
	},
	{
		slot: 26, subQuad: 2, isCorner: false, uAnchor: 'min', vAnchor: 'mid', district: 'avenue',
		styles: ['tiered', 'cylindrical', 'tiered', 'cylindrical'],
		palettes: [2, 1, 2, 1]
	},
	{
		slot: 27, subQuad: 2, isCorner: false, uAnchor: 'max', vAnchor: 'mid', district: 'outer',
		styles: ['rectangular', 'cone', 'cone', 'rectangular'],
		palettes: [1, 0, 1, 0]
	},
	{
		slot: 28, subQuad: 3, isCorner: false,
		uAnchor: ['mid', 'min', 'mid', 'min'],
		vAnchor: ['min', 'mid', 'min', 'mid'],
		district: 'outer',
		styles: ['cylindrical', 'cylindrical', 'rectangular', 'rectangular'],
		palettes: [1, 1, 2, 2]
	},
	{
		slot: 29, subQuad: 3, isCorner: false,
		uAnchor: ['mid', 'max', 'mid', 'max'],
		vAnchor: ['max', 'mid', 'max', 'mid'],
		district: 'outer',
		styles: ['rectangular', 'tiered', 'tiered', 'cylindrical'],
		palettes: [2, 2, 0, 0]
	},

	// --- Additional 1 perimeter mid-edge building per center-court sub-quadrant (subQuad 0, mirroring slot 5) ---
	{
		slot: 30, subQuad: 0, isCorner: false,
		uAnchor: ['max', 'mid', 'mid', 'max'],
		vAnchor: ['mid', 'max', 'max', 'mid'],
		district: 'inner',
		styles: ['rectangular', 'cylindrical', 'tiered', 'cylindrical'],
		palettes: [0, 0, 2, 0]
	}
];

function snap5(v: number): number {
	return Math.round(v / 5.0) * 5;
}

function buildLShapeRects(
	minX: number,
	maxX: number,
	minZ: number,
	maxZ: number,
	armW: number,
	armD: number,
	orientation: number
): { rects: BuildingBoxRect[]; towerCX: number; towerCZ: number } {
	const ori = ((orientation % 4) + 4) % 4;
	let r0: BuildingBoxRect;
	let r1: BuildingBoxRect;
	let rawCX: number;
	let rawCZ: number;
	if (ori === 0) {
		// Corner tower at NW (minX, minZ), open courtyard toward SE (+X, +Z)
		r0 = { minX, maxX, minZ, maxZ: minZ + armD };
		r1 = { minX, maxX: minX + armW, minZ: minZ + armD, maxZ };
		rawCX = minX + armW * 0.5;
		rawCZ = minZ + armD * 0.5;
	} else if (ori === 1) {
		// Corner tower at NE (maxX, minZ), open courtyard toward SW (-X, +Z)
		r0 = { minX, maxX, minZ, maxZ: minZ + armD };
		r1 = { minX: maxX - armW, maxX, minZ: minZ + armD, maxZ };
		rawCX = maxX - armW * 0.5;
		rawCZ = minZ + armD * 0.5;
	} else if (ori === 2) {
		// Corner tower at SE (maxX, maxZ), open courtyard toward NW (-X, -Z)
		r0 = { minX, maxX, minZ: maxZ - armD, maxZ };
		r1 = { minX: maxX - armW, maxX, minZ, maxZ: maxZ - armD };
		rawCX = maxX - armW * 0.5;
		rawCZ = maxZ - armD * 0.5;
	} else {
		// Corner tower at SW (minX, maxZ), open courtyard toward NE (+X, -Z)
		r0 = { minX, maxX, minZ: maxZ - armD, maxZ };
		r1 = { minX, maxX: minX + armW, minZ, maxZ: maxZ - armD };
		rawCX = minX + armW * 0.5;
		rawCZ = maxZ - armD * 0.5;
	}
	return {
		rects: [r0, r1],
		towerCX: snap5(rawCX),
		towerCZ: snap5(rawCZ)
	};
}

/**
 * Generates deterministic, cohesive city building lot footprints (exact 96 buildings across
 * 16 speedpad-bounded sub-quadrants x 6 buildings each) spanning all 8 architectural styles:
 * rectangular, tiered, cylindrical, cone, pyramid, dome, lshape, and wide_short.
 * Every building sits at an exact 15-unit setback from surrounding speedpad lanes.
 * Every sub-quadrant corner has a building placed (excluding the 4 corners occupied by the Center Reactor),
 * and L-shaped buildings are placed strictly at corners with their inside corner facing the sub-quadrant center.
 */
export function generateCityBuildingLots(
	placementSeed = SEED_BUILDING_PLACEMENT,
	_speedpads?: SpeedpadCorridor[]
): Omit<BuildingFootprint, 'height' | 'dropDistance'>[] {
	const rng = new SeededRandom(placementSeed);
	const results: Omit<BuildingFootprint, 'height' | 'dropDistance'>[] = [];
	const quadSigns: readonly [number, number][] = [
		[-1, -1], // 0: NW
		[1, -1],  // 1: NE
		[-1, 1],  // 2: SW
		[1, 1]    // 3: SE
	];

	for (let q = 0; q < 4; q++) {
		const [sx, sz] = quadSigns[q];
		for (let s = 0; s < QUADRANT_SLOT_DEFS.length; s++) {
			const def = QUADRANT_SLOT_DEFS[s];
			const style = def.styles[q];
			const palette = def.palettes[q];
			const sq = SUB_QUADRANT_BOUNDS[def.subQuad];
			const uAnchor: SlotEdgeAnchor = Array.isArray(def.uAnchor) ? def.uAnchor[q] : def.uAnchor;
			const vAnchor: SlotEdgeAnchor = Array.isArray(def.vAnchor) ? def.vAnchor[q] : def.vAnchor;

			const isCircular = style === 'cylindrical' || style === 'cone' || style === 'dome';

			if (isCircular) {
				let r = 15.0;
				if (style === 'dome') {
					r = def.subQuad === 0 ? 15.0 : 20.0;
				} else if (style === 'cone') {
					r = 20.0;
				} else {
					r = 15.0; // Cylindrical towers stay crisp r=15m (30m diameter) for clean bridge & street alignment
				}

				const uC = uAnchor === 'min' ? sq.uMin + r : uAnchor === 'max' ? sq.uMax - r : sq.midU;
				const vC = vAnchor === 'min' ? sq.vMin + r : vAnchor === 'max' ? sq.vMax - r : sq.midV;

				const cx = sx * snap5(uC);
				const cz = sz * snap5(vC);
				results.push({
					type: 'cylinder',
					style,
					minX: cx - r,
					maxX: cx + r,
					minZ: cz - r,
					maxZ: cz + r,
					centerX: cx,
					centerZ: cz,
					radius: r,
					orientation: 0,
					quadrant: q,
					squareIndex: getSquareIndexForWorld(cx, cz),
					slot: def.slot,
					district: def.district,
					palette
				});
				continue;
			}

			// Box-derived and L-shape footprints
			let w: number;
			let d: number;
			let orientation = 0;

			if (style === 'wide_short') {
				// Wide, low-slung horizontal pavilion oriented parallel to its bordering speedpad
				// Even multiples of 10 (40x30 or 30x40) ensure the rooftop spire sits dead-center on a grid intersection
				if (uAnchor === 'mid') {
					w = 40.0;
					d = 30.0;
					orientation = 0;
				} else {
					w = 30.0;
					d = 40.0;
					orientation = 1;
				}
			} else if (style === 'pyramid') {
				// 40x40 square base (half-extent 20) guarantees pyramid apex & spire sit on an exact grid intersection
				w = 40.0;
				d = 40.0;
			} else if (style === 'lshape') {
				w = 40.0;
				d = 40.0;
			} else if (style === 'tiered') {
				if (def.bridgeAnchor) {
					w = 30.0;
					d = 30.0;
				} else if (uAnchor === 'mid') {
					w = 40.0;
					d = 30.0;
				} else if (vAnchor === 'mid') {
					w = 30.0;
					d = 40.0;
				} else {
					w = 35.0;
					d = 35.0;
				}
			} else {
				// rectangular
				if (def.bridgeAnchor) {
					w = 30.0;
					d = 30.0;
				} else if (uAnchor === 'mid') {
					w = 40.0;
					d = 30.0;
				} else if (vAnchor === 'mid') {
					w = 30.0;
					d = 40.0;
				} else {
					w = 30.0 + (rng.next() < 0.4 ? 5.0 : 0.0);
					d = 30.0 + (rng.next() < 0.4 ? 5.0 : 0.0);
				}
			}

			let uMin: number;
			let uMax: number;
			if (uAnchor === 'min') {
				uMin = sq.uMin;
				uMax = uMin + w;
			} else if (uAnchor === 'max') {
				uMax = sq.uMax;
				uMin = uMax - w;
			} else {
				uMin = snap5(sq.midU - w * 0.5);
				uMax = uMin + w;
			}

			let vMin: number;
			let vMax: number;
			if (vAnchor === 'min') {
				vMin = sq.vMin;
				vMax = vMin + d;
			} else if (vAnchor === 'max') {
				vMax = sq.vMax;
				vMin = vMax - d;
			} else {
				vMin = snap5(sq.midV - d * 0.5);
				vMax = vMin + d;
			}

			const minX = sx > 0 ? uMin : -uMax;
			const maxX = sx > 0 ? uMax : -uMin;
			const minZ = sz > 0 ? vMin : -vMax;
			const maxZ = sz > 0 ? vMax : -vMin;

			if (style === 'lshape') {
				// Always orient the L-shape so its open inside corner faces the exact center of its sub-quadrant
				const sqCenterX = sx * (sq.uMin + sq.uMax) * 0.5;
				const sqCenterZ = sz * (sq.vMin + sq.vMax) * 0.5;
				const toCenterX = sqCenterX - (minX + maxX) * 0.5;
				const toCenterZ = sqCenterZ - (minZ + maxZ) * 0.5;
				if (toCenterX >= 0 && toCenterZ >= 0) orientation = 0;      // Courtyard toward (+X, +Z)
				else if (toCenterX < 0 && toCenterZ >= 0) orientation = 1; // Courtyard toward (-X, +Z)
				else if (toCenterX < 0 && toCenterZ < 0) orientation = 2;  // Courtyard toward (-X, -Z)
				else orientation = 3;                                       // Courtyard toward (+X, -Z)

				const armW = w >= 40 ? 20.0 : 15.0;
				const armD = d >= 40 ? 20.0 : 15.0;
				const { rects, towerCX, towerCZ } = buildLShapeRects(minX, maxX, minZ, maxZ, armW, armD, orientation);
				results.push({
					type: 'lshape',
					style,
					minX,
					maxX,
					minZ,
					maxZ,
					centerX: towerCX,
					centerZ: towerCZ,
					rects,
					orientation,
					quadrant: q,
					squareIndex: getSquareIndexForWorld((minX + maxX) * 0.5, (minZ + maxZ) * 0.5),
					slot: def.slot,
					district: def.district,
					palette
				});
			} else {
				const cx = (minX + maxX) * 0.5;
				const cz = (minZ + maxZ) * 0.5;
				results.push({
					type: 'box',
					style,
					minX,
					maxX,
					minZ,
					maxZ,
					centerX: cx,
					centerZ: cz,
					orientation,
					quadrant: q,
					squareIndex: getSquareIndexForWorld(cx, cz),
					slot: def.slot,
					district: def.district,
					palette
				});
			}
		}
	}

	return results;
}

/**
 * Pure deterministic generator for all 96 city building footprints, styles, heights, and exact drop distances
 * (no Three.js dependencies). Shared verbatim between the authoritative Node.js server and the WebGL client.
 */
export function generateCityBuildingFootprints(
	placementSeed = SEED_BUILDING_PLACEMENT,
	appearanceSeed = SEED_BUILDING_APPEARANCE,
	_speedpads?: SpeedpadCorridor[]
): BuildingFootprint[] {
	const lots = generateCityBuildingLots(placementSeed);
	const rng = new SeededRandom(appearanceSeed);

	return lots.map((b) => {
		const style: BuildingStyle = b.style ?? (b.type === 'cylinder' ? 'cylindrical' : 'rectangular');
		const dist = b.district ?? 'avenue';
		let h: number;

		if (style === 'wide_short') {
			// Strictly shorter than both footprint dimensions (30m x 40m) and the shortest buildings in the city
			h = dist === 'inner' ? rng.range(16, 19) : rng.range(17, 21);
		} else if (style === 'dome') {
			const r = b.radius ?? 15.0;
			const drumH = r >= 20 ? 9.0 : 7.5;
			h = drumH + r * rng.range(0.92, 1.02);
		} else if (style === 'pyramid') {
			h = dist === 'outer' ? rng.range(100, 140) : rng.range(72, 112);
		} else if (style === 'cone') {
			h = dist === 'outer' ? rng.range(125, 195) : rng.range(95, 145);
		} else if (style === 'lshape') {
			h = dist === 'inner' ? rng.range(68, 96) : dist === 'avenue' ? rng.range(88, 138) : rng.range(122, 178);
		} else if (style === 'tiered') {
			if (b.slot === 18) {
				h = rng.range(148, 192);
			} else if (dist === 'inner') {
				h = rng.range(82, 114);
			} else if (dist === 'avenue') {
				h = rng.range(110, 160);
			} else {
				h = rng.range(155, 212);
			}
		} else if (style === 'cylindrical') {
			h = dist === 'inner' ? rng.range(78, 108) : dist === 'avenue' ? rng.range(100, 148) : rng.range(138, 198);
		} else {
			// rectangular
			h = dist === 'inner' ? rng.range(76, 108) : dist === 'avenue' ? rng.range(96, 146) : rng.range(132, 192);
		}

		// Snap height to clean 0.5m architectural precision
		h = Math.round(h * 2.0) * 0.5;

		return {
			...b,
			style,
			height: h,
			dropDistance: h
		};
	});
}

/**
 * Returns the exact outer facade world coordinate along `axis` ('x' or 'z') in direction `dirSign` (+1 or -1)
 * at elevation `y`, accounting for tiered building setbacks and cylindrical radius.
 */
export function getBuildingFacadeContact(
	b: BuildingFootprint,
	axis: 'x' | 'z',
	dirSign: 1 | -1,
	y: number
): number {
	const cx = b.centerX ?? (b.minX + b.maxX) * 0.5;
	const cz = b.centerZ ?? (b.minZ + b.maxZ) * 0.5;
	const center = axis === 'x' ? cx : cz;

	if (b.type === 'cylinder') {
		const r = (b.radius ?? (b.maxX - b.minX) * 0.5) - 1.3;
		return center + dirSign * r;
	}

	const halfSpan = axis === 'x' ? (b.maxX - b.minX) * 0.5 : (b.maxZ - b.minZ) * 0.5;
	let inset = 0.0;
	if (b.style === 'tiered') {
		const h1 = b.height * TIERED_H1_FRAC;
		const h2 = b.height * TIERED_H2_FRAC;
		if (y >= h2) {
			inset = Math.min(TIERED_INSET_3, Math.max(0, halfSpan - 6.0));
		} else if (y >= h1) {
			inset = Math.min(TIERED_INSET_2, Math.max(0, halfSpan - 8.0));
		}
	}
	return center + dirSign * (halfSpan - inset);
}

/**
 * Deterministically generates architectural orthogonal skybridges spanning cleanly over
 * the 3-lane Grand Avenues and 3-lane Sub-Quadrant Speedpad Dividers, anchored flush into
 * aligned vertical-walled gateway towers.
 */
export function generateCitySkybridges(
	buildings: BuildingFootprint[],
	appearanceSeed = SEED_BUILDING_APPEARANCE
): CitySkybridgeSpec[] {
	if (buildings.length === 0) return [];
	const rng = new SeededRandom(appearanceSeed ^ 0x51a7b3);

	// Lookup map by (quadrant, slot) -> building index
	const byQS = new Map<string, number>();
	for (let i = 0; i < buildings.length; i++) {
		const b = buildings[i];
		if (b.quadrant !== undefined && b.slot !== undefined) {
			byQS.set(`${b.quadrant}:${b.slot}`, i);
		}
	}

	const bridges: CitySkybridgeSpec[] = [];
	const addPairBridge = (
		q1: number,
		s1: number,
		q2: number,
		s2: number,
		axis: 'x' | 'z',
		lanes: 2 | 3,
		elevFracs: number[]
	): void => {
		const i1 = byQS.get(`${q1}:${s1}`);
		const i2 = byQS.get(`${q2}:${s2}`);
		if (i1 === undefined || i2 === undefined) return;
		const b1 = buildings[i1];
		const b2 = buildings[i2];
		const minH = Math.min(b1.height, b2.height);
		if (minH < 52.0) return;

		const width = lanes === 3 ? 5.6 : 4.6;
		const height = lanes === 3 ? 4.8 : 4.0;
		const c1x = b1.centerX ?? (b1.minX + b1.maxX) * 0.5;
		const c1z = b1.centerZ ?? (b1.minZ + b1.maxZ) * 0.5;
		const c2x = b2.centerX ?? (b2.minX + b2.maxX) * 0.5;
		const c2z = b2.centerZ ?? (b2.minZ + b2.maxZ) * 0.5;

		// Shared orthogonal centerline coordinate along the perpendicular axis
		const sharedCoord = axis === 'x' ? (c1z + c2z) * 0.5 : (c1x + c2x) * 0.5;
		const dir1to2: 1 | -1 = (axis === 'x' ? c2x - c1x : c2z - c1z) >= 0 ? 1 : -1;
		const palette = b1.palette ?? 0;

		for (let k = 0; k < elevFracs.length; k++) {
			let rawY = Math.max(29.0, Math.min(minH - 12.0, minH * elevFracs[k] + rng.range(-1.5, 1.5)));
			// Keep bridge docking collars cleanly away from tiered setback ledges on either attached tower
			const halfClear = height * 0.5 + 2.2;
			for (let pass = 0; pass < 2; pass++) {
				for (const tb of [b1, b2]) {
					if (tb.style !== 'tiered') continue;
					for (const ledgeY of [tb.height * TIERED_H1_FRAC, tb.height * TIERED_H2_FRAC]) {
						if (Math.abs(rawY - ledgeY) < halfClear) {
							if (rawY <= ledgeY && ledgeY - halfClear >= 29.0) {
								rawY = ledgeY - halfClear;
							} else if (ledgeY + halfClear <= minH - 10.0) {
								rawY = ledgeY + halfClear;
							}
						}
					}
				}
			}
			const y = Math.round(rawY * 2.0) * 0.5;
			// Embed bridge ends 1.4m inside each receiving facade for a solid architectural docking collar
			const p1Along = getBuildingFacadeContact(b1, axis, dir1to2, y) - dir1to2 * 1.4;
			const p2Along = getBuildingFacadeContact(b2, axis, (dir1to2 === 1 ? -1 : 1) as 1 | -1, y) + dir1to2 * 1.4;

			bridges.push({
				b1Idx: i1,
				b2Idx: i2,
				axis,
				lanes,
				x1: axis === 'x' ? p1Along : sharedCoord,
				z1: axis === 'x' ? sharedCoord : p1Along,
				x2: axis === 'x' ? p2Along : sharedCoord,
				z2: axis === 'x' ? sharedCoord : p2Along,
				y,
				width,
				height,
				palette
			});
		}
	};

	// 1. 3-Lane Grand Avenue Skybridges (12 spans across all 4 Grand Avenues):
	//    - Ceremonial double-deck portals at all 4 Inner Reactor Gateways (Slots 3 & 4)
	//    - High-altitude single portals at all 4 Outer Mid-Avenue Gates (Slots 10 & 16)
	addPairBridge(0, 3, 1, 3, 'x', 3, [0.34, 0.64]); // North Grand Ave Inner (double-deck)
	addPairBridge(0, 10, 1, 10, 'x', 3, [0.50]);     // North Grand Ave Mid
	addPairBridge(2, 3, 3, 3, 'x', 3, [0.34, 0.64]); // South Grand Ave Inner (double-deck)
	addPairBridge(2, 10, 3, 10, 'x', 3, [0.50]);     // South Grand Ave Mid

	addPairBridge(0, 4, 2, 4, 'z', 3, [0.34, 0.64]); // West Grand Ave Inner (double-deck)
	addPairBridge(0, 16, 2, 16, 'z', 3, [0.50]);     // West Grand Ave Mid
	addPairBridge(1, 4, 3, 4, 'z', 3, [0.34, 0.64]); // East Grand Ave Inner (double-deck)
	addPairBridge(1, 16, 3, 16, 'z', 3, [0.50]);     // East Grand Ave Mid

	// 2. 3-Lane Sub-Quadrant Speedpad Divider Skybridges (12 spans: 3 per Grand Quadrant):
	for (let q = 0; q < 4; q++) {
		addPairBridge(q, 7, q, 18, 'x', 3, [0.46]);  // N-S 3-lane divider crossroads
		addPairBridge(q, 14, q, 18, 'z', 3, [0.52]); // E-W 3-lane divider crossroads
		if (q === 0 || q === 3) {
			addPairBridge(q, 0, q, 6, 'z', 3, [0.44]);  // E-W 3-lane divider along N/S Grand Ave
		} else {
			addPairBridge(q, 1, q, 12, 'x', 3, [0.44]); // N-S 3-lane divider along E/W Grand Ave
		}
	}

	return bridges;
}

/**
 * Deterministically generates single-intersection jumpable obstacle positions (magnetic charges).
 * All magnetic charges are placed on speedpads across the city, including the 4 Grand Avenues,
 * the 4 Outer Perimeter Boulevards, and interior speedpads.
 * On multi-lane speedpads (width >= 2), charges are spaced generously along the corridor with
 * alternating adjacent lanes to allow consecutive jumps and lateral strafes to pick up all charges in a single run.
 */
export function generateObstaclePlacements(
	buildings?: BuildingFootprint[],
	speedpadsOrCount?: SpeedpadCorridor[] | number,
	countOrSeed?: number,
	seedVal?: number,
	allowOnSpeedpads = true
): ObstaclePlacement[] {
	const bldgs = buildings ?? generateCityBuildingFootprints();
	let pads: SpeedpadCorridor[];
	let count: number;
	let seed: number;

	if (typeof speedpadsOrCount === 'number') {
		// Called as (buildings, count, seed)
		pads = generateSpeedpadPlacements(bldgs);
		count = speedpadsOrCount;
		seed = typeof countOrSeed === 'number' ? countOrSeed : SEED_OBSTACLE_PLACEMENT;
	} else {
		// Called as (buildings, speedpads, count, seed) or (buildings)
		pads = Array.isArray(speedpadsOrCount) ? speedpadsOrCount : generateSpeedpadPlacements(bldgs);
		count = typeof countOrSeed === 'number' ? countOrSeed : DEFAULT_OBSTACLE_COUNT;
		seed = typeof seedVal === 'number' ? seedVal : SEED_OBSTACLE_PLACEMENT;
	}

	const shortWalls = generateShortWallCells(bldgs);
	const shortWallSet = new Set<number>();
	for (let i = 0; i < shortWalls.length; i++) {
		shortWallSet.add(shortWalls[i].gz * GRID_SIZE + shortWalls[i].gx);
	}

	function isInsideBuildings(wx: number, wz: number): boolean {
		for (let i = 0; i < bldgs.length; i++) {
			if (isPointInsideBuilding(bldgs[i], wx, wz, 0.1)) {
				return true;
			}
		}
		return false;
	}

	function isInCenterCourt(gx: number, gz: number): boolean {
		return (
			gx >= CENTER_COURT_GRID_MIN &&
			gx <= CENTER_COURT_GRID_MAX &&
			gz >= CENTER_COURT_GRID_MIN &&
			gz <= CENTER_COURT_GRID_MAX
		);
	}

	function isOnSpeedpad(gx: number, gz: number): boolean {
		for (let i = 0; i < pads.length; i++) {
			const p = pads[i];
			if (gx >= p.minGX && gx <= p.maxGX && gz >= p.minGZ && gz <= p.maxGZ) {
				return true;
			}
		}
		const { hasX, hasZ } = buildDefaultSpeedpadMasks();
		if (gx >= 0 && gx < GRID_SIZE && gz >= 0 && gz < GRID_SIZE) {
			const idx = gz * GRID_SIZE + gx;
			if (hasX[idx] !== 0 || hasZ[idx] !== 0) return true;
		}
		return false;
	}

	const minSpacingSq = 35 * 35; // Minimum 35 world units spacing between obstacles (7 grid intervals)
	const obstacles: ObstaclePlacement[] = [];

	function canPlace(wx: number, wz: number, gx: number, gz: number): boolean {
		if (isInCenterCourt(gx, gz) && !isOnSpeedpad(gx, gz)) return false;
		if (Math.hypot(wx, wz) < POWER_TOWER_RADIUS_WORLD + 10) return false;
		if (isWorldInsidePowerCollector(wx, wz, 5.0)) return false;
		if (shortWallSet.has(gz * GRID_SIZE + gx)) return false;
		if (isInsideBuildings(wx, wz)) return false;
		for (let i = 0; i < obstacles.length; i++) {
			const o = obstacles[i];
			const dx = wx - o.worldX;
			const dz = wz - o.worldZ;
			if (dx * dx + dz * dz < minSpacingSq) {
				return false;
			}
		}
		return true;
	}

	const speedpadTarget = allowOnSpeedpads ? count : 0;

	// 1. Place all magnetic charges on speedpads (outer perimeter boulevards, Grand Avenues, and 3-lane sub-quadrant dividers)
	if (speedpadTarget > 0) {
		const selectPads = (
			axis: 'x' | 'z',
			coords: readonly number[],
			rangeMin: number,
			rangeMax: number
		): SpeedpadCorridor[] => {
			const byCoord = new Map<number, SpeedpadCorridor[]>();
			for (const c of coords) byCoord.set(c, []);
			for (let i = 0; i < pads.length; i++) {
				const p = pads[i];
				if (p.axis !== axis) continue;
				const lane = axis === 'x' ? p.minGZ : p.minGX;
				const arr = byCoord.get(lane);
				if (!arr) continue;
				const alongMin = axis === 'x' ? p.minGX : p.minGZ;
				const alongMax = axis === 'x' ? p.maxGX : p.maxGZ;
				if (alongMax >= rangeMin && alongMin <= rangeMax) {
					arr.push(p);
				}
			}
			const ordered: SpeedpadCorridor[] = [];
			for (const c of coords) {
				const arr = byCoord.get(c)!;
				arr.sort((a, b) => (axis === 'x' ? a.minGX - b.minGX : a.minGZ - b.minGZ));
				ordered.push(...arr);
			}
			return ordered;
		};

		const placeAlongGroup = (
			axis: 'x' | 'z',
			laneCoords: readonly number[],
			targetPositions: number[],
			lanes: number[],
			rangeMin = 0,
			rangeMax = GRID_SIZE - 1
		): void => {
			const laneCount = laneCoords.length;
			if (laneCount === 0) return;
			const groupPads = selectPads(axis, laneCoords, rangeMin, rangeMax);
			const byLane = new Map<number, SpeedpadCorridor[]>();
			for (const p of groupPads) {
				const lc = axis === 'x' ? p.minGZ : p.minGX;
				let arr = byLane.get(lc);
				if (!arr) {
					arr = [];
					byLane.set(lc, arr);
				}
				arr.push(p);
			}
			for (let i = 0; i < targetPositions.length; i++) {
				if (obstacles.length >= speedpadTarget) break;
				const targetL = targetPositions[i];
				const lane = lanes[i % lanes.length] % laneCount;
				let placed = false;
				for (let dl = 0; dl <= 4; dl++) {
					for (const sign of [0, 1, -1]) {
						if (dl === 0 && sign !== 0) continue;
						const l = targetL + dl * sign;
						for (let offset = 0; offset < laneCount; offset++) {
							const lc = laneCoords[(lane + offset) % laneCount];
							const laneSegs = byLane.get(lc);
							if (!laneSegs) continue;
							for (let s = 0; s < laneSegs.length; s++) {
								const pad = laneSegs[s];
								const gx = axis === 'x' ? l : lc;
								const gz = axis === 'x' ? lc : l;
								if (gx < pad.minGX || gx > pad.maxGX || gz < pad.minGZ || gz > pad.maxGZ) continue;
								const wx = gridToWorld(gx);
								const wz = gridToWorld(gz);
								if (canPlace(wx, wz, gx, gz)) {
									obstacles.push({ gx, gz, worldX: wx, worldZ: wz });
									placed = true;
									break;
								}
							}
							if (placed) break;
						}
						if (placed) break;
					}
					if (placed) break;
				}
			}
		};

		// A. 4 Outer Boulevards (32 charges: 8 along W/E 3-lane walls + 16 staggered across the 5-lane N/S seam highway)
		placeAlongGroup('z', [1, 2, 3], [12, 37, 62, 87, 113, 138, 163, 188], [0, 1, 2, 1, 0, 1, 2, 1]);
		placeAlongGroup('z', [199, 198, 197], [12, 37, 62, 87, 113, 138, 163, 188], [0, 1, 2, 1, 0, 1, 2, 1]);
		// Keep charges off the shared seam twin row (gz=0/200) and stagger X between North [1,2] and South [199,198]
		placeAlongGroup('x', [1, 2], [12, 36, 58, 82], [1, 0, 1, 0], 5, 98);
		placeAlongGroup('x', [1, 2], [118, 142, 166, 190], [0, 1, 0, 1], 102, 195);
		placeAlongGroup('x', [199, 198], [24, 47, 70, 94], [0, 1, 0, 1], 5, 98);
		placeAlongGroup('x', [199, 198], [106, 130, 154, 178], [1, 0, 1, 0], 102, 195);

		// B. 4 Grand Avenues (20 charges: 5 along each avenue, including seam extensions on N/S)
		placeAlongGroup('z', [99, 100, 101], [12, 29, 46, 63, 80], [0, 1, 2, 1, 0], 0, 82);
		placeAlongGroup('z', [99, 100, 101], [120, 137, 154, 171, 188], [0, 1, 2, 1, 0], 118, 200);
		placeAlongGroup('x', [99, 100, 101], [16, 32, 48, 64, 80], [0, 1, 2, 1, 0], 5, 82);
		placeAlongGroup('x', [99, 100, 101], [120, 136, 152, 168, 184], [0, 1, 2, 1, 0], 118, 195);

		// C. Sub-Quadrant 3-Lane Dividers (48 charges: 12 per Grand Quadrant)
		const qDivConfigs = [
			{ divX: [50, 51, 52], divZ: [50, 51, 52], isEast: false, isSouth: false },
			{ divX: [148, 149, 150], divZ: [50, 51, 52], isEast: true, isSouth: false },
			{ divX: [50, 51, 52], divZ: [148, 149, 150], isEast: false, isSouth: true },
			{ divX: [148, 149, 150], divZ: [148, 149, 150], isEast: true, isSouth: true }
		];
		for (let q = 0; q < qDivConfigs.length; q++) {
			const cfg = qDivConfigs[q];
			placeAlongGroup(
				'z',
				cfg.divX,
				cfg.isSouth ? [110, 124, 138, 153, 169, 185] : [15, 31, 47, 62, 76, 90],
				[0, 1, 2, 1, 0, 1],
				cfg.isSouth ? 102 : 5,
				cfg.isSouth ? 195 : 98
			);
			placeAlongGroup(
				'x',
				cfg.divZ,
				cfg.isEast ? [110, 124, 138] : [13, 27, 41],
				[0, 1, 2],
				cfg.isEast ? 102 : 5,
				cfg.divX[0] - 1
			);
			placeAlongGroup(
				'x',
				cfg.divZ,
				cfg.isEast ? [159, 173, 187] : [61, 75, 89],
				[2, 1, 0],
				cfg.divX[cfg.divX.length - 1] + 1,
				cfg.isEast ? 195 : 98
			);
		}

		// E. Open speedpad gap fallback to guarantee exact count
		if (obstacles.length < speedpadTarget) {
			for (const p of pads) {
				if (obstacles.length >= speedpadTarget) break;
				const isX = p.axis === 'x';
				const minL = isX ? p.minGX : p.minGZ;
				const maxL = isX ? p.maxGX : p.maxGZ;
				const minW = isX ? p.minGZ : p.minGX;
				for (let l = minL + 5; l <= maxL - 5; l += 5) {
					if (obstacles.length >= speedpadTarget) break;
					for (let lane = 0; lane < p.width; lane++) {
						const gx = isX ? l : minW + lane;
						const gz = isX ? minW + lane : l;
						if (gz === 0 || gz === GRID_SIZE - 1) continue;
						const wx = gridToWorld(gx);
						const wz = gridToWorld(gz);
						if (canPlace(wx, wz, gx, gz)) {
							obstacles.push({ gx, gz, worldX: wx, worldZ: wz });
							break;
						}
					}
				}
			}
		}
	}

	// 2. Street fallback if allowOnSpeedpads was false or if any remainder exists
	const rng = new SeededRandom(seed);
	let attempts = 0;
	while (obstacles.length < count && attempts < 10000) {
		attempts++;
		const gx = Math.floor(rng.range(25, 175));
		const gz = Math.floor(rng.range(25, 175));
		const wx = gridToWorld(gx);
		const wz = gridToWorld(gz);
		const dist = Math.hypot(wx, wz);
		if (dist < 35 || dist > 420) continue;

		if (isInCenterCourt(gx, gz) && (!allowOnSpeedpads || !isOnSpeedpad(gx, gz))) continue;

		// If speedpads disallowed, keep off speedpads
		if (!allowOnSpeedpads && isOnSpeedpad(gx, gz)) continue;

		if (canPlace(wx, wz, gx, gz)) {
			obstacles.push({ gx, gz, worldX: wx, worldZ: wz });
		}
	}

	return obstacles;
}

export interface PickupPlacement {
	id: number;
	gx: number;
	gz: number;
	worldX: number;
	worldZ: number;
}

/**
 * Deterministically generates single-intersection point-pickup positions (spires)
 * placed AFTER obstacle placement on clear street intersections outside speedpads,
 * avoiding buildings, center court, grand avenues, existing obstacles, and speedpads.
 * Spires are strictly placed off speedpads.
 */
export function generatePickupPlacements(
	buildings?: BuildingFootprint[],
	speedpads?: SpeedpadCorridor[],
	obstacles?: ObstaclePlacement[],
	count = DEFAULT_PICKUP_COUNT,
	seed = SEED_PICKUP_PLACEMENT,
	allowOnSpeedpads = false
): PickupPlacement[] {
	const bldgs = buildings ?? generateCityBuildingFootprints();
	const pads = speedpads ?? generateSpeedpadPlacements(bldgs);
	const obsList = obstacles ?? generateObstaclePlacements(bldgs, pads);

	function isInsideBuildings(wx: number, wz: number): boolean {
		for (let i = 0; i < bldgs.length; i++) {
			if (isPointInsideBuilding(bldgs[i], wx, wz, 0.1)) {
				return true;
			}
		}
		return false;
	}

	function isOnSpeedpad(gx: number, gz: number): boolean {
		for (let i = 0; i < pads.length; i++) {
			const p = pads[i];
			if (gx >= p.minGX - 1 && gx <= p.maxGX + 1 && gz >= p.minGZ - 1 && gz <= p.maxGZ + 1) {
				return true;
			}
		}
		const { hasX, hasZ } = buildDefaultSpeedpadMasks();
		for (let dz = -1; dz <= 1; dz++) {
			for (let dx = -1; dx <= 1; dx++) {
				const nx = gx + dx;
				const nz = gz + dz;
				if (nx >= 0 && nx < GRID_SIZE && nz >= 0 && nz < GRID_SIZE) {
					const idx = nz * GRID_SIZE + nx;
					if (hasX[idx] !== 0 || hasZ[idx] !== 0) return true;
				}
			}
		}
		return false;
	}

	const rng = new SeededRandom(seed);
	const pickups: PickupPlacement[] = [];
	const minObstacleDistSq = 15 * 15; // At least 3 intersections away from any jumpable obstacle
	const minPickupSpacingSq = 35 * 35; // Minimum 35 world units spacing between pickups

	let attempts = 0;
	while (pickups.length < count && attempts < 10000) {
		attempts++;
		const gx = Math.floor(rng.range(15, 185));
		const gz = Math.floor(rng.range(15, 185));
		const wx = gridToWorld(gx);
		const wz = gridToWorld(gz);
		const dist = Math.hypot(wx, wz);
		if (dist < 35 || dist > 440) continue;

		// Exclude 60x60 center court
		if (
			gx >= CENTER_COURT_GRID_MIN &&
			gx <= CENTER_COURT_GRID_MAX &&
			gz >= CENTER_COURT_GRID_MIN &&
			gz <= CENTER_COURT_GRID_MAX
		) {
			continue;
		}

		// Exclude 4 Grand Avenues
		if (Math.abs(wx) < GRAND_AVENUE_HALF_WIDTH || Math.abs(wz) < GRAND_AVENUE_HALF_WIDTH) {
			continue;
		}

		// Require clearance at intersection and all 4 cardinal neighbors
		if (isInsideBuildings(wx, wz)) continue;
		if (isInsideBuildings(wx + 5, wz)) continue;
		if (isInsideBuildings(wx - 5, wz)) continue;
		if (isInsideBuildings(wx, wz + 5)) continue;
		if (isInsideBuildings(wx, wz - 5)) continue;

		// Spires must strictly be placed off speedpads
		if (isOnSpeedpad(gx, gz)) continue;

		// Avoid existing jumpable obstacles
		let valid = true;
		for (let j = 0; j < obsList.length; j++) {
			const o = obsList[j];
			const dx = wx - o.worldX;
			const dz = wz - o.worldZ;
			if (dx * dx + dz * dz < minObstacleDistSq) {
				valid = false;
				break;
			}
		}
		if (!valid) continue;

		// Ensure spacing from other placed pickups
		for (let j = 0; j < pickups.length; j++) {
			const p = pickups[j];
			const dx = wx - p.worldX;
			const dz = wz - p.worldZ;
			if (dx * dx + dz * dz < minPickupSpacingSq) {
				valid = false;
				break;
			}
		}

		if (valid) {
			pickups.push({ id: pickups.length, gx, gz, worldX: wx, worldZ: wz });
		}
	}

	return pickups;
}

export type SpeedpadIntersectionType =
	| '4way'
	| '3way_no_n'
	| '3way_no_e'
	| '3way_no_s'
	| '3way_no_w'
	| '2way_corner';

export type SpeedpadType = 'straight_x' | 'straight_z' | SpeedpadIntersectionType;

export interface SpeedpadIntersectionTile {
	gx: number;
	gz: number;
	worldX: number;
	worldZ: number;
	padType: SpeedpadIntersectionType;
	boostN: boolean;
	boostE: boolean;
	boostS: boolean;
	boostW: boolean;
}

export interface SpeedpadCorridor {
	id: number;
	minGX: number;
	maxGX: number;
	minGZ: number;
	maxGZ: number;
	axis: 'x' | 'z';
	width: number;
	length: number;
	worldCenterX: number;
	worldCenterZ: number;
	worldLength: number;
	worldWidth: number;
	/** True when start boundary (minGX/minGZ) abuts an intersection speedpad (seamless join). */
	joinStart?: boolean;
	/** True when end boundary (maxGX/maxGZ) abuts an intersection speedpad (seamless join). */
	joinEnd?: boolean;
}

let cachedDefaultSpeedpadMasks: { hasX: Uint8Array; hasZ: Uint8Array } | null = null;

function buildDefaultSpeedpadMasks(): { hasX: Uint8Array; hasZ: Uint8Array } {
	if (cachedDefaultSpeedpadMasks) {
		return cachedDefaultSpeedpadMasks;
	}
	const total = GRID_SIZE * GRID_SIZE;
	const hasX = new Uint8Array(total);
	const hasZ = new Uint8Array(total);
	const span = GRID_SIZE - 1; // 200

	const fillZCols = (cols: readonly number[], minGZ: number, maxGZ: number): void => {
		for (let i = 0; i < cols.length; i++) {
			const gx = cols[i];
			for (let gz = minGZ; gz <= maxGZ; gz++) {
				hasZ[gz * GRID_SIZE + gx] = 1;
			}
		}
	};
	const fillXRows = (rows: readonly number[], minGX: number, maxGX: number): void => {
		for (let i = 0; i < rows.length; i++) {
			const gz = rows[i];
			const rowOff = gz * GRID_SIZE;
			for (let gx = minGX; gx <= maxGX; gx++) {
				hasX[rowOff + gx] = 1;
			}
		}
	};

	// N-S corridors:
	// - West & East outer perimeter boulevards (3 lanes right against the walls: gx=1..3 & 197..199, continuous across N/S seams)
	// - West & East 3-lane sub-quadrant dividers (gx=50..52 & 148..150, continuous to N/S seams gz=0..200)
	// - North & South Grand Avenues (3 lanes, continuous across N/S seams outside Center Reactor square)
	const grandMinEnd = POWER_TOWER_CENTER_GX - GRAND_AVENUE_INNER_END_OFFSET_GRID; // 82
	const grandMaxStart = POWER_TOWER_CENTER_GX + GRAND_AVENUE_INNER_END_OFFSET_GRID; // 118
	const ringOuterMin = grandMinEnd - 1; // 81
	const ringOuterMax = grandMaxStart + 1; // 119
	fillZCols([1, 2, 3], 0, span);
	fillZCols([50, 51, 52], 0, span);
	fillZCols([99, 100, 101], 0, grandMinEnd);
	fillZCols([99, 100, 101], grandMaxStart, span);
	fillZCols([148, 149, 150], 0, span);
	fillZCols([197, 198, 199], 0, span);

	// E-W corridors:
	// - North & South seam perimeter boulevards (gz=0,1,2 & gz=198,199,200 -> 5 seamless wrapped lanes across z=±500)
	// - NW/NE & SW/SE 3-lane sub-quadrant dividers (gz=50..52 & 148..150, spanning West wall gx=1 to East wall gx=199)
	// - West & East Grand Avenues (3 lanes, spanning outer walls to Center Reactor square)
	fillXRows([0, 1, 2], 1, 199);
	fillXRows([50, 51, 52], 1, 199);
	fillXRows([99, 100, 101], 1, grandMinEnd);
	fillXRows([99, 100, 101], grandMaxStart, 199);
	fillXRows([148, 149, 150], 1, 199);
	fillXRows([198, 199, 200], 1, 199);

	// Center Reactor 2-lane square connecting the inner ends of all four 3-lane Grand Avenues
	// (flush with grandMinEnd=82 and grandMaxStart=118; 2 lanes wide at [81,82] & [118,119] with 2x2 corners)
	fillXRows([ringOuterMin, grandMinEnd], ringOuterMin, ringOuterMax);
	fillXRows([grandMaxStart, ringOuterMax], ringOuterMin, ringOuterMax);
	fillZCols([ringOuterMin, grandMinEnd], ringOuterMin, ringOuterMax);
	fillZCols([grandMaxStart, ringOuterMax], ringOuterMin, ringOuterMax);

	// Center Reactor single-lane hashtag (#) filling the entire center square [81..119],
	// framing the Center Reactor (and Second Tier / extended restore arms) at gx/gz = 88 & 112 (±60m)
	const hashMin = POWER_TOWER_CENTER_GX - 12; // 88
	const hashMax = POWER_TOWER_CENTER_GX + 12; // 112
	fillXRows([hashMin, hashMax], ringOuterMin, ringOuterMax);
	fillZCols([hashMin, hashMax], ringOuterMin, ringOuterMax);

	// Overlay permanent perimeter mini-game flowing speedpad lanes (strictly clipped against buildings, short walls & collectors)
	const defaultBuildings = generateCityBuildingFootprints();
	const shortWalls = generateShortWallCells(defaultBuildings);
	const blocked = new Uint8Array(total);
	for (let i = 0; i < shortWalls.length; i++) {
		blocked[shortWalls[i].gz * GRID_SIZE + shortWalls[i].gx] = 1;
	}
	for (let gz = 0; gz < GRID_SIZE; gz++) {
		const wz = gridToWorld(gz);
		for (let gx = 0; gx < GRID_SIZE; gx++) {
			const idx = gz * GRID_SIZE + gx;
			if (blocked[idx]) continue;
			if (isGridInsidePowerCollector(gx, gz, 0)) {
				blocked[idx] = 1;
				continue;
			}
			const wx = gridToWorld(gx);
			for (let b = 0; b < defaultBuildings.length; b++) {
				if (isPointInsideBuilding(defaultBuildings[b], wx, wz, 0.2)) {
					blocked[idx] = 1;
					break;
				}
			}
		}
	}

	// Snapshot main boulevard masks before overlaying square-sector mini-game branches so each branch
	// endpoint that meets a multi-lane boulevard punches cleanly across all lanes of that boulevard.
	const mainHasX = new Uint8Array(hasX);
	const mainHasZ = new Uint8Array(hasZ);

	for (let i = 0; i < ALL_MINIGAME_SPEEDPAD_SEGMENTS.length; i++) {
		const seg = ALL_MINIGAME_SPEEDPAD_SEGMENTS[i];
		const start = Math.max(1, Math.min(span - 1, Math.min(seg.from, seg.to)));
		const end = Math.max(1, Math.min(span - 1, Math.max(seg.from, seg.to)));
		if (seg.axis === 'x') {
			const gz = seg.lane;
			if (gz < 1 || gz >= span) continue;
			const rowOff = gz * GRID_SIZE;
			for (let gx = start; gx <= end; gx++) {
				if (!blocked[rowOff + gx]) {
					hasX[rowOff + gx] = 1;
				}
			}
			// Extend across every remaining lane of a perpendicular N-S boulevard at start/end
			if (mainHasZ[rowOff + start] !== 0 && !blocked[rowOff + start]) {
				for (let gx = start - 1; gx >= 1 && mainHasZ[rowOff + gx] !== 0 && !blocked[rowOff + gx]; gx--) {
					hasX[rowOff + gx] = 1;
				}
			}
			if (mainHasZ[rowOff + end] !== 0 && !blocked[rowOff + end]) {
				for (let gx = end + 1; gx < span && mainHasZ[rowOff + gx] !== 0 && !blocked[rowOff + gx]; gx++) {
					hasX[rowOff + gx] = 1;
				}
			}
		} else {
			const gx = seg.lane;
			if (gx < 1 || gx >= span) continue;
			for (let gz = start; gz <= end; gz++) {
				const idx = gz * GRID_SIZE + gx;
				if (!blocked[idx]) {
					hasZ[idx] = 1;
				}
			}
			// Extend across every remaining lane of a perpendicular E-W boulevard (wrapping across the N/S seam gz=0<->200)
			if (mainHasX[start * GRID_SIZE + gx] !== 0 && !blocked[start * GRID_SIZE + gx]) {
				let gz = start;
				for (let steps = 0; steps < 6; steps++) {
					gz = gz === 0 ? span : gz - 1;
					const idx = gz * GRID_SIZE + gx;
					if (mainHasX[idx] === 0 || blocked[idx]) break;
					hasZ[idx] = 1;
				}
			}
			if (mainHasX[end * GRID_SIZE + gx] !== 0 && !blocked[end * GRID_SIZE + gx]) {
				let gz = end;
				for (let steps = 0; steps < 6; steps++) {
					gz = gz === span ? 0 : gz + 1;
					const idx = gz * GRID_SIZE + gx;
					if (mainHasX[idx] === 0 || blocked[idx]) break;
					hasZ[idx] = 1;
				}
			}
		}
	}

	cachedDefaultSpeedpadMasks = { hasX, hasZ };
	return cachedDefaultSpeedpadMasks;
}

function buildSpeedpadMasksFromCorridors(corridors: SpeedpadCorridor[]): { hasX: Uint8Array; hasZ: Uint8Array } {
	const total = GRID_SIZE * GRID_SIZE;
	const span = GRID_SIZE - 1;
	const hasX = new Uint8Array(total);
	const hasZ = new Uint8Array(total);

	for (let i = 0; i < corridors.length; i++) {
		const p = corridors[i];
		const target = p.axis === 'x' ? hasX : hasZ;
		for (let gz = Math.max(0, p.minGZ); gz <= Math.min(GRID_SIZE - 1, p.maxGZ); gz++) {
			for (let gx = Math.max(0, p.minGX); gx <= Math.min(GRID_SIZE - 1, p.maxGX); gx++) {
				target[gz * GRID_SIZE + gx] = 1;
			}
		}
	}

	// If segmented straight corridors carry `joinStart`/`joinEnd`, bridge ONLY across empty junction gap cells
	// (never overwriting unbroken straight corridors in origX/origZ, which would create coplanar Z-fighting tiles)
	const origX = new Uint8Array(hasX);
	const origZ = new Uint8Array(hasZ);
	const wrapZStep = (gz: number, delta: number): number => {
		let z = gz;
		const dir = delta >= 0 ? 1 : -1;
		const count = Math.abs(delta);
		for (let s = 0; s < count; s++) {
			if (dir < 0) z = z === 0 ? span - 1 : z - 1;
			else z = z === span ? 1 : z + 1;
		}
		return z;
	};
	const hasZNear = (gx: number, gz: number, radius: number): boolean => {
		for (let dz = -radius; dz <= radius; dz++) {
			const nz = wrapZStep(gz, dz);
			if (origZ[nz * GRID_SIZE + gx] !== 0) return true;
		}
		return false;
	};
	const hasXNear = (gx: number, gz: number, radius: number): boolean => {
		const rowOff = gz * GRID_SIZE;
		for (let dx = -radius; dx <= radius; dx++) {
			const nx = gx + dx;
			if (nx >= 0 && nx < GRID_SIZE && origX[rowOff + nx] !== 0) return true;
		}
		return false;
	};

	for (let i = 0; i < corridors.length; i++) {
		const p = corridors[i];
		if (p.axis === 'x') {
			for (let gz = Math.max(0, p.minGZ); gz <= Math.min(GRID_SIZE - 1, p.maxGZ); gz++) {
				if (p.joinStart) {
					for (let k = 1; k <= 4; k++) {
						const gx = p.minGX - k;
						if (gx < 0) break;
						const idx = gz * GRID_SIZE + gx;
						if (origX[idx] !== 0 || origZ[idx] !== 0 || !hasZNear(gx, gz, 5)) break;
						hasX[idx] = 1;
					}
				}
				if (p.joinEnd) {
					for (let k = 1; k <= 4; k++) {
						const gx = p.maxGX + k;
						if (gx >= GRID_SIZE) break;
						const idx = gz * GRID_SIZE + gx;
						if (origX[idx] !== 0 || origZ[idx] !== 0 || !hasZNear(gx, gz, 5)) break;
						hasX[idx] = 1;
					}
				}
			}
		} else {
			for (let gx = Math.max(0, p.minGX); gx <= Math.min(GRID_SIZE - 1, p.maxGX); gx++) {
				if (p.joinStart) {
					let gz = p.minGZ;
					for (let k = 1; k <= 6; k++) {
						gz = gz === 0 ? span : gz - 1;
						const idx = gz * GRID_SIZE + gx;
						if (origZ[idx] !== 0 || origX[idx] !== 0 || !hasXNear(gx, gz, 4)) break;
						hasZ[idx] = 1;
					}
				}
				if (p.joinEnd) {
					let gz = p.maxGZ;
					for (let k = 1; k <= 6; k++) {
						gz = gz === span ? 0 : gz + 1;
						const idx = gz * GRID_SIZE + gx;
						if (origZ[idx] !== 0 || origX[idx] !== 0 || !hasXNear(gx, gz, 4)) break;
						hasZ[idx] = 1;
					}
				}
			}
		}
	}

	return { hasX, hasZ };
}

/**
 * Computes all intersection speedpad tiles (`4way`, `3way_no_n`, `3way_no_e`, `3way_no_s`, `3way_no_w`)
 * wherever N-S and E-W speedpad corridors intersect, guaranteeing that vehicles on any lane at an
 * intersection can continue straight or turn onto another speedpad edge without breaking boost speed.
 */
export function generateSpeedpadIntersectionTiles(
	corridors?: SpeedpadCorridor[],
	cylindricalWrap = true
): SpeedpadIntersectionTile[] {
	const { hasX, hasZ } = corridors
		? buildSpeedpadMasksFromCorridors(corridors)
		: buildDefaultSpeedpadMasks();
	const span = GRID_SIZE - 1;
	const tiles: SpeedpadIntersectionTile[] = [];

	const stepZCheck = (gz: number, dz: number): number => {
		const nz = gz + dz;
		if (!cylindricalWrap) return nz;
		if (gz === 0 && dz < 0) return span - 1;
		if (gz === span && dz > 0) return 1;
		if (nz < 0) return span - 1;
		if (nz > span) return 1;
		return nz;
	};

	for (let gz = 0; gz < GRID_SIZE; gz++) {
		const rowOff = gz * GRID_SIZE;
		for (let gx = 0; gx < GRID_SIZE; gx++) {
			const idx = rowOff + gx;
			if (hasX[idx] === 0 || hasZ[idx] === 0) continue;

			const nGZ = stepZCheck(gz, -1);
			const sGZ = stepZCheck(gz, +1);
			const boostN = nGZ >= 0 && nGZ < GRID_SIZE && hasZ[nGZ * GRID_SIZE + gx] !== 0;
			const boostS = sGZ >= 0 && sGZ < GRID_SIZE && hasZ[sGZ * GRID_SIZE + gx] !== 0;
			const boostE = gx + 1 < GRID_SIZE && hasX[rowOff + gx + 1] !== 0;
			const boostW = gx - 1 >= 0 && hasX[rowOff + gx - 1] !== 0;

			const activeCount = (boostN ? 1 : 0) + (boostE ? 1 : 0) + (boostS ? 1 : 0) + (boostW ? 1 : 0);
			const isLCorner = activeCount === 2 && (boostN || boostS) && (boostE || boostW);
			if (activeCount < 3 && !isLCorner) continue;

			let padType: SpeedpadIntersectionType;
			if (activeCount === 4) padType = '4way';
			else if (isLCorner) padType = '2way_corner';
			else if (!boostN) padType = '3way_no_n';
			else if (!boostE) padType = '3way_no_e';
			else if (!boostS) padType = '3way_no_s';
			else padType = '3way_no_w';

			tiles.push({
				gx,
				gz,
				worldX: gridToWorld(gx),
				worldZ: gridToWorld(gz),
				padType,
				boostN,
				boostE,
				boostS,
				boostW
			});
		}
	}

	return tiles;
}

/**
 * Deterministically generates all straight architectural speedpad segments across the metropolis
 * (non-overlapping with intersection tiles, which are placed separately via `generateSpeedpadIntersectionTiles`):
 * - 4 outer perimeter boulevards (West & East extended across N/S seams)
 * - 4 Grand Avenue boulevards (North & South extended to N/S seams outside Center Court)
 * - 3-lane sub-quadrant dividers: N-S dividers extend all the way to North & South seams (`gz = 0..200`)
 *   for continuous uninterrupted loops, paired with E-W 3-lane dividers (`50..52` & `148..150`).
 * - 2-lane Center Reactor square (`81..82` & `118..119`) linking the inner ends of all four 3-lane Grand Avenues,
 *   plus a single-lane hashtag (`#`) grid at `88` & `112` spanning the full square around the Center Reactor.
 */
export function generateSpeedpadPlacements(
	_buildingsOrCount?: BuildingFootprint[] | number,
	_count = DEFAULT_SPEEDPAD_COUNT,
	_seed = SEED_SPEEDPAD_PLACEMENT
): SpeedpadCorridor[] {
	function makeCorridor(
		id: number,
		minGX: number,
		maxGX: number,
		minGZ: number,
		maxGZ: number,
		axis: 'x' | 'z',
		width: number,
		joinStart: boolean,
		joinEnd: boolean
	): SpeedpadCorridor {
		const length = axis === 'x' ? maxGX - minGX + 1 : maxGZ - minGZ + 1;
		const worldCenterX = (gridToWorld(minGX) + gridToWorld(maxGX)) * 0.5;
		const worldCenterZ = (gridToWorld(minGZ) + gridToWorld(maxGZ)) * 0.5;
		const worldLength = length * GRID_SPACING;
		const worldWidth = width * GRID_SPACING;
		return {
			id,
			minGX,
			maxGX,
			minGZ,
			maxGZ,
			axis,
			width,
			length,
			worldCenterX,
			worldCenterZ,
			worldLength,
			worldWidth,
			joinStart,
			joinEnd
		};
	}

	const { hasX, hasZ } = buildDefaultSpeedpadMasks();
	const corridors: SpeedpadCorridor[] = [];

	// Emit maximal non-intersection N-S ('z') segments for each grid column
	for (let gx = 0; gx < GRID_SIZE; gx++) {
		let gz = 0;
		while (gz < GRID_SIZE) {
			const idx = gz * GRID_SIZE + gx;
			if (hasZ[idx] !== 0 && hasX[idx] === 0) {
				const startGZ = gz;
				while (gz + 1 < GRID_SIZE && hasZ[(gz + 1) * GRID_SIZE + gx] !== 0 && hasX[(gz + 1) * GRID_SIZE + gx] === 0) {
					gz++;
				}
				const endGZ = gz;
				const joinStart = startGZ > 0 && hasX[(startGZ - 1) * GRID_SIZE + gx] !== 0 && hasZ[(startGZ - 1) * GRID_SIZE + gx] !== 0;
				const joinEnd = endGZ + 1 < GRID_SIZE && hasX[(endGZ + 1) * GRID_SIZE + gx] !== 0 && hasZ[(endGZ + 1) * GRID_SIZE + gx] !== 0;
				corridors.push(makeCorridor(corridors.length, gx, gx, startGZ, endGZ, 'z', 1, joinStart, joinEnd));
			}
			gz++;
		}
	}

	// Emit maximal non-intersection E-W ('x') segments for each grid row
	for (let gz = 0; gz < GRID_SIZE; gz++) {
		const rowOff = gz * GRID_SIZE;
		let gx = 0;
		while (gx < GRID_SIZE) {
			if (hasX[rowOff + gx] !== 0 && hasZ[rowOff + gx] === 0) {
				const startGX = gx;
				while (gx + 1 < GRID_SIZE && hasX[rowOff + gx + 1] !== 0 && hasZ[rowOff + gx + 1] === 0) {
					gx++;
				}
				const endGX = gx;
				const joinStart = startGX > 0 && hasZ[rowOff + startGX - 1] !== 0 && hasX[rowOff + startGX - 1] !== 0;
				const joinEnd = endGX + 1 < GRID_SIZE && hasZ[rowOff + endGX + 1] !== 0 && hasX[rowOff + endGX + 1] !== 0;
				corridors.push(makeCorridor(corridors.length, startGX, endGX, gz, gz, 'x', 1, joinStart, joinEnd));
			}
			gx++;
		}
	}

	return corridors;
}

export interface BuildingCollapseEntry {
	buildingIndex: number;
	startTime: number;
	endTime: number;
	dropDuration: number;
	dropDistance: number;
	hasSpire: boolean;
	spireId: number;
	spireGX: number;
	spireGZ: number;
	spireWorldX: number;
	spireWorldZ: number;
}

/**
 * Deterministic seconds elapsed since reactor power cut (across end of CINEMATIC_SHUTDOWN -> POWER_DOWN),
 * or -1 when city is before power cut / in restoration.
 */
export function computePowerOffTransitionElapsed(
	phase: REACTOR_PHASE,
	cinematicProgress: number,
	collapseElapsedSec: number
): number {
	if (phase === REACTOR_PHASE.CINEMATIC_SHUTDOWN) {
		const tSec = Math.max(0.0, Math.min(1.0, cinematicProgress)) * CINEMATIC_SHUTDOWN_DURATION;
		return tSec > SHUTDOWN_POWER_CUT_SEC ? tSec - SHUTDOWN_POWER_CUT_SEC : 0.0;
	}
	if (phase === REACTOR_PHASE.POWER_DOWN) {
		const tail = Math.max(0.0, CINEMATIC_SHUTDOWN_DURATION - SHUTDOWN_POWER_CUT_SEC);
		return tail + Math.max(0.0, collapseElapsedSec);
	}
	if (
		isMinigamePhase(phase) ||
		isWormPhase(phase) ||
		phase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC ||
		phase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE ||
		phase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC
	) {
		return Infinity;
	}
	return -1.0;
}

/**
 * Deterministic seconds elapsed since reactor powered back on (during RESTORE_REACTOR_CINEMATIC -> RESTORING_CITY -> ELEVATED),
 * or -1 when city is still powered off.
 */
export function computePowerOnTransitionElapsed(
	phase: REACTOR_PHASE,
	cinematicProgress: number
): number {
	if (phase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC) {
		const tSec = Math.max(0.0, Math.min(1.0, cinematicProgress)) * CINEMATIC_RESTORE_REACTOR_DURATION;
		return tSec > RESTORE_POWER_ON_DONE_SEC ? tSec - RESTORE_POWER_ON_DONE_SEC : 0.0;
	}
	if (
		phase === REACTOR_PHASE.RESTORING_CITY ||
		phase === REACTOR_PHASE.SESSION_SUMMARY ||
		phase === REACTOR_PHASE.ELEVATED ||
		phase === REACTOR_PHASE.CINEMATIC_LOWERING ||
		phase === REACTOR_PHASE.SWITCHES_ACTIVE
	) {
		return Infinity;
	}
	return -1.0;
}

/**
 * Unified 0..1 global city dim factor (`0` = full bright, `1` = full dark) ramping over `CITY_DIM_DURATION` (10s)
 * once `POWER_DOWN` begins after the shutdown cinematic finishes, and restoring over `CITY_DIM_DURATION` (10s)
 * once `RESTORING_CITY` begins after the reactor power-on cinematic finishes.
 * Individual squares (0..12) override this via per-region power-up tracking during perimeter mini-games.
 */
export function computeCityPowerDownMix(
	phase: REACTOR_PHASE,
	_cinematicProgress: number,
	collapseElapsedSec: number
): number {
	if (phase === REACTOR_PHASE.RESTORING_CITY) {
		return 1.0 - Math.max(0.0, Math.min(1.0, Math.max(0.0, collapseElapsedSec) / CITY_DIM_DURATION));
	}
	if (phase === REACTOR_PHASE.POWER_DOWN) {
		return Math.max(0.0, Math.min(1.0, Math.max(0.0, collapseElapsedSec) / CITY_DIM_DURATION));
	}
	if (
		isMinigamePhase(phase) ||
		isWormPhase(phase) ||
		phase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC ||
		phase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE ||
		phase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC
	) {
		return 1.0;
	}
	return 0.0;
}

/**
 * Unified 0..1 vertical sink fraction for all 100 charge pads (`0` = street level, `1` = dropped below floor),
 * dropping simultaneously over `CHARGE_PAD_MOVE_DURATION` (1s) at power-off and remaining dropped until the
 * next session begins in `ELEVATED` (after `SESSION_SUMMARY`).
 */
export function computeChargePadSinkFrac(
	phase: REACTOR_PHASE,
	cinematicProgress: number,
	collapseElapsedSec: number
): number {
	let raw = 0.0;
	if (phase === REACTOR_PHASE.CINEMATIC_SHUTDOWN || phase === REACTOR_PHASE.POWER_DOWN) {
		const tOff = computePowerOffTransitionElapsed(phase, cinematicProgress, collapseElapsedSec);
		raw = Math.max(0.0, Math.min(1.0, tOff / CHARGE_PAD_MOVE_DURATION));
	} else if (
		isMinigamePhase(phase) ||
		isWormPhase(phase) ||
		phase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC ||
		phase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE ||
		phase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC ||
		phase === REACTOR_PHASE.RESTORING_CITY ||
		phase === REACTOR_PHASE.SESSION_SUMMARY
	) {
		raw = 1.0;
	}
	return raw * raw * (3.0 - 2.0 * raw);
}

/**
 * Unified 0..1 charge-pad dim factor (`0` = full bright, `1` = full dark).
 * Charge pads remain dark/dropped until the next session restores them in `ELEVATED`.
 */
export function computeChargePadPowerDownMix(
	phase: REACTOR_PHASE,
	cinematicProgress: number,
	collapseElapsedSec: number
): number {
	if (phase === REACTOR_PHASE.ELEVATED) {
		return 0.0;
	}
	if (
		phase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC ||
		phase === REACTOR_PHASE.RESTORING_CITY ||
		phase === REACTOR_PHASE.SESSION_SUMMARY
	) {
		return 1.0;
	}
	return computeCityPowerDownMix(phase, cinematicProgress, collapseElapsedSec);
}

/**
 * True once magnetic charges should be spawned atop the 100 charge pads.
 * Charges stay un-restored before and during `SESSION_SUMMARY`, and restore cleanly
 * when the next session starts in `ELEVATED`.
 */
export function areChargesSpawnedForState(
	phase: REACTOR_PHASE,
	_cinematicProgress: number
): boolean {
	return phase === REACTOR_PHASE.ELEVATED;
}

/**
 * Deterministically assigns random spawn delays across `[0, windowSec]` so magnetic charges
 * appear staggered in reverse-pickup style over 10 seconds when restoring the city.
 */
export function generateMagneticChargeSpawnDelays(
	count = DEFAULT_OBSTACLE_COUNT,
	windowSec = MAGNETIC_CHARGE_SPAWN_WINDOW,
	seed = SEED_CHARGE_SPAWN_DELAY
): Float32Array {
	const delays = new Float32Array(count);
	const rng = new SeededRandom(seed);
	for (let i = 0; i < count; i++) {
		delays[i] = rng.next() * windowSec;
	}
	return delays;
}

export const MAGNETIC_CHARGE_SPAWN_DELAYS: Float32Array = generateMagneticChargeSpawnDelays();

export const GRAND_AVENUE_INNER_END_OFFSET_GRID = 18; // ±90.0m -> gx/gz = 82 & 118 (ends of the four 3-lane speedpads facing Center Reactor)

/** Vertical height of a vehicle light trail wall (matches client Vehicle TRAIL_HEIGHT). */
export const TRAIL_WALL_HEIGHT = 1.75;

/**
 * Interior no-trail zone strictly enclosed by the 2-lane square speedpad surrounding the Center Reactor:
 * - Grid intersections: gx, gz in [83..117] (world [-85..+85]).
 * - Forcefield boundary plane: |x| = 87.5m, |z| = 87.5m (exact inner edge of lanes 82 & 118).
 * - Forcefield height: jump trail peak (JUMP_PEAK_HEIGHT 3.75 + TRAIL_WALL_HEIGHT 1.75 = 5.50) + 1.0m extra = 6.50m.
 */
export const REACTOR_NO_TRAIL_MIN_GRID = POWER_TOWER_CENTER_GX - GRAND_AVENUE_INNER_END_OFFSET_GRID + 1; // 83
export const REACTOR_NO_TRAIL_MAX_GRID = POWER_TOWER_CENTER_GX + GRAND_AVENUE_INNER_END_OFFSET_GRID - 1; // 117
export const REACTOR_FORCEFIELD_HALF_SIZE = (GRAND_AVENUE_INNER_END_OFFSET_GRID - 0.5) * GRID_SPACING; // 87.5m
export const REACTOR_FORCEFIELD_HEIGHT = JUMP_PEAK_HEIGHT + TRAIL_WALL_HEIGHT + 1.0; // 6.50m

/**
 * Average distance from vehicle center to front nose and rear tail across all vehicles
 * (PROTOTYPE ~4.02m, INTERCEPTOR ~4.05m, HYPERDRONE ~4.27m, SPECTRUM 2.625m -> avg 3.75m).
 * Single symmetric constant used for forcefield wall entry/exit audio timing.
 */
export const VEHICLE_HALF_LENGTH = 3.75;

/** True when grid intersection (gx, gz) lies strictly inside the Reactor no-trail forcefield square. */
export function isGridInReactorNoTrailZone(gx: number, gz: number): boolean {
	return (
		gx >= REACTOR_NO_TRAIL_MIN_GRID &&
		gx <= REACTOR_NO_TRAIL_MAX_GRID &&
		gz >= REACTOR_NO_TRAIL_MIN_GRID &&
		gz <= REACTOR_NO_TRAIL_MAX_GRID
	);
}

/** True when world position (wx, wz) lies strictly inside the Reactor no-trail forcefield square. */
export function isWorldInReactorNoTrailZone(wx: number, wz: number): boolean {
	return (
		Math.abs(wx) < REACTOR_FORCEFIELD_HALF_SIZE &&
		Math.abs(wz) < REACTOR_FORCEFIELD_HALF_SIZE
	);
}

export interface ForcefieldOverlapResult {
	active: boolean;
	progress: number;
	envelope: number;
	wallX: number;
	wallZ: number;
}

/**
 * Evaluates whether a vehicle centered at `(wx, wz)` oriented along `dir` (extending
 * `±VEHICLE_HALF_LENGTH` front/back from center) is currently straddling any of the 4
 * Reactor forcefield walls (`±REACTOR_FORCEFIELD_HALF_SIZE`).
 * Active from the instant the front enters the wall (`progress = 0`) until the back exits (`progress = 1`).
 */
export function evaluateReactorForcefieldOverlap(
	wx: number,
	wz: number,
	dir: CARDINAL_DIR,
	rewinding = false
): ForcefieldOverlapResult {
	const H = REACTOR_FORCEFIELD_HALF_SIZE;
	const L = VEHICLE_HALF_LENGTH;
	const dx = dirDeltaX(dir);
	const dz = dirDeltaZ(dir);
	if (dx !== 0) {
		if (Math.abs(wz) < H) {
			const dNeg = Math.abs(wx + H);
			const dPos = Math.abs(wx - H);
			const wallX = dNeg <= dPos ? -H : H;
			const dist = dNeg <= dPos ? dNeg : dPos;
			if (dist < L) {
				const moveSign = rewinding ? -dx : dx;
				const progress = Math.max(0.0, Math.min(1.0, ((wx - wallX) * moveSign + L) / (2.0 * L)));
				return { active: true, progress, envelope: Math.sin(progress * Math.PI), wallX, wallZ: wz };
			}
		}
	} else if (dz !== 0) {
		if (Math.abs(wx) < H) {
			const dNeg = Math.abs(wz + H);
			const dPos = Math.abs(wz - H);
			const wallZ = dNeg <= dPos ? -H : H;
			const dist = dNeg <= dPos ? dNeg : dPos;
			if (dist < L) {
				const moveSign = rewinding ? -dz : dz;
				const progress = Math.max(0.0, Math.min(1.0, ((wz - wallZ) * moveSign + L) / (2.0 * L)));
				return { active: true, progress, envelope: Math.sin(progress * Math.PI), wallX: wx, wallZ };
			}
		}
	}
	return { active: false, progress: 0.0, envelope: 0.0, wallX: wx, wallZ: wz };
}

export interface RestoreSpireQuadrantBounds {
	readonly quadrant: number;
	readonly name: 'NW' | 'NE' | 'SW' | 'SE';
	readonly minGX: number;
	readonly maxGX: number;
	readonly minGZ: number;
	readonly maxGZ: number;
}

/**
 * Four interior quadrants inside the Center Reactor forcefield square (±87.5m = grid [83..117]),
 * leaving a 1-block margin from the forcefield curtain and clearing the cardinal arm lanes (98..102)
 * and the Reactor core radius.
 */
export const RESTORE_SPIRE_QUADRANT_BOUNDS: readonly RestoreSpireQuadrantBounds[] = [
	{ quadrant: 0, name: 'NW', minGX: 84, maxGX: 97, minGZ: 84, maxGZ: 97 },
	{ quadrant: 1, name: 'NE', minGX: 103, maxGX: 116, minGZ: 84, maxGZ: 97 },
	{ quadrant: 2, name: 'SW', minGX: 84, maxGX: 97, minGZ: 103, maxGZ: 116 },
	{ quadrant: 3, name: 'SE', minGX: 103, maxGX: 116, minGZ: 103, maxGZ: 116 }
];

export const RESTORE_SPIRE_MIN_CORE_DIST_GRID = 7.5;
export const RESTORE_SPIRE_MIN_SPACING_GRID = 3;

export function isValidRestoreSpireCell(gx: number, gz: number, quadrant: number): boolean {
	const b = RESTORE_SPIRE_QUADRANT_BOUNDS[quadrant];
	if (!b) return false;
	if (gx < b.minGX || gx > b.maxGX || gz < b.minGZ || gz > b.maxGZ) return false;
	const dx = gx - POWER_TOWER_CENTER_GX;
	const dz = gz - POWER_TOWER_CENTER_GZ;
	if (dx * dx + dz * dz < RESTORE_SPIRE_MIN_CORE_DIST_GRID * RESTORE_SPIRE_MIN_CORE_DIST_GRID) {
		return false;
	}
	return true;
}

/**
 * Deterministically assigns every city building a drop start/end time completing strictly
 * within `POWER_DOWN_DURATION` (10 seconds). Spires are no longer placed on buildings.
 */
export function generateBuildingCollapseSchedule(
	buildings: BuildingFootprint[],
	_initialPickupCount = DEFAULT_PICKUP_COUNT,
	seed = SEED_BUILDING_COLLAPSE
): BuildingCollapseEntry[] {
	const count = buildings.length;
	if (count === 0) return [];

	const rng = new SeededRandom(seed);
	const entries: BuildingCollapseEntry[] = new Array(count);

	for (let bIdx = 0; bIdx < count; bIdx++) {
		const b = buildings[bIdx];
		const dropDistance = b.dropDistance ?? b.height;
		const stagger = rng.next() * 2.0; // 0..2s stagger
		const startTime = stagger;
		const dropDuration = Math.max(1.0, POWER_DOWN_DURATION - 2.0); // 8.0s drop -> finishes at <= 10.0s
		const endTime = startTime + dropDuration;

		entries[bIdx] = {
			buildingIndex: bIdx,
			startTime,
			endTime,
			dropDuration,
			dropDistance,
			hasSpire: false,
			spireId: -1,
			spireGX: 0,
			spireGZ: 0,
			spireWorldX: 0.0,
			spireWorldZ: 0.0
		};
	}

	return entries;
}


