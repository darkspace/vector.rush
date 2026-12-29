/***********************************************************************************
Description: The creatures of Worm Hunt rounds 2-4: who appears when, their timing and
their synced states. Rounds, spire slots and Seekers are shared with the worms of round 1.

  Round 2: Centipedes (jump over to cut, loop each half twice) + Light Moths (lead them
           past the Power Collector by the end of your trail).
  Round 3: Hunters (shake one off by jumping over a light trail) + Jellyfish (jump through
           one while it dips).
  Round 4: Striders (loop each foot to lock its leg) + Shield Crabs (hit the back).

Every beaten creature leaves the white spire(s) it was holding.
***********************************************************************************/

export type CreatureKind = 'centipede' | 'moth' | 'hunter' | 'jelly' | 'strider' | 'crab';

export interface RoundCreatureSpec {
	kind: CreatureKind;
	/** How many come down for each rider. */
	perPlayer: number;
	/** White spires held by each one. */
	spires: number;
}

/** Creatures of each round (index 0..3) besides the worms of round 1. */
export const ROUND_CREATURES: readonly (readonly RoundCreatureSpec[])[] = [
	[],
	[
		{ kind: 'centipede', perPlayer: 1, spires: 2 },
		{ kind: 'moth', perPlayer: 2, spires: 1 }
	],
	[
		{ kind: 'hunter', perPlayer: 2, spires: 1 },
		{ kind: 'jelly', perPlayer: 2, spires: 1 }
	],
	[
		{ kind: 'strider', perPlayer: 1, spires: 4 },
		{ kind: 'crab', perPlayer: 2, spires: 1 }
	]
];

/** White spires the creatures of a round hold in total (worms not included). */
export function getCreatureSpireCount(round: number, playerCount: number): number {
	let total = 0;
	for (const spec of ROUND_CREATURES[round] ?? []) {
		total += spec.spires * spec.perPlayer * playerCount;
	}
	return total;
}

export const CREATURE_ARRIVE_SEC = 1.8; // Time to come down from the sky
export const CREATURE_ARRIVE_WINDOW_SEC = 8.0; // The last one starts coming down this long after the first
export const CREATURE_BEATEN_SEC = 1.4; // How long a beaten creature is still around while its spire rises

export const CENTIPEDE_CELLS = 9; // Grid intersections under a whole centipede
export const CENTIPEDE_MIN_HALF_CELLS = 3;
export const CENTIPEDE_STEP_SEC = 0.75; // Per grid square, whole
export const CENTIPEDE_HALF_STEP_SEC = 1.05; // Per grid square, cut in two
export const CENTIPEDE_FROZEN_SEC = 14.0; // A looped half thaws after this long

export const MOTH_ROAM_SPEED = 7.0;
export const MOTH_NOTICE_RADIUS = 45.0; // Sees the end of a light trail from this far away
export const MOTH_TRAIL_BITE = 15.0; // Trail length each feeding moth costs its rider
export const MAX_MOTHS_PER_RIDER = 2;
export const MOTH_COLLECTOR_RADIUS = 22.0; // This close to the round's Power Collector it is drawn in

export const HUNTER_PATROL_SPEED = 12.0;
export const HUNTER_CHASE_SPEED = 27.0;
export const HUNTER_NOTICE_RADIUS = 50.0;
export const HUNTER_CLAMP_SEC = 5.5; // Lets go after this long
export const HUNTER_CLAMP_SPEED_SCALE = 0.7;
export const HUNTER_CLAMP_TRAIL_LENGTH = 35.0;

export const JELLY_DRIFT_SPEED = 3.0;
export const JELLY_BOB_SEC = 5.2;
export const JELLY_LOW_Y = 3.4;
export const JELLY_HIGH_Y = 11.5;
export const JELLY_POP_MAX_Y = 5.2; // Can be jumped through while it is no higher than this
export const JELLY_POP_RADIUS = 6.0;

export const STRIDER_FOOT_OFFSET = 2; // Feet stand this many grid squares from the body's center on both axes
export const STRIDER_CLEARANCE = 5; // Feet stay this many grid squares from the center of any other Strider
export const STRIDER_LIFT_SEC = 1.1;
export const STRIDER_LAND_SEC = 0.3;
export const STRIDER_STEP_PAUSE_SEC = 0.35;
export const STRIDER_LOCKED_LEG_PAUSE_SEC = 0.9; // It tires: every locked leg adds this much rest between two steps
export const STRIDER_COLLAPSE_SEC = 2.6;

