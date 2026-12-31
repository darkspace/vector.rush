/***********************************************************************************
Description: Autonomous Bot ("Vector") AI Controller for vector.rush.
Obeys the exact same gameplay mechanics and input queues as a real WebSocket client,
with 0ms decision latency immediately before each grid intersection and read-only
access to the authoritative GridArena and vehicle states.
***********************************************************************************/

import {
	AIR_VEHICLE_MASK,
	AIR_VEHICLE_SHIFT,
	CARDINAL_DIR,
	type DriveRequest,
	GROUND_VEHICLE_MASK,
	GROUND_VEHICLE_SHIFT,
	GRID_SIZE,
	GridArena,
	GridVehicleState,
	JUMP_LANDING_INTERVAL,
	MINIGAME_SPIRE_OWNER_MASK,
	MINIGAME_SPIRE_OWNER_SHIFT,
	OBSTACLE_LOW_BIT,
	OBSTACLE_TALL_BIT,
	type ObstaclePlacement,
	PICKUP_BIT,
	type PickupPlacement,
	POWER_TOWER_BIT,
	SPEEDPAD_E_BIT,
	SPEEDPAD_MASK,
	SPEEDPAD_N_BIT,
	SPEEDPAD_S_BIT,
	SPEEDPAD_W_BIT,
	SWITCH_OWNER_MASK,
	SWITCH_OWNER_SHIFT,
	dirDeltaX,
	dirDeltaZ
} from './gridCore.js';
import {
	POWER_TOWER_CENTER_GX,
	POWER_TOWER_CENTER_GZ,
	REACTOR_PHASE,
	applyTurn,
	getSwitchPlacementsForPhase,
	GRID_SPACING,
	gridToWorld,
	isGridInReactorNoTrailZone,
	isSwitchPhase,
	NON_PLAYER_ADJUSTED_SPEED,
	relativeTurnTo,
	SEEKER_BEFRIEND_RADIUS,
	worldToGrid
} from '../shared/gridDefs.js';
import { type CreatureState, ROUND_CREATURES } from '../shared/creatureDefs.js';
import { type GridWormState, type SeekerState, VEHICLE_STATE } from '../shared/protocol.js';
import { CreatureHunter, getCreatureLassoTargets, type HuntMemory, type LassoTarget } from './botHunt.js';
import { distToBox, HuntReservations } from './huntReservations.js';
import { SeekerField } from './seekers.js';

const BLOCK_GROUND = GROUND_VEHICLE_MASK | OBSTACLE_LOW_BIT | OBSTACLE_TALL_BIT | POWER_TOWER_BIT;
const BLOCK_AIR = AIR_VEHICLE_MASK | OBSTACLE_TALL_BIT | POWER_TOWER_BIT;
const JUMP_TRIGGER_MASK = OBSTACLE_LOW_BIT | GROUND_VEHICLE_MASK | PICKUP_BIT;

const DX = [0, 1, 0, -1];
const DZ = [1, 0, -1, 0];
const STEP = [GRID_SIZE, 1, -GRID_SIZE, -1];

/** Speedpad edge bit required to maintain 2x speed when exiting a cell along each cardinal direction. */
const PAD_DIR_REQ = [
	SPEEDPAD_S_BIT, // 0: DOWN (+Z)
	SPEEDPAD_E_BIT, // 1: RIGHT (+X)
	SPEEDPAD_N_BIT, // 2: UP (-Z)
	SPEEDPAD_W_BIT  // 3: LEFT (-X)
];

const NUM_CELLS = GRID_SIZE * GRID_SIZE;
const NUM_DIR_STATES = NUM_CELLS * 4;
const STEP_COST = 4; // 1.0x travel time per normal grid segment
const SPEEDPAD_STEP_COST = 2; // 0.5x travel time per speedpad-aligned segment (2x vehicle speed)
const TURN_COST = 2;
const SINGLE_LANE_STRAFE_COST = 2 * STEP_COST + 3; // 11 off-speedpad: beats S-bend (12), loses to 1-turn L-path (10)
const JUMP_COST = STEP_COST * 4;
const MIN_JUMP_STEP_COST = 4 * SPEEDPAD_STEP_COST;
const MAX_BUCKET_DIST = 1000 * STEP_COST;
const FWD_MAX_COST = 200;
const DIST_SCORE_BASE = 800 * STEP_COST;
const INF_DIST = 999999;
const SAFE_SURVIVAL_CELLS = 45;
const OTHER_BOT_TIME_PENALTY = 45 * STEP_COST;
const HYSTERESIS_TIME_BONUS = 6 * STEP_COST;
/** Intersections a bot spends going after a Seeker before hunting worms without one, and how long it then leaves it. */
const SEEKER_CHASE_MAX_STEPS = 60;
const SEEKER_CHASE_REST_STEPS = 80;
const MAX_SAFE_BACKWARD_PROBES = 6;
const MAX_SACRIFICE_BACKWARD_PROBES = 4;
const MAX_ASTAR_POPS_PRIMARY = 7000;
const MAX_ASTAR_POPS_SECONDARY = 3000;
const MAX_ASTAR_TICK_BUDGET_POPS = 11000;
const MAX_FWD_DIAL_EXPANSIONS = 6000;

interface MoveOption {
	turnAction: 0 | 1 | -1 | 2 | -2;
	jump: boolean;
}

const MOVES_ROOT_GROUND: readonly MoveOption[] = [
	{ turnAction: 0, jump: false },
	{ turnAction: 1, jump: false },
	{ turnAction: -1, jump: false },
	{ turnAction: 2, jump: false },
	{ turnAction: -2, jump: false },
	{ turnAction: 0, jump: true },
	{ turnAction: 1, jump: true },
	{ turnAction: -1, jump: true },
	{ turnAction: 2, jump: true },
	{ turnAction: -2, jump: true }
];

const MOVES_AIR_WITH_STRAFE: readonly MoveOption[] = [
	{ turnAction: 0, jump: false },
	{ turnAction: 1, jump: false },
	{ turnAction: -1, jump: false },
	{ turnAction: 2, jump: false },
	{ turnAction: -2, jump: false }
];

const MOVES_STRAIGHT_AND_TURNS: readonly MoveOption[] = [
	{ turnAction: 0, jump: false },
	{ turnAction: 1, jump: false },
	{ turnAction: -1, jump: false }
];

const MOVES_GROUND_D2_BASIC: readonly MoveOption[] = [
	{ turnAction: 0, jump: false },
	{ turnAction: 1, jump: false },
	{ turnAction: -1, jump: false },
	{ turnAction: 0, jump: true },
	{ turnAction: 1, jump: true },
	{ turnAction: -1, jump: true }
];

const MOVES_GROUND_D2_STRAFE: readonly MoveOption[] = [
	{ turnAction: 0, jump: false },
	{ turnAction: 1, jump: false },
	{ turnAction: -1, jump: false },
	{ turnAction: 2, jump: false },
	{ turnAction: -2, jump: false },
	{ turnAction: 0, jump: true },
	{ turnAction: 1, jump: true },
	{ turnAction: -1, jump: true }
];

const MOVES_GROUND_D3_BASIC: readonly MoveOption[] = [
	{ turnAction: 0, jump: false },
	{ turnAction: 1, jump: false },
	{ turnAction: -1, jump: false },
	{ turnAction: 0, jump: true }
];

const MOVES_GROUND_D3_STRAFE: readonly MoveOption[] = [
	{ turnAction: 0, jump: false },
	{ turnAction: 1, jump: false },
	{ turnAction: -1, jump: false },
	{ turnAction: 2, jump: false },
	{ turnAction: -2, jump: false },
	{ turnAction: 0, jump: true }
];

export interface BotReadOnlyPlayer {
	playerId: number;
	isBot?: boolean;
	finishedMinigame?: boolean;
	state: VEHICLE_STATE;
	gridState: GridVehicleState;
	trailSegments: { length: number };
	/** When (in wall-clock milliseconds) this player last steered, jumped or changed speed. */
	readonly lastInputTime?: number;
}

export interface BotReadOnlySession {
	readonly arena: GridArena;
	readonly players: Map<number, BotReadOnlyPlayer>;
	readonly pickupPlacements: PickupPlacement[];
	readonly obstaclePlacements: ObstaclePlacement[];
	readonly reactorPhase: REACTOR_PHASE;
	readonly switchMask: number;
	isObstaclePickupActive(gx: number, gz: number): boolean;
	isSwitchActive(gx: number, gz: number, forPlayerId?: number): boolean;
	getAvailableSpires(): readonly PickupPlacement[];
	getMinigameSpireForPlayer?(playerId: number): { slot: number; gx: number; gz: number; worldX: number; worldZ: number; color: number } | null;
	getRestoreSpiresForPlayer?(playerId: number): readonly { id: number; gx: number; gz: number; worldX: number; worldZ: number }[];
	readonly worms?: readonly GridWormState[];
	readonly seekers?: readonly SeekerState[];
	readonly creatures?: readonly CreatureState[];
	/** Whether the loop that froze a centipede half is still closed. */
	isCreatureLoopStillClosed?(creatureId: number): boolean;
	/** Running mini-game or Worm Hunt round (0..3). */
	readonly minigameRound: number;
	/** Simulated seconds since the session began. */
	readonly simTimeSec: number;
}

interface BotMemory extends HuntMemory {
	targetType: 'spire' | 'magnetic' | 'switch' | 'wander';
	targetIndex: number;
	targetGX: number;
	targetGZ: number;
	targetOnSpeedpad: boolean;
	sacrificeMode: boolean;
	stepsSinceReplan: number;
	ticksWithoutReachableTarget: number;
	unreachableCooldownSteps: number;
	lastKnownTargetCount: number;
	lastDecidedGX: number;
	lastDecidedGZ: number;
	lastDecidedJumpStep: number;
	lastReactorPhase: number;
	distField: Int32Array;
	distStamp: Int32Array;
	curStamp: number;
	wanderGX: number;
	wanderGZ: number;
	wanderTicks: number;
	lassoCW: 1 | -1;
	lassoRx0: number;
	lassoRx1: number;
	lassoRz0: number;
	lassoRz1: number;
	lassoSteps: number;
	/** Free Seeker being approached (-1 = none), the cell where the bot expects to meet it, and steps spent on it. */
	targetSeekerId: number;
	seekerMeetGX: number;
	seekerMeetGZ: number;
	seekerSteps: number;
}

interface PickupCandidate {
	kind: 'spire' | 'magnetic' | 'switch';
	idx: number;
	gx: number;
	gz: number;
	cell: number;
	onSpeedpad: boolean;
	scoreDist: number;
	penalty: number;
}

// Precomputed interior/coordinate tables for division-free inner loops
const INTERIOR_CELL = new Uint8Array(NUM_CELLS);
const CELL_GX = new Uint8Array(NUM_CELLS);
const CELL_GZ = new Uint8Array(NUM_CELLS);
for (let gz = 0; gz < GRID_SIZE; gz++) {
	for (let gx = 0; gx < GRID_SIZE; gx++) {
		const idx = gz * GRID_SIZE + gx;
		CELL_GX[idx] = gx;
		CELL_GZ[idx] = gz;
		if (gx > 0 && gx < GRID_SIZE - 1 && gz > 0 && gz < GRID_SIZE - 1) {
			INTERIOR_CELL[idx] = 1;
		}
	}
}

// Preallocated scratch buffers shared across synchronous single-threaded bot evaluations
const BUCKET_POOL_CAPACITY = NUM_DIR_STATES * 6;
const scratchHeads = new Int32Array(MAX_BUCKET_DIST);
const bucketPoolNode = new Int32Array(BUCKET_POOL_CAPACITY);
const bucketPoolNext = new Int32Array(BUCKET_POOL_CAPACITY);
const scratchStraightExit = new Uint8Array(NUM_DIR_STATES);
const scratchVisitStamp = new Int32Array(NUM_DIR_STATES);
let globalVisitStamp = 1;

// Weighted A* binary min-heap scratch buffers (zero per-call allocation)
const HEAP_CAPACITY = NUM_DIR_STATES * 3;
const heapF = new Int32Array(HEAP_CAPACITY);
const heapG = new Int32Array(HEAP_CAPACITY);
const heapU = new Int32Array(HEAP_CAPACITY);

// Forward Dial multi-target discovery buffers
const fwdDist = new Int32Array(NUM_DIR_STATES);
const fwdStamp = new Int32Array(NUM_DIR_STATES);
let globalFwdStamp = 1;
const activePickupStamp = new Int32Array(NUM_CELLS);
const activePickupKind = new Uint8Array(NUM_CELLS); // 1 = spire, 2 = magnetic
const activePickupCandIdx = new Int32Array(NUM_CELLS);
let globalPickupToken = 1;
// Cells around whatever is reserved for a player: open to CPU riders, but at a price per cell
const KEEP_OUT_STEP_COST = 3 * STEP_COST;
const keepOutStamp = new Int32Array(NUM_CELLS);
let globalKeepOutToken = 1;
const BOT_CANON_SPAN = GRID_SIZE - 1; // 200 distinct Z intersections on cylindrical seam (0 === 200)

function canonCoord(g: number, wrapZ: boolean): number {
	if (!wrapZ) return g;
	return g >= BOT_CANON_SPAN ? 0 : g < 0 ? BOT_CANON_SPAN - 1 : g;
}

function canonCellIdx(gx: number, gz: number, wrapZ: boolean): number {
	return canonCoord(gz, wrapZ) * GRID_SIZE + gx;
}

/** Reads matrix bitmask for canonical cell `c`, combining mirrored North/South Z-seam copies (`0 <-> 200`) when cylindrical wrap is active. */
function graphCellFlags(matrix: Uint32Array, c: number, wrapZ: boolean): number {
	const base = matrix[c];
	if (!wrapZ) return base;
	if (CELL_GZ[c] !== 0) return base;
	return base | matrix[c + BOT_CANON_SPAN * GRID_SIZE];
}

/** Steps one canonical cell along `dir`. Returns `-1` at East/West walls (and North/South if bounded). */
function stepGraphCell(c: number, dir: CARDINAL_DIR, wrapZ: boolean): number {
	if (!wrapZ) {
		const nc = c + STEP[dir];
		return INTERIOR_CELL[nc] ? nc : -1;
	}
	const nx = CELL_GX[c] + DX[dir];
	if (nx <= 0 || nx >= BOT_CANON_SPAN) return -1;
	let nz = CELL_GZ[c] + DZ[dir];
	if (nz < 0) nz = BOT_CANON_SPAN - 1;
	else if (nz >= BOT_CANON_SPAN) nz = 0;
	return nz * GRID_SIZE + nx;
}

/** Steps one canonical cell backward against heading `fwdDir`. Returns `-1` at bounded walls. */
function backstepGraphCell(c: number, fwdDir: CARDINAL_DIR, wrapZ: boolean): number {
	return stepGraphCell(c, ((fwdDir + 2) & 3) as CARDINAL_DIR, wrapZ);
}

/** Checks ramp crossing on `fromCell -> toCell` along `dir`, resolving `0 <-> 200` Z-seam coordinates. */
function hasGraphRampCrossing(
	arena: GridArena,
	fromCell: number,
	fromAir: boolean,
	toCell: number,
	toAir: boolean,
	dir: CARDINAL_DIR,
	wrapZ: boolean
): boolean {
	if (!wrapZ) {
		return arena.hasRampCrossingByCell(fromCell, fromAir, toCell, toAir);
	}
	const fx = CELL_GX[fromCell];
	const fz = CELL_GZ[fromCell];
	const dx = DX[dir];
	const dz = DZ[dir];
	const rawFromZ = fz === 0 && dz < 0 ? BOT_CANON_SPAN : fz;
	const rawToX = fx + dx;
	const rawToZ = rawFromZ + dz;
	const rawFrom = rawFromZ * GRID_SIZE + fx;
	const rawTo = rawToZ * GRID_SIZE + rawToX;
	if (arena.hasRampCrossingByCell(rawFrom, fromAir, rawTo, toAir)) return true;
	if (rawFromZ === 0 && rawToZ === 0 && arena.hasRampCrossingByCell(rawFrom + BOT_CANON_SPAN * GRID_SIZE, fromAir, rawTo + BOT_CANON_SPAN * GRID_SIZE, toAir)) {
		return true;
	}
	return false;
}

/** Evaluates step time cost at canonical cell `c` along `dir`. */
function graphStepCost(arena: GridArena, matrix: Uint32Array, c: number, padMask: number): number {
	return (graphCellFlags(matrix, c, arena.cylindricalWrap) & padMask) === padMask ? SPEEDPAD_STEP_COST : STEP_COST;
}

function wrapDist1D(a: number, b: number, wrap: boolean): number {
	const d = Math.abs(a - b);
	return wrap ? Math.min(d, BOT_CANON_SPAN - d) : d;
}

function gridManhattan(ax: number, az: number, bx: number, bz: number, wrapZ: boolean): number {
	return Math.abs(ax - bx) + wrapDist1D(az, bz, wrapZ);
}

