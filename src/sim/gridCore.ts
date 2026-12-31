/***********************************************************************************
Description: Authoritative (simulation-only) 2D Grid Intersection Bit-Matrix Core Mechanics.
Decouples movement quantization, turn/jump request queuing, jump spans, and collision
detection from any 3D/2D visual overlay. The WebGL client never imports this module;
it only renders the turn/jump/collision events the server broadcasts.
***********************************************************************************/

import {
	type BuildingFootprint,
	CARDINAL_DIR,
	type CollisionReason,
	DEFAULT_PICKUP_COUNT,
	DEFAULT_SPEEDPAD_COUNT,
	DEFAULT_SPEED_TIER,
	CENTERPIECE_RADIUS_GRID,
	isOffsetInsideCenterpiece,
	GRID_HALF_EXTENT,
	GRID_SIZE,
	GRID_SPACING,
	JUMP_LANDING_INTERVAL,
	MAX_QUEUED_TURNS,
	MAX_TRAIL_INTERSECTIONS,
	FLOOR_TRAIL_INTERSECTIONS,
	FLOOR_TRAIL_LENGTH,
	MAX_TRAIL_LENGTH,
	MIN_TRAIL_INTERSECTIONS,
	MIN_TRAIL_LENGTH,
	getTargetTrailLength,
	TRAIL_LENGTH_TRANSITION_RATE,
	TRAIL_SHRINK_MIN_RATE_PER_SEC,
	type ObstaclePlacement,
	PICKUP_HEIGHT,
	PICKUP_POINTS,
	SPEEDPAD_PICKUP_POINTS,
	NON_PLAYER_ADJUSTED_SPEED,
	BASED_POINTS_RATE,
	BASE_POINTS_RATE,
	calculateSpeedPoints,
	type PickupPlacement,
	POWER_TOWER_CENTER_GX,
	POWER_TOWER_CENTER_GZ,
	POWER_TOWER_RADIUS_GRID,
	POWER_TOWER_RADIUS_WORLD,
	POWER_TOWER_HEIGHT,
	REACTOR_HEIGHT,
	REACTOR_PHASE,
	SECOND_TIER_DIAMETER_GRID,
	SECOND_TIER_HEIGHT,
	SECOND_TIER_RADIUS_GRID,
	SECOND_TIER_RADIUS_WORLD,
	SWITCH_OFFSET_GRID,
	SWITCH_PLACEMENTS,
	RESTORE_SWITCH_PLACEMENTS,
	SWITCH_POINTS,
	type SwitchPlacement,
	type SwitchKeyState,
	SEED_BUILDING_PLACEMENT,
	SEED_OBSTACLE_PLACEMENT,
	SEED_PICKUP_PLACEMENT,
	SEED_SPEEDPAD_PLACEMENT,
	PLAYER_BOOST_MULTIPLIER,
	SPEEDPAD_BOOST_MULTIPLIER,
	SPEED_TIERS,
	SPEED_TIER_OPTIONS,
	type SpeedTierConfig,
	type VehicleSpeedTier,
	SeededRandom,
	type SpeedpadCorridor,
	type SpeedpadIntersectionTile,
	type SpeedpadIntersectionType,
	type SpeedpadType,
	GRID_SQUARES,
	OUTER_SQUARE_COUNT,
	PERIMETER_MINIGAMES,
	POWER_COLLECTORS,
	POWER_COLLECTOR_COUNT,
	POWER_COLLECTOR_RADIUS_GRID,
	SPIRES_PER_MINIGAME,
	type ShortWallCell,
	applyTurn,
	cardinalToDegrees,
	dirDeltaX,
	dirDeltaZ,
	generateCityBuildingFootprints,
	generateObstaclePlacements,
	generatePickupPlacements,
	generateShortWallCells,
	generateSpeedpadIntersectionTiles,
	generateSpeedpadPlacements,
	isGridInReactorNoTrailZone,
	jumpArchHeight,
	relativeTurnTo
} from '../shared/gridDefs.js';
import type { MinigameSpireState, PlayStyleWire, RestoreSpireState } from '../shared/protocol.js';

export {
	CARDINAL_DIR,
	type CollisionReason,
	DEFAULT_PICKUP_COUNT,
	DEFAULT_SPEEDPAD_COUNT,
	DEFAULT_SPEED_TIER,
	PLAYER_BOOST_MULTIPLIER,
	SPEEDPAD_BOOST_MULTIPLIER,
	SPEED_TIERS,
	SPEED_TIER_OPTIONS,
	type SpeedTierConfig,
	type VehicleSpeedTier,
	GRID_HALF_EXTENT,
	GRID_SIZE,
	GRID_SPACING,
	JUMP_LANDING_INTERVAL,
	MAX_TRAIL_INTERSECTIONS,
	FLOOR_TRAIL_INTERSECTIONS,
	FLOOR_TRAIL_LENGTH,
	MAX_TRAIL_LENGTH,
	MIN_TRAIL_INTERSECTIONS,
	MIN_TRAIL_LENGTH,
	getTargetTrailLength,
	TRAIL_LENGTH_TRANSITION_RATE,
	TRAIL_SHRINK_MIN_RATE_PER_SEC,
	type ObstaclePlacement,
	PICKUP_HEIGHT,
	PICKUP_POINTS,
	SPEEDPAD_PICKUP_POINTS,
	NON_PLAYER_ADJUSTED_SPEED,
	BASED_POINTS_RATE,
	BASE_POINTS_RATE,
	calculateSpeedPoints,
	type PickupPlacement,
	POWER_TOWER_CENTER_GX,
	POWER_TOWER_CENTER_GZ,
	POWER_TOWER_RADIUS_GRID,
	POWER_TOWER_RADIUS_WORLD,
	POWER_TOWER_HEIGHT,
	REACTOR_HEIGHT,
	REACTOR_PHASE,
	SECOND_TIER_DIAMETER_GRID,
	SECOND_TIER_HEIGHT,
	SECOND_TIER_RADIUS_GRID,
	SECOND_TIER_RADIUS_WORLD,
	SWITCH_OFFSET_GRID,
	SWITCH_PLACEMENTS,
	RESTORE_SWITCH_PLACEMENTS,
	SWITCH_POINTS,
	type SwitchPlacement,
	type SwitchKeyState,
	SEED_BUILDING_PLACEMENT,
	SEED_OBSTACLE_PLACEMENT,
	SEED_PICKUP_PLACEMENT,
	SEED_SPEEDPAD_PLACEMENT,
	type SpeedpadCorridor,
	type SpeedpadIntersectionTile,
	type SpeedpadIntersectionType,
	type SpeedpadType,
	dirDeltaX,
	dirDeltaZ,
	generateCityBuildingFootprints,
	generateObstaclePlacements,
	generatePickupPlacements,
	generateSpeedpadIntersectionTiles,
	generateSpeedpadPlacements
};

/**
 * 32-bit Intersection Bit-Flag Layout (`GridArena.matrix`: Uint32Array):
 *
 * Dynamic trail & edge connectivity (bits 0..13 — stored 1:1 in sparse snapshots):
 * - Bits 0..2   (0x00000007): Ground trail vehicle ID (0 = none, 1..4 = vehicle ID)
 * - Bits 3..5   (0x00000038): Airborne trail vehicle ID (0 = none, 1..4 = vehicle ID)
 * - Bits 6..9   (0x000003C0): Canonical East/South diagonal edge-ramp bits:
 *   - Bit 6     (0x00000040): East ramp connecting `(gx, gz)` ground <-> `(gx + 1, gz)` air
 *   - Bit 7     (0x00000080): East ramp connecting `(gx, gz)` air    <-> `(gx + 1, gz)` ground
 *   - Bit 8     (0x00000100): South ramp connecting `(gx, gz)` ground <-> `(gx, gz + 1)` air
 *   - Bit 9     (0x00000200): South ramp connecting `(gx, gz)` air    <-> `(gx, gz + 1)` ground
 * - Bits 10..13 (0x00003C00): Canonical East/South level-edge bits (ground-to-ground / air-to-air):
 *   - Bit 10    (0x00000400): East ground-to-ground edge `(gx, gz)` <-> `(gx + 1, gz)`
 *   - Bit 11    (0x00000800): East air-to-air edge `(gx, gz)` <-> `(gx + 1, gz)`
 *   - Bit 12    (0x00001000): South ground-to-ground edge `(gx, gz)` <-> `(gx, gz + 1)`
 *   - Bit 13    (0x00002000): South air-to-air edge `(gx, gz)` <-> `(gx, gz + 1)`
 *
 * Static arena obstacles, speedpads & pickups (bits 14..26):
 * - Bit 14      (0x00004000): Low / jumpable obstacle (blocks ground vehicles; cleared when jumping)
 * - Bit 15      (0x00008000): Tall obstacle — building or outer arena wall (blocks ground & air)
 * - Bit 16      (0x00010000): Center Power Tower floor footprint (blocks ground & air)
 * - Bit 17      (0x00020000): Speedpad East edge bit (boosts RIGHT / +X)
 * - Bit 18      (0x00040000): Speedpad South edge bit (boosts DOWN / +Z)
 * - Bit 19      (0x00080000): Point-pickup object (non-colliding)
 * - Bit 20      (0x00100000): Second tier removable wall bit
 * - Bit 21      (0x00200000): FREE (unassigned)
 * - Bits 22..24 (0x01C00000): Active switch owner vehicle ID (0 = no switch, 1..4 = owner ID)
 * - Bit 25      (0x02000000): Speedpad West edge bit (boosts LEFT / -X)
 * - Bit 26      (0x04000000): Speedpad North edge bit (boosts UP / -Z)
 * - Bit 27      (0x08000000): Procedural short non-jumpable wall tag (paired with OBSTACLE_TALL_BIT)
 * - Bit 28      (0x10000000): FREE (unassigned)
 * - Bits 29..31 (0xE0000000): Active mini-game / restore spire owner vehicle ID (0 = none, 1..4 = owner ID; non-owners crash)
 */
export const GROUND_VEHICLE_MASK = 0x00000007;
export const GROUND_VEHICLE_SHIFT = 0;

export const AIR_VEHICLE_MASK = 0x00000038;
export const AIR_VEHICLE_SHIFT = 3;

export const RAMP_SHIFT = 6;
export const RAMP_EAST_GND_TO_AIR = 0x00000040;
export const RAMP_EAST_AIR_TO_GND = 0x00000080;
export const RAMP_SOUTH_GND_TO_AIR = 0x00000100;
export const RAMP_SOUTH_AIR_TO_GND = 0x00000200;
export const RAMP_BITS_MASK = 0x000003c0;

export const EDGE_LEVEL_SHIFT = 10;
export const EDGE_EAST_GND = 0x00000400;
export const EDGE_EAST_AIR = 0x00000800;
export const EDGE_SOUTH_GND = 0x00001000;
export const EDGE_SOUTH_AIR = 0x00002000;
export const EDGE_LEVEL_BITS_MASK = 0x00003c00;

export const OBSTACLE_LOW_BIT = 0x00004000;
export const OBSTACLE_TALL_BIT = 0x00008000;
export const POWER_TOWER_BIT = 0x00010000;
export const SPEEDPAD_E_BIT = 0x00020000;
export const SPEEDPAD_S_BIT = 0x00040000;
export const SPEEDPAD_W_BIT = 0x02000000;
export const SPEEDPAD_N_BIT = 0x04000000;
export const SPEEDPAD_X_BIT = SPEEDPAD_E_BIT | SPEEDPAD_W_BIT;
export const SPEEDPAD_Z_BIT = SPEEDPAD_N_BIT | SPEEDPAD_S_BIT;
export const SPEEDPAD_MASK = SPEEDPAD_N_BIT | SPEEDPAD_E_BIT | SPEEDPAD_S_BIT | SPEEDPAD_W_BIT;
const PAD_DIR_BITS = [SPEEDPAD_S_BIT, SPEEDPAD_E_BIT, SPEEDPAD_N_BIT, SPEEDPAD_W_BIT] as const;
export const PICKUP_BIT = 0x00080000;
export const REMOVABLE_WALL_BIT = 0x00100000;
// Bit 21 (0x00200000) is FREE
export const SWITCH_OWNER_MASK = 0x01c00000;
export const SWITCH_OWNER_SHIFT = 22;
export const SHORT_WALL_BIT = 0x08000000;
// Bit 28 (0x10000000) is FREE
export const MINIGAME_SPIRE_OWNER_MASK = 0xe0000000;
export const MINIGAME_SPIRE_OWNER_SHIFT = 29;

/** Ground + air trail vehicle bits + edge ramp/level bits stored in sparse rewind snapshots (bits 0..13). */
export const TRAIL_BITS_MASK =
	GROUND_VEHICLE_MASK | AIR_VEHICLE_MASK | RAMP_BITS_MASK | EDGE_LEVEL_BITS_MASK;
/** Bit shift for the cell index in packed sparse trail snapshot entries (bits 0..13 trail/edge bits, bits 14..29 cell index). */
export const TRAIL_SNAPSHOT_SHIFT = 14;

export interface ClaimedSegment {
	fromGX: number;
	fromGZ: number;
	fromAirborne: boolean;
	toGX: number;
	toGZ: number;
	toAirborne: boolean;
}

export interface ActiveTrailSegment extends ClaimedSegment {
	/** Odometer distance at the start of this 5-unit grid segment (fromGX, fromGZ). */
	startDist: number;
}

export interface GridIntersectionEvent {
	gx: number;
	gz: number;
	worldX: number;
	worldZ: number;
	/** Pre-wrap, pre-strafe world coordinates at intersection arrival (where the previous trail segment ended). */
	arriveWorldX?: number;
	arriveWorldZ?: number;
	/** Pre-strafe world coordinates when a lateral speedpad strafe occurs at this intersection. */
	preStrafeWorldX?: number;
	preStrafeWorldZ?: number;
	/** Vehicle odometer (total distance driven since spawn) at this intersection. */
	dist: number;
	landed: boolean;
	turnDir: number; // 0 = straight, 1 = left (+90 deg), -1 = right (-90 deg)
	strafeDir?: number; // 0 = none, 1 = strafe left, -1 = strafe right
	newCardinalDir: CARDINAL_DIR;
	jumped: boolean;
	cpuJumped?: boolean;
	collided: boolean;
	wrapped?: boolean;
	collisionReason: CollisionReason;
	/** Non-zero vehicleId of an airborne trail directly overhead when arriving grounded at `(gx, gz)` (sampled before trimming the outgoing tail). */
	underAirVehicleId?: number;
}

/** A single turn / strafe / jump request sent by a client. */
export interface DriveRequest {
	/** Relative turn: 1 = left, -1 = right, 0 = none. Ignored when targetDir is set. */
	turnDir: number;
	/** Absolute target heading (overhead camera controls), or null. */
	targetDir: CARDINAL_DIR | null;
	jump: boolean;
	/** True when the strafe modifier key is held (teleports 1 intersection left/right on speedpads). */
	strafe?: boolean;
	/** True when holding Down / Left Trigger to reduce base speed by 50%. */
	slowdown?: boolean;
	/** True when holding Up / Right Trigger to increase base speed by 50%. */
	speedup?: boolean;
}

export interface GridVehicleStateSnapshot {
	gx: number;
	gz: number;
	cardinalDir: CARDINAL_DIR;
	segmentProgress: number;
	speed: number;
	odometer: number;
	airborne: boolean;
	jumpStep: number;
	jumpLaunchDist: number;
	turnQueue: number[];
	pendingJump: boolean;
	reqTurnCount: number;
	reqJumpCount: number;
	segmentClaimed: boolean;
	collided: boolean;
	collisionReason: CollisionReason;
	collidedWithVehicleId: number;
	collidedAtGX: number;
	collidedAtGZ: number;
	speedpadBoosted?: boolean;
	trailLengthLimit?: number;
	cpuJumped?: boolean;
}



export interface SafeSpawnPoint {
	gx: number;
	gz: number;
	worldX: number;
	worldZ: number;
	dir: CARDINAL_DIR;
}

export interface ActiveVehiclePos {
	x: number;
	z: number;
}

interface SafeSpawnCandidate {
	gx: number;
	gz: number;
	worldX: number;
	worldZ: number;
	dir: CARDINAL_DIR;
	minDistSq: number;
}

/**
 * Selects a safe spawn intersection with a clear straight runway of at least
 * `minRunwayIntersections` ahead and lateral clearance from buildings/trails.
 */
