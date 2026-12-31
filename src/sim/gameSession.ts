/***********************************************************************************
Description: Authoritative Simulation Session (`GameSession` & `ServerPlayer`)
for vector.rush. Runs pure 2D GridArena & GridVehicleState mechanics at a fixed
30 Hz timestep without Three.js or WebSocket/HTTP singletons so sessions can execute
either inside Worker Threads or synchronously in-process for headless tests.
***********************************************************************************/

import {
	CARDINAL_DIR,
	type ClaimedSegment,
	type DriveRequest,
	GridArena,
	GridVehicleState,
	type GridIntersectionEvent,
	PICKUP_POINTS,
	SPEEDPAD_PICKUP_POINTS,
	NON_PLAYER_ADJUSTED_SPEED,
	BASED_POINTS_RATE,
	BASE_POINTS_RATE,
	calculateSpeedPoints,
	type PickupPlacement,
	dirDeltaX,
	dirDeltaZ,
	findSafeSpawn,
	GRID_SIZE,
	MINIGAME_SPIRE_OWNER_MASK,
	OBSTACLE_LOW_BIT,
	OBSTACLE_TALL_BIT,
	PICKUP_BIT,
	POWER_TOWER_BIT,
	SHORT_WALL_BIT,
	DEFAULT_SPEED_TIER,
	type VehicleSpeedTier,
	generateCityBuildingFootprints,
	generateObstaclePlacements,
	generatePickupPlacements,
	generateSpeedpadPlacements,
	type ObstaclePlacement,
	type SpeedpadCorridor
} from './gridCore.js';
import {
	AVAILABLE_COLORS,
	MATERIALIZE_PERIOD,
	MAX_PLAYERS_PER_MATCH,
	MINIGAME_FLAG_FADING_OUT,
	MINIGAME_FLAG_RACE_STARTED,
	MINIGAME_NO_RISING_SQUARE,
	MINIGAME_RISING_SQ_SHIFT,
	type MinigameSpireState,
	type PlayerSnapshot,
	type RestoreSpireState,
	type GridWormState,
	type SeekerState,
	RESPAWN_COOLDOWN_TIME,
	type ServerVehicleEvent,
	type SessionSummaryPayload,
	type SessionSummaryPlayerStats,
	STATE_TICK_EVENT_BYTES,
	STATE_TICK_HEADER_BYTES,
	STATE_TICK_PLAYER_BYTES,
	TICK_DT,
	TICK_INTERVAL_MS,
	TICK_RATE_HZ,
	type TrailSegmentSnapshot,
	VEHICLE_STATE,
	type PlayStyleWire,
	createEmptyMinigameSpires,
	isValidPlayerName,
	writeStateTickEvent,
	writeStateTickHeader,
	writeStateTickPlayer
} from '../shared/protocol.js';
import { type CreatureState, getCreatureSpireCount } from '../shared/creatureDefs.js';
import { CreatureField, type CreatureRider } from './creatures.js';
import { toPublicLeaderboard, type LeaderboardEntry } from './leaderboard.js';
import {
	type PersistedBotConfig,
	type RoomInitialConfig,
	sanitizePersistedBots
} from './roomConfig.js';
import {
	ALL_RESTORE_SPIRES_MASK,
	ALL_SQUARES_POWERED_MASK,
	type BuildingCollapseEntry,
	CENTER_SPIRE_POINTS,
	CENTER_SQUARE_INDEX,
	CITY_RESTORE_DURATION,
	MINIGAME_INTRO_DURATION,
	MINIGAME_ORDER_LABELS,
	MINIGAME_PARK_COUNTDOWN_DURATION,
	MINIGAME_ROUND_COUNT,
	MINIGAME_VEHICLE_FADE_DURATION,
	OUTER_SQUARE_COUNT,
	OUTER_SQUARE_LAYOUTS,
	PERIMETER_MINIGAMES,
	POWER_DOWN_DURATION,
	POWER_DOWN_TOTAL_DURATION,
	MAX_WORMS_PER_ROUND,
	WORM_DROP_WINDOW_SEC,
	WORM_FALL_DURATION_SEC,
	WORM_HAZARD_CLEARANCE_GRID,
	WORM_INNER_QUADRANT_BOUNDS,
	WORM_OUTRO_RESTORE_DURATION_SEC,
	WORM_SPIRE_POINTS,
	WORM_STEP_ANIM_DURATION_SEC,
	WORM_STEP_INTERVAL_SEC,
	WORM_TRANSFORM_DURATION_SEC,
	INNER_SQUARE_INDICES,
	TOTAL_GRID_SQUARES,
	RESTORE_KEYS_COUNTDOWN_DURATION,
	RESTORE_SPIRE_MIN_SPACING_GRID,
	RESTORE_SPIRE_QUADRANT_BOUNDS,
	SPIRES_PER_MINIGAME,
	SQUARE_POWERUP_DURATION,
	type ShortWallCell,
	type SwitchKeyState,
	BUILDING_COLLAPSE_TOTAL_DURATION,
	CINEMATIC_LOWERING_DURATION,
	CINEMATIC_RESTORE_CHARGES_DURATION,
	CINEMATIC_RESTORE_REACTOR_DURATION,
	CINEMATIC_SHUTDOWN_DURATION,
	FLOOR_TRAIL_LENGTH,
	GRID_HALF_EXTENT,
	GRID_SPACING,
	JUMP_LANDING_INTERVAL,
	MAGNETIC_CHARGE_SPAWN_DELAYS,
	MAX_TRAIL_LENGTH,
	REACTOR_PHASE,
	SEEKER_CINEMATIC_DURATION_SEC,
	SEEKER_CINEMATIC_GROW_SEC,
	SEEKER_CINEMATIC_PULL_OUT_SEC,
	SESSION_SUMMARY_DURATION,
	SPIRE_FINAL_HOLD_DURATION,
	SWITCH_PLACEMENTS,
	RESTORE_SWITCH_PLACEMENTS,
	SWITCH_KEYS_COUNTDOWN_DURATION,
	SWITCH_ORDER_LABELS,
	SWITCH_ORDER_POINTS,
	SWITCH_POINTS,
	computeMinigamePrizePoints,
	createEmptySwitchKeys,
	generateBuildingCollapseSchedule,
	generateShortWallCells,
	getInnerSquareIndexForRound,
	getSwitchPlacementsForPhase,
	getVehicleSpeedTier,
	getWormsPerPlayerForRound,
	gridToWorld,
	isGridInReactorNoTrailZone,
	isCinematicPhase,
	isGridInWormInnerQuadrant,
	isKeyTrackingPhase,
	isMinigamePhase,
	isRestoreKeyUnlocked,
	isSwitchPhase,
	isValidRestoreSpireCell,
	isWormPhase
} from '../shared/gridDefs.js';
import { BotAIController } from './botAI.js';
import { PlayerHistoryBuffer } from './historyBuffer.js';
import { SeekerField } from './seekers.js';
import type { SessionRules } from './sessionRules.js';
import type { SessionMetaUpdate, SessionPlayerSummary, SessionSummary } from './sessionTypes.js';

/** Maximum fixed simulation steps run per timer callback before dropping backlog. */
const MAX_CATCHUP_STEPS = 5;

/** Maximum rewind distance measured in grid intersections behind the current odometer. */
export const MAX_REWIND_INTERSECTIONS = 32;

const WS_READY_OPEN = 1;

export interface WebSocketLike {
	readyState: number;
	send(data: any, cb?: (err?: Error) => void): void;
	close?(code?: number, reason?: string): void;
	remoteAddress?: string;
}

export interface TickWriteBuffer {
	buffer: ArrayBuffer;
	bytes: Uint8Array;
	view: DataView;
}

export interface SessionHostCallbacks {
	sendJson(matchId: string, playerId: number, jsonStr: string, connId?: number): void;
	broadcastJson(matchId: string, jsonStr: string, excludePlayerId?: number, excludeConnId?: number): void;
	acquireTickBuffer(minBytes: number): TickWriteBuffer;
	sendBinaryTick(matchId: string, buffer: ArrayBuffer, byteLength: number): void;
	getLeaderboardTop10(): LeaderboardEntry[];
	recordScore(
		clientId: string,
		displayName: string,
		score: number,
		runId: string,
		playStyle: PlayStyleWire
	): boolean;
	updateLeaderboardName(clientId: string, displayName: string, runId: string): boolean;
	onMetaChanged(meta: SessionMetaUpdate): void;
	onPlayerEjected(matchId: string, playerId: number, reason: string, minsLabel: string, connId?: number): void;
	/** Called when a player adds or removes a CPU, for hosts that save the setup. */
	onRoomBotsChanged?: (bots: PersistedBotConfig[]) => void;
	clearRoomLeaderboard?: () => void;
}

export function formatLeaderboardDisplayName(name: string, playStyle: PlayStyleWire): string {
	const rawCleanName = name.replace(/\s*\[(GUARDIAN|AUTO JUMP)\]/gi, '').trim();
	if (playStyle === 'guardian') return `${rawCleanName} [GUARDIAN]`;
	if (playStyle === 'autojump') return `${rawCleanName} [AUTO JUMP]`;
	return rawCleanName;
}

let nextRunCounter = 1;

export class ServerPlayer {
	public readonly playerId: number; // 1..4 (matches vehicleId in GridArena)
	public ws: WebSocketLike | null;
	public connId: number = 0;
	public name: string;
	public color: number;
	public vehicle: string;
	public speedTier: VehicleSpeedTier = DEFAULT_SPEED_TIER;
	public playStyle: PlayStyleWire = 'manual';
	public isBot = false;
	public clientId: string = '';
	public runId: string = '';
	public score = 0;
	public state: VEHICLE_STATE = VEHICLE_STATE.MATERIALIZING;
	public materializeFraction = 0.0;
	public derezTime = 0.0;
	public menuOpen = false;
	public chatOpen = false;
	public lastPickupTime = 0;
	public pickupStreak = 0;
	public gridState: GridVehicleState;
	public lastSeq = 0;
	public trailSegments: TrailSegmentSnapshot[] = [];
	/** Odometer distance at the trailing tail of the currently active light trail. */
	public trailTailDist = 0.0;
	/** Earliest odometer distance of continuous trail history since spawn / wipe (used when regrowing trail on Seeker befriend). */
	public trailHistoryStartDist = 0.0;
	/** Seconds elapsed in the Seeker trail-lengthening cinematic (-1 when inactive). */
	public seekerCinematicElapsedSec = -1;
	public seekerCinematicStartLimit = FLOOR_TRAIL_LENGTH;
	public seekerCinematicSavedSpeed = 0.0;
	public jumps: number[] = [];
	public readonly history: PlayerHistoryBuffer = new PlayerHistoryBuffer();
	public rewindActive = false;
	public rewindTargetDist = 0.0;
	public rewindCursor = -1;
	public rewindKeepLength = -1;
	public rewindKeyMustRelease = false;
	public jumpedTrailsThisLeap: Set<string> = new Set<string>();
	public lastUnderpassKey = '';
	public lastInputTime: number = Date.now();
	public ejected = false;
	public ip = '127.0.0.1';
	public joinTime: number = Date.now();
	public minigameSlot = -1;
	public finishedMinigame = false;
	public cycleActiveTimeSec = 0.0;
	public chargesCollected = 0;
	public coloredSpiresCaptured = 0;
	public firstPlaceFinishes = 0;
	public bestSpireTimeSec: number | null = null;
	public bestSpireSector: number | null = null;
	public centerSpiresCaptured = 0;
	public wormSpiresCaptured = 0;
	public crashes = 0;
	public rewinds = 0;
	public bestRecordedInCycle = 0;
	public recordedNewHighInCycle = false;

	constructor(
		playerId: number,
		ws: WebSocketLike | null,
		name: string,
		color: number,
		vehicle: string,
		speedTier: VehicleSpeedTier = DEFAULT_SPEED_TIER,
		clientId = '',
		playStyle: PlayStyleWire = 'manual',
		connId = 0
	) {
		this.playerId = playerId;
		this.ws = ws;
		this.connId = connId;
		this.name = name;
		this.color = color;
		this.vehicle = vehicle;
		this.speedTier = speedTier;
		this.clientId = clientId;
		this.playStyle = playStyle;
		this.runId = `run_${Date.now()}_${nextRunCounter++}`;
		this.gridState = new GridVehicleState(playerId, speedTier);
		this.gridState.playStyle = playStyle;
	}

	public resetSeekerCinematic(): void {
		this.seekerCinematicElapsedSec = -1;
		this.seekerCinematicStartLimit = FLOOR_TRAIL_LENGTH;
		this.seekerCinematicSavedSpeed = 0.0;
	}

	public resetRewindState(requireRelease = false): void {
		this.rewindActive = false;
		this.rewindTargetDist = 0.0;
		this.rewindCursor = -1;
		this.rewindKeepLength = -1;
		this.rewindKeyMustRelease = requireRelease;
	}

	public resetRunId(): void {
		this.runId = `run_${Date.now()}_${nextRunCounter++}`;
		this.bestRecordedInCycle = 0;
		this.recordedNewHighInCycle = false;
	}

	public resetCycleStats(): void {
		this.cycleActiveTimeSec = 0.0;
		this.chargesCollected = 0;
		this.coloredSpiresCaptured = 0;
		this.firstPlaceFinishes = 0;
		this.bestSpireTimeSec = null;
		this.bestSpireSector = null;
		this.centerSpiresCaptured = 0;
		this.wormSpiresCaptured = 0;
		this.crashes = 0;
		this.rewinds = 0;
		this.bestRecordedInCycle = 0;
		this.recordedNewHighInCycle = false;
	}

	public spawnAt(arena: GridArena, worldX: number, worldZ: number, dir: CARDINAL_DIR): void {
		this.state = VEHICLE_STATE.MATERIALIZING;
		this.materializeFraction = 0.0;
		this.derezTime = 0.0;
		this.resetRewindState(false);
		this.resetSeekerCinematic();
		this.lastPickupTime = 0;
		this.pickupStreak = 0;
		// Note: score and runId are preserved across respawns so points no longer reset on respawn
		this.history.clear();
		this.jumpedTrailsThisLeap.clear();
		this.lastUnderpassKey = '';
		this.gridState.reset(arena, worldX, worldZ, dir);
		this.trailSegments = [];
		this.trailTailDist = 0.0;
		this.trailHistoryStartDist = 0.0;
		this.jumps = [];
		if (this.isBot) {
			this.beginDriving(arena);
		}
	}

	/** Places vehicle at a synchronized mini-game spawn pose without immediately launching bots. */
	public spawnAtMinigame(
		arena: GridArena,
		worldX: number,
		worldZ: number,
		dir: CARDINAL_DIR,
		immediateDrive = false,
		initialMatFrac = 0.0
	): void {
		this.state = VEHICLE_STATE.MATERIALIZING;
		this.materializeFraction = Math.max(0.0, Math.min(1.0, initialMatFrac));
		this.derezTime = 0.0;
		this.resetRewindState(false);
		this.resetSeekerCinematic();
		this.lastPickupTime = 0;
		this.pickupStreak = 0;
		this.history.clear();
		this.jumpedTrailsThisLeap.clear();
		this.lastUnderpassKey = '';
		this.gridState.reset(arena, worldX, worldZ, dir);
		this.trailSegments = [];
		this.trailTailDist = 0.0;
		this.trailHistoryStartDist = 0.0;
		this.jumps = [];
		if (immediateDrive) {
			this.beginDriving(arena);
		}
	}

	/** Parks a vehicle cleanly & visibly on the grid (solid DRIVING state at speed 0, no materialization). */
	public parkAt(
		arena: GridArena,
		worldX: number,
		worldZ: number,
		dir: CARDINAL_DIR
	): void {
		this.state = VEHICLE_STATE.DRIVING;
		this.materializeFraction = 1.0;
		this.derezTime = 0.0;
		this.resetRewindState(false);
		this.resetSeekerCinematic();
		this.lastPickupTime = 0;
		this.pickupStreak = 0;
		this.history.clear();
		this.jumpedTrailsThisLeap.clear();
		this.lastUnderpassKey = '';
		this.gridState.reset(arena, worldX, worldZ, dir);
		this.trailSegments = [];
		this.trailTailDist = 0.0;
		this.trailHistoryStartDist = 0.0;
		this.jumps = [];
	}

	public beginDriving(arena: GridArena): void {
		this.state = VEHICLE_STATE.DRIVING;
		this.materializeFraction = 1.0;
		this.resetSeekerCinematic();
		const wx = this.gridState.getWorldX(arena);
		const wz = this.gridState.getWorldZ(arena);
		this.trailSegments = [
			{
				startX: wx,
				startZ: wz,
				endX: wx,
				endZ: wz,
				dir: this.gridState.cardinalDir,
				startTurn: 0,
				endTurn: 0
			}
		];
		this.trailTailDist = this.gridState.odometer;
		this.trailHistoryStartDist = this.gridState.odometer;
		this.jumps = [];
	}

	public recordJumpEvent(launchDist: number): void {
		const rounded = Number(launchDist.toFixed(4));
		for (let i = 0; i < this.jumps.length; i++) {
			if (Math.abs(this.jumps[i] - rounded) < 1e-3) {
				return;
			}
		}
		this.jumps.push(rounded);
	}

	public recordTurnEvent(ev: GridIntersectionEvent): void {
		const hasTurn = ev.turnDir !== 0;
		const hasStrafe = (ev.strafeDir ?? 0) !== 0;
		const wrapped = Boolean(ev.wrapped);
		if (!hasTurn && !hasStrafe && !wrapped) return;
		const halfSpanWorld = GRID_HALF_EXTENT * GRID_SPACING;
		if (this.trailSegments.length > 0) {
			const last = this.trailSegments[this.trailSegments.length - 1];
			let endX =
				typeof ev.arriveWorldX === 'number'
					? ev.arriveWorldX
					: hasStrafe && typeof ev.preStrafeWorldX === 'number'
					? ev.preStrafeWorldX
					: ev.worldX;
			let endZ =
				typeof ev.arriveWorldZ === 'number'
					? ev.arriveWorldZ
					: hasStrafe && typeof ev.preStrafeWorldZ === 'number'
					? ev.preStrafeWorldZ
					: ev.worldZ;
			if (wrapped && typeof ev.arriveWorldX !== 'number' && typeof ev.arriveWorldZ !== 'number') {
				if (Math.abs(endX - last.startX) > halfSpanWorld) endX = -endX;
				if (Math.abs(endZ - last.startZ) > halfSpanWorld) endZ = -endZ;
			}
			last.endX = endX;
			last.endZ = endZ;
			last.endTurn = hasTurn ? ev.turnDir : 0;
		}
		this.trailSegments.push({
			startX: ev.worldX,
			startZ: ev.worldZ,
			endX: ev.worldX,
			endZ: ev.worldZ,
			dir: ev.newCardinalDir,
			startTurn: hasTurn ? ev.turnDir : 0,
			endTurn: 0
		});
	}

	public updateCurrentTrailEnd(arena: GridArena): void {
		if (this.trailSegments.length === 0) return;
		const last = this.trailSegments[this.trailSegments.length - 1];
		last.endX = this.gridState.getWorldX(arena);
		last.endZ = this.gridState.getWorldZ(arena);
		const floor = this.gridState.odometer - this.gridState.trailLengthLimit;
		if (floor > this.trailTailDist) {
			this.trailTailDist = floor;
		}
	}

	/** Returns the active trail segments trimmed to `[trailTailDist .. odometer]` (capped by dynamic `trailLengthLimit`). */
	public getTrimmedTrailSegments(): TrailSegmentSnapshot[] {
		const segs = this.trailSegments;
		if (segs.length === 0) return [];
		const maxLen = Math.max(
			0.0,
			Math.min(this.gridState.trailLengthLimit, this.gridState.odometer - this.trailTailDist)
		);
		if (maxLen <= 1e-4) {
			const last = segs[segs.length - 1];
			return [
				{
					startX: last.endX,
					startZ: last.endZ,
					endX: last.endX,
					endZ: last.endZ,
					dir: last.dir,
					startTurn: 0,
					endTurn: 0
				}
			];
		}

		const reversed: TrailSegmentSnapshot[] = [];
		let remaining = maxLen;
		for (let i = segs.length - 1; i >= 0; i--) {
			const seg = segs[i];
			const len = Math.hypot(seg.endX - seg.startX, seg.endZ - seg.startZ);
			if (len <= remaining + 1e-4) {
				reversed.push({ ...seg });
				remaining = Math.max(0.0, remaining - len);
				if (remaining <= 1e-4 && len > 1e-4) {
					break;
				}
			} else {
				const dx = dirDeltaX(seg.dir);
				const dz = dirDeltaZ(seg.dir);
				reversed.push({
					startX: seg.endX - dx * remaining,
					startZ: seg.endZ - dz * remaining,
					endX: seg.endX,
					endZ: seg.endZ,
					dir: seg.dir,
					startTurn: 0,
					endTurn: seg.endTurn
				});
				remaining = 0.0;
				break;
			}
		}
		reversed.reverse();
		if (reversed.length > 0 && reversed[0].startTurn !== 0) {
			reversed[0].startTurn = 0;
		}
		return reversed;
	}

	public toSnapshot(arena: GridArena): PlayerSnapshot {
		const jumpSpan = JUMP_LANDING_INTERVAL * GRID_SPACING;
		const activeJumps = this.jumps.filter((launchDist) => launchDist + jumpSpan > this.trailTailDist - 1e-4);
		return {
			playerId: this.playerId,
			name: this.name,
			color: this.color,
			vehicle: this.vehicle,
			speedTier: this.speedTier,
			isBot: this.isBot,
			state: this.state,
			materializeFraction: Number(this.materializeFraction.toFixed(4)),
			gx: this.gridState.gx,
			gz: this.gridState.gz,
			segmentProgress: Number(this.gridState.segmentProgress.toFixed(4)),
			worldX: Number(this.gridState.getWorldX(arena).toFixed(3)),
			worldY: Number(this.gridState.getWorldY().toFixed(3)),
			worldZ: Number(this.gridState.getWorldZ(arena).toFixed(3)),
			cardinalDir: this.gridState.cardinalDir,
			speed: Number((this.seekerCinematicElapsedSec >= 0 ? 0.0 : this.gridState.speed).toFixed(3)),
			dist: this.gridState.odometer,
			airborne: this.gridState.airborne,
			jumpStep: this.gridState.jumpStep,
			jumpLaunchDist: this.gridState.jumpLaunchDist,
			jumps: activeJumps,
			pendingTurns: this.gridState.turnQueue.slice(),
			pendingJump: this.gridState.pendingJump,
			collisionReason: this.gridState.collisionReason,
			speedpadBoosted: this.gridState.speedpadBoosted,
			trailTarget: Number(this.gridState.trailLengthLimit.toFixed(2)),
			trailLengthLimit: Number(this.gridState.trailLengthLimit.toFixed(2)),
			trailSegments: this.getTrimmedTrailSegments(),
			score: this.score
		};
	}
}

export const SPEEDPAD_CORRIDORS: SpeedpadCorridor[] = generateSpeedpadPlacements();
export const BUILDING_FOOTPRINTS = generateCityBuildingFootprints(
	undefined,
	undefined,
	SPEEDPAD_CORRIDORS
);
export const SHORT_WALL_CELLS: ShortWallCell[] = generateShortWallCells(BUILDING_FOOTPRINTS);
export const OBSTACLE_PLACEMENTS: ObstaclePlacement[] = generateObstaclePlacements(BUILDING_FOOTPRINTS, SPEEDPAD_CORRIDORS);
export const PICKUP_PLACEMENTS: PickupPlacement[] = generatePickupPlacements(
	BUILDING_FOOTPRINTS,
	SPEEDPAD_CORRIDORS,
	OBSTACLE_PLACEMENTS
);
export const BUILDING_COLLAPSE_SCHEDULE: BuildingCollapseEntry[] = generateBuildingCollapseSchedule(
	BUILDING_FOOTPRINTS,
	PICKUP_PLACEMENTS.length
);
export const BUILDING_COLLAPSE_BY_END: BuildingCollapseEntry[] = [...BUILDING_COLLAPSE_SCHEDULE].sort(
	(a, b) => a.endTime - b.endTime || a.buildingIndex - b.buildingIndex
);
export const BOT_VEHICLES: string[] = ['PROTOTYPE', 'SPECTRUM', 'INTERCEPTOR', 'HYPERDRONE', 'HOLOCYCLE', 'ROVER'];

export class GameSession {
	public readonly matchId: string;
	public readonly rules: SessionRules;
	public readonly arena: GridArena;
	public readonly players: Map<number, ServerPlayer> = new Map<number, ServerPlayer>();
	public readonly pickupPlacements: PickupPlacement[] = PICKUP_PLACEMENTS;
	public readonly obstaclePlacements: ObstaclePlacement[] = OBSTACLE_PLACEMENTS;
	public reactorPhase: REACTOR_PHASE = REACTOR_PHASE.ELEVATED;
	public switchMask = 0;
	public switchKeys: SwitchKeyState[] = createEmptySwitchKeys();
	private keysCollectedInPhase = 0;
	private cinematicElapsedSec = 0;
	public collapseElapsedSec = 0;
	private nextCollapseIdx = 0;
	private powerDownObstaclesCleared = false;
	private restoreReverseIdx = -1;
	private finalSpireHoldSec = -1;
	public poweredSquaresMask = ALL_SQUARES_POWERED_MASK;
	public minigameRound = 255;
	public minigameTimerSec = 0;
	private minigameParkRemainingSec = 0;
	private minigameRaceElapsedSec = 0;
	public minigameRaceStarted = false;
	public minigameRisingSquare = MINIGAME_NO_RISING_SQUARE;
	public minigameSpires: MinigameSpireState[] = createEmptyMinigameSpires();
	public restoreSpires: RestoreSpireState[] = [];
	public worms: GridWormState[] = [];
	/** 1 for every cell creatures may use this round. Fixed at its start, so a Strider's feet do not count as buildings. */
	private readonly openCells = new Uint8Array(GRID_SIZE * GRID_SIZE);
	private readonly seekerField = new SeekerField((_round, gx, gz) => this.isOpenCreatureCell(gx, gz));
	private readonly creatureField = new CreatureField({
		isOpenCell: (_round, gx, gz) => this.isOpenCreatureCell(gx, gz),
		hasTrail: (gx, gz) => this.arena.hasAnyTrail(gx, gz),
		hasTrailBetween: (ax, az, bx, bz) => this.arena.hasTrailEdgeBetween(ax, az, bx, bz),
		hasSpire: (gx, gz) =>
			this.worms.some((w) => (w.state === 'transforming' || w.state === 'spire') && w.gx === gx && w.gz === gz),
		isVehicleNear: (gx, gz, manhattan) => this.isCellNearActiveDrivingVehicle(gx, gz, manhattan),
		scareSeeker: (playerId) => this.seekerField.scare(playerId),
		getCrabDistraction: (creatureId) => this.seekerField.getCrabDistraction(creatureId)
	});
	private readonly creatureTallCells: number[] = [];
	private readonly creatureRiders: CreatureRider[] = [];
	private wormStepCooldowns: number[] = [];
	private wormOutroElapsedSec = -1;
	private wormRngState = 0x51a9c3d7;
	private readonly wormFloodBlocked = new Uint8Array(16384);
	private readonly wormFloodVisited = new Uint8Array(16384);
	private readonly wormFloodQueue = new Int32Array(16384);
	private minigameClaimedInRound = 0;
	private cycleElapsedSec = 0;
	private departedCycleStats: SessionSummaryPlayerStats[] = [];
	private departedRecordedKeys: Set<string> = new Set();
	private departedStatsSeq = 1;
	public activeSessionSummary: SessionSummaryPayload | null = null;
	public lastSessionSummary: SessionSummaryPayload | null = null;
	private summaryAckPlayerIds: Set<number> = new Set<number>();
	private botAI = new BotAIController();
	private serverTick = 0;
	private lastTickTime = Date.now();
	private accumulatorMs = 0;
	private timer: any = null;
	private timeScale = 1.0;
	public inactivityTimeoutMs = 0; // 0 = disabled; set by the host
	private collectedObstaclePickupIds: Set<number> = new Set<number>();
	private obstacleIndexByCell: Int16Array = new Int16Array(GRID_SIZE * GRID_SIZE).fill(-1);
	private collectedSpireIds: Set<number> = new Set<number>();
	private spireIdByCell: Int16Array = new Int16Array(GRID_SIZE * GRID_SIZE).fill(-1);
	private switchIndexByCell: Int16Array = new Int16Array(GRID_SIZE * GRID_SIZE).fill(-1);
	private availableSpiresList: PickupPlacement[] = [];
	public startTime: number = Date.now();
	private initialBotsConfig: PersistedBotConfig[] | null = null;
	private initialBotsApplied = false;

	/** Preallocated event & player lists for zero-GC 30 Hz ticks; binary buffers are supplied by host. */
	private static readonly PICKUP_BITMASK_BYTES = Math.ceil(PICKUP_PLACEMENTS.length / 8);
	private static readonly OBSTACLE_BITMASK_BYTES = Math.ceil(OBSTACLE_PLACEMENTS.length / 8);
	private readonly host: SessionHostCallbacks;
	private tickEvents: ServerVehicleEvent[] = [];
	private playerList: ServerPlayer[] = [];
	private collectedSpireBitmask: Uint8Array = new Uint8Array(GameSession.PICKUP_BITMASK_BYTES);
	private collectedObstacleBitmask: Uint8Array = new Uint8Array(GameSession.OBSTACLE_BITMASK_BYTES);
	private readonly tickHistoryIndices = new Map<number, number>();
	private readonly scratchClaimedSegments: ClaimedSegment[] = [];