/** Physical vehicle grid step matching `GridVehicleState` across `[0..200]` cylindrical North/South Z seam. */
function stepBotPhysicsCoord(
	arena: GridArena,
	gx: number,
	gz: number,
	dir: CARDINAL_DIR
): { checkGX: number; checkGZ: number; nextGX: number; nextGZ: number; effFromGX: number; effFromGZ: number } {
	const dx = dirDeltaX(dir);
	const dz = dirDeltaZ(dir);
	if (!arena.cylindricalWrap) {
		return { checkGX: gx + dx, checkGZ: gz + dz, nextGX: gx + dx, nextGZ: gz + dz, effFromGX: gx, effFromGZ: gz };
	}
	const checkGX = gx + dx;
	const effFromGZ = dz > 0 && gz === BOT_CANON_SPAN ? 0 : dz < 0 && gz === 0 ? BOT_CANON_SPAN : gz;
	const checkGZ = effFromGZ + dz;
	const nextGZ = dz > 0 && checkGZ === BOT_CANON_SPAN ? 0 : dz < 0 && checkGZ === 0 ? BOT_CANON_SPAN : checkGZ;
	return { checkGX, checkGZ, nextGX: checkGX, nextGZ, effFromGX: gx, effFromGZ };
}

const activeObsStamp = new Int32Array(NUM_CELLS);
let globalObsToken = 1;
const candHitStamp = new Int32Array(512);
let globalCandHitToken = 1;

// Lookahead reusable buffers (zero per-call heap allocations)
const lookaheadCollected = new Int32Array(64);
const scratchHazardCells = new Int32Array(16);

const survivalQueue = new Int32Array(SAFE_SURVIVAL_CELLS + 64);
const survivalCellStamp = new Int32Array(NUM_CELLS);
let globalSurvivalStamp = 1;

function nextVisitToken(): number {
	globalVisitStamp = (globalVisitStamp + 1) | 0;
	if (globalVisitStamp <= 0) {
		scratchVisitStamp.fill(0);
		globalVisitStamp = 1;
	}
	return globalVisitStamp;
}

function nextSurvivalToken(): number {
	globalSurvivalStamp = (globalSurvivalStamp + 1) | 0;
	if (globalSurvivalStamp <= 0) {
		survivalCellStamp.fill(0);
		globalSurvivalStamp = 1;
	}
	return globalSurvivalStamp;
}

function nextFwdToken(): number {
	globalFwdStamp = (globalFwdStamp + 1) | 0;
	if (globalFwdStamp <= 0) {
		fwdStamp.fill(0);
		globalFwdStamp = 1;
	}
	return globalFwdStamp;
}

function nextPickupToken(): number {
	globalPickupToken = (globalPickupToken + 1) | 0;
	if (globalPickupToken <= 0) {
		activePickupStamp.fill(0);
		globalPickupToken = 1;
	}
	return globalPickupToken;
}

function nextCandHitToken(): number {
	globalCandHitToken = (globalCandHitToken + 1) | 0;
	if (globalCandHitToken <= 0) {
		candHitStamp.fill(0);
		globalCandHitToken = 1;
	}
	return globalCandHitToken;
}

function nextObsToken(): number {
	globalObsToken = (globalObsToken + 1) | 0;
	if (globalObsToken <= 0) {
		activeObsStamp.fill(0);
		globalObsToken = 1;
	}
	return globalObsToken;
}

export class BotAIController {
	private memories: Map<number, BotMemory> = new Map<number, BotMemory>();
	private readonly reservations = new HuntReservations();
	private readonly hunter = new CreatureHunter(this, this.reservations);
	private curObsToken = 0;
	private lastBackwardPops = 0;

	public removeBot(playerId: number): void {
		this.memories.delete(playerId);
	}

	public resetBot(playerId: number): void {
		const mem = this.memories.get(playerId);
		if (mem) {
			mem.targetIndex = -1;
			mem.targetOnSpeedpad = false;
			mem.stepsSinceReplan = 999;
			mem.sacrificeMode = false;
			mem.ticksWithoutReachableTarget = 0;
			mem.unreachableCooldownSteps = 0;
			mem.lastKnownTargetCount = 0;
			mem.lastDecidedGX = -1;
			mem.lastDecidedGZ = -1;
			mem.lastDecidedJumpStep = -1;
			mem.lassoTargetId = -1;
			mem.huntTargetId = -1;
			mem.lassoSteps = 0;
			mem.mothPassSteps = 0;
			mem.targetSeekerId = -1;
			mem.seekerSteps = 0;
		}
	}

	private getMemory(playerId: number): BotMemory {
		let mem = this.memories.get(playerId);
		if (!mem) {
			mem = {
				targetType: 'spire',
				targetIndex: -1,
				targetGX: 100,
				targetGZ: 100,
				targetOnSpeedpad: false,
				sacrificeMode: false,
				stepsSinceReplan: 999,
				ticksWithoutReachableTarget: 0,
				unreachableCooldownSteps: 0,
				lastKnownTargetCount: 0,
				lastDecidedGX: -1,
				lastDecidedGZ: -1,
				lastDecidedJumpStep: -1,
				lastReactorPhase: -1,
				distField: new Int32Array(NUM_DIR_STATES),
				distStamp: new Int32Array(NUM_DIR_STATES),
				curStamp: 1,
				wanderGX: 50 + ((playerId * 37) % 100),
				wanderGZ: 50 + ((playerId * 53) % 100),
				wanderTicks: 0,
				lassoTargetId: -1,
				huntTargetId: -1,
				lassoCW: 1,
				lassoRx0: 0,
				lassoRx1: 0,
				lassoRz0: 0,
				lassoRz1: 0,
				lassoSteps: 0,
				huntClaim: 0,
				retreatGX: -1,
				retreatGZ: -1,
				mothPassSteps: 0,
				lassoStage: 0,
				targetSeekerId: -1,
				seekerMeetGX: 0,
				seekerMeetGZ: 0,
				seekerSteps: 0
			};
			this.memories.set(playerId, mem);
		}
		return mem;
	}

	/**
	 * Checks whether `player` will reach the next grid intersection on this tick (`dt`),
	 * using the exact speed & distance logic of `GridVehicleState.step`.
	 */
	public willReachIntersectionThisTick(arena: GridArena, gs: GridVehicleState, dt: number): boolean {
		if (gs.collided) return false;
		const effectiveMaxSpeed = gs.getEffectiveMaxSpeed();
		let simSpeed = gs.computeSteppedSpeed(dt);

		if (!gs.segmentClaimed && !gs.slowdown && !gs.autoBraking) {
			const isPad = arena.hasSpeedpad(gs.gx, gs.gz, gs.cardinalDir);
			if (isPad) {
				simSpeed = effectiveMaxSpeed * 2.0;
			} else {
				simSpeed = Math.min(simSpeed, effectiveMaxSpeed);
			}
		}

		const remainingDist = simSpeed * dt;
		const distToNext = (1.0 - gs.segmentProgress) * arena.spacing;
		return remainingDist >= distToNext - 1e-6;
	}

	/**
	 * Computes a DriveRequest immediately before the bot reaches the approaching intersection.
	 * Returns null if going straight without jumping is desired.
	 */
	public decideMove(session: BotReadOnlySession, player: BotReadOnlyPlayer): DriveRequest | null {
		const gs = player.gridState;
		const arena = session.arena;
		const mem = this.getMemory(player.playerId);

		// Approaching intersection (ax, az)
		const spApproach = stepBotPhysicsCoord(arena, gs.gx, gs.gz, gs.cardinalDir);
		const ax = spApproach.checkGX;
		const az = spApproach.checkGZ;
		if (!arena.inBounds(ax, az)) {
			return null;
		}

		// Prevent duplicate decision for the exact same intersection arrival
		if (
			mem.lastDecidedGX === ax &&
			mem.lastDecidedGZ === az &&
			mem.lastDecidedJumpStep === gs.jumpStep &&
			(gs.turnQueue.length > 0 || gs.pendingJump)
		) {
			return null;
		}
		mem.lastDecidedGX = ax;
		mem.lastDecidedGZ = az;
		mem.lastDecidedJumpStep = gs.jumpStep;

		globalKeepOutToken++; // Nobody's until the hunt says otherwise

		// Gather all remaining Spires, Mini-Game Colored Spires, Magnetic Charges, and active Floor Switches
		const availableSpires = session.getAvailableSpires();
		const activeSpires: PickupPlacement[] = [];
		for (let i = 0; i < availableSpires.length; i++) {
			const p = availableSpires[i];
			if (arena.hasPickup(p.gx, p.gz)) {
				activeSpires.push(p);
			}
		}
		if (session.reactorPhase === REACTOR_PHASE.MINIGAME_ACTIVE && session.getMinigameSpireForPlayer) {
			const myMinigameSpire = session.getMinigameSpireForPlayer(player.playerId);
			if (myMinigameSpire && arena.getMinigameSpireOwnerId(myMinigameSpire.gx, myMinigameSpire.gz) === player.playerId) {
				activeSpires.push({
					id: 9000 + myMinigameSpire.slot,
					gx: myMinigameSpire.gx,
					gz: myMinigameSpire.gz,
					worldX: myMinigameSpire.worldX,
					worldZ: myMinigameSpire.worldZ
				});
			}
		} else if (session.reactorPhase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE && session.getRestoreSpiresForPlayer) {
			const myRestoreSpires = session.getRestoreSpiresForPlayer(player.playerId);
			for (let i = 0; i < myRestoreSpires.length; i++) {
				const rs = myRestoreSpires[i];
				if (arena.getMinigameSpireOwnerId(rs.gx, rs.gz) === player.playerId) {
					activeSpires.push({
						id: 9100 + rs.id,
						gx: rs.gx,
						gz: rs.gz,
						worldX: rs.worldX,
						worldZ: rs.worldZ
					});
				}
			}
		} else if (session.reactorPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE && session.worms && session.worms.length > 0) {
			const worms = session.worms;
			this.reservations.update(session);
			this.reservations.forEachKeepOutCell((gx, gz) => {
				if (arena.inBounds(gx, gz)) keepOutStamp[gz * GRID_SIZE + gx] = globalKeepOutToken;
			});
			// Caught in the middle of it: look for the way out again soon
			if (mem.stepsSinceReplan >= 3 && this.reservations.isKeepOut(ax, az)) mem.stepsSinceReplan = 999;
			const hasCreatures = (ROUND_CREATURES[session.minigameRound] ?? []).length > 0;
			const pushWhiteSpires = (): boolean => {
				let found = false;
				for (let i = 0; i < worms.length; i++) {
					const w = worms[i];
					if (w.state === 'spire' && !this.isWormOffLimits(w)) {
						found = true;
						activeSpires.push({
							id: 9200 + w.id,
							gx: w.gx,
							gz: w.gz,
							worldX: gridToWorld(w.gx),
							worldZ: gridToWorld(w.gz)
						});
					}
				}
				return found;
			};
			const pushWaitCellForWorm = (w: GridWormState): void => {
				const waitOffsets: readonly [number, number][] = [
					[1, 0],
					[-1, 0],
					[0, 1],
					[0, -1]
				];
				for (let k = 0; k < waitOffsets.length; k++) {
					const wx = w.gx + waitOffsets[k][0];
					const wz = w.gz + waitOffsets[k][1];
					if (
						arena.inBounds(wx, wz) &&
						(arena.getFlags(wx, wz) & (OBSTACLE_TALL_BIT | POWER_TOWER_BIT | OBSTACLE_LOW_BIT)) === 0
					) {
						activeSpires.push({
							id: 9400 + w.id * 4 + k,
							gx: wx,
							gz: wz,
							worldX: gridToWorld(wx),
							worldZ: gridToWorld(wz)
						});
						break;
					}
				}
			};

			const lassoTargets = hasCreatures ? getCreatureLassoTargets(session, this.reservations) : this.getWormLassoTargets(worms);
			if (mem.lassoTargetId >= 0 && !lassoTargets.some((t) => t.id === mem.lassoTargetId)) {
				// Beaten meanwhile, or left to a player
				mem.lassoTargetId = -1;
				mem.lassoSteps = 0;
			}

			if (hasCreatures) {
				const maneuver = this.hunter.tryManeuver(session, player, mem, ax, az);
				if (maneuver) {
					mem.lastReactorPhase = session.reactorPhase;
					return maneuver;
				}
			}

			// Priority 0: Without a Seeker (and not mid-lasso), go and win one over first: its longer trail makes lassos easier
			const seeker = this.pickSeekerForBot(session, player, mem, ax, az, worms);
			if (seeker) {
				const jumpReq = this.tryBefriendJump(session, player, seeker, ax, az);
				if (jumpReq) {
					mem.lastReactorPhase = session.reactorPhase;
					return jumpReq;
				}
				this.updateSeekerMeetCell(mem, seeker, ax, az);
			}

			// Priority 1: Continue or initiate a lasso around an uncrowded active worm
			const hasActiveWorm = !hasCreatures && lassoTargets.length > 0;
			if (lassoTargets.length > 0 && !gs.airborne && !seeker) {
				const lassoReq = this.tryLassoMove(session, player, mem, ax, az, lassoTargets);
				if (lassoReq) {
					mem.huntTargetId = mem.lassoTargetId;
					mem.lastReactorPhase = session.reactorPhase;
					return lassoReq;
				}
			}

			// Priority 2: Target an uncrowded active worm (skipping worms another vehicle is already near/circling)
			const uncrowdedActive = hasActiveWorm && !seeker
				? this.pickTargetWormForBot(session, player.playerId, mem, ax, az, worms, 'active')
				: null;
			if (seeker) {
				mem.huntTargetId = -1;
				activeSpires.push({
					id: 9500 + seeker.id,
					gx: mem.seekerMeetGX,
					gz: mem.seekerMeetGZ,
					worldX: gridToWorld(mem.seekerMeetGX),
					worldZ: gridToWorld(mem.seekerMeetGZ)
				});
			} else if (hasCreatures) {
				for (const g of this.hunter.pickGoals(session, player, mem, ax, az, worms, this.getLoopLimit(gs))) {
					activeSpires.push({ ...g, worldX: gridToWorld(g.gx), worldZ: gridToWorld(g.gz) });
				}
			} else if (uncrowdedActive) {
				mem.huntTargetId = uncrowdedActive.id;
				const rx0 = Math.min(uncrowdedActive.gx, uncrowdedActive.prevGX) - 1;
				const rx1 = Math.max(uncrowdedActive.gx, uncrowdedActive.prevGX) + 1;
				const rz0 = Math.min(uncrowdedActive.gz, uncrowdedActive.prevGZ) - 1;
				const rz1 = Math.max(uncrowdedActive.gz, uncrowdedActive.prevGZ) + 1;
				const corners: readonly [number, number][] = [
					[rx0, rz0],
					[rx1, rz0],
					[rx1, rz1],
					[rx0, rz1]
				];
				for (let c = 0; c < corners.length; c++) {
					const cx = corners[c][0];
					const cz = corners[c][1];
					if (
						arena.inBounds(cx, cz) &&
						(arena.getFlags(cx, cz) & (OBSTACLE_TALL_BIT | POWER_TOWER_BIT | OBSTACLE_LOW_BIT)) === 0
					) {
						activeSpires.push({
							id: 9300 + uncrowdedActive.id * 4 + c,
							gx: cx,
							gz: cz,
							worldX: gridToWorld(cx),
							worldZ: gridToWorld(cz)
						});
					}
				}
			} else {
				mem.lassoTargetId = -1;
				mem.lassoSteps = 0;
				mem.huntTargetId = -1;
				// Priority 3: If all active worms are already covered by another vehicle (or none active),
				// target available white worm spires, or else stage near an uncrowded falling/transforming worm.
				const hasWhiteSpire = pushWhiteSpires();
				if (!hasWhiteSpire) {
					const pendingWorm = this.pickTargetWormForBot(session, player.playerId, mem, ax, az, worms, 'pending');
					if (pendingWorm) {
						mem.huntTargetId = pendingWorm.id;
						pushWaitCellForWorm(pendingWorm);
					}
				}
			}

			// Everything left is reserved for a player: wait somewhere out of the way
			if (activeSpires.length === 0) {
				const spot = this.reservations.pickRetreat(mem, ax, az, (gx, gz) => this.hunter.isFree(session, gx, gz));
				if (spot) {
					activeSpires.push({ id: 9700, gx: spot[0], gz: spot[1], worldX: gridToWorld(spot[0]), worldZ: gridToWorld(spot[1]) });
				}
			} else {
				mem.retreatGX = -1;
			}
		} else if (mem.lassoTargetId >= 0 || mem.huntTargetId >= 0 || mem.targetSeekerId >= 0) {
			mem.lassoTargetId = -1;
			mem.huntTargetId = -1;
			mem.lassoSteps = 0;
			mem.mothPassSteps = 0;
			mem.targetSeekerId = -1;
			mem.seekerSteps = 0;
		}

		const obsToken = nextObsToken();
		this.curObsToken = obsToken;
		const activeMagnetics: ObstaclePlacement[] = [];
		for (let i = 0; i < session.obstaclePlacements.length; i++) {
			const o = session.obstaclePlacements[i];
			if (session.isObstaclePickupActive(o.gx, o.gz)) {
				activeMagnetics.push(o);
				activeObsStamp[o.gz * GRID_SIZE + o.gx] = obsToken;
			}
		}

		const activeSwitches: { idx: number; gx: number; gz: number }[] = [];
		if (isSwitchPhase(session.reactorPhase)) {
			const switchList = getSwitchPlacementsForPhase(session.reactorPhase);
			for (let i = 0; i < switchList.length; i++) {
				const sw = switchList[i];
				if (session.isSwitchActive(sw.gx, sw.gz, player.playerId)) {
					activeSwitches.push({ idx: i, gx: sw.gx, gz: sw.gz });
				}
			}
		}

		const totalTargetCount = activeSpires.length + activeMagnetics.length + activeSwitches.length;
		const targetsOrPhaseChanged =
			mem.lastReactorPhase !== session.reactorPhase || totalTargetCount > mem.lastKnownTargetCount;
		if (targetsOrPhaseChanged) {
			mem.unreachableCooldownSteps = 0;
		}
		mem.lastKnownTargetCount = totalTargetCount;

		let phase: 'collect' | 'wander' = totalTargetCount > 0 ? 'collect' : 'wander';
		if (phase === 'collect' && mem.unreachableCooldownSteps > 0) {
			mem.unreachableCooldownSteps--;
			phase = 'wander';
		}

		if (phase === 'collect') {
			if (mem.targetType === 'wander') {
				mem.targetType = 'spire';
				mem.targetIndex = -1;
				mem.targetOnSpeedpad = false;
				mem.stepsSinceReplan = 999;
				mem.sacrificeMode = false;
			}
			this.updateTargetAndDistanceField(session, player, mem, ax, az, activeSpires, activeMagnetics, activeSwitches);
		} else {
			if (mem.targetType !== 'wander') {
				mem.targetType = 'wander';
				mem.targetIndex = -1;
				mem.targetOnSpeedpad = false;
				mem.stepsSinceReplan = 999;
				mem.sacrificeMode = false;
				if (totalTargetCount === 0) {
					mem.ticksWithoutReachableTarget = 0;
				}
			}
			this.updateWanderTarget(session, player, mem, ax, az);
		}

		// If the bot determined it must intentionally self-sacrifice right now to clear its own blocking trail:
		if (mem.sacrificeMode && mem.targetIndex === -2) {
			return this.pickImmediateSacrificeMove(session, player, ax, az);
		}

		// Run recursive lookahead search from (ax, az, gs.cardinalDir, gs.airborne, gs.jumpStep)
		const bestMove = this.runRecursiveLookahead(session, player, mem, ax, az, phase);
		return {
			turnDir: bestMove.turnAction === 2 ? 1 : bestMove.turnAction === -2 ? -1 : bestMove.turnAction,
			targetDir: null,
			jump: bestMove.jump,
			strafe: bestMove.turnAction === 2 || bestMove.turnAction === -2,
			slowdown: false,
			speedup: false
		};
	}