export function findSafeSpawn(
	arena: GridArena,
	activePositions: ActiveVehiclePos[],
	minRunwayIntersections = 26
): SafeSpawnPoint {
	// 1. Prioritize 4 spawn locations around the Center Power Tower, looking away from
	// the tower towards the center lane of each corresponding 3-lane Grand Avenue speedpad.
	const towerSpawnDist = 13; // 13 grid intersections away from center of power tower (65m world distance)
	const powerTowerSpawns: Array<{
		gx: number;
		gz: number;
		dir: CARDINAL_DIR;
	}> = [
		// North: looking UP (-Z) away from tower towards center of North Grand Avenue (gx=100)
		{
			gx: POWER_TOWER_CENTER_GX,
			gz: POWER_TOWER_CENTER_GZ - towerSpawnDist,
			dir: CARDINAL_DIR.UP
		},
		// South: looking DOWN (+Z) away from tower towards center of South Grand Avenue (gx=100)
		{
			gx: POWER_TOWER_CENTER_GX,
			gz: POWER_TOWER_CENTER_GZ + towerSpawnDist,
			dir: CARDINAL_DIR.DOWN
		},
		// West: looking LEFT (-X) away from tower towards center of West Grand Avenue (gz=100)
		{
			gx: POWER_TOWER_CENTER_GX - towerSpawnDist,
			gz: POWER_TOWER_CENTER_GZ,
			dir: CARDINAL_DIR.LEFT
		},
		// East: looking RIGHT (+X) away from tower towards center of East Grand Avenue (gz=100)
		{
			gx: POWER_TOWER_CENTER_GX + towerSpawnDist,
			gz: POWER_TOWER_CENTER_GZ,
			dir: CARDINAL_DIR.RIGHT
		}
	];

	const clearTowerCandidates: SafeSpawnCandidate[] = [];

	for (let i = 0; i < powerTowerSpawns.length; i++) {
		const pts = powerTowerSpawns[i];
		const wx = arena.gridToWorldX(pts.gx);
		const wz = arena.gridToWorldZ(pts.gz);

		// Collision check at spawn point itself
		if (arena.evaluateCollision(pts.gx, pts.gz, false) !== 'None') continue;

		// Distance check to active vehicles
		let minDistSq = 1e12;
		for (let v = 0; v < activePositions.length; v++) {
			const dx = wx - activePositions[v].x;
			const dz = wz - activePositions[v].z;
			const dSq = dx * dx + dz * dz;
			if (dSq < minDistSq) minDistSq = dSq;
		}
		if (activePositions.length > 0 && minDistSq < 25 * 25) {
			continue;
		}

		// Check straight runway ahead (minRunwayIntersections): trails are interference, magnetic obstacles are fine
		const dx = dirDeltaX(pts.dir);
		const dz = dirDeltaZ(pts.dir);
		const perpX = dz;
		const perpZ = -dx;

		let clearAhead = true;
		for (let step = 1; step <= minRunwayIntersections; step++) {
			const tx = pts.gx + dx * step;
			const tz = pts.gz + dz * step;
			const col = arena.evaluateCollision(tx, tz, false);
			if (col === 'Trail' || col === 'Building' || col === 'Wall' || col === 'PowerTower') {
				clearAhead = false;
				break;
			}
			// Lateral clearance from trails for initial steps in court
			if (step <= 4) {
				const l1 = arena.evaluateCollision(tx + perpX, tz + perpZ, false);
				const l2 = arena.evaluateCollision(tx - perpX, tz - perpZ, false);
				if (l1 === 'Trail' || l2 === 'Trail') {
					clearAhead = false;
					break;
				}
			}
		}

		if (clearAhead) {
			clearTowerCandidates.push({
				gx: pts.gx,
				gz: pts.gz,
				worldX: wx,
				worldZ: wz,
				dir: pts.dir,
				minDistSq
			});
		}
	}

	if (clearTowerCandidates.length > 0) {
		if (activePositions.length === 0) {
			const pick = clearTowerCandidates[Math.floor(Math.random() * clearTowerCandidates.length)];
			return {
				gx: pick.gx,
				gz: pick.gz,
				worldX: pick.worldX,
				worldZ: pick.worldZ,
				dir: pick.dir
			};
		}
		// When vehicles are active, pick the clear tower spawn furthest from active vehicles
		clearTowerCandidates.sort((a, b) => b.minDistSq - a.minDistSq);
		const pick = clearTowerCandidates[0];
		return {
			gx: pick.gx,
			gz: pick.gz,
			worldX: pick.worldX,
			worldZ: pick.worldZ,
			dir: pick.dir
		};
	}

	const candidates: SafeSpawnCandidate[] = [];

	const dirs: CARDINAL_DIR[] = [
		CARDINAL_DIR.DOWN,
		CARDINAL_DIR.UP,
		CARDINAL_DIR.RIGHT,
		CARDINAL_DIR.LEFT
	];

	const collectCandidates = (
		gridStep: number,
		runwaySteps: number,
		lateralSteps: number,
		inwardOnly: boolean
	): void => {
		for (let gx = 60; gx <= 140; gx += gridStep) {
			for (let gz = 60; gz <= 140; gz += gridStep) {
				const wx = arena.gridToWorldX(gx);
				const wz = arena.gridToWorldZ(gz);

				// Never spawn inside or immediately adjacent to the Center Power Tower / Second Tier at (0, 0)
				const towerClearR = (arena.secondTierActive ? SECOND_TIER_RADIUS_WORLD : POWER_TOWER_RADIUS_WORLD) + 10;
				if (wx * wx + wz * wz <= towerClearR * towerClearR) {
					continue;
				}

				const inCentralArena = Math.abs(wx) <= 70 && Math.abs(wz) <= 70;
				const onGrandAvenue = Math.abs(wx) <= 15 || Math.abs(wz) <= 15;
				if (!inCentralArena && !onGrandAvenue) continue;

				if (arena.evaluateCollision(gx, gz, false) !== 'None') continue;

				let minDistSq = 1e12;
				for (let i = 0; i < activePositions.length; i++) {
					const dx = wx - activePositions[i].x;
					const dz = wz - activePositions[i].z;
					const dSq = dx * dx + dz * dz;
					if (dSq < minDistSq) {
						minDistSq = dSq;
					}
				}

				// Avoid spawning within 25 units of an active vehicle if possible
				if (activePositions.length > 0 && minDistSq < 25 * 25) {
					continue;
				}

				for (let dIdx = 0; dIdx < dirs.length; dIdx++) {
					const dir = dirs[dIdx];
					const dx = dirDeltaX(dir);
					const dz = dirDeltaZ(dir);

					// Orient spawns inward toward the arena center so players have maximum runway and converge
					if (inwardOnly) {
						if (dz > 0 && wz > -10) continue;
						if (dz < 0 && wz < 10) continue;
						if (dx > 0 && wx > -10) continue;
						if (dx < 0 && wx < 10) continue;
					}

					const perpX = dz;
					const perpZ = -dx;

					let clear = true;
					// Check 2 intersections behind and runwaySteps ahead
					for (let step = -2; step <= runwaySteps; step++) {
						const tx = gx + dx * step;
						const tz = gz + dz * step;
						if (arena.evaluateCollision(tx, tz, false) !== 'None') {
							clear = false;
							break;
						}
						// Also ensure lateral clearance of +/- 1 grid unit for the first lateralSteps steps
						if (step >= 0 && step <= lateralSteps) {
							if (
								arena.evaluateCollision(tx + perpX, tz + perpZ, false) !== 'None' ||
								arena.evaluateCollision(tx - perpX, tz - perpZ, false) !== 'None'
							) {
								clear = false;
								break;
							}
						}
					}

					if (clear) {
						candidates.push({
							gx,
							gz,
							worldX: wx,
							worldZ: wz,
							dir,
							minDistSq
						});
					}
				}
			}
		}
	};

	collectCandidates(4, minRunwayIntersections, 12, true);
	if (candidates.length === 0) {
		collectCandidates(2, 12, 4, true);
	}
	if (candidates.length === 0) {
		collectCandidates(2, 6, 1, false);
	}

	if (candidates.length === 0) {
		return {
			gx: 88,
			gz: 88,
			worldX: arena.gridToWorldX(88),
			worldZ: arena.gridToWorldZ(88),
			dir: CARDINAL_DIR.DOWN
		};
	}

	// Prefer candidates in the central arena first so players converge quickly for head-to-head action
	const central = candidates.filter(
		(c) => Math.abs(c.worldX) <= 75 && Math.abs(c.worldZ) <= 75
	);
	const pool = central.length > 0 ? central : candidates;

	if (activePositions.length === 0) {
		const pick = pool[Math.floor(Math.random() * pool.length)];
		return {
			gx: pick.gx,
			gz: pick.gz,
			worldX: pick.worldX,
			worldZ: pick.worldZ,
			dir: pick.dir
		};
	}

	pool.sort((a, b) => b.minDistSq - a.minDistSq);
	const topCount = Math.max(1, Math.min(16, Math.floor(pool.length * 0.35)));
	const pick = pool[Math.floor(Math.random() * topCount)];
	return {
		gx: pick.gx,
		gz: pick.gz,
		worldX: pick.worldX,
		worldZ: pick.worldZ,
		dir: pick.dir
	};
}

/**
 * 2D Intersection Bit-Flag Matrix representing the entire play area.
 */
export class GridArena {
	public readonly size: number = GRID_SIZE;
	public readonly halfExtent: number = GRID_HALF_EXTENT;
	public readonly spacing: number = GRID_SPACING;
	public readonly matrix: Uint32Array;
	public secondTierActive = false;
	public cylindricalWrap = true;
	/** Reusable scan buffer for captureTrailSnapshot (avoids per-tick allocation). */
	private readonly trailScratch: Uint32Array;

	constructor() {
		this.matrix = new Uint32Array(this.size * this.size);
		this.trailScratch = new Uint32Array(this.size * this.size);
		this.initPerimeterWalls();
	}

	public worldToGridX(worldX: number): number {
		return Math.round(worldX / this.spacing) + this.halfExtent;
	}

	public worldToGridZ(worldZ: number): number {
		return Math.round(worldZ / this.spacing) + this.halfExtent;
	}

	public gridToWorldX(gx: number): number {
		return (gx - this.halfExtent) * this.spacing;
	}

	public gridToWorldZ(gz: number): number {
		return (gz - this.halfExtent) * this.spacing;
	}

	public inBounds(gx: number, gz: number): boolean {
		return gx >= 0 && gx < this.size && gz >= 0 && gz < this.size;
	}

	public isPerimeter(gx: number, gz: number): boolean {
		if (gx <= 0 || gx >= this.size - 1) return true;
		return !this.cylindricalWrap && (gz <= 0 || gz >= this.size - 1);
	}

	public getIndex(gx: number, gz: number): number {
		return gz * this.size + gx;
	}

	public getFlags(gx: number, gz: number): number {
		if (!this.inBounds(gx, gz)) {
			return OBSTACLE_TALL_BIT;
		}
		return this.matrix[this.getIndex(gx, gz)];
	}

	public cloneMatrix(): Uint32Array {
		return new Uint32Array(this.matrix);
	}

	public restoreMatrix(m: Uint32Array): void {
		this.matrix.set(m);
	}

	public initPerimeterWalls(): void {
		const n = this.size;
		for (let i = 0; i < n; i++) {
			this.matrix[this.getIndex(0, i)] |= OBSTACLE_TALL_BIT;
			this.matrix[this.getIndex(n - 1, i)] |= OBSTACLE_TALL_BIT;
			if (!this.cylindricalWrap) {
				this.matrix[this.getIndex(i, 0)] |= OBSTACLE_TALL_BIT;
				this.matrix[this.getIndex(i, n - 1)] |= OBSTACLE_TALL_BIT;
			}
		}
	}

	public enableCylindricalWrap(): void {
		this.cylindricalWrap = true;
		const n = this.size;
		for (let i = 0; i < n; i++) {
			this.matrix[this.getIndex(i, 0)] &= ~OBSTACLE_TALL_BIT;
			this.matrix[this.getIndex(i, n - 1)] &= ~OBSTACLE_TALL_BIT;
		}
		this.initPerimeterWalls();
	}

	public disableCylindricalWrap(): void {
		this.cylindricalWrap = false;
		this.initPerimeterWalls();
	}

	/**
	 * Sets or clears OBSTACLE_TALL_BIT on a single building's footprint (preserving POWER_TOWER_BIT).
	 */
	public setBuildingFootprint(b: BuildingFootprint, solid: boolean): void {
		const minGX = Math.max(0, this.worldToGridX(b.minX));
		const maxGX = Math.min(this.size - 1, this.worldToGridX(b.maxX));
		const minGZ = Math.max(0, this.worldToGridZ(b.minZ));
		const maxGZ = Math.min(this.size - 1, this.worldToGridZ(b.maxZ));

		const applyCell = (gx: number, gz: number): void => {
			const idx = this.getIndex(gx, gz);
			if ((this.matrix[idx] & POWER_TOWER_BIT) !== 0) return;
			if (solid) {
				this.matrix[idx] |= OBSTACLE_TALL_BIT;
			} else {
				this.matrix[idx] &= ~OBSTACLE_TALL_BIT;
			}
		};

		if (b.type === 'lshape' && b.rects && b.rects.length > 0) {
			for (let r = 0; r < b.rects.length; r++) {
				const rect = b.rects[r];
				const rMinGX = Math.max(0, this.worldToGridX(rect.minX));
				const rMaxGX = Math.min(this.size - 1, this.worldToGridX(rect.maxX));
				const rMinGZ = Math.max(0, this.worldToGridZ(rect.minZ));
				const rMaxGZ = Math.min(this.size - 1, this.worldToGridZ(rect.maxZ));
				for (let gz = rMinGZ; gz <= rMaxGZ; gz++) {
					for (let gx = rMinGX; gx <= rMaxGX; gx++) {
						applyCell(gx, gz);
					}
				}
			}
		} else if (b.type === 'box') {
			for (let gz = minGZ; gz <= maxGZ; gz++) {
				for (let gx = minGX; gx <= maxGX; gx++) {
					applyCell(gx, gz);
				}
			}
		} else {
			const cx = b.centerX ?? (b.minX + b.maxX) * 0.5;
			const cz = b.centerZ ?? (b.minZ + b.maxZ) * 0.5;
			const r = b.radius ?? (b.maxX - b.minX) * 0.5;
			const rSq = r * r + 1e-3;
			for (let gz = minGZ; gz <= maxGZ; gz++) {
				const wz = this.gridToWorldZ(gz);
				for (let gx = minGX; gx <= maxGX; gx++) {
					const wx = this.gridToWorldX(gx);
					const dx = wx - cx;
					const dz = wz - cz;
					if (dx * dx + dz * dz <= rSq) {
						applyCell(gx, gz);
					}
				}
			}
		}
	}

	/**
	 * Rasterizes building footprints onto the 2D intersection bit-flag matrix.
	 */
	public rasterizeBuildings(buildings: BuildingFootprint[]): void {
		// Clear existing obstacle bits first, then restore East/West (and bounded N/S) perimeter walls
		for (let i = 0; i < this.matrix.length; i++) {
			this.matrix[i] &= ~(
				OBSTACLE_LOW_BIT |
				OBSTACLE_TALL_BIT |
				POWER_TOWER_BIT |
				REMOVABLE_WALL_BIT |
				SWITCH_OWNER_MASK |
				SHORT_WALL_BIT |
				MINIGAME_SPIRE_OWNER_MASK
			);
		}
		this.secondTierActive = false;
		this.initPerimeterWalls();

		for (let i = 0; i < buildings.length; i++) {
			this.setBuildingFootprint(buildings[i], true);
		}
		this.rasterizeCenterpieces(true);
	}

	/** Makes the octagonal sculptures in the middle of the outer squares (or of just one square) solid, or removes them. */
	public rasterizeCenterpieces(active: boolean, squareIndex?: number): void {
		const r = CENTERPIECE_RADIUS_GRID;
		for (const sq of GRID_SQUARES) {
			if (!sq.isOuter || (squareIndex !== undefined && sq.index !== squareIndex)) continue;
			for (let dz = -r; dz <= r; dz++) {
				for (let dx = -r; dx <= r; dx++) {
					if (!isOffsetInsideCenterpiece(dx, dz)) continue;
					const idx = this.getIndex(sq.centerGX + dx, sq.centerGZ + dz);
					if (active) this.matrix[idx] |= OBSTACLE_TALL_BIT;
					else this.matrix[idx] &= ~OBSTACLE_TALL_BIT;
				}
			}
		}
	}

	/**
	 * Sets or clears OBSTACLE_TALL_BIT for all buildings belonging to `squareIndex` (0..12).
	 */
	public setSquareBuildingsActive(buildings: readonly BuildingFootprint[], squareIndex: number, active: boolean): void {
		for (let i = 0; i < buildings.length; i++) {
			if (buildings[i].squareIndex === squareIndex) {
				this.setBuildingFootprint(buildings[i], active);
			}
		}
		this.rasterizeCenterpieces(active, squareIndex);
	}

	/**
	 * Sets or clears SHORT_WALL_BIT | OBSTACLE_TALL_BIT for procedural short non-jumpable walls
	 * (optionally filtered to a single outer square 0..11).
	 */
	public rasterizeShortWalls(shortWalls: readonly ShortWallCell[], active = true, squareIndex?: number): void {
		for (let i = 0; i < shortWalls.length; i++) {
			const w = shortWalls[i];
			if (squareIndex !== undefined && w.squareIndex !== squareIndex) continue;
			if (!this.inBounds(w.gx, w.gz)) continue;
			const idx = this.getIndex(w.gx, w.gz);
			if (active) {
				this.matrix[idx] |= SHORT_WALL_BIT | OBSTACLE_TALL_BIT;
			} else {
				this.matrix[idx] &= ~(SHORT_WALL_BIT | OBSTACLE_TALL_BIT);
			}
		}
	}

	/**
	 * Sets or clears POWER_TOWER_BIT | OBSTACLE_TALL_BIT for inner-square Power Collector
	 * `collectorIndex` (0=NE, 1=SE, 2=SW, 3=NW, or all 4 when `collectorIndex === undefined`).
	 */
	public rasterizePowerCollectors(active = true, collectorIndex?: number): void {
		const r = POWER_COLLECTOR_RADIUS_GRID;
		const rSq = r * r;
		const startIdx = collectorIndex !== undefined ? collectorIndex : 0;
		const endIdx = collectorIndex !== undefined ? collectorIndex : POWER_COLLECTOR_COUNT - 1;
		for (let c = startIdx; c <= endIdx; c++) {
			if (c < 0 || c >= POWER_COLLECTORS.length) continue;
			const col = POWER_COLLECTORS[c];
			for (let gz = col.gz - r; gz <= col.gz + r; gz++) {
				for (let gx = col.gx - r; gx <= col.gx + r; gx++) {
					const dx = gx - col.gx;
					const dz = gz - col.gz;
					if (dx * dx + dz * dz <= rSq && this.inBounds(gx, gz)) {
						const idx = this.getIndex(gx, gz);
						if (active) {
							this.matrix[idx] |= POWER_TOWER_BIT | OBSTACLE_TALL_BIT;
						} else {
							this.matrix[idx] &= ~(POWER_TOWER_BIT | OBSTACLE_TALL_BIT);
						}
					}
				}
			}
		}
	}

	/** Clears all active mini-game / restore spire owner bits across the arena. */
	public clearMinigameSpires(): void {
		const mask = ~MINIGAME_SPIRE_OWNER_MASK;
		for (let i = 0, len = this.matrix.length; i < len; i++) {
			this.matrix[i] &= mask;
		}
	}

	/** Writes active unclaimed mini-game colored spire owner IDs for `round` (0..3) at each slot's current stage (0..2). */
	public rasterizeMinigameSpires(round: number, spires: readonly MinigameSpireState[]): void {
		this.clearMinigameSpires();
		const spec = PERIMETER_MINIGAMES[round];
		if (!spec) return;
		for (let i = 0; i < spires.length && i < 4; i++) {
			const s = spires[i];
			if (!s || s.ownerId <= 0 || s.claimed || s.stage < 0 || s.stage >= SPIRES_PER_MINIGAME) continue;
			const stageSpires = spec.spiresByStage[s.stage];
			if (!stageSpires) continue;
			const pos = stageSpires[i];
			if (!pos || !this.inBounds(pos.gx, pos.gz)) continue;
			const idx = this.getIndex(pos.gx, pos.gz);
			this.matrix[idx] =
				(this.matrix[idx] & ~MINIGAME_SPIRE_OWNER_MASK) |
				((s.ownerId & 0x07) << MINIGAME_SPIRE_OWNER_SHIFT);
		}
	}

	/** Writes a single active colored spire owner ID at `(gx, gz)`. */
	public setMinigameSpireAt(gx: number, gz: number, ownerId: number): void {
		if (!this.inBounds(gx, gz) || ownerId <= 0) return;
		const idx = this.getIndex(gx, gz);
		this.matrix[idx] =
			(this.matrix[idx] & ~MINIGAME_SPIRE_OWNER_MASK) |
			((ownerId & 0x07) << MINIGAME_SPIRE_OWNER_SHIFT);
	}

	/** Writes active uncollected colored center spires (up to 16) for the final restore phase. */
	public rasterizeRestoreSpires(spires: readonly RestoreSpireState[]): void {
		this.clearMinigameSpires();
		for (let i = 0; i < spires.length; i++) {
			const s = spires[i];
			if (!s || s.ownerId <= 0 || s.collected) continue;
			this.setMinigameSpireAt(s.gx, s.gz, s.ownerId);
		}
	}

	public hasMinigameSpire(gx: number, gz: number): boolean {
		return this.inBounds(gx, gz) && (this.getFlags(gx, gz) & MINIGAME_SPIRE_OWNER_MASK) !== 0;
	}

	public getMinigameSpireOwnerId(gx: number, gz: number): number {
		if (!this.inBounds(gx, gz)) return 0;
		return (this.getFlags(gx, gz) & MINIGAME_SPIRE_OWNER_MASK) >>> MINIGAME_SPIRE_OWNER_SHIFT;
	}

	public clearMinigameSpireAt(gx: number, gz: number): void {
		if (!this.inBounds(gx, gz)) return;
		this.matrix[this.getIndex(gx, gz)] &= ~MINIGAME_SPIRE_OWNER_MASK;
	}

	/**
	 * Sets the low jumpable obstacle bit (OBSTACLE_LOW_BIT) at the specified intersections.
	 */
	public rasterizeObstacles(obstacles: ObstaclePlacement[]): void {
		for (let i = 0; i < obstacles.length; i++) {
			const obs = obstacles[i];
			if (this.inBounds(obs.gx, obs.gz)) {
				this.matrix[this.getIndex(obs.gx, obs.gz)] |= OBSTACLE_LOW_BIT;
			}
		}
	}

	public hasObstacle(gx: number, gz: number): boolean {
		return this.inBounds(gx, gz) && (this.getFlags(gx, gz) & OBSTACLE_LOW_BIT) !== 0;
	}

	public setObstacleBit(gx: number, gz: number): void {
		if (!this.inBounds(gx, gz)) return;
		this.matrix[this.getIndex(gx, gz)] |= OBSTACLE_LOW_BIT;
	}

	public clearObstacleBit(gx: number, gz: number): void {
		if (!this.inBounds(gx, gz)) return;
		this.matrix[this.getIndex(gx, gz)] &= ~OBSTACLE_LOW_BIT;
	}

	public hasTallObstacle(gx: number, gz: number): boolean {
		return this.inBounds(gx, gz) && (this.getFlags(gx, gz) & (OBSTACLE_TALL_BIT | POWER_TOWER_BIT)) !== 0;
	}

	public hasAnyTrail(gx: number, gz: number): boolean {
		if (!this.inBounds(gx, gz)) return false;
		return (this.getFlags(gx, gz) & (GROUND_VEHICLE_MASK | AIR_VEHICLE_MASK)) !== 0;
	}

	public hasAnyTrailEastEdge(gx: number, gz: number): boolean {
		if (!this.inBounds(gx, gz)) return false;
		return (
			(this.getFlags(gx, gz) &
				(EDGE_EAST_GND | EDGE_EAST_AIR | RAMP_EAST_GND_TO_AIR | RAMP_EAST_AIR_TO_GND)) !==
			0
		);
	}