	private syncPlayerList(): void {
		this.playerList.length = 0;
		for (const p of this.players.values()) {
			this.playerList.push(p);
		}
	}

	private emitMetaChanged(): void {
		let humanCount = 0;
		let botCount = 0;
		const activeConnIds: number[] = [];
		for (const p of this.players.values()) {
			if (p.isBot) {
				botCount++;
			} else {
				humanCount++;
				if (p.connId > 0) {
					activeConnIds.push(p.connId);
				}
			}
		}
		this.host.onMetaChanged({
			matchId: this.matchId,
			playerCount: this.players.size,
			humanCount,
			botCount,
			activeConnIds
		});
	}

	private createDefaultSessionHost(): SessionHostCallbacks {
		let fallbackBuffer = new ArrayBuffer(4096);
		let fallbackBytes = new Uint8Array(fallbackBuffer);
		let fallbackView = new DataView(fallbackBuffer);
		const fallbackSliceCache: (Uint8Array | undefined)[] = [];

		return {
			sendJson: (_matchId, playerId, jsonStr) => {
				const p = this.players.get(playerId);
				if (p && p.ws && p.ws.readyState === WS_READY_OPEN) {
					p.ws.send(jsonStr);
				}
			},
			broadcastJson: (_matchId, jsonStr, excludePlayerId) => {
				for (const p of this.players.values()) {
					if (p.playerId !== excludePlayerId && p.ws && p.ws.readyState === WS_READY_OPEN) {
						p.ws.send(jsonStr);
					}
				}
			},
			acquireTickBuffer: (minBytes) => {
				if (minBytes > fallbackBuffer.byteLength) {
					let nextCap = fallbackBuffer.byteLength * 2;
					while (nextCap < minBytes) nextCap *= 2;
					fallbackBuffer = new ArrayBuffer(nextCap);
					fallbackBytes = new Uint8Array(fallbackBuffer);
					fallbackView = new DataView(fallbackBuffer);
					fallbackSliceCache.length = 0;
				}
				return { buffer: fallbackBuffer, bytes: fallbackBytes, view: fallbackView };
			},
			sendBinaryTick: (_matchId, _buffer, byteLength) => {
				let payload = fallbackSliceCache[byteLength];
				if (!payload) {
					payload = fallbackBytes.subarray(0, byteLength);
					if (byteLength < 1024) {
						fallbackSliceCache[byteLength] = payload;
					}
				}
				for (let i = 0; i < this.playerList.length; i++) {
					const p = this.playerList[i];
					if (!p.isBot && p.ws && p.ws.readyState === WS_READY_OPEN) {
						p.ws.send(payload);
					}
				}
			},
			getLeaderboardTop10: () => [],
			recordScore: () => false,
			updateLeaderboardName: () => false,
			onMetaChanged: () => {},
			onPlayerEjected: () => {}
		};
	}

	private markObstaclePickupCollected(obsIdx: number): void {
		this.collectedObstaclePickupIds.add(obsIdx);
		this.collectedObstacleBitmask[obsIdx >> 3] |= 1 << (obsIdx & 7);
	}

	private checkElevatedLoweringTransition(): void {
		if (
			this.reactorPhase === REACTOR_PHASE.ELEVATED &&
			this.collectedObstaclePickupIds.size >= OBSTACLE_PLACEMENTS.length
		) {
			this.reactorPhase = REACTOR_PHASE.CINEMATIC_LOWERING;
			this.assignKeysForActivePlayers();
			this.clearAllTrailsAndRewindHistory();
			this.cinematicElapsedSec = 0;
			this.minigameTimerSec = SWITCH_KEYS_COUNTDOWN_DURATION;
		}
	}

	private clearObstaclePickups(): void {
		this.collectedObstaclePickupIds.clear();
		this.collectedObstacleBitmask.fill(0);
	}

	public isCinematicFrozen(): boolean {
		return isCinematicPhase(this.reactorPhase);
	}

	public getCinematicProgress(): number {
		if (this.reactorPhase === REACTOR_PHASE.CINEMATIC_LOWERING) {
			return Math.max(0, Math.min(1, this.cinematicElapsedSec / CINEMATIC_LOWERING_DURATION));
		}
		if (this.reactorPhase === REACTOR_PHASE.CINEMATIC_SHUTDOWN) {
			return Math.max(0, Math.min(1, this.cinematicElapsedSec / CINEMATIC_SHUTDOWN_DURATION));
		}
		if (this.reactorPhase === REACTOR_PHASE.MINIGAME_INTRO_CINEMATIC) {
			return Math.max(0, Math.min(1, this.cinematicElapsedSec / MINIGAME_INTRO_DURATION));
		}
		if (this.reactorPhase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC) {
			return Math.max(0, Math.min(1, this.cinematicElapsedSec / CINEMATIC_RESTORE_CHARGES_DURATION));
		}
		if (this.reactorPhase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC) {
			return Math.max(0, Math.min(1, this.cinematicElapsedSec / CINEMATIC_RESTORE_REACTOR_DURATION));
		}
		return 0;
	}

	private resetMinigameSpires(): void {
		for (let i = 0; i < 4; i++) {
			const s = this.minigameSpires[i];
			s.slot = i;
			s.ownerId = 0;
			s.color = 0;
			s.claimed = false;
			s.stage = 0;
		}
		this.minigameClaimedInRound = 0;
		this.arena.clearMinigameSpires();
	}

	public getMinigameSpiresCopy(): MinigameSpireState[] {
		return this.minigameSpires.map((s) => ({ ...s }));
	}

	public getMinigameFlags(): number {
		let flags = (this.minigameRisingSquare & 0x3f) << MINIGAME_RISING_SQ_SHIFT;
		if (this.minigameRaceStarted) {
			flags |= MINIGAME_FLAG_RACE_STARTED;
		}
		if (
			this.reactorPhase === REACTOR_PHASE.MINIGAME_OUTRO_POWERUP ||
			(this.reactorPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE && this.wormOutroElapsedSec >= 0)
		) {
			flags |= MINIGAME_FLAG_FADING_OUT;
		}
		return flags;
	}

	public getMinigameSpireForPlayer(playerId: number): { slot: number; stage: number; gx: number; gz: number; worldX: number; worldZ: number; color: number } | null {
		if (!isMinigamePhase(this.reactorPhase) || this.minigameRound >= MINIGAME_ROUND_COUNT) {
			return null;
		}
		const spec = PERIMETER_MINIGAMES[this.minigameRound];
		if (!spec) return null;
		for (let i = 0; i < 4; i++) {
			const s = this.minigameSpires[i];
			if (s.ownerId === playerId && !s.claimed && s.stage < SPIRES_PER_MINIGAME) {
				const pos = spec.spiresByStage[s.stage]?.[i];
				if (!pos) return null;
				return {
					slot: i,
					stage: s.stage,
					gx: pos.gx,
					gz: pos.gz,
					worldX: pos.worldX,
					worldZ: pos.worldZ,
					color: s.color
				};
			}
		}
		return null;
	}

	private resetSwitchKeys(): void {
		for (let i = 0; i < 4; i++) {
			const k = this.switchKeys[i];
			k.armId = i;
			k.ownerId = 0;
			k.color = 0;
			k.collected = false;
			k.spiresMask = 0;
		}
		this.switchMask = 0;
		this.keysCollectedInPhase = 0;
	}

	private resetRestoreSpires(): void {
		this.restoreSpires.length = 0;
		if (
			this.reactorPhase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC ||
			this.reactorPhase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE ||
			this.reactorPhase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC
		) {
			this.arena.clearMinigameSpires();
		}
	}

	public getRestoreSpiresCopy(): RestoreSpireState[] {
		return this.restoreSpires.map((s) => ({ ...s }));
	}

	public getRestoreSpiresForPlayer(
		playerId: number
	): readonly { id: number; gx: number; gz: number; worldX: number; worldZ: number }[] {
		if (this.reactorPhase !== REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE || playerId <= 0) {
			return [];
		}
		const out: { id: number; gx: number; gz: number; worldX: number; worldZ: number }[] = [];
		for (let i = 0; i < this.restoreSpires.length; i++) {
			const s = this.restoreSpires[i];
			if (s.ownerId === playerId && !s.collected) {
				out.push(s);
			}
		}
		return out;
	}

	private spawnRestoreSpiresForArm(armId: number, player: ServerPlayer): void {
		// Clear any prior spires belonging to this arm or player
		for (let i = this.restoreSpires.length - 1; i >= 0; i--) {
			const s = this.restoreSpires[i];
			if (s.armId === armId || s.ownerId === player.playerId) {
				if (this.reactorPhase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE) {
					this.arena.clearMinigameSpireAt(s.gx, s.gz);
				}
				this.restoreSpires.splice(i, 1);
			}
		}

		// Collect current active vehicle cells + immediate runway so spires never spawn on or right in front of a player
		const vehicleCells = new Set<number>();
		for (const p of this.players.values()) {
			if (p.state === VEHICLE_STATE.SPECTATING) continue;
			let vx = p.gridState.gx;
			let vz = p.gridState.gz;
			vehicleCells.add(vz * GRID_SIZE + vx);
			for (let step = 1; step <= 6; step++) {
				const next = this.arena.stepGridCoord(vx, vz, p.gridState.cardinalDir);
				if (!this.arena.inBounds(next.gx, next.gz)) break;
				vx = next.gx;
				vz = next.gz;
				vehicleCells.add(vz * GRID_SIZE + vx);
			}
		}

		const pickForQuadrant = (quadrant: number): { gx: number; gz: number } => {
			const b = RESTORE_SPIRE_QUADRANT_BOUNDS[quadrant];
			const spacingTiers = [RESTORE_SPIRE_MIN_SPACING_GRID, 2, 1];
			for (let tier = 0; tier < spacingTiers.length; tier++) {
				const minSpace = spacingTiers[tier];
				const candidates: { gx: number; gz: number }[] = [];
				for (let gz = b.minGZ; gz <= b.maxGZ; gz++) {
					for (let gx = b.minGX; gx <= b.maxGX; gx++) {
						if (!isValidRestoreSpireCell(gx, gz, quadrant)) continue;
						if (vehicleCells.has(gz * GRID_SIZE + gx)) continue;
						let tooClose = false;
						for (let j = 0; j < this.restoreSpires.length; j++) {
							const o = this.restoreSpires[j];
							if (Math.max(Math.abs(gx - o.gx), Math.abs(gz - o.gz)) < minSpace) {
								tooClose = true;
								break;
							}
						}
						if (!tooClose) {
							candidates.push({ gx, gz });
						}
					}
				}
				if (candidates.length > 0) {
					return candidates[Math.floor(Math.random() * candidates.length)];
				}
			}
			// Guaranteed deterministic fallback inside quadrant
			return { gx: b.minGX, gz: b.minGZ };
		};

		for (let q = 0; q < 4; q++) {
			const cell = pickForQuadrant(q);
			const spire: RestoreSpireState = {
				id: armId * 4 + q,
				armId,
				quadrant: q,
				ownerId: player.playerId,
				color: player.color,
				gx: cell.gx,
				gz: cell.gz,
				worldX: gridToWorld(cell.gx),
				worldZ: gridToWorld(cell.gz),
				collected: false
			};
			this.restoreSpires.push(spire);
			if (this.reactorPhase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE) {
				this.arena.setMinigameSpireAt(spire.gx, spire.gz, spire.ownerId);
			}
		}
		this.restoreSpires.sort((a, b) => a.id - b.id);
	}

	private ensureRestoreSpiresForAssignedKeys(): void {
		for (let i = 0; i < 4; i++) {
			const k = this.switchKeys[i];
			if (k.ownerId <= 0) continue;
			const hasForArm = this.restoreSpires.some((s) => s.armId === i && s.ownerId === k.ownerId);
			if (!hasForArm) {
				const p = this.players.get(k.ownerId);
				if (p) {
					this.spawnRestoreSpiresForArm(i, p);
				}
			}
		}
	}

	private syncCollectedSwitchMask(): void {
		let mask = 0;
		for (let i = 0; i < 4; i++) {
			const k = this.switchKeys[i];
			if (k.ownerId > 0 && k.collected) {
				mask |= 1 << i;
			}
		}
		this.switchMask = mask;
	}

	private getActiveSwitchArmMask(): number {
		let mask = 0;
		for (let i = 0; i < 4; i++) {
			if (this.switchKeys[i].ownerId > 0) {
				mask |= 1 << i;
			}
		}
		return mask;
	}

	// Camera orbits the South (+Z, armId=2) face of the reactor during lowering/restore cinematics,
	// so assign South first, then camera-visible East/West sides, and North (-Z) last for 4 players.
	private static readonly CAMERA_FACING_ARM_ORDER: readonly number[] = [2, 1, 3, 0];

	private assignKeysForActivePlayers(): void {
		this.resetSwitchKeys();
		const activePlayers: ServerPlayer[] = [];
		for (const p of this.players.values()) {
			p.finishedMinigame = false;
			if (p.state !== VEHICLE_STATE.SPECTATING) {
				activePlayers.push(p);
			}
		}
		activePlayers.sort((a, b) => a.playerId - b.playerId);
		for (let i = 0; i < activePlayers.length; i++) {
			const p = activePlayers[i];
			const armId = this.findFreeSwitchArm();
			if (armId < 0) break;
			const k = this.switchKeys[armId];
			k.ownerId = p.playerId;
			k.color = p.color;
			k.collected = false;
			k.spiresMask = 0;
		}
		this.syncCollectedSwitchMask();
	}

	private findFreeSwitchArm(): number {
		for (let i = 0; i < GameSession.CAMERA_FACING_ARM_ORDER.length; i++) {
			const idx = GameSession.CAMERA_FACING_ARM_ORDER[i];
			if (this.switchKeys[idx].ownerId === 0) {
				return idx;
			}
		}
		return -1;
	}

	private syncMidPhasePlayerKeyAdd(player: ServerPlayer): void {
		if (!isKeyTrackingPhase(this.reactorPhase) || player.state === VEHICLE_STATE.SPECTATING) {
			return;
		}
		for (let i = 0; i < 4; i++) {
			if (this.switchKeys[i].ownerId === player.playerId) {
				this.switchKeys[i].color = player.color;
				return;
			}
		}
		const armId = this.findFreeSwitchArm();
		if (armId < 0) return;
		const k = this.switchKeys[armId];
		k.ownerId = player.playerId;
		k.color = player.color;
		k.collected = false;
		k.spiresMask = 0;
		this.syncCollectedSwitchMask();
		if (
			this.reactorPhase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC ||
			this.reactorPhase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE
		) {
			this.spawnRestoreSpiresForArm(armId, player);
		} else if (this.reactorPhase === REACTOR_PHASE.SWITCHES_ACTIVE) {
			const sw = getSwitchPlacementsForPhase(this.reactorPhase)[armId];
			if (sw) {
				this.arena.setSwitchBit(sw.gx, sw.gz, k.ownerId);
			}
		}
	}

	private syncMidPhasePlayerColor(player: ServerPlayer): void {
		if (isKeyTrackingPhase(this.reactorPhase)) {
			for (let i = 0; i < 4; i++) {
				if (this.switchKeys[i].ownerId === player.playerId) {
					this.switchKeys[i].color = player.color;
					break;
				}
			}
			for (let i = 0; i < this.restoreSpires.length; i++) {
				if (this.restoreSpires[i].ownerId === player.playerId) {
					this.restoreSpires[i].color = player.color;
				}
			}
		}
		if (isMinigamePhase(this.reactorPhase)) {
			for (let i = 0; i < 4; i++) {
				if (this.minigameSpires[i].ownerId === player.playerId) {
					this.minigameSpires[i].color = player.color;
					break;
				}
			}
		}
	}

	private removePlayerKey(playerId: number): void {
		let changed = false;
		for (let i = 0; i < 4; i++) {
			const k = this.switchKeys[i];
			if (k.ownerId === playerId) {
				k.ownerId = 0;
				k.color = 0;
				k.collected = false;
				k.spiresMask = 0;
				changed = true;
				if (isSwitchPhase(this.reactorPhase)) {
					const sw = getSwitchPlacementsForPhase(this.reactorPhase)[i];
					if (sw) {
						this.arena.clearSwitch(sw.gx, sw.gz);
					}
				}
			}
		}
		for (let i = this.restoreSpires.length - 1; i >= 0; i--) {
			const s = this.restoreSpires[i];
			if (s.ownerId === playerId) {
				if (this.reactorPhase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE) {
					this.arena.clearMinigameSpireAt(s.gx, s.gz);
				}
				this.restoreSpires.splice(i, 1);
				changed = true;
			}
		}
		if (!changed) return;
		this.syncCollectedSwitchMask();
		this.checkKeyPhaseCompletion();
	}

	private finishKeyPhase(): void {
		if (!isSwitchPhase(this.reactorPhase)) return;
		const isRestore = this.reactorPhase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE;
		this.reactorPhase = isRestore
			? REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC
			: REACTOR_PHASE.CINEMATIC_SHUTDOWN;
		this.cinematicElapsedSec = 0;
		this.minigameTimerSec = 0;
		this.arena.rasterizeSwitches(false);
		if (isRestore) {
			this.resetRestoreSpires();
			for (const p of this.players.values()) {
				if (!p.finishedMinigame && p.state !== VEHICLE_STATE.SPECTATING) {
					this.parkFinishedPlayer(p, { clearArenaTrails: false, keepPoseAnchor: true });
					this.recordPlayerRunScore(p);
				}
			}
			this.clearAllTrailsAndRewindHistory();
		}
	}

	private checkKeyPhaseCompletion(): void {
		if (!isSwitchPhase(this.reactorPhase)) return;
		let activeCount = 0;
		let uncollectedCount = 0;
		for (let i = 0; i < 4; i++) {
			const k = this.switchKeys[i];
			if (k.ownerId > 0) {
				activeCount++;
				if (!k.collected) uncollectedCount++;
			}
		}
		if (activeCount > 0 && uncollectedCount === 0) {
			this.finishKeyPhase();
		}
	}

	public getSwitchKeysCopy(): SwitchKeyState[] {
		return this.switchKeys.map((k) => ({ ...k }));
	}

	public getExpectedSwitchMask(): number {
		return this.getActiveSwitchArmMask();
	}

	public getReactorSyncState(): {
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
		restoreSpires: RestoreSpireState[];
		worms: GridWormState[];
		seekers: SeekerState[];
		creatures: CreatureState[];
	} {
		return {
			reactorPhase: this.reactorPhase,
			switchMask: this.switchMask,
			switchKeys: this.getSwitchKeysCopy(),
			cinematicProgress: this.getCinematicProgress(),
			collapseElapsedSec: this.collapseElapsedSec,
			minigameRound: this.minigameRound,
			minigameFlags: this.getMinigameFlags(),
			poweredSquaresMask: this.poweredSquaresMask,
			minigameTimerSec: this.minigameTimerSec,
			minigameSpires: this.getMinigameSpiresCopy(),
			restoreSpires: this.getRestoreSpiresCopy(),
			worms: this.getWormsCopy(),
			seekers: this.seekerField.copy(),
			creatures: this.creatureField.copy()
		};
	}

	public isSwitchActive(gx: number, gz: number, forPlayerId?: number): boolean {
		if (!isSwitchPhase(this.reactorPhase) || !this.arena.hasSwitch(gx, gz)) return false;
		const swIdx = this.switchIndexByCell[gz * GRID_SIZE + gx];
		if (swIdx < 0) return false;
		const placements = getSwitchPlacementsForPhase(this.reactorPhase);
		if (placements[swIdx].gx !== gx || placements[swIdx].gz !== gz) return false;
		const key = this.switchKeys[swIdx];
		if (!key || key.ownerId <= 0 || key.collected) return false;
		if (this.reactorPhase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE && !isRestoreKeyUnlocked(key)) return false;
		if (typeof forPlayerId === 'number' && key.ownerId !== forPlayerId) return false;
		return true;
	}

	public getAvailableSpires(): readonly PickupPlacement[] {
		return this.pickupPlacements;
	}

	private markSpireCollected(spireId: number): void {
		this.collectedSpireIds.add(spireId);
		if ((spireId >> 3) < this.collectedSpireBitmask.length) {
			this.collectedSpireBitmask[spireId >> 3] |= 1 << (spireId & 7);
		}
	}

	private collectSpireAt(player: ServerPlayer, gx: number, gz: number, _currentSpeed: number): void {
		if (!this.arena.hasPickup(gx, gz)) return;
		this.arena.clearPickup(gx, gz);
		const spireId = this.arena.inBounds(gx, gz) ? this.spireIdByCell[gz * GRID_SIZE + gx] : -1;
		if (spireId >= 0) {
			this.markSpireCollected(spireId);
		}
	}

	private tryCollectRestoreSpire(player: ServerPlayer, gx: number, gz: number, currentSpeed: number): void {
		if (
			this.reactorPhase !== REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE ||
			!this.arena.hasMinigameSpire(gx, gz)
		) {
			return;
		}
		for (let i = 0; i < this.restoreSpires.length; i++) {
			const s = this.restoreSpires[i];
			if (s.gx !== gx || s.gz !== gz || s.ownerId !== player.playerId || s.collected) {
				continue;
			}
			s.collected = true;
			this.arena.clearMinigameSpireAt(gx, gz);
			player.centerSpiresCaptured++;
			this.recordPickupCollection(player, currentSpeed, 'CENTER SPIRE', CENTER_SPIRE_POINTS);
			const key = this.switchKeys[s.armId];
			if (key && key.ownerId === player.playerId) {
				key.spiresMask = (key.spiresMask | (1 << s.quadrant)) & ALL_RESTORE_SPIRES_MASK;
				if ((key.spiresMask & ALL_RESTORE_SPIRES_MASK) === ALL_RESTORE_SPIRES_MASK && !key.collected) {
					const sw = RESTORE_SWITCH_PLACEMENTS[s.armId];
					if (sw) {
						this.arena.setSwitchBit(sw.gx, sw.gz, player.playerId);
					}
				}
			}
			return;
		}
	}

	private tryClaimMinigameSpire(player: ServerPlayer, gx: number, gz: number): void {
		if (
			this.reactorPhase !== REACTOR_PHASE.MINIGAME_ACTIVE ||
			this.minigameRound >= MINIGAME_ROUND_COUNT ||
			!this.arena.hasMinigameSpire(gx, gz)
		) {
			return;
		}
		const spec = PERIMETER_MINIGAMES[this.minigameRound];
		if (!spec) return;
		let matchedSlot = -1;
		for (let i = 0; i < 4; i++) {
			const s = this.minigameSpires[i];
			if (s.ownerId !== player.playerId || s.claimed || s.stage >= SPIRES_PER_MINIGAME) continue;
			const pos = spec.spiresByStage[s.stage]?.[i];
			if (pos && pos.gx === gx && pos.gz === gz) {
				matchedSlot = i;
				break;
			}
		}
		if (matchedSlot < 0) return;
		const spire = this.minigameSpires[matchedSlot];

		player.coloredSpiresCaptured++;

		// Spires 1 & 2: advance player to their next spire immediately with no cinematic, no parking, 0 points
		if (spire.stage < SPIRES_PER_MINIGAME - 1) {
			spire.stage++;
			this.arena.rasterizeMinigameSpires(this.minigameRound, this.minigameSpires);
			return;
		}

		// Spire 3 (final spire of this mini-game): award doubled race-finish prize & park vehicle
		let remainingUnclaimed = 0;
		for (let i = 0; i < 4; i++) {
			if (this.minigameSpires[i].ownerId > 0 && !this.minigameSpires[i].claimed) {
				remainingUnclaimed++;
			}
		}

		spire.stage = SPIRES_PER_MINIGAME;
		spire.claimed = true;
		this.arena.rasterizeMinigameSpires(this.minigameRound, this.minigameSpires);

		const orderIdx = Math.min(MINIGAME_ORDER_LABELS.length - 1, Math.max(0, this.minigameClaimedInRound));
		this.minigameClaimedInRound++;
		if (orderIdx === 0) {
			player.firstPlaceFinishes++;
		}
		const captureSec = Math.max(0.01, Number(this.minigameRaceElapsedSec.toFixed(2)));
		if (player.bestSpireTimeSec === null || captureSec < player.bestSpireTimeSec) {
			player.bestSpireTimeSec = captureSec;
			player.bestSpireSector = this.minigameRound + 1;
		}
		const points = computeMinigamePrizePoints(remainingUnclaimed);
		const desc = `${player.name} claimed ${MINIGAME_ORDER_LABELS[orderIdx]}!`;
		this.awardPoints(player, points, desc, 1, true);

		// Early finisher cleanly clears trail & holds safely in place (ground or mid-air)
		this.parkFinishedPlayer(player);

		this.checkMinigameRoundCompletion();
	}

	/**
	 * Shared helper to freeze/park a player in place (preserving airborne pose if mid-jump),
	 * clearing their trails, rewind history, and queued steering/jump inputs.
	 */
	private parkFinishedPlayer(
		player: ServerPlayer,
		options?: {
			clearArenaTrails?: boolean;
			markFinished?: boolean;
			keepPoseAnchor?: boolean;
			snapCell?: { gx: number; gz: number; dist?: number };
		}
	): void {
		const clearArenaTrails = options?.clearArenaTrails ?? true;
		const markFinished = options?.markFinished ?? true;
		const keepPoseAnchor = options?.keepPoseAnchor ?? false;

		if (clearArenaTrails) {
			this.arena.clearVehicleTrails(player.playerId);
		}
		player.gridState.clearActiveTrail();
		player.trailTailDist = player.gridState.odometer;
		if (markFinished) {
			player.finishedMinigame = true;
		}
		player.history.clear();
		player.resetRewindState(false);
		player.jumpedTrailsThisLeap.clear();
		player.lastUnderpassKey = '';

		const gs = player.gridState;
		if (options?.snapCell) {
			gs.gx = options.snapCell.gx;
			gs.gz = options.snapCell.gz;
			gs.segmentProgress = 0;
			if (typeof options.snapCell.dist === 'number' && options.snapCell.dist <= gs.odometer) {
				gs.odometer = options.snapCell.dist;
			}
			gs.segmentClaimed = false;
		}
		gs.speed = 0;
		gs.turnQueue = [];
		gs.pendingJump = false;

		if (keepPoseAnchor && player.state === VEHICLE_STATE.DRIVING && !gs.collided) {
			const wx = gs.getWorldX(this.arena);
			const wz = gs.getWorldZ(this.arena);
			player.trailSegments = [
				{
					startX: wx,
					startZ: wz,
					endX: wx,
					endZ: wz,
					dir: gs.cardinalDir,
					startTurn: 0,
					endTurn: 0
				}
			];
			player.jumps = gs.airborne && gs.jumpLaunchDist >= 0.0 ? [Number(gs.jumpLaunchDist.toFixed(4))] : [];
		} else {
			player.trailSegments = [];
			player.jumps = [];
		}
	}

	private checkMinigameRoundCompletion(): void {
		if (this.reactorPhase !== REACTOR_PHASE.MINIGAME_ACTIVE) return;
		let activeRacers = 0;
		let remainingUnclaimed = 0;
		for (let i = 0; i < 4; i++) {
			const s = this.minigameSpires[i];
			if (s.ownerId > 0) {
				activeRacers++;
				if (!s.claimed) {
					remainingUnclaimed++;
				}
			}
		}
		if (activeRacers > 0 && remainingUnclaimed === 0) {
			this.finishMinigameRound();
		}
	}

	private removePlayerFromMinigame(playerId: number): void {
		if (!isMinigamePhase(this.reactorPhase)) return;
		let changed = false;
		for (let i = 0; i < 4; i++) {
			const s = this.minigameSpires[i];
			if (s.ownerId === playerId) {
				s.ownerId = 0;
				s.color = 0;
				s.claimed = false;
				s.stage = 0;
				changed = true;
			}
		}
		if (changed) {
			if (this.minigameRound < MINIGAME_ROUND_COUNT) {
				this.arena.rasterizeMinigameSpires(this.minigameRound, this.minigameSpires);
			}
			this.checkMinigameRoundCompletion();
		}
	}

