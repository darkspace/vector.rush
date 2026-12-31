/***********************************************************************************
Description: Pure deterministic definitions for the 13 independent grid regions
(12 clockwise outer 250x250 perimeter squares starting at 11 o'clock + 1 inner
500x500 2x2 Center Court), procedural 5m-wide short non-jumpable wall networks,
Center Power Collector footprints, and 12 unique perimeter mini-game courses.

Zero Three.js dependencies; zero circular runtime imports (leaf shared module).
***********************************************************************************/

const PS_GRID_SPACING = 5;
const PS_GRID_HALF_EXTENT = 100;
const PS_GRID_SIZE = PS_GRID_HALF_EXTENT * 2 + 1; // 201

function psGridToWorld(g: number): number {
	return (g - PS_GRID_HALF_EXTENT) * PS_GRID_SPACING;
}

export const OUTER_SQUARE_COUNT = 12;
export const INNER_SQUARE_COUNT = 4;
export const CENTER_SQUARE_INDEX = 12; // First inner square index (12=NE, 13=SE, 14=SW, 15=NW)
export const INNER_SQUARE_INDICES = [12, 13, 14, 15] as const;
export const TOTAL_GRID_SQUARES = OUTER_SQUARE_COUNT + INNER_SQUARE_COUNT; // 16 (12 outer + 4 inner)
/**
 * The octagonal sculpture in the middle of each outer square has its four flat cardinal base edges
 * aligned to the ±(CENTERPIECE_RADIUS_GRID * 5) = ±15 world grid lines. A grid offset (dx, dz) from
 * the square center lies inside/on that octagon iff |dx| <= 3, |dz| <= 3, and |dx| + |dz| <= 4
 * (exact match to |x| <= 15, |z| <= 15, |x| + |z| <= 15 * sqrt(2) = 21.213).
 */
export const CENTERPIECE_RADIUS_GRID = 3;
export const CENTERPIECE_OCTAGON_MANHATTAN_GRID = Math.floor(CENTERPIECE_RADIUS_GRID * Math.SQRT2); // 4

export function isOffsetInsideCenterpiece(dx: number, dz: number): boolean {
	const ax = Math.abs(dx);
	const az = Math.abs(dz);
	return ax <= CENTERPIECE_RADIUS_GRID && az <= CENTERPIECE_RADIUS_GRID && ax + az <= CENTERPIECE_OCTAGON_MANHATTAN_GRID;
}
export const ALL_SQUARES_POWERED_MASK = (1 << TOTAL_GRID_SQUARES) - 1; // 0xffff

/** Maps Worm Hunt / quadrant round (0=NE, 1=SE, 2=SW, 3=NW) to its inner square index (12..15). */
export function getInnerSquareIndexForRound(round: number): number {
	const r = Math.max(0, Math.min(INNER_SQUARE_COUNT - 1, round));
	return CENTER_SQUARE_INDEX + r;
}

export function isInnerSquareIndex(sq: number): boolean {
	return sq >= OUTER_SQUARE_COUNT && sq < TOTAL_GRID_SQUARES;
}
export const MINIGAME_ROUND_COUNT = 4;
export const SPIRES_PER_MINIGAME = 3;
export const MINIGAME_COUNTDOWN_SEC = 60;

/** Procedural short non-jumpable wall dimensions (height > JUMP_PEAK_HEIGHT 3.75). */
export const SHORT_WALL_WIDTH = 5.0;
export const SHORT_WALL_HEIGHT = 5.2;

/** 4 Inner-Square Power Collector footprint & visual constants (one per Center Court inner quadrant). */
export const POWER_COLLECTOR_COUNT = 4;
export const POWER_COLLECTOR_RADIUS_GRID = 2; // 10.0 world units (5x5 circular footprint)
export const POWER_COLLECTOR_RADIUS_WORLD = POWER_COLLECTOR_RADIUS_GRID * PS_GRID_SPACING; // 10.0
export const POWER_COLLECTOR_HEIGHT = 24.0;
export const POWER_COLLECTOR_IMPACT_Y = 18.5;

export interface InnerPowerCollectorSpec {
	/** 0=NE, 1=SE, 2=SW, 3=NW (matches mini-game round 0..3). */
	index: number;
	quadrant: 'NE' | 'SE' | 'SW' | 'NW';
	col: number;
	row: number;
	gx: number;
	gz: number;
	worldX: number;
	worldZ: number;
	/** The 3 adjacent outer squares forming an L around this inner square. */
	adjacentOuterSquares: readonly [number, number, number];
}

/**
 * 4 Inner-Square Power Collectors (one at the center of each 250x250 inner square
 * of the 2x2 Center Court), each adjacent to its 3-square outer L-quadrant:
 *  0: NE (+125, -125) -> outer L [1, 2, 3] (1:00, 2:00, 3:00)
 *  1: SE (+125, +125) -> outer L [4, 5, 6] (4:00, 5:00, 5:30)
 *  2: SW (-125, +125) -> outer L [7, 8, 9] (6:30, 7:00, 8:00)
 *  3: NW (-125, -125) -> outer L [10, 11, 0] (9:00, 10:00, 11:00)
 */
export const POWER_COLLECTORS: readonly InnerPowerCollectorSpec[] = [
	{ index: 0, quadrant: 'NE', col: 2, row: 1, gx: 125, gz: 75, worldX: 125, worldZ: -125, adjacentOuterSquares: [1, 2, 3] },
	{ index: 1, quadrant: 'SE', col: 2, row: 2, gx: 125, gz: 125, worldX: 125, worldZ: 125, adjacentOuterSquares: [4, 5, 6] },
	{ index: 2, quadrant: 'SW', col: 1, row: 2, gx: 75, gz: 125, worldX: -125, worldZ: 125, adjacentOuterSquares: [7, 8, 9] },
	{ index: 3, quadrant: 'NW', col: 1, row: 1, gx: 75, gz: 75, worldX: -125, worldZ: -125, adjacentOuterSquares: [10, 11, 0] }
];

/** Timing constants for reactor power-down, per-square power-up, mini-games & city restore. */
export const POWER_DOWN_DURATION = 10.0;
export const POWER_DOWN_POST_DELAY = 0.0;
export const POWER_DOWN_TOTAL_DURATION = POWER_DOWN_DURATION + POWER_DOWN_POST_DELAY; // 10.0s
export const SQUARE_POWERUP_DURATION = 6.0;
export const CITY_RESTORE_DURATION = 10.0;
export const MINIGAME_SPIRE_RISE_DURATION = 2.0;
export const MINIGAME_INTRO_FLY_TO_DURATION = 2.2;
export const MINIGAME_INTRO_HOLD_RISE_DURATION = 2.2;
export const MINIGAME_INTRO_FLY_BACK_DURATION = 2.1;
export const MINIGAME_INTRO_DURATION =
	MINIGAME_INTRO_FLY_TO_DURATION +
	MINIGAME_INTRO_HOLD_RISE_DURATION +
	MINIGAME_INTRO_FLY_BACK_DURATION; // 6.5s
export const MINIGAME_PARK_COUNTDOWN_DURATION = 3.0;
export const MINIGAME_VEHICLE_FADE_DURATION = 1.0;

/**
 * Worm Hunt constants (4 rounds, one before each quadrant spire mini-game). Worms belong to
 * round 1; creatureDefs.ts holds the creatures of the later rounds.
 */