	public hasAnyTrailSouthEdge(gx: number, gz: number): boolean {
		if (!this.inBounds(gx, gz)) return false;
		return (
			(this.getFlags(gx, gz) &
				(EDGE_SOUTH_GND | EDGE_SOUTH_AIR | RAMP_SOUTH_GND_TO_AIR | RAMP_SOUTH_AIR_TO_GND)) !==
			0
		);
	}

	public hasTrailEdgeBetween(ax: number, az: number, bx: number, bz: number): boolean {
		const dx = bx - ax;
		const dz = bz - az;
		if (dx === 1 && dz === 0) return this.hasAnyTrailEastEdge(ax, az);
		if (dx === -1 && dz === 0) return this.hasAnyTrailEastEdge(bx, bz);
		if (dx === 0 && dz === 1) return this.hasAnyTrailSouthEdge(ax, az);
		if (dx === 0 && dz === -1) return this.hasAnyTrailSouthEdge(bx, bz);
		return false;
	}

	/**
	 * Clears OBSTACLE_LOW_BIT across the arena so low obstacle pads become inactive/passable.
	 */
	public clearObstacles(): void {
		for (let i = 0; i < this.matrix.length; i++) {
			this.matrix[i] &= ~OBSTACLE_LOW_BIT;
		}
	}

	/**
	 * Sets the point-pickup bit (PICKUP_BIT) at the specified intersections.
	 * Clears any existing PICKUP_BIT flags first so respawning resets all pickups cleanly.
	 */
	public rasterizePickups(pickups: PickupPlacement[]): void {
		for (let i = 0; i < this.matrix.length; i++) {
			this.matrix[i] &= ~PICKUP_BIT;
		}
		for (let i = 0; i < pickups.length; i++) {
			const p = pickups[i];
			if (this.inBounds(p.gx, p.gz)) {
				this.matrix[this.getIndex(p.gx, p.gz)] |= PICKUP_BIT;
			}
		}
	}

	public hasPickup(gx: number, gz: number): boolean {
		return this.inBounds(gx, gz) && (this.getFlags(gx, gz) & PICKUP_BIT) !== 0;
	}

	public clearPickup(gx: number, gz: number): void {
		if (!this.inBounds(gx, gz)) return;
		this.matrix[this.getIndex(gx, gz)] &= ~PICKUP_BIT;
	}

	/**
	 * Sets the center power tower footprint bit (POWER_TOWER_BIT) and tall obstacle bit
	 * across the 6-grid-block diameter circular footprint centered at world location (0, 0, 0) / grid (100, 100).
	 */
	public rasterizePowerTower(): void {
		const centerGX = POWER_TOWER_CENTER_GX;
		const centerGZ = POWER_TOWER_CENTER_GZ;
		const r = POWER_TOWER_RADIUS_GRID;
		const rSq = r * r;
		for (let gz = centerGZ - r; gz <= centerGZ + r; gz++) {
			for (let gx = centerGX - r; gx <= centerGX + r; gx++) {
				const dx = gx - centerGX;
				const dz = gz - centerGZ;
				if (dx * dx + dz * dz <= rSq && this.inBounds(gx, gz)) {
					this.matrix[this.getIndex(gx, gz)] |= POWER_TOWER_BIT | OBSTACLE_TALL_BIT;
				}
			}
		}
	}

	public hasPowerTower(gx: number, gz: number): boolean {
		return this.inBounds(gx, gz) && (this.getFlags(gx, gz) & POWER_TOWER_BIT) !== 0;
	}

	public setPickupBit(gx: number, gz: number): void {
		if (!this.inBounds(gx, gz)) return;
		this.matrix[this.getIndex(gx, gz)] |= PICKUP_BIT;
	}

	/**
	 * Clears OBSTACLE_TALL_BIT on a single building's footprint after it finishes sinking into the floor.
	 */
	public clearBuildingFootprint(b: BuildingFootprint): void {
		this.setBuildingFootprint(b, false);
	}

	/**
	 * Rasterizes the circular second tier around the Center Power Tower
	 * (diameter = tower diameter + 8 intersections = 14 intersections, radius = 7).
	 */
	public rasterizeSecondTier(): void {
		const centerGX = POWER_TOWER_CENTER_GX;
		const centerGZ = POWER_TOWER_CENTER_GZ;
		const r = SECOND_TIER_RADIUS_GRID;
		const rSq = r * r;
		for (let gz = centerGZ - r; gz <= centerGZ + r; gz++) {
			for (let gx = centerGX - r; gx <= centerGX + r; gx++) {
				const dx = gx - centerGX;
				const dz = gz - centerGZ;
				if (dx * dx + dz * dz <= rSq && this.inBounds(gx, gz)) {
					const idx = this.getIndex(gx, gz);
					if ((this.matrix[idx] & POWER_TOWER_BIT) === 0) {
						this.matrix[idx] |= OBSTACLE_TALL_BIT | REMOVABLE_WALL_BIT;
					}
				}
			}
		}
		this.secondTierActive = true;
	}

	/**
	 * Clears OBSTACLE_TALL_BIT on all REMOVABLE_WALL_BIT cells once the second tier lowers to floor level.
	 */
	public removeSecondTierWalls(): void {
		for (let i = 0; i < this.matrix.length; i++) {
			if ((this.matrix[i] & REMOVABLE_WALL_BIT) !== 0) {
				this.matrix[i] &= ~OBSTACLE_TALL_BIT;
			}
		}
		this.secondTierActive = false;
	}

	/**
	 * Sets or clears switch owner bits on the N/S/E/W switch intersections according to `activeArmMask` & `switchMask`.
	 * When deactivating (`active = false`), clears switch owner bits across both standard and extended placements.
	 */
	public rasterizeSwitches(
		active: boolean,
		switchMask = 0,
		placements: readonly SwitchPlacement[] = SWITCH_PLACEMENTS,
		activeArmMask = 0x0f,
		switchKeys?: readonly SwitchKeyState[]
	): void {
		if (!active) {
			for (const list of [SWITCH_PLACEMENTS, RESTORE_SWITCH_PLACEMENTS]) {
				for (let i = 0; i < list.length; i++) {
					const sw = list[i];
					if (this.inBounds(sw.gx, sw.gz)) {
						this.matrix[this.getIndex(sw.gx, sw.gz)] &= ~SWITCH_OWNER_MASK;
					}
				}
			}
			return;
		}
		for (let i = 0; i < placements.length; i++) {
			const sw = placements[i];
			if (!this.inBounds(sw.gx, sw.gz)) continue;
			const idx = this.getIndex(sw.gx, sw.gz);
			const isActiveArm = (activeArmMask & (1 << sw.id)) !== 0;
			const ownerId =
				switchKeys && sw.id < switchKeys.length && switchKeys[sw.id].ownerId > 0
					? switchKeys[sw.id].ownerId & 0x07
					: 0;
			if (isActiveArm && (switchMask & (1 << sw.id)) === 0 && ownerId > 0) {
				this.matrix[idx] = (this.matrix[idx] & ~SWITCH_OWNER_MASK) | (ownerId << SWITCH_OWNER_SHIFT);
			} else {
				this.matrix[idx] &= ~SWITCH_OWNER_MASK;
			}
		}
	}

	public setSwitchBit(gx: number, gz: number, ownerId: number): void {
		if (!this.inBounds(gx, gz) || ownerId <= 0) return;
		const idx = this.getIndex(gx, gz);
		this.matrix[idx] = (this.matrix[idx] & ~SWITCH_OWNER_MASK) | ((ownerId & 0x07) << SWITCH_OWNER_SHIFT);
	}

	public getSwitchOwnerId(gx: number, gz: number): number {
		if (!this.inBounds(gx, gz)) return 0;
		return (this.getFlags(gx, gz) & SWITCH_OWNER_MASK) >>> SWITCH_OWNER_SHIFT;
	}

	public hasSwitch(gx: number, gz: number): boolean {
		return this.inBounds(gx, gz) && (this.getFlags(gx, gz) & SWITCH_OWNER_MASK) !== 0;
	}

	public clearSwitch(gx: number, gz: number): void {
		if (!this.inBounds(gx, gz)) return;
		this.matrix[this.getIndex(gx, gz)] &= ~SWITCH_OWNER_MASK;
	}

	/**
	 * Sets directional edge boost bits for all straight speedpad corridors and 4-way / 3-way
	 * intersection speedpad tiles so vehicles on any lane at an intersection can continue
	 * or turn onto any adjacent speedpad edge without breaking boost speed.
	 */
	public rasterizeSpeedpads(
		speedpads: SpeedpadCorridor[],
		intersectionTiles?: SpeedpadIntersectionTile[]
	): void {
		for (let i = 0; i < speedpads.length; i++) {
			const pad = speedpads[i];
			const axisBit = pad.axis === 'x' ? SPEEDPAD_X_BIT : SPEEDPAD_Z_BIT;
			for (let gz = pad.minGZ; gz <= pad.maxGZ; gz++) {
				for (let gx = pad.minGX; gx <= pad.maxGX; gx++) {
					if (this.inBounds(gx, gz)) {
						this.matrix[this.getIndex(gx, gz)] |= axisBit;
					}
				}
			}
		}

		const tiles = intersectionTiles ?? generateSpeedpadIntersectionTiles(speedpads, this.cylindricalWrap);
		for (let i = 0; i < tiles.length; i++) {
			const tile = tiles[i];
			if (!this.inBounds(tile.gx, tile.gz)) continue;
			let mask = 0;
			if (tile.boostN) mask |= SPEEDPAD_N_BIT;
			if (tile.boostE) mask |= SPEEDPAD_E_BIT;
			if (tile.boostS) mask |= SPEEDPAD_S_BIT;
			if (tile.boostW) mask |= SPEEDPAD_W_BIT;
			const idx = this.getIndex(tile.gx, tile.gz);
			this.matrix[idx] = (this.matrix[idx] & ~SPEEDPAD_MASK) | mask;
		}
	}

	public hasSpeedpad(gx: number, gz: number, dir?: CARDINAL_DIR): boolean {
		if (!this.inBounds(gx, gz)) return false;
		const flags = this.getFlags(gx, gz);
		if (dir === undefined) {
			return (flags & SPEEDPAD_MASK) !== 0;
		}
		return (flags & PAD_DIR_BITS[dir]) !== 0;
	}

	public setGroundVehicleId(gx: number, gz: number, vehicleId: number): void {
		if (!this.inBounds(gx, gz)) return;
		const id = vehicleId & 0x07;
		if (id !== 0 && isGridInReactorNoTrailZone(gx, gz)) return;
		const idx = this.getIndex(gx, gz);
		this.matrix[idx] = (this.matrix[idx] & ~GROUND_VEHICLE_MASK) | (id << GROUND_VEHICLE_SHIFT);
	}

	public setAirVehicleId(gx: number, gz: number, vehicleId: number): void {
		if (!this.inBounds(gx, gz)) return;
		const id = vehicleId & 0x07;
		if (id !== 0 && isGridInReactorNoTrailZone(gx, gz)) return;
		const idx = this.getIndex(gx, gz);
		this.matrix[idx] = (this.matrix[idx] & ~AIR_VEHICLE_MASK) | (id << AIR_VEHICLE_SHIFT);
	}

	public getGroundVehicleId(gx: number, gz: number): number {
		return (this.getFlags(gx, gz) & GROUND_VEHICLE_MASK) >>> GROUND_VEHICLE_SHIFT;
	}

	public getAirVehicleId(gx: number, gz: number): number {
		return (this.getFlags(gx, gz) & AIR_VEHICLE_MASK) >>> AIR_VEHICLE_SHIFT;
	}

	/**
	 * Clears all ground, airborne, diagonal edge-ramp, and level-edge trail bits belonging to a specific vehicle ID.
	 */
	public clearVehicleTrails(vehicleId: number): void {
		const id = vehicleId & 0x07;
		const groundMatch = id << GROUND_VEHICLE_SHIFT;
		const airMatch = id << AIR_VEHICLE_SHIFT;
		const data = this.matrix;
		const size = this.size;
		const len = data.length;

		// Pass 1: Clear ramp and level edge bits while endpoint ownership is still intact.
		for (let i = 0; i < len; i++) {
			let v = data[i];
			if ((v & (RAMP_BITS_MASK | EDGE_LEVEL_BITS_MASK)) === 0) continue;
			if ((v & RAMP_EAST_GND_TO_AIR) !== 0 && i + 1 < len && (data[i + 1] & AIR_VEHICLE_MASK) === airMatch) {
				v &= ~RAMP_EAST_GND_TO_AIR;
			}
			if ((v & RAMP_EAST_AIR_TO_GND) !== 0 && (v & AIR_VEHICLE_MASK) === airMatch) {
				v &= ~RAMP_EAST_AIR_TO_GND;
			}
			if ((v & RAMP_SOUTH_GND_TO_AIR) !== 0 && i + size < len && (data[i + size] & AIR_VEHICLE_MASK) === airMatch) {
				v &= ~RAMP_SOUTH_GND_TO_AIR;
			}
			if ((v & RAMP_SOUTH_AIR_TO_GND) !== 0 && (v & AIR_VEHICLE_MASK) === airMatch) {
				v &= ~RAMP_SOUTH_AIR_TO_GND;
			}
			if (
				(v & EDGE_EAST_GND) !== 0 &&
				(v & GROUND_VEHICLE_MASK) === groundMatch &&
				i + 1 < len &&
				(data[i + 1] & GROUND_VEHICLE_MASK) === groundMatch
			) {
				v &= ~EDGE_EAST_GND;
			}
			if (
				(v & EDGE_EAST_AIR) !== 0 &&
				(v & AIR_VEHICLE_MASK) === airMatch &&
				i + 1 < len &&
				(data[i + 1] & AIR_VEHICLE_MASK) === airMatch
			) {
				v &= ~EDGE_EAST_AIR;
			}
			if (
				(v & EDGE_SOUTH_GND) !== 0 &&
				(v & GROUND_VEHICLE_MASK) === groundMatch &&
				i + size < len &&
				(data[i + size] & GROUND_VEHICLE_MASK) === groundMatch
			) {
				v &= ~EDGE_SOUTH_GND;
			}
			if (
				(v & EDGE_SOUTH_AIR) !== 0 &&
				(v & AIR_VEHICLE_MASK) === airMatch &&
				i + size < len &&
				(data[i + size] & AIR_VEHICLE_MASK) === airMatch
			) {
				v &= ~EDGE_SOUTH_AIR;
			}
			data[i] = v;
		}

		// Pass 2: Clear ground and airborne vehicle IDs.
		for (let i = 0; i < len; i++) {
			let v = data[i];
			if ((v & GROUND_VEHICLE_MASK) === groundMatch) {
				v &= ~GROUND_VEHICLE_MASK;
			}
			if ((v & AIR_VEHICLE_MASK) === airMatch) {
				v &= ~AIR_VEHICLE_MASK;
			}
			data[i] = v;
		}
	}

	/**
	 * Clears all ground, airborne, ramp, and level-edge trail bits across the entire arena matrix.
	 */
	public clearAllTrails(): void {
		const data = this.matrix;
		for (let i = 0, len = data.length; i < len; i++) {
			data[i] &= ~TRAIL_BITS_MASK;
		}
	}

	/**
	 * Captures a sparse snapshot of every trail-occupied intersection (ground + air vehicle IDs + ramp & level edge bits).
	 * Each entry is packed as `(index << TRAIL_SNAPSHOT_SHIFT) | (flags & TRAIL_BITS_MASK)`.
	 *
	 * If the trail layout is identical to `prev`, `prev` itself is returned (zero allocation), so
	 * consecutive history entries share one array until a vehicle actually crosses an intersection.
	 */
	public captureTrailSnapshot(prev: Uint32Array | null = null): Uint32Array {
		const data = this.matrix;
		const scratch = this.trailScratch;
		let count = 0;
		let same = prev !== null;
		for (let i = 0, len = data.length; i < len; i++) {
			const bits = data[i] & TRAIL_BITS_MASK;
			if (bits !== 0) {
				const packed = (i << TRAIL_SNAPSHOT_SHIFT) | bits;
				if (same && (count >= prev!.length || prev![count] !== packed)) {
					same = false;
				}
				scratch[count++] = packed;
			}
		}
		if (same && count === prev!.length) {
			return prev!;
		}
		return scratch.slice(0, count);
	}

	/**
	 * Restores ground, airborne, diagonal edge-ramp, and level-edge trails for a single vehicle ID from a sparse
	 * trail snapshot (see captureTrailSnapshot), without overwriting obstacles or other vehicles' trails.
	 */
	public restoreVehicleTrailsFromSnapshot(vehicleId: number, snapshot: Uint32Array): void {
		this.clearVehicleTrails(vehicleId);

		const id = vehicleId & 0x07;
		const groundTarget = id << GROUND_VEHICLE_SHIFT;
		const airTarget = id << AIR_VEHICLE_SHIFT;
		const live = this.matrix;
		const size = this.size;
		const len = live.length;

		for (let k = 0, sLen = snapshot.length; k < sLen; k++) {
			const packed = snapshot[k];
			const i = packed >>> TRAIL_SNAPSHOT_SHIFT;
			if ((packed & GROUND_VEHICLE_MASK) === groundTarget) {
				// Only restore if not an obstacle and not already claimed by another vehicle
				if ((live[i] & (OBSTACLE_LOW_BIT | OBSTACLE_TALL_BIT | GROUND_VEHICLE_MASK)) === 0) {
					live[i] |= groundTarget;
				}
			}
			if ((packed & AIR_VEHICLE_MASK) === airTarget) {
				if ((live[i] & (OBSTACLE_TALL_BIT | AIR_VEHICLE_MASK)) === 0) {
					live[i] |= airTarget;
				}
			}
		}

		// Restore edge ramps and level edges owned by this vehicle (verified via restored endpoint ownership).
		for (let k = 0, sLen = snapshot.length; k < sLen; k++) {
			const packed = snapshot[k];
			const edgeSnap = packed & (RAMP_BITS_MASK | EDGE_LEVEL_BITS_MASK);
			if (edgeSnap === 0) continue;
			const i = packed >>> TRAIL_SNAPSHOT_SHIFT;
			let cur = live[i];

			if (
				(edgeSnap & RAMP_EAST_GND_TO_AIR) !== 0 &&
				(cur & RAMP_EAST_AIR_TO_GND) === 0 &&
				i + 1 < len &&
				(live[i + 1] & AIR_VEHICLE_MASK) === airTarget
			) {
				const g = cur & GROUND_VEHICLE_MASK;
				if ((cur & (OBSTACLE_TALL_BIT | POWER_TOWER_BIT)) === 0 && (g === 0 || g === groundTarget)) {
					cur |= RAMP_EAST_GND_TO_AIR;
				}
			}
			if (
				(edgeSnap & RAMP_EAST_AIR_TO_GND) !== 0 &&
				(cur & RAMP_EAST_GND_TO_AIR) === 0 &&
				i + 1 < len &&
				(cur & AIR_VEHICLE_MASK) === airTarget
			) {
				const g = live[i + 1] & GROUND_VEHICLE_MASK;
				if ((live[i + 1] & (OBSTACLE_TALL_BIT | POWER_TOWER_BIT)) === 0 && (g === 0 || g === groundTarget)) {
					cur |= RAMP_EAST_AIR_TO_GND;
				}
			}
			if (
				(edgeSnap & RAMP_SOUTH_GND_TO_AIR) !== 0 &&
				(cur & RAMP_SOUTH_AIR_TO_GND) === 0 &&
				i + size < len &&
				(live[i + size] & AIR_VEHICLE_MASK) === airTarget
			) {
				const g = cur & GROUND_VEHICLE_MASK;
				if ((cur & (OBSTACLE_TALL_BIT | POWER_TOWER_BIT)) === 0 && (g === 0 || g === groundTarget)) {
					cur |= RAMP_SOUTH_GND_TO_AIR;
				}
			}
			if (
				(edgeSnap & RAMP_SOUTH_AIR_TO_GND) !== 0 &&
				(cur & RAMP_SOUTH_GND_TO_AIR) === 0 &&
				i + size < len &&
				(cur & AIR_VEHICLE_MASK) === airTarget
			) {
				const g = live[i + size] & GROUND_VEHICLE_MASK;
				if ((live[i + size] & (OBSTACLE_TALL_BIT | POWER_TOWER_BIT)) === 0 && (g === 0 || g === groundTarget)) {
					cur |= RAMP_SOUTH_AIR_TO_GND;
				}
			}
			if (
				(edgeSnap & EDGE_EAST_GND) !== 0 &&
				(cur & GROUND_VEHICLE_MASK) === groundTarget &&
				i + 1 < len &&
				(live[i + 1] & GROUND_VEHICLE_MASK) === groundTarget
			) {
				cur |= EDGE_EAST_GND;
			}
			if (
				(edgeSnap & EDGE_EAST_AIR) !== 0 &&
				(cur & AIR_VEHICLE_MASK) === airTarget &&
				i + 1 < len &&
				(live[i + 1] & AIR_VEHICLE_MASK) === airTarget
			) {
				cur |= EDGE_EAST_AIR;
			}
			if (
				(edgeSnap & EDGE_SOUTH_GND) !== 0 &&
				(cur & GROUND_VEHICLE_MASK) === groundTarget &&
				i + size < len &&
				(live[i + size] & GROUND_VEHICLE_MASK) === groundTarget
			) {
				cur |= EDGE_SOUTH_GND;
			}
			if (
				(edgeSnap & EDGE_SOUTH_AIR) !== 0 &&
				(cur & AIR_VEHICLE_MASK) === airTarget &&
				i + size < len &&
				(live[i + size] & AIR_VEHICLE_MASK) === airTarget
			) {
				cur |= EDGE_SOUTH_AIR;
			}
			live[i] = cur;
		}
	}