export const CRAB_TURN_RATE = 0.65; // Radians per second, slower than a rider circling it
export const CRAB_STEP_SEC = 0.6;
export const CRAB_STEP_INTERVAL_SEC = 2.2;
export const CRAB_BACK_ANGLE = 1.9; // A rider further than this (radians) from where it faces is behind it
export const CRAB_NOTICE_RADIUS = 90.0;

/** A straight flight between two world points. */
export interface GlideState {
	fromX: number;
	fromZ: number;
	toX: number;
	toZ: number;
	legElapsedSec: number;
	legDurationSec: number;
}

interface CreatureBase {
	/** Unique within the round. */
	id: number;
	/** Seconds since the round began; it comes down during the CREATURE_ARRIVE_SEC after `delaySec`. */
	ageSec: number;
	delaySec: number;
	/** Seconds since it was beaten, -1 before. */
	beatenSec: number;
}

export interface CentipedeState extends CreatureBase {
	kind: 'centipede';
	part: 'whole' | 'front' | 'rear';
	/** Grid cells under the body, head first: gx, gz, gx, gz, ... */
	cells: number[];
	/** The cell its tail is just crawling out of. */
	tailGX: number;
	tailGZ: number;
	stepElapsedSec: number;
	stepDurationSec: number;
	/** Seconds until it thaws, 0 while it is not frozen. */
	frozenSec: number;
}

export interface MothState extends CreatureBase, GlideState {
	kind: 'moth';
	/** Rider whose trail end it is eating (0 while it flutters about). */
	ownerId: number;
}

export interface HunterState extends CreatureBase, GlideState {
	kind: 'hunter';
	mode: 'patrol' | 'chase' | 'clamped';
	/** Rider it is chasing or hanging on to (0 on patrol). */
	targetId: number;
	/** Seconds until it lets go. */
	clampSec: number;
}

export interface JellyState extends CreatureBase, GlideState {
	kind: 'jelly';
}

export interface StriderFoot {
	gx: number;
	gz: number;
	fromGX: number;
	fromGZ: number;
	/** 'lifting' ends in a hover above (gx, gz) until that spot is clear. */
	phase: 'planted' | 'lifting' | 'landing' | 'locked';
	phaseSec: number;
}

export interface StriderState extends CreatureBase {
	kind: 'strider';
	/** Walking direction (radians, 0 = +Z). */
	heading: number;
	/** Front left, front right, rear left, rear right. */
	feet: StriderFoot[];
}

export interface CrabState extends CreatureBase {
	kind: 'crab';
	gx: number;
	gz: number;
	fromGX: number;
	fromGZ: number;
	stepElapsedSec: number;
	/** Where the shield points (radians, 0 = +Z). */
	facing: number;
	/** Rider it keeps the shield turned to (0 for none). */
	targetId: number;
}

export type CreatureState = CentipedeState | MothState | HunterState | JellyState | StriderState | CrabState;

export type CreatureEventReason =
	| 'land'
	| 'cut'
	| 'freeze'
	| 'thaw'
	| 'feed'
	| 'leave'
	| 'chase'
	| 'scare'
	| 'clamp'
	| 'release'
	| 'stomp'
	| 'lock'
	| 'beaten';

export interface CreatureEvent {
	reason: CreatureEventReason;
	creatureId: number;
	/** Rider involved, if any. */
	playerId?: number;
	/** Foot index for 'stomp' and 'lock'. */
	foot?: number;
}

export interface CreatureUpdateMsg {
	type: 'creature_update';
	/** Only the creatures that changed. */
	creatures: CreatureState[];
	removed: number[];
	events: CreatureEvent[];
}

export function isCreatureDown(c: CreatureState): boolean {
	return c.ageSec >= c.delaySec + CREATURE_ARRIVE_SEC;
}

export function glideX(g: GlideState): number {
	return g.fromX + (g.toX - g.fromX) * Math.min(1, g.legElapsedSec / g.legDurationSec);
}

export function glideZ(g: GlideState): number {
	return g.fromZ + (g.toZ - g.fromZ) * Math.min(1, g.legElapsedSec / g.legDurationSec);
}

/** Height of a jellyfish's bell. It hangs low for about two fifths of the time. */
export function getJellyHeight(j: JellyState): number {
	const swing = 0.5 - 0.5 * Math.cos(((j.ageSec + j.id * 1.7) / JELLY_BOB_SEC) * Math.PI * 2);
	const t = Math.max(0, Math.min(1, (swing - 0.3) / 0.6));
	return JELLY_LOW_Y + (JELLY_HIGH_Y - JELLY_LOW_Y) * t * t * (3 - 2 * t);
}

/** Signed smallest turn from angle `a` to angle `b`. */
export function angleDelta(a: number, b: number): number {
	const d = b - a;
	return Math.atan2(Math.sin(d), Math.cos(d));
}