	/**
	 * Deliberately chooses a move that collides immediately so the bot can derez, respawn,
	 * and wipe its own trail when its trail is blocking the remaining pickups.
	 */
	private pickImmediateSacrificeMove(
		session: BotReadOnlySession,
		player: BotReadOnlyPlayer,
		ax: number,
		az: number
	): DriveRequest {
		const gs = player.gridState;
		const arena = session.arena;
		const nowAirborne = gs.airborne && gs.jumpStep < JUMP_LANDING_INTERVAL;
		const actions: (0 | 1 | -1 | 2 | -2)[] = [0, 1, -1, 2, -2];

		for (let i = 0; i < actions.length; i++) {
			const act = actions[i];
			let postX = ax;
			let postZ = az;
			let ndir = gs.cardinalDir;
			if (act === 1 || act === -1) {
				ndir = applyTurn(gs.cardinalDir, act);
			} else if (act === 2 || act === -2) {
				const sdir = applyTurn(gs.cardinalDir, act > 0 ? 1 : -1);
				const spStrafe = stepBotPhysicsCoord(arena, ax, az, sdir);
				if (arena.evaluateCollision(spStrafe.checkGX, spStrafe.checkGZ, nowAirborne, 0, gs.vehicleId) !== 'None') {
					return {
						turnDir: act > 0 ? 1 : -1,
						targetDir: null,
						jump: false,
						strafe: true
					};
				}
				postX = spStrafe.nextGX;
				postZ = spStrafe.nextGZ;
			}
			const spNext = stepBotPhysicsCoord(arena, postX, postZ, ndir);
			if (arena.evaluateCollision(spNext.checkGX, spNext.checkGZ, nowAirborne, 0, gs.vehicleId) !== 'None') {
				return {
					turnDir: act === 2 ? 1 : act === -2 ? -1 : act,
					targetDir: null,
					jump: false,
					strafe: act === 2 || act === -2
				};
			}
		}

		// Inside the Reactor no-trail zone there is no own trail to loop into, so steer directly into the Center Power Tower
		if (isGridInReactorNoTrailZone(ax, az)) {
			let bestTurn: 0 | 1 | -1 = 0;
			let bestDist = Infinity;
			for (const t of [0, 1, -1] as const) {
				const ndir = t === 0 ? gs.cardinalDir : applyTurn(gs.cardinalDir, t);
				const nx = ax + dirDeltaX(ndir);
				const nz = az + dirDeltaZ(ndir);
				const d = Math.abs(nx - POWER_TOWER_CENTER_GX) + Math.abs(nz - POWER_TOWER_CENTER_GZ);
				if (d < bestDist) {
					bestDist = d;
					bestTurn = t;
				}
			}
			return {
				turnDir: bestTurn,
				targetDir: null,
				jump: false,
				strafe: false
			};
		}

		// Outside the no-trail zone, turning left closes into our own trail within 3 intersections
		return {
			turnDir: 1,
			targetDir: null,
			jump: false,
			strafe: false
		};
	}

	private updateWanderTarget(
		session: BotReadOnlySession,
		player: BotReadOnlyPlayer,
		mem: BotMemory,
		ax: number,
		az: number
	): void {
		mem.wanderTicks++;
		const arena = session.arena;
		const dist = gridManhattan(ax, az, mem.wanderGX, mem.wanderGZ, arena.cylindricalWrap);
		if (dist < 18 || mem.wanderTicks > 35) {
			mem.wanderTicks = 0;
			for (let attempt = 0; attempt < 30; attempt++) {
				const rx = 15 + Math.floor(Math.random() * 170);
				const rz = 15 + Math.floor(Math.random() * 170);
				if (arena.evaluateCollision(rx, rz, false) === 'None') {
					mem.wanderGX = rx;
					mem.wanderGZ = rz;
					break;
				}
			}
		}
	}

	/**
	 * Selects the fastest safely accessible pickup target across Spires, Magnetic Charges, and Active Switches
	 * (weighting speedpad segments at 0.5x travel time) and populates `mem.distField` via a
	 * Backward Dial Bucket Search from the winning target.
	 */
	private updateTargetAndDistanceField(
		session: BotReadOnlySession,
		player: BotReadOnlyPlayer,
		mem: BotMemory,
		ax: number,
		az: number,
		activeSpires: PickupPlacement[],
		activeMagnetics: ObstaclePlacement[],
		activeSwitches: { idx: number; gx: number; gz: number }[]
	): void {
		const arena = session.arena;
		const matrix = arena.matrix;
		const toroidal = arena.cylindricalWrap;
		const gs = player.gridState;

		// Check if current target is still active
		let targetStillActive = false;
		if (mem.targetIndex >= 0) {
			if (mem.targetType === 'spire') {
				targetStillActive =
					arena.hasPickup(mem.targetGX, mem.targetGZ) ||
					(session.reactorPhase === REACTOR_PHASE.MINIGAME_ACTIVE &&
						arena.getMinigameSpireOwnerId(mem.targetGX, mem.targetGZ) === player.playerId) ||
					(session.reactorPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE &&
						activeSpires.some((s) => s.gx === mem.targetGX && s.gz === mem.targetGZ));
			} else if (mem.targetType === 'magnetic') {
				targetStillActive = session.isObstaclePickupActive(mem.targetGX, mem.targetGZ);
			} else if (mem.targetType === 'switch') {
				targetStillActive =
					isSwitchPhase(session.reactorPhase) &&
					session.isSwitchActive(mem.targetGX, mem.targetGZ, player.playerId);
			}
		}

		// Find all ground states reachable by the bot in 0..1 jumps (if currently airborne, land first)
		const startGroundStates = this.getBotEntryGroundStates(
			arena,
			player.playerId,
			ax,
			az,
			gs.cardinalDir,
			gs.airborne,
			gs.jumpStep
		);

		// Slightly stagger routine replan cadence across playerIds so 4 bots rarely replan on the same tick
		const replanHorizon = 7 + (player.playerId & 3);
		const phaseChanged = mem.lastReactorPhase !== session.reactorPhase;
		mem.lastReactorPhase = session.reactorPhase;
		const currentDistValid =
			!phaseChanged &&
			targetStillActive &&
			mem.stepsSinceReplan < replanHorizon &&
			startGroundStates.some((st) => mem.distStamp[st] === mem.curStamp && mem.distField[st] < INF_DIST);

		if (currentDistValid) {
			mem.stepsSinceReplan++;
			return;
		}

		// Collect other bots' current targets to spread bots out across multiple pickups
		const otherBotTargets: { gx: number; gz: number }[] = [];
		for (const [otherId, otherMem] of this.memories.entries()) {
			if (otherId !== player.playerId && otherMem.targetIndex >= 0) {
				const otherPlayer = session.players.get(otherId);
				if (otherPlayer && otherPlayer.state === VEHICLE_STATE.DRIVING) {
					otherBotTargets.push({ gx: otherMem.targetGX, gz: otherMem.targetGZ });
				}
			}
		}

		// Build unified candidate list containing Spires, Magnetic Charges, and Active Switches
		const hasActiveSwitches = activeSwitches.length > 0;
		const totalTargets = activeSpires.length + activeMagnetics.length + activeSwitches.length;
		const candidates: PickupCandidate[] = [];
		const pushCandidate = (kind: 'spire' | 'magnetic' | 'switch', idx: number, gx: number, gz: number): void => {
			let penalty = hasActiveSwitches && kind !== 'switch' ? 80 : 0;
			if (totalTargets > 1) {
				for (let j = 0; j < otherBotTargets.length; j++) {
					if (otherBotTargets[j].gx === gx && otherBotTargets[j].gz === gz) {
						penalty += OTHER_BOT_TIME_PENALTY;
					}
				}
			}
			const isCurrent =
				targetStillActive && mem.targetType === kind && gx === mem.targetGX && gz === mem.targetGZ;
			if (isCurrent) {
				penalty = Math.max(0, penalty - HYSTERESIS_TIME_BONUS);
			}
			const cell = canonCellIdx(gx, gz, toroidal);
			const onSpeedpad = (graphCellFlags(matrix, cell, toroidal) & SPEEDPAD_MASK) !== 0;
			const manhattan = gridManhattan(gx, gz, ax, az, toroidal);
			const estDist = (onSpeedpad ? manhattan * 3 : manhattan * STEP_COST) + penalty;
			candidates.push({
				kind,
				idx,
				gx,
				gz,
				cell,
				onSpeedpad,
				scoreDist: estDist,
				penalty
			});
		};

		for (let i = 0; i < activeSwitches.length; i++) {
			const sw = activeSwitches[i];
			pushCandidate('switch', sw.idx, sw.gx, sw.gz);
		}
		for (let i = 0; i < activeSpires.length; i++) {
			const s = activeSpires[i];
			pushCandidate('spire', s.id, s.gx, s.gz);
		}
		for (let i = 0; i < activeMagnetics.length; i++) {
			const m = activeMagnetics[i];
			// Note: use obstacle placement array position index (`i`) consistently with `activeMagnetics`
			pushCandidate('magnetic', i, m.gx, m.gz);
		}

		// Fast path: when > 1 pickup exists, use a single Forward time-weighted Dial pass from the bot
		// to pinpoint the truly fastest reachable destinations (factoring in 2x speedpad shortcuts).
		const orderedProbes: PickupCandidate[] = [];
		let hasFwdHits = candidates.length === 1;
		if (candidates.length > 1) {
			const fwdTop = this.rankCandidatesViaForwardDial(
				arena,
				startGroundStates,
				candidates,
				targetStillActive ? HYSTERESIS_TIME_BONUS : 0
			);
			hasFwdHits = fwdTop.length > 0;
			const pickedSet = new Set<PickupCandidate>();
			for (let i = 0; i < fwdTop.length; i++) {
				orderedProbes.push(fwdTop[i]);
				pickedSet.add(fwdTop[i]);
			}
			// Append top heuristic candidates in case Forward Dial hits lacked mid-air-turn-only entries
			candidates.sort((a, b) => a.scoreDist - b.scoreDist);
			const fallbackCap = hasFwdHits ? MAX_SAFE_BACKWARD_PROBES : 4;
			for (let i = 0; i < candidates.length && orderedProbes.length < fallbackCap; i++) {
				if (!pickedSet.has(candidates[i])) {
					orderedProbes.push(candidates[i]);
					pickedSet.add(candidates[i]);
				}
			}
		} else if (candidates.length === 1) {
			orderedProbes.push(candidates[0]);
		}

		let remainingPopBudget = MAX_ASTAR_TICK_BUDGET_POPS;

		// 1. Try SAFELY collectible targets first (bounded probes for strict sub-tick CPU budget)
		const safeLimit = Math.min(orderedProbes.length, hasFwdHits ? MAX_SAFE_BACKWARD_PROBES : 4);
		let usedPrimaryCap = false;
		let c0TimedOut = false;
		for (let i = 0; i < safeLimit && remainingPopBudget > 0; i++) {
			const c = orderedProbes[i];
			const probeCap = Math.min(remainingPopBudget, !usedPrimaryCap ? MAX_ASTAR_POPS_PRIMARY : MAX_ASTAR_POPS_SECONDARY);
			const reached = this.computeBackwardDistanceField(
				session,
				mem,
				ax,
				az,
				c.gx,
				c.gz,
				c.kind === 'spire' || c.kind === 'switch',
				c.kind === 'magnetic' && c.onSpeedpad,
				false,
				startGroundStates,
				0,
				probeCap,
				player.playerId
			);
			if (this.lastBackwardPops >= 256) usedPrimaryCap = true;
			if (i === 0 && !reached && this.lastBackwardPops >= probeCap) c0TimedOut = true;
			remainingPopBudget -= this.lastBackwardPops;
			if (reached) {
				mem.targetType = c.kind;
				mem.targetIndex = c.idx;
				mem.targetGX = c.gx;
				mem.targetGZ = c.gz;
				mem.targetOnSpeedpad = c.onSpeedpad;
				mem.sacrificeMode = false;
				mem.stepsSinceReplan = 0;
				mem.ticksWithoutReachableTarget = 0;
				return;
			}
		}

		// 2. Try SACRIFICE mode (can reach target even if crashing 1..4 steps after collection)
		if (candidates.length > orderedProbes.length) {
			candidates.sort((a, b) => a.scoreDist - b.scoreDist);
		}
		const sacLimit = Math.min(candidates.length, MAX_SACRIFICE_BACKWARD_PROBES);
		let usedSacPrimaryCap = false;
		for (let i = 0; i < sacLimit && remainingPopBudget > 0; i++) {
			const c = i < orderedProbes.length ? orderedProbes[i] : candidates[i];
			const probeCap = Math.min(remainingPopBudget, !usedSacPrimaryCap ? MAX_ASTAR_POPS_PRIMARY : MAX_ASTAR_POPS_SECONDARY);
			const reachedSacrifice = this.computeBackwardDistanceField(
				session,
				mem,
				ax,
				az,
				c.gx,
				c.gz,
				c.kind === 'spire' || c.kind === 'switch',
				c.kind === 'magnetic' && c.onSpeedpad,
				true,
				startGroundStates,
				0,
				probeCap,
				player.playerId
			);
			if (this.lastBackwardPops >= 256) usedSacPrimaryCap = true;
			remainingPopBudget -= this.lastBackwardPops;
			if (reachedSacrifice) {
				mem.targetType = c.kind;
				mem.targetIndex = c.idx;
				mem.targetGX = c.gx;
				mem.targetGZ = c.gz;
				mem.targetOnSpeedpad = c.onSpeedpad;
				mem.sacrificeMode = true;
				mem.stepsSinceReplan = 0;
				mem.ticksWithoutReachableTarget = 0;
				return;
			}
		}

		// 3. Zero targets are reachable even via one-way sacrifice!
		//    Only self-sacrifice on the ground if deleting the bot's own trail actually resolves a genuine block
		//    (never mid-air, never on a cell claimed by the bot's own active jump, and not from a mere pop timeout unless enclosed).
		mem.ticksWithoutReachableTarget++;
		const inMidAirJump = gs.airborne && gs.jumpStep < JUMP_LANDING_INTERVAL;
		if (!inMidAirJump && player.trailSegments.length > 2) {
			const ownAirVal = (player.playerId & 0x07) << AIR_VEHICLE_SHIFT;
			let c0: PickupCandidate | undefined;
			for (let i = 0; i < orderedProbes.length; i++) {
				const cand = orderedProbes[i];
				if ((graphCellFlags(matrix, cand.cell, toroidal) & AIR_VEHICLE_MASK) !== ownAirVal) {
					c0 = cand;
					break;
				}
			}
			if (!c0) {
				for (let i = 0; i < candidates.length; i++) {
					const cand = candidates[i];
					if ((graphCellFlags(matrix, cand.cell, toroidal) & AIR_VEHICLE_MASK) !== ownAirVal) {
						c0 = cand;
						break;
					}
				}
			}
			const isSelfCaged =
				c0TimedOut &&
				this.countReachableSurvivalCells(arena, ax, az, gs.cardinalDir) < SAFE_SURVIVAL_CELLS;
			const allowSelfSacCheck = Boolean(c0) && (!c0TimedOut || isSelfCaged || mem.ticksWithoutReachableTarget >= 4);
			const reachableWithoutOwnTrail =
				allowSelfSacCheck && c0
					? this.computeBackwardDistanceField(
							session,
							mem,
							ax,
							az,
							c0.gx,
							c0.gz,
							c0.kind === 'spire' || c0.kind === 'switch',
							c0.kind === 'magnetic' && c0.onSpeedpad,
							true,
							startGroundStates,
							player.playerId,
							MAX_ASTAR_POPS_PRIMARY,
							player.playerId
					  )
					: false;

			if (reachableWithoutOwnTrail) {
				mem.targetIndex = -2;
				mem.targetOnSpeedpad = false;
				mem.sacrificeMode = true;
				return;
			}
		}

		// 4. Otherwise wander safely while waiting for another player's blocking trail to clear
		mem.targetType = 'wander';
		mem.targetIndex = -1;
		mem.targetOnSpeedpad = false;
		mem.sacrificeMode = false;
		mem.unreachableCooldownSteps = 4;
		this.updateWanderTarget(session, player, mem, ax, az);
	}