export const WORMS_PER_PLAYER_BY_ROUND: readonly [number, number, number, number] = [2, 0, 0, 0];
export const MAX_WORMS_PER_ROUND = 8; // 4 players x 2 worms
export const MAX_ROUND_SPIRES = 24; // White spires in any round: 4 players x 6 (round 4)
export function getWormsPerPlayerForRound(round: number): number {
	const r = Math.max(0, Math.min(WORMS_PER_PLAYER_BY_ROUND.length - 1, round));
	return WORMS_PER_PLAYER_BY_ROUND[r];
}
export const WORM_DROP_WINDOW_SEC = 20.0; // Staggered sky-drop window across all worms in the round
export const WORM_FALL_DURATION_SEC = 1.6; // Sky-to-grid touchdown fall time per worm
export const WORM_STEP_INTERVAL_SEC = 1.5; // Slinky flip cadence between adjacent intersections
export const WORM_STEP_ANIM_DURATION_SEC = 0.62; // Duration of the end-over-end Slinky flip arch
export const WORM_TRANSFORM_DURATION_SEC = 1.0; // Stand-straight-up transformation into white spire
export const WORM_OUTRO_RESTORE_DURATION_SEC = 4.0; // Post-collection hold while final spire hits collector & inner square restores
export const WORM_SPIRE_POINTS = 1000; // Base points on collecting a transformed white worm spire (scaled by speed + streak)
export const WORM_HAZARD_CLEARANCE_GRID = 3; // Min grid intersections worms stay away from speedpads & fixed structures (spire collector)

/** Seekers: one per rider in every Worm Hunt round; the one following you raises your trail limit to MAX_TRAIL_LENGTH. */
export const MAX_SEEKERS = 4;
export const SEEKER_BEFRIEND_RADIUS = 15.0; // Jump this close (world units, 3 grid squares) to a roaming Seeker and it follows you
export const SEEKER_ROAM_SPEED = 9.0; // World units per second while gliding around on its own

export interface WormInnerQuadrantBounds {
	/** 0=NE, 1=SE, 2=SW, 3=NW (matches POWER_COLLECTORS[0..3] and mini-game round 0..3). */
	readonly round: number;
	readonly quadrant: 'NE' | 'SE' | 'SW' | 'NW';
	readonly minGX: number;
	readonly maxGX: number;
	readonly minGZ: number;
	readonly maxGZ: number;
	readonly centerGX: number;
	readonly centerGZ: number;
	readonly centerWorldX: number;
	readonly centerWorldZ: number;
}

/**
 * Playfield bounds for each of the 4 inner-square Worm Hunt rounds (strictly inside the
 * 3-lane boulevard dividers [50..52], [99..101], [148..150]; excludes the Reactor forcefield
 * [83..117], Reactor 2-lane speedpad ring [81..82]/[118..119], and the quadrant's Power Collector).
 */
export const WORM_INNER_QUADRANT_BOUNDS: readonly WormInnerQuadrantBounds[] = [
	{ round: 0, quadrant: 'NE', minGX: 102, maxGX: 147, minGZ: 53, maxGZ: 98, centerGX: 125, centerGZ: 75, centerWorldX: 125, centerWorldZ: -125 },
	{ round: 1, quadrant: 'SE', minGX: 102, maxGX: 147, minGZ: 102, maxGZ: 147, centerGX: 125, centerGZ: 125, centerWorldX: 125, centerWorldZ: 125 },
	{ round: 2, quadrant: 'SW', minGX: 53, maxGX: 98, minGZ: 102, maxGZ: 147, centerGX: 75, centerGZ: 125, centerWorldX: -125, centerWorldZ: 125 },
	{ round: 3, quadrant: 'NW', minGX: 53, maxGX: 98, minGZ: 53, maxGZ: 98, centerGX: 75, centerGZ: 75, centerWorldX: -125, centerWorldZ: -125 }
];

export function isGridInWormInnerQuadrant(round: number, gx: number, gz: number): boolean {
	const b = WORM_INNER_QUADRANT_BOUNDS[round];
	if (!b) return false;
	return gx >= b.minGX && gx <= b.maxGX && gz >= b.minGZ && gz <= b.maxGZ;
}

/** Flat mini-game spire rewards (N players claim the lowest N prizes). */
export const MINIGAME_ORDER_POINTS = [20000, 15000, 10000, 5000] as const;
export const MINIGAME_ORDER_LABELS = ['1st', '2nd', '3rd', '4th'] as const;

/** Computes the flat lowest-N mini-game reward given the number of unclaimed spires right before claiming. */
export function computeMinigamePrizePoints(remainingUnclaimedBeforeClaim: number): number {
	const prizeIdx = Math.min(
		MINIGAME_ORDER_POINTS.length - 1,
		Math.max(0, MINIGAME_ORDER_POINTS.length - remainingUnclaimedBeforeClaim)
	);
	return MINIGAME_ORDER_POINTS[prizeIdx];
}

export interface GridSquareRegion {
	index: number; // 0..11 clockwise outer squares starting at 11 o'clock, 12 = Center Court 2x2
	isOuter: boolean;
	clockLabel: string;
	col: number; // 0..3 (or 1 for Center Court)
	row: number; // 0..3 (or 1 for Center Court)
	minX: number;
	maxX: number;
	minZ: number;
	maxZ: number;
	sizeX: number;
	sizeZ: number;
	centerX: number;
	centerZ: number;
	minGX: number;
	maxGX: number;
	minGZ: number;
	maxGZ: number;
	centerGX: number;
	centerGZ: number;
}

function makeOuterSquare(index: number, col: number, row: number, clockLabel: string): GridSquareRegion {
	const minX = -500 + col * 250;
	const maxX = minX + 250;
	const minZ = -500 + row * 250;
	const maxZ = minZ + 250;
	const minGX = col * 50;
	const maxGX = minGX + 50;
	const minGZ = row * 50;
	const maxGZ = minGZ + 50;
	return {
		index,
		isOuter: true,
		clockLabel,
		col,
		row,
		minX,
		maxX,
		minZ,
		maxZ,
		sizeX: 250,
		sizeZ: 250,
		centerX: minX + 125,
		centerZ: minZ + 125,
		minGX,
		maxGX,
		minGZ,
		maxGZ,
		centerGX: minGX + 25,
		centerGZ: minGZ + 25
	};
}

function makeInnerSquare(index: number, col: number, row: number, clockLabel: string): GridSquareRegion {
	const minX = -500 + col * 250;
	const maxX = minX + 250;
	const minZ = -500 + row * 250;
	const maxZ = minZ + 250;
	const minGX = col * 50;
	const maxGX = minGX + 50;
	const minGZ = row * 50;
	const maxGZ = minGZ + 50;
	return {
		index,
		isOuter: false,
		clockLabel,
		col,
		row,
		minX,
		maxX,
		minZ,
		maxZ,
		sizeX: 250,
		sizeZ: 250,
		centerX: minX + 125,
		centerZ: minZ + 125,
		minGX,
		maxGX,
		minGZ,
		maxGZ,
		centerGX: minGX + 25,
		centerGZ: minGZ + 25
	};
}

/**
 * 16 independent 250x250 grid regions:
 *  0..11: 12 outer squares in clockwise order starting at 11 o'clock (North center-left)
 *  12..15: 4 inner Center Court squares matching POWER_COLLECTORS[0..3] & Worm Rounds 0..3:
 *    12 = NE (col 2, row 1), 13 = SE (col 2, row 2), 14 = SW (col 1, row 2), 15 = NW (col 1, row 1)
 */
export const GRID_SQUARES: readonly GridSquareRegion[] = [
	makeOuterSquare(0, 1, 0, '11:00'),
	makeOuterSquare(1, 2, 0, '1:00'),
	makeOuterSquare(2, 3, 0, '2:00'),
	makeOuterSquare(3, 3, 1, '3:00'),
	makeOuterSquare(4, 3, 2, '4:00'),
	makeOuterSquare(5, 3, 3, '5:00'),
	makeOuterSquare(6, 2, 3, '5:30'),
	makeOuterSquare(7, 1, 3, '6:30'),
	makeOuterSquare(8, 0, 3, '7:00'),
	makeOuterSquare(9, 0, 2, '8:00'),
	makeOuterSquare(10, 0, 1, '9:00'),
	makeOuterSquare(11, 0, 0, '10:00'),
	makeInnerSquare(12, 2, 1, 'INNER NE'),
	makeInnerSquare(13, 2, 2, 'INNER SE'),
	makeInnerSquare(14, 1, 2, 'INNER SW'),
	makeInnerSquare(15, 1, 1, 'INNER NW')
];