	private assignMidRoundMinigameSlot(player: ServerPlayer, allowFromSpectate = false): void {
		if (
			(this.reactorPhase !== REACTOR_PHASE.MINIGAME_INTRO_CINEMATIC &&
				this.reactorPhase !== REACTOR_PHASE.MINIGAME_ACTIVE) ||
			this.minigameRound >= MINIGAME_ROUND_COUNT ||
			(!allowFromSpectate && player.state === VEHICLE_STATE.SPECTATING)
		) {
			return;
		}
		for (let i = 0; i < 4; i++) {
			if (this.minigameSpires[i].ownerId === player.playerId) {
				this.minigameSpires[i].color = player.color;
				return;
			}
		}
		const spec = PERIMETER_MINIGAMES[this.minigameRound];
		if (!spec) return;
		for (let i = 0; i < 4; i++) {
			if (this.minigameSpires[i].ownerId === 0) {
				this.minigameSpires[i].ownerId = player.playerId;
				this.minigameSpires[i].color = player.color;
				this.minigameSpires[i].claimed = false;
				this.minigameSpires[i].stage = 0;
				player.minigameSlot = i;
				player.finishedMinigame = false;
				const sp = spec.spawns[i];
				const nextStep = this.arena.stepGridCoord(sp.gx, sp.gz, sp.dir as CARDINAL_DIR);
				const spawnBlocked =
					this.arena.evaluateCollision(sp.gx, sp.gz, false, player.playerId, player.playerId) !== 'None' ||
					this.arena.evaluateCollision(nextStep.gx, nextStep.gz, false, player.playerId, player.playerId) !== 'None';
				const spawnPos = spawnBlocked
					? findSafeSpawn(this.arena, this.getActiveVehiclePositions(player.playerId), 16)
					: { worldX: sp.worldX, worldZ: sp.worldZ, dir: sp.dir as CARDINAL_DIR };
				if (!this.minigameRaceStarted) {
					player.parkAt(this.arena, spawnPos.worldX, spawnPos.worldZ, spawnPos.dir);
				} else {
					player.spawnAtMinigame(
						this.arena,
						spawnPos.worldX,
						spawnPos.worldZ,
						spawnPos.dir,
						player.isBot,
						0.8
					);
				}
				this.arena.rasterizeMinigameSpires(this.minigameRound, this.minigameSpires);
				return;
			}
		}
	}

	/**
	 * Parks `player` right where they are (preserving position and heading) without spawning/materializing,
	 * guaranteeing both a free cell and a safe forward runway (>= 6 clear intersections = 30m) so driving
	 * never immediately crashes into a newly-risen building, corner, collector, spire, or another vehicle.
	 * Only rotates in place or nudges to the nearest safe open cell if the player was crashed/derezzed,
	 * overlaps a blocking cell, lacks a safe runway, or would collide with another parked vehicle.
	 */
	private parkPlayerSafelyInPlace(
		player: ServerPlayer,
		occupiedCells: Set<number>,
		fallback?: { gx: number; gz: number; dir: number }
	): void {
		const MIN_SAFE_RUNWAY = 6;
		const MAX_RUNWAY_CHECK = 12;
		const blockingMask =
			OBSTACLE_TALL_BIT |
			SHORT_WALL_BIT |
			POWER_TOWER_BIT |
			MINIGAME_SPIRE_OWNER_MASK |
			OBSTACLE_LOW_BIT |
			PICKUP_BIT;

		const isCellFree = (gx: number, gz: number): boolean => {
			if (gx < 1 || gx >= GRID_SIZE - 1 || gz < 0 || gz >= GRID_SIZE) return false;
			if (occupiedCells.has(gz * GRID_SIZE + gx)) return false;
			return (this.arena.getFlags(gx, gz) & blockingMask) === 0;
		};

		const measureRunway = (gx: number, gz: number, dir: CARDINAL_DIR): number => {
			let cx = gx;
			let cz = gz;
			let clear = 0;
			for (let step = 1; step <= MAX_RUNWAY_CHECK; step++) {
				const next = this.arena.stepGridCoord(cx, cz, dir);
				if (next.gx < 1 || next.gx >= GRID_SIZE - 1 || next.gz < 0 || next.gz >= GRID_SIZE) break;
				if (occupiedCells.has(next.gz * GRID_SIZE + next.gx)) break;
				const f = this.arena.getFlags(next.gx, next.gz);
				if ((f & (OBSTACLE_TALL_BIT | SHORT_WALL_BIT | POWER_TOWER_BIT | OBSTACLE_LOW_BIT)) !== 0) break;
				if ((f & MINIGAME_SPIRE_OWNER_MASK) !== 0 && this.arena.getMinigameSpireOwnerId(next.gx, next.gz) !== player.playerId) {
					break;
				}
				cx = next.gx;
				cz = next.gz;
				clear = step;
			}
			return clear;
		};

		const pickBestDir = (
			gx: number,
			gz: number,
			preferredDir: CARDINAL_DIR
		): { dir: CARDINAL_DIR; runway: number; keptPreferred: boolean } => {
			const prefRunway = measureRunway(gx, gz, preferredDir);
			if (prefRunway >= MIN_SAFE_RUNWAY) {
				return { dir: preferredDir, runway: prefRunway, keptPreferred: true };
			}
			const order: CARDINAL_DIR[] = [
				preferredDir,
				((preferredDir + 1) % 4) as CARDINAL_DIR,
				((preferredDir + 3) % 4) as CARDINAL_DIR,
				((preferredDir + 2) % 4) as CARDINAL_DIR
			];
			let bestDir = preferredDir;
			let bestRunway = prefRunway;
			for (let dIdx = 1; dIdx < order.length; dIdx++) {
				const d = order[dIdx];
				const r = measureRunway(gx, gz, d);
				if (r > bestRunway) {
					bestRunway = r;
					bestDir = d;
				}
			}
			return { dir: bestDir, runway: bestRunway, keptPreferred: bestDir === preferredDir };
		};

		const countLateralOpen = (gx: number, gz: number, dir: CARDINAL_DIR): number => {
			const left = ((dir + 1) % 4) as CARDINAL_DIR;
			const right = ((dir + 3) % 4) as CARDINAL_DIR;
			const lStep = this.arena.stepGridCoord(gx, gz, left);
			const rStep = this.arena.stepGridCoord(gx, gz, right);
			return (isCellFree(lStep.gx, lStep.gz) ? 1 : 0) + (isCellFree(rStep.gx, rStep.gz) ? 1 : 0);
		};

		const commitPark = (gx: number, gz: number, dir: CARDINAL_DIR): void => {
			occupiedCells.add(gz * GRID_SIZE + gx);
			// Reserve the immediate 2 forward launch cells so no other parked vehicle starts
			// directly ahead of or head-on against this vehicle on tick 0.
			let rx = gx;
			let rz = gz;
			for (let step = 1; step <= 2; step++) {
				const next = this.arena.stepGridCoord(rx, rz, dir);
				if (next.gx < 1 || next.gx >= GRID_SIZE - 1 || next.gz < 0 || next.gz >= GRID_SIZE) break;
				rx = next.gx;
				rz = next.gz;
				occupiedCells.add(rz * GRID_SIZE + rx);
			}
			player.parkAt(this.arena, gridToWorld(gx), gridToWorld(gz), dir);
		};

		const curGX = Math.max(1, Math.min(GRID_SIZE - 2, player.gridState.gx));
		const curGZ = Math.max(0, Math.min(GRID_SIZE - 1, player.gridState.gz));
		const curDir = player.gridState.cardinalDir;
		const isAliveAndSafe =
			(player.state === VEHICLE_STATE.DRIVING || player.state === VEHICLE_STATE.MATERIALIZING) &&
			!player.gridState.collided &&
			isCellFree(curGX, curGZ);

		if (isAliveAndSafe) {
			const here = pickBestDir(curGX, curGZ, curDir);
			if (here.runway >= MIN_SAFE_RUNWAY) {
				commitPark(curGX, curGZ, here.dir);
				return;
			}
		}

		// Search outward by Manhattan radius; at the closest radius containing any cell with a safe
		// runway (>= MIN_SAFE_RUNWAY), pick the candidate that best preserves heading & maximizes open runway.
		let bestFallback: { gx: number; gz: number; dir: CARDINAL_DIR; score: number } | null = null;
		for (let radius = 1; radius <= 28; radius++) {
			let bestAtRadius: { gx: number; gz: number; dir: CARDINAL_DIR; score: number } | null = null;
			for (let dz = -radius; dz <= radius; dz++) {
				const absDz = Math.abs(dz);
				const rem = radius - absDz;
				const dxList = rem === 0 ? [0] : [-rem, rem];
				for (let k = 0; k < dxList.length; k++) {
					const gx = curGX + dxList[k];
					let gz = curGZ + dz;
					if (gz < 0) gz += GRID_SIZE;
					else if (gz >= GRID_SIZE) gz -= GRID_SIZE;
					if (!isCellFree(gx, gz)) continue;
					const evalDir = pickBestDir(gx, gz, curDir);
					const lateral = countLateralOpen(gx, gz, evalDir.dir);
					const score =
						(evalDir.keptPreferred ? 100 : 0) +
						evalDir.runway * 10 +
						lateral * 3;
					if (evalDir.runway >= MIN_SAFE_RUNWAY) {
						if (!bestAtRadius || score > bestAtRadius.score) {
							bestAtRadius = { gx, gz, dir: evalDir.dir, score };
						}
					} else if (evalDir.runway >= 1 && (!bestFallback || evalDir.runway * 100 + score > bestFallback.score)) {
						bestFallback = { gx, gz, dir: evalDir.dir, score: evalDir.runway * 100 + score };
					}
				}
			}
			if (bestAtRadius) {
				commitPark(bestAtRadius.gx, bestAtRadius.gz, bestAtRadius.dir);
				return;
			}
		}

		if (bestFallback) {
			commitPark(bestFallback.gx, bestFallback.gz, bestFallback.dir);
			return;
		}

		if (fallback && isCellFree(fallback.gx, fallback.gz)) {
			const fbDir = pickBestDir(fallback.gx, fallback.gz, fallback.dir as CARDINAL_DIR).dir;
			commitPark(fallback.gx, fallback.gz, fbDir);
			return;
		}

		const activePositions = this.getActiveVehiclePositions(player.playerId);
		const safe = findSafeSpawn(this.arena, activePositions, 16);
		const sgx = this.arena.worldToGridX(safe.worldX);
		const sgz = this.arena.worldToGridZ(safe.worldZ);
		commitPark(sgx, sgz, safe.dir);
	}

	/**
	 * Unparks a stationary vehicle cleanly on launch ("GO!" or Restore Keys / Worm Round start):
	 * - Humans who queued a turn during the 3..2..1 countdown apply that opening turn right at the parked cell,
	 *   unless it would turn directly into an immediately blocked cell.
	 * - Both humans and bots verify the immediate cell ahead isn't blocked (rotating cleanly to the clearest
	 *   unblocked heading so launch never causes a frame-0 crash).
	 */
	private unparkPlayer(player: ServerPlayer, tickEvents?: ServerVehicleEvent[]): void {
		if (player.state === VEHICLE_STATE.SPECTATING || player.finishedMinigame) return;
		const gs = player.gridState;
		const prevDir = gs.cardinalDir;
		const gx = gs.gx;
		const gz = gs.gz;

		const isBlockedDir = (d: CARDINAL_DIR): boolean => {
			const stepP = this.arena.stepGridCoord(gx, gz, d);
			if (stepP.gx < 1 || stepP.gx >= GRID_SIZE - 1 || stepP.gz < 0 || stepP.gz >= GRID_SIZE) return true;
			return this.arena.evaluateCollision(stepP.gx, stepP.gz, false, 0, player.playerId) !== 'None';
		};

		const measureClearRunway = (d: CARDINAL_DIR): number => {
			let cx = gx;
			let cz = gz;
			let clear = 0;
			for (let step = 1; step <= 12; step++) {
				const next = this.arena.stepGridCoord(cx, cz, d);
				if (next.gx < 1 || next.gx >= GRID_SIZE - 1 || next.gz < 0 || next.gz >= GRID_SIZE) break;
				if (this.arena.evaluateCollision(next.gx, next.gz, false, 0, player.playerId) !== 'None') break;
				cx = next.gx;
				cz = next.gz;
				clear = step;
			}
			return clear;
		};

		const rotateToClearestDir = (): void => {
			const candidates: CARDINAL_DIR[] = [
				((gs.cardinalDir + 1) % 4) as CARDINAL_DIR,
				((gs.cardinalDir + 3) % 4) as CARDINAL_DIR,
				((gs.cardinalDir + 2) % 4) as CARDINAL_DIR
			];
			let bestDir = gs.cardinalDir;
			let bestRunway = 0;
			for (let c = 0; c < candidates.length; c++) {
				const r = measureClearRunway(candidates[c]);
				if (r > bestRunway) {
					bestRunway = r;
					bestDir = candidates[c];
				}
			}
			if (bestRunway > 0) {
				gs.cardinalDir = bestDir;
			}
		};

		if (!player.isBot) {
			const beforeTurnDir = gs.cardinalDir;
			const turnApplied = gs.consumeOpeningTurn();
			if (isBlockedDir(gs.cardinalDir)) {
				if (turnApplied !== 0 && !isBlockedDir(beforeTurnDir)) {
					gs.cardinalDir = beforeTurnDir;
				} else {
					rotateToClearestDir();
				}
				gs.purgeInput();
			}
		} else {
			this.botAI.resetBot(player.playerId);
			if (isBlockedDir(gs.cardinalDir)) {
				rotateToClearestDir();
			}
		}
		if (tickEvents && gs.cardinalDir !== prevDir) {
			const delta = (gs.cardinalDir - prevDir + 4) % 4;
			const turnDir = delta === 1 ? 1 : delta === 3 ? -1 : 0;
			tickEvents.push({
				playerId: player.playerId,
				tick: this.serverTick,
				gx: gs.gx,
				gz: gs.gz,
				worldX: Number(gridToWorld(gs.gx).toFixed(3)),
				worldZ: Number(gridToWorld(gs.gz).toFixed(3)),
				dist: 0,
				landed: false,
				turnDir,
				strafeDir: 0,
				newCardinalDir: gs.cardinalDir,
				jumped: false,
				collided: false,
				wrapped: delta === 2 ? true : undefined,
				collisionReason: 'None'
			});
		}
		player.beginDriving(this.arena);
	}

	public startMinigameRound(round: number, useDebugSpawns = false): void {
		const clampedRound = Math.max(0, Math.min(MINIGAME_ROUND_COUNT - 1, round));
		const spec = PERIMETER_MINIGAMES[clampedRound];
		this.reactorPhase = REACTOR_PHASE.MINIGAME_INTRO_CINEMATIC;
		this.minigameRound = clampedRound;
		this.cinematicElapsedSec = 0;
		this.collapseElapsedSec = 0;
		this.minigameRaceStarted = false;
		this.minigameParkRemainingSec = MINIGAME_PARK_COUNTDOWN_DURATION;
		this.minigameRisingSquare = MINIGAME_NO_RISING_SQUARE;
		this.minigameTimerSec = spec.countdownSec;
		this.resetWorms();
		this.resetMinigameSpires();
		this.arena.clearAllTrails();
		this.tickHistoryIndices.clear();

		// Ensure this quadrant's inner-square Power Collector is raised & solid for incoming spire impacts
		this.arena.rasterizePowerCollectors(true, spec.collectorIndex);

		const activePlayers: ServerPlayer[] = [];
		for (const p of this.players.values()) {
			p.minigameSlot = -1;
			p.finishedMinigame = false;
			p.history.clear();
			p.resetRewindState(false);
			p.gridState.clearActiveTrail();
			p.trailSegments = [];
			p.trailTailDist = p.gridState.odometer;
			p.jumps = [];
			if (p.state !== VEHICLE_STATE.SPECTATING) {
				activePlayers.push(p);
			}
		}
		activePlayers.sort((a, b) => a.playerId - b.playerId);

		// Assign slots & rasterize spires BEFORE parking so safety checks never park anyone atop a rising spire
		for (let i = 0; i < activePlayers.length && i < 4; i++) {
			const p = activePlayers[i];
			const slot = (i + clampedRound) % 4;
			p.minigameSlot = slot;
			p.finishedMinigame = false;
			if (p.isBot) {
				this.botAI.resetBot(p.playerId);
			}
			this.minigameSpires[slot].ownerId = p.playerId;
			this.minigameSpires[slot].color = p.color;
			this.minigameSpires[slot].claimed = false;
			this.minigameSpires[slot].stage = 0;
		}
		this.arena.rasterizeMinigameSpires(clampedRound, this.minigameSpires);

		// Park active vehicles right where they are (only private debug /minigame jump relocates to spec.spawns)
		const occupiedCells = new Set<number>();
		for (let i = 0; i < activePlayers.length && i < 4; i++) {
			const p = activePlayers[i];
			const sp = spec.spawns[p.minigameSlot];
			if (useDebugSpawns) {
				occupiedCells.add(sp.gz * GRID_SIZE + sp.gx);
				p.parkAt(this.arena, sp.worldX, sp.worldZ, sp.dir as CARDINAL_DIR);
			} else {
				this.parkPlayerSafelyInPlace(p, occupiedCells, sp);
			}
		}

		const allSnapshots: PlayerSnapshot[] = [];
		for (const p of this.players.values()) {
			allSnapshots.push(p.toSnapshot(this.arena));
		}
		this.broadcast({
			type: 'minigame_round_start',
			serverTick: this.serverTick,
			round: clampedRound,
			players: allSnapshots,
			...this.getReactorSyncState()
		});
	}

	private finishMinigameRound(): void {
		const spec = PERIMETER_MINIGAMES[this.minigameRound];
		const innerSq = getInnerSquareIndexForRound(this.minigameRound);

		this.reactorPhase = REACTOR_PHASE.MINIGAME_OUTRO_POWERUP;
		this.minigameRaceStarted = false;
		this.minigameRisingSquare = innerSq;
		this.collapseElapsedSec = 0;
		this.minigameTimerSec = 0;

		// Clear trails, stop all active racers (vehicles & trails fade out smoothly)
		this.arena.clearAllTrails();
		this.arena.clearMinigameSpires();
		this.tickHistoryIndices.clear();
		for (const p of this.players.values()) {
			this.parkFinishedPlayer(p, { clearArenaTrails: false, markFinished: false });
		}

		// Power up this quadrant's inner square (buildings + floor grid) and keep its inner collector solid
		this.poweredSquaresMask |= 1 << innerSq;
		this.arena.setSquareBuildingsActive(BUILDING_FOOTPRINTS, innerSq, true);
		if (spec) {
			this.arena.rasterizePowerCollectors(true, spec.collectorIndex);
		}
	}

	/** Powers down all squares, then powers up the target sectors of the rounds before `round` (debug commands). */
	private powerUpSquaresBeforeRound(round: number): void {
		for (let b = 0; b < BUILDING_FOOTPRINTS.length; b++) {
			this.arena.clearBuildingFootprint(BUILDING_FOOTPRINTS[b]);
		}
		this.arena.rasterizeShortWalls(SHORT_WALL_CELLS, false);
		this.arena.rasterizeCenterpieces(false);
		this.arena.rasterizePowerCollectors(false);
		this.resetWorms();
		this.arena.clearObstacles();
		this.arena.removeSecondTierWalls();
		this.poweredSquaresMask = 0;
		for (let r = 0; r < round; r++) {
			const prevSpec = PERIMETER_MINIGAMES[r];
			for (let k = 0; k < prevSpec.targetSquares.length; k++) {
				const s = prevSpec.targetSquares[k];
				this.poweredSquaresMask |= 1 << s;
				this.arena.setSquareBuildingsActive(BUILDING_FOOTPRINTS, s, true);
				this.arena.rasterizeShortWalls(SHORT_WALL_CELLS, true, s);
			}
			const prevInnerSq = getInnerSquareIndexForRound(r);
			this.poweredSquaresMask |= 1 << prevInnerSq;
			this.arena.setSquareBuildingsActive(BUILDING_FOOTPRINTS, prevInnerSq, true);
			this.arena.rasterizePowerCollectors(true, prevSpec.collectorIndex);
		}
	}

	private wormNextRand(): number {
		let x = this.wormRngState | 0;
		x ^= x << 13;
		x ^= x >>> 17;
		x ^= x << 5;
		this.wormRngState = x | 0;
		return (x >>> 0) / 4294967296;
	}

	public resetWorms(): void {
		const hadWorms = this.worms.length > 0;
		this.worms.length = 0;
		this.seekerField.reset();
		this.creatureField.reset();
		this.wormStepCooldowns.length = 0;
		this.wormOutroElapsedSec = -1;
		if (hadWorms || this.reactorPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE) {
			this.arena.clearObstacles();
			this.clearCreatureTallCells();
		}
	}

	private isOpenCreatureCell(gx: number, gz: number): boolean {
		return this.arena.inBounds(gx, gz) && this.openCells[gz * GRID_SIZE + gx] === 1;
	}

	private clearCreatureTallCells(): void {
		for (const idx of this.creatureTallCells) this.arena.matrix[idx] &= ~OBSTACLE_TALL_BIT;
		this.creatureTallCells.length = 0;
	}

	public getWormsCopy(): GridWormState[] {
		return this.worms.map((w) => ({ ...w }));
	}

	public isValidWormCell(round: number, gx: number, gz: number): boolean {
		if (!isGridInWormInnerQuadrant(round, gx, gz)) return false;
		// Stay at least WORM_HAZARD_CLEARANCE_GRID (3) grid intersections away from speedpads
		// and fixed structures (spire collector, buildings, walls). Because the 2-lane Reactor
		// speedpad ring sits in front of the forcefield, no forcefield bounds check is needed.
		const clearance = WORM_HAZARD_CLEARANCE_GRID - 1;
		for (let dz = -clearance; dz <= clearance; dz++) {
			for (let dx = -clearance; dx <= clearance; dx++) {
				const cx = gx + dx;
				const cz = gz + dz;
				if (!this.arena.inBounds(cx, cz)) return false;
				if (this.arena.hasSpeedpad(cx, cz)) return false;
				if (this.arena.hasTallObstacle(cx, cz)) return false;
			}
		}
		return true;
	}

	private isCellOccupiedByAnyWorm(gx: number, gz: number, excludeWormId = -1, includeFalling = false): boolean {
		for (let i = 0; i < this.worms.length; i++) {
			const w = this.worms[i];
			if (w.id === excludeWormId || w.state === 'collected') continue;
			if (!includeFalling && w.state === 'falling') continue;
			if (w.gx === gx && w.gz === gz) return true;
			if ((w.state === 'active' || (includeFalling && w.state === 'falling')) && w.prevGX === gx && w.prevGZ === gz) {
				return true;
			}
		}
		return false;
	}

	private isCellNearActiveDrivingVehicle(gx: number, gz: number, minManhattan = 1): boolean {
		for (const p of this.players.values()) {
			if (p.state !== VEHICLE_STATE.DRIVING || p.finishedMinigame || p.gridState.collided) continue;
			const gs = p.gridState;
			const dRear = Math.abs(gs.gx - gx) + Math.abs(gs.gz - gz);
			if (dRear <= minManhattan) return true;
			const front = this.arena.stepGridCoord(gs.gx, gs.gz, gs.cardinalDir);
			const dFront = Math.abs(front.gx - gx) + Math.abs(front.gz - gz);
			if (dFront <= minManhattan) return true;
		}
		return false;
	}

	private refreshWormArenaHazards(): void {
		if (this.reactorPhase !== REACTOR_PHASE.WORM_ROUND_ACTIVE) return;
		this.arena.clearObstacles();
		for (let i = 0; i < this.worms.length; i++) {
			const w = this.worms[i];
			if (w.state !== 'active') continue;
			this.arena.setObstacleBit(w.gx, w.gz);
			this.arena.setObstacleBit(w.prevGX, w.prevGZ);
		}
		this.clearCreatureTallCells();
		this.creatureField.forEachSolidCell((gx, gz, tall) => {
			if (!tall) {
				this.arena.setObstacleBit(gx, gz);
				return;
			}
			const idx = this.arena.getIndex(gx, gz);
			this.arena.matrix[idx] |= OBSTACLE_TALL_BIT;
			this.creatureTallCells.push(idx);
		});
		this.creatureField.hazardsDirty = false;
	}

	private broadcastWorms(reason: 'spawn' | 'step' | 'land' | 'lasso' | 'spire' | 'collect', eventIds?: number[]): void {
		this.broadcast({
			type: 'worm_update',
			round: this.minigameRound,
			worms: this.getWormsCopy(),
			reason,
			eventIds
		});
	}

	public startWormRound(round: number, tickEvents?: ServerVehicleEvent[]): void {
		const clampedRound = Math.max(0, Math.min(MINIGAME_ROUND_COUNT - 1, round));
		const activePlayers: ServerPlayer[] = [];
		for (const p of this.players.values()) {
			if (p.state !== VEHICLE_STATE.SPECTATING) {
				activePlayers.push(p);
			}
		}
		const spec = PERIMETER_MINIGAMES[clampedRound];
		// If nobody is actively racing at worm round start, restore the 3 outer perimeter squares and advance to this quadrant's spire race
		if (activePlayers.length === 0) {
			const targetSquares = spec ? spec.targetSquares : ([1, 2, 3] as const);
			for (let k = 0; k < targetSquares.length; k++) {
				const risingSq = targetSquares[k];
				this.poweredSquaresMask |= 1 << risingSq;
				this.arena.setSquareBuildingsActive(BUILDING_FOOTPRINTS, risingSq, true);
				this.arena.rasterizeShortWalls(SHORT_WALL_CELLS, true, risingSq);
			}
			if (spec) {
				this.arena.rasterizePowerCollectors(true, spec.collectorIndex);
			}
			this.resetWorms();
			this.startMinigameRound(clampedRound);
			return;
		}

		const bounds = WORM_INNER_QUADRANT_BOUNDS[clampedRound];
		this.reactorPhase = REACTOR_PHASE.WORM_ROUND_ACTIVE;
		this.minigameRound = clampedRound;
		this.cinematicElapsedSec = 0;
		this.collapseElapsedSec = 0;
		this.minigameRaceStarted = true;
		this.minigameRisingSquare = MINIGAME_NO_RISING_SQUARE;
		this.minigameTimerSec = 0;
		this.resetMinigameSpires();
		this.resetWorms();
		this.arena.clearAllTrails();
		this.arena.clearObstacles();
		this.tickHistoryIndices.clear();
		if (spec) {
			this.arena.rasterizePowerCollectors(true, spec.collectorIndex);
		}

		// Reset trails/history and safely unpark active players right in place so they drive freely immediately
		const occupiedCells = new Set<number>();
		for (const p of this.players.values()) {
			p.minigameSlot = -1;
			p.finishedMinigame = false;
			p.history.clear();
			p.resetRewindState(false);
			p.gridState.clearActiveTrail();
			p.trailSegments = [];
			p.trailTailDist = p.gridState.odometer;
			p.jumps = [];
			if (p.state === VEHICLE_STATE.SPECTATING) continue;
			if (p.isBot) {
				this.botAI.resetBot(p.playerId);
			}
			this.parkPlayerSafelyInPlace(p, occupiedCells);
			this.unparkPlayer(p, tickEvents);
		}

		// Worms come in round 1, the creatures of creatureDefs.ts in rounds 2-4 (no more of either if someone joins mid-round)
		const targetCount = Math.min(MAX_WORMS_PER_ROUND, activePlayers.length * getWormsPerPlayerForRound(clampedRound));
		this.wormRngState =
			(0x51a9c3d7 ^ (this.serverTick * 2654435761) ^ (clampedRound * 97531) ^ (activePlayers.length * 62674)) | 0;
		if (this.wormRngState === 0) this.wormRngState = 0x51a9c3d7;
		this.openCells.fill(0);
		for (let gz = bounds.minGZ; gz <= bounds.maxGZ; gz++) {
			for (let gx = bounds.minGX; gx <= bounds.maxGX; gx++) {
				if (this.isValidWormCell(clampedRound, gx, gz) && !isGridInReactorNoTrailZone(gx, gz)) {
					this.openCells[gz * GRID_SIZE + gx] = 1;
				}
			}
		}

		// Gather candidate landing cells by BFS from the outer corner of this inner quadrant through
		// valid worm cells (>=3 intersections from speedpads & fixed structures). Since speedpads ring
		// the Reactor forcefield, BFS naturally covers only the exterior playable L-region.
		const candidates: { gx: number; gz: number; prevGX: number; prevGZ: number }[] = [];
		const dirs: readonly [number, number][] = [
			[1, 0],
			[-1, 0],
			[0, 1],
			[0, -1]
		];
		const outerX = bounds.centerWorldX > 0 ? bounds.maxGX : bounds.minGX;
		const outerZ = bounds.centerWorldZ > 0 ? bounds.maxGZ : bounds.minGZ;
		const stepInX = bounds.centerWorldX > 0 ? -1 : 1;
		const stepInZ = bounds.centerWorldZ > 0 ? -1 : 1;
		let seedGX = outerX + stepInX * 7;
		let seedGZ = outerZ + stepInZ * 7;
		if (!this.isValidWormCell(clampedRound, seedGX, seedGZ)) {
			seedGX = -1;
			seedGZ = -1;
			for (let dist = 3; dist <= 24 && seedGX < 0; dist++) {
				for (let oz = 3; oz <= dist && seedGX < 0; oz++) {
					const ox = dist - oz;
					if (ox < 3) continue;
					const tx = outerX + stepInX * ox;
					const tz = outerZ + stepInZ * oz;
					if (this.isValidWormCell(clampedRound, tx, tz)) {
						seedGX = tx;
						seedGZ = tz;
					}
				}
			}
		}
		if (seedGX >= 0) {
			const wSpan = bounds.maxGX - bounds.minGX + 1;
			const hSpan = bounds.maxGZ - bounds.minGZ + 1;
			const visited = new Uint8Array(wSpan * hSpan);
			const qx: number[] = [seedGX];
			const qz: number[] = [seedGZ];
			visited[(seedGZ - bounds.minGZ) * wSpan + (seedGX - bounds.minGX)] = 1;
			for (let head = 0; head < qx.length; head++) {
				const gx = qx[head];
				const gz = qz[head];
				const adj: [number, number][] = [];
				for (let d = 0; d < 4; d++) {
					const nx = gx + dirs[d][0];
					const nz = gz + dirs[d][1];
					if (!this.isValidWormCell(clampedRound, nx, nz)) continue;
					adj.push([nx, nz]);
					const vIdx = (nz - bounds.minGZ) * wSpan + (nx - bounds.minGX);
					if (visited[vIdx] === 0) {
						visited[vIdx] = 1;
						qx.push(nx);
						qz.push(nz);
					}
				}
				if (adj.length > 0) {
					const pick = adj[Math.floor(this.wormNextRand() * adj.length)];
					candidates.push({ gx, gz, prevGX: pick[0], prevGZ: pick[1] });
				}
			}
		}

		// Fisher-Yates shuffle candidates
		for (let i = candidates.length - 1; i > 0; i--) {
			const j = Math.floor(this.wormNextRand() * (i + 1));
			const tmp = candidates[i];
			candidates[i] = candidates[j];
			candidates[j] = tmp;
		}

		const chosen: { gx: number; gz: number; prevGX: number; prevGZ: number }[] = [];
		const minSpacings = [7, 5, 3, 1];
		for (let pass = 0; pass < minSpacings.length && chosen.length < targetCount; pass++) {
			const minSpacing = minSpacings[pass];
			for (let i = 0; i < candidates.length && chosen.length < targetCount; i++) {
				const c = candidates[i];
				let ok = true;
				for (let j = 0; j < chosen.length; j++) {
					const o = chosen[j];
					const d = Math.abs(c.gx - o.gx) + Math.abs(c.gz - o.gz);
					if (d < minSpacing) {
						ok = false;
						break;
					}
					if (
						(c.gx === o.gx && c.gz === o.gz) ||
						(c.gx === o.prevGX && c.gz === o.prevGZ) ||
						(c.prevGX === o.gx && c.prevGZ === o.gz) ||
						(c.prevGX === o.prevGX && c.prevGZ === o.prevGZ)
					) {
						ok = false;
						break;
					}
				}
				if (ok) {
					chosen.push(c);
				}
			}
		}

		const maxDelay = Math.max(0.2, WORM_DROP_WINDOW_SEC - WORM_FALL_DURATION_SEC);
		for (let i = 0; i < chosen.length; i++) {
			const c = chosen[i];
			const frac = chosen.length <= 1 ? 0 : i / (chosen.length - 1);
			const jitter = chosen.length > 1 ? (this.wormNextRand() - 0.5) * (maxDelay / chosen.length) * 0.35 : 0;
			const fallDelaySec = Number(Math.max(0.05, Math.min(maxDelay, frac * maxDelay + jitter)).toFixed(3));
			this.worms.push({
				id: i,
				round: clampedRound,
				state: 'falling',
				gx: c.gx,
				gz: c.gz,
				prevGX: c.prevGX,
				prevGZ: c.prevGZ,
				fromGX: c.prevGX,
				fromGZ: c.prevGZ,
				stepCount: 0,
				fallDelaySec,
				fallElapsedSec: 0,
				stepAnimElapsedSec: WORM_STEP_ANIM_DURATION_SEC,
				transformElapsedSec: 0,
				collectedBy: 0
			});
			this.wormStepCooldowns.push(0.75 + (i % 4) * 0.25);
		}
		const slots: number[] = [];
		for (let i = getCreatureSpireCount(clampedRound, activePlayers.length); i > 0; i--) {
			const id = this.worms.length;
			slots.push(id);
			this.worms.push({
				id,
				round: clampedRound,
				state: 'held',
				gx: -1,
				gz: -1,
				prevGX: -1,
				prevGZ: -1,
				fromGX: -1,
				fromGZ: -1,
				stepCount: 0,
				fallDelaySec: 0,
				fallElapsedSec: 0,
				stepAnimElapsedSec: 0,
				transformElapsedSec: 0,
				collectedBy: 0
			});
			this.wormStepCooldowns.push(0);
		}
		this.creatureField.start(
			clampedRound,
			activePlayers.length,
			this.wormRngState,
			slots,
			activePlayers.map((p) => [p.gridState.gx, p.gridState.gz])
		);
		this.seekerField.start(clampedRound, activePlayers.length, this.wormRngState);

		const allSnapshots: PlayerSnapshot[] = [];
		for (const p of this.players.values()) {
			allSnapshots.push(p.toSnapshot(this.arena));
		}
		this.broadcast({
			type: 'minigame_round_start',
			serverTick: this.serverTick,
			round: clampedRound,
			players: allSnapshots,
			...this.getReactorSyncState()
		});
	}