	/**
	 * Runs a single time-weighted Forward Dial search from `startGroundStates` across the entire
	 * arena using exact speedpad traversal speeds (2 per speedpad segment vs 4 per normal segment),
	 * returning up to 4 fastest reachable candidate pickups (Spires and Magnetic Charges alike).
	 */
	private rankCandidatesViaForwardDial(
		arena: GridArena,
		startGroundStates: number[],
		candidates: PickupCandidate[],
		maxHysteresisBonus: number
	): PickupCandidate[] {
		const candCount = candidates.length;
		if (candCount === 0 || startGroundStates.length === 0) return [];

		// Fast path: if every candidate's optimistic 2x speedpad lower bound exceeds FWD_MAX_COST,
		// skip the undirected Forward Dial scan and let goal-directed A* handle distant candidates.
		const startCell0 = startGroundStates[0] >> 2;
		const sx0 = CELL_GX[startCell0];
		const sz0 = CELL_GZ[startCell0];
		const toroidalFast = arena.cylindricalWrap;
		let hasNearbyCandidate = false;
		for (let i = 0; i < candCount; i++) {
			const c = candidates[i];
			const m = gridManhattan(c.gx, c.gz, sx0, sz0, toroidalFast);
			if ((m - 3) * SPEEDPAD_STEP_COST < FWD_MAX_COST) {
				hasNearbyCandidate = true;
				break;
			}
		}
		if (!hasNearbyCandidate) {
			return [];
		}

		const matrix = arena.matrix;
		const toroidal = arena.cylindricalWrap;
		const fStamp = nextFwdToken();
		const pToken = nextPickupToken();
		const hitToken = nextCandHitToken();

		for (let i = 0; i < candCount; i++) {
			const c = candidates[i];
			activePickupStamp[c.cell] = pToken;
			activePickupKind[c.cell] = c.kind === 'spire' || c.kind === 'switch' ? 1 : 2;
			activePickupCandIdx[c.cell] = i;
		}

		scratchHeads.fill(-1, 0, FWD_MAX_COST);
		let poolPtr = 0;

		for (let i = 0; i < startGroundStates.length; i++) {
			const st = startGroundStates[i];
			if (fwdStamp[st] !== fStamp) {
				fwdStamp[st] = fStamp;
				fwdDist[st] = 0;
				const idx = poolPtr++;
				bucketPoolNode[idx] = st;
				bucketPoolNext[idx] = scratchHeads[0];
				scratchHeads[0] = idx;
			}
		}

		const hits: { cand: PickupCandidate; totalCost: number }[] = [];
		let bestHitCost = MAX_BUCKET_DIST;

		const recordHit = (candIdx: number, arrivalDist: number): void => {
			if (candIdx >= 0 && candIdx < candHitStamp.length) {
				if (candHitStamp[candIdx] === hitToken) return;
				candHitStamp[candIdx] = hitToken;
			}
			const cand = candidates[candIdx];
			const totalCost = arrivalDist + cand.penalty;
			hits.push({ cand, totalCost });
			if (totalCost < bestHitCost) {
				bestHitCost = totalCost;
			}
		};

		const hasSpireExitFromCell = (cell: number, dir: CARDINAL_DIR): boolean => {
			for (let t = -1; t <= 1; t++) {
				const nd = ((dir + t + 4) & 3) as CARDINAL_DIR;
				const nc = stepGraphCell(cell, nd, toroidal);
				if (nc < 0) continue;
				if ((graphCellFlags(matrix, nc, toroidal) & BLOCK_GROUND) === 0) return true;
				// Check 4-step jump exit over blocking nc
				const c2 = stepGraphCell(nc, nd, toroidal);
				if (c2 < 0) continue;
				const c3 = stepGraphCell(c2, nd, toroidal);
				if (c3 < 0) continue;
				const c4 = stepGraphCell(c3, nd, toroidal);
				if (c4 < 0) continue;
				if (
					(graphCellFlags(matrix, nc, toroidal) & BLOCK_AIR) === 0 &&
					(graphCellFlags(matrix, c2, toroidal) & BLOCK_AIR) === 0 &&
					(graphCellFlags(matrix, c3, toroidal) & BLOCK_AIR) === 0 &&
					(graphCellFlags(matrix, c4, toroidal) & (BLOCK_AIR | BLOCK_GROUND)) === 0 &&
					!hasGraphRampCrossing(arena, cell, false, nc, true, nd, toroidal) &&
					!hasGraphRampCrossing(arena, c3, true, c4, false, nd, toroidal)
				) {
					return true;
				}
			}
			return false;
		};

		const targetHitsNeeded = Math.min(3, candCount);
		let fwdExpansions = 0;
		for (let d = 0; d < FWD_MAX_COST; d++) {
			// Early exit once all active targets are found, once top candidates within hysteresis
			// are collected, or once already-best hit beats any unvisited target by >8 cells.
			if (fwdExpansions >= MAX_FWD_DIAL_EXPANSIONS) {
				break;
			}
			if (hits.length >= candCount) {
				break;
			}
			if (hits.length >= targetHitsNeeded && d > bestHitCost + maxHysteresisBonus) {
				break;
			}
			if (hits.length >= 1 && d > bestHitCost + maxHysteresisBonus + 32) {
				break;
			}

			let eIdx = scratchHeads[d];
			while (eIdx !== -1) {
				const u = bucketPoolNode[eIdx];
				eIdx = bucketPoolNext[eIdx];
				if (fwdStamp[u] !== fStamp || fwdDist[u] !== d) continue;
				if (++fwdExpansions > MAX_FWD_DIAL_EXPANSIONS) break;

				const dir = (u & 3) as CARDINAL_DIR;
				const cell = u >> 2;

				// 1. Ground Spire collection at `cell`
				if (activePickupStamp[cell] === pToken && activePickupKind[cell] === 1) {
					if (hasSpireExitFromCell(cell, dir)) {
						recordHit(activePickupCandIdx[cell], d);
					}
				}

				const padMaskDir = PAD_DIR_REQ[dir];
				const cellOnPad = (graphCellFlags(matrix, cell, toroidal) & padMaskDir) === padMaskDir;

				// 2. Ground straight / 90-deg turns from `cell`
				for (let t = -1; t <= 1; t++) {
					const ndir = ((dir + t + 4) & 3) as CARDINAL_DIR;
					const nextCell = stepGraphCell(cell, ndir, toroidal);
					if (nextCell < 0) continue;
					const nextFlags = graphCellFlags(matrix, nextCell, toroidal);

					if ((nextFlags & BLOCK_GROUND) === 0) {
						const segTime = graphStepCost(arena, matrix, cell, PAD_DIR_REQ[ndir]);
						const nd = d + segTime + (t !== 0 ? TURN_COST : 0);
						if (nd < FWD_MAX_COST) {
							const ns = (nextCell << 2) | ndir;
							if (fwdStamp[ns] !== fStamp || nd < fwdDist[ns]) {
								fwdStamp[ns] = fStamp;
								fwdDist[ns] = nd;
								if (poolPtr < BUCKET_POOL_CAPACITY) {
									const idx = poolPtr++;
									bucketPoolNode[idx] = ns;
									bucketPoolNext[idx] = scratchHeads[nd];
									scratchHeads[nd] = idx;
								}
							}
						}
					}

					// 3. Straight 4-step jump along `ndir` when jumping obstacles, trails, switches, or active pickups
					const c2 = stepGraphCell(nextCell, ndir, toroidal);
					if (c2 < 0) continue;
					const c3 = stepGraphCell(c2, ndir, toroidal);
					if (c3 < 0) continue;
					const c4 = stepGraphCell(c3, ndir, toroidal);
					if (c4 < 0) continue;
					const c2Flags = graphCellFlags(matrix, c2, toroidal);
					const c3Flags = graphCellFlags(matrix, c3, toroidal);
					const c4Flags = graphCellFlags(matrix, c4, toroidal);

					const hasJumpSubject =
						(nextFlags & JUMP_TRIGGER_MASK) !== 0 ||
						(c2Flags & JUMP_TRIGGER_MASK) !== 0 ||
						(c3Flags & JUMP_TRIGGER_MASK) !== 0 ||
						activePickupStamp[nextCell] === pToken ||
						activePickupStamp[c2] === pToken ||
						activePickupStamp[c3] === pToken;

					if (
						hasJumpSubject &&
						(nextFlags & BLOCK_AIR) === 0 &&
						(c2Flags & BLOCK_AIR) === 0 &&
						(c3Flags & BLOCK_AIR) === 0 &&
						(c4Flags & (BLOCK_AIR | BLOCK_GROUND)) === 0 &&
						!hasGraphRampCrossing(arena, cell, false, nextCell, true, ndir, toroidal) &&
						!hasGraphRampCrossing(arena, c3, true, c4, false, ndir, toroidal)
					) {
						// Verify landing `c4` has at least one safe ground exit
						let landCanExit = false;
						for (let lt = -1; lt <= 1; lt++) {
							const ld = ((ndir + lt + 4) & 3) as CARDINAL_DIR;
							const exitCell = stepGraphCell(c4, ld, toroidal);
							if (exitCell >= 0 && (graphCellFlags(matrix, exitCell, toroidal) & BLOCK_GROUND) === 0) {
								landCanExit = true;
								break;
							}
						}
						if (landCanExit) {
							const reqMask = PAD_DIR_REQ[ndir];
							const turnCost = t !== 0 ? TURN_COST : 0;
							const t1 = graphStepCost(arena, matrix, cell, reqMask);
							const t2 = graphStepCost(arena, matrix, nextCell, reqMask);
							const t3 = graphStepCost(arena, matrix, c2, reqMask);
							const t4 = graphStepCost(arena, matrix, c3, reqMask);

							if (activePickupStamp[nextCell] === pToken) {
								recordHit(activePickupCandIdx[nextCell], d + turnCost + t1);
							}
							if (activePickupStamp[c2] === pToken) {
								recordHit(activePickupCandIdx[c2], d + turnCost + t1 + t2);
							}
							if (activePickupStamp[c3] === pToken) {
								recordHit(activePickupCandIdx[c3], d + turnCost + t1 + t2 + t3);
							}

							const jd = d + turnCost + t1 + t2 + t3 + t4 + 1; // +1 tie-break vs equal ground
							if (jd < FWD_MAX_COST) {
								const ls = (c4 << 2) | ndir;
								if (fwdStamp[ls] !== fStamp || jd < fwdDist[ls]) {
									fwdStamp[ls] = fStamp;
									fwdDist[ls] = jd;
									if (poolPtr < BUCKET_POOL_CAPACITY) {
										const idx = poolPtr++;
										bucketPoolNode[idx] = ls;
										bucketPoolNext[idx] = scratchHeads[jd];
										scratchHeads[jd] = idx;
									}
								}
							}
						}
					}
				}

				// 4. Lateral ground strafes (especially fast between adjacent speedpad lanes!)
				for (let sideTurn = -1; sideTurn <= 1; sideTurn += 2) {
					const sideDir = ((dir + sideTurn + 4) & 3) as CARDINAL_DIR;
					const sideCell = stepGraphCell(cell, sideDir, toroidal);
					if (sideCell < 0 || (graphCellFlags(matrix, sideCell, toroidal) & BLOCK_GROUND) !== 0) continue;
					const nextCell = stepGraphCell(sideCell, dir, toroidal);
					if (nextCell < 0 || (graphCellFlags(matrix, nextCell, toroidal) & BLOCK_GROUND) !== 0) continue;

					const sideOnPad = (graphCellFlags(matrix, sideCell, toroidal) & padMaskDir) === padMaskDir;
					const strafeCost = cellOnPad && sideOnPad
						? SPEEDPAD_STEP_COST + 1
						: sideOnPad
							? SPEEDPAD_STEP_COST + 3
							: SINGLE_LANE_STRAFE_COST;

					const nd = d + strafeCost;
					if (nd < FWD_MAX_COST) {
						const ns = (nextCell << 2) | dir;
						if (fwdStamp[ns] !== fStamp || nd < fwdDist[ns]) {
							fwdStamp[ns] = fStamp;
							fwdDist[ns] = nd;
							if (poolPtr < BUCKET_POOL_CAPACITY) {
								const idx = poolPtr++;
								bucketPoolNode[idx] = ns;
								bucketPoolNext[idx] = scratchHeads[nd];
								scratchHeads[nd] = idx;
							}
						}
					}
				}
			}
		}

		hits.sort((a, b) => a.totalCost - b.totalCost);
		const result: PickupCandidate[] = [];
		for (let i = 0; i < hits.length && result.length < MAX_SAFE_BACKWARD_PROBES; i++) {
			result.push(hits[i].cand);
		}
		return result;
	}

	/**
	 * Returns the set of ground state indices `((gz * GRID_SIZE + gx) << 2) | dir` that the bot
	 * is currently at (if grounded) or can touch down at (if currently mid-air).
	 */
	private getBotEntryGroundStates(
		arena: GridArena,
		vehicleId: number,
		ax: number,
		az: number,
		dir: CARDINAL_DIR,
		airborne: boolean,
		jumpStep: number
	): number[] {
		const toroidal = arena.cylindricalWrap;
		const results: number[] = [];
		if (!airborne || jumpStep >= JUMP_LANDING_INTERVAL) {
			results.push((canonCellIdx(ax, az, toroidal) << 2) | dir);
			return results;
		}

		// Currently airborne with jumpStep in 1..3: find reachable landing states at step 4
		const acts: readonly (0 | 1 | -1 | 2 | -2)[] = [0, 1, -1, 2, -2];
		const recurseAir = (gx: number, gz: number, d: CARDINAL_DIR, step: number): void => {
			if (step >= JUMP_LANDING_INTERVAL) {
				if (arena.evaluateCollision(gx, gz, false, 0, vehicleId) === 'None') {
					const st = (canonCellIdx(gx, gz, toroidal) << 2) | d;
					if (!results.includes(st)) results.push(st);
				}
				return;
			}
			for (let i = 0; i < acts.length; i++) {
				const a = acts[i];
				let px = gx;
				let pz = gz;
				let nd = d;
				if (a === 1 || a === -1) {
					nd = applyTurn(d, a);
				} else if (a === 2 || a === -2) {
					const sd = applyTurn(d, a > 0 ? 1 : -1);
					const spS = stepBotPhysicsCoord(arena, gx, gz, sd);
					if (arena.evaluateCollision(spS.checkGX, spS.checkGZ, true, 0, vehicleId) !== 'None') continue;
					px = spS.nextGX;
					pz = spS.nextGZ;
				}
				const spN = stepBotPhysicsCoord(arena, px, pz, nd);
				if (arena.evaluateCollision(spN.checkGX, spN.checkGZ, true, 0, vehicleId) !== 'None') continue;
				if (
					step + 1 >= JUMP_LANDING_INTERVAL &&
					arena.evaluateRampCollision(spN.effFromGX, spN.effFromGZ, true, spN.checkGX, spN.checkGZ, false) !== 0
				) {
					continue;
				}
				recurseAir(spN.nextGX, spN.nextGZ, nd, step + 1);
			}
		};

		recurseAir(ax, az, dir, jumpStep);
		if (results.length === 0) {
			results.push((canonCellIdx(ax, az, toroidal) << 2) | dir);
		}
		return results;
	}