const COL_ROW_TO_SQUARE: readonly (readonly number[])[] = [
	[11, 0, 1, 2],
	[10, 15, 12, 3],
	[9, 14, 13, 4],
	[8, 7, 6, 5]
];

/** Maps any world coordinate (wx, wz) deterministically to its region index 0..12. */
export function getSquareIndexForWorld(wx: number, wz: number): number {
	const col = wx < -250 ? 0 : wx < 0 ? 1 : wx < 250 ? 2 : 3;
	const row = wz < -250 ? 0 : wz < 0 ? 1 : wz < 250 ? 2 : 3;
	return COL_ROW_TO_SQUARE[row][col];
}

/** Maps any grid intersection (gx, gz) deterministically to its region index 0..12. */
export function getSquareIndexForGrid(gx: number, gz: number): number {
	return getSquareIndexForWorld(psGridToWorld(gx), psGridToWorld(gz));
}

export interface ShortWallCell {
	squareIndex: number;
	gx: number;
	gz: number;
	worldX: number;
	worldZ: number;
	palette: number;
}

export interface MinigameSpawnSpec {
	slot: number;
	gx: number;
	gz: number;
	worldX: number;
	worldZ: number;
	/** CARDINAL_DIR numeric value: 0=DOWN(+Z), 1=RIGHT(+X), 2=UP(-Z), 3=LEFT(-X). */
	dir: number;
	onSpeedpad: boolean;
}

export interface MinigameSpireSpec {
	slot: number;
	gx: number;
	gz: number;
	worldX: number;
	worldZ: number;
}

export interface CustomSpeedpadSegment {
	axis: 'x' | 'z';
	lane: number; // gz if axis === 'x', gx if axis === 'z'
	from: number; // minGX or minGZ
	to: number;   // maxGX or maxGZ
}

export interface OuterSquareLayoutSpec {
	squareIndex: number; // 0..11
	name: string;
	spawns: readonly [MinigameSpawnSpec, MinigameSpawnSpec, MinigameSpawnSpec, MinigameSpawnSpec];
	spires: readonly [MinigameSpireSpec, MinigameSpireSpec, MinigameSpireSpec, MinigameSpireSpec];
	speedpadSegments: readonly CustomSpeedpadSegment[];
}

export interface PerimeterMinigameSpec {
	round: number; // 0..3
	name: string;
	countdownSec: number;
	/** Index into POWER_COLLECTORS (0=NE, 1=SE, 2=SW, 3=NW) receiving all 3 spires for this game. */
	collectorIndex: number;
	/** The 3 spire squares visited in order (stage 0 -> 1 -> 2), each at (target - 3 + 12) % 12. */
	spireSquares: readonly [number, number, number];
	/** The 3 adjacent L-quadrant outer squares powered up on round completion. */
	targetSquares: readonly [number, number, number];
	/** 4 objective spires for each of the 3 stages (spiresByStage[stage][slot]). */
	spiresByStage: readonly [
		readonly [MinigameSpireSpec, MinigameSpireSpec, MinigameSpireSpec, MinigameSpireSpec],
		readonly [MinigameSpireSpec, MinigameSpireSpec, MinigameSpireSpec, MinigameSpireSpec],
		readonly [MinigameSpireSpec, MinigameSpireSpec, MinigameSpireSpec, MinigameSpireSpec]
	];
	/** 4 debug/initial spawns leading into spireSquares[0]. */
	spawns: readonly [MinigameSpawnSpec, MinigameSpawnSpec, MinigameSpawnSpec, MinigameSpawnSpec];
}

export interface BuildingFootprintLike {
	type: 'box' | 'cylinder' | 'lshape';
	minX: number;
	maxX: number;
	minZ: number;
	maxZ: number;
	centerX?: number;
	centerZ?: number;
	radius?: number;
	rects?: { minX: number; maxX: number; minZ: number; maxZ: number }[];
}