	private findCleanWormLandingSpot(w: GridWormState): void {
		const dirs: readonly [number, number][] = [
			[1, 0],
			[-1, 0],
			[0, 1],
			[0, -1]
		];
		const isFreeLandingCell = (gx: number, gz: number): boolean =>
			this.isValidWormCell(w.round, gx, gz) &&
			!this.arena.hasAnyTrail(gx, gz) &&
			!this.isCellOccupiedByAnyWorm(gx, gz, w.id, false) &&
			!this.isCellNearActiveDrivingVehicle(gx, gz, 0);

		const pickAdj = (cx: number, cz: number): [number, number] | null => {
			if (
				Math.abs(w.prevGX - cx) + Math.abs(w.prevGZ - cz) === 1 &&
				isFreeLandingCell(w.prevGX, w.prevGZ) &&
				!this.arena.hasTrailEdgeBetween(cx, cz, w.prevGX, w.prevGZ)
			) {
				return [w.prevGX, w.prevGZ];
			}
			for (let d = 0; d < 4; d++) {
				const nx = cx + dirs[d][0];
				const nz = cz + dirs[d][1];
				if (isFreeLandingCell(nx, nz) && !this.arena.hasTrailEdgeBetween(cx, cz, nx, nz)) {
					return [nx, nz];
				}
			}
			return null;
		};

		if (isFreeLandingCell(w.gx, w.gz)) {
			const adj = pickAdj(w.gx, w.gz);
			if (adj) {
				w.prevGX = adj[0];
				w.prevGZ = adj[1];
				return;
			}
		}

		// BFS outward up to 6 steps through valid worm cells if a player drew a trail across the planned landing spot
		const visited = new Set<number>();
		const q: [number, number, number][] = [[w.gx, w.gz, 0]];
		visited.add((w.gz << 8) | w.gx);
		for (let head = 0; head < q.length; head++) {
			const [cx, cz, depth] = q[head];
			if (depth > 0 && isFreeLandingCell(cx, cz)) {
				const adj = pickAdj(cx, cz);
				if (adj) {
					w.gx = cx;
					w.gz = cz;
					w.prevGX = adj[0];
					w.prevGZ = adj[1];
					return;
				}
			}
			if (depth >= 6) continue;
			for (let d = 0; d < 4; d++) {
				const nx = cx + dirs[d][0];
				const nz = cz + dirs[d][1];
				const key = (nz << 8) | nx;
				if (visited.has(key)) continue;
				if (!this.isValidWormCell(w.round, nx, nz)) continue;
				visited.add(key);
				q.push([nx, nz, depth + 1]);
			}
		}
	}

	private stepWorms(dt: number): void {
		if (this.reactorPhase !== REACTOR_PHASE.WORM_ROUND_ACTIVE) return;

		// Post-collection outer-quadrant power-up & building restore hold
		if (this.wormOutroElapsedSec >= 0) {
			const nowMs = Date.now();
			for (const p of this.players.values()) {
				if (!p.isBot) p.lastInputTime = nowMs;
			}
			this.wormOutroElapsedSec += dt;
			this.collapseElapsedSec = this.wormOutroElapsedSec;
			this.minigameTimerSec = this.wormOutroElapsedSec;
			if (this.wormOutroElapsedSec >= WORM_OUTRO_RESTORE_DURATION_SEC) {
				const finishedRound = this.minigameRound;
				this.resetWorms();
				this.startMinigameRound(finishedRound);
			}
			return;
		}
		if (this.worms.length === 0) return;

		const dirs: readonly [number, number][] = [
			[1, 0],
			[-1, 0],
			[0, 1],
			[0, -1]
		];
		const landedIds: number[] = [];
		const steppedIds: number[] = [];
		const spireIds: number[] = [];
		let hazardsDirty = false;
		const bounds = WORM_INNER_QUADRANT_BOUNDS[this.minigameRound];

		for (let i = 0; i < this.worms.length; i++) {
			const w = this.worms[i];
			if (w.state === 'falling') {
				w.fallElapsedSec += dt;
				if (w.fallElapsedSec >= w.fallDelaySec + WORM_FALL_DURATION_SEC) {
					this.findCleanWormLandingSpot(w);
					w.state = 'active';
					w.fromGX = w.prevGX;
					w.fromGZ = w.prevGZ;
					w.stepAnimElapsedSec = WORM_STEP_ANIM_DURATION_SEC;
					this.wormStepCooldowns[w.id] = 0.75 + (w.id % 4) * 0.25;
					hazardsDirty = true;
					landedIds.push(w.id);
				}
			} else if (w.state === 'active') {
				if (w.stepAnimElapsedSec < WORM_STEP_ANIM_DURATION_SEC) {
					w.stepAnimElapsedSec = Math.min(WORM_STEP_ANIM_DURATION_SEC, w.stepAnimElapsedSec + dt);
				}
				this.wormStepCooldowns[w.id] -= dt;
				if (this.wormStepCooldowns[w.id] <= 0) {
					this.wormStepCooldowns[w.id] = WORM_STEP_INTERVAL_SEC;

					let bestNX = -1;
					let bestNZ = -1;
					let bestScore = -1e9;
					for (let d = 0; d < 4; d++) {
						const nx = w.gx + dirs[d][0];
						const nz = w.gz + dirs[d][1];
						if (!this.isValidWormCell(w.round, nx, nz)) continue;
						if (this.arena.hasAnyTrail(nx, nz)) continue;
						if (this.arena.hasTrailEdgeBetween(w.gx, w.gz, nx, nz)) continue;
						if (this.isCellOccupiedByAnyWorm(nx, nz, w.id, false)) continue;
						if (this.isCellNearActiveDrivingVehicle(nx, nz, 1)) continue;

						// Mildly evasive: prefer stepping away from the nearest active vehicle without hugging corners
						let minVehDistSq = 400;
						for (const p of this.players.values()) {
							if (p.state !== VEHICLE_STATE.DRIVING || p.finishedMinigame || p.gridState.collided) continue;
							const ddx = nx - p.gridState.gx;
							const ddz = nz - p.gridState.gz;
							const d2 = ddx * ddx + ddz * ddz;
							if (d2 < minVehDistSq) minVehDistSq = d2;
						}
						const isBacktrack = nx === w.prevGX && nz === w.prevGZ;
						const edgeMargin = bounds
							? Math.min(nx - bounds.minGX, bounds.maxGX - nx, nz - bounds.minGZ, bounds.maxGZ - nz)
							: 2;
						const score =
							Math.min(18, Math.sqrt(minVehDistSq)) * 1.15 +
							(isBacktrack ? -4.0 : 2.5) +
							Math.min(3, edgeMargin) * 0.4 +
							this.wormNextRand() * 2.2;

						if (score > bestScore) {
							bestScore = score;
							bestNX = nx;
							bestNZ = nz;
						}
					}

					if (bestNX >= 0) {
						w.fromGX = w.prevGX;
						w.fromGZ = w.prevGZ;
						w.prevGX = w.gx;
						w.prevGZ = w.gz;
						w.gx = bestNX;
						w.gz = bestNZ;
						w.stepCount++;
						w.stepAnimElapsedSec = 0;
						hazardsDirty = true;
						steppedIds.push(w.id);
					}
				}
			} else if (w.state === 'transforming') {
				w.transformElapsedSec += dt;
				if (w.transformElapsedSec >= WORM_TRANSFORM_DURATION_SEC) {
					w.transformElapsedSec = WORM_TRANSFORM_DURATION_SEC;
					w.state = 'spire';
					spireIds.push(w.id);
				}
			}
		}

		if (hazardsDirty) {
			this.refreshWormArenaHazards();
		}
		if (spireIds.length > 0) {
			this.broadcastWorms('spire', spireIds);
			// If an active player is already right atop a newly transformed white spire, collect it immediately
			for (const p of this.players.values()) {
				if (this.reactorPhase !== REACTOR_PHASE.WORM_ROUND_ACTIVE) break;
				if (p.state !== VEHICLE_STATE.DRIVING || p.finishedMinigame || p.gridState.collided) continue;
				this.tryCollectWormSpire(p, p.gridState.gx, p.gridState.gz, Math.max(0.1, p.gridState.speed));
			}
		} else if (landedIds.length > 0) {
			this.broadcastWorms('land', landedIds);
		} else if (steppedIds.length > 0) {
			this.broadcastWorms('step', steppedIds);
		}
	}

	public get seekers(): readonly SeekerState[] {
		return this.seekerField.seekers;
	}

	public get creatures(): readonly CreatureState[] {
		return this.creatureField.states;
	}

	public get simTimeSec(): number {
		return this.serverTick * TICK_DT;
	}

	public isCreatureLoopStillClosed(creatureId: number): boolean {
		return this.creatureField.isLoopStillClosed(creatureId);
	}

	/** Lets the Seekers and creatures react to where everybody is after this tick's driving. */
	private stepCreatures(dt: number): void {
		const riders = this.creatureRiders;
		riders.length = 0;
		for (const p of this.players.values()) {
			if (p.state === VEHICLE_STATE.SPECTATING) continue;
			const gs = p.gridState;
			const next = this.arena.stepGridCoord(gs.gx, gs.gz, gs.cardinalDir);
			const tail = gs.activeTrail[0];
			const worldX = gs.getWorldX(this.arena);
			const worldZ = gs.getWorldZ(this.arena);
			riders.push({
				playerId: p.playerId,
				state: p.state,
				worldX,
				worldZ,
				worldY: gs.getWorldY(),
				airborne: gs.airborne,
				inCinematic: p.seekerCinematicElapsedSec >= 0,
				gx: gs.gx,
				gz: gs.gz,
				nextGX: next.gx,
				nextGZ: next.gz,
				tailX: tail ? this.arena.gridToWorldX(tail.fromGX) : worldX,
				tailZ: tail ? this.arena.gridToWorldZ(tail.fromGZ) : worldZ,
				trailLength: tail ? gs.odometer - tail.startDist : 0,
				trailLengthLimit: gs.trailLengthLimit,
				hasSeeker: this.seekerField.getFollowing(p.playerId) !== null
			});
		}

		// Creatures first: a Hunter may chase off a Seeker, which the Seekers then report themselves
		this.creatureField.step(dt, riders);
		for (const spire of this.creatureField.takeFreedSpires()) {
			const w = this.worms[spire.slot];
			if (!w || w.state !== 'held') continue;
			w.state = 'transforming';
			w.gx = w.prevGX = w.fromGX = spire.gx;
			w.gz = w.prevGZ = w.fromGZ = spire.gz;
			w.transformElapsedSec = 0;
			this.broadcastWorms('lasso', [w.id]);
		}
		if (this.creatureField.hazardsDirty) this.refreshWormArenaHazards();
		const update = this.creatureField.takeUpdate();
		if (update) this.broadcast({ type: 'creature_update', ...update });

		const events = this.seekerField.step(dt, riders, this.creatureField.states);
		if (events.length > 0) {
			for (let i = 0; i < events.length; i++) {
				if (events[i].reason !== 'befriend') continue;
				const seeker = this.seekerField.seekers.find((sk) => sk.id === events[i].seekerId);
				const owner = seeker ? this.players.get(seeker.ownerId) : undefined;
				if (owner && owner.state === VEHICLE_STATE.DRIVING && !owner.finishedMinigame) {
					owner.seekerCinematicElapsedSec = 0.0;
					owner.seekerCinematicStartLimit = owner.gridState.trailLengthLimit;
					owner.seekerCinematicSavedSpeed = Math.max(owner.gridState.speed, owner.gridState.maxSpeed * 0.6);
					owner.gridState.seekerBoost = true;
					owner.gridState.purgeInput();
				}
			}
			this.broadcast({ type: 'seeker_update', seekers: this.seekerField.copy(), events });
		}
	}

	/**
	 * Lassoes every live landed worm whose occupied cells & body edge lie inside a closed trail loop:
	 * it transforms into a white spire (0 bonus points on lasso). Looped creatures react as well.
	 */
	public checkWormLassoEnclosures(): number[] {
		if (this.reactorPhase !== REACTOR_PHASE.WORM_ROUND_ACTIVE || this.worms.length === 0) return [];
		const hasLoopTargets = this.creatureField.hasLoopTargets();
		if (!hasLoopTargets && !this.worms.some((w) => w.state === 'active')) return [];
		const isLooped = this.findLoopedCells();
		if (!isLooped) return [];
		if (hasLoopTargets) this.creatureField.checkLoops(isLooped);

		const lassoedIds: number[] = [];
		for (let i = 0; i < this.worms.length; i++) {
			const w = this.worms[i];
			if (w.state !== 'active' || !isLooped(w.gx, w.gz) || !isLooped(w.prevGX, w.prevGZ)) continue;
			w.state = 'transforming';
			w.transformElapsedSec = 0;
			lassoedIds.push(w.id);
		}
		if (lassoedIds.length > 0) {
			this.refreshWormArenaHazards();
			this.broadcastWorms('lasso', lassoedIds);
		}
		return lassoedIds;
	}

	/**
	 * Edge-exact 2x dual-grid flood-fill: strictly vehicle trails (ground, air, ramps & edges)
	 * form walls; speedpads, forcefield, and collectors are passable to the flood-fill.
	 * Returns a test for grid cells that cannot be reached from outside the quadrant.
	 */
	private findLoopedCells(): ((gx: number, gz: number) => boolean) | null {
		const bounds = WORM_INNER_QUADRANT_BOUNDS[this.minigameRound];
		if (!bounds) return null;

		const margin = 6;
		const minX = Math.max(0, bounds.minGX - margin);
		const maxX = Math.min(GRID_SIZE - 1, bounds.maxGX + margin);
		const minZ = Math.max(0, bounds.minGZ - margin);
		const maxZ = Math.min(GRID_SIZE - 1, bounds.maxGZ + margin);
		const W = maxX - minX + 1;
		const H = maxZ - minZ + 1;
		const W2 = W * 2 - 1;
		const H2 = H * 2 - 1;
		const total = W2 * H2;

		const blocked = this.wormFloodBlocked;
		const visited = this.wormFloodVisited;
		const queue = this.wormFloodQueue;
		blocked.fill(0, 0, total);
		visited.fill(0, 0, total);

		// Stamp ONLY vehicle trail intersections and trail edges (ground, air, and jump ramps)
		for (let gz = minZ; gz <= maxZ; gz++) {
			const lz2 = (gz - minZ) * 2;
			const rowOff = lz2 * W2;
			const southRowOff = (lz2 + 1) * W2;
			for (let gx = minX; gx <= maxX; gx++) {
				const lx2 = (gx - minX) * 2;
				if (this.arena.hasAnyTrail(gx, gz)) {
					blocked[rowOff + lx2] = 1;
				}
				if (gx < maxX && this.arena.hasAnyTrailEastEdge(gx, gz)) {
					blocked[rowOff + lx2 + 1] = 1;
				}
				if (gz < maxZ && this.arena.hasAnyTrailSouthEdge(gx, gz)) {
					blocked[southRowOff + lx2] = 1;
				}
			}
		}

		// Seed BFS from every unblocked cell along the padded outer border
		let qHead = 0;
		let qTail = 0;
		const enqueue = (idx: number): void => {
			if (blocked[idx] === 0 && visited[idx] === 0) {
				visited[idx] = 1;
				queue[qTail++] = idx;
			}
		};
		for (let x = 0; x < W2; x++) {
			enqueue(x);
			enqueue((H2 - 1) * W2 + x);
		}
		for (let y = 1; y < H2 - 1; y++) {
			enqueue(y * W2);
			enqueue(y * W2 + (W2 - 1));
		}

		// 4-connected flood-fill from outside inward
		while (qHead < qTail) {
			const cur = queue[qHead++];
			const cx = cur % W2;
			const cy = (cur - cx) / W2;
			if (cx > 0) enqueue(cur - 1);
			if (cx + 1 < W2) enqueue(cur + 1);
			if (cy > 0) enqueue(cur - W2);
			if (cy + 1 < H2) enqueue(cur + W2);
		}

		// A cell is looped when the 4 open (odd, odd) grid-square interiors around it were not reached.
		// Trails only ever live on (even, even) intersections and (odd, even)/(even, odd) edges,
		// so (odd, odd) square interiors are never blocked by an overhead jump trail — they are
		// unvisited if and only if a completely closed trail loop surrounds them.
		return (gx, gz) => {
			const x2 = (gx - minX) * 2;
			const z2 = (gz - minZ) * 2;
			if (x2 <= 0 || x2 >= W2 - 1 || z2 <= 0 || z2 >= H2 - 1) return false;
			return (
				visited[(z2 - 1) * W2 + (x2 - 1)] === 0 &&
				visited[(z2 - 1) * W2 + (x2 + 1)] === 0 &&
				visited[(z2 + 1) * W2 + (x2 - 1)] === 0 &&
				visited[(z2 + 1) * W2 + (x2 + 1)] === 0
			);
		};
	}

	private tryCollectWormSpire(player: ServerPlayer, gx: number, gz: number, currentSpeed: number): boolean {
		if (this.reactorPhase !== REACTOR_PHASE.WORM_ROUND_ACTIVE || this.worms.length === 0) return false;
		let collectedAny = false;
		const collectedIds: number[] = [];
		for (let i = 0; i < this.worms.length; i++) {
			const w = this.worms[i];
			if (w.state !== 'spire' || w.gx !== gx || w.gz !== gz) continue;
			w.state = 'collected';
			w.collectedBy = player.playerId;
			player.wormSpiresCaptured++;
			collectedAny = true;
			collectedIds.push(w.id);
			this.recordPickupCollection(player, currentSpeed, 'WORM SPIRE', WORM_SPIRE_POINTS);
		}
		if (!collectedAny) return false;

		this.broadcastWorms('collect', collectedIds);

		const allCollected = this.worms.every((w) => w.state === 'collected');
		if (allCollected && this.wormOutroElapsedSec < 0) {
			const finishedRound = this.minigameRound;
			const spec = PERIMETER_MINIGAMES[finishedRound];
			const targetSquares = spec ? spec.targetSquares : ([1, 2, 3] as const);
			for (let k = 0; k < targetSquares.length; k++) {
				const risingSq = targetSquares[k];
				this.poweredSquaresMask |= 1 << risingSq;
				this.arena.setSquareBuildingsActive(BUILDING_FOOTPRINTS, risingSq, true);
				this.arena.rasterizeShortWalls(SHORT_WALL_CELLS, true, risingSq);
			}
			if (spec) {
				this.arena.rasterizePowerCollectors(true, spec.collectorIndex);
			}
			this.arena.clearAllTrails();
			this.creatureField.reset();
			this.arena.clearObstacles();
			this.clearCreatureTallCells();
			this.tickHistoryIndices.clear();
			for (const p of this.players.values()) {
				this.parkFinishedPlayer(p, { clearArenaTrails: false, markFinished: false, keepPoseAnchor: true });
			}
			this.wormOutroElapsedSec = 0;
			this.collapseElapsedSec = 0;
			this.minigameTimerSec = 0;
		}
		return true;
	}

	public startRestorePhase(): void {
		this.reactorPhase = REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC;
		this.cinematicElapsedSec = 0;
		this.collapseElapsedSec = 0;
		this.minigameRound = 255;
		this.minigameRaceStarted = false;
		this.minigameRisingSquare = MINIGAME_NO_RISING_SQUARE;
		this.minigameTimerSec = RESTORE_KEYS_COUNTDOWN_DURATION;
		this.finalSpireHoldSec = -1;
		this.resetWorms();
		this.resetMinigameSpires();
		this.resetRestoreSpires();

		// Ensure all 16 squares (12 outer + 4 inner quadrants restored during Worm Hunt) and 4 inner collectors are solid & powered
		this.poweredSquaresMask = ALL_SQUARES_POWERED_MASK;
		for (let s = 0; s < TOTAL_GRID_SQUARES; s++) {
			this.arena.setSquareBuildingsActive(BUILDING_FOOTPRINTS, s, true);
			if (s < OUTER_SQUARE_COUNT) {
				this.arena.rasterizeShortWalls(SHORT_WALL_CELLS, true, s);
			}
		}
		this.arena.rasterizePowerCollectors(true);
		this.arena.removeSecondTierWalls();
		this.arena.clearObstacles();
		this.arena.rasterizeSwitches(false);
		this.arena.clearMinigameSpires();
		this.clearAllTrailsAndRewindHistory();

		// Keep players parked in place (nudging only if crashed/blocked) during the restore cinematic;
		// they unpark in place as soon as RESTORE_SWITCHES_ACTIVE begins.
		const occupiedCells = new Set<number>();
		for (const p of this.players.values()) {
			p.minigameSlot = -1;
			p.finishedMinigame = false;
			if (p.state === VEHICLE_STATE.SPECTATING) continue;
			this.parkPlayerSafelyInPlace(p, occupiedCells);
		}

		this.assignKeysForActivePlayers();
		this.ensureRestoreSpiresForAssignedKeys();

		const allSnapshots: PlayerSnapshot[] = [];
		for (const p of this.players.values()) {
			allSnapshots.push(p.toSnapshot(this.arena));
		}
		this.broadcast({
			type: 'minigame_round_start',
			serverTick: this.serverTick,
			round: 255,
			players: allSnapshots,
			...this.getReactorSyncState()
		});
	}

	private isSummaryEligibleHuman(player: ServerPlayer): boolean {
		return !player.isBot;
	}

	private getSummaryRequiredHumanIds(): number[] {
		const ids: number[] = [];
		for (const p of this.players.values()) {
			if (this.isSummaryEligibleHuman(p)) {
				ids.push(p.playerId);
			}
		}
		ids.sort((a, b) => a - b);
		return ids;
	}

	private snapshotDepartedPlayerStats(player: ServerPlayer): void {
		const hasActivity =
			player.score > 0 ||
			player.chargesCollected > 0 ||
			player.coloredSpiresCaptured > 0 ||
			player.centerSpiresCaptured > 0 ||
			player.wormSpiresCaptured > 0 ||
			player.crashes > 0;
		if (!hasActivity) return;

		const existingIdx = player.clientId
			? this.departedCycleStats.findIndex(
					(d) => d.key === `left_${player.clientId}` || (!d.isBot && d.name === player.name && player.clientId.length > 0 && d.key.includes(player.clientId))
				)
			: -1;
		const entry: SessionSummaryPlayerStats = {
			key: player.clientId ? `left_${player.clientId}` : `left_${this.departedStatsSeq++}`,
			playerId: 0,
			name: player.name,
			color: player.color,
			vehicle: player.vehicle,
			playStyle: player.playStyle,
			isBot: player.isBot,
			status: 'left',
			ready: false,
			points: player.score,
			bestSpireTimeSec: player.bestSpireTimeSec,
			bestSpireSector: player.bestSpireSector,
			sessionTimeSec: Number(player.cycleActiveTimeSec.toFixed(1)),
			chargesCollected: player.chargesCollected,
			coloredSpiresCaptured: player.coloredSpiresCaptured,
			firstPlaceFinishes: player.firstPlaceFinishes,
			centerSpiresCaptured: player.centerSpiresCaptured,
			wormSpiresCaptured: player.wormSpiresCaptured,
			crashes: player.crashes,
			rewinds: player.rewinds,
			leaderboardRank: null,
			isNewHighScore: false
		};
		if (existingIdx >= 0) {
			const prev = this.departedCycleStats[existingIdx];
			entry.points = Math.max(prev.points, entry.points);
			entry.sessionTimeSec = Number((prev.sessionTimeSec + entry.sessionTimeSec).toFixed(1));
			entry.chargesCollected += prev.chargesCollected;
			entry.coloredSpiresCaptured += prev.coloredSpiresCaptured;
			entry.firstPlaceFinishes += prev.firstPlaceFinishes;
			entry.centerSpiresCaptured += prev.centerSpiresCaptured;
			entry.wormSpiresCaptured += prev.wormSpiresCaptured;
			entry.crashes += prev.crashes;
			entry.rewinds += prev.rewinds;
			if (
				prev.bestSpireTimeSec !== null &&
				(entry.bestSpireTimeSec === null || prev.bestSpireTimeSec < entry.bestSpireTimeSec)
			) {
				entry.bestSpireTimeSec = prev.bestSpireTimeSec;
				entry.bestSpireSector = prev.bestSpireSector;
			}
			this.departedCycleStats[existingIdx] = entry;
		} else {
			this.departedCycleStats.push(entry);
		}
		if (player.bestRecordedInCycle > 0) {
			this.departedRecordedKeys.add(entry.key);
		}
	}