	/**
	 * Runs a time-weighted Backward Dial Bucket Search from `(targetGX, targetGZ)` over directional
	 * ground states `(gx, gz, dir)` where speedpad-aligned steps cost 2 (`0.5x` time) and normal
	 * street steps cost 4 (`1.0x` time). Stops early once all `startGroundStates` are reached (+ margin).
	 */
	private computeBackwardDistanceField(
		session: BotReadOnlySession,
		mem: BotMemory,
		ax: number,
		az: number,
		targetGX: number,
		targetGZ: number,
		isSpire: boolean,
		targetIsSpeedpadCharge: boolean,
		allowSacrifice: boolean,
		startGroundStates: number[],
		ignoreTrailVehicleId = 0,
		maxExpansions = MAX_ASTAR_POPS_PRIMARY,
		selfVehicleId = 0
	): boolean {
		this.lastBackwardPops = 0;
		const arena = session.arena;
		const matrix = arena.matrix;
		const toroidal = arena.cylindricalWrap;
		const obsToken = this.curObsToken;

		mem.curStamp = (mem.curStamp + 1) | 0;
		if (mem.curStamp <= 0) {
			mem.distStamp.fill(0);
			mem.curStamp = 1;
		}
		const stamp = mem.curStamp;
		const dist = mem.distField;
		const distStamp = mem.distStamp;

		const ignoreGroundVal = (ignoreTrailVehicleId & 0x07) << GROUND_VEHICLE_SHIFT;
		const ignoreAirVal = (ignoreTrailVehicleId & 0x07) << AIR_VEHICLE_SHIFT;
		const startCell0 = startGroundStates.length > 0 ? (startGroundStates[0] >> 2) : -1;

		const isVehicleFree = (cell: number, mask: number, ignoreVal: number): boolean => {
			const v0 = matrix[cell] & mask;
			if (v0 !== 0 && v0 !== ignoreVal) return false;
			if (toroidal) {
				if (CELL_GZ[cell] === 0) {
					const v2 = matrix[cell + BOT_CANON_SPAN * GRID_SIZE] & mask;
					if (v2 !== 0 && v2 !== ignoreVal) return false;
				}
			}
			return true;
		};

		const isGroundClear = (cell: number): boolean => {
			if (cell < 0) return false;
			if (!toroidal) {
				if (!INTERIOR_CELL[cell]) return false;
			} else {
				const gx = CELL_GX[cell];
				if (gx <= 0 || gx >= BOT_CANON_SPAN || CELL_GZ[cell] >= BOT_CANON_SPAN) return false;
			}
			const f = graphCellFlags(matrix, cell, toroidal);
			if ((f & (OBSTACLE_LOW_BIT | OBSTACLE_TALL_BIT | POWER_TOWER_BIT)) !== 0) return false;
			if ((f & MINIGAME_SPIRE_OWNER_MASK) !== 0 && selfVehicleId > 0) {
				const spOwner = (f & MINIGAME_SPIRE_OWNER_MASK) >>> MINIGAME_SPIRE_OWNER_SHIFT;
				if (spOwner !== selfVehicleId) return false;
			}
			return isVehicleFree(cell, GROUND_VEHICLE_MASK, ignoreGroundVal);
		};

		const isGroundClearOrStart = (cell: number): boolean => {
			return cell >= 0 && (cell === startCell0 || isGroundClear(cell));
		};

		const isAirClear = (cell: number): boolean => {
			if (cell < 0) return false;
			if (!toroidal) {
				if (!INTERIOR_CELL[cell]) return false;
			} else {
				const gx = CELL_GX[cell];
				if (gx <= 0 || gx >= BOT_CANON_SPAN || CELL_GZ[cell] >= BOT_CANON_SPAN) return false;
			}
			const f = graphCellFlags(matrix, cell, toroidal);
			if ((f & (OBSTACLE_TALL_BIT | POWER_TOWER_BIT)) !== 0) return false;
			if ((f & MINIGAME_SPIRE_OWNER_MASK) !== 0 && selfVehicleId > 0) {
				const spOwner = (f & MINIGAME_SPIRE_OWNER_MASK) >>> MINIGAME_SPIRE_OWNER_SHIFT;
				if (spOwner !== selfVehicleId) return false;
			}
			return isVehicleFree(cell, AIR_VEHICLE_MASK, ignoreAirVal);
		};

		const axCanon = ax;
		const azCanon = canonCoord(az, toroidal);
		const targetManhattan = gridManhattan(targetGX, targetGZ, axCanon, azCanon, toroidal);
		// Exact admissible heuristic near targets, scaling up to STEP_COST / STEP_COST+1 at medium/long
		// range so cross-map cylindrical queries in ELEVATED or COLLAPSE resolve within pop budget.
		const hScale = targetManhattan > 72
			? STEP_COST + 1
			: targetManhattan > 20
			? STEP_COST
			: SPEEDPAD_STEP_COST;
		const vToken = nextVisitToken();
		let heapSize = 0;
		let maxBucket = MAX_BUCKET_DIST - 1;

		const enqueue = (u: number, g: number, isStraightExit = false): void => {
			if (scratchVisitStamp[u] === vToken) return;
			const cell = u >> 2;
			const h = gridManhattan(CELL_GX[cell], CELL_GZ[cell], axCanon, azCanon, toroidal) * hScale;
			const f = g + h;
			if (f > maxBucket) return;
			if (distStamp[u] !== stamp || g < dist[u]) {
				distStamp[u] = stamp;
				dist[u] = g;
				scratchStraightExit[u] = isStraightExit ? 1 : 0;
				if (heapSize < HEAP_CAPACITY) {
					let idx = heapSize++;
					while (idx > 0) {
						const parent = (idx - 1) >> 1;
						const pf = heapF[parent];
						if (pf <= f) break;
						heapF[idx] = pf;
						heapG[idx] = heapG[parent];
						heapU[idx] = heapU[parent];
						idx = parent;
					}
					heapF[idx] = f;
					heapG[idx] = g;
					heapU[idx] = u;
				}
			} else if (g === dist[u] && isStraightExit) {
				scratchStraightExit[u] = 1;
			}
		};

		const targetCell = canonCellIdx(targetGX, targetGZ, toroidal);
		const keepOutToken = globalKeepOutToken;
		const keepOutCost = (c: number): number => (keepOutStamp[c] === keepOutToken ? KEEP_OUT_STEP_COST : 0);

		// 1. Seed ground arrival at target (for Spires when targetCell is clear on ground)
		if (isSpire && isGroundClearOrStart(targetCell)) {
			for (let dir = 0; dir < 4; dir++) {
				let canExit = false;
				for (let t = -1; t <= 1; t++) {
					const ndir = ((dir + t + 4) & 3) as CARDINAL_DIR;
					const nextC = stepGraphCell(targetCell, ndir, toroidal);
					if (nextC < 0) continue;
					if (isGroundClear(nextC) || (allowSacrifice && isAirClear(nextC))) {
						canExit = true;
						break;
					}
					const c2 = stepGraphCell(nextC, ndir, toroidal);
					if (c2 < 0) continue;
					const c3 = stepGraphCell(c2, ndir, toroidal);
					if (c3 < 0) continue;
					const c4 = stepGraphCell(c3, ndir, toroidal);
					if (c4 < 0) continue;
					if (
						isAirClear(nextC) &&
						!hasGraphRampCrossing(arena, targetCell, false, nextC, true, ndir, toroidal) &&
						isAirClear(c2) &&
						isAirClear(c3) &&
						isAirClear(c4) &&
						isGroundClear(c4) &&
						!hasGraphRampCrossing(arena, c3, true, c4, false, ndir, toroidal)
					) {
						canExit = true;
						break;
					}
				}
				if (canExit) {
					enqueue((targetCell << 2) | dir, 0, true);
				}
			}
		}

		// 2. Seed airborne jump-launch states `L0` that pass over `(targetGX, targetGZ)` at jumpStep 1, 2, or 3
		if (isAirClear(targetCell)) {
			this.seedAirbornePassOverLaunches(
				arena,
				targetGX,
				targetGZ,
				allowSacrifice,
				isGroundClearOrStart,
				isAirClear,
				enqueue
			);
		}

		if (heapSize === 0) {
			return false;
		}

		let reachedAnyStart = false;
		let reachedStartMask = 0;
		const fullStartMask =
			startGroundStates.length <= 30 ? (1 << startGroundStates.length) - 1 : -1;
		// Speedpad strafe >= 2 + 2 = 4 matches h = 2 * manhattan monotonicity (2 * 1 delta <= 4)
		const strafeSpeedpadOverhead = targetIsSpeedpadCharge ? 2 : 3;

		let pops = 0;
		while (heapSize > 0 && pops < maxExpansions) {
			const f = heapF[0];
			if (f > maxBucket) break;
			const g = heapG[0];
			const u = heapU[0];
			pops++;

			const lastIdx = --heapSize;
			if (lastIdx > 0) {
				const lastF = heapF[lastIdx];
				const lastG = heapG[lastIdx];
				const lastU = heapU[lastIdx];
				let i = 0;
				const half = lastIdx >> 1;
				while (i < half) {
					let child = (i << 1) + 1;
					let childF = heapF[child];
					const right = child + 1;
					if (right < lastIdx && heapF[right] < childF) {
						child = right;
						childF = heapF[right];
					}
					if (lastF <= childF) break;
					heapF[i] = childF;
					heapG[i] = heapG[child];
					heapU[i] = heapU[child];
					i = child;
				}
				heapF[i] = lastF;
				heapG[i] = lastG;
				heapU[i] = lastU;
			}

			if (distStamp[u] !== stamp || dist[u] !== g || scratchVisitStamp[u] === vToken) continue;
			scratchVisitStamp[u] = vToken;

			const cell = u >> 2;
			for (let si = 0; si < startGroundStates.length; si++) {
				if (startGroundStates[si] === u) {
					reachedAnyStart = true;
					if (si < 30) {
						reachedStartMask |= 1 << si;
					}
					const singleMargin = hScale <= 3 ? 32 : 26;
					const multiMargin = hScale <= 3 ? 40 : 36;
					const margin =
						startGroundStates.length === 1 || (fullStartMask > 0 && reachedStartMask === fullStartMask)
							? singleMargin
							: multiMargin;
					if (f + margin < maxBucket) {
						maxBucket = f + margin;
					}
					break;
				}
			}

				const ndir = (u & 3) as CARDINAL_DIR;
				const prevCell = backstepGraphCell(cell, ndir, toroidal);

				if (prevCell < 0 || (!toroidal && !INTERIOR_CELL[prevCell] && prevCell !== startCell0)) {
					continue;
				}

				const padMaskN = PAD_DIR_REQ[ndir];
				const prevSegCost = graphStepCost(arena, matrix, prevCell, padMaskN);

				// A. Ground straight / 90-degree turn predecessors
				if (g + prevSegCost <= maxBucket && isGroundClearOrStart(prevCell)) {
					const nd = g + prevSegCost + keepOutCost(prevCell);
					const base = prevCell << 2;
					enqueue(base | ndir, nd, true);
					if (nd + TURN_COST <= maxBucket) {
						enqueue(base | ((ndir + 1) & 3), nd + TURN_COST, false);
						enqueue(base | ((ndir + 3) & 3), nd + TURN_COST, false);
					}

					// B. Ground strafe predecessors (parallel lane switch preserving heading)
					//    Along parallel speedpads, strafing preserves 2x boost and costs dramatically
					//    less than an S-bend turn (3..4 vs 10).
					const prevOnPad = prevSegCost === SPEEDPAD_STEP_COST;
					for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
						const sideDir = ((ndir + (sideIdx === 0 ? 1 : 3)) & 3) as CARDINAL_DIR;
						const preStrafeCell = backstepGraphCell(prevCell, sideDir, toroidal);
						if (!isGroundClearOrStart(preStrafeCell)) continue;
						const preOnPad = (graphCellFlags(matrix, preStrafeCell, toroidal) & padMaskN) === padMaskN;

						let strafeDist: number;
						if (scratchStraightExit[u] === 1) {
							if (prevOnPad && preOnPad) {
								strafeDist = g + SPEEDPAD_STEP_COST + strafeSpeedpadOverhead;
							} else if (prevOnPad) {
								strafeDist = g + SPEEDPAD_STEP_COST + 3;
							} else {
								strafeDist = g + SINGLE_LANE_STRAFE_COST;
							}
						} else {
							strafeDist = g + 6 * STEP_COST;
						}
						strafeDist += keepOutCost(preStrafeCell);
						if (strafeDist <= maxBucket) {
							enqueue((preStrafeCell << 2) | ndir, strafeDist, false);
						}
					}
				}

				// C. Jump predecessors landing at `cell` with heading `ndir`
				if (g + MIN_JUMP_STEP_COST <= maxBucket && isAirClear(cell)) {
					const c3 = backstepGraphCell(cell, ndir, toroidal);
					if (c3 >= 0 && isAirClear(c3)) {
						const c2 = backstepGraphCell(c3, ndir, toroidal);
						if (c2 >= 0 && isAirClear(c2)) {
							const c3Flags = graphCellFlags(matrix, c3, toroidal);
							const c2Flags = graphCellFlags(matrix, c2, toroidal);
							const c23Block = (c3Flags | c2Flags) & BLOCK_GROUND;
							let rampC3State = 0; // 0 = unchecked, 1 = clear, 2 = blocked
							const c3Cost = graphStepCost(arena, matrix, c3, padMaskN);
							const c2Cost = graphStepCost(arena, matrix, c2, padMaskN);

							const c1 = backstepGraphCell(c2, ndir, toroidal);
							if (
								c1 >= 0 &&
								((c23Block | graphCellFlags(matrix, c1, toroidal)) & BLOCK_GROUND) !== 0 &&
								isAirClear(c1)
							) {
								if (rampC3State === 0) {
									rampC3State =
										ignoreTrailVehicleId <= 0 && hasGraphRampCrossing(arena, c3, true, cell, false, ndir, toroidal)
											? 2
											: 1;
								}
								if (rampC3State === 1) {
									const c0 = backstepGraphCell(c1, ndir, toroidal);
									if (
										isGroundClearOrStart(c0) &&
										(ignoreTrailVehicleId > 0 || !hasGraphRampCrossing(arena, c0, false, c1, true, ndir, toroidal))
									) {
										const c1Cost = graphStepCost(arena, matrix, c1, padMaskN);
										const c0Cost = graphStepCost(arena, matrix, c0, padMaskN);
										const hasMag =
											((matrix[c1] & OBSTACLE_LOW_BIT) !== 0 && activeObsStamp[c1] === obsToken) ||
											((matrix[c2] & OBSTACLE_LOW_BIT) !== 0 && activeObsStamp[c2] === obsToken) ||
											((matrix[c3] & OBSTACLE_LOW_BIT) !== 0 && activeObsStamp[c3] === obsToken);
										const jd = g + c0Cost + c1Cost + c2Cost + c3Cost + keepOutCost(c2) * 4 + (hasMag ? 0 : 1);
										if (jd <= maxBucket) {
											const base0 = c0 << 2;
											enqueue(base0 | ndir, jd, true);
											enqueue(base0 | ((ndir + 1) & 3), jd + TURN_COST, false);
											enqueue(base0 | ((ndir + 3) & 3), jd + TURN_COST, false);
										}
									}
								}
							}

							// Mid-air 90-deg turn at c2 (L2)
							if (rampC3State !== 2) {
								for (let turnSide = -1; turnSide <= 1; turnSide += 2) {
									const d1 = ((ndir + turnSide + 4) & 3) as CARDINAL_DIR;
									const l1 = backstepGraphCell(c2, d1, toroidal);
									if (
										l1 < 0 ||
										((c23Block | graphCellFlags(matrix, l1, toroidal)) & BLOCK_GROUND) === 0 ||
										!isAirClear(l1)
									) {
										continue;
									}
									if (rampC3State === 0) {
										rampC3State =
											ignoreTrailVehicleId <= 0 && hasGraphRampCrossing(arena, c3, true, cell, false, ndir, toroidal)
												? 2
												: 1;
									}
									if (rampC3State === 2) break;
									const l0 = backstepGraphCell(l1, d1, toroidal);
									if (
										isGroundClearOrStart(l0) &&
										(ignoreTrailVehicleId > 0 || !hasGraphRampCrossing(arena, l0, false, l1, true, d1, toroidal))
									) {
										const padMaskD1 = PAD_DIR_REQ[d1];
										const l1Cost = graphStepCost(arena, matrix, l1, padMaskD1);
										const l0Cost = graphStepCost(arena, matrix, l0, padMaskD1);
										const hasMagTurn =
											((matrix[l1] & OBSTACLE_LOW_BIT) !== 0 && activeObsStamp[l1] === obsToken) ||
											((matrix[c2] & OBSTACLE_LOW_BIT) !== 0 && activeObsStamp[c2] === obsToken) ||
											((matrix[c3] & OBSTACLE_LOW_BIT) !== 0 && activeObsStamp[c3] === obsToken);
										const jdTurn =
											g + l0Cost + l1Cost + c2Cost + c3Cost + keepOutCost(c2) * 4 + TURN_COST + (hasMagTurn ? 0 : 1);
										if (jdTurn <= maxBucket) {
											const baseL0 = l0 << 2;
											enqueue(baseL0 | d1, jdTurn, false);
											enqueue(baseL0 | ((d1 + 1) & 3), jdTurn + TURN_COST, false);
											enqueue(baseL0 | ((d1 + 3) & 3), jdTurn + TURN_COST, false);
										}
									}
								}
							}
						}
					}
				}
		}