function pointInsideBuildingLike(b: BuildingFootprintLike, wx: number, wz: number, margin = 0.2): boolean {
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

/** Tests whether grid cell (gx, gz) lies inside any of the 4 inner-square Power Collectors (r = 2 grid cells). */
export function isGridInsidePowerCollector(gx: number, gz: number, extraRadius = 0): boolean {
	const r = POWER_COLLECTOR_RADIUS_GRID + extraRadius;
	const rSq = r * r;
	for (let c = 0; c < POWER_COLLECTORS.length; c++) {
		const col = POWER_COLLECTORS[c];
		const dx = gx - col.gx;
		const dz = gz - col.gz;
		if (dx * dx + dz * dz <= rSq) {
			return true;
		}
	}
	return false;
}

/** Tests whether world point (wx, wz) lies within any of the 4 inner-square Power Collector footprints. */
export function isWorldInsidePowerCollector(wx: number, wz: number, extraMargin = 0): boolean {
	const r = POWER_COLLECTOR_RADIUS_WORLD + extraMargin;
	const rSq = r * r;
	for (let c = 0; c < POWER_COLLECTORS.length; c++) {
		const col = POWER_COLLECTORS[c];
		const dx = wx - col.worldX;
		const dz = wz - col.worldZ;
		if (dx * dx + dz * dz <= rSq) {
			return true;
		}
	}
	return false;
}

// Direction constants matching CARDINAL_DIR in gridDefs.ts
const DIR_DOWN = 0;  // +Z (South)
const DIR_RIGHT = 1; // +X (East)
const DIR_UP = 2;    // -Z (North)
const DIR_LEFT = 3;  // -X (West)

/** Local-square orthogonal wall line segment (lx, lz in [4..46] strictly inside the 50x50 square). */
interface LocalWallLine {
	x0: number;
	z0: number;
	x1: number;
	z1: number;
}

/** Local-square custom speedpad corridor segment (width=2 emits parallel lanes [lane, lane+1]). */
interface LocalPadLine {
	axis: 'x' | 'z';
	lane: number;
	from: number;
	to: number;
	width?: number;
}

interface RawSquareLayout {
	squareIndex: number;
	name: string;
	palette: number;
	countdownSec: number;
	/** Local wall polylines strictly inside [4..46] x [4..46] (never outside square). */
	walls: readonly LocalWallLine[];
	/** Custom speedpad segments in global grid coordinates (may bridge X-1 -> X cleanly). */
	pads: readonly CustomSpeedpadSegment[];
	/** Local speedpad segments inside this square (converted via minGX/minGZ). */
	localPads: readonly LocalPadLine[];
	/** 4 spawn definitions in global grid coords (in square X-1, or Center Reactor for X=0). */
	spawns: readonly [
		{ gx: number; gz: number; dir: number; onSpeedpad: boolean },
		{ gx: number; gz: number; dir: number; onSpeedpad: boolean },
		{ gx: number; gz: number; dir: number; onSpeedpad: boolean },
		{ gx: number; gz: number; dir: number; onSpeedpad: boolean }
	];
	/** 4 objective spire definitions in local square coords (converted to global gx/gz inside Square X). */
	localSpires: readonly [
		{ lx: number; lz: number },
		{ lx: number; lz: number },
		{ lx: number; lz: number },
		{ lx: number; lz: number }
	];
}

/**
 * 12 distinct, spacious, building-to-building perimeter mini-game layouts (clockwise 0..11).
 *
 * Every outer 50x50 square has an exact 3x3 perimeter ring of 8 buildings around a wide
 * ~24x24 (120m x 120m) open interior plaza and Center Power Collector (r=2 around (25,25)),
 * with 2 wide 7-to-9 cell building-free alleys along X and 2 along Z:
 *   col 0 (SQ 8..11):  ringW=10, ringE=45 | alleys X=[16..23] (20), [33..39] (36) | padW=4,  padE=51
 *   col 1 (SQ 0, 7):   ringW=8,  ringE=43 | alleys X=[14..20] (17), [30..37] (34) | padW=2,  padE=49
 *   col 2 (SQ 1, 6):   ringW=7,  ringE=42 | alleys X=[13..20] (16), [30..36] (33) | padW=1,  padE=48
 *   col 3 (SQ 2..5):   ringW=5,  ringE=40 | alleys X=[11..17] (14), [27..34] (31) | padW=-1, padE=46
 *   row 0 (SQ 0..2,11):ringN=8,  ringS=45 | alleys Z=[14..21] (18), [31..39] (35) | padN=2,  padS=51
 *   row 1 (SQ 3, 10):  ringN=8,  ringS=43 | alleys Z=[14..20] (17), [30..37] (34) | padN=2,  padS=49
 *   row 2 (SQ 4, 9):   ringN=7,  ringS=42 | alleys Z=[13..20] (16), [30..36] (33) | padN=1,  padS=48
 *   row 3 (SQ 5..8):   ringN=5,  ringS=42 | alleys Z=[11..19] (15), [29..36] (33) | padN=-1, padS=48
 *
 * Design invariants enforced across all 12 sectors:
 * - Short walls expand outward onto the real building rings (running from building to building)
 *   and keep the central plazas spacious and uncluttered.
 * - Every custom speedpad lane runs cleanly through inter-building alleys and terminates ONLY
 *   at a perpendicular joining speedpad (L-corner, T-junction, or 4-way intersection) — never
 *   dead-ending in front of a building, short wall, or power collector.
 */
const RAW_SQUARE_LAYOUTS: readonly RawSquareLayout[] = [
	// =========================================================================
	// Square 0 (11:00, col=1, row=0: gx 50..100, gz 0..50) — CENTER BREAKOUT
	// Round 0 spawns at Center Reactor on empty Square 0; its permanent walls
	// rise when Round 11 powers up Square 0.
	// =========================================================================
	{
		squareIndex: 0,
		name: 'CENTER BREAKOUT',
		palette: 0,
		countdownSec: 32,
		walls: [
			// Building-to-building flank seals on W-South and N-East gaps (extend into flanking buildings to auto-clip flush!)
			{ x0: 8, z0: 27, x1: 8, z1: 45 },
			{ x0: 26, z0: 8, x1: 42, z1: 8 },
			// Clean sculptural N/S central monoliths docked directly into N & S center buildings
			{ x0: 25, z0: 10, x1: 25, z1: 15 },
			{ x0: 25, z0: 38, x1: 25, z1: 44 }
		],
		pads: [],
		localPads: [
			// Continuous dual-lane N-S alley feeders meeting North Seam (gz=2) & North Divider (gz=51)
			{ axis: 'z', lane: 16, width: 2, from: 2, to: 51 },
			{ axis: 'z', lane: 33, width: 2, from: 17, to: 51 },
			// Twin dual-lane Eastbound expressways flowing cleanly across Grand Ave (gx=99..101) into Square 1
			{ axis: 'x', lane: 17, width: 2, from: 2, to: 51 },
			{ axis: 'x', lane: 34, width: 2, from: 16, to: 51 }
		],
		spawns: [
			// 4 fair Center Reactor launch bays facing North toward Square 0 (2 on North Grand Ave speedpads, 2 off-pad)
			{ gx: 99, gz: 82, dir: DIR_UP, onSpeedpad: true },
			{ gx: 101, gz: 82, dir: DIR_UP, onSpeedpad: true },
			{ gx: 95, gz: 87, dir: DIR_UP, onSpeedpad: false },
			{ gx: 91, gz: 87, dir: DIR_UP, onSpeedpad: false }
		],
		localSpires: [
			{ lx: 17, lz: 18 },
			{ lx: 34, lz: 18 },
			{ lx: 17, lz: 35 },
			{ lx: 34, lz: 35 }
		]
	},

	// =========================================================================
	// Square 1 (1:00, col=2, row=0: gx 100..150, gz 0..50) — THE FUNNEL
	// 4 lanes enter from Grand Ave, merge symmetrically into 2 spacious express
	// lanes flanking the collector, then diverge cleanly into 4 spire lanes.
	// =========================================================================
	{
		squareIndex: 1,
		name: 'THE FUNNEL',
		palette: 1,
		countdownSec: 28,
		walls: [
			// Building-to-building North-West & South-West ramparts framing the funnel entry
			{ x0: 8, z0: 8, x1: 25, z1: 8 },
			{ x0: 8, z0: 45, x1: 25, z1: 45 }
		],
		pads: [],
		localPads: [
			// 4-group entry from Grand Ave (lx=-1 => gx=99) merging at lx=16..17 into twin dual-lane expressways (lz=17..18, 34..35)
			{ axis: 'x', lane: 15, from: -1, to: 17 },
			{ axis: 'x', lane: 17, width: 2, from: -1, to: 48 },
			{ axis: 'x', lane: 34, width: 2, from: -1, to: 48 },
			{ axis: 'x', lane: 38, from: -1, to: 17 },
			// Dual-lane vertical collector merge bar (lx=16..17) and full-height exit distributor (lx=32..33)
			{ axis: 'z', lane: 16, width: 2, from: 15, to: 38 },
			{ axis: 'z', lane: 32, width: 2, from: 2, to: 51 },
			// Diverging exit wings joining cleanly onto East Divider (lx=48 => gx=148)
			{ axis: 'x', lane: 15, from: 32, to: 48 },
			{ axis: 'x', lane: 38, from: 32, to: 48 }
		],
		spawns: [
			// Spawned in Square 0 facing East (2 on speedpads, 2 off speedpads with long clear runways)
			{ gx: 84, gz: 18, dir: DIR_RIGHT, onSpeedpad: true },
			{ gx: 84, gz: 35, dir: DIR_RIGHT, onSpeedpad: true },
			{ gx: 76, gz: 21, dir: DIR_RIGHT, onSpeedpad: false },
			{ gx: 76, gz: 32, dir: DIR_RIGHT, onSpeedpad: false }
		],
		localSpires: [
			{ lx: 38, lz: 15 },
			{ lx: 38, lz: 18 },
			{ lx: 38, lz: 35 },
			{ lx: 38, lz: 38 }
		]
	},

	// =========================================================================
	// Square 2 (2:00, col=3, row=0: gx 150..200, gz 0..50) — CORNER FORTRESS
	// Full building-to-building perimeter enclosure with exactly 4 fortified
	// gates (1 per side) opening into a wide, uncluttered 120m x 130m courtyard.
	// =========================================================================
	{
		squareIndex: 2,
		name: 'CORNER FORTRESS',
		palette: 2,
		countdownSec: 32,
		walls: [
			// North wall (ringN=8): seal NW--N flush, leave 4-cell North Gate at lx=29..32
			{ x0: 6, z0: 8, x1: 28, z1: 8 },
			{ x0: 33, z0: 8, x1: 40, z1: 8 },
			// West wall (ringW=5): leave 4-cell West Gate at lz=16..19, seal W--SW flush
			{ x0: 5, z0: 9, x1: 5, z1: 15 },
			{ x0: 5, z0: 20, x1: 5, z1: 44 },
			// East wall (ringE=40): seal NE--E flush, leave 4-cell East Gate at lz=33..36
			{ x0: 40, z0: 9, x1: 40, z1: 32 },
			{ x0: 40, z0: 37, x1: 40, z1: 44 },
			// South wall (ringS=45): leave 4-cell South Gate at lx=13..16, seal S--SE flush
			{ x0: 6, z0: 45, x1: 12, z1: 45 },
			{ x0: 17, z0: 45, x1: 40, z1: 45 }
		],
		pads: [],
		localPads: [
			// 4 dual-lane gate feeder corridors joining seamlessly into the spacious interior courtyard ring
			{ axis: 'x', lane: 17, width: 2, from: -1, to: 31 },
			{ axis: 'x', lane: 34, width: 2, from: 14, to: 47 },
			{ axis: 'z', lane: 30, width: 2, from: 2, to: 35 },
			{ axis: 'z', lane: 14, width: 2, from: 17, to: 51 }
		],
		spawns: [
			// Spawned in Square 1 facing East (2 on speedpads, 2 off speedpads)
			{ gx: 133, gz: 18, dir: DIR_RIGHT, onSpeedpad: true },
			{ gx: 133, gz: 35, dir: DIR_RIGHT, onSpeedpad: true },
			{ gx: 126, gz: 16, dir: DIR_RIGHT, onSpeedpad: false },
			{ gx: 126, gz: 37, dir: DIR_RIGHT, onSpeedpad: false }
		],
		localSpires: [
			{ lx: 14, lz: 18 },
			{ lx: 31, lz: 18 },
			{ lx: 31, lz: 35 },
			{ lx: 14, lz: 35 }
		]
	},

	// =========================================================================
	// Square 3 (3:00, col=3, row=1: gx 150..200, gz 50..100) — ASYMMETRIC SWITCHBACK
	// Building-to-building gates funnel southbound racers in on the West alley,
	// sweep East across the spacious central plaza, and exit via the East alley.
	// =========================================================================
	{
		squareIndex: 3,
		name: 'ASYMMETRIC SWITCHBACK',
		palette: 3,
		countdownSec: 30,
		walls: [
			// Building-to-building diagonal gate seals forcing a wide, high-speed S-sweep
			{ x0: 22, z0: 8, x1: 40, z1: 8 },
			{ x0: 5, z0: 43, x1: 22, z1: 43 },
			{ x0: 5, z0: 26, x1: 5, z1: 43 },
			{ x0: 40, z0: 8, x1: 40, z1: 25 },
			// Clean central piers docked into N & S center buildings
			{ x0: 22, z0: 9, x1: 22, z1: 14 },
			{ x0: 22, z0: 37, x1: 22, z1: 42 }
		],
		pads: [],
		localPads: [
			// Dual-lane high-speed S-switchback highway + West/East flanking entries (all ends join perpendicularly)
			{ axis: 'z', lane: 14, width: 2, from: 2, to: 34 },
			{ axis: 'x', lane: 16, width: 2, from: -1, to: 31 },
			{ axis: 'x', lane: 33, width: 2, from: 14, to: 47 },
			{ axis: 'z', lane: 30, width: 2, from: 16, to: 49 }
		],
		spawns: [
			// Spawned in Square 2 facing South (mix of speedpads & courtyard off-pad)
			{ gx: 164, gz: 35, dir: DIR_DOWN, onSpeedpad: true },
			{ gx: 197, gz: 35, dir: DIR_DOWN, onSpeedpad: true },
			{ gx: 166, gz: 26, dir: DIR_DOWN, onSpeedpad: false },
			{ gx: 162, gz: 26, dir: DIR_DOWN, onSpeedpad: false }
		],
		localSpires: [
			{ lx: 14, lz: 17 },
			{ lx: 31, lz: 17 },
			{ lx: 14, lz: 34 },
			{ lx: 31, lz: 34 }
		]
	},

	// =========================================================================
	// Square 4 (4:00, col=3, row=2: gx 150..200, gz 100..150) — LABYRINTH GRID
	// Open-air architectural pinwheel built from building-to-building wing walls
	// with 4 offset cardinal gates and generous multi-lane interior avenues.
	// =========================================================================
	{
		squareIndex: 4,
		name: 'LABYRINTH GRID',
		palette: 0,
		countdownSec: 32,
		walls: [
			// Pinwheel outer building-to-building wall seals (1 wide open avenue per side)
			{ x0: 6, z0: 7, x1: 22, z1: 7 },
			{ x0: 40, z0: 26, x1: 40, z1: 42 },
			{ x0: 22, z0: 42, x1: 40, z1: 42 },
			{ x0: 5, z0: 8, x1: 5, z1: 25 },
			// Balanced interior baffle piers docked into N & S center buildings (well clear of alleys)
			{ x0: 22, z0: 8, x1: 22, z1: 13 },
			{ x0: 22, z0: 36, x1: 22, z1: 41 },
			{ x0: 18, z0: 25, x1: 20, z1: 25 }
		],
		pads: [],
		localPads: [
			// Interlocking dual-lane pinwheel express ring connecting all 4 open cardinal building alleys
			{ axis: 'z', lane: 30, width: 2, from: 1, to: 34 },
			{ axis: 'x', lane: 16, width: 2, from: 14, to: 47 },
			{ axis: 'x', lane: 33, width: 2, from: -1, to: 31 },
			{ axis: 'z', lane: 14, width: 2, from: 16, to: 48 }
		],
		spawns: [
			// Spawned in Square 3 facing South (2 on speedpads, 2 off speedpads)
			{ gx: 181, gz: 84, dir: DIR_DOWN, onSpeedpad: true },
			{ gx: 197, gz: 84, dir: DIR_DOWN, onSpeedpad: true },
			{ gx: 179, gz: 76, dir: DIR_DOWN, onSpeedpad: false },
			{ gx: 183, gz: 76, dir: DIR_DOWN, onSpeedpad: false }
		],
		localSpires: [
			{ lx: 31, lz: 16 },
			{ lx: 14, lz: 16 },
			{ lx: 31, lz: 33 },
			{ lx: 14, lz: 33 }
		]
	},

	// =========================================================================
	// Square 5 (5:00, col=3, row=3: gx 150..200, gz 150..200) — BOTTLENECK CROSS
	// SE corner turn armored on the outside by building-to-building walls,
	// channeling southbound traffic cleanly around the collector toward Square 6.
	// =========================================================================
	{
		squareIndex: 5,
		name: 'BOTTLENECK CROSS',
		palette: 1,
		countdownSec: 30,
		walls: [
			// Building-to-building SE outer bank walls deflecting traffic cleanly West
			{ x0: 40, z0: 7, x1: 40, z1: 24 },
			{ x0: 22, z0: 42, x1: 40, z1: 42 },
			// Crisp fortified gateway piers docked to North buildings (leaving spacious 5-cell throats)
			{ x0: 6, z0: 5, x1: 11, z1: 5 },
			{ x0: 17, z0: 5, x1: 28, z1: 5 },
			{ x0: 34, z0: 5, x1: 40, z1: 5 },
			// Symmetrical short center-building docking buttresses
			{ x0: 6, z0: 24, x1: 10, z1: 24 },
			{ x0: 35, z0: 24, x1: 40, z1: 24 }
		],
		pads: [],
		localPads: [
			// Dual-lane North-to-West sweeping turnways + South Seam & East Outer Blvd escapes
			{ axis: 'z', lane: 14, width: 2, from: -1, to: 48 },
			{ axis: 'z', lane: 30, width: 2, from: -1, to: 33 },
			{ axis: 'x', lane: 15, width: 2, from: -1, to: 31 },
			{ axis: 'x', lane: 32, width: 2, from: -1, to: 47 }
		],
		spawns: [
			// Spawned in Square 4 facing South (2 on speedpads, 2 off speedpads)
			{ gx: 164, gz: 133, dir: DIR_DOWN, onSpeedpad: true },
			{ gx: 197, gz: 133, dir: DIR_DOWN, onSpeedpad: true },
			{ gx: 166, gz: 126, dir: DIR_DOWN, onSpeedpad: false },
			{ gx: 162, gz: 126, dir: DIR_DOWN, onSpeedpad: false }
		],
		localSpires: [
			{ lx: 14, lz: 15 },
			{ lx: 31, lz: 15 },
			{ lx: 14, lz: 33 },
			{ lx: 31, lz: 33 }
		]
	},

	// =========================================================================
	// Square 6 (5:30, col=2, row=3: gx 100..150, gz 150..200) — TWIN CITADELS
	// Unbroken North & South building-to-building citadel ramparts framing a
	// commanding, wide-open twin East-West expressway canyon.
	// =========================================================================
	{
		squareIndex: 6,
		name: 'TWIN CITADELS',
		palette: 2,
		countdownSec: 30,
		walls: [
			// Unbroken North & South Citadel Ramparts (building-to-building NW--N--NE and SW--S--SE)
			{ x0: 7, z0: 5, x1: 42, z1: 5 },
			{ x0: 7, z0: 42, x1: 42, z1: 42 },
			// Central N/S divider fins docked cleanly into N & S center buildings
			{ x0: 25, z0: 6, x1: 25, z1: 11 },
			{ x0: 25, z0: 36, x1: 25, z1: 40 }
		],
		pads: [],
		localPads: [
			// Wide dual-lane East-West expressways bridged by dual-lane internal cross-connectors
			{ axis: 'x', lane: 15, width: 2, from: 1, to: 48 },
			{ axis: 'x', lane: 32, width: 2, from: 1, to: 48 },
			{ axis: 'z', lane: 16, width: 2, from: 15, to: 33 },
			{ axis: 'z', lane: 32, width: 2, from: 15, to: 33 }
		],
		spawns: [
			// Spawned in Square 5 facing West (2 on speedpads, 2 off speedpads)
			{ gx: 164, gz: 165, dir: DIR_LEFT, onSpeedpad: true },
			{ gx: 164, gz: 183, dir: DIR_LEFT, onSpeedpad: true },
			{ gx: 170, gz: 168, dir: DIR_LEFT, onSpeedpad: false },
			{ gx: 170, gz: 180, dir: DIR_LEFT, onSpeedpad: false }
		],
		localSpires: [
			{ lx: 33, lz: 15 },
			{ lx: 16, lz: 15 },
			{ lx: 33, lz: 33 },
			{ lx: 16, lz: 33 }
		]
	},

	// =========================================================================
	// Square 7 (6:30, col=1, row=3: gx 50..100, gz 150..200) — SPLIT TRIDENT
	// Twin incoming lanes split asymmetrically into 3 spacious prongs (North
	// Divider, West Vault Express, and South Seam Flank) framed by outer walls.
	// =========================================================================
	{
		squareIndex: 7,
		name: 'SPLIT TRIDENT',
		palette: 3,
		countdownSec: 30,
		walls: [
			// Building-to-building wall seals guiding the 3-prong trident split
			{ x0: 8, z0: 25, x1: 8, z1: 41 },
			{ x0: 25, z0: 5, x1: 43, z1: 5 },
			// Clean trident splitter piers docked into W, N & S center buildings
			{ x0: 9, z0: 24, x1: 13, z1: 24 },
			{ x0: 25, z0: 6, x1: 25, z1: 11 },
			{ x0: 25, z0: 36, x1: 25, z1: 41 }
		],
		pads: [],
		localPads: [
			// 3-prong diverging dual-lane speedpad network (every end meets a perpendicular lane)
			{ axis: 'x', lane: 15, width: 2, from: 2, to: 49 },
			{ axis: 'x', lane: 32, width: 2, from: 16, to: 49 },
			{ axis: 'z', lane: 33, width: 2, from: 15, to: 48 },
			{ axis: 'z', lane: 16, width: 2, from: -1, to: 48 }
		],
		spawns: [
			// Spawned in Square 6 facing West (2 on speedpads, 2 off speedpads)
			{ gx: 116, gz: 165, dir: DIR_LEFT, onSpeedpad: true },
			{ gx: 116, gz: 183, dir: DIR_LEFT, onSpeedpad: true },
			{ gx: 123, gz: 169, dir: DIR_LEFT, onSpeedpad: false },
			{ gx: 123, gz: 179, dir: DIR_LEFT, onSpeedpad: false }
		],
		localSpires: [
			{ lx: 17, lz: 15 },
			{ lx: 34, lz: 15 },
			{ lx: 17, lz: 33 },
			{ lx: 34, lz: 33 }
		]
	},

	// =========================================================================
	// Square 8 (7:00, col=0, row=3: gx 0..50, gz 150..200) — FOUR-GATE VAULT
	// Full building-to-building perimeter vault enclosure with exactly 4 wide
	// fortified gates opening into a spacious 120m x 130m interior arena.
	// =========================================================================
	{
		squareIndex: 8,
		name: 'FOUR-GATE VAULT',
		palette: 0,
		countdownSec: 34,
		walls: [
			// East wall (ringE=45): leave 4-cell East Gate at lz=14..17, seal E--SE flush
			{ x0: 45, z0: 6, x1: 45, z1: 13 },
			{ x0: 45, z0: 18, x1: 45, z1: 41 },
			// South wall (ringS=42): seal SW--S flush, leave 4-cell South Gate at lx=34..37
			{ x0: 11, z0: 42, x1: 33, z1: 42 },
			{ x0: 38, z0: 42, x1: 44, z1: 42 },
			// West wall (ringW=10): seal NW--W flush, leave 4-cell West Gate at lz=31..34
			{ x0: 10, z0: 6, x1: 10, z1: 30 },
			{ x0: 10, z0: 35, x1: 10, z1: 41 },
			// North wall (ringN=5): leave 4-cell North Gate at lx=18..21, seal N--NE flush
			{ x0: 11, z0: 5, x1: 17, z1: 5 },
			{ x0: 22, z0: 5, x1: 44, z1: 5 }
		],
		pads: [],
		localPads: [
			// 4 dual-lane gate feeder corridors joining cleanly into the spacious vault courtyard ring
			{ axis: 'x', lane: 15, width: 2, from: 19, to: 51 },
			{ axis: 'x', lane: 32, width: 2, from: 3, to: 36 },
			{ axis: 'z', lane: 19, width: 2, from: -1, to: 33 },
			{ axis: 'z', lane: 35, width: 2, from: 15, to: 48 }
		],
		spawns: [
			// Spawned in Square 7 facing West (mix of speedpads & off-pad)
			{ gx: 67, gz: 165, dir: DIR_LEFT, onSpeedpad: true },
			{ gx: 67, gz: 198, dir: DIR_LEFT, onSpeedpad: true },
			{ gx: 72, gz: 169, dir: DIR_LEFT, onSpeedpad: false },
			{ gx: 72, gz: 179, dir: DIR_LEFT, onSpeedpad: false }
		],
		localSpires: [
			{ lx: 36, lz: 15 },
			{ lx: 20, lz: 15 },
			{ lx: 36, lz: 33 },
			{ lx: 20, lz: 33 }
		]
	},

	// =========================================================================
	// Square 9 (8:00, col=0, row=2: gx 0..50, gz 100..150) — SERPENTINE S-BENDS
	// Wide, flowing northbound S-curve shaped by outer building-to-building walls.
	// =========================================================================
	{
		squareIndex: 9,
		name: 'SERPENTINE S-BENDS',
		palette: 1,
		countdownSec: 32,
		walls: [
			// Building-to-building diagonal seals creating a broad, high-speed northbound S-curve
			{ x0: 28, z0: 42, x1: 45, z1: 42 },
			{ x0: 11, z0: 7, x1: 28, z1: 7 },
			{ x0: 10, z0: 8, x1: 10, z1: 25 },
			{ x0: 45, z0: 25, x1: 45, z1: 42 },
			// Clean central piers docked into N & S center buildings
			{ x0: 28, z0: 8, x1: 28, z1: 13 },
			{ x0: 28, z0: 36, x1: 28, z1: 41 }
		],
		pads: [],
		localPads: [
			// Continuous dual-lane serpentine circuit joining South Divider, West Outer Blvd, West Divider & Grand Ave
			{ axis: 'z', lane: 19, width: 2, from: 16, to: 48 },
			{ axis: 'x', lane: 16, width: 2, from: 19, to: 51 },
			{ axis: 'x', lane: 33, width: 2, from: 3, to: 36 },
			{ axis: 'z', lane: 35, width: 2, from: 1, to: 34 }
		],
		spawns: [
			// Spawned in Square 8 facing North (mix of speedpads & vault courtyard off-pad)
			{ gx: 20, gz: 165, dir: DIR_UP, onSpeedpad: true },
			{ gx: 3, gz: 168, dir: DIR_UP, onSpeedpad: true },
			{ gx: 22, gz: 175, dir: DIR_UP, onSpeedpad: false },
			{ gx: 18, gz: 175, dir: DIR_UP, onSpeedpad: false }
		],
		localSpires: [
			{ lx: 20, lz: 33 },
			{ lx: 36, lz: 33 },
			{ lx: 20, lz: 16 },
			{ lx: 36, lz: 16 }
		]
	},

	// =========================================================================
	// Square 10 (9:00, col=0, row=1: gx 0..50, gz 50..100) — DIAMOND BASTION
	// Mirrored building-to-building bastion walls guiding racers back West across
	// a wide open plaza toward Square 11's South gate.
	// =========================================================================
	{
		squareIndex: 10,
		name: 'DIAMOND BASTION',
		palette: 2,
		countdownSec: 32,
		walls: [
			// Mirrored building-to-building bastion walls
			{ x0: 11, z0: 43, x1: 28, z1: 43 },
			{ x0: 28, z0: 8, x1: 45, z1: 8 },
			{ x0: 10, z0: 9, x1: 10, z1: 25 },
			{ x0: 45, z0: 25, x1: 45, z1: 42 },
			// Clean bastion divider piers docked into N & S center buildings
			{ x0: 28, z0: 9, x1: 28, z1: 14 },
			{ x0: 28, z0: 37, x1: 28, z1: 42 }
		],
		pads: [],
		localPads: [
			// Mirrored dual-lane sweeping expressway joining Grand Ave, West Outer Blvd, West Divider & North Divider
			{ axis: 'z', lane: 35, width: 2, from: 16, to: 49 },
			{ axis: 'x', lane: 16, width: 2, from: 19, to: 51 },
			{ axis: 'x', lane: 33, width: 2, from: 3, to: 36 },
			{ axis: 'z', lane: 19, width: 2, from: 2, to: 34 }
		],
		spawns: [
			// Spawned in Square 9 facing North (2 on speedpads, 2 off speedpads)
			{ gx: 36, gz: 116, dir: DIR_UP, onSpeedpad: true },
			{ gx: 3, gz: 116, dir: DIR_UP, onSpeedpad: true },
			{ gx: 34, gz: 124, dir: DIR_UP, onSpeedpad: false },
			{ gx: 38, gz: 124, dir: DIR_UP, onSpeedpad: false }
		],
		localSpires: [
			{ lx: 36, lz: 34 },
			{ lx: 20, lz: 34 },
			{ lx: 36, lz: 17 },
			{ lx: 20, lz: 17 }
		]
	},

	// =========================================================================
	// Square 11 (10:00, col=0, row=0: gx 0..50, gz 0..50) — GRAND GAUNTLET
	// Armored NW corner citadel finale sweeping racers cleanly East into Square 0.
	// =========================================================================
	{
		squareIndex: 11,
		name: 'GRAND GAUNTLET',
		palette: 3,
		countdownSec: 34,
		walls: [
			// Armored NW corner building-to-building citadel walls + South-East gate seal
			{ x0: 11, z0: 8, x1: 28, z1: 8 },
			{ x0: 10, z0: 9, x1: 10, z1: 25 },
			{ x0: 28, z0: 45, x1: 45, z1: 45 },
			// Clean central guide piers docked into N & S center buildings
			{ x0: 28, z0: 9, x1: 28, z1: 14 },
			{ x0: 28, z0: 39, x1: 28, z1: 44 }
		],
		pads: [],
		localPads: [
			// Grand NW-to-East dual-lane finale sweep connecting North Divider, West Outer Blvd, North Seam & West Divider
			{ axis: 'z', lane: 19, width: 2, from: 17, to: 51 },
			{ axis: 'z', lane: 35, width: 2, from: 2, to: 35 },
			{ axis: 'x', lane: 17, width: 2, from: 19, to: 51 },
			{ axis: 'x', lane: 34, width: 2, from: 3, to: 51 }
		],
		spawns: [
			// Spawned in Square 10 facing North (2 on speedpads, 2 off speedpads)
			{ gx: 20, gz: 67, dir: DIR_UP, onSpeedpad: true },
			{ gx: 3, gz: 67, dir: DIR_UP, onSpeedpad: true },
			{ gx: 18, gz: 75, dir: DIR_UP, onSpeedpad: false },
			{ gx: 22, gz: 75, dir: DIR_UP, onSpeedpad: false }
		],
		localSpires: [
			{ lx: 20, lz: 18 },
			{ lx: 36, lz: 18 },
			{ lx: 20, lz: 35 },
			{ lx: 36, lz: 35 }
		]
	}
];

/** Builds all 12 outer square layouts cleanly from RAW_SQUARE_LAYOUTS. */
function buildOuterSquareLayouts(): OuterSquareLayoutSpec[] {
	return RAW_SQUARE_LAYOUTS.map((raw) => {
		const sq = GRID_SQUARES[raw.squareIndex];
		const spawns = raw.spawns.map((s, slot) => ({
			slot,
			gx: s.gx,
			gz: s.gz,
			worldX: psGridToWorld(s.gx),
			worldZ: psGridToWorld(s.gz),
			dir: s.dir,
			onSpeedpad: s.onSpeedpad
		})) as [MinigameSpawnSpec, MinigameSpawnSpec, MinigameSpawnSpec, MinigameSpawnSpec];

		const spires = raw.localSpires.map((sp, slot) => {
			const gx = sq.minGX + sp.lx;
			const gz = sq.minGZ + sp.lz;
			return {
				slot,
				gx,
				gz,
				worldX: psGridToWorld(gx),
				worldZ: psGridToWorld(gz)
			};
		}) as [MinigameSpireSpec, MinigameSpireSpec, MinigameSpireSpec, MinigameSpireSpec];

		const speedpadSegments: CustomSpeedpadSegment[] = [...raw.pads];
		for (let i = 0; i < raw.localPads.length; i++) {
			const lp = raw.localPads[i];
			const laneCount = Math.max(1, lp.width ?? 1);
			for (let k = 0; k < laneCount; k++) {
				if (lp.axis === 'x') {
					speedpadSegments.push({
						axis: 'x',
						lane: sq.minGZ + lp.lane + k,
						from: sq.minGX + lp.from,
						to: sq.minGX + lp.to
					});
				} else {
					speedpadSegments.push({
						axis: 'z',
						lane: sq.minGX + lp.lane + k,
						from: sq.minGZ + lp.from,
						to: sq.minGZ + lp.to
					});
				}
			}
		}

		return {
			squareIndex: raw.squareIndex,
			name: raw.name,
			spawns,
			spires,
			speedpadSegments
		};
	});
}

export const OUTER_SQUARE_LAYOUTS: readonly OuterSquareLayoutSpec[] = buildOuterSquareLayouts();

const MINIGAME_ROUND_NAMES: readonly string[] = [
	'NE QUADRANT RUN',
	'SE QUADRANT RUN',
	'SW QUADRANT RUN',
	'NW QUADRANT RUN'
];

/** Builds the 4 quadrant perimeter mini-games: each runs after its quadrant's Worm Hunt restores the 3-square outer L, placing all 3 spires inside those 3 outer perimeter squares to restore the inner quadrant. */
function buildPerimeterMinigames(): PerimeterMinigameSpec[] {
	const rounds: PerimeterMinigameSpec[] = [];
	for (let r = 0; r < MINIGAME_ROUND_COUNT; r++) {
		const colSpec = POWER_COLLECTORS[r];
		const [t0, t1, t2] = colSpec.adjacentOuterSquares;
		rounds.push({
			round: r,
			name: MINIGAME_ROUND_NAMES[r],
			countdownSec: MINIGAME_COUNTDOWN_SEC,
			collectorIndex: colSpec.index,
			spireSquares: [t0, t1, t2],
			targetSquares: [t0, t1, t2],
			spiresByStage: [
				OUTER_SQUARE_LAYOUTS[t0].spires,
				OUTER_SQUARE_LAYOUTS[t1].spires,
				OUTER_SQUARE_LAYOUTS[t2].spires
			],
			spawns: OUTER_SQUARE_LAYOUTS[t0].spawns
		});
	}
	return rounds;
}

export const PERIMETER_MINIGAMES: readonly PerimeterMinigameSpec[] = buildPerimeterMinigames();

/** Helper returning the spire coordinates for a given mini-game round (0..3), stage (0..2), and slot (0..3). */
export function getMinigameSpireSpec(round: number, stage: number, slot: number): MinigameSpireSpec | null {
	if (round < 0 || round >= PERIMETER_MINIGAMES.length) return null;
	if (stage < 0 || stage >= SPIRES_PER_MINIGAME) return null;
	if (slot < 0 || slot >= 4) return null;
	return PERIMETER_MINIGAMES[round].spiresByStage[stage][slot] ?? null;
}

/** All custom speedpad segments across all 12 outer squares (used by gridDefs speedpad mask). */
export const ALL_MINIGAME_SPEEDPAD_SEGMENTS: readonly CustomSpeedpadSegment[] = OUTER_SQUARE_LAYOUTS.flatMap(
	(sq) => sq.speedpadSegments
);

/**
 * Deterministically rasterizes all 12 outer squares' procedural 5m-wide short wall cells.
 * Strictly confines walls inside each square's interior ([minGX+4..maxGX-4], [minGZ+4..maxGZ-4])
 * and excludes buildings, center power collectors, mini-game spawns, and mini-game objective spires.
 */
export function generateShortWallCells(buildings: readonly BuildingFootprintLike[]): ShortWallCell[] {
	// Protected intersections: all mini-game spawns (+ 2-cell forward runway) and all objective spires
	const protectedCells = new Set<number>();
	const protect = (gx: number, gz: number): void => {
		if (gx >= 0 && gx < PS_GRID_SIZE && gz >= 0 && gz < PS_GRID_SIZE) {
			protectedCells.add(gz * PS_GRID_SIZE + gx);
		}
	};
	for (let r = 0; r < OUTER_SQUARE_LAYOUTS.length; r++) {
		const sqLayout = OUTER_SQUARE_LAYOUTS[r];
		for (let i = 0; i < sqLayout.spawns.length; i++) {
			const sp = sqLayout.spawns[i];
			const dx = sp.dir === DIR_RIGHT ? 1 : sp.dir === DIR_LEFT ? -1 : 0;
			const dz = sp.dir === DIR_DOWN ? 1 : sp.dir === DIR_UP ? -1 : 0;
			for (let step = -1; step <= 4; step++) {
				protect(sp.gx + dx * step, sp.gz + dz * step);
			}
		}
		for (let i = 0; i < sqLayout.spires.length; i++) {
			const ob = sqLayout.spires[i];
			protect(ob.gx, ob.gz);
		}
	}

	const seen = new Set<number>();
	const cells: ShortWallCell[] = [];

	for (let s = 0; s < RAW_SQUARE_LAYOUTS.length; s++) {
		const layout = RAW_SQUARE_LAYOUTS[s];
		const sq = GRID_SQUARES[layout.squareIndex];

		for (let w = 0; w < layout.walls.length; w++) {
			const seg = layout.walls[w];
			const minLX = Math.max(4, Math.min(46, Math.min(seg.x0, seg.x1)));
			const maxLX = Math.max(4, Math.min(46, Math.max(seg.x0, seg.x1)));
			const minLZ = Math.max(4, Math.min(46, Math.min(seg.z0, seg.z1)));
			const maxLZ = Math.max(4, Math.min(46, Math.max(seg.z0, seg.z1)));

			for (let lz = minLZ; lz <= maxLZ; lz++) {
				for (let lx = minLX; lx <= maxLX; lx++) {
					const gx = sq.minGX + lx;
					const gz = sq.minGZ + lz;
					const key = gz * PS_GRID_SIZE + gx;
					if (seen.has(key) || protectedCells.has(key)) continue;

					// Never overlap center power collector (keep 1-cell breathing margin around r=2 collector)
					const cdx = gx - sq.centerGX;
					const cdz = gz - sq.centerGZ;
					if (cdx * cdx + cdz * cdz <= (POWER_COLLECTOR_RADIUS_GRID + 1) * (POWER_COLLECTOR_RADIUS_GRID + 1)) {
						continue;
					}

					const wx = psGridToWorld(gx);
					const wz = psGridToWorld(gz);

					// Exclude cells inside any building footprint (adjacent cells stay and dock seamlessly!)
					let insideBldg = false;
					for (let b = 0; b < buildings.length; b++) {
						if (pointInsideBuildingLike(buildings[b], wx, wz, 0.25)) {
							insideBldg = true;
							break;
						}
					}
					if (insideBldg) continue;

					seen.add(key);
					cells.push({
						squareIndex: layout.squareIndex,
						gx,
						gz,
						worldX: wx,
						worldZ: wz,
						palette: layout.palette
					});
				}
			}
		}
	}

	// Strip any contiguous 2+ cell wall run that hugs a building's base in parallel
	// (preserves clean single-cell end docks where a perpendicular wall meets a building facade)
	const cellByKey = new Map<number, ShortWallCell>();
	for (let i = 0; i < cells.length; i++) {
		cellByKey.set(cells[i].gz * PS_GRID_SIZE + cells[i].gx, cells[i]);
	}
	const isBuildingAt = (wx: number, wz: number): boolean => {
		for (let b = 0; b < buildings.length; b++) {
			if (pointInsideBuildingLike(buildings[b], wx, wz, 0.25)) return true;
		}
		return false;
	};
	const filtered: ShortWallCell[] = [];
	for (let i = 0; i < cells.length; i++) {
		const c = cells[i];
		const hasWall = (gx: number, gz: number): boolean => {
			const hit = cellByKey.get(gz * PS_GRID_SIZE + gx);
			return hit !== undefined && hit.squareIndex === c.squareIndex;
		};
		const bN = !hasWall(c.gx, c.gz - 1) && isBuildingAt(c.worldX, c.worldZ - PS_GRID_SPACING);
		const bS = !hasWall(c.gx, c.gz + 1) && isBuildingAt(c.worldX, c.worldZ + PS_GRID_SPACING);
		const bE = !hasWall(c.gx + 1, c.gz) && isBuildingAt(c.worldX + PS_GRID_SPACING, c.worldZ);
		const bW = !hasWall(c.gx - 1, c.gz) && isBuildingAt(c.worldX - PS_GRID_SPACING, c.worldZ);

		const hugsNorthBase =
			bN &&
			((hasWall(c.gx - 1, c.gz) && !hasWall(c.gx - 1, c.gz - 1) && isBuildingAt(c.worldX - PS_GRID_SPACING, c.worldZ - PS_GRID_SPACING)) ||
				(hasWall(c.gx + 1, c.gz) && !hasWall(c.gx + 1, c.gz - 1) && isBuildingAt(c.worldX + PS_GRID_SPACING, c.worldZ - PS_GRID_SPACING)));
		const hugsSouthBase =
			bS &&
			((hasWall(c.gx - 1, c.gz) && !hasWall(c.gx - 1, c.gz + 1) && isBuildingAt(c.worldX - PS_GRID_SPACING, c.worldZ + PS_GRID_SPACING)) ||
				(hasWall(c.gx + 1, c.gz) && !hasWall(c.gx + 1, c.gz + 1) && isBuildingAt(c.worldX + PS_GRID_SPACING, c.worldZ + PS_GRID_SPACING)));
		const hugsEastBase =
			bE &&
			((hasWall(c.gx, c.gz - 1) && !hasWall(c.gx + 1, c.gz - 1) && isBuildingAt(c.worldX + PS_GRID_SPACING, c.worldZ - PS_GRID_SPACING)) ||
				(hasWall(c.gx, c.gz + 1) && !hasWall(c.gx + 1, c.gz + 1) && isBuildingAt(c.worldX + PS_GRID_SPACING, c.worldZ + PS_GRID_SPACING)));
		const hugsWestBase =
			bW &&
			((hasWall(c.gx, c.gz - 1) && !hasWall(c.gx - 1, c.gz - 1) && isBuildingAt(c.worldX - PS_GRID_SPACING, c.worldZ - PS_GRID_SPACING)) ||
				(hasWall(c.gx, c.gz + 1) && !hasWall(c.gx - 1, c.gz + 1) && isBuildingAt(c.worldX - PS_GRID_SPACING, c.worldZ + PS_GRID_SPACING)));

		if (hugsNorthBase || hugsSouthBase || hugsEastBase || hugsWestBase) continue;
		filtered.push(c);
	}

	return filtered;
}