	public enterSessionSummary(): void {
		// Scores are recorded only when vehicles park just prior to final city restore;
		// compute Top-10 ranks strictly for players who recorded a score in this cycle.
		const currentTop10 = this.host.getLeaderboardTop10();
		const projected: {
			tagKey: string;
			clientId: string;
			name: string;
			score: number;
			timestamp: number;
		}[] = currentTop10.map((e, idx) => ({
			tagKey: `prev_${idx}`,
			clientId: e.clientId || '',
			name: e.name,
			score: Math.floor(e.score),
			timestamp: e.timestamp
		}));

		const now = Date.now();
		let seqTs = now;
		for (const p of this.players.values()) {
			if (!p.isBot && p.bestRecordedInCycle > 0) {
				const cleanScore = Math.floor(p.bestRecordedInCycle);
				const displayName = formatLeaderboardDisplayName(p.name, p.playStyle).toUpperCase();
				const tagKey = `p_${p.playerId}`;
				const matchedIdx = projected.findIndex(
					(e) =>
						e.tagKey.startsWith('prev_') &&
						e.clientId === (p.clientId || '') &&
						e.score === cleanScore
				);
				if (matchedIdx >= 0) {
					projected[matchedIdx].tagKey = tagKey;
					projected[matchedIdx].name = displayName;
				} else {
					projected.push({
						tagKey,
						clientId: p.clientId || '',
						name: displayName,
						score: cleanScore,
						timestamp: seqTs++
					});
				}
			}
		}

		projected.sort((a, b) => b.score - a.score || a.timestamp - b.timestamp);
		const top10Projected = projected.slice(0, 10);

		const requiredHumanIds = this.getSummaryRequiredHumanIds();
		const rows: SessionSummaryPlayerStats[] = [];
		const connectedClientIds = new Set<string>();

		for (const p of this.players.values()) {
			if (p.clientId) connectedClientIds.add(p.clientId);
			let leaderboardRank: number | null = null;
			let isNewHighScore = false;
			if (!p.isBot && p.bestRecordedInCycle > 0) {
				const idx = top10Projected.findIndex((e) => e.tagKey === `p_${p.playerId}`);
				if (idx >= 0) {
					leaderboardRank = idx + 1;
					isNewHighScore = p.recordedNewHighInCycle;
				}
			}
			rows.push({
				key: `p_${p.playerId}`,
				playerId: p.playerId,
				name: p.name,
				color: p.color,
				vehicle: p.vehicle,
				playStyle: p.playStyle,
				isBot: p.isBot,
				status: p.state === VEHICLE_STATE.SPECTATING ? 'spectating' : 'active',
				ready: false,
				points: Math.floor(p.score),
				bestSpireTimeSec: p.bestSpireTimeSec,
				bestSpireSector: p.bestSpireSector,
				sessionTimeSec: Number(p.cycleActiveTimeSec.toFixed(1)),
				chargesCollected: p.chargesCollected,
				coloredSpiresCaptured: p.coloredSpiresCaptured,
				firstPlaceFinishes: p.firstPlaceFinishes,
				centerSpiresCaptured: p.centerSpiresCaptured,
				wormSpiresCaptured: p.wormSpiresCaptured,
				crashes: p.crashes,
				rewinds: p.rewinds,
				leaderboardRank,
				isNewHighScore
			});
		}

		for (let i = 0; i < this.departedCycleStats.length; i++) {
			const dep = this.departedCycleStats[i];
			let leaderboardRank: number | null = null;
			if (!dep.isBot && dep.points > 0 && this.departedRecordedKeys.has(dep.key)) {
				const displayName = formatLeaderboardDisplayName(dep.name, dep.playStyle).toUpperCase();
				const idx = top10Projected.findIndex(
					(e) => e.tagKey.startsWith('prev_') && e.name === displayName && e.score === Math.floor(dep.points)
				);
				if (idx >= 0) {
					leaderboardRank = idx + 1;
				}
			}
			rows.push({
				...dep,
				key: `left_${i}`, // the original key contains the player's secret clientId
				points: Math.floor(dep.points),
				leaderboardRank,
				isNewHighScore: leaderboardRank !== null
			});
		}

		rows.sort((a, b) => {
			if (b.points !== a.points) return b.points - a.points;
			const aTotalSpires = a.coloredSpiresCaptured + a.centerSpiresCaptured + a.wormSpiresCaptured;
			const bTotalSpires = b.coloredSpiresCaptured + b.centerSpiresCaptured + b.wormSpiresCaptured;
			if (bTotalSpires !== aTotalSpires) {
				return bTotalSpires - aTotalSpires;
			}
			const aBest = a.bestSpireTimeSec ?? Infinity;
			const bBest = b.bestSpireTimeSec ?? Infinity;
			if (aBest !== bBest) return aBest - bBest;
			return a.name.localeCompare(b.name);
		});

		const summary: SessionSummaryPayload = {
			cycleDurationSec: Number(this.cycleElapsedSec.toFixed(1)),
			totalWaitSec: SESSION_SUMMARY_DURATION,
			remainingSec: SESSION_SUMMARY_DURATION,
			requiredHumanIds,
			readyPlayerIds: [],
			players: rows
		};
		this.lastSessionSummary = summary;

		// Auto-advance immediately when 0 connected human players exist (e.g. bot-only / headless tests)
		if (requiredHumanIds.length === 0) {
			this.completeCityRestoreCycle();
			return;
		}

		this.reactorPhase = REACTOR_PHASE.SESSION_SUMMARY;
		this.collapseElapsedSec = 0;
		this.cinematicElapsedSec = 0;
		this.minigameRound = 255;
		this.minigameRaceStarted = false;
		this.minigameRisingSquare = MINIGAME_NO_RISING_SQUARE;
		this.minigameTimerSec = SESSION_SUMMARY_DURATION;
		this.poweredSquaresMask = ALL_SQUARES_POWERED_MASK;
		this.activeSessionSummary = summary;
		this.summaryAckPlayerIds.clear();

		// Clear trails and freeze/park all vehicles cleanly on the restored city grid
		this.arena.clearAllTrails();
		this.arena.clearMinigameSpires();
		this.tickHistoryIndices.clear();
		for (const p of this.players.values()) {
			this.parkFinishedPlayer(p, { clearArenaTrails: false, markFinished: false });
			if (!p.isBot) {
				p.lastInputTime = now;
			}
		}

		this.broadcast({
			type: 'session_summary',
			serverTick: this.serverTick,
			summary: this.activeSessionSummary,
			leaderboard: toPublicLeaderboard(this.host.getLeaderboardTop10()),
			...this.getReactorSyncState()
		});
	}

	private syncSummaryReadyState(broadcastUpdate: boolean): boolean {
		if (this.reactorPhase !== REACTOR_PHASE.SESSION_SUMMARY || !this.activeSessionSummary) {
			return false;
		}
		const requiredHumanIds = this.getSummaryRequiredHumanIds();
		const readyPlayerIds: number[] = [];
		for (let i = 0; i < requiredHumanIds.length; i++) {
			const pid = requiredHumanIds[i];
			if (this.summaryAckPlayerIds.has(pid)) {
				readyPlayerIds.push(pid);
			}
		}
		this.activeSessionSummary.requiredHumanIds = requiredHumanIds;
		this.activeSessionSummary.readyPlayerIds = readyPlayerIds;
		this.activeSessionSummary.remainingSec = Math.max(
			0,
			Number((SESSION_SUMMARY_DURATION - this.collapseElapsedSec).toFixed(1))
		);
		for (let i = 0; i < this.activeSessionSummary.players.length; i++) {
			const row = this.activeSessionSummary.players[i];
			if (row.playerId > 0) {
				row.ready = this.summaryAckPlayerIds.has(row.playerId);
			}
		}

		if (requiredHumanIds.length === 0 || readyPlayerIds.length >= requiredHumanIds.length) {
			this.completeCityRestoreCycle();
			return true;
		}

		if (broadcastUpdate) {
			this.broadcast({
				type: 'session_summary_ready',
				requiredHumanIds,
				readyPlayerIds,
				remainingSec: this.activeSessionSummary.remainingSec,
				players: this.activeSessionSummary.players
			});
		}
		return false;
	}

	public handleSummaryAck(playerId: number): void {
		if (this.reactorPhase !== REACTOR_PHASE.SESSION_SUMMARY || !this.activeSessionSummary) return;
		const player = this.players.get(playerId);
		if (!player || !this.isSummaryEligibleHuman(player)) return;
		player.lastInputTime = Date.now();
		if (this.summaryAckPlayerIds.has(playerId)) return;
		this.summaryAckPlayerIds.add(playerId);
		this.syncSummaryReadyState(true);
	}

	private completeCityRestoreCycle(): void {
		// 1. Restore full city arena cleanly in ELEVATED state
		this.resetArenaState();
		this.arena.clearAllTrails();
		this.tickHistoryIndices.clear();

		// 3. Reset points & cycle stats to 0, fresh runIds, and respawn active players at Center Reactor
		const now = Date.now();
		for (const p of this.players.values()) {
			p.score = 0;
			p.resetRunId();
			p.resetCycleStats();
			p.minigameSlot = -1;
			p.finishedMinigame = false;
			p.lastPickupTime = 0;
			p.pickupStreak = 0;
			p.derezTime = 0.0;
			p.resetRewindState(false);
			p.history.clear();
			p.jumpedTrailsThisLeap.clear();
			p.lastUnderpassKey = '';
			p.trailSegments = [];
			p.jumps = [];
			if (p.state !== VEHICLE_STATE.SPECTATING) {
				p.state = VEHICLE_STATE.DEREZ;
			}
			p.lastInputTime = now;
		}
		for (const p of this.players.values()) {
			if (p.state === VEHICLE_STATE.SPECTATING) continue;
			if (p.isBot) {
				this.botAI.resetBot(p.playerId);
			}
			const activePositions = this.getActiveVehiclePositions(p.playerId);
			const spawn = findSafeSpawn(this.arena, activePositions, 26);
			p.spawnAt(this.arena, spawn.worldX, spawn.worldZ, spawn.dir);
		}

		const allSnapshots: PlayerSnapshot[] = [];
		for (const p of this.players.values()) {
			allSnapshots.push(p.toSnapshot(this.arena));
		}
		this.broadcast({
			type: 'session_reset',
			reason: 'cycle_complete',
			matchId: this.matchId,
			roomCode: this.rules.roomCode,
			mode: this.rules.mode,
			serverTick: this.serverTick,
			timeScale: this.timeScale,
			lockedColors: this.getLockedColorsMap(),
			players: allSnapshots,
			collectedPickups: this.getCollectedPickupIds(),
			collectedObstaclePickups: this.getCollectedObstaclePickupIds(),
			...this.getReactorSyncState(),
			sessionSummary: this.reactorPhase === REACTOR_PHASE.SESSION_SUMMARY ? this.activeSessionSummary : undefined,
			leaderboard: toPublicLeaderboard(this.host.getLeaderboardTop10())
		});
	}

	private tryActivateSwitch(
		player: ServerPlayer,
		gx: number,
		gz: number,
		currentSpeed: number,
		parkDist?: number
	): void {
		if (!isSwitchPhase(this.reactorPhase) || !this.arena.hasSwitch(gx, gz)) return;
		const swIdx = this.switchIndexByCell[gz * GRID_SIZE + gx];
		if (swIdx < 0) return;
		const placements = getSwitchPlacementsForPhase(this.reactorPhase);
		if (placements[swIdx].gx !== gx || placements[swIdx].gz !== gz) return;
		const key = this.switchKeys[swIdx];
		// Vehicle Key can ONLY be picked up by the matching color vehicle/owner (and in restore phase only after all 4 center spires)
		if (!key || key.ownerId !== player.playerId || key.color !== player.color || key.collected) {
			return;
		}
		if (this.reactorPhase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE && !isRestoreKeyUnlocked(key)) {
			return;
		}
		let remainingUncollected = 0;
		for (let i = 0; i < 4; i++) {
			const sk = this.switchKeys[i];
			if (sk.ownerId > 0 && !sk.collected) {
				remainingUncollected++;
			}
		}
		key.collected = true;
		this.syncCollectedSwitchMask();
		this.arena.clearSwitch(gx, gz);
		const orderIdx = Math.min(SWITCH_ORDER_LABELS.length - 1, Math.max(0, this.keysCollectedInPhase));
		this.keysCollectedInPhase++;
		const prizeIdx = Math.min(
			SWITCH_ORDER_POINTS.length - 1,
			Math.max(0, SWITCH_ORDER_POINTS.length - remainingUncollected)
		);
		const basePoints = SWITCH_ORDER_POINTS[prizeIdx];
		const orderLabel = SWITCH_ORDER_LABELS[orderIdx];
		const points = Math.max(1, calculateSpeedPoints(basePoints, currentSpeed));
		const desc = `${player.name} unlocked ${orderLabel}`;
		this.awardPoints(player, points, desc, 1, true);

		// Final restore key collection: immediately clear this player's trails, park in place
		// (ground or mid-air) while waiting for any remaining players to finish, and record to leaderboard.
		if (this.reactorPhase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE) {
			this.parkFinishedPlayer(player, {
				keepPoseAnchor: true,
				snapCell: { gx, gz, dist: parkDist }
			});
			this.recordPlayerRunScore(player);
		}

		this.checkKeyPhaseCompletion();
	}

	private resetArenaState(): void {
		this.arena.matrix.fill(0);
		this.arena.enableCylindricalWrap();
		this.arena.secondTierActive = false;
		this.arena.rasterizeBuildings(BUILDING_FOOTPRINTS);
		this.arena.rasterizeShortWalls(SHORT_WALL_CELLS, true);
		this.arena.rasterizePowerCollectors(true);
		this.arena.rasterizePowerTower();
		this.arena.rasterizeSecondTier();
		this.arena.rasterizeSpeedpads(SPEEDPAD_CORRIDORS);
		this.arena.rasterizeObstacles(OBSTACLE_PLACEMENTS);
		this.arena.rasterizePickups(PICKUP_PLACEMENTS);
		this.clearObstaclePickups();
		this.collectedSpireIds.clear();
		this.collectedSpireBitmask.fill(0);
		this.availableSpiresList.length = 0;
		for (let i = 0; i < PICKUP_PLACEMENTS.length; i++) {
			this.availableSpiresList.push(PICKUP_PLACEMENTS[i]);
		}
		this.reactorPhase = REACTOR_PHASE.ELEVATED;
		this.poweredSquaresMask = ALL_SQUARES_POWERED_MASK;
		this.minigameRound = 255;
		this.minigameTimerSec = 0;
		this.minigameRaceElapsedSec = 0;
		this.minigameRaceStarted = false;
		this.minigameRisingSquare = MINIGAME_NO_RISING_SQUARE;
		this.resetSwitchKeys();
		this.resetWorms();
		this.resetMinigameSpires();
		this.resetRestoreSpires();
		this.cinematicElapsedSec = 0;
		this.collapseElapsedSec = 0;
		this.nextCollapseIdx = 0;
		this.powerDownObstaclesCleared = false;
		this.restoreReverseIdx = -1;
		this.finalSpireHoldSec = -1;
		this.cycleElapsedSec = 0;
		this.departedCycleStats = [];
		this.departedRecordedKeys.clear();
		this.activeSessionSummary = null;
		this.summaryAckPlayerIds.clear();
	}

	private stepBuildingRestoration(elapsedSec: number): void {
		while (this.restoreReverseIdx >= 0) {
			const entry = BUILDING_COLLAPSE_BY_END[this.restoreReverseIdx];
			const restoreStart = Math.max(0.0, BUILDING_COLLAPSE_TOTAL_DURATION - entry.endTime);
			if (elapsedSec < restoreStart) break;
			this.arena.setBuildingFootprint(BUILDING_FOOTPRINTS[entry.buildingIndex], true);
			this.restoreReverseIdx--;
		}
	}

	private finishRemainingBuildingRestoration(): void {
		while (this.restoreReverseIdx >= 0) {
			const entry = BUILDING_COLLAPSE_BY_END[this.restoreReverseIdx];
			this.arena.setBuildingFootprint(BUILDING_FOOTPRINTS[entry.buildingIndex], true);
			this.restoreReverseIdx--;
		}
	}

	private relocateVehiclesFromCells(blockingMask: number): void {
		for (const p of this.players.values()) {
			if (p.state !== VEHICLE_STATE.DRIVING || p.gridState.collided) continue;
			if ((this.arena.getFlags(p.gridState.gx, p.gridState.gz) & blockingMask) === 0) continue;
			this.arena.clearVehicleTrails(p.playerId);
			const activePositions = this.getActiveVehiclePositions(p.playerId);
			const spawn = findSafeSpawn(this.arena, activePositions, 18);
			if (p.finishedMinigame) {
				p.parkAt(this.arena, spawn.worldX, spawn.worldZ, spawn.dir);
			} else {
				p.spawnAt(this.arena, spawn.worldX, spawn.worldZ, spawn.dir);
				p.beginDriving(this.arena);
			}
		}
	}

	private clearAllTrailsAndRewindHistory(): void {
		this.arena.clearAllTrails();
		this.tickHistoryIndices.clear();
		for (const p of this.players.values()) {
			p.history.clear();
			p.resetRewindState(false);
			p.jumpedTrailsThisLeap.clear();
			p.lastUnderpassKey = '';
			p.gridState.clearActiveTrail();
			p.trailTailDist = p.gridState.odometer;
			if (p.state === VEHICLE_STATE.DRIVING && !p.gridState.collided) {
				const gs = p.gridState;
				const wx = gs.getWorldX(this.arena);
				const wz = gs.getWorldZ(this.arena);
				p.trailSegments = [
					{
						startX: wx,
						startZ: wz,
						endX: wx,
						endZ: wz,
						dir: gs.cardinalDir,
						startTurn: 0,
						endTurn: 0
					}
				];
				p.jumps =
					gs.airborne && gs.jumpLaunchDist >= 0.0
						? [Number(gs.jumpLaunchDist.toFixed(4))]
						: [];
				if (!p.finishedMinigame) {
					const fromAirborne = gs.airborne && gs.jumpStep > 1;
					const toAirborne = gs.airborne && gs.jumpStep < JUMP_LANDING_INTERVAL;
					if (gs.segmentClaimed) {
						const dx = dirDeltaX(gs.cardinalDir);
						const dz = dirDeltaZ(gs.cardinalDir);
						const nextGX = gs.gx + dx;
						let nextGZ = gs.gz + dz;
						if (this.arena.cylindricalWrap) {
							const span = this.arena.size - 1;
							if (nextGZ < 0) nextGZ += span;
							else if (nextGZ >= this.arena.size) nextGZ -= span;
						}
						if (this.arena.inBounds(gs.gx, gs.gz)) {
							if (fromAirborne) this.arena.setAirVehicleId(gs.gx, gs.gz, p.playerId);
							else this.arena.setGroundVehicleId(gs.gx, gs.gz, p.playerId);
						}
						if (this.arena.inBounds(nextGX, nextGZ)) {
							if (toAirborne) this.arena.setAirVehicleId(nextGX, nextGZ, p.playerId);
							else if (!gs.airborne) this.arena.setGroundVehicleId(nextGX, nextGZ, p.playerId);
						}
						if (fromAirborne !== toAirborne) {
							this.arena.setSegmentRamp(gs.gx, gs.gz, fromAirborne, nextGX, nextGZ, toAirborne);
						} else {
							this.arena.setSegmentLevelEdge(gs.gx, gs.gz, nextGX, nextGZ, fromAirborne);
						}
						gs.activeTrail.push({
							fromGX: gs.gx,
							fromGZ: gs.gz,
							fromAirborne,
							toGX: nextGX,
							toGZ: nextGZ,
							toAirborne,
							startDist: Math.max(0.0, gs.odometer - gs.segmentProgress * this.arena.spacing)
						});
					} else if (this.arena.inBounds(gs.gx, gs.gz)) {
						if (gs.airborne) this.arena.setAirVehicleId(gs.gx, gs.gz, p.playerId);
						else this.arena.setGroundVehicleId(gs.gx, gs.gz, p.playerId);
					}
				}
			} else {
				p.trailSegments = [];
				p.jumps = [];
			}
		}
	}

	public handleMenuState(playerId: number, open: boolean, chatOpen = false): void {
		const player = this.players.get(playerId);
		if (!player) return;
		player.menuOpen = Boolean(open);
		player.chatOpen = Boolean(chatOpen);
	}

	constructor(
		matchId: string,
		rules: SessionRules,
		autoStartTimer = true,
		host?: SessionHostCallbacks,
		initialRoomConfig?: RoomInitialConfig
	) {
		this.host = host ?? this.createDefaultSessionHost();
		this.matchId = matchId;
		this.rules = rules;
		this.initialBotsConfig = initialRoomConfig ? sanitizePersistedBots(initialRoomConfig.bots) : null;
		this.arena = new GridArena();
		for (let i = 0; i < OBSTACLE_PLACEMENTS.length; i++) {
			const obs = OBSTACLE_PLACEMENTS[i];
			this.obstacleIndexByCell[obs.gz * GRID_SIZE + obs.gx] = i;
		}
		for (let i = 0; i < PICKUP_PLACEMENTS.length; i++) {
			const s = PICKUP_PLACEMENTS[i];
			this.spireIdByCell[s.gz * GRID_SIZE + s.gx] = s.id;
		}
		for (const list of [SWITCH_PLACEMENTS, RESTORE_SWITCH_PLACEMENTS]) {
			for (let i = 0; i < list.length; i++) {
				const sw = list[i];
				this.switchIndexByCell[sw.gz * GRID_SIZE + sw.gx] = sw.id;
			}
		}
		this.resetArenaState();
		this.lastTickTime = Date.now();
		if (autoStartTimer) {
			this.timer = setInterval(() => this.tick(), TICK_INTERVAL_MS);
		}
	}

	public getCollectedPickupIds(): number[] {
		return Array.from(this.collectedSpireIds);
	}

	public getCollectedObstaclePickupIds(): number[] {
		return Array.from(this.collectedObstaclePickupIds);
	}

	public isObstaclePickupIndexActive(idx: number): boolean {
		if (idx < 0 || (this.collectedObstacleBitmask[idx >> 3] & (1 << (idx & 7))) !== 0) {
			return false;
		}
		return this.reactorPhase === REACTOR_PHASE.ELEVATED;
	}

	public isObstaclePickupActive(gx: number, gz: number): boolean {
		if (!this.arena.inBounds(gx, gz)) {
			return false;
		}
		const idx = this.obstacleIndexByCell[gz * GRID_SIZE + gx];
		return this.isObstaclePickupIndexActive(idx);
	}

	public getMaxSlots(): number {
		return MAX_PLAYERS_PER_MATCH;
	}

	public allocatePlayerSlot(): number {
		const maxSlots = this.getMaxSlots();
		for (let id = 1; id <= maxSlots; id++) {
			if (!this.players.has(id)) {
				return id;
			}
		}
		return -1;
	}

	public isColorClaimed(colorHex: number, ignorePlayerId = -1): boolean {
		for (const p of this.players.values()) {
			if (p.playerId !== ignorePlayerId && p.color === colorHex) {
				return true;
			}
		}
		return false;
	}

	public assignUniqueColor(preferredColor: number, ignorePlayerId = -1): number {
		if (
			AVAILABLE_COLORS.includes(preferredColor) &&
			!this.isColorClaimed(preferredColor, ignorePlayerId)
		) {
			return preferredColor;
		}
		for (let i = 0; i < AVAILABLE_COLORS.length; i++) {
			const c = AVAILABLE_COLORS[i];
			if (!this.isColorClaimed(c, ignorePlayerId)) {
				return c;
			}
		}
		return AVAILABLE_COLORS[0];
	}

	public assignRandomUniqueColor(ignorePlayerId = -1): number {
		const available = AVAILABLE_COLORS.filter((c) => !this.isColorClaimed(c, ignorePlayerId));
		if (available.length > 0) {
			return available[Math.floor(Math.random() * available.length)];
		}
		return AVAILABLE_COLORS[Math.floor(Math.random() * AVAILABLE_COLORS.length)];
	}

	public getLockedColorsMap(): Record<number, string> {
		const map: Record<number, string> = {};
		for (const p of this.players.values()) {
			map[p.color] = p.name;
		}
		return map;
	}

	public getActiveVehiclePositions(excludePlayerId = -1): any[] {
		const list: any[] = [];
		for (const p of this.players.values()) {
			if (
				p.playerId !== excludePlayerId &&
				p.state !== VEHICLE_STATE.DEREZ &&
				p.state !== VEHICLE_STATE.SPECTATING
			) {
				list.push({
					x: p.gridState.getWorldX(this.arena),
					z: p.gridState.getWorldZ(this.arena)
				});
			}
		}
		return list;
	}

	public awardPoints(
		player: ServerPlayer,
		points: number,
		description: string,
		streakTier = 1,
		broadcastToast = false
	): void {
		if (points <= 0) return;
		player.score += points;
		this.broadcast({
			type: 'point_award',
			playerId: player.playerId,
			name: player.name,
			points,
			description,
			totalScore: player.score,
			streakTier,
			broadcastToast
		});
	}

	private recordPickupCollection(
		player: ServerPlayer,
		currentSpeed: number,
		baseDescription: string,
		basePoints = PICKUP_POINTS
	): void {
		const now = Date.now();
		if (player.lastPickupTime > 0 && now - player.lastPickupTime <= 4000) {
			player.pickupStreak++;
		} else {
			player.pickupStreak = 1;
		}
		player.lastPickupTime = now;
		const multiplier = Math.min(5, player.pickupStreak);
		const streakTier = Math.min(5, player.pickupStreak);
		const basePts = Math.max(1, calculateSpeedPoints(basePoints, currentSpeed));
		const finalPts = basePts * multiplier;
		const desc = player.pickupStreak > 1 ? `${baseDescription} (${player.pickupStreak}X STREAK)` : baseDescription;
		this.awardPoints(player, finalPts, desc, streakTier);
	}

	public addPlayer(
		ws: WebSocketLike | null,
		name: string,
		preferredColor: number,
		vehicle: string,
		_legacySpeed: VehicleSpeedTier = DEFAULT_SPEED_TIER, // ignored: speed tier is fixed per vehicle
		clientId = '',
		playStyle: PlayStyleWire = 'manual',
		connId = 0,
		remoteIp = '127.0.0.1',
		startSpectating = true
	): ServerPlayer | null {
		const slotId = this.allocatePlayerSlot();
		if (slotId < 1) return null;

		const assignedColor = this.assignUniqueColor(preferredColor, slotId);
		const safeName = sanitizePlayerName(name, slotId);
		const safeVehicle = (vehicle || 'PROTOTYPE').toUpperCase();

		const isRestoringSavedBots =
			!this.initialBotsApplied &&
			this.initialBotsConfig !== null &&
			this.players.size === 0;
		let effectiveStartSpectating = startSpectating;
		if (isRestoringSavedBots && this.initialBotsConfig!.length === 0) {
			effectiveStartSpectating = false;
		}
		this.initialBotsApplied = true;

		const player = new ServerPlayer(
			slotId,
			ws,
			safeName,
			assignedColor,
			safeVehicle,
			getVehicleSpeedTier(safeVehicle),
			clientId,
			playStyle,
			connId
		);
		player.ip = ws?.remoteAddress || remoteIp || '127.0.0.1';
		player.joinTime = Date.now();
		const spawnedBots: ServerPlayer[] = [];
		if (effectiveStartSpectating) {
			player.state = VEHICLE_STATE.SPECTATING;
			player.materializeFraction = 0.0;
			this.players.set(slotId, player);
			this.syncPlayerList();
			let hasSpectatableOther = false;
			for (const other of this.players.values()) {
				if (other.playerId !== slotId && other.state !== VEHICLE_STATE.SPECTATING) {
					hasSpectatableOther = true;
					break;
				}
			}
			if (!hasSpectatableOther) {
				if (isRestoringSavedBots && this.initialBotsConfig && this.initialBotsConfig.length > 0) {
					for (const cfg of this.initialBotsConfig) {
						const bot = this.addBot(false, false, cfg.vehicle, cfg.name, cfg.color);
						if (bot) spawnedBots.push(bot);
					}
				} else {
					const defaultBot = this.addBot(false, false);
					if (defaultBot) spawnedBots.push(defaultBot);
				}
			}
		} else {
			const activePositions = this.getActiveVehiclePositions(slotId);
			const spawn = findSafeSpawn(this.arena, activePositions, 26);
			player.spawnAt(this.arena, spawn.worldX, spawn.worldZ, spawn.dir);
			this.players.set(slotId, player);
			this.syncPlayerList();
			this.syncMidPhasePlayerKeyAdd(player);
			this.assignMidRoundMinigameSlot(player);
			if (isRestoringSavedBots && this.initialBotsConfig && this.initialBotsConfig.length > 0) {
				for (const cfg of this.initialBotsConfig) {
					const bot = this.addBot(false, false, cfg.vehicle, cfg.name, cfg.color);
					if (bot) spawnedBots.push(bot);
				}
			}
		}

		// Send `match_joined` to the joining player with full snapshot of all players in this session
		const allSnapshots: PlayerSnapshot[] = [];
		for (const p of this.players.values()) {
			allSnapshots.push(p.toSnapshot(this.arena));
		}

		// If a human joins mid-SESSION_SUMMARY, include them in requiredHumanIds before sending match_joined
		if (this.reactorPhase === REACTOR_PHASE.SESSION_SUMMARY && this.activeSessionSummary && !player.isBot) {
			this.activeSessionSummary.requiredHumanIds = this.getSummaryRequiredHumanIds();
		}

		this.sendTo(player, {
			type: 'match_joined',
			matchId: this.matchId,
			roomCode: this.rules.roomCode,
			mode: this.rules.mode,
			isRoomOwner: this.isOwner(player),
			serverTick: this.serverTick,
			timeScale: this.timeScale,
			playerId: player.playerId,
			assignedColor: player.color,
			name: player.name,
			vehicle: player.vehicle,
			playStyle: player.playStyle,
			lockedColors: this.getLockedColorsMap(),
			players: allSnapshots,
			collectedPickups: this.getCollectedPickupIds(),
			collectedObstaclePickups: this.getCollectedObstaclePickupIds(),
			...this.getReactorSyncState(),
			sessionSummary: this.reactorPhase === REACTOR_PHASE.SESSION_SUMMARY ? this.activeSessionSummary : undefined,
			leaderboard: toPublicLeaderboard(this.host.getLeaderboardTop10())
		});

		// Broadcast `player_joined` to all other players in this match
		this.broadcastExcept(player.playerId, {
			type: 'player_joined',
			serverTick: this.serverTick,
			player: player.toSnapshot(this.arena),
			lockedColors: this.getLockedColorsMap(),
			switchKeys: this.getSwitchKeysCopy(),
			restoreSpires: this.getRestoreSpiresCopy()
		});

		// If auto-bots were created during hydration/spectate and other human spectators were already present, notify them
		for (const spawnedBot of spawnedBots) {
			const botJoinMsg = {
				type: 'player_joined',
				serverTick: this.serverTick,
				player: spawnedBot.toSnapshot(this.arena),
				lockedColors: this.getLockedColorsMap(),
				switchKeys: this.getSwitchKeysCopy(),
				restoreSpires: this.getRestoreSpiresCopy()
			};
			for (const other of this.players.values()) {
				if (other.playerId !== player.playerId && other.playerId !== spawnedBot.playerId && !other.isBot) {
					this.sendTo(other, botJoinMsg);
				}
			}
		}

		this.emitMetaChanged();
		if (this.reactorPhase === REACTOR_PHASE.SESSION_SUMMARY && this.activeSessionSummary && !player.isBot) {
			this.syncSummaryReadyState(true);
		}
		return player;
	}