	/**
	 * Returns the canonical `matrix` cell index for the undirected orthogonal edge between `(fromGX, fromGZ)` and `(toGX, toGZ)`.
	 */
	public getRampEdgeIndex(fromGX: number, fromGZ: number, toGX: number, toGZ: number): number {
		const minGX = toGX < fromGX ? toGX : fromGX;
		const minGZ = toGZ < fromGZ ? toGZ : fromGZ;
		return minGZ * this.size + minGX;
	}

	/**
	 * Zero-allocation cell-index check for whether traversing a diagonal ramp `fromCell(fromAirborne) -> toCell(toAirborne)`
	 * crosses an existing opposite-diagonal ramp on that undirected edge.
	 */
	public hasRampCrossingByCell(fromCell: number, fromAirborne: boolean, toCell: number, toAirborne: boolean): boolean {
		if (fromAirborne === toAirborne) return false;
		const diff = toCell - fromCell;
		const size = this.size;
		let edgeIdx: number;
		let baseShift: number;
		let lowerIsAir: boolean;
		if (diff === 1) {
			edgeIdx = fromCell;
			baseShift = RAMP_SHIFT;
			lowerIsAir = fromAirborne;
		} else if (diff === -1) {
			edgeIdx = toCell;
			baseShift = RAMP_SHIFT;
			lowerIsAir = toAirborne;
		} else if (diff === size) {
			edgeIdx = fromCell;
			baseShift = RAMP_SHIFT + 2;
			lowerIsAir = fromAirborne;
		} else if (diff === -size) {
			edgeIdx = toCell;
			baseShift = RAMP_SHIFT + 2;
			lowerIsAir = toAirborne;
		} else {
			return false;
		}
		if (edgeIdx < 0 || edgeIdx >= this.matrix.length) return false;
		const crossBit = 1 << (baseShift + (lowerIsAir ? 0 : 1));
		return (this.matrix[edgeIdx] & crossBit) !== 0;
	}

	/**
	 * Checks whether traversing a diagonal ramp `(fromGX, fromGZ, fromAirborne) -> (toGX, toGZ, toAirborne)`
	 * crosses an existing opposite-diagonal ramp. Returns the colliding owner vehicle ID (or 0 if clear).
	 */
	public evaluateRampCollision(
		fromGX: number,
		fromGZ: number,
		fromAirborne: boolean,
		toGX: number,
		toGZ: number,
		toAirborne: boolean,
		ignoreVehicleId = 0
	): number {
		if (fromAirborne === toAirborne) return 0;
		if (!this.inBounds(fromGX, fromGZ) || !this.inBounds(toGX, toGZ)) return 0;
		const fromCell = this.getIndex(fromGX, fromGZ);
		const toCell = this.getIndex(toGX, toGZ);
		if (!this.hasRampCrossingByCell(fromCell, fromAirborne, toCell, toAirborne)) {
			return 0;
		}
		// For a crossing diagonal, its air endpoint is `from` when our move is ground->air,
		// and `to` when our move is air->ground.
		const airOwner = fromAirborne
			? (this.matrix[toCell] & AIR_VEHICLE_MASK) >>> AIR_VEHICLE_SHIFT
			: (this.matrix[fromCell] & AIR_VEHICLE_MASK) >>> AIR_VEHICLE_SHIFT;
		const owner =
			airOwner !== 0
				? airOwner
				: fromAirborne
				? (this.matrix[fromCell] & GROUND_VEHICLE_MASK) >>> GROUND_VEHICLE_SHIFT
				: (this.matrix[toCell] & GROUND_VEHICLE_MASK) >>> GROUND_VEHICLE_SHIFT;
		if (ignoreVehicleId > 0 && owner === ignoreVehicleId) {
			return 0;
		}
		return owner > 0 ? owner : 1;
	}

	private getSegmentEdgeMask(
		fromGX: number,
		fromGZ: number,
		fromAirborne: boolean,
		toGX: number,
		toGZ: number,
		toAirborne: boolean
	): { edgeIdx: number; bit: number } | null {
		if (!this.inBounds(fromGX, fromGZ) || !this.inBounds(toGX, toGZ)) return null;
		const dx = toGX - fromGX;
		const dz = toGZ - fromGZ;
		if (Math.abs(dx) + Math.abs(dz) !== 1) return null;
		const edgeIdx = this.getRampEdgeIndex(fromGX, fromGZ, toGX, toGZ);
		if (fromAirborne !== toAirborne) {
			const baseShift = dx !== 0 ? RAMP_SHIFT : RAMP_SHIFT + 2;
			const lowerIsAir = dx === 1 || dz === 1 ? fromAirborne : toAirborne;
			return { edgeIdx, bit: 1 << (baseShift + (lowerIsAir ? 1 : 0)) };
		}
		const baseShift = dx !== 0 ? EDGE_LEVEL_SHIFT : EDGE_LEVEL_SHIFT + 2;
		return { edgeIdx, bit: 1 << (baseShift + (fromAirborne ? 1 : 0)) };
	}

	/**
	 * Records a diagonal ramp bit on the canonical East/South edge when `fromAirborne !== toAirborne`.
	 */
	public setSegmentRamp(
		fromGX: number,
		fromGZ: number,
		fromAirborne: boolean,
		toGX: number,
		toGZ: number,
		toAirborne: boolean
	): void {
		if (fromAirborne === toAirborne) return;
		if (isGridInReactorNoTrailZone(fromGX, fromGZ) || isGridInReactorNoTrailZone(toGX, toGZ)) return;
		const edge = this.getSegmentEdgeMask(fromGX, fromGZ, fromAirborne, toGX, toGZ, toAirborne);
		if (edge) {
			this.matrix[edge.edgeIdx] |= edge.bit;
		}
	}

	/**
	 * Records a level-edge bit (ground-to-ground or air-to-air) on the canonical East/South edge.
	 */
	public setSegmentLevelEdge(
		fromGX: number,
		fromGZ: number,
		toGX: number,
		toGZ: number,
		airborne: boolean
	): void {
		if (isGridInReactorNoTrailZone(fromGX, fromGZ) || isGridInReactorNoTrailZone(toGX, toGZ)) return;
		const edge = this.getSegmentEdgeMask(fromGX, fromGZ, airborne, toGX, toGZ, airborne);
		if (edge) {
			this.matrix[edge.edgeIdx] |= edge.bit;
		}
	}