		this.lastBackwardPops = pops;
		return reachedAnyStart;
	}

	/**
	 * Finds all ground launch states `(L0.x, L0.z, dir)` from which launching a jump passes through
	 * `(targetGX, targetGZ)` in the air at jumpStep 1, 2, or 3 (including straight and mid-air turn/strafe jumps)
	 * and either lands safely at `L4 -> L5` (when `allowSacrifice` is false) or survives `claimCurrentSegment`
	 * at `(targetGX, targetGZ)` (when `allowSacrifice` is true).
	 */
	private seedAirbornePassOverLaunches(
		arena: GridArena,
		targetGX: number,
		targetGZ: number,
		allowSacrifice: boolean,
		isGroundClearOrStart: (cell: number) => boolean,
		isAirClear: (cell: number) => boolean,
		enqueue: (state: number, dist: number, isStraightExit?: boolean) => void
	): void {
		const matrix = arena.matrix;
		const toroidal = arena.cylindricalWrap;
		const acts: readonly (0 | 1 | -1 | 2 | -2)[] = [0, 1, -1, 2, -2];
		const canonTX = targetGX;
		const canonTZ = canonCoord(targetGZ, toroidal);

		const canCompleteJumpFrom = (gx: number, gz: number, dir: CARDINAL_DIR, step: number): boolean => {
			const curCell = gz * GRID_SIZE + gx;
			for (let i = 0; i < acts.length; i++) {
				const a = acts[i];
				let pCell = curCell;
				let px = gx;
				let pz = gz;
				let nd = dir;
				if (a === 1 || a === -1) {
					nd = applyTurn(dir, a);
				} else if (a === 2 || a === -2) {
					const sd = applyTurn(dir, a > 0 ? 1 : -1);
					const sideCell = stepGraphCell(curCell, sd, toroidal);
					if (sideCell < 0 || !isAirClear(sideCell)) continue;
					pCell = sideCell;
					px = CELL_GX[sideCell];
					pz = CELL_GZ[sideCell];
				}
				const nCell = stepGraphCell(pCell, nd, toroidal);
				if (nCell < 0 || !isAirClear(nCell)) continue;

				if (allowSacrifice) {
					return true;
				}

				const nextStep = step + 1;
				if (nextStep >= JUMP_LANDING_INTERVAL) {
					if (!isGroundClearOrStart(nCell)) continue;
					if (hasGraphRampCrossing(arena, pCell, true, nCell, false, nd, toroidal)) continue;
					for (let t = -1; t <= 1; t++) {
						const exitDir = ((nd + t + 4) & 3) as CARDINAL_DIR;
						const exitCell = stepGraphCell(nCell, exitDir, toroidal);
						if (exitCell >= 0 && isGroundClearOrStart(exitCell)) {
							return true;
						}
					}
				} else {
					if (canCompleteJumpFrom(CELL_GX[nCell], CELL_GZ[nCell], nd, nextStep)) {
						return true;
					}
				}
			}
			return false;
		};

		for (let arrivalDir = 0; arrivalDir < 4; arrivalDir++) {
			for (let targetStep = 1; targetStep <= 3; targetStep++) {
				if (!canCompleteJumpFrom(canonTX, canonTZ, arrivalDir as CARDINAL_DIR, targetStep)) {
					continue;
				}

				const traceBackAir = (
					cx: number,
					cz: number,
					cdir: number,
					remSteps: number,
					accCost: number,
					airTurns: number
				): void => {
					const curCell = cz * GRID_SIZE + cx;
					const prevCell = backstepGraphCell(curCell, cdir as CARDINAL_DIR, toroidal);
					if (prevCell < 0) return;

					const segTime = graphStepCost(arena, matrix, prevCell, PAD_DIR_REQ[cdir]);
					const nextCost = accCost + segTime;

					if (remSteps === 1) {
						if (
							isGroundClearOrStart(prevCell) &&
							!hasGraphRampCrossing(arena, prevCell, false, curCell, true, cdir as CARDINAL_DIR, toroidal)
						) {
							const base0 = prevCell << 2;
							enqueue(base0 | cdir, nextCost, airTurns === 0);
							enqueue(base0 | ((cdir + 1) & 3), nextCost + TURN_COST, false);
							enqueue(base0 | ((cdir + 3) & 3), nextCost + TURN_COST, false);
						}
						return;
					}
					if (!isAirClear(prevCell)) return;
					const prevX = CELL_GX[prevCell];
					const prevZ = CELL_GZ[prevCell];
					traceBackAir(prevX, prevZ, cdir, remSteps - 1, nextCost, airTurns);
					traceBackAir(prevX, prevZ, (cdir + 1) & 3, remSteps - 1, nextCost + TURN_COST, airTurns + 1);
					traceBackAir(prevX, prevZ, (cdir + 3) & 3, remSteps - 1, nextCost + TURN_COST, airTurns + 1);
				};

				traceBackAir(canonTX, canonTZ, arrivalDir, targetStep, 0, 0);
			}
		}
	}

	/**
	 * Counts how many distinct grid intersections are reachable from `(startGX, startGZ, startDir)`
	 * on the currently mutated `arena.matrix` (including 4-step jumps over ground trails/obstacles),
	 * capped at `SAFE_SURVIVAL_CELLS` (45). Runs in < 2 microseconds.
	 */
	private countReachableSurvivalCells(
		arena: GridArena,
		startGX: number,
		startGZ: number,
		startDir: CARDINAL_DIR
	): number {
		const matrix = arena.matrix;
		const toroidal = arena.cylindricalWrap;
		const vToken = nextVisitToken();
		const cToken = nextSurvivalToken();

		const startCell = canonCellIdx(startGX, startGZ, toroidal);
		const startState = (startCell << 2) | startDir;
		scratchVisitStamp[startState] = vToken;
		survivalCellStamp[startCell] = cToken;
		survivalQueue[0] = startState;

		let head = 0;
		let tail = 1;
		let cellCount = 1;

		while (head < tail && cellCount < SAFE_SURVIVAL_CELLS) {
			const cur = survivalQueue[head++];
			const dir = cur & 3;
			const cell = cur >> 2;

			for (let t = -1; t <= 1; t++) {
				const ndir = ((dir + t + 4) & 3) as CARDINAL_DIR;
				const nextCell = stepGraphCell(cell, ndir, toroidal);
				if (nextCell < 0) continue;
				const nextFlags = graphCellFlags(matrix, nextCell, toroidal);

				// 1. Ground step
				if ((nextFlags & BLOCK_GROUND) === 0) {
					const nextState = (nextCell << 2) | ndir;
					if (scratchVisitStamp[nextState] !== vToken) {
						scratchVisitStamp[nextState] = vToken;
						if (survivalCellStamp[nextCell] !== cToken) {
							survivalCellStamp[nextCell] = cToken;
							cellCount++;
							if (cellCount >= SAFE_SURVIVAL_CELLS) return cellCount;
						}
						if (tail < survivalQueue.length) {
							survivalQueue[tail++] = nextState;
						}
					}
				} else if (
					(nextFlags & BLOCK_AIR) === 0 &&
					!hasGraphRampCrossing(arena, cell, false, nextCell, true, ndir, toroidal)
				) {
					// 2. Jump over ground trail / low obstacle / switch (4 steps along ndir)
					const c2 = stepGraphCell(nextCell, ndir, toroidal);
					if (c2 < 0) continue;
					const c3 = stepGraphCell(c2, ndir, toroidal);
					if (c3 < 0) continue;
					const c4 = stepGraphCell(c3, ndir, toroidal);
					if (
						c4 >= 0 &&
						(graphCellFlags(matrix, c2, toroidal) & BLOCK_AIR) === 0 &&
						(graphCellFlags(matrix, c3, toroidal) & BLOCK_AIR) === 0 &&
						(graphCellFlags(matrix, c4, toroidal) & (BLOCK_AIR | BLOCK_GROUND)) === 0 &&
						!hasGraphRampCrossing(arena, c3, true, c4, false, ndir, toroidal)
					) {
						const landState = (c4 << 2) | ndir;
						if (scratchVisitStamp[landState] !== vToken) {
							scratchVisitStamp[landState] = vToken;
							if (survivalCellStamp[c4] !== cToken) {
								survivalCellStamp[c4] = cToken;
								cellCount++;
								if (cellCount >= SAFE_SURVIVAL_CELLS) return cellCount;
							}
							if (tail < survivalQueue.length) {
								survivalQueue[tail++] = landState;
							}
						}
					}
				}
			}
		}

		return cellCount;
	}

	/**
	 * Recursive lookahead tree search starting at the approaching intersection `(ax, az)`.
	 * Simulates exact `GridVehicleState` mechanics (ground/air turns, strafes, jumps, landings,
	 * trail mutations, spire/magnetic pickups, and switches) and selects the best immediate action.
	 */
	private runRecursiveLookahead(
		session: BotReadOnlySession,
		player: BotReadOnlyPlayer,
		mem: BotMemory,
		ax: number,
		az: number,
		phase: 'collect' | 'wander'
	): MoveOption {
		const arena = session.arena;
		const matrix = arena.matrix;
		const toroidal = arena.cylindricalWrap;
		const switchesActive = isSwitchPhase(session.reactorPhase);
		const obsToken = this.curObsToken;
		const gs = player.gridState;
		const vehicleId = player.playerId;

		// Gather other active vehicles' immediate front positions to avoid head-on simultaneous collisions
		let hazardCount = 0;
		for (const other of session.players.values()) {
			if (other.playerId !== vehicleId && other.state === VEHICLE_STATE.DRIVING && !other.gridState.collided) {
				const sp1 = stepBotPhysicsCoord(arena, other.gridState.gx, other.gridState.gz, other.gridState.cardinalDir);
				if (hazardCount + 2 <= scratchHazardCells.length) {
					scratchHazardCells[hazardCount++] = canonCellIdx(sp1.checkGX, sp1.checkGZ, toroidal);
					const sp2 = stepBotPhysicsCoord(arena, sp1.nextGX, sp1.nextGZ, other.gridState.cardinalDir);
					scratchHazardCells[hazardCount++] = canonCellIdx(sp2.checkGX, sp2.checkGZ, toroidal);
				}
			}
		}

		let bestSafeScore = -1e15;
		let bestSafeMove: MoveOption | null = null;

		let bestFallbackScore = -1e15;
		let bestFallbackMove: MoveOption = MOVES_ROOT_GROUND[0];

		const MAX_GROUND_DEPTH = 4;
		const targetKey =
			mem.targetGZ * GRID_SIZE +
			mem.targetGX +
			(mem.targetType === 'magnetic' ? NUM_CELLS : mem.targetType === 'switch' ? NUM_CELLS * 2 : 0);
		const chasingSpeedpadCharge =
			phase === 'collect' && mem.targetType === 'magnetic' && mem.targetOnSpeedpad;

		const hasCollectedKey = (len: number, key: number): boolean => {
			for (let k = 0; k < len; k++) {
				if (lookaheadCollected[k] === key) return true;
			}
			return false;
		};

		const hasHazardCell = (cell: number): boolean => {
			for (let h = 0; h < hazardCount; h++) {
				if (scratchHazardCells[h] === cell) return true;
			}
			return false;
		};

		const evaluateSequence = (
			firstMove: MoveOption,
			curGX: number,
			curGZ: number,
			curDir: CARDINAL_DIR,
			curAirborne: boolean,
			curJumpStep: number,
			depth: number,
			prevAction: 0 | 1 | -1 | 2 | -2,
			pathCost: number,
			pickupReward: number,
			styleBonus: number,
			collectedLen: number
		): void => {
			let nowAirborne = curAirborne;
			let nowJumpStep = curJumpStep;
			let landedHere = false;

			const arrIdx = curGZ * GRID_SIZE + curGX;
			const savedArrVal = matrix[arrIdx];

			if (nowAirborne && nowJumpStep >= JUMP_LANDING_INTERVAL) {
				nowAirborne = false;
				nowJumpStep = 0;
				landedHere = true;
				if (arena.getAirVehicleId(curGX, curGZ) === vehicleId) {
					arena.setAirVehicleId(curGX, curGZ, 0);
				}
				if (arena.evaluateCollision(curGX, curGZ, false, 0, vehicleId) !== 'None') {
					matrix[arrIdx] = savedArrVal;
					this.recordPartialCollisionScore(
						firstMove,
						depth,
						pickupReward,
						hasCollectedKey(collectedLen, targetKey),
						mem.sacrificeMode,
						(sc) => {
							if (sc > bestFallbackScore) {
								bestFallbackScore = sc;
								bestFallbackMove = firstMove;
							}
						}
					);
					return;
				}
			}

			const curOnPad = (matrix[arrIdx] & PAD_DIR_REQ[curDir]) === PAD_DIR_REQ[curDir];
			const onSpeedpadChargeRun = curOnPad && chasingSpeedpadCharge;

			// Determine candidate actions at this depth using zero-allocation constant move tables
			let candidateMoves: readonly MoveOption[];
			if (depth === 1) {
				candidateMoves = nowAirborne ? MOVES_AIR_WITH_STRAFE : MOVES_ROOT_GROUND;
			} else if (nowAirborne) {
				candidateMoves =
					depth <= 3 && prevAction === 0 && onSpeedpadChargeRun
						? MOVES_AIR_WITH_STRAFE
						: MOVES_STRAIGHT_AND_TURNS;
			} else if (depth === 2) {
				candidateMoves = prevAction === 0 ? MOVES_GROUND_D2_STRAFE : MOVES_GROUND_D2_BASIC;
			} else if (depth === 3) {
				candidateMoves =
					prevAction === 0 ? MOVES_GROUND_D3_STRAFE : MOVES_GROUND_D3_BASIC;
			} else {
				candidateMoves = MOVES_STRAIGHT_AND_TURNS;
			}

			for (let mIdx = 0; mIdx < candidateMoves.length; mIdx++) {
				const move = candidateMoves[mIdx];
				const rootMove = depth === 1 ? move : firstMove;

				// Step 2: Execute turn or strafe at (curGX, curGZ)
				let postX = curGX;
				let postZ = curGZ;
				let newDir = curDir;
				let strafeDir = 0;

				if (move.turnAction === 1 || move.turnAction === -1) {
					newDir = applyTurn(curDir, move.turnAction);
				} else if (move.turnAction === 2 || move.turnAction === -2) {
					strafeDir = move.turnAction > 0 ? 1 : -1;
					const sideDir = applyTurn(curDir, strafeDir);
					const spStrafe = stepBotPhysicsCoord(arena, curGX, curGZ, sideDir);
					if (arena.evaluateCollision(spStrafe.checkGX, spStrafe.checkGZ, nowAirborne, 0, vehicleId) !== 'None') {
						if (depth > 1) {
							this.recordPartialCollisionScore(
								rootMove,
								depth,
								pickupReward,
								hasCollectedKey(collectedLen, targetKey),
								mem.sacrificeMode,
								(sc) => {
									if (sc > bestFallbackScore) {
										bestFallbackScore = sc;
										bestFallbackMove = rootMove;
									}
								}
							);
						}
						continue;
					}
					postX = spStrafe.nextGX;
					postZ = spStrafe.nextGZ;
				}

				// Prune pointless open-space jumps whose 3-cell airborne arc is completely clear on ground
				if (!nowAirborne && move.jump) {
					const postCanon = canonCellIdx(postX, postZ, toroidal);
					const j1 = stepGraphCell(postCanon, newDir, toroidal);
					const j2 = j1 >= 0 ? stepGraphCell(j1, newDir, toroidal) : -1;
					const j3 = j2 >= 0 ? stepGraphCell(j2, newDir, toroidal) : -1;
					const nearSpeedpadTarget =
						chasingSpeedpadCharge &&
						gridManhattan(postX, postZ, mem.targetGX, mem.targetGZ, toroidal) <= 5;
					if (
						!nearSpeedpadTarget &&
						j1 >= 0 &&
						j2 >= 0 &&
						j3 >= 0 &&
						((graphCellFlags(matrix, j1, toroidal) |
							graphCellFlags(matrix, j2, toroidal) |
							graphCellFlags(matrix, j3, toroidal)) &
							(BLOCK_GROUND | PICKUP_BIT)) ===
							0 &&
						!hasHazardCell(j1) &&
						!hasHazardCell(j2) &&
						!hasHazardCell(j3)
					) {
						continue;
					}
				}

				// Step 3: Execute jump or advance airborne jumpStep
				let exitAirborne = nowAirborne;
				let exitJumpStep = nowJumpStep;
				let executedJump = false;

				if (!nowAirborne) {
					if (move.jump) {
						exitAirborne = true;
						exitJumpStep = 1;
						executedJump = true;
					} else {
						exitAirborne = false;
						exitJumpStep = 0;
					}
				} else {
					exitAirborne = true;
					exitJumpStep = nowJumpStep + 1;
				}

				// Step 4: Claim next segment leaving (postX, postZ) toward (nextX, nextZ)
				const spNext = stepBotPhysicsCoord(arena, postX, postZ, newDir);
				const segFromAir = exitAirborne && exitJumpStep > 1;
				const segToAir = exitAirborne && exitJumpStep < JUMP_LANDING_INTERVAL;
				if (
					arena.evaluateCollision(spNext.checkGX, spNext.checkGZ, exitAirborne, 0, vehicleId) !== 'None' ||
					(segFromAir !== segToAir &&
						arena.evaluateRampCollision(
							spNext.effFromGX,
							spNext.effFromGZ,
							segFromAir,
							spNext.checkGX,
							spNext.checkGZ,
							segToAir
						) !== 0)
				) {
					if (depth > 1) {
						this.recordPartialCollisionScore(
							rootMove,
							depth,
							pickupReward,
							hasCollectedKey(collectedLen, targetKey),
							mem.sacrificeMode,
							(sc) => {
								if (sc > bestFallbackScore) {
									bestFallbackScore = sc;
									bestFallbackMove = rootMove;
								}
							}
						);
					}
					continue;
				}

				const nextX = spNext.nextGX;
				const nextZ = spNext.nextGZ;
				const checkCanon = canonCellIdx(spNext.checkGX, spNext.checkGZ, toroidal);
				let hazardPenalty = 0;
				if (depth <= 2 && hasHazardCell(checkCanon)) {
					hazardPenalty = 8000;
				}

				// Step 5: Evaluate pickups collected at this non-colliding intersection step (Spires, Charges & Switches)
				let stepPickupReward = pickupReward;
				let nextCollectedLen = collectedLen;

				if (strafeDir !== 0) {
					const preCell = curGZ * GRID_SIZE + curGX;
					const preOwnsMiniSpire = arena.getMinigameSpireOwnerId(curGX, curGZ) === vehicleId;
					const preWormGoal =
						session.reactorPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE &&
						curGX === mem.targetGX &&
						curGZ === mem.targetGZ;
					if ((arena.hasPickup(curGX, curGZ) || preOwnsMiniSpire || preWormGoal) && !hasCollectedKey(nextCollectedLen, preCell)) {
						if (nextCollectedLen < lookaheadCollected.length) {
							lookaheadCollected[nextCollectedLen++] = preCell;
						}
						stepPickupReward += (preOwnsMiniSpire || preWormGoal ? 500000 : 100000) - depth * 600;
					}
					if (
						exitAirborne &&
						(matrix[preCell] & OBSTACLE_LOW_BIT) !== 0 &&
						activeObsStamp[preCell] === obsToken &&
						!hasCollectedKey(nextCollectedLen, preCell + NUM_CELLS)
					) {
						if (nextCollectedLen < lookaheadCollected.length) {
							lookaheadCollected[nextCollectedLen++] = preCell + NUM_CELLS;
						}
						stepPickupReward += 100000 - depth * 600;
					}
					if (
						switchesActive &&
						(matrix[preCell] & SWITCH_OWNER_MASK) !== 0 &&
						session.isSwitchActive(curGX, curGZ, vehicleId) &&
						!hasCollectedKey(nextCollectedLen, preCell + NUM_CELLS * 2)
					) {
						if (nextCollectedLen < lookaheadCollected.length) {
							lookaheadCollected[nextCollectedLen++] = preCell + NUM_CELLS * 2;
						}
						stepPickupReward += 500000 - depth * 1000;
					}
				}

				const postCell = postZ * GRID_SIZE + postX;
				const postOwnsMiniSpire = arena.getMinigameSpireOwnerId(postX, postZ) === vehicleId;
				const postWormGoal =
					session.reactorPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE &&
					postX === mem.targetGX &&
					postZ === mem.targetGZ;
				if ((arena.hasPickup(postX, postZ) || postOwnsMiniSpire || postWormGoal) && !hasCollectedKey(nextCollectedLen, postCell)) {
					if (nextCollectedLen < lookaheadCollected.length) {
						lookaheadCollected[nextCollectedLen++] = postCell;
					}
					stepPickupReward += (postOwnsMiniSpire || postWormGoal ? 500000 : 100000) - depth * 600;
				}
				if (
					nowAirborne &&
					!landedHere &&
					!executedJump &&
					(matrix[postCell] & OBSTACLE_LOW_BIT) !== 0 &&
					activeObsStamp[postCell] === obsToken &&
					!hasCollectedKey(nextCollectedLen, postCell + NUM_CELLS)
				) {
					if (nextCollectedLen < lookaheadCollected.length) {
						lookaheadCollected[nextCollectedLen++] = postCell + NUM_CELLS;
					}
					stepPickupReward += 100000 - depth * 600;
				}
				if (
					switchesActive &&
					(matrix[postCell] & SWITCH_OWNER_MASK) !== 0 &&
					session.isSwitchActive(postX, postZ, vehicleId) &&
					!hasCollectedKey(nextCollectedLen, postCell + NUM_CELLS * 2)
				) {
					if (nextCollectedLen < lookaheadCollected.length) {
						lookaheadCollected[nextCollectedLen++] = postCell + NUM_CELLS * 2;
					}
					stepPickupReward += 500000 - depth * 1000;
				}

				// Compute style & speedpad-strafe preference
				let stepStyle = styleBonus - hazardPenalty;
				const postOnPad = (matrix[postCell] & PAD_DIR_REQ[newDir]) === PAD_DIR_REQ[newDir];

				if (strafeDir !== 0) {
					if (prevAction === 0 && !nowAirborne) {
						if (curOnPad && postOnPad && chasingSpeedpadCharge) {
							// On speedpads heading for a Charge on a speedpad: strongly favor immediate lane strafing
							stepStyle -= depth === 1 ? 8 : 18;
						} else if (curOnPad && postOnPad) {
							stepStyle -= depth === 1 ? 30 : 40;
						} else {
							stepStyle -= 75;
						}
					} else if (prevAction === 0 && nowAirborne && curOnPad && postOnPad && chasingSpeedpadCharge) {
						// Mid-air speedpad lane adjustment onto Charge
						stepStyle -= depth === 1 ? 20 : 30;
					} else {
						stepStyle -= 2500;
					}
				} else if (move.turnAction === 1 || move.turnAction === -1) {
					stepStyle -= 50;
					if (prevAction === -move.turnAction) {
						// Consecutive opposite 90-degree turns (S-bend)
						stepStyle -= 100;
					} else if (prevAction === 2 || prevAction === -2) {
						stepStyle -= 2500;
					}
				} else if (!move.jump) {
					stepStyle += depth === 1 ? 3 : 2;
				}

				if (phase === 'wander' && depth === 1) {
					const spAhead = stepBotPhysicsCoord(arena, curGX, curGZ, curDir);
					const aheadReason = arena.evaluateCollision(spAhead.checkGX, spAhead.checkGZ, false, 0, vehicleId);
					if ((executedJump || (nowAirborne && move.turnAction !== 0)) && aheadReason !== 'None') {
						stepStyle += 90;
					}
				}

				if (keepOutStamp[checkCanon] === globalKeepOutToken) stepStyle -= KEEP_OUT_STEP_COST * (100 / STEP_COST);

				const segTimeCost = postOnPad ? SPEEDPAD_STEP_COST : STEP_COST;
				const nextPathCost = pathCost + segTimeCost;

				// Step 6: Mutate arena.matrix with claimed segment trail & ramp bits (and save for backtrack)
				const idxFrom = spNext.effFromGZ * GRID_SIZE + spNext.effFromGX;
				const idxCheck = spNext.checkGZ * GRID_SIZE + spNext.checkGX;
				const prevFromVal = matrix[idxFrom];
				const prevCheckVal = matrix[idxCheck];

				if (segFromAir) {
					arena.setAirVehicleId(spNext.effFromGX, spNext.effFromGZ, vehicleId);
				} else if (arena.getGroundVehicleId(spNext.effFromGX, spNext.effFromGZ) === 0) {
					arena.setGroundVehicleId(spNext.effFromGX, spNext.effFromGZ, vehicleId);
				}

				if (segToAir) {
					arena.setAirVehicleId(spNext.checkGX, spNext.checkGZ, vehicleId);
				} else if (!exitAirborne) {
					arena.setGroundVehicleId(spNext.checkGX, spNext.checkGZ, vehicleId);
				}

				if (segFromAir !== segToAir) {
					arena.setSegmentRamp(spNext.effFromGX, spNext.effFromGZ, segFromAir, spNext.checkGX, spNext.checkGZ, segToAir);
				}

				// Step 7: Decide whether to recurse further or evaluate leaf
				const effectiveDepth = depth + (strafeDir !== 0 && !nowAirborne ? 1 : 0);
				const mustContinueJump = exitAirborne;
				if (mustContinueJump || effectiveDepth < MAX_GROUND_DEPTH) {
					evaluateSequence(
						rootMove,
						nextX,
						nextZ,
						newDir,
						exitAirborne,
						exitJumpStep,
						effectiveDepth + 1,
						move.turnAction,
						nextPathCost,
						stepPickupReward,
						stepStyle,
						nextCollectedLen
					);
				} else {
					let distScore = 0;
					if (phase === 'collect') {
						const alreadyCollectedTarget = hasCollectedKey(nextCollectedLen, targetKey);
						if (alreadyCollectedTarget) {
							distScore = (DIST_SCORE_BASE - nextPathCost) * (100 / STEP_COST);
						} else {
							const leafState = (canonCellIdx(nextX, nextZ, toroidal) << 2) | newDir;
							const dVal =
								mem.distStamp[leafState] === mem.curStamp ? mem.distField[leafState] : INF_DIST;
							if (dVal < INF_DIST) {
								// Pure A* score f = nextPathCost + dVal makes speedpad strafes & speedpad shortcuts exact
								distScore = (DIST_SCORE_BASE - (nextPathCost + dVal)) * (100 / STEP_COST);
							} else {
								const manhattan = gridManhattan(nextX, nextZ, mem.targetGX, mem.targetGZ, toroidal);
								distScore = -manhattan * 50 - nextPathCost * (50 / STEP_COST);
							}
						}
					} else {
						const manhattan = gridManhattan(nextX, nextZ, mem.wanderGX, mem.wanderGZ, toroidal);
						distScore = (400 - manhattan) * 12 - effectiveDepth * 12;
					}

					// Lossless algebraic pruning: once a safe move exists, skip the survival BFS for any
					// leaf whose maximum possible safe totalScore cannot beat bestSafeScore.
					const baseLeafScore = stepPickupReward + distScore + stepStyle;
					if (bestSafeMove === null || baseLeafScore + SAFE_SURVIVAL_CELLS * 10 > bestSafeScore) {
						const survivalCells = this.countReachableSurvivalCells(arena, nextX, nextZ, newDir);
						const isSafe = survivalCells >= SAFE_SURVIVAL_CELLS;
						const totalScore = baseLeafScore + survivalCells * 10;

						if (isSafe) {
							if (totalScore > bestSafeScore) {
								bestSafeScore = totalScore;
								bestSafeMove = rootMove;
							}
						} else {
							const trapScore = totalScore - 500000 + survivalCells * 500;
							if (trapScore > bestFallbackScore) {
								bestFallbackScore = trapScore;
								bestFallbackMove = rootMove;
							}
						}
					}
				}

				// Backtrack matrix
				matrix[idxCheck] = prevCheckVal;
				matrix[idxFrom] = prevFromVal;
			}

			matrix[arrIdx] = savedArrVal;
		};

		evaluateSequence(
			MOVES_ROOT_GROUND[0],
			ax,
			az,
			gs.cardinalDir,
			gs.airborne,
			gs.jumpStep,
			1,
			0,
			0,
			0,
			0,
			0
		);

		return bestSafeMove ?? bestFallbackMove;
	}

	private recordPartialCollisionScore(
		rootMove: MoveOption,
		crashDepth: number,
		pickupReward: number,
		collectedTarget: boolean,
		sacrificeMode: boolean,
		onScore: (score: number) => void
	): void {
		if (sacrificeMode && collectedTarget) {
			onScore(pickupReward - 100000 + crashDepth * 100);
		} else {
			onScore(-900000 + crashDepth * 5000 + pickupReward);
		}
	}

	private getWormLassoTarget(w: GridWormState): LassoTarget {
		return {
			id: w.id,
			x0: Math.min(w.gx, w.prevGX),
			x1: Math.max(w.gx, w.prevGX),
			z0: Math.min(w.gz, w.prevGZ),
			z1: Math.max(w.gz, w.prevGZ),
			yieldCells: 5,
			stage: 0,
			wait: false
		};
	}

	/** Whether a worm or white spire is to be left to a player. */
	private isWormOffLimits(w: GridWormState): boolean {
		return this.reservations.isReserved(w.id) || this.reservations.isKeepOut(w.gx, w.gz);
	}

	private getWormLassoTargets(worms: readonly GridWormState[]): LassoTarget[] {
		return worms.filter((w) => w.state === 'active' && !this.isWormOffLimits(w)).map((w) => this.getWormLassoTarget(w));
	}

	/** Half the perimeter (in cells) of the largest loop this rider can close with the trail it has. */
	private getLoopLimit(gs: GridVehicleState): number {
		const cells = Math.floor(gs.getTrailTarget() / GRID_SPACING);
		return cells >= 20 ? 9 : cells >= 17 ? 8 : cells >= 14 ? 6 : cells >= 10 ? 5 : cells >= 8 ? 4 : 0;
	}

	public getOtherHuntClaims(session: BotReadOnlySession, selfPlayerId: number): ReadonlyMap<number, number> {
		const claims = new Map<number, number>();
		for (const [otherId, other] of this.memories.entries()) {
			if (otherId === selfPlayerId || other.huntTargetId < 0 || !session.players.has(otherId)) continue;
			claims.set(other.huntTargetId, Math.max(other.huntClaim, claims.get(other.huntTargetId) ?? 0));
		}
		return claims;
	}

	/**
	 * Returns true when another active driving vehicle (human or bot) is already near target `t`
	 * (within `nearRadius` grid intersections) or already locked onto lassoing it with higher priority,
	 * so this bot yields and targets another one or a white spire instead of clustering around it.
	 */
	private isCrowdedByOther(
		session: BotReadOnlySession,
		selfPlayerId: number,
		selfMem: BotMemory,
		ax: number,
		az: number,
		t: LassoTarget,
		nearRadius = 5
	): boolean {
		const myDist = distToBox(ax, az, t);
		const iAmLocked = selfMem.lassoTargetId === t.id;
		for (const other of session.players.values()) {
			if (other.playerId === selfPlayerId || other.state !== VEHICLE_STATE.DRIVING) continue;
			if (other.finishedMinigame || other.gridState.collided) continue;
			const otherDist = distToBox(other.gridState.gx, other.gridState.gz, t);
			const otherMem = other.isBot ? this.memories.get(other.playerId) : undefined;
			const otherLocked = Boolean(otherMem && otherMem.lassoTargetId === t.id);

			if (otherLocked) {
				if (!iAmLocked) return true;
				const otherSteps = otherMem!.lassoSteps;
				if (otherSteps > selfMem.lassoSteps || (otherSteps === selfMem.lassoSteps && other.playerId < selfPlayerId)) {
					return true;
				}
			}

			if (otherDist <= nearRadius) {
				// Always yield to a nearby human player
				if (!other.isBot) return true;
				// If we are already mid-lasso and the other bot is not, keep priority
				if (iAmLocked) continue;
				// Yield if the other bot is closer, or tied with lower playerId
				if (otherDist < myDist || (otherDist === myDist && other.playerId < selfPlayerId)) {
					return true;
				}
			}
		}
		return false;
	}

	private pickTargetWormForBot(
		session: BotReadOnlySession,
		playerId: number,
		selfMem: BotMemory,
		ax: number,
		az: number,
		worms: readonly GridWormState[],
		mode: 'active' | 'pending'
	): GridWormState | null {
		// Spread multiple bots across distinct worms even while approaching from afar
		const targetedByOther = new Set<number>();
		for (const [otherId, otherMem] of this.memories.entries()) {
			if (otherId === playerId) continue;
			if (otherMem.lassoTargetId >= 0) targetedByOther.add(otherMem.lassoTargetId);
			if (otherMem.huntTargetId >= 0) targetedByOther.add(otherMem.huntTargetId);
		}

		let best: GridWormState | null = null;
		let bestScore = 1e9;

		for (let i = 0; i < worms.length; i++) {
			const w = worms[i];
			if (mode === 'active') {
				if (w.state !== 'active' || this.isWormOffLimits(w)) continue;
				if (this.isCrowdedByOther(session, playerId, selfMem, ax, az, this.getWormLassoTarget(w), 5)) continue;
				const dist = Math.abs(w.gx - ax) + Math.abs(w.gz - az);
				const spreadPenalty = targetedByOther.has(w.id) ? 28 : 0;
				const score = dist + spreadPenalty;
				if (score < bestScore) {
					bestScore = score;
					best = w;
				}
			} else {
				if ((w.state !== 'falling' && w.state !== 'transforming') || this.isWormOffLimits(w)) continue;
				if (this.isCrowdedByOther(session, playerId, selfMem, ax, az, this.getWormLassoTarget(w), 4)) continue;
				const dist = Math.abs(w.gx - ax) + Math.abs(w.gz - az);
				const remWait =
					w.state === 'transforming'
						? Math.max(0, 1.0 - w.transformElapsedSec)
						: Math.max(0, w.fallDelaySec + 1.6 - w.fallElapsedSec);
				const spreadPenalty = targetedByOther.has(w.id) ? 24 : 0;
				const score = dist + remWait * 6 + spreadPenalty;
				if (score < bestScore) {
					bestScore = score;
					best = w;
				}
			}
		}

		return best;
	}

	/**
	 * The free Seeker this bot should approach, or null when it already has one, is mid-lasso, has no worms
	 * left to lasso, or has spent SEEKER_CHASE_MAX_STEPS on it (it then hunts without one for a while).
	 */
	private pickSeekerForBot(
		session: BotReadOnlySession,
		player: BotReadOnlyPlayer,
		mem: BotMemory,
		ax: number,
		az: number,
		worms: readonly GridWormState[]
	): SeekerState | null {
		const seekers = session.seekers;
		const busy =
			!seekers ||
			seekers.length === 0 ||
			mem.lassoTargetId >= 0 ||
			seekers.some((s) => s.ownerId === player.playerId) ||
			// In round 3, only grab a Seeker until we have a >=40u trail (needed to loop frozen Jellyfish)
			(session.minigameRound === 2 && player.gridState.trailLengthLimit >= 40.0) ||
			!worms.some((w) => w.state === 'falling' || w.state === 'active' || w.state === 'held');
		if (busy) {
			mem.targetSeekerId = -1;
			mem.seekerSteps = 0;
			return null;
		}
		const needsSeekerForLoop = this.getLoopLimit(player.gridState) < 4;
		mem.seekerSteps++;
		if (!needsSeekerForLoop && mem.seekerSteps > SEEKER_CHASE_MAX_STEPS) {
			mem.targetSeekerId = -1;
			if (mem.seekerSteps < SEEKER_CHASE_MAX_STEPS + SEEKER_CHASE_REST_STEPS) return null;
			mem.seekerSteps = 1;
		}

		const px = gridToWorld(ax);
		const pz = gridToWorld(az);
		let best: SeekerState | null = null;
		let bestDist = Infinity;
		for (let i = 0; i < seekers!.length; i++) {
			const s = seekers![i];
			if (s.ownerId > 0 || this.reservations.isSeekerReserved(s.id)) continue;
			if (this.reservations.isKeepOut(worldToGrid(SeekerField.roamX(s)), worldToGrid(SeekerField.roamZ(s)))) continue;
			let takenByOther = false;
			for (const [otherId, otherMem] of this.memories.entries()) {
				if (otherId !== player.playerId && otherMem.targetSeekerId === s.id && session.players.has(otherId)) {
					takenByOther = true;
					break;
				}
			}
			if (takenByOther) continue;
			const dist =
				Math.abs(SeekerField.roamX(s) - px) +
				Math.abs(SeekerField.roamZ(s) - pz) -
				(s.id === mem.targetSeekerId ? 25 : 0);
			if (dist < bestDist) {
				bestDist = dist;
				best = s;
			}
		}
		if (best && best.id !== mem.targetSeekerId) {
			mem.targetSeekerId = best.id;
			mem.seekerMeetGX = -1;
		}
		return best;
	}

	/** Jumps from the approaching intersection when the Seeker is comfortably inside its befriend radius. */
	private tryBefriendJump(
		session: BotReadOnlySession,
		player: BotReadOnlyPlayer,
		seeker: SeekerState,
		ax: number,
		az: number
	): DriveRequest | null {
		const gs = player.gridState;
		if (gs.airborne) return null;
		const dx = SeekerField.roamX(seeker) - gridToWorld(ax);
		const dz = SeekerField.roamZ(seeker) - gridToWorld(az);
		if (Math.hypot(dx, dz) > SEEKER_BEFRIEND_RADIUS - 2.0) return null;
		for (const turnDir of [0, 1, -1] as const) {
			const dir = turnDir === 0 ? gs.cardinalDir : applyTurn(gs.cardinalDir, turnDir);
			if (this.isSafeLassoJump(session, player.playerId, ax, az, dir)) {
				return { turnDir, targetDir: null, jump: true };
			}
		}
		return null;
	}

	/** Aims at where the Seeker's current glide will be when the bot gets there, keeping the old aim while it is still close. */
	private updateSeekerMeetCell(mem: BotMemory, s: SeekerState, ax: number, az: number): void {
		const px = gridToWorld(ax);
		const pz = gridToWorld(az);
		let mx = SeekerField.roamX(s);
		let mz = SeekerField.roamZ(s);
		for (let pass = 0; pass < 2; pass++) {
			const eta = (Math.abs(mx - px) + Math.abs(mz - pz)) / NON_PLAYER_ADJUSTED_SPEED;
			const u = Math.min(1, (s.legElapsedSec + eta) / s.legDurationSec);
			mx = s.fromX + (s.toX - s.fromX) * u;
			mz = s.fromZ + (s.toZ - s.fromZ) * u;
		}
		const gx = worldToGrid(mx);
		const gz = worldToGrid(mz);
		if (mem.seekerMeetGX < 0 || Math.max(Math.abs(gx - mem.seekerMeetGX), Math.abs(gz - mem.seekerMeetGZ)) > 1) {
			mem.seekerMeetGX = gx;
			mem.seekerMeetGZ = gz;
		}
	}

	private getLassoPerimeterDir(
		ax: number,
		az: number,
		rx0: number,
		rx1: number,
		rz0: number,
		rz1: number,
		cw: 1 | -1
	): CARDINAL_DIR | -1 {
		const onTop = az === rz0 && ax >= rx0 && ax <= rx1;
		const onBot = az === rz1 && ax >= rx0 && ax <= rx1;
		const onLeft = ax === rx0 && az >= rz0 && az <= rz1;
		const onRight = ax === rx1 && az >= rz0 && az <= rz1;
		if (!onTop && !onBot && !onLeft && !onRight) return -1;

		// Screen/grid axes: +X = RIGHT (1), +Z = DOWN (0), -X = LEFT (3), -Z = UP (2)
		if (cw === 1) {
			if (onTop && ax < rx1) return CARDINAL_DIR.RIGHT;
			if (onRight && az < rz1) return CARDINAL_DIR.DOWN;
			if (onBot && ax > rx0) return CARDINAL_DIR.LEFT;
			if (onLeft && az > rz0) return CARDINAL_DIR.UP;
		} else {
			if (onTop && ax > rx0) return CARDINAL_DIR.LEFT;
			if (onLeft && az < rz1) return CARDINAL_DIR.DOWN;
			if (onBot && ax < rx1) return CARDINAL_DIR.RIGHT;
			if (onRight && az > rz0) return CARDINAL_DIR.UP;
		}
		return -1;
	}

	public isCellThreatenedByOtherVehicle(
		session: BotReadOnlySession,
		selfPlayerId: number,
		gx: number,
		gz: number
	): boolean {
		const arena = session.arena;
		for (const other of session.players.values()) {
			if (other.playerId === selfPlayerId || other.state !== VEHICLE_STATE.DRIVING) continue;
			const ogs = other.gridState;
			if (ogs.collided || ogs.airborne) continue;
			if (ogs.gx === gx && ogs.gz === gz) return true;
			const f1 = arena.stepGridCoord(ogs.gx, ogs.gz, ogs.cardinalDir);
			if (f1.gx === gx && f1.gz === gz) return true;
			const f2 = arena.stepGridCoord(f1.gx, f1.gz, ogs.cardinalDir);
			if (f2.gx === gx && f2.gz === gz) return true;
		}
		return false;
	}

	public isSafeLassoJump(
		session: BotReadOnlySession,
		playerId: number,
		ax: number,
		az: number,
		dir: CARDINAL_DIR
	): boolean {
		const arena = session.arena;
		let cx = ax;
		let cz = az;
		for (let step = 1; step <= JUMP_LANDING_INTERVAL; step++) {
			const next = arena.stepGridCoord(cx, cz, dir);
			if (!arena.inBounds(next.gx, next.gz) || next.gx <= 0 || next.gx >= GRID_SIZE - 1) return false;
			const isLanding = step === JUMP_LANDING_INTERVAL;
			const fromAir = step > 1;
			const toAir = !isLanding;
			if (arena.evaluateCollision(next.gx, next.gz, toAir, 0, playerId) !== 'None') {
				return false;
			}
			if (fromAir !== toAir) {
				if (arena.evaluateRampCollision(cx, cz, fromAir, next.gx, next.gz, toAir) !== 0) {
					return false;
				}
			}
			if (isLanding) {
				if (this.isCellThreatenedByOtherVehicle(session, playerId, next.gx, next.gz)) {
					return false;
				}
				// Ensure at least 1 safe ground exit from the landing cell so we never jump into a trap
				let safeExits = 0;
				const exitDirs: readonly CARDINAL_DIR[] = [
					dir,
					applyTurn(dir, 1),
					applyTurn(dir, -1)
				];
				for (let e = 0; e < exitDirs.length; e++) {
					const ex = arena.stepGridCoord(next.gx, next.gz, exitDirs[e]);
					if (
						arena.inBounds(ex.gx, ex.gz) &&
						ex.gx > 0 &&
						ex.gx < GRID_SIZE - 1 &&
						arena.evaluateCollision(ex.gx, ex.gz, false, 0, playerId) === 'None'
					) {
						safeExits++;
					}
				}
				if (safeExits === 0) return false;
			}
			cx = next.gx;
			cz = next.gz;
		}
		return true;
	}

	/** Continues or starts a loop of trail around one of the targets. */
	private tryLassoMove(
		session: BotReadOnlySession,
		player: BotReadOnlyPlayer,
		mem: BotMemory,
		ax: number,
		az: number,
		targets: readonly LassoTarget[]
	): DriveRequest | null {
		const arena = session.arena;
		const gs = player.gridState;
		const loopLimit = this.getLoopLimit(gs);

		// 1. Check whether our currently locked target is still there
		let target: LassoTarget | null = targets.find((t) => t.id === mem.lassoTargetId && t.stage === mem.lassoStage && !t.wait) ?? null;
		if (!target) {
			mem.lassoTargetId = -1;
		} else if (this.isCrowdedByOther(session, player.playerId, mem, ax, az, target, Math.min(3, target.yieldCells))) {
			mem.lassoTargetId = -1;
			mem.lassoSteps = 0;
			target = null;
		}

		// Expand the locked box if the target stepped 1 cell inside (as far as our trail can still close it: up to
		// 90 units with a Seeker, else only the tight 3x2 box of a 50-unit trail), else verify we're still on perimeter
		if (target) {
			const nextRx0 = Math.min(mem.lassoRx0, target.x0 - 1);
			const nextRx1 = Math.max(mem.lassoRx1, target.x1 + 1);
			const nextRz0 = Math.min(mem.lassoRz0, target.z0 - 1);
			const nextRz1 = Math.max(mem.lassoRz1, target.z1 + 1);
			const halfPerim = (nextRx1 - nextRx0) + (nextRz1 - nextRz0);
			const onNextPerim =
				this.getLassoPerimeterDir(ax, az, nextRx0, nextRx1, nextRz0, nextRz1, mem.lassoCW) !== -1;
			if (halfPerim <= loopLimit && onNextPerim && mem.lassoSteps <= 20) {
				mem.lassoRx0 = nextRx0;
				mem.lassoRx1 = nextRx1;
				mem.lassoRz0 = nextRz0;
				mem.lassoRz1 = nextRz1;
			} else {
				mem.lassoTargetId = -1;
				mem.lassoSteps = 0;
				target = null;
			}
		}

		// 2. If not locked yet, see if (ax, az) just stepped onto ANY uncrowded target's tight lasso box
		if (!target) {
			for (let i = 0; i < targets.length; i++) {
				const cand = targets[i];
				if (cand.wait) continue;
				if (this.isCrowdedByOther(session, player.playerId, mem, ax, az, cand, cand.yieldCells)) continue;
				const rx0 = cand.x0 - 1;
				const rx1 = cand.x1 + 1;
				const rz0 = cand.z0 - 1;
				const rz1 = cand.z1 + 1;
				if ((rx1 - rx0) + (rz1 - rz0) > loopLimit) continue;
				const dirCW = this.getLassoPerimeterDir(ax, az, rx0, rx1, rz0, rz1, 1);
				const dirCCW = this.getLassoPerimeterDir(ax, az, rx0, rx1, rz0, rz1, -1);
				if (dirCW === -1 && dirCCW === -1) continue;

				// Pick CW or CCW that avoids a 180-degree reversal and leads into an open ground cell
				const tryPick = (cw: 1 | -1, d: CARDINAL_DIR | -1): boolean => {
					if (d === -1 || ((d ^ 2) === gs.cardinalDir)) return false;
					const nxt = arena.stepGridCoord(ax, az, d);
					if (!arena.inBounds(nxt.gx, nxt.gz) || nxt.gx <= 0 || nxt.gx >= GRID_SIZE - 1) return false;
					if (arena.evaluateCollision(nxt.gx, nxt.gz, false, 0, player.playerId) !== 'None') return false;
					if (this.isCellThreatenedByOtherVehicle(session, player.playerId, nxt.gx, nxt.gz)) return false;
					mem.lassoTargetId = cand.id;
					mem.lassoStage = cand.stage;
					mem.lassoCW = cw;
					mem.lassoRx0 = rx0;
					mem.lassoRx1 = rx1;
					mem.lassoRz0 = rz0;
					mem.lassoRz1 = rz1;
					mem.lassoSteps = 0;
					target = cand;
					return true;
				};
				if (dirCW === gs.cardinalDir && tryPick(1, dirCW)) break;
				if (dirCCW === gs.cardinalDir && tryPick(-1, dirCCW)) break;
				if (tryPick(1, dirCW)) break;
				if (tryPick(-1, dirCCW)) break;
			}
		}

		if (!target) return null;

		const wantDir = this.getLassoPerimeterDir(
			ax,
			az,
			mem.lassoRx0,
			mem.lassoRx1,
			mem.lassoRz0,
			mem.lassoRz1,
			mem.lassoCW
		);
		if (wantDir === -1 || (wantDir ^ 2) === gs.cardinalDir) {
			mem.lassoTargetId = -1;
			mem.lassoSteps = 0;
			return null;
		}

		const nxt = arena.stepGridCoord(ax, az, wantDir);
		if (!arena.inBounds(nxt.gx, nxt.gz) || nxt.gx <= 0 || nxt.gx >= GRID_SIZE - 1) {
			mem.lassoTargetId = -1;
			mem.lassoSteps = 0;
			return null;
		}

		const turnDir = relativeTurnTo(gs.cardinalDir, wantDir);
		const col = arena.evaluateCollision(nxt.gx, nxt.gz, false, 0, player.playerId);
		if (col === 'None' && !this.isCellThreatenedByOtherVehicle(session, player.playerId, nxt.gx, nxt.gz)) {
			// Verify (nxt.gx, nxt.gz) has at least 1 safe continuation (clear ground move or safe closing jump)
			let hasSafeNext = false;
			const nextDirs: readonly CARDINAL_DIR[] = [
				wantDir,
				applyTurn(wantDir, 1),
				applyTurn(wantDir, -1)
			];
			for (let e = 0; e < nextDirs.length; e++) {
				const nd = nextDirs[e];
				const nn = arena.stepGridCoord(nxt.gx, nxt.gz, nd);
				if (!arena.inBounds(nn.gx, nn.gz) || nn.gx <= 0 || nn.gx >= GRID_SIZE - 1) continue;
				const nc = arena.evaluateCollision(nn.gx, nn.gz, false, 0, player.playerId);
				if (nc === 'None' || (nc === 'Trail' && this.isSafeLassoJump(session, player.playerId, nxt.gx, nxt.gz, nd))) {
					hasSafeNext = true;
					break;
				}
			}
			if (hasSafeNext) {
				mem.lassoSteps++;
				return { turnDir, targetDir: null, jump: false };
			}
		}

		// Closing the loop! Jump cleanly over the ground trail sealing the perimeter around the worm
		if (col === 'Trail' && this.isSafeLassoJump(session, player.playerId, ax, az, wantDir)) {
			mem.lassoTargetId = -1;
			mem.lassoSteps = 0;
			return { turnDir, targetDir: null, jump: true };
		}

		// Blocked by obstacle/other trail with no safe jump -> release lock and let normal safe AI navigate
		mem.lassoTargetId = -1;
		mem.lassoSteps = 0;
		return null;
	}
}