	public hasHumanPlayers(): boolean {
		for (const p of this.players.values()) {
			if (!p.isBot) {
				return true;
			}
		}
		return false;
	}

	public addBot(
		randomAppearance = false,
		broadcastJoin = true,
		specificVehicle?: string,
		specificName?: string,
		specificColor?: number
	): ServerPlayer | null {
		if (this.players.size >= this.getMaxSlots()) return null;
		const slotId = this.allocatePlayerSlot();
		if (slotId < 1) return null;

		let assignedColor: number;
		if (typeof specificColor === 'number' && AVAILABLE_COLORS.includes(specificColor)) {
			assignedColor = this.assignUniqueColor(specificColor, slotId);
		} else if (randomAppearance) {
			assignedColor = this.assignRandomUniqueColor(slotId);
		} else {
			assignedColor = this.assignUniqueColor(AVAILABLE_COLORS[slotId - 1] ?? AVAILABLE_COLORS[0], slotId);
		}

		const botVehicle = specificVehicle || 'PROTOTYPE';

		const existingNames = new Set<string>();
		for (const p of this.players.values()) {
			existingNames.add(p.name.toUpperCase());
		}

		let botName = '';
		const requestedTrimmed = typeof specificName === 'string' ? specificName.trim() : '';
		if (requestedTrimmed) {
			const cleanRequested = sanitizePlayerName(requestedTrimmed, slotId);
			if (!existingNames.has(cleanRequested.toUpperCase())) {
				botName = cleanRequested;
			}
		}
		if (!botName) {
			botName = `CPU ${slotId}`;
			for (let n = 1; n <= 8; n++) {
				const candidate = `CPU ${n}`;
				if (!existingNames.has(candidate)) {
					botName = candidate;
					break;
				}
			}
		}

		const botSpeedTier: VehicleSpeedTier = getVehicleSpeedTier(botVehicle);

		const bot = new ServerPlayer(
			slotId,
			null,
			botName,
			assignedColor,
			botVehicle,
			botSpeedTier,
			`bot_${this.matchId}_${slotId}`,
			'manual',
			0
		);
		bot.isBot = true;
		bot.gridState.guardianMode = false;

		const activePositions = this.getActiveVehiclePositions(slotId);
		const spawn = findSafeSpawn(this.arena, activePositions, 26);
		bot.spawnAt(this.arena, spawn.worldX, spawn.worldZ, spawn.dir);

		this.players.set(slotId, bot);
		this.syncPlayerList();
		this.botAI.resetBot(slotId);
		this.syncMidPhasePlayerKeyAdd(bot);
		this.assignMidRoundMinigameSlot(bot);
		this.emitMetaChanged();

		let botCount = 0;
		for (const p of this.players.values()) {
			if (p.isBot) botCount++;
		}
		console.log(
			`[BOT ADD] P${bot.playerId} (${bot.name}) ${this.matchId} vehicle=${bot.vehicle} speed=${bot.speedTier} total_bots=${botCount}`
		);

		if (broadcastJoin) {
			this.broadcast({
				type: 'player_joined',
				serverTick: this.serverTick,
				player: bot.toSnapshot(this.arena),
				lockedColors: this.getLockedColorsMap(),
				switchKeys: this.getSwitchKeysCopy(),
				restoreSpires: this.getRestoreSpiresCopy()
			});
		}

		return bot;
	}

	public areAllPickupsCleared(): boolean {
		return (
			this.reactorPhase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE &&
			this.restoreSpires.length > 0 &&
			this.restoreSpires.every((s) => s.collected)
		);
	}

	public removeBot(targetBotNameOut?: { name: string }): boolean {
		let targetBot: ServerPlayer | null = null;
		for (const p of this.players.values()) {
			if (p.isBot && (!targetBot || p.playerId > targetBot.playerId)) {
				targetBot = p;
			}
		}
		if (!targetBot) return false;
		if (targetBotNameOut) {
			targetBotNameOut.name = targetBot.name;
		}
		const targetBotId = targetBot.playerId;
		const targetBotName = targetBot.name;
		this.botAI.removeBot(targetBotId);
		this.removePlayer(targetBotId, 'bot_removed');
		let remainingBots = 0;
		for (const p of this.players.values()) {
			if (p.isBot) remainingBots++;
		}
		console.log(
			`[BOT REMOVE] P${targetBotId} (${targetBotName}) ${this.matchId} remaining_bots=${remainingBots}`
		);
		return true;
	}

	public recordPlayerRunScore(player: ServerPlayer): boolean {
		if (player.isBot || player.score <= 0) return false;
		const displayName = formatLeaderboardDisplayName(player.name, player.playStyle);
		const prevTop10 = this.host.getLeaderboardTop10();
		const cleanScore = Math.floor(player.score);
		const qualifiesTop10 =
			prevTop10.length < 10 || cleanScore >= Math.floor(prevTop10[prevTop10.length - 1].score);
		const updated = this.host.recordScore(
			player.clientId,
			displayName,
			player.score,
			player.runId,
			player.playStyle
		);
		player.bestRecordedInCycle = Math.max(player.bestRecordedInCycle, cleanScore);
		if (updated || qualifiesTop10) {
			player.recordedNewHighInCycle = true;
		}
		if (updated) {
			this.broadcast({
				type: 'leaderboard_update',
				leaderboard: toPublicLeaderboard(this.host.getLeaderboardTop10())
			});
		}
		return updated;
	}

	public removePlayer(playerId: number, reason: string = 'disconnect'): boolean {
		const player = this.players.get(playerId);
		if (!player) return false;

		if (this.reactorPhase !== REACTOR_PHASE.SESSION_SUMMARY) {
			this.snapshotDepartedPlayerStats(player);
		} else if (this.activeSessionSummary) {
			for (let i = 0; i < this.activeSessionSummary.players.length; i++) {
				const row = this.activeSessionSummary.players[i];
				if (row.playerId === playerId) {
					row.playerId = 0;
					row.status = 'left';
					row.ready = false;
				}
			}
			this.summaryAckPlayerIds.delete(playerId);
		}

		if (!player.isBot) {
			const durationSec = Math.max(0, Math.round((Date.now() - player.joinTime) / 1000));
			console.log(
				`[PLAYER LEAVE] P${player.playerId} (${player.name}) ${this.matchId} duration=${durationSec}s score=${player.score} streak=${player.pickupStreak} reason=${reason}`
			);
		}

		this.botAI.removeBot(playerId);
		this.arena.clearVehicleTrails(playerId);
		this.players.delete(playerId);
		this.syncPlayerList();
		this.removePlayerKey(playerId);
		this.removePlayerFromMinigame(playerId);
		this.emitMetaChanged();

		this.broadcast({
			type: 'player_left',
			playerId,
			lockedColors: this.getLockedColorsMap(),
			...this.getReactorSyncState()
		});

		if (this.reactorPhase === REACTOR_PHASE.SESSION_SUMMARY) {
			this.syncSummaryReadyState(true);
		}
		return true;
	}

	public recordPlayerInput(playerId: number): void {
		const player = this.players.get(playerId);
		if (player) {
			player.lastInputTime = Date.now();
		}
	}

	public handleInput(playerId: number, msg: any): void {
		const player = this.players.get(playerId);
		if (!player) return;
		player.lastInputTime = Date.now();

		if (typeof msg.seq === 'number') {
			player.lastSeq = msg.seq;
		}

		if (
			this.isCinematicFrozen() ||
			this.reactorPhase === REACTOR_PHASE.MINIGAME_OUTRO_POWERUP ||
			(this.reactorPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE && this.wormOutroElapsedSec >= 0) ||
			this.reactorPhase === REACTOR_PHASE.RESTORING_CITY ||
			this.reactorPhase === REACTOR_PHASE.SESSION_SUMMARY
		) {
			return;
		}
		if (player.finishedMinigame) {
			return;
		}

		const isParkedPreLaunch =
			this.reactorPhase === REACTOR_PHASE.MINIGAME_ACTIVE && !this.minigameRaceStarted;

		// If materializing and player pressed Space to skip materialization (disabled during mini-game pre-launch hold)
		if (player.state === VEHICLE_STATE.MATERIALIZING && (msg.skipMaterialize || msg.jump)) {
			if (!isParkedPreLaunch) {
				player.beginDriving(this.arena);
			}
			return;
		}

		if (typeof msg.slowdown === 'boolean') {
			player.gridState.slowdown = msg.slowdown;
			if (!msg.slowdown) {
				player.rewindKeyMustRelease = false;
			}
		}
		if (typeof msg.speedup === 'boolean') {
			player.gridState.speedup = msg.speedup;
		}

		if (player.state !== VEHICLE_STATE.DRIVING || player.seekerCinematicElapsedSec >= 0) {
			return;
		}

		const targetDir =
			typeof msg.targetDir === 'number' && msg.targetDir >= 0 && msg.targetDir <= 3
				? (msg.targetDir as CARDINAL_DIR)
				: null;
		const req: DriveRequest = {
			turnDir: typeof msg.turnDir === 'number' ? msg.turnDir : 0,
			targetDir,
			jump: isParkedPreLaunch ? false : Boolean(msg.jump),
			strafe: isParkedPreLaunch ? false : Boolean(msg.strafe),
			slowdown: typeof msg.slowdown === 'boolean' ? msg.slowdown : undefined,
			speedup: typeof msg.speedup === 'boolean' ? msg.speedup : undefined
		};

		player.gridState.handleRequest(req);
	}

	private toServerEvent(playerId: number, ev: GridIntersectionEvent): ServerVehicleEvent {
		return {
			playerId,
			tick: this.serverTick,
			gx: ev.gx,
			gz: ev.gz,
			worldX: Number(ev.worldX.toFixed(3)),
			worldZ: Number(ev.worldZ.toFixed(3)),
			dist: Number(ev.dist.toFixed(4)),
			landed: ev.landed,
			turnDir: ev.turnDir,
			strafeDir: ev.strafeDir || 0,
			newCardinalDir: ev.newCardinalDir,
			jumped: ev.jumped,
			collided: ev.collided,
			wrapped: ev.wrapped || undefined,
			collisionReason: ev.collisionReason
		};
	}

	public handleRespawn(playerId: number, targetName?: string): void {
		const requester = this.players.get(playerId);
		if (!requester) return;

		let targetPlayer = requester;
		if (typeof targetName === 'string' && targetName.trim().length > 0) {
			const cleanTarget = targetName.trim().toLowerCase();
			let found: ServerPlayer | null = null;
			for (const p of this.players.values()) {
				const pClean = p.name.replace(/\s*\[(GUARDIAN|AUTO JUMP)\]/gi, '').trim().toLowerCase();
				if (pClean === cleanTarget || p.name.trim().toLowerCase() === cleanTarget) {
					found = p;
					break;
				}
			}
			if (!found) {
				this.sendTo(requester, {
					type: 'chat',
					playerId: 0,
					name: 'SYSTEM',
					color: 0xff4444,
					text: 'Respawn: Name not found'
				});
				return;
			}
			targetPlayer = found;
		}

		// Freeze normal crash/driving respawns during reactor cinematics, outro power-ups, and parked
		// pre-launch countdowns, while still allowing a spectating player to rejoin.
		const isSpectating = targetPlayer.state === VEHICLE_STATE.SPECTATING;
		if (
			this.reactorPhase === REACTOR_PHASE.SESSION_SUMMARY ||
			this.reactorPhase === REACTOR_PHASE.RESTORING_CITY
		) {
			return;
		}
		const isParkedHold =
			this.reactorPhase === REACTOR_PHASE.MINIGAME_OUTRO_POWERUP ||
			(this.reactorPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE && this.wormOutroElapsedSec >= 0) ||
			(this.reactorPhase === REACTOR_PHASE.MINIGAME_ACTIVE && !this.minigameRaceStarted);
		if ((this.isCinematicFrozen() || isParkedHold || targetPlayer.finishedMinigame) && !isSpectating) {
			return;
		}

		// Ignore respawn requests during the first 250 ms after crashing
		if (targetPlayer.state === VEHICLE_STATE.DEREZ && targetPlayer.derezTime < RESPAWN_COOLDOWN_TIME) {
			return;
		}

		// Only allow respawn if target player is in a crashed state, a bot, transitioning from spectate, or velocity is 0 m/s
		const isCrashed = targetPlayer.state === VEHICLE_STATE.DEREZ;
		const isStopped = targetPlayer.state === VEHICLE_STATE.DRIVING && targetPlayer.gridState.speed <= 0.001;
		if (!isCrashed && !isSpectating && !isStopped) {
			this.sendTo(requester, {
				type: 'chat',
				playerId: 0,
				name: 'SYSTEM',
				color: 0xff4444,
				text: 'Cannot respawn: Player is driving'
			});
			return;
		}

		if (targetPlayer.isBot) {
			this.botAI.resetBot(targetPlayer.playerId);
		}

		// Clear this player's trails before selecting a safe spawn so their own previous trails
		// do not block central-arena spawn candidates and force a fallback spawn.
		this.arena.clearVehicleTrails(targetPlayer.playerId);

		if (
			(this.reactorPhase === REACTOR_PHASE.MINIGAME_ACTIVE ||
				this.reactorPhase === REACTOR_PHASE.MINIGAME_INTRO_CINEMATIC) &&
			this.minigameRound < MINIGAME_ROUND_COUNT
		) {
			const spec = PERIMETER_MINIGAMES[this.minigameRound];
			if (isSpectating) {
				this.assignMidRoundMinigameSlot(targetPlayer, true);
				if ((targetPlayer.state as VEHICLE_STATE) === VEHICLE_STATE.SPECTATING) {
					const activePositions = this.getActiveVehiclePositions(targetPlayer.playerId);
					const spawn = findSafeSpawn(this.arena, activePositions, 20);
					if (!this.minigameRaceStarted) {
						targetPlayer.parkAt(this.arena, spawn.worldX, spawn.worldZ, spawn.dir);
					} else {
						targetPlayer.spawnAt(this.arena, spawn.worldX, spawn.worldZ, spawn.dir);
					}
				}
			} else if (
				this.reactorPhase === REACTOR_PHASE.MINIGAME_ACTIVE &&
				targetPlayer.minigameSlot >= 0 &&
				targetPlayer.minigameSlot < 4 &&
				!targetPlayer.finishedMinigame
			) {
				const playerSpire = this.minigameSpires[targetPlayer.minigameSlot];
				const stageIdx = playerSpire && playerSpire.stage < SPIRES_PER_MINIGAME ? playerSpire.stage : 0;
				const stageSq = spec.spireSquares[stageIdx];
				const sp = OUTER_SQUARE_LAYOUTS[stageSq]?.spawns[targetPlayer.minigameSlot] ?? spec.spawns[targetPlayer.minigameSlot];
				targetPlayer.spawnAtMinigame(
					this.arena,
					sp.worldX,
					sp.worldZ,
					sp.dir as CARDINAL_DIR,
					this.minigameRaceStarted && targetPlayer.isBot,
					this.minigameRaceStarted ? 0.8 : 0.0
				);
			} else {
				const activePositions = this.getActiveVehiclePositions(targetPlayer.playerId);
				const spawn = findSafeSpawn(this.arena, activePositions, 20);
				targetPlayer.spawnAt(this.arena, spawn.worldX, spawn.worldZ, spawn.dir);
			}
		} else {
			const activePositions = this.getActiveVehiclePositions(targetPlayer.playerId);
			const spawn = findSafeSpawn(this.arena, activePositions, 26);
			targetPlayer.spawnAt(this.arena, spawn.worldX, spawn.worldZ, spawn.dir);
			if (isSpectating) {
				this.syncMidPhasePlayerKeyAdd(targetPlayer);
			}
		}

		this.broadcast({
			type: 'player_respawned',
			serverTick: this.serverTick,
			player: targetPlayer.toSnapshot(this.arena),
			collectedPickups: this.getCollectedPickupIds(),
			collectedObstaclePickups: this.getCollectedObstaclePickupIds(),
			lockedColors: this.getLockedColorsMap(),
			...this.getReactorSyncState()
		});
	}

	private isOwner(player: ServerPlayer): boolean {
		return this.rules.isOwner(player.clientId);
	}

	private canManageCpus(player: ServerPlayer): boolean {
		return this.rules.cpusManagedBy === 'anyone' || this.isOwner(player);
	}

	/** Verifies that `player` may run a session command, and tells them why if not. */
	private requireSessionCommand(player: ServerPlayer, cmdLabel: string): boolean {
		if (!this.rules.commandsEnabled) {
			this.sendTo(player, {
				type: 'chat',
				playerId: 0,
				name: 'SYSTEM',
				color: 0xff4444,
				text: `/${cmdLabel} is only available in private sessions.`
			});
			return false;
		}
		if (!this.isOwner(player)) {
			this.sendTo(player, {
				type: 'chat',
				playerId: 0,
				name: 'SYSTEM',
				color: 0xff4444,
				text: `Only the room owner can use /${cmdLabel}.`
			});
			return false;
		}
		return true;
	}

	/**
	 * Resets the session as if newly created: resets all player scores to 0 with fresh runIds,
	 * clears all trails, restores all pickups, resets session timers/settings, and respawns all players.
	 */
	public handleResetSession(playerId?: number): void {
		const requester = playerId !== undefined ? this.players.get(playerId) : undefined;
		if (playerId !== undefined && !requester) return;
		if (requester && !this.requireSessionCommand(requester, 'reset')) return;

		// 1. Reset session-level simulation state to new-session defaults
		const now = Date.now();
		this.serverTick = 0;
		this.lastTickTime = now;
		this.accumulatorMs = 0;
		this.timeScale = 1.0;
		this.startTime = now;
		this.tickEvents.length = 0;
		this.tickHistoryIndices.clear();

		// 3. Reset full arena state (buildings, tower, second tier, speedpads, border walls, pickups, reactor)
		this.resetArenaState();

		// 4. Reset per-player scores, runIds, and run histories before choosing spawns
		for (const p of this.players.values()) {
			p.score = 0;
			p.resetRunId();
			p.resetCycleStats();
			p.minigameSlot = -1;
			p.finishedMinigame = false;
			p.joinTime = now;
			p.lastInputTime = now;
			p.lastPickupTime = 0;
			p.pickupStreak = 0;
			p.derezTime = 0.0;
			p.resetRewindState(false);
			p.history.clear();
			p.jumpedTrailsThisLeap.clear();
			p.lastUnderpassKey = '';
			p.trailSegments = [];
			p.jumps = [];
			p.state = VEHICLE_STATE.DEREZ;
		}

		// 5. Respawn all active players (and bots) with safe separation
		for (const p of this.players.values()) {
			if (p.isBot) {
				this.botAI.resetBot(p.playerId);
			}
			const activePositions = this.getActiveVehiclePositions(p.playerId);
			const spawn = findSafeSpawn(this.arena, activePositions, 26);
			p.spawnAt(this.arena, spawn.worldX, spawn.worldZ, spawn.dir);
		}

		// 6. Broadcast atomic session_reset snapshot + system chat notification
		const allSnapshots: PlayerSnapshot[] = [];
		for (const p of this.players.values()) {
			allSnapshots.push(p.toSnapshot(this.arena));
		}
		const senderName = requester ? requester.name : 'SYSTEM';
		console.log(`[SESSION RESET] ${this.matchId} reset by ${senderName} (players=${this.players.size})`);

		this.broadcast({
			type: 'session_reset',
			matchId: this.matchId,
			roomCode: this.rules.roomCode,
			mode: this.rules.mode,
			serverTick: this.serverTick,
			timeScale: this.timeScale,
			lockedColors: this.getLockedColorsMap(),
			players: allSnapshots,
			collectedPickups: this.getCollectedPickupIds(),
			collectedObstaclePickups: this.getCollectedObstaclePickupIds(),
			...this.getReactorSyncState(),
			sessionSummary: this.reactorPhase === REACTOR_PHASE.SESSION_SUMMARY ? this.activeSessionSummary : undefined,
			leaderboard: toPublicLeaderboard(this.host.getLeaderboardTop10())
		});

		this.broadcast({
			type: 'chat',
			playerId: 0,
			name: 'SYSTEM',
			color: 0x00ffcc,
			text: `${senderName} reset the session.`
		});
	}

	public handleSetSpectate(playerId: number, spectating: boolean): void {
		if (this.reactorPhase === REACTOR_PHASE.SESSION_SUMMARY) return;
		const player = this.players.get(playerId);
		if (!player || player.isBot) return;

		if (spectating) {
			if (player.state === VEHICLE_STATE.SPECTATING) return;
			this.arena.clearVehicleTrails(playerId);
			player.state = VEHICLE_STATE.SPECTATING;
			player.materializeFraction = 0.0;
			player.derezTime = 0.0;
			player.resetRewindState(false);
			player.lastPickupTime = 0;
			player.pickupStreak = 0;
			player.history.clear();
			player.gridState.clearActiveTrail();
			player.trailSegments = [];
			player.trailTailDist = 0.0;
			player.jumps = [];
			player.jumpedTrailsThisLeap.clear();
			player.gridState.speed = 0.0;
			player.gridState.turnQueue = [];
			player.gridState.pendingJump = false;
			this.removePlayerKey(playerId);
			this.removePlayerFromMinigame(playerId);
			player.minigameSlot = -1;
			player.finishedMinigame = false;

			this.broadcast({
				type: 'player_respawned',
				serverTick: this.serverTick,
				player: player.toSnapshot(this.arena),
				collectedPickups: this.getCollectedPickupIds(),
				collectedObstaclePickups: this.getCollectedObstaclePickupIds(),
				...this.getReactorSyncState()
			});
		} else {
			if (player.state === VEHICLE_STATE.SPECTATING) {
				this.handleRespawn(playerId);
			}
		}
	}

	public handleRewind(playerId: number, seconds = 3.0): void {
		if (
			this.isCinematicFrozen() ||
			this.reactorPhase === REACTOR_PHASE.MINIGAME_OUTRO_POWERUP ||
			(this.reactorPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE && this.wormOutroElapsedSec >= 0) ||
			this.reactorPhase === REACTOR_PHASE.RESTORING_CITY ||
			this.reactorPhase === REACTOR_PHASE.SESSION_SUMMARY
		) {
			return;
		}
		const player = this.players.get(playerId);
		if (!player || player.finishedMinigame) return;

		// Ignore rewind requests during the first 250 ms after crashing
		if (player.state === VEHICLE_STATE.DEREZ && player.derezTime < RESPAWN_COOLDOWN_TIME) {
			return;
		}

		// Allow rewind during DRIVING or DEREZ states
		if (player.state !== VEHICLE_STATE.DRIVING && player.state !== VEHICLE_STATE.DEREZ) {
			return;
		}

		// Allow rewind for any positive duration (clamped to available run history)
		if (typeof seconds !== 'number' || isNaN(seconds) || seconds <= 0) {
			return;
		}

		const pHistory = player.history;
		if (pHistory.length === 0) {
			if (player.state === VEHICLE_STATE.DEREZ) {
				this.handleRespawn(playerId);
			} else {
				this.sendTo(player, {
					type: 'chat',
					playerId: 0,
					name: 'SYSTEM',
					color: 0xffaa00,
					text: 'No collision-free driving history found to rewind to.'
				});
			}
			return;
		}

		const ticksBack = Math.max(1, Math.round(seconds * TICK_RATE_HZ));
		// Target index in player's own driving history: go back ticksBack driving frames
		const targetIndex = Math.max(0, pHistory.length - ticksBack);

		// Helper to check if another active player currently occupies intersection (gx, gz)
		const isOccupiedByOther = (gx: number, gz: number): boolean => {
			for (const other of this.players.values()) {
				if (
					other.playerId !== playerId &&
					other.state !== VEHICLE_STATE.DEREZ &&
					other.state !== VEHICLE_STATE.SPECTATING &&
					other.gridState.gx === gx &&
					other.gridState.gz === gz
				) {
					return true;
				}
			}
			return false;
		};

		const isFrameSafe = (idx: number, checkNextSegment: boolean): boolean => {
			const gx = pHistory.getGx(idx);
			const gz = pHistory.getGz(idx);
			const airborne = pHistory.getAirborne(idx);
			if (this.arena.evaluateCollision(gx, gz, airborne, playerId, playerId) !== 'None') {
				return false;
			}
			if (isOccupiedByOther(gx, gz)) {
				return false;
			}
			if (checkNextSegment) {
				const dir = pHistory.getCardinalDir(idx);
				const nextGX = gx + dirDeltaX(dir);
				const nextGZ = gz + dirDeltaZ(dir);
				if (this.arena.evaluateCollision(nextGX, nextGZ, airborne, playerId, playerId) !== 'None') {
					return false;
				}
				const jumpStep = pHistory.getJumpStep(idx);
				const fromAir = airborne && jumpStep > 1;
				const toAir = airborne && jumpStep < JUMP_LANDING_INTERVAL;
				if (
					fromAir !== toAir &&
					this.arena.evaluateRampCollision(gx, gz, fromAir, nextGX, nextGZ, toAir, playerId) !== 0
				) {
					return false;
				}
				if (isOccupiedByOther(nextGX, nextGZ)) {
					return false;
				}
			}
			return true;
		};

		// Find the best collision-free driving frame: search backward (further from crash) first, then forward
		let bestIndex = -1;
		for (let i = targetIndex; i >= 0; i--) {
			if (isFrameSafe(i, true)) {
				bestIndex = i;
				break;
			}
		}
		if (bestIndex === -1) {
			for (let i = targetIndex + 1; i < pHistory.length; i++) {
				if (isFrameSafe(i, true)) {
					bestIndex = i;
					break;
				}
			}
		}
		// Fallback if all frames failed look-ahead check due to other players' trails
		if (bestIndex === -1) {
			for (let i = targetIndex; i >= 0; i--) {
				if (isFrameSafe(i, false)) {
					bestIndex = i;
					break;
				}
			}
		}
		if (bestIndex === -1) {
			for (let i = targetIndex + 1; i < pHistory.length; i++) {
				if (isFrameSafe(i, false)) {
					bestIndex = i;
					break;
				}
			}
		}

		if (bestIndex === -1) {
			if (player.state === VEHICLE_STATE.DEREZ) {
				this.handleRespawn(playerId);
			} else {
				this.sendTo(player, {
					type: 'chat',
					playerId: 0,
					name: 'SYSTEM',
					color: 0xffaa00,
					text: 'No collision-free driving history found to rewind to.'
				});
			}
			return;
		}

		// Unified rewind execution for both Private and Public sessions:
		// 1. Incrementally unclaim segments back to `bestIndex` and restore player state
		this.unwindPlayerHistory(player, bestIndex);

		// 2. Truncate aborted future history for this player so subsequent rewinds
		//    always continue cleanly from bestIndex without any dead tail slots
		pHistory.length = bestIndex;

		// 3. Reset realtime rewind state and require key release if slowdown is held
		player.resetRewindState(player.gridState.slowdown);
		player.rewinds++;

		// 4. Keep current running serverTick and broadcast rewound player snapshot
		this.broadcast({
			type: 'player_rewound',
			serverTick: this.serverTick,
			player: player.toSnapshot(this.arena),
			collectedPickups: this.getCollectedPickupIds(),
			collectedObstaclePickups: this.getCollectedObstaclePickupIds(),
			...this.getReactorSyncState()
		});
	}