	/**
	 * Returns true if intersection `(gx, gz)` has any incident level or ramp edge at the specified altitude.
	 * Pass `includeGroundRamps = false` when checking ground ownership during rewind, because landing ramps
	 * touch the destination ground bit without claiming `groundVehicleId` until touchdown departure.
	 */
	public hasIncidentEdge(gx: number, gz: number, airborne: boolean, includeGroundRamps = true): boolean {
		if (!this.inBounds(gx, gz)) return false;
		const idx = this.getIndex(gx, gz);
		const m = this.matrix;
		if (airborne) {
			if ((m[idx] & (EDGE_EAST_AIR | EDGE_SOUTH_AIR | RAMP_EAST_AIR_TO_GND | RAMP_SOUTH_AIR_TO_GND)) !== 0) {
				return true;
			}
			if (gx > 0 && (m[idx - 1] & (EDGE_EAST_AIR | RAMP_EAST_GND_TO_AIR)) !== 0) {
				return true;
			}
			if (gz > 0 && (m[idx - this.size] & (EDGE_SOUTH_AIR | RAMP_SOUTH_GND_TO_AIR)) !== 0) {
				return true;
			}
		} else {
			const selfMask = includeGroundRamps
				? EDGE_EAST_GND | EDGE_SOUTH_GND | RAMP_EAST_GND_TO_AIR | RAMP_SOUTH_GND_TO_AIR
				: EDGE_EAST_GND | EDGE_SOUTH_GND;
			const eastFromWestMask = includeGroundRamps ? EDGE_EAST_GND | RAMP_EAST_AIR_TO_GND : EDGE_EAST_GND;
			const southFromNorthMask = includeGroundRamps ? EDGE_SOUTH_GND | RAMP_SOUTH_AIR_TO_GND : EDGE_SOUTH_GND;
			if ((m[idx] & selfMask) !== 0) {
				return true;
			}
			if (gx > 0 && (m[idx - 1] & eastFromWestMask) !== 0) {
				return true;
			}
			if (gz > 0 && (m[idx - this.size] & southFromNorthMask) !== 0) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Unclaims a previously claimed segment during rewind: clears its level or ramp edge bit,
	 * then clears `vehicleId` from any endpoint at that altitude that has no remaining claiming edges.
	 */
	public unclaimSegment(
		vehicleId: number,
		fromGX: number,
		fromGZ: number,
		fromAirborne: boolean,
		toGX: number,
		toGZ: number,
		toAirborne: boolean
	): void {
		const id = vehicleId & 0x07;
		const edge = this.getSegmentEdgeMask(fromGX, fromGZ, fromAirborne, toGX, toGZ, toAirborne);
		if (edge) {
			this.matrix[edge.edgeIdx] &= ~edge.bit;
		}
		this.clearEndpointIfOrphaned(id, toGX, toGZ, toAirborne);
		this.clearEndpointIfOrphaned(id, fromGX, fromGZ, fromAirborne);
	}

	private clearEndpointIfOrphaned(id: number, gx: number, gz: number, airborne: boolean): void {
		if (airborne) {
			if (this.getAirVehicleId(gx, gz) === id && !this.hasIncidentEdge(gx, gz, true)) {
				this.setAirVehicleId(gx, gz, 0);
			}
		} else if (this.getGroundVehicleId(gx, gz) === id && !this.hasIncidentEdge(gx, gz, false, false)) {
			this.setGroundVehicleId(gx, gz, 0);
		}
	}

	private evaluateFlagsCollision(
		flags: number,
		airborne: boolean,
		ignoreVehicleId = 0,
		selfVehicleId = 0
	): CollisionReason {
		// Center Power Tower column blocks both ground and airborne vehicles
		if ((flags & POWER_TOWER_BIT) !== 0) {
			return 'PowerTower';
		}

		// Tall obstacles (buildings / procedural short non-jumpable walls / active second tier / outer wall) block both ground and airborne vehicles
		if ((flags & OBSTACLE_TALL_BIT) !== 0) {
			return (flags & SHORT_WALL_BIT) !== 0 ? 'Wall' : 'Building';
		}

		// Wrong-color mini-game or center spire crashes non-owning vehicles (both ground and air); owner claims it cleanly.
		// Callers without a specific vehicle ID (e.g. findSafeSpawn / wander target) treat all spires as occupied.
		if ((flags & MINIGAME_SPIRE_OWNER_MASK) !== 0) {
			if (selfVehicleId <= 0) {
				return 'ColorMismatch';
			}
			const spireOwner = (flags & MINIGAME_SPIRE_OWNER_MASK) >>> MINIGAME_SPIRE_OWNER_SHIFT;
			if (spireOwner !== selfVehicleId) {
				return 'ColorMismatch';
			}
		}

		// Vehicle Keys are non-colliding for all players (matching owner collects cleanly on ground or air)

		if (airborne) {
			// Airborne vehicles clear ground trails, low obstacles, and own keys, but collide with airborne trails
			if ((flags & AIR_VEHICLE_MASK) !== 0) {
				if (ignoreVehicleId > 0) {
					const airId = (flags & AIR_VEHICLE_MASK) >> AIR_VEHICLE_SHIFT;
					if (airId !== ignoreVehicleId) {
						return 'Trail';
					}
				} else {
					return 'Trail';
				}
			}
		} else {
			// Ground vehicles collide with low obstacles and ground trails (own keys are collectible on ground or in air)
			if ((flags & OBSTACLE_LOW_BIT) !== 0) {
				return 'Obstacle';
			}
			if ((flags & GROUND_VEHICLE_MASK) !== 0) {
				if (ignoreVehicleId > 0) {
					const groundId = (flags & GROUND_VEHICLE_MASK) >> GROUND_VEHICLE_SHIFT;
					if (groundId !== ignoreVehicleId) {
						return 'Trail';
					}
				} else {
					return 'Trail';
				}
			}
		}

		return 'None';
	}

	/**
	 * Steps one grid intersection along `dir`, wrapping cleanly across the cylindrical North/South seam when enabled.
	 */
	public stepGridCoord(gx: number, gz: number, dir: CARDINAL_DIR): { gx: number; gz: number } {
		const dx = dirDeltaX(dir);
		const dz = dirDeltaZ(dir);
		if (!this.cylindricalWrap) {
			return { gx: gx + dx, gz: gz + dz };
		}
		const span = this.size - 1;
		const nx = gx + dx;
		let nz = gz + dz;
		if (nz > span) nz = 1;
		else if (nz < 0) nz = span - 1;
		return { gx: nx, gz: nz };
	}

	/**
	 * Evaluates whether arriving at intersection (gx, gz) causes a collision.
	 * @param gx Grid X index
	 * @param gz Grid Z index
	 * @param airborne True if the vehicle is currently clearing this intersection in the air
	 * @param ignoreVehicleId Optional vehicle ID whose trails should be ignored (e.g. during rollback of own trails)
	 */
	public evaluateCollision(
		gx: number,
		gz: number,
		airborne: boolean,
		ignoreVehicleId = 0,
		selfVehicleId = 0
	): CollisionReason {
		if (!this.cylindricalWrap) {
			if (!this.inBounds(gx, gz) || this.isPerimeter(gx, gz)) {
				return 'Wall';
			}
			return this.evaluateFlagsCollision(
				this.matrix[this.getIndex(gx, gz)],
				airborne,
				ignoreVehicleId,
				selfVehicleId
			);
		}

		const span = this.size - 1;
		if (gx <= 0 || gx >= span) {
			return 'Wall';
		}
		let wz = gz;
		if (wz > span) wz = ((wz - 1) % span) + 1;
		else if (wz < 0) wz = span - 1 + ((wz + 1) % span);

		const res = this.evaluateFlagsCollision(
			this.matrix[this.getIndex(gx, wz)],
			airborne,
			ignoreVehicleId,
			selfVehicleId
		);
		if (res !== 'None') return res;

		// Check North/South seam-twin cell when on gz = 0 or 200
		if (wz === 0 || wz === span) {
			const twinZ = wz === 0 ? span : 0;
			const rZ = this.evaluateFlagsCollision(
				this.matrix[this.getIndex(gx, twinZ)],
				airborne,
				ignoreVehicleId,
				selfVehicleId
			);
			if (rZ !== 'None') return rZ;
		}
		return 'None';
	}
}

const GUARDIAN_SAFE_REACH = 64;
const GUARDIAN_TRAP_REACH = 12;
const GUARDIAN_NUM_CELLS = GRID_SIZE * GRID_SIZE;
const GUARDIAN_NUM_STATES = GUARDIAN_NUM_CELLS * 4;
const GUARDIAN_STEP_OFFSET = [GRID_SIZE, 1, -GRID_SIZE, -1];
const GUARDIAN_DX = [0, 1, 0, -1];
const GUARDIAN_DZ = [1, 0, -1, 0];

function stepPairForArena(
	arena: GridArena,
	gx: number,
	gz: number,
	dir: CARDINAL_DIR
): { fx: number; fz: number; tx: number; tz: number } {
	const dx = GUARDIAN_DX[dir];
	const dz = GUARDIAN_DZ[dir];
	if (!arena.cylindricalWrap) {
		return { fx: gx, fz: gz, tx: gx + dx, tz: gz + dz };
	}
	const span = arena.size - 1;
	let fz = gz;
	if (fz === 0 && dz < 0) fz = span;
	else if (fz === span && dz > 0) fz = 0;
	return { fx: gx, fz, tx: gx + dx, tz: fz + dz };
}

const guardianVisitStamp = new Int32Array(GUARDIAN_NUM_STATES);
const guardianCellStamp = new Int32Array(GUARDIAN_NUM_CELLS);
const guardianBfsQueue = new Int32Array(GUARDIAN_SAFE_REACH * 8 + 128);
let guardianGlobalVisitToken = 1;
let guardianGlobalCellToken = 1;

function nextGuardianVisitToken(): number {
	guardianGlobalVisitToken = (guardianGlobalVisitToken + 1) | 0;
	if (guardianGlobalVisitToken <= 0) {
		guardianVisitStamp.fill(0);
		guardianGlobalVisitToken = 1;
	}
	return guardianGlobalVisitToken;
}

function nextGuardianCellToken(): number {
	guardianGlobalCellToken = (guardianGlobalCellToken + 1) | 0;
	if (guardianGlobalCellToken <= 0) {
		guardianCellStamp.fill(0);
		guardianGlobalCellToken = 1;
	}
	return guardianGlobalCellToken;
}

/**
 * Pure 2D grid state and deterministic intersection stepper for a single Vehicle.
 * Owns the authoritative turn queue (max MAX_QUEUED_TURNS) and single pending jump.
 */
export class GridVehicleState {
	public readonly vehicleId: number;
	public gx = GRID_HALF_EXTENT;
	public gz = GRID_HALF_EXTENT;
	public cardinalDir: CARDINAL_DIR = CARDINAL_DIR.DOWN;

	/** Normalized progress [0, 1) from (gx, gz) to the next intersection along cardinalDir. */
	public segmentProgress = 0.0;

	public speed = 0.0;
	public speedTier: VehicleSpeedTier = DEFAULT_SPEED_TIER;
	public accel = SPEED_TIERS[DEFAULT_SPEED_TIER].accel;
	public decel = SPEED_TIERS[DEFAULT_SPEED_TIER].decel;
	public maxSpeed = SPEED_TIERS[DEFAULT_SPEED_TIER].maxSpeed;

	/** Total distance driven since spawn (world units). Clients render vehicles by odometer. */
	public odometer = 0.0;

	/**
	 * Jump state:
	 * - airborne = false, jumpStep = 0 when driving on the ground.
	 * - When launching a jump at intersection L, airborne = true and jumpStep = 1 for interval L -> L+1,
	 *   2 for L+1 -> L+2, ..., JUMP_LANDING_INTERVAL for L+(N-1) -> L+N, landing at L+N.
	 */
	public airborne = false;
	public jumpStep = 0;
	/** Odometer value at the launch intersection of the current jump (-1 when grounded). */
	public jumpLaunchDist = -1.0;
	/** True when the active jump was initiated by CPU assist (Auto Jump or Guardian Mode). */
	public cpuJumped = false;

	/**
	 * Buffered turn requests: turnQueue[0] executes at the next intersection (ground or airborne),
	 * turnQueue[1] at the following one (e.g. two lefts = U-turn).
	 */
	public turnQueue: number[] = [];
	/** Single buffered jump executed at the next ground intersection (or on landing). */
	public pendingJump = false;

	/** Active play style: 'manual', 'autojump', or 'guardian'. */
	public playStyle: PlayStyleWire = 'manual';

	/** Guardian play style autopilot mode: assists with auto-jumping & auto-turning, and overrides unsafe inputs. */
	public get guardianMode(): boolean {
		return this.playStyle === 'guardian';
	}
	public set guardianMode(val: boolean) {
		if (val) {
			this.playStyle = 'guardian';
		} else if (this.playStyle === 'guardian') {
			this.playStyle = 'manual';
		}
	}

	/** Auto Jump play style: injects jumps over low obstacles & ground trails if a crash would otherwise occur. */
	public get autoJumpMode(): boolean {
		return this.playStyle === 'autojump';
	}
	public set autoJumpMode(val: boolean) {
		if (val) {
			this.playStyle = 'autojump';
		} else if (this.autoJumpMode) {
			this.playStyle = 'manual';
		}
	}

	/** Per-approach request counters (reset each time the vehicle reaches an intersection). */
	private reqTurnCount = 0;
	private reqJumpCount = 0;

	public segmentClaimed = false;
	/** FIFO queue of currently active arena-claimed segments, capped to dynamic trailLengthLimit (20 default, 100 while a Seeker follows). */
	public activeTrail: ActiveTrailSegment[] = [];
	/** Recently evicted trail segments (within MAX_TRAIL_LENGTH) retained so a befriended Seeker can regrow the trail from history. */
	public evictedTrail: ActiveTrailSegment[] = [];
	public speedpadBoosted = false;
	public trailLengthLimit = FLOOR_TRAIL_LENGTH;
	/** True while a Seeker follows this vehicle (set by GameSession each tick; raises trail limit to 100). */
	public seekerBoost = false;
	/** Continuous trail drain rate (units/sec) from a feeding Light Moth, and the most a clamped-on Hunter leaves (both set by GameSession each tick). */
	public trailDrainRate = 0;
	public trailCap = MAX_TRAIL_LENGTH;
	/** Share of the normal top speed left while a Hunter hangs on (set by GameSession each tick). */
	public speedScale = 1;
	public slowdown = false;
	public speedup = false;
	public autoBraking = false;
	private autoBrakeDecel = 0.0;
	public collided = false;
	public collisionReason: CollisionReason = 'None';
	public collidedWithVehicleId = 0;
	public collidedAtGX = -1;
	public collidedAtGZ = -1;

	constructor(vehicleId = 1, speedTier: VehicleSpeedTier = DEFAULT_SPEED_TIER) {
		this.vehicleId = Math.max(1, Math.min(15, vehicleId));
		this.setSpeedTier(speedTier);
	}

	public setSpeedTier(tier: VehicleSpeedTier): void {
		const cfg = SPEED_TIERS[tier] || SPEED_TIERS[DEFAULT_SPEED_TIER];
		this.speedTier = cfg.id;
		this.maxSpeed = cfg.maxSpeed;
		this.accel = cfg.accel;
		this.decel = cfg.decel;
	}

	public getEffectiveMaxSpeed(): number {
		if (this.autoBraking || this.slowdown) {
			return 0.0;
		}
		if (this.speedup) {
			return this.maxSpeed * PLAYER_BOOST_MULTIPLIER * this.speedScale;
		}
		return this.maxSpeed * this.speedScale;
	}

	public reset(
		arena: GridArena,
		startWorldX = 0.0,
		startWorldZ = 0.0,
		startDir: CARDINAL_DIR = CARDINAL_DIR.DOWN
	): void {
		arena.clearVehicleTrails(this.vehicleId);
		this.gx = arena.worldToGridX(startWorldX);
		this.gz = arena.worldToGridZ(startWorldZ);
		this.cardinalDir = startDir;
		this.segmentProgress = 0.0;
		this.speed = 0.0;
		this.odometer = 0.0;
		this.airborne = false;
		this.jumpStep = 0;
		this.jumpLaunchDist = -1.0;
		this.cpuJumped = false;
		this.turnQueue = [];
		this.pendingJump = false;
		this.reqTurnCount = 0;
		this.reqJumpCount = 0;
		this.segmentClaimed = false;
		this.activeTrail.length = 0;
		this.evictedTrail.length = 0;
		this.speedpadBoosted = false;
		this.trailLengthLimit = FLOOR_TRAIL_LENGTH;
		this.seekerBoost = false;
		this.trailDrainRate = 0;
		this.trailCap = MAX_TRAIL_LENGTH;
		this.speedScale = 1;
		this.slowdown = false;
		this.speedup = false;
		this.autoBraking = false;
		this.autoBrakeDecel = 0.0;
		this.collided = false;
		this.collisionReason = 'None';
		this.collidedWithVehicleId = 0;
		this.collidedAtGX = -1;
		this.collidedAtGZ = -1;
	}

	/**
	 * Purges all buffered player inputs (turn queue, pending jump, and per-approach counters).
	 * Called whenever Guardian autopilot intervenes or overrides an unsafe player move.
	 */
	public purgeInput(): void {
		this.turnQueue = [];
		this.pendingJump = false;
		this.reqTurnCount = 0;
		this.reqJumpCount = 0;
	}

	/**
	 * Pops and applies the first queued opening turn while parked at an intersection before launch,
	 * decrementing `reqTurnCount` so follow-up turns for the next intersection still work cleanly.
	 */
	public consumeOpeningTurn(): number {
		if (this.turnQueue.length === 0 || this.segmentProgress > 0.001 || this.segmentClaimed) {
			return 0;
		}
		const q = this.turnQueue.shift()!;
		const turnStep = q > 0 ? 1 : q < 0 ? -1 : 0;
		if (turnStep !== 0) {
			this.cardinalDir = applyTurn(this.cardinalDir, turnStep);
		}
		this.reqTurnCount = Math.max(0, this.reqTurnCount - 1);
		return turnStep;
	}

	public cloneState(includeQueue = true): GridVehicleStateSnapshot {
		const target = { turnQueue: [] } as unknown as GridVehicleStateSnapshot;
		this.copyStateInto(target, includeQueue);
		return target;
	}

	/** Copies all simulation fields into an existing snapshot object without allocating a new container. */
	public copyStateInto(target: GridVehicleStateSnapshot, includeQueue = true): void {
		target.gx = this.gx;
		target.gz = this.gz;
		target.cardinalDir = this.cardinalDir;
		target.segmentProgress = this.segmentProgress;
		target.speed = this.speed;
		target.odometer = this.odometer;
		target.airborne = this.airborne;
		target.jumpStep = this.jumpStep;
		target.jumpLaunchDist = this.jumpLaunchDist;
		target.cpuJumped = this.cpuJumped;
		if (includeQueue) {
			target.turnQueue = this.turnQueue.slice();
		} else {
			target.turnQueue.length = 0;
		}
		target.pendingJump = this.pendingJump;
		target.reqTurnCount = this.reqTurnCount;
		target.reqJumpCount = this.reqJumpCount;
		target.segmentClaimed = this.segmentClaimed;
		target.speedpadBoosted = this.speedpadBoosted;
		target.trailLengthLimit = this.trailLengthLimit;
		target.collided = this.collided;
		target.collisionReason = this.collisionReason;
		target.collidedWithVehicleId = this.collidedWithVehicleId;
		target.collidedAtGX = this.collidedAtGX;
		target.collidedAtGZ = this.collidedAtGZ;
	}

	public restoreState(s: GridVehicleStateSnapshot): void {
		this.gx = s.gx;
		this.gz = s.gz;
		this.cardinalDir = s.cardinalDir;
		this.segmentProgress = s.segmentProgress;
		this.speed = s.speed;
		this.odometer = s.odometer;
		this.airborne = s.airborne;
		this.jumpStep = s.jumpStep;
		this.jumpLaunchDist = s.jumpLaunchDist;
		this.cpuJumped = Boolean(s.cpuJumped);
		// Clear any queued turns, strafes, or jumps on rewind so the vehicle continues
		// straight in its restored heading until the player inputs a new action.
		this.turnQueue = [];
		this.pendingJump = false;
		this.reqTurnCount = 0;
		this.reqJumpCount = 0;
		this.segmentClaimed = s.segmentClaimed;
		this.speedpadBoosted = !!s.speedpadBoosted;
		this.trailLengthLimit =
			typeof s.trailLengthLimit === 'number'
				? Math.max(MIN_TRAIL_LENGTH, Math.min(MAX_TRAIL_LENGTH, s.trailLengthLimit))
				: FLOOR_TRAIL_LENGTH;
		this.autoBrakeDecel = 0.0;
		this.collided = s.collided;
		this.collisionReason = s.collisionReason;
		this.collidedWithVehicleId = s.collidedWithVehicleId;
		this.collidedAtGX = s.collidedAtGX;
		this.collidedAtGZ = s.collidedAtGZ;
	}

	/** Heading the vehicle will have after all currently queued turns execute (strafes preserve heading). */
	public getProjectedHeading(): CARDINAL_DIR {
		let dir = this.cardinalDir;
		for (let i = 0; i < this.turnQueue.length; i++) {
			const q = this.turnQueue[i];
			if (q === 1 || q === -1) {
				dir = applyTurn(dir, q);
			}
		}
		return dir;
	}

	public getWorldX(arena: GridArena): number {
		const base = arena.gridToWorldX(this.gx);
		return base + dirDeltaX(this.cardinalDir) * this.segmentProgress * arena.spacing;
	}

	public getWorldZ(arena: GridArena): number {
		const base = arena.gridToWorldZ(this.gz);
		return base + dirDeltaZ(this.cardinalDir) * this.segmentProgress * arena.spacing;
	}

	public getWorldY(): number {
		if (!this.airborne || this.jumpStep <= 0) {
			return 0.0;
		}
		return jumpArchHeight((this.jumpStep - 1 + this.segmentProgress) / JUMP_LANDING_INTERVAL);
	}

	public getDegrees(): number {
		return cardinalToDegrees(this.cardinalDir);
	}

	/** Clears the tracked active-trail FIFO (call whenever vehicle trails are wiped from the arena). */
	public clearActiveTrail(): void {
		this.activeTrail.length = 0;
		this.evictedTrail.length = 0;
	}

	/** Length `trailLengthLimit` is currently targeting (does NOT shrink when a Seeker breaks away). */
	public getTrailTarget(): number {
		if (this.trailDrainRate > 0) {
			return Math.max(FLOOR_TRAIL_LENGTH, Math.min(this.trailCap, this.trailLengthLimit));
		}
		if (this.seekerBoost) {
			return Math.min(MAX_TRAIL_LENGTH, this.trailCap);
		}
		return Math.max(FLOOR_TRAIL_LENGTH, Math.min(this.trailCap, this.trailLengthLimit));
	}

	/**
	 * Advances `trailLengthLimit`:
	 * - Feeding Light Moth drains steadily at `trailDrainRate` (8 u/s -> 10s for 100u -> 20u).
	 * - Clamped Hunter caps down to `trailCap` (20u).
	 * - Actively following Seeker grows trail up toward 100u as you drive (when no moth is feeding).
	 * - When a Seeker breaks away, `trailLengthLimit` stays intact and does NOT shrink.
	 */
	public advanceTrailLengthLimit(deltaDist: number, dt = 0.0): void {
		if (this.trailDrainRate > 0.0) {
			if (dt > 0.0) {
				const next = this.trailLengthLimit - this.trailDrainRate * dt;
				this.trailLengthLimit = next <= FLOOR_TRAIL_LENGTH + 1e-4 ? FLOOR_TRAIL_LENGTH : next;
			}
			return;
		}
		if (this.trailLengthLimit > this.trailCap) {
			const step = Math.max(
				Math.max(0.0, deltaDist) * TRAIL_LENGTH_TRANSITION_RATE,
				Math.max(0.0, dt) * TRAIL_SHRINK_MIN_RATE_PER_SEC
			);
			if (step > 0.0) {
				this.trailLengthLimit = Math.max(this.trailCap, this.trailLengthLimit - step);
			}
			return;
		}
		if (this.seekerBoost && deltaDist > 0.0) {
			const ceiling = Math.min(MAX_TRAIL_LENGTH, this.trailCap);
			if (this.trailLengthLimit < ceiling) {
				this.trailLengthLimit = Math.min(ceiling, this.trailLengthLimit + deltaDist * TRAIL_LENGTH_TRANSITION_RATE);
			}
		}
	}

	/**
	 * Evicts and unclaims oldest trail segments strictly older than `trailLengthLimit`
	 * behind `currentOdometer`, archiving them into `evictedTrail` (up to MAX_TRAIL_LENGTH)
	 * so a befriended Seeker can regrow the trail from recent driven history.
	 */
	public trimTrailTail(arena: GridArena, currentOdometer = this.odometer): void {
		const tailCutoff = currentOdometer - this.trailLengthLimit + 1e-4;
		let drop = 0;
		while (drop < this.activeTrail.length && this.activeTrail[drop].startDist <= tailCutoff) {
			const old = this.activeTrail[drop];
			arena.unclaimSegment(
				this.vehicleId,
				old.fromGX,
				old.fromGZ,
				old.fromAirborne,
				old.toGX,
				old.toGZ,
				old.toAirborne
			);
			this.evictedTrail.push(old);
			drop++;
		}
		if (drop > 0) {
			this.activeTrail.splice(0, drop);
		}
		const historyFloor = currentOdometer - (MAX_TRAIL_LENGTH + GRID_SPACING * 2);
		let dropHist = 0;
		while (dropHist < this.evictedTrail.length && this.evictedTrail[dropHist].startDist < historyFloor) {
			dropHist++;
		}
		if (dropHist > 0) {
			this.evictedTrail.splice(0, dropHist);
		}
	}

	/**
	 * Extends `trailLengthLimit` upward toward `targetLimit` while stopped (during the Seeker
	 * befriending cinematic) by re-claiming recently evicted segments from `evictedTrail` back into
	 * the arena wherever cells are still clear of other vehicles and obstacles.
	 */
	public regrowTrailFromHistory(arena: GridArena, targetLimit: number): void {
		const clamped = Math.max(this.trailLengthLimit, Math.min(MAX_TRAIL_LENGTH, targetLimit));
		this.trailLengthLimit = clamped;
		const tailCutoff = this.odometer - this.trailLengthLimit + 1e-4;

		while (
			this.evictedTrail.length > 0 &&
			this.evictedTrail[this.evictedTrail.length - 1].startDist > tailCutoff
		) {
			const seg = this.evictedTrail.pop()!;
			if (
				!arena.inBounds(seg.fromGX, seg.fromGZ) ||
				!arena.inBounds(seg.toGX, seg.toGZ) ||
				arena.isPerimeter(seg.fromGX, seg.fromGZ) ||
				arena.isPerimeter(seg.toGX, seg.toGZ) ||
				isGridInReactorNoTrailZone(seg.fromGX, seg.fromGZ) ||
				isGridInReactorNoTrailZone(seg.toGX, seg.toGZ)
			) {
				continue;
			}
			const fromOwner = seg.fromAirborne
				? arena.getAirVehicleId(seg.fromGX, seg.fromGZ)
				: arena.getGroundVehicleId(seg.fromGX, seg.fromGZ);
			const toOwner = seg.toAirborne
				? arena.getAirVehicleId(seg.toGX, seg.toGZ)
				: arena.getGroundVehicleId(seg.toGX, seg.toGZ);
			if ((fromOwner !== 0 && fromOwner !== this.vehicleId) || (toOwner !== 0 && toOwner !== this.vehicleId)) {
				continue;
			}
			if (
				arena.hasTallObstacle(seg.fromGX, seg.fromGZ) ||
				arena.hasPowerTower(seg.fromGX, seg.fromGZ) ||
				arena.hasTallObstacle(seg.toGX, seg.toGZ) ||
				arena.hasPowerTower(seg.toGX, seg.toGZ)
			) {
				continue;
			}
			if (
				seg.fromAirborne !== seg.toAirborne &&
				arena.evaluateRampCollision(
					seg.fromGX,
					seg.fromGZ,
					seg.fromAirborne,
					seg.toGX,
					seg.toGZ,
					seg.toAirborne
				) !== 0
			) {
				continue;
			}
			if (seg.fromAirborne) {
				arena.setAirVehicleId(seg.fromGX, seg.fromGZ, this.vehicleId);
			} else if (fromOwner === 0) {
				arena.setGroundVehicleId(seg.fromGX, seg.fromGZ, this.vehicleId);
			}
			if (seg.toAirborne) {
				arena.setAirVehicleId(seg.toGX, seg.toGZ, this.vehicleId);
			} else if (toOwner === 0) {
				arena.setGroundVehicleId(seg.toGX, seg.toGZ, this.vehicleId);
			}
			if (seg.fromAirborne !== seg.toAirborne) {
				arena.setSegmentRamp(seg.fromGX, seg.fromGZ, seg.fromAirborne, seg.toGX, seg.toGZ, seg.toAirborne);
			} else {
				arena.setSegmentLevelEdge(seg.fromGX, seg.fromGZ, seg.toGX, seg.toGZ, seg.fromAirborne);
			}
			this.activeTrail.unshift(seg);
		}
	}

	/**
	 * Unclaims a segment during rewind ONLY if it is still active at the head of `activeTrail`
	 * (segments already evicted by the tail limit are ignored so another vehicle's newer
	 * claim on that cell/edge is never corrupted).
	 */
	public unclaimActiveSegment(
		arena: GridArena,
		fromGX: number,
		fromGZ: number,
		fromAirborne: boolean,
		toGX: number,
		toGZ: number,
		toAirborne: boolean
	): boolean {
		const len = this.activeTrail.length;
		if (len === 0) {
			this.evictedTrail.length = 0;
			return false;
		}
		const head = this.activeTrail[len - 1];
		if (
			head.fromGX === fromGX &&
			head.fromGZ === fromGZ &&
			head.fromAirborne === fromAirborne &&
			head.toGX === toGX &&
			head.toGZ === toGZ &&
			head.toAirborne === toAirborne
		) {
			this.activeTrail.pop();
			arena.unclaimSegment(this.vehicleId, fromGX, fromGZ, fromAirborne, toGX, toGZ, toAirborne);
			if (this.activeTrail.length === 0) {
				this.evictedTrail.length = 0;
			}
			return true;
		}
		return false;
	}

	/**
	 * Evaluates look-ahead collision with the approached intersection `(gx + dx, gz + dz)`
	 * and, if clear, marks both the rear-wheel intersection `(gx, gz)` and the front-wheel
	 * approached intersection `(gx + dx, gz + dz)` in the arena.
	 */
	public claimCurrentSegment(arena: GridArena, claimedOut?: ClaimedSegment[]): CollisionReason {
		// Release any tail segments older than MAX_TRAIL_LENGTH (60 units) before evaluating look-ahead collision
		this.trimTrailTail(arena, this.odometer);

		const nextGX = this.gx + dirDeltaX(this.cardinalDir);
		const nextGZ = this.gz + dirDeltaZ(this.cardinalDir);
		const fromAirborne = this.airborne && this.jumpStep > 1;
		const toAirborne = this.airborne && this.jumpStep < JUMP_LANDING_INTERVAL;
		const reason = arena.evaluateCollision(nextGX, nextGZ, this.airborne, 0, this.vehicleId);
		if (reason !== 'None') {
			this.collided = true;
			this.collisionReason = reason;
			this.collidedAtGX = nextGX;
			this.collidedAtGZ = nextGZ;
			if (reason === 'Trail') {
				this.collidedWithVehicleId = this.airborne
					? arena.getAirVehicleId(nextGX, nextGZ)
					: arena.getGroundVehicleId(nextGX, nextGZ);
			} else {
				this.collidedWithVehicleId = 0;
			}
			return reason;
		}

		if (fromAirborne !== toAirborne) {
			const rampOwner = arena.evaluateRampCollision(
				this.gx,
				this.gz,
				fromAirborne,
				nextGX,
				nextGZ,
				toAirborne
			);
			if (rampOwner !== 0) {
				this.collided = true;
				this.collisionReason = 'Trail';
				this.collidedAtGX = nextGX;
				this.collidedAtGZ = nextGZ;
				this.collidedWithVehicleId = rampOwner;
				return 'Trail';
			}
		}

		if (fromAirborne) {
			arena.setAirVehicleId(this.gx, this.gz, this.vehicleId);
		} else if (arena.getGroundVehicleId(this.gx, this.gz) === 0) {
			arena.setGroundVehicleId(this.gx, this.gz, this.vehicleId);
		}

		if (toAirborne) {
			arena.setAirVehicleId(nextGX, nextGZ, this.vehicleId);
		} else if (!this.airborne) {
			arena.setGroundVehicleId(nextGX, nextGZ, this.vehicleId);
		}

		if (fromAirborne !== toAirborne) {
			arena.setSegmentRamp(this.gx, this.gz, fromAirborne, nextGX, nextGZ, toAirborne);
		} else {
			arena.setSegmentLevelEdge(this.gx, this.gz, nextGX, nextGZ, fromAirborne);
		}

		this.activeTrail.push({
			fromGX: this.gx,
			fromGZ: this.gz,
			fromAirborne,
			toGX: nextGX,
			toGZ: nextGZ,
			toAirborne,
			startDist: this.odometer
		});

		if (claimedOut) {
			claimedOut.push({
				fromGX: this.gx,
				fromGZ: this.gz,
				fromAirborne,
				toGX: nextGX,
				toGZ: nextGZ,
				toAirborne
			});
		}

		this.segmentClaimed = true;
		return 'None';
	}

	private isGroundTileClear(arena: GridArena, gx: number, gz: number): boolean {
		const reason = arena.evaluateCollision(gx, gz, false, 0, this.vehicleId);
		if (reason !== 'None') return false;
		const gndV = arena.getGroundVehicleId(gx, gz);
		if (gndV !== 0 && gndV !== this.vehicleId) return false;
		return true;
	}

	private isAirTileClear(arena: GridArena, gx: number, gz: number): boolean {
		const reason = arena.evaluateCollision(gx, gz, true, 0, this.vehicleId);
		if (reason !== 'None') return false;
		const airV = arena.getAirVehicleId(gx, gz);
		if (airV !== 0 && airV !== this.vehicleId) return false;
		return true;
	}

	private isLowObstacle(reason: CollisionReason): boolean {
		return reason === 'Trail' || reason === 'Obstacle';
	}

	/**
	 * Checks if jumping along heading `dir` starting from `(fromGX, fromGZ)` is safe
	 * (either straight or via a safe mid-air turn, landing with at least one valid exit).
	 */
	private isJumpSafe(arena: GridArena, fromGX: number, fromGZ: number, dir: CARDINAL_DIR): boolean {
		return this.evaluateJumpTrajectory(arena, fromGX, fromGZ, dir).valid;
	}

	/**
	 * Counts the number of consecutive vacant (crash-free) intersections along heading `dir`
	 * starting from current `(this.gx, this.gz)`, simulating the remaining airborne steps
	 * before transitioning to ground intersections until an obstacle, occupied tile, or perimeter wall is reached.
	 */
	public countVacantIntersections(arena: GridArena, dir: CARDINAL_DIR, currentJumpStep: number): number {
		return this.countVacantIntersectionsFrom(arena, this.gx, this.gz, dir, currentJumpStep, GRID_SIZE);
	}

	private countVacantIntersectionsFrom(
		arena: GridArena,
		fromGX: number,
		fromGZ: number,
		dir: CARDINAL_DIR,
		currentJumpStep: number,
		maxSteps = 20
	): number {
		let count = 0;
		let prevGX = fromGX;
		let prevGZ = fromGZ;
		let prevAirborne = currentJumpStep > 0 && currentJumpStep < JUMP_LANDING_INTERVAL;
		for (let step = 1; step <= maxSteps; step++) {
			const pair = stepPairForArena(arena, prevGX, prevGZ, dir);
			const checkGX = pair.tx;
			const checkGZ = pair.tz;
			if (arena.isPerimeter(checkGX, checkGZ) || (!arena.cylindricalWrap && !arena.inBounds(checkGX, checkGZ))) {
				break;
			}
			const simJumpStep = currentJumpStep + step;
			const isAirborne = simJumpStep < JUMP_LANDING_INTERVAL;
			const reason = arena.evaluateCollision(checkGX, checkGZ, isAirborne, 0, this.vehicleId);
			if (reason !== 'None') break;
			if (prevAirborne !== isAirborne && arena.evaluateRampCollision(pair.fx, pair.fz, prevAirborne, checkGX, checkGZ, isAirborne) !== 0) {
				break;
			}
			if (isAirborne) {
				const airV = arena.getAirVehicleId(checkGX, checkGZ);
				if (airV !== 0 && airV !== this.vehicleId) break;
			} else {
				const gndV = arena.getGroundVehicleId(checkGX, checkGZ);
				if (gndV !== 0 && gndV !== this.vehicleId) break;
			}
			prevGX = checkGX;
			prevGZ = checkGZ;
			prevAirborne = isAirborne;
			count++;
		}
		return count;
	}

	/**
	 * Fast bounded flood-fill counting how many distinct grid intersections are reachable
	 * after leaving `(startGX, startGZ)` with heading `startDir` (using ground moves,
	 * straight 4-step jumps, and mid-air L-turn jumps), capped at `maxCells`.
	 */
	private countReachableCellsFromGround(
		arena: GridArena,
		startGX: number,
		startGZ: number,
		startDir: CARDINAL_DIR,
		maxCells = GUARDIAN_SAFE_REACH
	): number {
		const matrix = arena.matrix;
		const vToken = nextGuardianVisitToken();
		const cToken = nextGuardianCellToken();
		const cylindrical = arena.cylindricalWrap;
		const span = GRID_SIZE - 1;

		const startCell = startGZ * GRID_SIZE + startGX;
		const startState = (startCell << 2) | startDir;
		guardianVisitStamp[startState] = vToken;
		guardianCellStamp[startCell] = cToken;
		guardianBfsQueue[0] = startState;

		const isGndOk = (cell: number): boolean => {
			if (cell < 0 || cell >= GUARDIAN_NUM_CELLS) return false;
			const gx = cell % GRID_SIZE;
			if (gx <= 0 || gx >= GRID_SIZE - 1) return false;
			if (!cylindrical) {
				const gz = (cell / GRID_SIZE) | 0;
				if (gz <= 0 || gz >= GRID_SIZE - 1) return false;
			}
			const f = matrix[cell];
			if ((f & (GROUND_VEHICLE_MASK | OBSTACLE_LOW_BIT | OBSTACLE_TALL_BIT | POWER_TOWER_BIT)) !== 0) return false;
			if ((f & MINIGAME_SPIRE_OWNER_MASK) !== 0 && this.vehicleId > 0) {
				const spOwner = (f & MINIGAME_SPIRE_OWNER_MASK) >>> MINIGAME_SPIRE_OWNER_SHIFT;
				if (spOwner !== this.vehicleId) return false;
			}
			return true;
		};

		const isAirOk = (cell: number): boolean => {
			if (cell < 0 || cell >= GUARDIAN_NUM_CELLS) return false;
			const gx = cell % GRID_SIZE;
			if (gx <= 0 || gx >= GRID_SIZE - 1) return false;
			if (!cylindrical) {
				const gz = (cell / GRID_SIZE) | 0;
				if (gz <= 0 || gz >= GRID_SIZE - 1) return false;
			}
			const f = matrix[cell];
			if ((f & (AIR_VEHICLE_MASK | OBSTACLE_TALL_BIT | POWER_TOWER_BIT)) !== 0) return false;
			if ((f & MINIGAME_SPIRE_OWNER_MASK) !== 0 && this.vehicleId > 0) {
				const spOwner = (f & MINIGAME_SPIRE_OWNER_MASK) >>> MINIGAME_SPIRE_OWNER_SHIFT;
				if (spOwner !== this.vehicleId) return false;
			}
			return true;
		};

		const stepBfsCell = (cell: number, dir: CARDINAL_DIR): { fromCell: number; toCell: number } => {
			if (!cylindrical) {
				return { fromCell: cell, toCell: cell + GUARDIAN_STEP_OFFSET[dir] };
			}
			const gx = cell % GRID_SIZE;
			let gz = (cell / GRID_SIZE) | 0;
			const dz = GUARDIAN_DZ[dir];
			if (gz === 0 && dz < 0) gz = span;
			else if (gz === span && dz > 0) gz = 0;
			const fromCell = gz * GRID_SIZE + gx;
			return { fromCell, toCell: fromCell + GUARDIAN_STEP_OFFSET[dir] };
		};

		let head = 0;
		let tail = 1;
		let cellCount = 0;

		while (head < tail && cellCount < maxCells) {
			const cur = guardianBfsQueue[head++];
			const dir = cur & 3;
			const cell = cur >> 2;

			for (let t = 0; t < 3; t++) {
				const turnOffset = t === 0 ? 0 : t === 1 ? 1 : -1;
				const ndir = (dir + turnOffset + 4) & 3;
				const s1 = stepBfsCell(cell, ndir);
				const nextCell = s1.toCell;

				// 1. Ground step
				if (isGndOk(nextCell)) {
					const nextState = (nextCell << 2) | ndir;
					if (guardianVisitStamp[nextState] !== vToken) {
						guardianVisitStamp[nextState] = vToken;
						if (guardianCellStamp[nextCell] !== cToken) {
							guardianCellStamp[nextCell] = cToken;
							cellCount++;
							if (cellCount >= maxCells) return cellCount;
						}
						if (tail < guardianBfsQueue.length) {
							guardianBfsQueue[tail++] = nextState;
						}
					}
				}

				// 2. 4-step Jump (straight or mid-air 90-deg turn at step 2)
				if (isAirOk(nextCell) && !arena.hasRampCrossingByCell(s1.fromCell, false, nextCell, true)) {
					const s2 = stepBfsCell(nextCell, ndir);
					const c2 = s2.toCell;
					if (isAirOk(c2)) {
						const s3 = stepBfsCell(c2, ndir);
						const c3 = s3.toCell;
						const s4 = stepBfsCell(c3, ndir);
						const c4 = s4.toCell;
						if (isAirOk(c3) && isAirOk(c4) && isGndOk(c4) && !arena.hasRampCrossingByCell(s4.fromCell, true, c4, false)) {
							const landState = (c4 << 2) | ndir;
							if (guardianVisitStamp[landState] !== vToken) {
								guardianVisitStamp[landState] = vToken;
								if (guardianCellStamp[c4] !== cToken) {
									guardianCellStamp[c4] = cToken;
									cellCount++;
									if (cellCount >= maxCells) return cellCount;
								}
								if (tail < guardianBfsQueue.length) {
									guardianBfsQueue[tail++] = landState;
								}
							}
						}
						for (let s = -1; s <= 1; s += 2) {
							const adir = (ndir + s + 4) & 3;
							const sa3 = stepBfsCell(c2, adir);
							const ac3 = sa3.toCell;
							const sa4 = stepBfsCell(ac3, adir);
							const ac4 = sa4.toCell;
							if (isAirOk(ac3) && isAirOk(ac4) && isGndOk(ac4) && !arena.hasRampCrossingByCell(sa4.fromCell, true, ac4, false)) {
								const alandState = (ac4 << 2) | adir;
								if (guardianVisitStamp[alandState] !== vToken) {
									guardianVisitStamp[alandState] = vToken;
									if (guardianCellStamp[ac4] !== cToken) {
										guardianCellStamp[ac4] = cToken;
										cellCount++;
										if (cellCount >= maxCells) return cellCount;
									}
									if (tail < guardianBfsQueue.length) {
										guardianBfsQueue[tail++] = alandState;
									}
								}
							}
						}
					}
				}
			}
		}

		return cellCount;
	}

	/**
	 * Evaluates the remainder of a jump from airborne state `(gx, gz, dir, jumpStep)` (`jumpStep` in 1..3)
	 * through landing at `JUMP_LANDING_INTERVAL` (4) and subsequent ground reachability.
	 */
	public evaluateBestAirborneLanding(
		arena: GridArena,
		gx: number,
		gz: number,
		dir: CARDINAL_DIR,
		jumpStep: number
	): { valid: boolean; bestTurn: number; bestStrafe: number; reach: number; vacant: number; score: number } {
		const matrix = arena.matrix;
		let bestValid = false;
		let bestTurn = 0;
		let bestStrafe = 0;
		let bestReach = -1;
		let bestVacant = -1;
		let bestScore = -1;

		const tryActions = (actions: readonly number[]): void => {
			for (let i = 0; i < actions.length; i++) {
				const act = actions[i];
				let postX = gx;
				let postZ = gz;
				let ndir = dir;
				let turnVal = 0;
				let strafeVal = 0;

				if (act === 1 || act === -1) {
					turnVal = act;
					ndir = applyTurn(dir, act);
				} else if (act === 2 || act === -2) {
					strafeVal = act > 0 ? 1 : -1;
					const sdir = applyTurn(dir, strafeVal);
					const sp = stepPairForArena(arena, gx, gz, sdir);
					postX = sp.tx;
					postZ = sp.tz;
					if (arena.evaluateCollision(postX, postZ, true, 0, this.vehicleId) !== 'None') continue;
				}

				const stepP = stepPairForArena(arena, postX, postZ, ndir);
				postX = stepP.fx;
				postZ = stepP.fz;
				const nx = stepP.tx;
				const nz = stepP.tz;
				const nextStep = jumpStep + 1;

				if (!arena.inBounds(nx, nz) || arena.evaluateCollision(nx, nz, true, 0, this.vehicleId) !== 'None') continue;
				const isLandingStep = nextStep >= JUMP_LANDING_INTERVAL;
				if (isLandingStep && arena.evaluateRampCollision(postX, postZ, jumpStep > 1, nx, nz, false) !== 0) {
					continue;
				}

				const postIdx = postZ * GRID_SIZE + postX;
				const nextIdx = nz * GRID_SIZE + nx;
				const savedPost = matrix[postIdx];
				const savedNext = matrix[nextIdx];

				if (jumpStep > 1) {
					arena.setAirVehicleId(postX, postZ, this.vehicleId);
				} else if (arena.getGroundVehicleId(postX, postZ) === 0) {
					arena.setGroundVehicleId(postX, postZ, this.vehicleId);
				}

				let candValid = false;
				let candReach = 0;
				let candVacant = 0;
				let candScore = -1;

				if (isLandingStep) {
					// Touchdown at (nx, nz) on the ground
					if (arena.evaluateCollision(nx, nz, false, 0, this.vehicleId) === 'None') {
						arena.setGroundVehicleId(nx, nz, this.vehicleId);
						if (jumpStep > 1) {
							arena.setSegmentRamp(postX, postZ, true, nx, nz, false);
						}
						candReach = this.countReachableCellsFromGround(arena, nx, nz, ndir, GUARDIAN_SAFE_REACH);
						candVacant = this.countVacantIntersectionsFrom(arena, nx, nz, ndir, JUMP_LANDING_INTERVAL, 15);
						if (candReach > 0) {
							candValid = true;
							candScore =
								candReach * 100 +
								candVacant * 4 +
								(act === 0 ? 200 : 0) +
								(strafeVal === 0 ? 10 : 0);
						}
					}
				} else {
					// Still airborne at nextStep (2 or 3)
					arena.setAirVehicleId(nx, nz, this.vehicleId);
					const sub = this.evaluateBestAirborneLanding(arena, nx, nz, ndir, nextStep);
					if (sub.valid) {
						candValid = true;
						candReach = sub.reach;
						candVacant = sub.vacant;
						candScore = sub.score + (act === 0 ? 200 : 0) + (strafeVal === 0 ? 10 : 0);
					}
				}

				matrix[nextIdx] = savedNext;
				matrix[postIdx] = savedPost;

				if (candValid) {
					const isBetter =
						!bestValid ||
						candScore > bestScore ||
						(candScore === bestScore && Math.random() < 0.5);
					if (isBetter) {
						bestValid = true;
						bestTurn = turnVal;
						bestStrafe = strafeVal;
						bestReach = candReach;
						bestVacant = candVacant;
						bestScore = candScore;
					}
					// Fast-exit when straight airborne path (act === 0) already lands with full reachability
					if (act === 0 && candReach >= GUARDIAN_SAFE_REACH) {
						return;
					}
				}
			}
		};

		tryActions([0, 1, -1]);
		if (!bestValid) {
			tryActions([2, -2]);
		}

		return {
			valid: bestValid,
			bestTurn,
			bestStrafe,
			reach: Math.max(0, bestReach),
			vacant: Math.max(0, bestVacant),
			score: bestScore
		};
	}

	/**
	 * Simulates launching a jump from ground intersection `(fromGX, fromGZ)` along `launchDir`.
	 */
	private evaluateJumpTrajectory(
		arena: GridArena,
		fromGX: number,
		fromGZ: number,
		launchDir: CARDINAL_DIR
	): { valid: boolean; reach: number; vacant: number; score: number } {
		const stepP = stepPairForArena(arena, fromGX, fromGZ, launchDir);
		const fx = stepP.fx;
		const fz = stepP.fz;
		const l1x = stepP.tx;
		const l1z = stepP.tz;
		if (
			!arena.inBounds(l1x, l1z) ||
			arena.evaluateCollision(l1x, l1z, true, 0, this.vehicleId) !== 'None' ||
			arena.evaluateRampCollision(fx, fz, false, l1x, l1z, true) !== 0
		) {
			return { valid: false, reach: 0, vacant: 0, score: -1 };
		}

		const matrix = arena.matrix;
		const fromIdx = fz * GRID_SIZE + fx;
		const l1Idx = l1z * GRID_SIZE + l1x;
		const savedFrom = matrix[fromIdx];
		const savedL1 = matrix[l1Idx];

		if (arena.getGroundVehicleId(fx, fz) === 0) {
			arena.setGroundVehicleId(fx, fz, this.vehicleId);
		}
		arena.setAirVehicleId(l1x, l1z, this.vehicleId);
		arena.setSegmentRamp(fx, fz, false, l1x, l1z, true);

		const res = this.evaluateBestAirborneLanding(arena, l1x, l1z, launchDir, 1);

		matrix[l1Idx] = savedL1;
		matrix[fromIdx] = savedFrom;

		return {
			valid: res.valid,
			reach: res.reach,
			vacant: res.vacant,
			score: res.score
		};
	}

	/**
	 * Simulates stepping on the ground from `(fromGX, fromGZ)` (or `(strafeGX, strafeGZ)`) along `moveDir`.
	 */
	private evaluateGroundMove(
		arena: GridArena,
		fromGX: number,
		fromGZ: number,
		moveDir: CARDINAL_DIR,
		strafeGX = fromGX,
		strafeGZ = fromGZ
	): { valid: boolean; reach: number; vacant: number; score: number } {
		if (
			(strafeGX !== fromGX || strafeGZ !== fromGZ) &&
			arena.evaluateCollision(strafeGX, strafeGZ, false, 0, this.vehicleId) !== 'None'
		) {
			return { valid: false, reach: 0, vacant: 0, score: -1 };
		}
		const stepP = stepPairForArena(arena, strafeGX, strafeGZ, moveDir);
		const fx = stepP.fx;
		const fz = stepP.fz;
		const nx = stepP.tx;
		const nz = stepP.tz;
		if (!arena.inBounds(nx, nz) || arena.evaluateCollision(nx, nz, false, 0, this.vehicleId) !== 'None') {
			return { valid: false, reach: 0, vacant: 0, score: -1 };
		}

		const matrix = arena.matrix;
		const fromIdx = fromGZ * GRID_SIZE + fromGX;
		const strafeIdx = fz * GRID_SIZE + fx;
		const nextIdx = nz * GRID_SIZE + nx;
		const savedFrom = matrix[fromIdx];
		const savedStrafe = matrix[strafeIdx];
		const savedNext = matrix[nextIdx];

		if (arena.getGroundVehicleId(fromGX, fromGZ) === 0) {
			arena.setGroundVehicleId(fromGX, fromGZ, this.vehicleId);
		}
		if (arena.getGroundVehicleId(fx, fz) === 0) {
			arena.setGroundVehicleId(fx, fz, this.vehicleId);
		}
		arena.setGroundVehicleId(nx, nz, this.vehicleId);

		let reach = this.countReachableCellsFromGround(arena, nx, nz, moveDir, GUARDIAN_SAFE_REACH);
		if (reach === 0) {
			// Check if an immediate jump (with mid-air turn at L1 or L3) from (nx, nz) can escape
			for (let t = 0; t < 3; t++) {
				const toff = t === 0 ? 0 : t === 1 ? 1 : -1;
				const jdir = applyTurn(moveDir, toff);
				const jres = this.evaluateJumpTrajectory(arena, nx, nz, jdir);
				if (jres.valid && jres.reach > reach) {
					reach = jres.reach;
				}
			}
		}
		const vacant = this.countVacantIntersectionsFrom(arena, nx, nz, moveDir, JUMP_LANDING_INTERVAL, 15);

		matrix[nextIdx] = savedNext;
		matrix[strafeIdx] = savedStrafe;
		matrix[fromIdx] = savedFrom;

		return {
			valid: reach > 0,
			reach,
			vacant,
			score: reach * 100 + vacant * 4
		};
	}

	/**
	 * Evaluates Guardian play style autopilot assistance when vehicle reaches a ground intersection:
	 * 1. If continuing straight on the ground is clear and not a dead-end trap, continue straight.
	 * 2. Prefer jumping forward (`turnDir: 0, jump: true`) over a forward obstacle / trail (even when left/right turns are available) if jumping forward has a safe landing & continuation.
	 * 3. Otherwise choose the safest ground turn (`turnDir: 1 | -1, jump: false`) using multi-step reachability (random 50/50 when both left and right reach open space).
	 * 4. If ground turns are blocked/trapped, choose the safest turn + jump (`turnDir: 1 | -1, jump: true`), or strafe / strafe+jump as fallback.
	 */
	public evaluateGuardianModeAutopilot(arena: GridArena): { turnDir: number; strafeDir?: number; jump: boolean } {
		const fwdPair = stepPairForArena(arena, this.gx, this.gz, this.cardinalDir);
		const fwdGX = fwdPair.tx;
		const fwdGZ = fwdPair.tz;

		const fwdReason = arena.evaluateCollision(fwdGX, fwdGZ, false, 0, this.vehicleId);
		const fwdOccupied =
			arena.getGroundVehicleId(fwdGX, fwdGZ) !== 0 &&
			arena.getGroundVehicleId(fwdGX, fwdGZ) !== this.vehicleId;
		const forwardCrashes = fwdReason !== 'None' || fwdOccupied;
		const isForwardLow = this.isLowObstacle(fwdReason) || (fwdOccupied && fwdReason === 'None');

		let fwdGround = { valid: false, reach: 0, vacant: 0, score: -1 };
		if (!forwardCrashes) {
			fwdGround = this.evaluateGroundMove(arena, this.gx, this.gz, this.cardinalDir);
			if (fwdGround.reach >= GUARDIAN_TRAP_REACH) {
				return { turnDir: 0, strafeDir: 0, jump: false };
			}
		}

		// 1. Prefer jumping obstacle / trail forward (even when left/right ground turns are also available!)
		const jumpFwd = this.evaluateJumpTrajectory(arena, this.gx, this.gz, this.cardinalDir);
		if ((isForwardLow || !forwardCrashes) && jumpFwd.valid && jumpFwd.reach >= GUARDIAN_TRAP_REACH) {
			return { turnDir: 0, strafeDir: 0, jump: true };
		}

		// 2. Evaluate ground turns Left (+1) and Right (-1)
		const leftDir = applyTurn(this.cardinalDir, 1);
		const rightDir = applyTurn(this.cardinalDir, -1);
		const leftGround = this.evaluateGroundMove(arena, this.gx, this.gz, leftDir);
		const rightGround = this.evaluateGroundMove(arena, this.gx, this.gz, rightDir);

		if (leftGround.reach >= GUARDIAN_SAFE_REACH && rightGround.reach >= GUARDIAN_SAFE_REACH) {
			if (leftGround.vacant >= 2 && rightGround.vacant === 0) {
				return { turnDir: 1, strafeDir: 0, jump: false };
			}
			if (rightGround.vacant >= 2 && leftGround.vacant === 0) {
				return { turnDir: -1, strafeDir: 0, jump: false };
			}
			return { turnDir: Math.random() < 0.5 ? 1 : -1, strafeDir: 0, jump: false };
		}
		if (leftGround.reach >= GUARDIAN_TRAP_REACH || rightGround.reach >= GUARDIAN_TRAP_REACH) {
			if (leftGround.reach > rightGround.reach) {
				return { turnDir: 1, strafeDir: 0, jump: false };
			}
			if (rightGround.reach > leftGround.reach) {
				return { turnDir: -1, strafeDir: 0, jump: false };
			}
			return { turnDir: Math.random() < 0.5 ? 1 : -1, strafeDir: 0, jump: false };
		}

		// 3. Evaluate turn + jump Left (+1) and Right (-1)
		const jumpLeft = this.evaluateJumpTrajectory(arena, this.gx, this.gz, leftDir);
		const jumpRight = this.evaluateJumpTrajectory(arena, this.gx, this.gz, rightDir);

		if (jumpLeft.reach >= GUARDIAN_SAFE_REACH && jumpRight.reach >= GUARDIAN_SAFE_REACH) {
			return { turnDir: Math.random() < 0.5 ? 1 : -1, strafeDir: 0, jump: true };
		}
		if (jumpLeft.reach >= GUARDIAN_TRAP_REACH || jumpRight.reach >= GUARDIAN_TRAP_REACH) {
			if (jumpLeft.reach > jumpRight.reach) {
				return { turnDir: 1, strafeDir: 0, jump: true };
			}
			if (jumpRight.reach > jumpLeft.reach) {
				return { turnDir: -1, strafeDir: 0, jump: true };
			}
			return { turnDir: Math.random() < 0.5 ? 1 : -1, strafeDir: 0, jump: true };
		}

		// 4. Tight pocket / fallback: evaluate strafe & strafe+jump, and pick the option with maximum reach
		const strafeLPair = stepPairForArena(arena, this.gx, this.gz, leftDir);
		const strafeLGX = strafeLPair.tx;
		const strafeLGZ = strafeLPair.tz;
		const strafeRPair = stepPairForArena(arena, this.gx, this.gz, rightDir);
		const strafeRGX = strafeRPair.tx;
		const strafeRGZ = strafeRPair.tz;

		const strafeLGround = this.evaluateGroundMove(arena, this.gx, this.gz, this.cardinalDir, strafeLGX, strafeLGZ);
		const strafeRGround = this.evaluateGroundMove(arena, this.gx, this.gz, this.cardinalDir, strafeRGX, strafeRGZ);
		const strafeLJump =
			arena.evaluateCollision(strafeLGX, strafeLGZ, false, 0, this.vehicleId) === 'None'
				? this.evaluateJumpTrajectory(arena, strafeLGX, strafeLGZ, this.cardinalDir)
				: { valid: false, reach: 0, vacant: 0, score: -1 };
		const strafeRJump =
			arena.evaluateCollision(strafeRGX, strafeRGZ, false, 0, this.vehicleId) === 'None'
				? this.evaluateJumpTrajectory(arena, strafeRGX, strafeRGZ, this.cardinalDir)
				: { valid: false, reach: 0, vacant: 0, score: -1 };

		const fallbacks: { turnDir: number; strafeDir: number; jump: boolean; valid: boolean; reach: number; score: number }[] = [
			{ turnDir: 0, strafeDir: 0, jump: true, valid: jumpFwd.valid, reach: jumpFwd.reach, score: jumpFwd.score + 50 },
			{ turnDir: 0, strafeDir: 0, jump: false, valid: !forwardCrashes && fwdGround.valid, reach: fwdGround.reach, score: fwdGround.score },
			{ turnDir: 1, strafeDir: 0, jump: false, valid: leftGround.valid, reach: leftGround.reach, score: leftGround.score },
			{ turnDir: -1, strafeDir: 0, jump: false, valid: rightGround.valid, reach: rightGround.reach, score: rightGround.score },
			{ turnDir: 1, strafeDir: 0, jump: true, valid: jumpLeft.valid, reach: jumpLeft.reach, score: jumpLeft.score },
			{ turnDir: -1, strafeDir: 0, jump: true, valid: jumpRight.valid, reach: jumpRight.reach, score: jumpRight.score },
			{ turnDir: 0, strafeDir: 1, jump: false, valid: strafeLGround.valid, reach: strafeLGround.reach, score: strafeLGround.score },
			{ turnDir: 0, strafeDir: -1, jump: false, valid: strafeRGround.valid, reach: strafeRGround.reach, score: strafeRGround.score },
			{ turnDir: 0, strafeDir: 1, jump: true, valid: strafeLJump.valid, reach: strafeLJump.reach, score: strafeLJump.score },
			{ turnDir: 0, strafeDir: -1, jump: true, valid: strafeRJump.valid, reach: strafeRJump.reach, score: strafeRJump.score }
		];

		let bestFb: { turnDir: number; strafeDir: number; jump: boolean; reach: number; score: number } | null = null;
		for (let i = 0; i < fallbacks.length; i++) {
			const fb = fallbacks[i];
			if (!fb.valid) continue;
			if (!bestFb || fb.reach > bestFb.reach || (fb.reach === bestFb.reach && fb.score > bestFb.score)) {
				bestFb = fb;
			}
		}
		if (bestFb) {
			return { turnDir: bestFb.turnDir, strafeDir: bestFb.strafeDir, jump: bestFb.jump };
		}

		// Last-ditch survival if every multi-step reach is 0: pick any 1-step non-crashing move (preferring jump forward)
		if (
			this.isAirTileClear(arena, fwdGX, fwdGZ) &&
			arena.evaluateRampCollision(fwdPair.fx, fwdPair.fz, false, fwdGX, fwdGZ, true) === 0
		) {
			return { turnDir: 0, strafeDir: 0, jump: true };
		}
		if (this.isGroundTileClear(arena, strafeLGX, strafeLGZ)) {
			return { turnDir: 1, strafeDir: 0, jump: false };
		}
		if (this.isGroundTileClear(arena, strafeRGX, strafeRGZ)) {
			return { turnDir: -1, strafeDir: 0, jump: false };
		}
		return { turnDir: 0, strafeDir: 0, jump: false };
	}

	/**
	 * Processes a client turn / jump request according to the authoritative queue rules:
	 * - Turns & strafes: before the approaching intersection (ground or airborne) at most MAX_QUEUED_TURNS (2)
	 *   action requests are accepted. The 1st executes at the approaching intersection, the 2nd
	 *   at the subsequent intersection (two lefts = U-turn); a 3rd action request is ignored.
	 * - Jumps: only one jump request before the approaching ground intersection is accepted;
	 *   a second jump request is ignored.
	 */
	public handleRequest(req: DriveRequest): void {
		if (typeof req.slowdown === 'boolean') {
			this.slowdown = req.slowdown;
		}
		if (typeof req.speedup === 'boolean') {
			this.speedup = req.speedup;
		}

		if (this.collided) {
			return;
		}

		let turnDir = req.turnDir === 1 || req.turnDir === -1 ? req.turnDir : 0;
		if (typeof req.targetDir === 'number' && req.targetDir >= 0 && req.targetDir <= 3) {
			turnDir = relativeTurnTo(this.getProjectedHeading(), req.targetDir);
		}

		if (
			turnDir !== 0 &&
			this.reqTurnCount < MAX_QUEUED_TURNS &&
			this.turnQueue.length < MAX_QUEUED_TURNS
		) {
			this.reqTurnCount++;
			// 1 / -1 = left / right turn; 2 / -2 = left / right strafe
			this.turnQueue.push(req.strafe ? turnDir * 2 : turnDir);
		}

		if (req.jump && this.reqJumpCount < 1 && !this.pendingJump) {
			this.reqJumpCount++;
			this.pendingJump = true;
		}
	}

	/**
	 * Updates `speedpadBoosted` and normal/speedpad ceiling when leaving an intersection.
	 * While braking (`slowdown` or `autoBraking`), clears speedpad boost without clamping `speed`
	 * to `0` so the vehicle decelerates smoothly down to a stop before rewinding.
	 */
	public syncSpeedpadStateAtIntersection(arena: GridArena): void {
		if (this.slowdown || this.autoBraking) {
			this.speedpadBoosted = false;
			return;
		}
		const isPad = arena.hasSpeedpad(this.gx, this.gz, this.cardinalDir);
		const normalCap = this.getEffectiveMaxSpeed();
		if (isPad) {
			this.speedpadBoosted = true;
			this.speed = normalCap * SPEEDPAD_BOOST_MULTIPLIER;
		} else {
			this.speedpadBoosted = false;
			this.speed = Math.min(this.speed, normalCap);
		}
	}

	/** Computes the updated speed after integrating `frameTime` seconds of acceleration/braking. */
	public computeSteppedSpeed(frameTime: number): number {
		if (!this.autoBraking || this.speed <= 0.0) {
			this.autoBrakeDecel = 0.0;
		} else if (this.autoBrakeDecel <= 0.0) {
			// Stop to 0 m/s within ~0.333 seconds regardless of current speed when chat/menu auto-brake engages
			this.autoBrakeDecel = Math.max(this.decel, this.speed * 3.0);
		}
		const effectiveMaxSpeed = this.getEffectiveMaxSpeed();
		const targetMaxSpeed = this.speedpadBoosted ? effectiveMaxSpeed * SPEEDPAD_BOOST_MULTIPLIER : effectiveMaxSpeed;
		const braking = this.slowdown || this.autoBraking;
		// Auto-braking uses speed-scaled decel for ~0.333s stops; overspeed release decays briskly; manual braking uses `this.decel`.
		const activeDecel = this.autoBraking
			? Math.max(this.decel, this.autoBrakeDecel)
			: !braking && this.speed > targetMaxSpeed
			? Math.max(this.decel, 40.0)
			: this.decel;
		const activeAccel = (this.speedup || this.speedpadBoosted) ? Math.max(this.accel, 40.0) : this.accel;

		if (this.speed > targetMaxSpeed) {
			return Math.max(targetMaxSpeed, this.speed - activeDecel * frameTime);
		}
		if (this.speed < targetMaxSpeed) {
			return Math.min(targetMaxSpeed, this.speed + activeAccel * frameTime);
		}
		return this.speed;
	}

	private wrapAtOutwardSeam(arena: GridArena): boolean {
		if (!arena.cylindricalWrap) return false;
		const span = arena.size - 1;
		const dz = dirDeltaZ(this.cardinalDir);
		if (this.gz <= 0 && dz < 0) {
			this.gz = span;
			return true;
		}
		if (this.gz >= span && dz > 0) {
			this.gz = 0;
			return true;
		}
		return false;
	}

	/**
	 * Advances the vehicle along the grid by frameTime seconds and returns any grid intersection
	 * events (turns, jumps, landings, collisions) that occurred during this step.
	 * When `shouldStopAtArrival` returns true for an arrived intersection `(gx, gz)`, stepping stops
	 * cleanly on that cell without evaluating/claiming the next forward segment (used for finish-parking
	 * objectives such as sector mini-game spires and final restore keys so trails/walls 1 cell past
	 * the objective cannot cause a spurious crash before collection).
	 */
	public step(
		arena: GridArena,
		frameTime: number,
		claimedOut?: ClaimedSegment[],
		shouldStopAtArrival?: (gx: number, gz: number) => boolean
	): GridIntersectionEvent[] {
		const events: GridIntersectionEvent[] = [];
		if (this.collided) {
			return events;
		}

		this.speed = this.computeSteppedSpeed(frameTime);
		let remainingDist = this.speed * frameTime;
		if (remainingDist <= 0.0) {
			if (this.trailDrainRate > 0.0 || this.trailLengthLimit > this.trailCap) {
				this.advanceTrailLengthLimit(0.0, frameTime);
				this.trimTrailTail(arena, this.odometer);
			}
			return events;
		}

		while (remainingDist > 0.0 && !this.collided) {
			// When starting to leave intersection (gx, gz), evaluate collision with the
			// approached intersection (gx + dx, gz + dz) and claim both (gx, gz) and (gx + dx, gz + dz).
			if (!this.segmentClaimed) {
				const preWrapWorldX = this.getWorldX(arena);
				const preWrapWorldZ = this.getWorldZ(arena);
				if (this.wrapAtOutwardSeam(arena)) {
					events.push({
						gx: this.gx,
						gz: this.gz,
						worldX: this.getWorldX(arena),
						worldZ: this.getWorldZ(arena),
						arriveWorldX: preWrapWorldX,
						arriveWorldZ: preWrapWorldZ,
						dist: this.odometer,
						landed: false,
						turnDir: 0,
						newCardinalDir: this.cardinalDir,
						jumped: false,
						cpuJumped: this.cpuJumped,
						collided: false,
						wrapped: true,
						collisionReason: 'None'
					});
				}
				this.syncSpeedpadStateAtIntersection(arena);

				const leaveReason = this.claimCurrentSegment(arena, claimedOut);
				if (leaveReason !== 'None') {
					events.push({
						gx: this.gx,
						gz: this.gz,
						worldX: this.getWorldX(arena),
						worldZ: this.getWorldZ(arena),
						dist: this.odometer,
						landed: false,
						turnDir: 0,
						newCardinalDir: this.cardinalDir,
						jumped: false,
						cpuJumped: this.cpuJumped,
						collided: true,
						collisionReason: leaveReason
					});
					break;
				}
			}

			const distToNext = (1.0 - this.segmentProgress) * arena.spacing;

			if (remainingDist >= distToNext) {
				const prevSpeed = this.speed;
				// Advance to the exact next grid intersection
				remainingDist -= distToNext;
				this.odometer += distToNext;
				this.advanceTrailLengthLimit(distToNext, this.speed > 1e-4 ? distToNext / this.speed : 0.0);
				const arriveDX = dirDeltaX(this.cardinalDir);
				const arriveDZ = dirDeltaZ(this.cardinalDir);
				this.gx += arriveDX;
				this.gz += arriveDZ;
				this.segmentProgress = 0.0;
				this.segmentClaimed = false;

				let worldX = arena.gridToWorldX(this.gx);
				let worldZ = arena.gridToWorldZ(this.gz);
				const arriveWorldX = worldX;
				const arriveWorldZ = worldZ;
				let preStrafeWorldX: number | undefined;
				let preStrafeWorldZ: number | undefined;

				let landedHere = false;
				if (this.airborne && this.jumpStep >= JUMP_LANDING_INTERVAL) {
					// Touch down on the landing intersection (4th intersection from launch).
					this.airborne = false;
					this.jumpStep = 0;
					this.jumpLaunchDist = -1.0;
					this.cpuJumped = false;
					landedHere = true;

					// Clear any air vehicle claim on the landing intersection (landing is on the ground)
					if (arena.getAirVehicleId(this.gx, this.gz) === this.vehicleId) {
						arena.setAirVehicleId(this.gx, this.gz, 0);
					}

					// Evaluate ground collision at the landing intersection itself before allowing
					// any queued turn, strafe, or jump to execute on touchdown.
					const landReason = arena.evaluateCollision(this.gx, this.gz, false, 0, this.vehicleId);
					if (landReason !== 'None') {
						this.collided = true;
						this.collisionReason = landReason;
						this.collidedAtGX = this.gx;
						this.collidedAtGZ = this.gz;
						this.collidedWithVehicleId =
							landReason === 'Trail' ? arena.getGroundVehicleId(this.gx, this.gz) : 0;
						events.push({
							gx: this.gx,
							gz: this.gz,
							worldX,
							worldZ,
							dist: this.odometer,
							landed: true,
							turnDir: 0,
							newCardinalDir: this.cardinalDir,
							jumped: false,
							collided: true,
							collisionReason: landReason
						});
						break;
					}
				}

				let wrappedHere = false;
				if (arena.cylindricalWrap) {
					const span = arena.size - 1;
					if (this.gz >= span && arriveDZ > 0) {
						this.gz = 0;
						wrappedHere = true;
					} else if (this.gz <= 0 && arriveDZ < 0) {
						this.gz = span;
						wrappedHere = true;
					}
					if (wrappedHere) {
						worldZ = arena.gridToWorldZ(this.gz);
					}
				}

				if (shouldStopAtArrival && shouldStopAtArrival(this.gx, this.gz)) {
					if (this.airborne) {
						this.jumpStep++;
					}
					events.push({
						gx: this.gx,
						gz: this.gz,
						worldX,
						worldZ,
						arriveWorldX,
						arriveWorldZ,
						dist: this.odometer,
						landed: landedHere,
						turnDir: 0,
						newCardinalDir: this.cardinalDir,
						jumped: false,
						cpuJumped: this.cpuJumped,
						collided: false,
						wrapped: wrappedHere,
						collisionReason: 'None'
					});
					break;
				}

				let executedTurn = 0;
				let executedStrafe = 0;
				let executedJump = false;

				if (!this.airborne) {
					// Vehicle is on the ground at this intersection (either was driving on the ground
					// or just landed here). Reset per-approach counters and execute the next queued
					// turn/strafe and queued jump simultaneously!
					this.reqTurnCount = 0;
					this.reqJumpCount = 0;

					const preIntGX = this.gx;
					const preIntGZ = this.gz;
					const preIntDir = this.cardinalDir;
					const preIntWorldX = worldX;
					const preIntWorldZ = worldZ;
					const preIntWrapped = wrappedHere;

					if (this.turnQueue.length > 0) {
						const queuedAction = this.turnQueue.shift() as number;
						if (queuedAction === 1 || queuedAction === -1) {
							executedTurn = queuedAction;
							this.cardinalDir = applyTurn(this.cardinalDir, executedTurn);
						} else if (queuedAction === 2 || queuedAction === -2) {
							const reqStrafeDir = queuedAction > 0 ? 1 : -1;
							const sideCardinal = applyTurn(this.cardinalDir, reqStrafeDir);
							const sp = stepPairForArena(arena, this.gx, this.gz, sideCardinal);
							const targetGX = sp.tx;
							const targetGZ = sp.tz;

							preStrafeWorldX = worldX;
							preStrafeWorldZ = worldZ;
							executedStrafe = reqStrafeDir;
							if (sp.fz !== this.gz) wrappedHere = true;
							this.gx = targetGX;
							this.gz = targetGZ;
							worldX = arena.gridToWorldX(this.gx);
							worldZ = arena.gridToWorldZ(this.gz);

							const strafeLandReason = arena.evaluateCollision(this.gx, this.gz, false, 0, this.vehicleId);
							if (strafeLandReason !== 'None') {
								if (this.guardianMode) {
									// In Guardian Mode, cancel a ground strafe that lands directly on an obstacle/wall
									this.gx = preIntGX;
									this.gz = preIntGZ;
									worldX = preIntWorldX;
									worldZ = preIntWorldZ;
									wrappedHere = preIntWrapped;
									preStrafeWorldX = undefined;
									preStrafeWorldZ = undefined;
									executedStrafe = 0;
									this.purgeInput();
								} else {
									this.collided = true;
									this.collisionReason = strafeLandReason;
									this.collidedAtGX = this.gx;
									this.collidedAtGZ = this.gz;
									this.collidedWithVehicleId =
										strafeLandReason === 'Trail' ? arena.getGroundVehicleId(this.gx, this.gz) : 0;
									events.push({
										gx: this.gx,
										gz: this.gz,
										worldX,
										worldZ,
										arriveWorldX,
										arriveWorldZ,
										preStrafeWorldX,
										preStrafeWorldZ,
										dist: this.odometer,
										landed: landedHere,
										turnDir: 0,
										strafeDir: executedStrafe,
										newCardinalDir: this.cardinalDir,
										jumped: false,
										collided: true,
										wrapped: wrappedHere,
										collisionReason: strafeLandReason
									});
									break;
								}
							}
							if (executedStrafe !== 0 && shouldStopAtArrival && shouldStopAtArrival(this.gx, this.gz)) {
								events.push({
									gx: this.gx,
									gz: this.gz,
									worldX,
									worldZ,
									arriveWorldX,
									arriveWorldZ,
									preStrafeWorldX,
									preStrafeWorldZ,
									dist: this.odometer,
									landed: landedHere,
									turnDir: 0,
									strafeDir: executedStrafe,
									newCardinalDir: this.cardinalDir,
									jumped: false,
									cpuJumped: this.cpuJumped,
									collided: false,
									wrapped: wrappedHere,
									collisionReason: 'None'
								});
								break;
							}
						}
					}

					if (this.pendingJump) {
						this.pendingJump = false;
						this.airborne = true;
						this.jumpStep = 1;
						this.jumpLaunchDist = this.odometer;
						this.cpuJumped = false;
						executedJump = true;
					}

					if (this.autoJumpMode && !executedJump && !this.airborne) {
						// Auto Jump mode: only action it takes is to inject a jump over low obstacles
						// and ground trails if a crash would otherwise occur (looks 1 intersection ahead,
						// considering left or right intersection if user queued a turn).
						const fwdPair = stepPairForArena(arena, this.gx, this.gz, this.cardinalDir);
						const fwdGX = fwdPair.tx;
						const fwdGZ = fwdPair.tz;
						const collisionReason = arena.evaluateCollision(fwdGX, fwdGZ, false, 0, this.vehicleId);
						const fwdOccupied =
							arena.getGroundVehicleId(fwdGX, fwdGZ) !== 0 &&
							arena.getGroundVehicleId(fwdGX, fwdGZ) !== this.vehicleId;
						const isCrashOverLowOrTrail =
							collisionReason === 'Trail' ||
							this.isLowObstacle(collisionReason) ||
							(fwdOccupied && collisionReason === 'None');

						if (
							isCrashOverLowOrTrail &&
							this.isAirTileClear(arena, fwdGX, fwdGZ) &&
							arena.evaluateRampCollision(fwdPair.fx, fwdPair.fz, false, fwdGX, fwdGZ, true) === 0
						) {
							this.pendingJump = false;
							this.airborne = true;
							this.jumpStep = 1;
							this.jumpLaunchDist = this.odometer;
							this.cpuJumped = true;
							executedJump = true;
						}
					}

					if (this.guardianMode) {
						// If player executed a turn (or strafe) directly into a low obstacle / trail
						// and hasn't requested a jump, auto-jump over it!
						if ((executedTurn !== 0 || executedStrafe !== 0) && !executedJump) {
							const turnFwdPair = stepPairForArena(arena, this.gx, this.gz, this.cardinalDir);
							const turnFwdGX = turnFwdPair.tx;
							const turnFwdGZ = turnFwdPair.tz;
							const turnFwdReason = arena.evaluateCollision(turnFwdGX, turnFwdGZ, false, 0, this.vehicleId);
							const turnFwdOccupied =
								arena.getGroundVehicleId(turnFwdGX, turnFwdGZ) !== 0 &&
								arena.getGroundVehicleId(turnFwdGX, turnFwdGZ) !== this.vehicleId;
							const isTurnIntoLow =
								this.isLowObstacle(turnFwdReason) ||
								(turnFwdOccupied && turnFwdReason === 'None');
							if (
								isTurnIntoLow &&
								this.isAirTileClear(arena, turnFwdGX, turnFwdGZ) &&
								arena.evaluateRampCollision(turnFwdPair.fx, turnFwdPair.fz, false, turnFwdGX, turnFwdGZ, true) === 0
							) {
								this.pendingJump = false;
								this.airborne = true;
								this.jumpStep = 1;
								this.jumpLaunchDist = this.odometer;
								this.cpuJumped = true;
								executedJump = true;
								this.purgeInput();
							}
						}

						// Verify that any player-initiated turn/strafe/jump does not lead into an immediate crash
						// or inescapable trap; if it does, revert and let Guardian Mode autopilot choose a safe path.
						if (executedTurn !== 0 || executedStrafe !== 0 || executedJump) {
							let playerMoveSafe = false;
							if (executedJump) {
								const jCheck = this.evaluateJumpTrajectory(arena, this.gx, this.gz, this.cardinalDir);
								playerMoveSafe = jCheck.valid && jCheck.reach >= GUARDIAN_TRAP_REACH;
								if (!playerMoveSafe && jCheck.valid) {
									// Allow if no other option from pre-intersection is better
									const postActionGX = this.gx;
									const postActionGZ = this.gz;
									const postActionDir = this.cardinalDir;
									this.gx = preIntGX;
									this.gz = preIntGZ;
									this.cardinalDir = preIntDir;
									const alt = this.evaluateGuardianModeAutopilot(arena);
									if (alt.turnDir === executedTurn && (alt.strafeDir || 0) === executedStrafe && alt.jump === executedJump) {
										playerMoveSafe = true;
									}
									this.gx = postActionGX;
									this.gz = postActionGZ;
									this.cardinalDir = postActionDir;
								}
							} else {
								const gCheck = this.evaluateGroundMove(
									arena,
									preIntGX,
									preIntGZ,
									this.cardinalDir,
									this.gx,
									this.gz
								);
								playerMoveSafe = gCheck.valid && gCheck.reach >= GUARDIAN_TRAP_REACH;
							}

							if (!playerMoveSafe) {
								this.gx = preIntGX;
								this.gz = preIntGZ;
								this.cardinalDir = preIntDir;
								worldX = preIntWorldX;
								worldZ = preIntWorldZ;
								wrappedHere = preIntWrapped;
								preStrafeWorldX = undefined;
								preStrafeWorldZ = undefined;
								executedTurn = 0;
								executedStrafe = 0;
								executedJump = false;
								this.airborne = false;
								this.jumpStep = 0;
								this.jumpLaunchDist = -1.0;
								this.cpuJumped = false;
								this.purgeInput();
							}
						}
					}

					// Guardian play style autopilot assistance (auto jump low obstacles/trails forward, auto turn around barriers when player inputted nothing)
					if (this.guardianMode) {
						if (executedTurn === 0 && executedStrafe === 0 && !executedJump) {
							const assist = this.evaluateGuardianModeAutopilot(arena);
							let assisted = false;
							if (assist.turnDir !== 0) {
								executedTurn = assist.turnDir;
								this.cardinalDir = applyTurn(this.cardinalDir, executedTurn);
								assisted = true;
							}
							if (assist.strafeDir && assist.strafeDir !== 0) {
								const sideCardinal = applyTurn(this.cardinalDir, assist.strafeDir);
								const sp = stepPairForArena(arena, this.gx, this.gz, sideCardinal);
								const targetGX = sp.tx;
								const targetGZ = sp.tz;
								if (arena.inBounds(targetGX, targetGZ) && arena.evaluateCollision(targetGX, targetGZ, false, 0, this.vehicleId) === 'None') {
									preStrafeWorldX = worldX;
									preStrafeWorldZ = worldZ;
									executedStrafe = assist.strafeDir;
									if (sp.fz !== this.gz) wrappedHere = true;
									this.gx = targetGX;
									this.gz = targetGZ;
									worldX = arena.gridToWorldX(this.gx);
									worldZ = arena.gridToWorldZ(this.gz);
									assisted = true;
								}
							}
							if (assist.jump) {
								this.pendingJump = false;
								this.airborne = true;
								this.jumpStep = 1;
								this.jumpLaunchDist = this.odometer;
								this.cpuJumped = true;
								executedJump = true;
								assisted = true;
							}
							if (assisted) {
								this.purgeInput();
							}
						}
					}
				} else {
					// Still airborne clearing an obstacle intersection (L+1, L+2, ..., L+(N-1)).
					// Reset per-approach turn counter so player can queue a turn/strafe for this intersection
					this.reqTurnCount = 0;

					const preAirGX = this.gx;
					const preAirGZ = this.gz;
					const preAirDir = this.cardinalDir;
					const preAirWorldX = worldX;
					const preAirWorldZ = worldZ;
					const preAirWrapped = wrappedHere;

					// Turns and strafes while jumping are queued and executed at the next intersection,
					// similar to when vehicle is on the ground (no wait-for-wall requirement).
					if (this.turnQueue.length > 0) {
						const queuedAction = this.turnQueue.shift() as number;
						if (queuedAction === 1 || queuedAction === -1) {
							executedTurn = queuedAction;
							this.cardinalDir = applyTurn(this.cardinalDir, executedTurn);
						} else if (queuedAction === 2 || queuedAction === -2) {
							const reqStrafeDir = queuedAction > 0 ? 1 : -1;
							const sideCardinal = applyTurn(this.cardinalDir, reqStrafeDir);
							const sp = stepPairForArena(arena, this.gx, this.gz, sideCardinal);
							const targetGX = sp.tx;
							const targetGZ = sp.tz;

							preStrafeWorldX = worldX;
							preStrafeWorldZ = worldZ;
							executedStrafe = reqStrafeDir;
							if (sp.fz !== this.gz) wrappedHere = true;
							this.gx = targetGX;
							this.gz = targetGZ;
							worldX = arena.gridToWorldX(this.gx);
							worldZ = arena.gridToWorldZ(this.gz);

							const strafeAirReason = arena.evaluateCollision(this.gx, this.gz, true, 0, this.vehicleId);
							if (strafeAirReason !== 'None') {
								if (this.guardianMode) {
									this.gx = preAirGX;
									this.gz = preAirGZ;
									worldX = preAirWorldX;
									worldZ = preAirWorldZ;
									wrappedHere = preAirWrapped;
									preStrafeWorldX = undefined;
									preStrafeWorldZ = undefined;
									executedStrafe = 0;
									this.purgeInput();
								} else {
									this.collided = true;
									this.collisionReason = strafeAirReason;
									this.collidedAtGX = this.gx;
									this.collidedAtGZ = this.gz;
									this.collidedWithVehicleId =
										strafeAirReason === 'Trail' ? arena.getAirVehicleId(this.gx, this.gz) : 0;
									events.push({
										gx: this.gx,
										gz: this.gz,
										worldX,
										worldZ,
										arriveWorldX,
										arriveWorldZ,
										preStrafeWorldX,
										preStrafeWorldZ,
										dist: this.odometer,
										landed: false,
										turnDir: 0,
										strafeDir: executedStrafe,
										newCardinalDir: this.cardinalDir,
										jumped: false,
										collided: true,
										wrapped: wrappedHere,
										collisionReason: strafeAirReason
									});
									break;
								}
							}
							if (executedStrafe !== 0 && shouldStopAtArrival && shouldStopAtArrival(this.gx, this.gz)) {
								this.jumpStep++;
								events.push({
									gx: this.gx,
									gz: this.gz,
									worldX,
									worldZ,
									arriveWorldX,
									arriveWorldZ,
									preStrafeWorldX,
									preStrafeWorldZ,
									dist: this.odometer,
									landed: false,
									turnDir: 0,
									strafeDir: executedStrafe,
									newCardinalDir: this.cardinalDir,
									jumped: false,
									cpuJumped: this.cpuJumped,
									collided: false,
									wrapped: wrappedHere,
									collisionReason: 'None'
								});
								break;
							}
						}
					}

					if (this.guardianMode) {
						// If player executed a mid-air turn or strafe, verify it leads to a safe landing;
						// otherwise revert it so mid-air Guardian Mode autopilot can steer safely.
						if (executedTurn !== 0 || executedStrafe !== 0) {
							const stepP = stepPairForArena(arena, this.gx, this.gz, this.cardinalDir);
							const nextGX = stepP.tx;
							const nextGZ = stepP.tz;
							const nextStep = this.jumpStep + 1;
							let airMoveSafe = false;
							if (arena.inBounds(nextGX, nextGZ) && arena.evaluateCollision(nextGX, nextGZ, true, 0, this.vehicleId) === 'None') {
								if (nextStep >= JUMP_LANDING_INTERVAL) {
									if (
										arena.evaluateRampCollision(stepP.fx, stepP.fz, this.jumpStep > 1, nextGX, nextGZ, false) === 0 &&
										arena.evaluateCollision(nextGX, nextGZ, false, 0, this.vehicleId) === 'None'
									) {
										const r = this.countReachableCellsFromGround(arena, nextGX, nextGZ, this.cardinalDir, GUARDIAN_SAFE_REACH);
										airMoveSafe = r >= GUARDIAN_TRAP_REACH;
									}
								} else {
									const sub = this.evaluateBestAirborneLanding(arena, nextGX, nextGZ, this.cardinalDir, nextStep);
									airMoveSafe = sub.valid && sub.reach >= GUARDIAN_TRAP_REACH;
								}
							}
							if (!airMoveSafe) {
								this.gx = preAirGX;
								this.gz = preAirGZ;
								this.cardinalDir = preAirDir;
								worldX = preAirWorldX;
								worldZ = preAirWorldZ;
								wrappedHere = preAirWrapped;
								preStrafeWorldX = undefined;
								preStrafeWorldZ = undefined;
								executedTurn = 0;
								executedStrafe = 0;
								this.purgeInput();
							}
						}
					}

					if (this.guardianMode) {
						// Guardian play style autopilot mid-air collision & landing assistance (when player gave no input):
						// Evaluates all remaining airborne steps through touchdown (step 4) and post-landing reachability.
						if (executedTurn === 0 && executedStrafe === 0) {
							const airPlan = this.evaluateBestAirborneLanding(
								arena,
								this.gx,
								this.gz,
								this.cardinalDir,
								this.jumpStep
							);
							let airAssisted = false;
							if (airPlan.valid) {
								if (airPlan.bestTurn !== 0) {
									executedTurn = airPlan.bestTurn;
									this.cardinalDir = applyTurn(this.cardinalDir, executedTurn);
									airAssisted = true;
								} else if (airPlan.bestStrafe !== 0) {
									const sideCardinal = applyTurn(this.cardinalDir, airPlan.bestStrafe);
									const sp = stepPairForArena(arena, this.gx, this.gz, sideCardinal);
									const targetGX = sp.tx;
									const targetGZ = sp.tz;
									if (arena.inBounds(targetGX, targetGZ) && arena.evaluateCollision(targetGX, targetGZ, true, 0, this.vehicleId) === 'None') {
										preStrafeWorldX = worldX;
										preStrafeWorldZ = worldZ;
										executedStrafe = airPlan.bestStrafe;
										if (sp.fz !== this.gz) wrappedHere = true;
										this.gx = targetGX;
										this.gz = targetGZ;
										worldX = arena.gridToWorldX(this.gx);
										worldZ = arena.gridToWorldZ(this.gz);
										airAssisted = true;
									}
								}
							} else {
								// Fallback if all multi-step landings are trapped: pick direction with most vacant intersections
								const fwdVacant = this.countVacantIntersections(arena, this.cardinalDir, this.jumpStep);
								if (fwdVacant === 0) {
									const leftAirDir = applyTurn(this.cardinalDir, 1);
									const rightAirDir = applyTurn(this.cardinalDir, -1);
									const leftVacant = this.countVacantIntersections(arena, leftAirDir, this.jumpStep);
									const rightVacant = this.countVacantIntersections(arena, rightAirDir, this.jumpStep);
									const airAutoTurn =
										leftVacant > rightVacant
											? 1
											: rightVacant > leftVacant
											? -1
											: Math.random() < 0.5
											? 1
											: -1;
									executedTurn = airAutoTurn;
									this.cardinalDir = applyTurn(this.cardinalDir, airAutoTurn);
									airAssisted = true;
								}
							}
							if (airAssisted) {
								this.purgeInput();
							}
						}
					}

					// Advance to the next jump interval while keeping remaining queued turns & jump
					// for execution at subsequent intersections or the landing intersection.
					this.jumpStep++;
				}

				if (this.wrapAtOutwardSeam(arena)) {
					wrappedHere = true;
					worldX = arena.gridToWorldX(this.gx);
					worldZ = arena.gridToWorldZ(this.gz);
				}

				this.syncSpeedpadStateAtIntersection(arena);

				// Rescale remaining distance for the new speed
				if (remainingDist > 0.0 && prevSpeed > 0.0 && this.speed !== prevSpeed) {
					const remainingTime = remainingDist / prevSpeed;
					remainingDist = remainingTime * this.speed;
				}

				// Sample overhead air-trail BEFORE claiming/trimming the outgoing segment so tight 1-cell U-turns under a 20u arc register cleanly.
				const underAirVehicleId = !this.airborne ? arena.getAirVehicleId(this.gx, this.gz) : 0;

				// Now that any turn/strafe/jump at (this.gx, this.gz) has been applied, check collision
				// and claim the next approached intersection (gx + dx, gz + dz) for leaving (this.gx, this.gz).
				const nextReason = this.claimCurrentSegment(arena, claimedOut);
				if (nextReason !== 'None') {
					events.push({
						gx: this.gx,
						gz: this.gz,
						worldX,
						worldZ,
						arriveWorldX,
						arriveWorldZ,
						preStrafeWorldX,
						preStrafeWorldZ,
						dist: this.odometer,
						landed: landedHere,
						turnDir: executedTurn,
						strafeDir: executedStrafe,
						newCardinalDir: this.cardinalDir,
						jumped: executedJump,
						cpuJumped: this.cpuJumped,
						collided: true,
						wrapped: wrappedHere,
						collisionReason: nextReason,
						underAirVehicleId
					});
					break;
				}

				events.push({
					gx: this.gx,
					gz: this.gz,
					worldX,
					worldZ,
					arriveWorldX,
					arriveWorldZ,
					preStrafeWorldX,
					preStrafeWorldZ,
					dist: this.odometer,
					landed: landedHere,
					turnDir: executedTurn,
					strafeDir: executedStrafe,
					newCardinalDir: this.cardinalDir,
					jumped: executedJump,
					cpuJumped: this.cpuJumped,
					collided: false,
					wrapped: wrappedHere,
					collisionReason: 'None',
					underAirVehicleId
				});
			} else {
				this.segmentProgress += remainingDist / arena.spacing;
				this.odometer += remainingDist;
				this.advanceTrailLengthLimit(remainingDist, this.speed > 1e-4 ? remainingDist / this.speed : 0.0);
				if (this.trailDrainRate > 0.0 || this.trailLengthLimit > this.trailCap) {
					this.trimTrailTail(arena, this.odometer);
				}
				remainingDist = 0.0;
			}
		}

		return events;
	}
}