	private unwindPlayerHistory(
		player: ServerPlayer,
		targetIndex: number,
		fromIndex = player.history.length - 1
	): void {
		player.history.unwindRange(fromIndex, targetIndex, (fromGX, fromGZ, fromAirborne, toGX, toGZ, toAirborne) => {
			player.gridState.unclaimActiveSegment(this.arena, fromGX, fromGZ, fromAirborne, toGX, toGZ, toAirborne);
		});
		player.history.restoreInto(targetIndex, player, this.arena);
		if (player.gridState.odometer < player.trailTailDist) {
			player.trailTailDist = player.gridState.odometer;
			if (player.gridState.activeTrail.length === 0) {
				player.trailHistoryStartDist = player.gridState.odometer;
			}
		}
	}

	private startRewind(player: ServerPlayer): void {
		if (player.history.length === 0) return;
		player.rewindCursor = player.history.length - 1;
		this.unwindPlayerHistory(player, player.rewindCursor);
		player.rewindTargetDist = player.gridState.odometer;
		player.rewindKeepLength = player.rewindCursor + 1;
		player.state = VEHICLE_STATE.REWINDING;
		player.rewinds++;
		player.rewindActive = true;
		player.rewindKeyMustRelease = false;
		player.gridState.collided = false;
		player.gridState.collidedAtGX = -1;
		player.gridState.collidedAtGZ = -1;
		player.gridState.collisionReason = 'None';
		player.gridState.collidedWithVehicleId = 0;
		player.gridState.speed =
			player.rewindTargetDist > player.history.getOdometer(0) ? player.gridState.maxSpeed : 0.0;
		player.derezTime = 0.0;
		player.lastPickupTime = 0;
		player.pickupStreak = 0;
		player.updateCurrentTrailEnd(this.arena);
	}

	private clearCollisionForRewind(player: ServerPlayer): void {
		player.state = VEHICLE_STATE.REWINDING;
		player.gridState.collided = false;
		player.gridState.collidedAtGX = -1;
		player.gridState.collidedAtGZ = -1;
		player.gridState.collisionReason = 'None';
		player.gridState.collidedWithVehicleId = 0;
		player.updateCurrentTrailEnd(this.arena);
	}

	private stepRewind(player: ServerPlayer, dt: number): void {
		if (!player.gridState.slowdown || player.history.length === 0 || player.rewindCursor < 0) {
			this.stopRewind(player);
			return;
		}

		const pHistory = player.history;
		const minDist = pHistory.getOdometer(0);
		player.rewindTargetDist = Math.max(minDist, player.rewindTargetDist - player.gridState.maxSpeed * dt);
		const targetDist = player.rewindTargetDist;

		// Hold paused at the oldest retained history entry while the rewind key remains held.
		if (targetDist <= minDist) {
			player.rewindTargetDist = minDist;
			if (player.rewindCursor > 0) {
				this.unwindPlayerHistory(player, 0, player.rewindCursor);
				player.rewindCursor = 0;
			} else {
				pHistory.restoreInto(0, player, this.arena);
			}
			player.rewindKeepLength = 1;
			player.gridState.speed = 0.0;
			this.clearCollisionForRewind(player);
			return;
		}

		let c = Math.min(player.rewindCursor, pHistory.length - 2);
		while (c > 0 && pHistory.getOdometer(c) > targetDist) {
			c--;
		}

		if (c < 0 || targetDist >= pHistory.getOdometer(c + 1)) {
			const idx = Math.min(player.rewindCursor, pHistory.length - 1);
			pHistory.restoreInto(idx, player, this.arena);
			player.rewindKeepLength = idx + 1;
			player.gridState.speed = player.gridState.maxSpeed;
			this.clearCollisionForRewind(player);
			return;
		}

		const d0 = pHistory.getOdometer(c);
		const d1 = pHistory.getOdometer(c + 1);
		const segProg0 = pHistory.getSegmentProgress(c);
		const segProg1 = pHistory.getSegmentProgress(c + 1);
		const sameSeg =
			pHistory.getGx(c) === pHistory.getGx(c + 1) &&
			pHistory.getGz(c) === pHistory.getGz(c + 1) &&
			pHistory.getCardinalDir(c) === pHistory.getCardinalDir(c + 1) &&
			pHistory.getAirborne(c) === pHistory.getAirborne(c + 1) &&
			pHistory.getJumpStep(c) === pHistory.getJumpStep(c + 1);
		const dCross = sameSeg ? d0 : d0 + (1.0 - segProg0) * this.arena.spacing;

		// Keep history[c] intact while targetDist stays on the segment claimed/entered during tick c.
		const unwindTo = sameSeg ? (pHistory.getSegmentClaimed(c) ? c : c + 1) : targetDist < dCross ? c : c + 1;
		if (unwindTo < player.rewindCursor) {
			this.unwindPlayerHistory(player, unwindTo, player.rewindCursor);
			player.rewindCursor = unwindTo;
		} else {
			pHistory.restoreInto(unwindTo, player, this.arena);
		}

		// Record c + 1 so stopRewind discards future entry c + 1 even when c stays intact.
		player.rewindKeepLength = c + 1;
		player.gridState.odometer = targetDist;
		if (player.gridState.odometer < player.trailTailDist) {
			player.trailTailDist = player.gridState.odometer;
			if (player.gridState.activeTrail.length === 0) {
				player.trailHistoryStartDist = player.gridState.odometer;
			}
		}
		if (sameSeg) {
			const span = d1 - d0;
			const alpha = span > 1e-6 ? Math.max(0.0, Math.min(1.0, (targetDist - d0) / span)) : 0.0;
			player.gridState.segmentProgress = segProg0 + (segProg1 - segProg0) * alpha;
		} else if (targetDist < dCross) {
			player.gridState.segmentProgress = Math.max(
				0.0,
				Math.min(1.0, segProg0 + (targetDist - d0) / this.arena.spacing)
			);
		} else {
			player.gridState.segmentProgress = Math.max(
				0.0,
				Math.min(1.0, (targetDist - dCross) / this.arena.spacing)
			);
		}
		player.gridState.speed = player.gridState.maxSpeed;
		this.clearCollisionForRewind(player);
	}

	private stopRewind(player: ServerPlayer): void {
		const keepLen = player.rewindKeepLength;
		player.state = VEHICLE_STATE.DRIVING;
		player.resetRewindState(player.gridState.slowdown);
		player.gridState.collided = false;
		player.gridState.collidedAtGX = -1;
		player.gridState.collidedAtGZ = -1;
		player.gridState.collisionReason = 'None';
		player.gridState.collidedWithVehicleId = 0;
		player.gridState.speed = 0.0;
		player.derezTime = 0.0;
		if (keepLen >= 1 && keepLen <= player.history.length) {
			player.history.length = keepLen;
		}
	}

	public handleTimeScale(playerId: number, scale: number): void {
		const requester = this.players.get(playerId);
		if (!requester) return;
		if (!this.requireSessionCommand(requester, 'time')) return;
		if (typeof scale !== 'number' || isNaN(scale) || scale < 0 || scale > 4.0) {
			return;
		}
		this.timeScale = scale;
		this.lastTickTime = Date.now();
		if (scale === 0) {
			this.accumulatorMs = 0;
		}
		console.log(`[SERVER TIME_SCALE] Match ${this.matchId} set to ${this.timeScale.toFixed(2)}x by P${playerId}`);

		this.broadcast({
			type: 'time_scale',
			serverTick: this.serverTick,
			timeScale: this.timeScale
		});

		const player = this.players.get(playerId);
		const senderName = player ? player.name : 'SYSTEM';
		this.broadcast({
			type: 'chat',
			playerId: 0,
			name: 'SYSTEM',
			color: 0xffffff,
			text:
				this.timeScale === 0
					? `${senderName} froze simulation time (0.00x)`
					: `${senderName} set simulation time scale to ${this.timeScale.toFixed(2)}x`
		});
	}

	public handleAddBot(
		playerId: number,
		configOrVehicle?: {
			name?: string;
			vehicle?: string;
			color?: number;
		} | string
	): boolean {
		const player = this.players.get(playerId);
		if (player && !this.canManageCpus(player)) {
			this.sendTo(player, {
				type: 'chat',
				playerId: 0,
				name: 'SYSTEM',
				color: 0xff4444,
				text: 'Only the room owner can add CPUs.'
			});
			return false;
		}

		if (this.players.size >= this.getMaxSlots()) {
			if (player) {
				this.sendTo(player, {
					type: 'chat',
					playerId: 0,
					name: 'SYSTEM',
					color: 0xff4444,
					text: `Cannot add CPU. Session is full (maximum ${this.getMaxSlots()} players).`
				});
			}
			return false;
		}

		let requestedName: string | undefined;
		let requestedVehicle: string | undefined;
		let requestedColor: number | undefined;

		if (typeof configOrVehicle === 'string') {
			requestedVehicle = configOrVehicle;
		} else if (configOrVehicle) {
			requestedName = configOrVehicle.name;
			requestedVehicle = configOrVehicle.vehicle;
			requestedColor = configOrVehicle.color;
		}

		let vehicle = requestedVehicle;
		if (vehicle) {
			const upper = vehicle.toUpperCase();
			if (
				upper === 'PROTOTYPE' ||
				upper === 'SPECTRUM' ||
				upper === 'INTERCEPTOR' ||
				upper === 'HYPERDRONE' ||
				upper === 'HOLOCYCLE' ||
				upper === 'ROVER'
			) {
				vehicle = upper;
			} else {
				vehicle = undefined;
			}
		}
		if (!vehicle) {
			vehicle = 'PROTOTYPE';
		}

		const bot = this.addBot(
			typeof requestedColor !== 'number',
			true,
			vehicle,
			requestedName,
			requestedColor
		);
		if (!bot) {
			if (player) {
				this.sendTo(player, {
					type: 'chat',
					playerId: 0,
					name: 'SYSTEM',
					color: 0xff4444,
					text: 'Cannot add CPU. Session is full or no spawn points available.'
				});
			}
			return false;
		}

		const vehicleDisplay = bot.vehicle.charAt(0).toUpperCase() + bot.vehicle.slice(1).toLowerCase();
		this.broadcast({
			type: 'chat',
			playerId: 0,
			name: 'SYSTEM',
			color: 0x00ffcc,
			text: `Added CPU: ${bot.name} (${vehicleDisplay}).`,
			timestamp: Date.now()
		});
		this.emitBotsChanged();
		return true;
	}

	private emitBotsChanged(): void {
		if (!this.host.onRoomBotsChanged) return;
		const bots: PersistedBotConfig[] = [];
		for (const p of this.players.values()) {
			if (!p.isBot) continue;
			bots.push({
				name: p.name,
				vehicle: p.vehicle,
				color: p.color,
				speedTier: p.speedTier
			});
		}
		this.host.onRoomBotsChanged(bots);
	}

	public handleRemoveBot(playerId: number): boolean {
		const player = this.players.get(playerId);
		if (player && !this.canManageCpus(player)) {
			this.sendTo(player, {
				type: 'chat',
				playerId: 0,
				name: 'SYSTEM',
				color: 0xff4444,
				text: 'Only the room owner can remove CPUs.'
			});
			return false;
		}

		const removedOut = { name: '' };
		const ok = this.removeBot(removedOut);
		if (!ok) {
			if (player) {
				this.sendTo(player, {
					type: 'chat',
					playerId: 0,
					name: 'SYSTEM',
					color: 0xff4444,
					text: 'Cannot remove CPU. No CPUs in the session.'
				});
			}
			return false;
		}

		this.broadcast({
			type: 'chat',
			playerId: 0,
			name: 'SYSTEM',
			color: 0x00ffcc,
			text: `Removed CPU: ${removedOut.name || 'CPU'}.`,
			timestamp: Date.now()
		});
		this.emitBotsChanged();
		return true;
	}

	public handleSetPlayStyle(playerId: number, playStyle: PlayStyleWire): void {
		const player = this.players.get(playerId);
		if (!player) return;
		if (playStyle !== 'manual' && playStyle !== 'autojump' && playStyle !== 'guardian') return;
		player.playStyle = playStyle;
		player.gridState.playStyle = playStyle;
	}

	public handleUpdateProfile(playerId: number, msg: any): void {
		const player = this.players.get(playerId);
		if (!player) return;

		if (typeof msg.name === 'string') {
			const oldName = player.name;
			const newName = sanitizePlayerName(msg.name, player.playerId);
			if (newName !== oldName) {
				player.name = newName;
				if (!player.isBot) {
					console.log(`[PLAYER RENAME] P${player.playerId} ${this.matchId} old="${oldName}" new="${newName}"`);
				}
			}
		}
		if (typeof msg.vehicle === 'string' && msg.vehicle.trim().length > 0) {
			player.vehicle = msg.vehicle.trim().toUpperCase();
			// Speed tier is fixed per vehicle: switching vehicles switches speed tier.
			const fixedTier = getVehicleSpeedTier(player.vehicle);
			player.speedTier = fixedTier;
			player.gridState.setSpeedTier(fixedTier);
		}
		let colorRejected = false;
		if (typeof msg.color === 'number' && AVAILABLE_COLORS.includes(msg.color)) {
			if (!this.isColorClaimed(msg.color, player.playerId)) {
				player.color = msg.color;
				this.syncMidPhasePlayerColor(player);
			} else {
				colorRejected = true;
			}
		}

		if (colorRejected) {
			this.sendTo(player, {
				type: 'color_rejected',
				assignedColor: player.color,
				lockedColors: this.getLockedColorsMap()
			});
		}

		this.broadcast({
			type: 'player_updated',
			playerId: player.playerId,
			name: player.name,
			color: player.color,
			vehicle: player.vehicle,
			lockedColors: this.getLockedColorsMap(),
			switchKeys: this.getSwitchKeysCopy(),
			restoreSpires: this.getRestoreSpiresCopy()
		});

		if (player.name && player.runId) {
			const displayName = formatLeaderboardDisplayName(player.name, player.playStyle);
			this.host.updateLeaderboardName(player.clientId, displayName, player.runId);
		}
	}

	public handleChat(playerId: number, msg: any): void {
		const player = this.players.get(playerId);
		if (!player || typeof msg.text !== 'string') return;
		const trimmed = msg.text.trim().slice(0, 140);
		if (!trimmed) return;

		// Action commands start with '/' and are executed rather than broadcast
		if (trimmed.startsWith('/')) {
			this.handleActionCommand(player, trimmed);
			return;
		}

		this.broadcast({
			type: 'chat',
			playerId: player.playerId,
			name: player.name,
			color: player.color,
			text: trimmed,
			timestamp: Date.now()
		});
	}

	private handleActionCommand(player: ServerPlayer, text: string): void {
		const match = text.slice(1).match(/^(\S+)(?:\s+(.*))?$/);
		if (!match) return;
		const cmd = match[1].toLowerCase();
		const args = match[2] ? match[2].trim() : '';

		if (cmd === 'time') {
			if (!this.requireSessionCommand(player, 'time')) return;
			let scale = 1.0;
			if (args) {
				const numMatch = args.match(/^([0-9]+(?:\.[0-9]+)?)/);
				if (numMatch) {
					scale = parseFloat(numMatch[1]);
				} else {
					this.sendTo(player, {
						type: 'chat',
						playerId: 0,
						name: 'SYSTEM',
						color: 0xff4444,
						text: 'Usage: /time <0 to 4.0>'
					});
					return;
				}
			} else {
				this.sendTo(player, {
					type: 'chat',
					playerId: 0,
					name: 'SYSTEM',
					color: 0xff4444,
					text: 'Usage: /time <0 to 4.0>'
				});
				return;
			}
			if (isNaN(scale) || scale < 0 || scale > 4.0) {
				this.sendTo(player, {
					type: 'chat',
					playerId: 0,
					name: 'SYSTEM',
					color: 0xff4444,
					text: 'Invalid time scale. Must be between 0 and 4.0.'
				});
				return;
			}
			this.handleTimeScale(player.playerId, scale);
		} else if (cmd === 'reset') {
			if (!this.requireSessionCommand(player, 'reset')) return;
			if (args && args.trim().length > 0) {
				this.sendTo(player, {
					type: 'chat',
					playerId: 0,
					name: 'SYSTEM',
					color: 0xff4444,
					text: 'Usage: /reset'
				});
				return;
			}
			this.handleResetSession(player.playerId);
		} else if (cmd === 'minigame') {
			if (!this.requireSessionCommand(player, 'minigame')) return;
			const roundArg = args ? parseInt(args.trim(), 10) : 0;
			const round = !isNaN(roundArg) && roundArg >= 0 && roundArg < MINIGAME_ROUND_COUNT ? roundArg : 0;
			this.powerUpSquaresBeforeRound(round);
			// Current round's Worm Hunt already restored its 3 outer squares before its perimeter spire race
			const curSpec = PERIMETER_MINIGAMES[round];
			if (curSpec) {
				for (let k = 0; k < curSpec.targetSquares.length; k++) {
					const s = curSpec.targetSquares[k];
					this.poweredSquaresMask |= 1 << s;
					this.arena.setSquareBuildingsActive(BUILDING_FOOTPRINTS, s, true);
					this.arena.rasterizeShortWalls(SHORT_WALL_CELLS, true, s);
				}
				this.arena.rasterizePowerCollectors(true, curSpec.collectorIndex);
			}
			this.startMinigameRound(round, true);
		} else if (cmd === 'creatures') {
			if (!this.requireSessionCommand(player, 'creatures')) return;
			const roundArg = args ? parseInt(args.trim(), 10) : 1;
			const round = roundArg >= 1 && roundArg <= MINIGAME_ROUND_COUNT ? roundArg - 1 : 0;
			this.powerUpSquaresBeforeRound(round);
			this.startWormRound(round);
		} else if (cmd === 'powerdown') {
			if (!this.requireSessionCommand(player, 'powerdown')) return;
			this.resetWorms();
			this.reactorPhase = REACTOR_PHASE.POWER_DOWN;
			this.resetSwitchKeys();
			this.cinematicElapsedSec = 0;
			this.collapseElapsedSec = 0;
			this.nextCollapseIdx = 0;
			this.powerDownObstaclesCleared = false;
			this.finalSpireHoldSec = -1;
			this.poweredSquaresMask = 0;
			this.minigameRound = 255;
			this.minigameRisingSquare = MINIGAME_NO_RISING_SQUARE;
			this.arena.removeSecondTierWalls();
			this.arena.clearObstacles();
		} else if (cmd === 'center-spires') {
			if (!this.requireSessionCommand(player, 'center-spires')) return;
			this.startRestorePhase();
		} else if (cmd === 'leaderboard-reset') {
			if (!this.requireSessionCommand(player, 'leaderboard-reset')) return;
			if (args && args.trim().length > 0) {
				this.sendTo(player, {
					type: 'chat',
					playerId: 0,
					name: 'SYSTEM',
					color: 0xff4444,
					text: 'Usage: /leaderboard-reset'
				});
				return;
			}
			for (const p of this.players.values()) {
				p.bestRecordedInCycle = 0;
				p.recordedNewHighInCycle = false;
			}
			this.departedRecordedKeys.clear();
			this.host.clearRoomLeaderboard?.();
			this.broadcast({
				type: 'leaderboard_update',
				leaderboard: []
			});
			this.broadcast({
				type: 'chat',
				playerId: 0,
				name: 'SYSTEM',
				color: 0x00ffcc,
				text: `${player.name} cleared the ${this.rules.roomCode ? 'private room leaderboard' : 'leaderboard'}.`,
				timestamp: Date.now()
			});
		} else if (cmd === 'ping') {
			if (args && args.trim().length > 0) {
				this.sendTo(player, {
					type: 'chat',
					playerId: 0,
					name: 'SYSTEM',
					color: 0xff4444,
					text: 'Usage: /ping'
				});
				return;
			}
			this.sendTo(player, {
				type: 'chat',
				playerId: 0,
				name: 'SYSTEM',
				color: 0xffffff,
				text: 'Pong!'
			});
		} else if (cmd === 'help') {
			this.sendTo(player, {
				type: 'chat',
				playerId: 0,
				name: 'SYSTEM',
				color: 0xffffff,
				text: this.rules.commandsEnabled
					? 'Available commands:\n/time <0 to 4.0>\n/reset\n/leaderboard-reset\n/powerdown\n/creatures [1-4]\n/minigame [0-3]\n/center-spires\n/ping'
					: 'Available commands:\n/ping'
			});
		} else {
			this.sendTo(player, {
				type: 'chat',
				playerId: 0,
				name: 'SYSTEM',
				color: 0xff4444,
				text: `Unknown command: /${cmd}`
			});
		}
	}

	/**
	 * Timer callback: runs the simulation in fixed TICK_DT steps (so every vehicle covers an
	 * identical distance per tick and renders at a constant velocity on all clients), then
	 * broadcasts one `state_tick` containing all events produced since the previous broadcast.
	 */
	private tick(): void {
		const now = Date.now();
		if (this.timeScale <= 0) {
			this.lastTickTime = now;
			this.accumulatorMs = 0;
			return;
		}
		this.accumulatorMs += (now - this.lastTickTime) * this.timeScale;
		this.lastTickTime = now;

		this.tickEvents.length = 0;
		let steps = 0;
		const maxCatchup = Math.max(MAX_CATCHUP_STEPS, Math.ceil(this.timeScale * 6));
		while (this.accumulatorMs >= TICK_INTERVAL_MS - 1e-4 && steps < maxCatchup) {
			this.accumulatorMs -= TICK_INTERVAL_MS;
			this.serverTick++;
			this.stepSimulation(TICK_DT, this.tickEvents);
			steps++;
		}
		if (steps >= maxCatchup) {
			// Server stalled; drop the backlog instead of fast-forwarding vehicles
			this.accumulatorMs = 0;
		}
		if (steps === 0) {
			return;
		}

		const playerCount = this.playerList.length;
		const eventCount = this.tickEvents.length;
		const pickupBitmaskBytes = GameSession.PICKUP_BITMASK_BYTES;
		const obstacleBitmaskBytes = GameSession.OBSTACLE_BITMASK_BYTES;
		const pickupOffset = STATE_TICK_HEADER_BYTES;
		const obstacleOffset = pickupOffset + pickupBitmaskBytes;
		const playersOffset = obstacleOffset + obstacleBitmaskBytes;
		const eventsOffset = playersOffset + playerCount * STATE_TICK_PLAYER_BYTES;
		const totalBytes = eventsOffset + eventCount * STATE_TICK_EVENT_BYTES;

		const writeBuf = this.host.acquireTickBuffer(totalBytes);
		const view = writeBuf.view;
		const bytes = writeBuf.bytes;

		writeStateTickHeader(
			view,
			playerCount,
			eventCount,
			this.serverTick,
			pickupBitmaskBytes,
			obstacleBitmaskBytes,
			this.reactorPhase,
			this.switchMask,
			this.getCinematicProgress(),
			this.collapseElapsedSec,
			this.switchKeys,
			this.minigameRound,
			this.getMinigameFlags(),
			this.poweredSquaresMask,
			this.minigameTimerSec,
			this.minigameSpires
		);

		bytes.set(this.collectedSpireBitmask, pickupOffset);
		bytes.set(this.collectedObstacleBitmask, obstacleOffset);

		for (let i = 0; i < playerCount; i++) {
			const p = this.playerList[i];
			const gs = p.gridState;
			const matFrac =
				p.state === VEHICLE_STATE.DRIVING || p.state === VEHICLE_STATE.REWINDING
					? 1.0
					: p.materializeFraction;
			writeStateTickPlayer(
				view,
				playersOffset + i * STATE_TICK_PLAYER_BYTES,
				p.playerId,
				p.state,
				gs.gx,
				gs.gz,
				gs.cardinalDir,
				gs.airborne,
				gs.pendingJump,
				gs.speedpadBoosted,
				p.speedTier,
				gs.turnQueue,
				matFrac,
				p.seekerCinematicElapsedSec >= 0 ? 0.0 : gs.speed,
				gs.getWorldX(this.arena),
				gs.getWorldZ(this.arena),
				p.lastSeq,
				p.score,
				gs.odometer,
				p.finishedMinigame,
				p.state === VEHICLE_STATE.DRIVING && p.seekerCinematicElapsedSec < 0 && (gs.slowdown || gs.autoBraking),
				gs.trailLengthLimit
			);
		}

		for (let i = 0; i < eventCount; i++) {
			const ev = this.tickEvents[i];
			writeStateTickEvent(
				view,
				eventsOffset + i * STATE_TICK_EVENT_BYTES,
				ev.playerId,
				ev.gx,
				ev.gz,
				ev.newCardinalDir,
				ev.landed,
				ev.jumped,
				ev.collided,
				ev.turnDir,
				ev.strafeDir || 0,
				ev.collisionReason,
				ev.tick,
				ev.worldX,
				ev.worldZ,
				ev.dist,
				Boolean(ev.wrapped)
			);
		}

		this.host.sendBinaryTick(this.matchId, writeBuf.buffer, totalBytes);
	}

	private evaluatePlayerScoring(player: ServerPlayer, ev: GridIntersectionEvent): void {
		if (player.state !== VEHICLE_STATE.DRIVING || ev.collided) return;

		// Vehicle traveling speed in m/s at this scoring event
		const currentSpeed = Math.max(0.1, player.gridState.speed);
		const scalePoints = (basePts: number): number => {
			return calculateSpeedPoints(basePts, currentSpeed);
		};

		// 0. Point-pickup object: awards points linearly based on traveling speed.
		//    At non-player adjusted speed (20.0 m/s), awards 1000 base points (currentSpeed * BASED_POINTS_RATE).
		//    Speedpads boost vehicle speed directly, scaling points implicitly without separate speedpad values.
		if (
			(ev.strafeDir ?? 0) !== 0 &&
			typeof ev.preStrafeWorldX === 'number' &&
			typeof ev.preStrafeWorldZ === 'number'
		) {
			const preGX = this.arena.worldToGridX(ev.preStrafeWorldX);
			const preGZ = this.arena.worldToGridZ(ev.preStrafeWorldZ);
			this.collectSpireAt(player, preGX, preGZ, currentSpeed);
			this.tryClaimMinigameSpire(player, preGX, preGZ);
			this.tryCollectRestoreSpire(player, preGX, preGZ, currentSpeed);
			if (
				this.tryCollectWormSpire(player, preGX, preGZ, currentSpeed) &&
				(this.reactorPhase !== REACTOR_PHASE.WORM_ROUND_ACTIVE || this.wormOutroElapsedSec >= 0)
			) {
				return;
			}
			this.tryActivateSwitch(player, preGX, preGZ, currentSpeed);
			if (player.finishedMinigame) {
				return;
			}
			if (!player.gridState.airborne && this.reactorPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE && this.arena.getAirVehicleId(preGX, preGZ) !== 0) {
				this.creatureField.onDroveUnderTrail(player.playerId, preGX, preGZ);
			}
			if (player.gridState.airborne) {
				const obsIdx = this.arena.inBounds(preGX, preGZ) ? this.obstacleIndexByCell[preGZ * GRID_SIZE + preGX] : -1;
				if (obsIdx >= 0 && this.isObstaclePickupIndexActive(obsIdx)) {
					this.markObstaclePickupCollected(obsIdx);
					player.chargesCollected++;
					this.recordPickupCollection(player, currentSpeed, 'MAGNETRON');
					this.checkElevatedLoweringTransition();
				}
			}
		}
		this.collectSpireAt(player, ev.gx, ev.gz, currentSpeed);
		this.tryClaimMinigameSpire(player, ev.gx, ev.gz);
		this.tryCollectRestoreSpire(player, ev.gx, ev.gz, currentSpeed);
		if (
			this.tryCollectWormSpire(player, ev.gx, ev.gz, currentSpeed) &&
			(this.reactorPhase !== REACTOR_PHASE.WORM_ROUND_ACTIVE || this.wormOutroElapsedSec >= 0)
		) {
			return;
		}
		this.tryActivateSwitch(player, ev.gx, ev.gz, currentSpeed, ev.dist);
		if (player.finishedMinigame) {
			return;
		}

		// 1. Trail length: 5 points per intersection (ground or in the air), not scaled by speed (implicitly earned faster at higher speed)
		this.awardPoints(player, 5, 'TRAIL LENGTH');

		// 2. Jumping over trails, low obstacles, & active floor switches: 10+ base points (scaled by speed)
		const isCpuJump = Boolean(ev.cpuJumped ?? player.gridState.cpuJumped);
		if (ev.jumped) {
			player.jumpedTrailsThisLeap.clear();
		} else if (player.gridState.airborne && !ev.landed) {
			if (!isCpuJump) {
				const groundVid = this.arena.getGroundVehicleId(ev.gx, ev.gz);
				if (groundVid !== 0) {
					const dx = dirDeltaX(player.gridState.cardinalDir);
					const dz = dirDeltaZ(player.gridState.cardinalDir);
					const prevKey = `${ev.gx - dx},${ev.gz - dz}`;
					const currKey = `${ev.gx},${ev.gz}`;
					if (!player.jumpedTrailsThisLeap.has(prevKey) && !player.jumpedTrailsThisLeap.has(currKey)) {
						player.jumpedTrailsThisLeap.add(currKey);
						this.awardPoints(player, scalePoints(10), 'TRAIL JUMP');
					}
				}
			}
			if (this.arena.hasObstacle(ev.gx, ev.gz)) {
				if (!isCpuJump) {
					const obsKey = `obs_${ev.gx},${ev.gz}`;
					if (!player.jumpedTrailsThisLeap.has(obsKey)) {
						player.jumpedTrailsThisLeap.add(obsKey);
						this.awardPoints(
							player,
							scalePoints(10),
							!isWormPhase(this.reactorPhase)
								? 'OBSTACLE CLEARED'
								: this.minigameRound === 0
									? 'WORM JUMP'
									: 'CREATURE JUMP'
						);
					}
				}
				const obsIdx = this.arena.inBounds(ev.gx, ev.gz) ? this.obstacleIndexByCell[ev.gz * GRID_SIZE + ev.gx] : -1;
				if (obsIdx >= 0 && this.isObstaclePickupIndexActive(obsIdx)) {
					this.markObstaclePickupCollected(obsIdx);
					player.chargesCollected++;
					this.recordPickupCollection(player, currentSpeed, 'MAGNETRON');
					this.checkElevatedLoweringTransition();
				}
			}
		}
		if (ev.landed) {
			player.jumpedTrailsThisLeap.clear();
		}

		// 3. Passing under airborne trail underpass (own or opponent, full or partial arc): 5 base points (scaled by speed)
		if (!player.gridState.airborne) {
			const airVid = ev.underAirVehicleId || this.arena.getAirVehicleId(ev.gx, ev.gz);
			if (airVid !== 0) {
				if (this.reactorPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE) {
					this.creatureField.onDroveUnderTrail(player.playerId, ev.gx, ev.gz);
				}
				const underKey = `${airVid}_${ev.gx}_${ev.gz}`;
				if (player.lastUnderpassKey !== underKey) {
					player.lastUnderpassKey = underKey;
					this.awardPoints(player, scalePoints(5), 'TRAIL UNDERPASS');
				}
			}
		}
	}

	/** Advances a single fixed simulation tick synchronously (used by headless test harness). */
	public stepHeadlessTick(dt = TICK_DT): ServerVehicleEvent[] {
		const tickEvents: ServerVehicleEvent[] = [];
		this.serverTick++;
		this.stepSimulation(dt, tickEvents);
		return tickEvents;
	}

	/** Advances every player by one fixed timestep and appends produced events. */
	private stepSimulation(dt: number, tickEvents: ServerVehicleEvent[]): void {
		if (this.reactorPhase !== REACTOR_PHASE.SESSION_SUMMARY) {
			this.cycleElapsedSec += dt;
			for (const p of this.players.values()) {
				if (p.state !== VEHICLE_STATE.SPECTATING) {
					p.cycleActiveTimeSec += dt;
				}
			}
		}

		if (this.isCinematicFrozen()) {
			const freezeMs = Math.round(dt * 1000);
			const nowMs = Date.now();
			for (const p of this.players.values()) {
				if (!p.isBot) p.lastInputTime = nowMs;
				if (p.lastPickupTime > 0) p.lastPickupTime += freezeMs;
			}
			this.cinematicElapsedSec += dt;
			if (this.reactorPhase === REACTOR_PHASE.CINEMATIC_LOWERING) {
				if (this.restoreReverseIdx >= 0) {
					this.collapseElapsedSec = Math.min(BUILDING_COLLAPSE_TOTAL_DURATION, this.collapseElapsedSec + dt * 12.0);
					this.stepBuildingRestoration(this.collapseElapsedSec);
				}
				if (this.cinematicElapsedSec >= CINEMATIC_LOWERING_DURATION) {
					this.finishRemainingBuildingRestoration();
					this.collapseElapsedSec = 0;
					this.reactorPhase = REACTOR_PHASE.SWITCHES_ACTIVE;
					this.cinematicElapsedSec = 0;
					this.minigameTimerSec = SWITCH_KEYS_COUNTDOWN_DURATION;
					this.arena.removeSecondTierWalls();
					if (this.getActiveSwitchArmMask() === 0) {
						this.assignKeysForActivePlayers();
					}
					this.arena.rasterizeSwitches(
						true,
						this.switchMask,
						SWITCH_PLACEMENTS,
						this.getActiveSwitchArmMask(),
						this.switchKeys
					);
				}
			} else if (
				this.reactorPhase === REACTOR_PHASE.CINEMATIC_SHUTDOWN &&
				this.cinematicElapsedSec >= CINEMATIC_SHUTDOWN_DURATION
			) {
				this.reactorPhase = REACTOR_PHASE.POWER_DOWN;
				this.resetSwitchKeys();
				this.cinematicElapsedSec = 0;
				this.collapseElapsedSec = 0;
				this.nextCollapseIdx = 0;
				this.powerDownObstaclesCleared = false;
				this.finalSpireHoldSec = -1;
				this.poweredSquaresMask = 0;
				this.minigameRound = 255;
				this.minigameRisingSquare = MINIGAME_NO_RISING_SQUARE;
				this.arena.enableCylindricalWrap();
				this.arena.clearObstacles();
			} else if (
				this.reactorPhase === REACTOR_PHASE.MINIGAME_INTRO_CINEMATIC &&
				this.cinematicElapsedSec >= MINIGAME_INTRO_DURATION
			) {
				this.reactorPhase = REACTOR_PHASE.MINIGAME_ACTIVE;
				this.cinematicElapsedSec = 0;
				this.minigameRaceStarted = false;
				this.minigameParkRemainingSec = MINIGAME_PARK_COUNTDOWN_DURATION;
				this.minigameTimerSec = this.minigameParkRemainingSec;
			} else if (
				this.reactorPhase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC &&
				this.cinematicElapsedSec >= CINEMATIC_RESTORE_CHARGES_DURATION
			) {
				this.reactorPhase = REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE;
				this.cinematicElapsedSec = 0;
				this.minigameTimerSec = RESTORE_KEYS_COUNTDOWN_DURATION;
				if (this.getActiveSwitchArmMask() === 0) {
					this.assignKeysForActivePlayers();
				}
				this.ensureRestoreSpiresForAssignedKeys();
				this.arena.rasterizeRestoreSpires(this.restoreSpires);
				this.arena.rasterizeSwitches(false);
				for (let i = 0; i < 4; i++) {
					const k = this.switchKeys[i];
					if (isRestoreKeyUnlocked(k)) {
						const sw = RESTORE_SWITCH_PLACEMENTS[i];
						if (sw) this.arena.setSwitchBit(sw.gx, sw.gz, k.ownerId);
					}
				}
				for (const p of this.players.values()) {
					if (p.state !== VEHICLE_STATE.SPECTATING && !p.finishedMinigame && p.gridState.speed <= 0.001) {
						this.unparkPlayer(p, tickEvents);
					}
				}
			} else if (
				this.reactorPhase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC &&
				this.cinematicElapsedSec >= CINEMATIC_RESTORE_REACTOR_DURATION
			) {
				this.reactorPhase = REACTOR_PHASE.RESTORING_CITY;
				this.resetSwitchKeys();
				this.cinematicElapsedSec = 0;
				this.collapseElapsedSec = 0;
				this.restoreReverseIdx = -1;
				this.finalSpireHoldSec = -1;
				this.poweredSquaresMask = ALL_SQUARES_POWERED_MASK;
				this.minigameRisingSquare = MINIGAME_NO_RISING_SQUARE;
				for (let k = 0; k < INNER_SQUARE_INDICES.length; k++) {
					this.arena.setSquareBuildingsActive(BUILDING_FOOTPRINTS, INNER_SQUARE_INDICES[k], true);
				}
				this.arena.rasterizeSecondTier();
				this.arena.clearObstacles();
				this.collectedSpireIds.clear();
				this.collectedSpireBitmask.fill(0);
				this.availableSpiresList.length = 0;
				this.relocateVehiclesFromCells(OBSTACLE_TALL_BIT);
			}
			return;
		}

		if (this.reactorPhase === REACTOR_PHASE.POWER_DOWN) {
			this.collapseElapsedSec += dt;
			while (this.nextCollapseIdx < BUILDING_COLLAPSE_BY_END.length) {
				const entry = BUILDING_COLLAPSE_BY_END[this.nextCollapseIdx];
				if (this.collapseElapsedSec < entry.endTime) break;
				this.arena.clearBuildingFootprint(BUILDING_FOOTPRINTS[entry.buildingIndex]);
				this.nextCollapseIdx++;
			}
			if (!this.powerDownObstaclesCleared && this.collapseElapsedSec >= POWER_DOWN_DURATION) {
				this.powerDownObstaclesCleared = true;
				for (let b = 0; b < BUILDING_FOOTPRINTS.length; b++) {
					this.arena.clearBuildingFootprint(BUILDING_FOOTPRINTS[b]);
				}
				this.arena.rasterizeShortWalls(SHORT_WALL_CELLS, false);
				this.arena.rasterizeCenterpieces(false);
				this.arena.rasterizePowerCollectors(false);
			}
			if (this.collapseElapsedSec >= POWER_DOWN_TOTAL_DURATION) {
				this.startWormRound(0, tickEvents);
				return;
			}
		} else if (isSwitchPhase(this.reactorPhase)) {
			this.minigameTimerSec = Math.max(0, this.minigameTimerSec - dt);
			if (this.minigameTimerSec <= 0) {
				this.finishKeyPhase();
				return;
			}
		} else if (this.reactorPhase === REACTOR_PHASE.MINIGAME_ACTIVE) {
			if (!this.minigameRaceStarted) {
				const nowMs = Date.now();
				for (const p of this.players.values()) {
					if (!p.isBot) p.lastInputTime = nowMs;
				}
				this.minigameParkRemainingSec = Math.max(0, this.minigameParkRemainingSec - dt);
				this.minigameTimerSec = this.minigameParkRemainingSec;
				if (this.minigameParkRemainingSec <= 0) {
					this.minigameRaceStarted = true;
					this.minigameRaceElapsedSec = 0;
					const spec = PERIMETER_MINIGAMES[this.minigameRound];
					this.minigameTimerSec = spec ? spec.countdownSec : 60.0;
					for (const p of this.players.values()) {
						if (p.state !== VEHICLE_STATE.SPECTATING && !p.finishedMinigame) {
							this.unparkPlayer(p, tickEvents);
						}
					}
				} else {
					// Hold all vehicles parked until 3..2..1..GO! countdown completes
					return;
				}
			} else {
				this.minigameRaceElapsedSec += dt;
				this.minigameTimerSec = Math.max(0, this.minigameTimerSec - dt);
				if (this.minigameTimerSec <= 0) {
					this.finishMinigameRound();
					return;
				}
			}
		} else if (this.reactorPhase === REACTOR_PHASE.MINIGAME_OUTRO_POWERUP) {
			const nowMs = Date.now();
			for (const p of this.players.values()) {
				if (!p.isBot) p.lastInputTime = nowMs;
			}
			this.collapseElapsedSec += dt;
			this.minigameTimerSec = this.collapseElapsedSec;
			if (this.collapseElapsedSec >= SQUARE_POWERUP_DURATION) {
				if (this.minigameRound < MINIGAME_ROUND_COUNT - 1) {
					this.startWormRound(this.minigameRound + 1, tickEvents);
				} else {
					this.startRestorePhase();
				}
			}
			return;
		} else if (this.reactorPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE) {
			this.collapseElapsedSec += dt;
			this.stepWorms(dt);
			if (
				(this.reactorPhase as REACTOR_PHASE) !== REACTOR_PHASE.WORM_ROUND_ACTIVE ||
				this.wormOutroElapsedSec >= 0
			) {
				return;
			}
		} else if (this.reactorPhase === REACTOR_PHASE.RESTORING_CITY) {
			const nowMs = Date.now();
			for (const p of this.players.values()) {
				if (!p.isBot) p.lastInputTime = nowMs;
			}
			this.collapseElapsedSec += dt;
			if (this.collapseElapsedSec >= CITY_RESTORE_DURATION) {
				this.enterSessionSummary();
			}
			return;
		} else if (this.reactorPhase === REACTOR_PHASE.SESSION_SUMMARY) {
			const nowMs = Date.now();
			for (const p of this.players.values()) {
				if (!p.isBot) p.lastInputTime = nowMs;
			}
			this.collapseElapsedSec += dt;
			const remSec = Math.max(0, SESSION_SUMMARY_DURATION - this.collapseElapsedSec);
			this.minigameTimerSec = remSec;
			if (this.activeSessionSummary) {
				this.activeSessionSummary.remainingSec = Number(remSec.toFixed(1));
			}
			if (this.collapseElapsedSec >= SESSION_SUMMARY_DURATION) {
				this.completeCityRestoreCycle();
			}
			return;
		}

		this.tickHistoryIndices.clear();
		for (const p of this.players.values()) {
			p.gridState.autoBraking = !p.isBot && (p.menuOpen || p.chatOpen);
			const parkedInMenu = p.gridState.autoBraking && p.gridState.speed <= 0.001;
			if (
				!p.isBot &&
				!p.finishedMinigame &&
				p.state === VEHICLE_STATE.DRIVING &&
				p.seekerCinematicElapsedSec < 0 &&
				!p.gridState.collided &&
				!parkedInMenu
			) {
				const idx = p.history.pushTick(
					this.serverTick - 1,
					p.state,
					p.materializeFraction,
					p.gridState,
					p.trailSegments.length,
					p.jumps.length,
					p.score
				);
				this.tickHistoryIndices.set(p.playerId, idx);
			}
		}

		const newlyDerezzed: ServerPlayer[] = [];

		// Phase 1: Advance all players without clearing derezzed trails mid-loop
		for (const player of this.players.values()) {
			if (
				this.isCinematicFrozen() ||
				(this.reactorPhase as REACTOR_PHASE) === REACTOR_PHASE.MINIGAME_OUTRO_POWERUP ||
				((this.reactorPhase as REACTOR_PHASE) === REACTOR_PHASE.WORM_ROUND_ACTIVE && this.wormOutroElapsedSec >= 0)
			) {
				break;
			}
			if (player.finishedMinigame) continue;
			if (!player.gridState.slowdown) {
				player.rewindKeyMustRelease = false;
			}
			if (player.state === VEHICLE_STATE.MATERIALIZING) {
				if (player.isBot) {
					this.botAI.resetBot(player.playerId);
					player.beginDriving(this.arena);
				} else {
					player.materializeFraction += dt / MATERIALIZE_PERIOD;
					if (player.materializeFraction >= 1.0) {
						player.beginDriving(this.arena);
					}
				}
			} else if (player.state === VEHICLE_STATE.DRIVING) {
				if (player.seekerCinematicElapsedSec >= 0) {
					if (
						this.reactorPhase !== REACTOR_PHASE.WORM_ROUND_ACTIVE ||
						this.wormOutroElapsedSec >= 0 ||
						this.seekerField.getFollowing(player.playerId) === null
					) {
						const restoreSpd = player.seekerCinematicSavedSpeed;
						player.resetSeekerCinematic();
						if (restoreSpd > 0) player.gridState.speed = restoreSpd;
					} else {
						player.seekerCinematicElapsedSec += dt;
						player.gridState.seekerBoost = true;
						const growElapsed = player.seekerCinematicElapsedSec - SEEKER_CINEMATIC_PULL_OUT_SEC;
						if (growElapsed > 0) {
							const u = Math.min(1.0, growElapsed / SEEKER_CINEMATIC_GROW_SEC);
							const e = u * u * (3.0 - 2.0 * u);
							const desiredLimit =
								player.seekerCinematicStartLimit + (MAX_TRAIL_LENGTH - player.seekerCinematicStartLimit) * e;
							player.gridState.regrowTrailFromHistory(this.arena, desiredLimit);
							player.trailTailDist = Math.max(
								player.trailHistoryStartDist,
								player.gridState.odometer - player.gridState.trailLengthLimit
							);
						}
						if (player.seekerCinematicElapsedSec >= SEEKER_CINEMATIC_DURATION_SEC) {
							player.gridState.regrowTrailFromHistory(this.arena, MAX_TRAIL_LENGTH);
							player.trailTailDist = Math.max(
								player.trailHistoryStartDist,
								player.gridState.odometer - MAX_TRAIL_LENGTH
							);
							const restoreSpd = player.seekerCinematicSavedSpeed;
							player.resetSeekerCinematic();
							if (restoreSpd > 0) player.gridState.speed = restoreSpd;
						}
						continue;
					}
				}
				// Check if player held slowdown to 0 speed to trigger realtime rewind (only if not auto-braking from menu)
				if (
					!player.isBot &&
					!player.gridState.autoBraking &&
					player.gridState.slowdown &&
					!player.rewindKeyMustRelease &&
					player.gridState.speed <= 0.05 &&
					player.history.length > 1
				) {
					this.startRewind(player);
				} else {
					if (player.isBot && this.botAI.willReachIntersectionThisTick(this.arena, player.gridState, dt)) {
						const req = this.botAI.decideMove(this, player);
						if (req && (req.turnDir !== 0 || req.jump || req.strafe)) {
							this.handleInput(player.playerId, req);
						}
					}
					const historyIdx = this.tickHistoryIndices.get(player.playerId);
					this.scratchClaimedSegments.length = 0;
					const claimedSegments = historyIdx !== undefined ? this.scratchClaimedSegments : undefined;
					const isFinalMinigameSpireStage =
						this.reactorPhase === REACTOR_PHASE.MINIGAME_ACTIVE &&
						player.minigameSlot >= 0 &&
						player.minigameSlot < 4 &&
						this.minigameSpires[player.minigameSlot]?.ownerId === player.playerId &&
						this.minigameSpires[player.minigameSlot]?.stage === SPIRES_PER_MINIGAME - 1;
					let lastWormSpireGX = -1;
					let lastWormSpireGZ = -1;
					if (this.reactorPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE && this.wormOutroElapsedSec < 0 && this.worms.length > 0) {
						let remainingWorms = 0;
						for (let wi = 0; wi < this.worms.length; wi++) {
							const w = this.worms[wi];
							if (w.state !== 'collected') {
								remainingWorms++;
								if (remainingWorms === 1 && w.state === 'spire') {
									lastWormSpireGX = w.gx;
									lastWormSpireGZ = w.gz;
								} else {
									lastWormSpireGX = -1;
									lastWormSpireGZ = -1;
								}
							}
						}
					}
					const shouldStopAtArrival = isFinalMinigameSpireStage
						? (gx: number, gz: number) => this.arena.getMinigameSpireOwnerId(gx, gz) === player.playerId
						: this.reactorPhase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE
							? (gx: number, gz: number) => this.isSwitchActive(gx, gz, player.playerId)
							: lastWormSpireGX >= 0
								? (gx: number, gz: number) => gx === lastWormSpireGX && gz === lastWormSpireGZ
								: undefined;
					const followingSeeker = this.seekerField.getFollowing(player.playerId);
					// Seeker boost applies only while the Seeker is actively following alongside the rider (breaks away on distract/scare/crash)
					player.gridState.seekerBoost = followingSeeker !== null && !followingSeeker.distractCreatureId;
					Object.assign(player.gridState, this.creatureField.getBurden(player.playerId));
					const events = player.gridState.step(this.arena, dt, claimedSegments, shouldStopAtArrival);
					if (historyIdx !== undefined && claimedSegments && claimedSegments.length > 0) {
						player.history.setClaims(historyIdx, claimedSegments);
					}
					for (let i = 0; i < events.length; i++) {
						const ev = events[i];
						const hasStrafe = (ev.strafeDir ?? 0) !== 0;
						const isWrapped = Boolean(ev.wrapped);
						if (ev.turnDir !== 0 || hasStrafe || isWrapped) {
							player.recordTurnEvent(ev);
						}
						if (ev.jumped && !ev.collided) {
							player.recordJumpEvent(ev.dist);
						}
						if (ev.turnDir !== 0 || hasStrafe || ev.jumped || ev.landed || ev.collided || isWrapped) {
							tickEvents.push(this.toServerEvent(player.playerId, ev));
						}
						if (ev.collided) {
							player.updateCurrentTrailEnd(this.arena);
							player.state = VEHICLE_STATE.DEREZ;
							player.crashes++;
							player.derezTime = 0.0;
							player.lastPickupTime = 0;
							player.pickupStreak = 0;
							newlyDerezzed.push(player);
						} else {
							this.evaluatePlayerScoring(player, ev);
							if (
								player.finishedMinigame ||
								((this.reactorPhase as REACTOR_PHASE) === REACTOR_PHASE.WORM_ROUND_ACTIVE && this.wormOutroElapsedSec >= 0)
							) {
								break;
							}
						}
					}
					if (
						player.state === VEHICLE_STATE.DRIVING &&
						!player.finishedMinigame &&
						!((this.reactorPhase as REACTOR_PHASE) === REACTOR_PHASE.WORM_ROUND_ACTIVE && this.wormOutroElapsedSec >= 0)
					) {
						player.updateCurrentTrailEnd(this.arena);
						if (!player.isBot) {
							player.history.trimBeforeOdometer(
								player.gridState.odometer - MAX_REWIND_INTERSECTIONS * this.arena.spacing
							);
						}
					}
				}
			} else if (player.state === VEHICLE_STATE.DEREZ) {
				if (player.isBot) {
					player.derezTime += dt;
					if (player.derezTime >= RESPAWN_COOLDOWN_TIME) {
						this.botAI.resetBot(player.playerId);
						this.handleRespawn(player.playerId);
					}
				} else if (player.gridState.slowdown && !player.rewindKeyMustRelease && player.history.length > 0) {
					this.startRewind(player);
				} else {
					player.derezTime += dt;
				}
			} else if (player.state === VEHICLE_STATE.REWINDING) {
				this.stepRewind(player, dt);
			}
		}

		// Phase 2: Symmetric vehicle-to-vehicle collision resolution.
		// If a player collided with an intersection currently occupied by another active
		// vehicle's body (its rear-wheel intersection or its approached front-wheel intersection),
		// both vehicles derez symmetrically.
		const initialDerezCount = newlyDerezzed.length;
		for (let i = 0; i < initialDerezCount; i++) {
			const collider = newlyDerezzed[i];
			const gs = collider.gridState;
			if (
				gs.collisionReason === 'Trail' &&
				gs.collidedWithVehicleId > 0 &&
				gs.collidedWithVehicleId !== collider.playerId
			) {
				const other = this.players.get(gs.collidedWithVehicleId);
				if (
					other &&
					other.state === VEHICLE_STATE.DRIVING &&
					!other.finishedMinigame &&
					!other.gridState.collided &&
					other.gridState.airborne === gs.airborne
				) {
					const cx = gs.collidedAtGX;
					const cz = gs.collidedAtGZ;
					const otherRearX = other.gridState.gx;
					const otherRearZ = other.gridState.gz;
					const frontStep = this.arena.stepGridCoord(otherRearX, otherRearZ, other.gridState.cardinalDir);
					const otherFrontX = frontStep.gx;
					const otherFrontZ = frontStep.gz;

					if (
						(cx === otherRearX && cz === otherRearZ) ||
						(cx === otherFrontX && cz === otherFrontZ)
					) {
						other.updateCurrentTrailEnd(this.arena);
						other.gridState.collided = true;
						other.gridState.collisionReason = 'Trail';
						other.gridState.collidedWithVehicleId = collider.playerId;
						other.gridState.collidedAtGX = cx;
						other.gridState.collidedAtGZ = cz;
						other.state = VEHICLE_STATE.DEREZ;
						other.derezTime = 0.0;
						other.lastPickupTime = 0;
						other.pickupStreak = 0;
						newlyDerezzed.push(other);
						tickEvents.push({
							playerId: other.playerId,
							tick: this.serverTick,
							gx: other.gridState.gx,
							gz: other.gridState.gz,
							worldX: Number(other.gridState.getWorldX(this.arena).toFixed(3)),
							worldZ: Number(other.gridState.getWorldZ(this.arena).toFixed(3)),
							dist: Number(other.gridState.odometer.toFixed(4)),
							landed: false,
							turnDir: 0,
							newCardinalDir: other.gridState.cardinalDir,
							jumped: false,
							collided: true,
							collisionReason: 'Trail'
						});
					}
				}
			}
		}

		// Phase 3: Check worm lasso enclosures immediately after all vehicle trails updated this tick,
		// then let the Seekers and creatures react to this tick's jumps and crashes
		if (this.reactorPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE && this.wormOutroElapsedSec < 0) {
			this.checkWormLassoEnclosures();
			this.stepCreatures(dt);
		}
	}
	public checkInactivityTimeouts(now: number = Date.now()): void {
		const timeoutMs = this.inactivityTimeoutMs;
		if (timeoutMs <= 0) return;
		if (this.timeScale <= 0) {
			for (const player of this.players.values()) {
				if (!player.isBot) player.lastInputTime = now;
			}
			return;
		}
		for (const player of Array.from(this.players.values())) {
			if (player.isBot || player.ejected) continue;
			if (now - player.lastInputTime >= timeoutMs) {
				player.ejected = true;
				const mins = Number((timeoutMs / 60000).toFixed(1));
				const minsLabel = `${mins}`;
				const reason = `Ejected for inactivity: No input received for ${minsLabel} minutes`;
				console.log(
					`[INACTIVITY] P${player.playerId} (${player.name}) received no input for ${Math.round((now - player.lastInputTime) / 1000)}s (>= ${minsLabel} min). Ejecting from match ${this.matchId}.`
				);
				this.broadcast({
					type: 'chat',
					playerId: 0,
					name: 'SYSTEM',
					color: 0xff4444,
					text: `${player.name} was ejected for inactivity (${minsLabel} minutes with no input).`
				});
				this.host.onPlayerEjected(this.matchId, player.playerId, reason, minsLabel, player.connId);
			}
		}
	}

	public handleClientMessage(playerId: number, msg: any): void {
		if (!msg || typeof msg.type !== 'string') return;
		this.recordPlayerInput(playerId);

		switch (msg.type) {
			case 'set_play_style': {
				const style = msg.playStyle;
				if (style === 'guardian' || style === 'autojump' || style === 'manual') {
					this.handleSetPlayStyle(playerId, style);
				}
				break;
			}
			case 'menu_state':
				this.handleMenuState(playerId, Boolean(msg.open), Boolean(msg.chatOpen));
				break;
			case 'input':
				this.handleInput(playerId, msg);
				break;
			case 'respawn':
				this.handleRespawn(
					playerId,
					typeof msg.name === 'string' ? msg.name : undefined
				);
				break;
			case 'reset_session':
				this.handleResetSession(playerId);
				break;
			case 'set_spectate':
				this.handleSetSpectate(playerId, Boolean(msg.spectating));
				break;
			case 'rewind':
				this.handleRewind(
					playerId,
					typeof msg.seconds === 'number' ? msg.seconds : 3.0
				);
				break;
			case 'time_scale':
				this.handleTimeScale(
					playerId,
					typeof msg.scale === 'number' ? msg.scale : parseFloat(msg.scale)
				);
				break;
			case 'update_profile':
				this.handleUpdateProfile(playerId, msg);
				break;
			case 'chat':
				this.handleChat(playerId, msg);
				break;
			case 'add_bot':
				this.handleAddBot(playerId, {
					name: typeof msg.name === 'string' ? msg.name : undefined,
					vehicle: typeof msg.vehicle === 'string' ? msg.vehicle : undefined,
					color: typeof msg.color === 'number' ? msg.color : undefined
				});
				break;
			case 'remove_bot':
				this.handleRemoveBot(playerId);
				break;
			case 'summary_ack':
				this.handleSummaryAck(playerId);
				break;
		}
	}

	public getSummary(): SessionSummary {
		const players: SessionPlayerSummary[] = [];
		for (const p of this.players.values()) {
			players.push({
				playerId: p.playerId,
				name: p.name,
				color: p.color,
				state: p.state,
				gx: p.gridState.gx,
				gz: p.gridState.gz
			});
		}
		return {
			matchId: this.matchId,
			isPrivate: this.rules.mode === 'private',
			playerCount: this.players.size,
			players
		};
	}

	public sendTo(player: ServerPlayer, payload: any): void {
		if (!player.isBot) {
			this.host.sendJson(this.matchId, player.playerId, JSON.stringify(payload), player.connId);
		}
	}

	public broadcast(payload: any): void {
		this.host.broadcastJson(this.matchId, JSON.stringify(payload));
	}

	public broadcastExcept(excludePlayerId: number, payload: any): void {
		const excludeConnId = this.players.get(excludePlayerId)?.connId;
		this.host.broadcastJson(this.matchId, JSON.stringify(payload), excludePlayerId, excludeConnId);
	}

	public dispose(): void {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
		this.players.clear();
		this.playerList.length = 0;
	}
}

export function sanitizePlayerName(raw: string, fallbackId: number): string {
	const cleaned = String(raw || '')
		.replace(/[^\w\s\-_.]/g, '')
		.trim()
		.slice(0, 16);
	return cleaned.length > 0 ? cleaned.toUpperCase() : `PLAYER ${fallbackId}`;
}
