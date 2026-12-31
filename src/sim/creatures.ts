/***********************************************************************************
Description: Simulation of the creatures of Worm Hunt rounds 2-4 (see creatureDefs.ts).

CreatureField owns every creature of the running round. GameSession feeds it the riders once
per tick, tells it when riders drive under airborne trail arcs, and answers its questions about
the arena; it reports which creatures changed, what happened, and which white spires came free.
Ground creatures live on grid intersections, flyers glide along straight legs.
***********************************************************************************/

import {
	CENTIPEDE_CELLS,
	CENTIPEDE_FROZEN_SEC,
	CENTIPEDE_HALF_STEP_SEC,
	CENTIPEDE_MIN_HALF_CELLS,
	CENTIPEDE_STEP_SEC,
	CRAB_BACK_ANGLE,
	CRAB_NOTICE_RADIUS,
	CRAB_STEP_INTERVAL_SEC,
	CRAB_STEP_SEC,
	CRAB_TURN_RATE,
	CREATURE_ARRIVE_SEC,
	CREATURE_ARRIVE_WINDOW_SEC,
	CREATURE_BEATEN_SEC,
	type CentipedeState,
	type CrabState,
	type CreatureEvent,
	type CreatureState,
	type GlideState,
	HUNTER_CHASE_SPEED,
	HUNTER_CLAMP_SPEED_SCALE,
	HUNTER_NOTICE_RADIUS,
	HUNTER_PATROL_SPEED,
	type HunterState,
	JELLY_DRIFT_SPEED,
	JELLY_FROZEN_SEC,
	JELLY_POP_MAX_Y,
	JELLY_POP_RADIUS,
	type JellyState,
	MAX_MOTHS_PER_RIDER,
	MOTH_COLLECTOR_RADIUS,
	MOTH_EAT_RATE_PER_SEC,
	MOTH_NOTICE_RADIUS,
	MOTH_ROAM_SPEED,
	type MothState,
	ROUND_CREATURES,
	STRIDER_CLEARANCE,
	STRIDER_COLLAPSE_SEC,
	STRIDER_FOOT_OFFSET,
	STRIDER_LAND_SEC,
	STRIDER_LIFT_SEC,
	STRIDER_LOCKED_LEG_PAUSE_SEC,
	STRIDER_STEP_PAUSE_SEC,
	type StriderFoot,
	type StriderState,
	angleDelta,
	getJellyHeight,
	glideX,
	glideZ,
	hasCentipedeCell,
	isCreatureDown,
	isOnCentipedeCellSide
} from '../shared/creatureDefs.js';
import {
	FLOOR_TRAIL_LENGTH,
	MAX_TRAIL_LENGTH,
	POWER_COLLECTORS,
	WORM_INNER_QUADRANT_BOUNDS,
	gridToWorld,
	worldToGrid
} from '../shared/gridDefs.js';
import { VEHICLE_STATE } from '../shared/protocol.js';
import { type SeekerRider } from './seekers.js';

/** What the creatures need to know about a rider, sampled once per tick. */
export interface CreatureRider extends SeekerRider {
	worldY: number;
	/** Intersection it left last and the one it is heading for. */
	gx: number;
	gz: number;
	nextGX: number;
	nextGZ: number;
	/** Where its light trail ends. */
	tailX: number;
	tailZ: number;
	trailLength: number;
	trailLengthLimit: number;
	hasSeeker: boolean;
}

/** Questions about the arena, answered by the session. */
export interface CreatureArena {
	/** Well inside the round's quadrant and clear of everything built there. */
	isOpenCell(round: number, gx: number, gz: number): boolean;
	hasTrail(gx: number, gz: number): boolean;
	hasTrailBetween(ax: number, az: number, bx: number, bz: number): boolean;
	/** A white spire stands or rises there. */
	hasSpire(gx: number, gz: number): boolean;
	isVehicleNear(gx: number, gz: number, manhattan: number): boolean;
	/** Chases away the rider's Seeker. */
	scareSeeker(playerId: number): void;
	/** World spot of a befriended Seeker hovering in front of crab `creatureId`, or null. */
	getCrabDistraction(creatureId: number): { x: number; z: number } | null;
}

/** A white spire set free at a cell. */
export interface FreedSpire {
	slot: number;
	gx: number;
	gz: number;
}

/** How the creatures hold back one rider right now. */
export interface RiderBurden {
	trailDrainRate: number;
	trailCap: number;
	speedScale: number;
}

/** A creature plus what only the simulation needs to know about it. */
interface Entry<S extends CreatureState = CreatureState> {
	state: S;
	/** Slots of the white spires it holds. */
	spires: number[];
	changed: boolean;
	/** General purpose pause: cooldowns, pauses between steps. */
	waitSec: number;
	/** Centipede: still inside the loop it was caught in last. Crab: open to a hit since the last tick. */
	latched: boolean;
	/** Whole centipede: bitmask of cuttable body cell indices currently open to a rider approaching from the side. */
	openMask: number;
	/** Hunter: time left to catch its target. */
	chaseSec: number;
	/** Moth: has reached the trail it is after. */
	feeding: boolean;
	/** Strider: where it is walking to, and the next foot in its gait. */
	goalGX: number;
	goalGZ: number;
	nextFoot: number;
}

const DIRS: readonly (readonly [number, number])[] = [
	[1, 0],
	[-1, 0],
	[0, 1],
	[0, -1]
];

const GAIT: readonly number[] = [0, 3, 1, 2];
const CHASE_LEG_SEC = 0.2;
const HUNTER_CATCH_RADIUS = 4.0;
const HUNTER_SCARE_RADIUS = 11.0;
const MOTH_APPROACH_SPEED = 58.0;
const CRAB_REACH_CELLS = 4;

function approachAngle(from: number, to: number, maxStep: number): number {
	const d = angleDelta(from, to);
	return from + Math.max(-maxStep, Math.min(maxStep, d));
}

export class CreatureField {
	public readonly entries: Entry[] = [];
	/** Cells solid to riders changed since the session last asked. */
	public hazardsDirty = false;

	private round = 0;
	private nextId = 1;
	private rngState = 0x3c6ef372;
	private riders: readonly CreatureRider[] = [];
	private readonly events: CreatureEvent[] = [];
	private readonly freed: FreedSpire[] = [];
	private readonly removed: number[] = [];

	constructor(private readonly arena: CreatureArena) {}

	// --------------------------------------------------------------------------------
	// Round setup and queries
	// --------------------------------------------------------------------------------

	public reset(): void {
		this.entries.length = 0;
		this.events.length = 0;
		this.freed.length = 0;
		this.removed.length = 0;
		this.riders = [];
		this.hazardsDirty = true;
	}

	/** Sends down the creatures of `round`; `slots` are the ids of the white spires for them to hold. */
	public start(round: number, playerCount: number, seed: number, slots: readonly number[], avoid: readonly [number, number][]): void {
		this.reset();
		this.round = round;
		this.nextId = 1;
		this.rngState = (seed ^ 0x3c6ef372) | 0 || 0x3c6ef372;
		const taken: [number, number][] = avoid.slice();
		let slot = 0;
		for (const spec of ROUND_CREATURES[round] ?? []) {
			const count = spec.perPlayer * playerCount;
			for (let i = 0; i < count; i++) {
				const spires = slots.slice(slot, slot + spec.spires);
				slot += spec.spires;
				this.create(spec.kind, spires, taken);
			}
		}
		// Spread the arrivals over the window, alternating between the two kinds
		const order = this.entries.slice().sort((a, b) => {
			const ka = this.entries.filter((e) => e.state.kind === a.state.kind).indexOf(a);
			const kb = this.entries.filter((e) => e.state.kind === b.state.kind).indexOf(b);
			return ka - kb || a.state.id - b.state.id;
		});
		for (let i = 0; i < order.length; i++) {
			order[i].state.delaySec = 0.3 + (order.length > 1 ? (i / (order.length - 1)) * CREATURE_ARRIVE_WINDOW_SEC : 0);
		}
	}

	public copy(): CreatureState[] {
		return this.entries.map((e) => structuredClone(e.state));
	}

	public get states(): readonly CreatureState[] {
		return this.entries.map((e) => e.state);
	}

	/** Calls back for every cell a creature makes solid; `tall` ones cannot be jumped over. */
	public forEachSolidCell(visit: (gx: number, gz: number, tall: boolean) => void): void {
		for (const e of this.entries) {
			const s = e.state;
			if (s.beatenSec >= 0 || !isCreatureDown(s)) continue;
			if (s.kind === 'centipede') {
				for (let i = 0; i < s.cells.length; i += 2) {
					if (s.part === 'whole' && (e.openMask & (1 << (i >> 1))) !== 0) continue;
					visit(s.cells[i], s.cells[i + 1], false);
				}
			} else if (s.kind === 'crab') {
				if (!e.latched) visit(s.gx, s.gz, false);
			} else if (s.kind === 'strider') {
				for (const f of s.feet) {
					if (f.phase === 'planted' || f.phase === 'locked') visit(f.gx, f.gz, true);
				}
			}
		}
	}

	/** True when a loop of light trail could achieve something right now. */
	public hasLoopTargets(): boolean {
		return this.entries.some(
			(e) =>
				e.state.beatenSec < 0 &&
				isCreatureDown(e.state) &&
				((e.state.kind === 'centipede' && e.state.part !== 'whole') ||
					(e.state.kind === 'jelly' && e.state.frozenSec > 0) ||
					e.state.kind === 'strider')
		);
	}

	public getBurden(playerId: number): RiderBurden {
		let feedingMoth = false;
		let clamped = false;
		for (const e of this.entries) {
			const s = e.state;
			if (s.beatenSec >= 0) continue;
			if (s.kind === 'moth' && s.ownerId === playerId && e.feeding) feedingMoth = true;
			if (s.kind === 'hunter' && s.mode === 'clamped' && s.targetId === playerId) clamped = true;
		}
		return {
			trailDrainRate: feedingMoth ? MOTH_EAT_RATE_PER_SEC : 0,
			trailCap: MAX_TRAIL_LENGTH,
			speedScale: clamped ? HUNTER_CLAMP_SPEED_SCALE : 1
		};
	}

	/** Changes since the last call, or null. */
	public takeUpdate(): { creatures: CreatureState[]; removed: number[]; events: CreatureEvent[] } | null {
		const creatures: CreatureState[] = [];
		for (const e of this.entries) {
			if (e.changed) creatures.push(structuredClone(e.state));
			e.changed = false;
		}
		if (creatures.length === 0 && this.removed.length === 0 && this.events.length === 0) return null;
		return { creatures, removed: this.removed.splice(0), events: this.events.splice(0) };
	}

	/** White spires set free since the last call. */
	public takeFreedSpires(): FreedSpire[] {
		return this.freed.splice(0);
	}

	// --------------------------------------------------------------------------------
	// Per tick
	// --------------------------------------------------------------------------------

	/** Advances every creature by one tick. `riders` holds everyone in the round who is not spectating. */
	public step(dt: number, riders: readonly CreatureRider[]): void {
		this.riders = riders;
		for (let i = this.entries.length - 1; i >= 0; i--) {
			const e = this.entries[i];
			const s = e.state;
			const wasDown = isCreatureDown(s);
			s.ageSec += dt;
			if (s.beatenSec >= 0) {
				s.beatenSec += dt;
				if (s.beatenSec >= (s.kind === 'strider' ? STRIDER_COLLAPSE_SEC : CREATURE_BEATEN_SEC)) {
					if (s.kind === 'strider') this.freeStriderSpires(e as Entry<StriderState>);
					this.entries.splice(i, 1);
					this.removed.push(s.id);
				}
				continue;
			}
			if (!isCreatureDown(s)) continue;
			if (!wasDown) {
				if (!this.canLand(s)) {
					// Someone is in the way: float a little longer
					s.delaySec += 0.6;
					e.changed = true;
					continue;
				}
				this.hazardsDirty = true;
				this.report('land', e);
			}
			e.waitSec = Math.max(0, e.waitSec - dt);
			switch (s.kind) {
				case 'centipede':
					this.stepCentipede(e as Entry<CentipedeState>, dt);
					break;
				case 'moth':
					this.stepMoth(e as Entry<MothState>, dt);
					break;
				case 'hunter':
					this.stepHunter(e as Entry<HunterState>, dt);
					break;
				case 'jelly':
					this.stepJelly(e as Entry<JellyState>, dt);
					break;
				case 'strider':
					this.stepStrider(e as Entry<StriderState>, dt);
					break;
				case 'crab':
					this.stepCrab(e as Entry<CrabState>, dt);
					break;
			}
		}
	}

	/** A grounded rider drove under an airborne light-trail arc (full or partial) at (gx, gz). */
	public onDroveUnderTrail(playerId: number, gx: number, gz: number): void {
		for (const e of this.entries) {
			const s = e.state;
			if (s.beatenSec >= 0 || !isCreatureDown(s)) continue;
			if (s.kind === 'hunter' && s.mode === 'clamped' && s.targetId === playerId) {
				this.beat(e, playerId, gridToWorld(gx), gridToWorld(gz));
				return;
			}
		}
	}

	/** Applies the loops of light trail closed this tick. `isLooped` tells whether a cell is walled in by trails. */
	/** Whether the loop that froze a centipede half is still closed; it takes a new one to finish it. */
	public isLoopStillClosed(creatureId: number): boolean {
		return this.entries.some((e) => e.state.id === creatureId && e.latched);
	}

	public checkLoops(isLooped: (gx: number, gz: number) => boolean): void {
		for (const e of this.entries) {
			const s = e.state;
			if (s.beatenSec >= 0 || !isCreatureDown(s)) continue;
			if (s.kind === 'centipede' && s.part !== 'whole') {
				let looped = true;
				for (let i = 0; i < s.cells.length && looped; i += 2) looped = isLooped(s.cells[i], s.cells[i + 1]);
				if (!looped) {
					e.latched = false;
				} else if (!e.latched) {
					const rider = this.nearestRider(gridToWorld(s.cells[0]), gridToWorld(s.cells[1]));
					e.latched = true;
					if (s.frozenSec > 0) {
						const mid = Math.floor(s.cells.length / 4) * 2;
						this.beat(e, rider?.playerId, gridToWorld(s.cells[mid]), gridToWorld(s.cells[mid + 1]));
					} else {
						s.frozenSec = CENTIPEDE_FROZEN_SEC;
						s.stepElapsedSec = s.stepDurationSec;
						this.report('freeze', e, rider?.playerId);
					}
				}
			} else if (s.kind === 'jelly' && s.frozenSec > 0) {
				const gx = worldToGrid(s.fromX);
				const gz = worldToGrid(s.fromZ);
				if (isLooped(gx, gz)) {
					const rider = this.nearestRider(s.fromX, s.fromZ);
					this.beat(e, rider?.playerId, s.fromX, s.fromZ);
				}
			} else if (s.kind === 'strider') {
				for (let i = 0; i < s.feet.length; i++) {
					const f = s.feet[i];
					if (f.phase !== 'planted' || !isLooped(f.gx, f.gz)) continue;
					f.phase = 'locked';
					f.phaseSec = 0;
					const rider = this.nearestRider(gridToWorld(f.gx), gridToWorld(f.gz));
					this.report('lock', e, rider?.playerId, i);
					if (s.feet.every((o) => o.phase === 'locked')) {
						s.beatenSec = 0;
						this.hazardsDirty = true;
						this.report('beaten', e, rider?.playerId);
					}
				}
			}
		}
	}

	// --------------------------------------------------------------------------------
	// Shared helpers
	// --------------------------------------------------------------------------------

	private rand(): number {
		let x = this.rngState | 0;
		x ^= x << 13;
		x ^= x >>> 17;
		x ^= x << 5;
		this.rngState = x | 0;
		return (x >>> 0) / 4294967296;
	}

	private isOpen(gx: number, gz: number): boolean {
		return this.arena.isOpenCell(this.round, gx, gz);
	}

	private report(reason: CreatureEvent['reason'], e: Entry, playerId?: number, foot?: number): void {
		e.changed = true;
		this.events.push({ reason, creatureId: e.state.id, playerId, foot });
	}

	private nearestRider(x: number, z: number, maxDist = Infinity, accept?: (r: CreatureRider) => boolean): CreatureRider | null {
		let best: CreatureRider | null = null;
		let bestD = maxDist;
		for (const r of this.riders) {
			if (r.state !== VEHICLE_STATE.DRIVING || (accept && !accept(r))) continue;
			const d = Math.hypot(r.worldX - x, r.worldZ - z);
			if (d < bestD) {
				bestD = d;
				best = r;
			}
		}
		return best;
	}

	private getRider(playerId: number): CreatureRider | null {
		const r = this.riders.find((o) => o.playerId === playerId);
		return r && r.state === VEHICLE_STATE.DRIVING ? r : null;
	}

	/** Beats a creature: its first held spire rises at the open cell nearest to (x, z). */
	private beat(e: Entry, playerId: number | undefined, x: number, z: number): void {
		e.state.beatenSec = 0;
		this.hazardsDirty = true;
		this.report('beaten', e, playerId);
		const slot = e.spires.shift();
		if (slot === undefined) return;
		const cell = this.findSpireCell(worldToGrid(x), worldToGrid(z));
		this.freed.push({ slot, gx: cell[0], gz: cell[1] });
	}

	private findSpireCell(gx: number, gz: number): [number, number] {
		let best: [number, number] | null = null;
		let bestD = Infinity;
		for (let r = 0; r <= 30 && (best === null || r <= bestD); r++) {
			for (let dz = -r; dz <= r; dz++) {
				for (let dx = -r; dx <= r; dx++) {
					if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
					const cx = gx + dx;
					const cz = gz + dz;
					if (!this.isOpen(cx, cz) || this.arena.hasSpire(cx, cz) || this.isCellTaken(cx, cz)) continue;
					if (this.freed.some((f) => f.gx === cx && f.gz === cz)) continue;
					const d = Math.hypot(dx, dz);
					if (d < bestD) {
						bestD = d;
						best = [cx, cz];
					}
				}
			}
		}
		return best ?? [gx, gz];
	}

	/** A living ground creature other than `except` stands on the cell or is about to. */
	private isCellTaken(gx: number, gz: number, except: Entry | null = null, margin = 0): boolean {
		const near = (x: number, z: number): boolean => Math.max(Math.abs(x - gx), Math.abs(z - gz)) <= margin;
		for (const e of this.entries) {
			const s = e.state;
			if (e === except || s.beatenSec >= 0) continue;
			if (s.kind === 'centipede') {
				for (let i = 0; i < s.cells.length; i += 2) if (near(s.cells[i], s.cells[i + 1])) return true;
			} else if (s.kind === 'crab') {
				if (near(s.gx, s.gz)) return true;
			} else if (s.kind === 'strider') {
				for (const f of s.feet) if (near(f.gx, f.gz)) return true;
			}
		}
		return false;
	}

	private canLand(s: CreatureState): boolean {
		const clear = (gx: number, gz: number): boolean =>
			!this.arena.hasTrail(gx, gz) && !this.arena.hasSpire(gx, gz) && !this.arena.isVehicleNear(gx, gz, 2);
		if (s.kind === 'centipede') {
			for (let i = 0; i < s.cells.length; i += 2) if (!clear(s.cells[i], s.cells[i + 1])) return false;
		} else if (s.kind === 'crab') {
			return clear(s.gx, s.gz);
		} else if (s.kind === 'strider') {
			return s.feet.every((f) => clear(f.gx, f.gz));
		}
		return true;
	}

	private randomOpenCell(taken: readonly (readonly [number, number])[], spacing: number, fits?: (gx: number, gz: number) => boolean): [number, number] {
		const b = WORM_INNER_QUADRANT_BOUNDS[this.round];
		let best: [number, number] = [b.minGX + 30, b.minGZ + 30];
		let bestD = -1;
		for (let attempt = 0; attempt < 160; attempt++) {
			const gx = b.minGX + Math.floor(this.rand() * (b.maxGX - b.minGX + 1));
			const gz = b.minGZ + Math.floor(this.rand() * (b.maxGZ - b.minGZ + 1));
			if (!this.isOpen(gx, gz) || (fits && !fits(gx, gz))) continue;
			let d = Infinity;
			for (const [tx, tz] of taken) d = Math.min(d, Math.hypot(tx - gx, tz - gz));
			if (d > bestD) {
				bestD = d;
				best = [gx, gz];
				if (d >= spacing) break;
			}
		}
		return best;
	}

	private create(kind: CreatureState['kind'], spires: number[], taken: [number, number][]): Entry {
		const base = { id: this.nextId++, ageSec: 0, delaySec: 0, beatenSec: -1 };
		let state: CreatureState;
		if (kind === 'centipede') {
			state = this.createCentipede(base, taken);
		} else if (kind === 'strider') {
			const off = STRIDER_FOOT_OFFSET;
			const [cx, cz] = this.randomOpenCell(taken, 14, (gx, gz) => {
				for (const dx of [-off, off]) for (const dz of [-off, off]) if (!this.isOpen(gx + dx, gz + dz)) return false;
				return true;
			});
			const foot = (dx: number, dz: number): StriderFoot => ({
				gx: cx + dx,
				gz: cz + dz,
				fromGX: cx + dx,
				fromGZ: cz + dz,
				phase: 'planted',
				phaseSec: 0
			});
			state = { ...base, kind, heading: 0, feet: [foot(off, off), foot(-off, off), foot(off, -off), foot(-off, -off)] };
			for (const f of state.feet) taken.push([f.gx, f.gz]);
		} else if (kind === 'crab') {
			const [gx, gz] = this.randomOpenCell(taken, 9);
			state = {
				...base,
				kind,
				gx,
				gz,
				fromGX: gx,
				fromGZ: gz,
				stepElapsedSec: CRAB_STEP_SEC,
				facing: this.rand() * Math.PI * 2,
				targetId: 0
			};
			taken.push([gx, gz]);
		} else {
			const [gx, gz] = this.randomOpenCell(taken, 9);
			taken.push([gx, gz]);
			const x = gridToWorld(gx);
			const z = gridToWorld(gz);
			const glide: GlideState = { fromX: x, fromZ: z, toX: x, toZ: z, legElapsedSec: 0, legDurationSec: 0.5 };
			if (kind === 'moth') state = { ...base, ...glide, kind, ownerId: 0 };
			else if (kind === 'hunter') state = { ...base, ...glide, kind, mode: 'patrol', targetId: 0 };
			else state = { ...base, ...glide, kind, frozenSec: 0 };
		}
		return this.addEntry(state, spires);
	}

	private addEntry(state: CreatureState, spires: number[]): Entry {
		const entry: Entry = {
			state,
			spires,
			changed: false,
			waitSec: 0,
			latched: false,
			openMask: 0,
			chaseSec: 0,
			feeding: false,
			goalGX: -1,
			goalGZ: -1,
			nextFoot: 0
		};
		this.entries.push(entry);
		return entry;
	}

	/** Starts a flight to a random open spot, crossing open cells only when possible. */
	private glideOn(s: GlideState, x: number, z: number, speed: number, minLeg: number, maxLeg: number): void {
		let to: [number, number] | null = null;
		for (let attempt = 0; attempt < 24 && !to; attempt++) {
			const ang = this.rand() * Math.PI * 2;
			const len = minLeg + this.rand() * (maxLeg - minLeg);
			const cx = gridToWorld(worldToGrid(x + Math.cos(ang) * len));
			const cz = gridToWorld(worldToGrid(z + Math.sin(ang) * len));
			const steps = Math.ceil(Math.hypot(cx - x, cz - z) / 5);
			let clear = steps > 0;
			for (let i = 1; i <= steps && clear; i++) {
				clear = this.isOpen(worldToGrid(x + ((cx - x) * i) / steps), worldToGrid(z + ((cz - z) * i) / steps));
			}
			if (clear) to = [cx, cz];
		}
		if (!to) {
			const [gx, gz] = this.randomOpenCell([[worldToGrid(x), worldToGrid(z)]], 0);
			to = [gridToWorld(gx), gridToWorld(gz)];
		}
		this.glideTo(s, x, z, to[0], to[1], speed);
	}

	private glideTo(s: GlideState, x: number, z: number, toX: number, toZ: number, speed: number): void {
		s.fromX = x;
		s.fromZ = z;
		s.toX = toX;
		s.toZ = toZ;
		s.legElapsedSec = 0;
		s.legDurationSec = Math.max(0.5, Math.hypot(toX - x, toZ - z) / speed);
	}

	// --------------------------------------------------------------------------------
	// Centipede
	// --------------------------------------------------------------------------------

	private createCentipede(base: { id: number; ageSec: number; delaySec: number; beatenSec: number }, taken: [number, number][]): CentipedeState {
		const cells: number[] = [];
		const walk = (gx: number, gz: number): boolean => {
			cells.length = 0;
			let dir = DIRS[Math.floor(this.rand() * 4)];
			let x = gx;
			let z = gz;
			for (let i = 0; i < CENTIPEDE_CELLS; i++) {
				if (!this.isOpen(x, z)) return false;
				cells.push(x, z);
				// Mostly straight with a bend or two
				if (i % 3 === 2 && this.rand() < 0.6) dir = dir[0] !== 0 ? DIRS[2 + Math.floor(this.rand() * 2)] : DIRS[Math.floor(this.rand() * 2)];
				x += dir[0];
				z += dir[1];
			}
			for (let i = 0; i < cells.length; i += 2) {
				for (let j = i + 2; j < cells.length; j += 2) if (cells[i] === cells[j] && cells[i + 1] === cells[j + 1]) return false;
			}
			return true;
		};
		this.randomOpenCell(taken, 11, walk);
		// The search keeps the best spot, not necessarily the last one walked
		if (cells.length !== CENTIPEDE_CELLS * 2) while (!walk(...this.randomOpenCell(taken, 0)));
		const n = cells.length;
		for (let i = 0; i < n; i += 4) taken.push([cells[i], cells[i + 1]]);
		return {
			...base,
			kind: 'centipede',
			part: 'whole',
			cells,
			tailGX: cells[n - 2],
			tailGZ: cells[n - 1],
			stepElapsedSec: CENTIPEDE_STEP_SEC,
			stepDurationSec: CENTIPEDE_STEP_SEC,
			frozenSec: 0
		};
	}

	/** Bitmask of cuttable body cells currently open because a driving ground rider is on an open side. */
	private getCentipedeOpenMask(s: CentipedeState): number {
		if (s.part !== 'whole') return 0;
		const n = s.cells.length / 2;
		let mask = 0;
		for (let i = CENTIPEDE_MIN_HALF_CELLS; i <= n - 1 - CENTIPEDE_MIN_HALF_CELLS; i++) {
			for (const r of this.riders) {
				if (r.state === VEHICLE_STATE.DRIVING && !r.airborne && isOnCentipedeCellSide(s, i, r.worldX, r.worldZ)) {
					mask |= 1 << i;
					break;
				}
			}
		}
		return mask;
	}

	private stepCentipede(e: Entry<CentipedeState>, dt: number): void {
		const s = e.state;
		if (s.frozenSec > 0) {
			s.frozenSec = Math.max(0, s.frozenSec - dt);
			if (s.frozenSec === 0) this.report('thaw', e);
			return;
		}

		const wasOpenMask = e.openMask;
		let riderCuttingIn = false;
		if (s.part === 'whole') {
			const n = s.cells.length / 2;
			for (let i = CENTIPEDE_MIN_HALF_CELLS; i <= n - 1 - CENTIPEDE_MIN_HALF_CELLS; i++) {
				if ((wasOpenMask & (1 << i)) === 0) continue;
				const cx = s.cells[i * 2];
				const cz = s.cells[i * 2 + 1];
				const x = gridToWorld(cx);
				const z = gridToWorld(cz);
				for (const r of this.riders) {
					if (r.state !== VEHICLE_STATE.DRIVING || r.airborne) continue;
					if (r.nextGX === cx && r.nextGZ === cz && !hasCentipedeCell(s, r.gx, r.gz)) {
						riderCuttingIn = true;
						if (Math.hypot(r.worldX - x, r.worldZ - z) < 4.6) {
							this.cutCentipede(e, i, r.playerId);
							return;
						}
					}
				}
			}
		}

		s.stepElapsedSec = Math.min(s.stepDurationSec, s.stepElapsedSec + dt);
		if (s.stepElapsedSec >= s.stepDurationSec && e.waitSec <= 0 && !riderCuttingIn) {
			const hx = s.cells[0];
			const hz = s.cells[1];
			const bounds = WORM_INNER_QUADRANT_BOUNDS[this.round];
			let best: readonly [number, number] | null = null;
			let bestScore = -Infinity;
			for (const [dx, dz] of DIRS) {
				const nx = hx + dx;
				const nz = hz + dz;
				if (!this.isOpen(nx, nz) || this.arena.hasTrail(nx, nz) || this.arena.hasTrailBetween(hx, hz, nx, nz)) continue;
				if (this.arena.hasSpire(nx, nz) || this.isCellTaken(nx, nz) || this.arena.isVehicleNear(nx, nz, 2)) continue;
				const straight = nx - hx === hx - s.cells[2] && nz - hz === hz - s.cells[3];
				// Keep away from its own body so that it does not trap itself, and from the edge of the arena
				let room = 0;
				for (const [ox, oz] of DIRS) if (this.isOpen(nx + ox * 2, nz + oz * 2) && !this.isCellTaken(nx + ox, nz + oz)) room++;
				const edge = Math.min(nx - bounds.minGX, bounds.maxGX - nx, nz - bounds.minGZ, bounds.maxGZ - nz);
				const score = (straight ? 1.6 : 0) + room * 1.1 + Math.min(5, edge) * 0.2 + this.rand() * 2.2;
				if (score > bestScore) {
					bestScore = score;
					best = [nx, nz];
				}
			}
			if (!best) {
				e.waitSec = 0.3;
			} else {
				s.cells.unshift(best[0], best[1]);
				s.tailGZ = s.cells.pop()!;
				s.tailGX = s.cells.pop()!;
				s.stepElapsedSec = 0;
				e.changed = true;
				this.hazardsDirty = true;
			}
		}

		e.openMask = this.getCentipedeOpenMask(s);
		if (e.openMask !== wasOpenMask) this.hazardsDirty = true;
	}

	/** Splits a whole centipede at body cell `index`: the front half keeps the head, the rear half crawls on by itself. */
	private cutCentipede(e: Entry<CentipedeState>, index: number, playerId: number): void {
		const s = e.state;
		const n = s.cells.length / 2;
		const cut = Math.max(CENTIPEDE_MIN_HALF_CELLS, Math.min(n - 1 - CENTIPEDE_MIN_HALF_CELLS, index));
		const rear: CentipedeState = {
			...s,
			id: this.nextId++,
			part: 'rear',
			cells: s.cells.slice((cut + 1) * 2),
			stepElapsedSec: CENTIPEDE_HALF_STEP_SEC,
			stepDurationSec: CENTIPEDE_HALF_STEP_SEC
		};
		s.part = 'front';
		s.cells.length = cut * 2;
		s.tailGX = s.cells[cut * 2 - 2];
		s.tailGZ = s.cells[cut * 2 - 1];
		s.stepElapsedSec = CENTIPEDE_HALF_STEP_SEC;
		s.stepDurationSec = CENTIPEDE_HALF_STEP_SEC;
		e.openMask = 0;
		const rearEntry = this.addEntry(rear, e.spires.splice(1));
		// Both halves reel for a moment
		e.waitSec = rearEntry.waitSec = 0.9;
		rearEntry.changed = true;
		this.hazardsDirty = true;
		this.report('cut', e, playerId);
	}

	// --------------------------------------------------------------------------------
	// Light Moth
	// --------------------------------------------------------------------------------

	private stepMoth(e: Entry<MothState>, dt: number): void {
		const s = e.state;
		s.legElapsedSec += dt;
		if (s.ownerId > 0) {
			const rider = this.getRider(s.ownerId);
			const x = s.fromX;
			const z = s.fromZ;
			// Break away if the rider crashed/left OR once the trail has been eaten down to default length (20u)
			if (!rider || rider.trailLengthLimit <= FLOOR_TRAIL_LENGTH + 1e-3) {
				s.ownerId = 0;
				e.feeding = false;
				delete s.feeding;
				e.waitSec = 3.5;
				this.glideOn(s, x, z, MOTH_ROAM_SPEED, 12, 30);
				this.report('leave', e);
				return;
			}
			// Clients work this chase out from the rendered trail, so only the simulation keeps the position
			const dx = rider.tailX - x;
			const dz = rider.tailZ - z;
			const d = Math.hypot(dx, dz);
			const move = Math.min(d, MOTH_APPROACH_SPEED * dt);
			if (d > 1e-6) {
				s.fromX = s.toX = x + (dx / d) * move;
				s.fromZ = s.toZ = z + (dz / d) * move;
			}
			if (d < 4 && !e.feeding) {
				e.feeding = true;
				s.feeding = true;
				e.changed = true;
			}
			const col = POWER_COLLECTORS[this.round];
			if (e.feeding && Math.hypot(s.fromX - col.worldX, s.fromZ - col.worldZ) <= MOTH_COLLECTOR_RADIUS) {
				this.beat(e, rider.playerId, s.fromX, s.fromZ);
			}
			return;
		}

		const x = glideX(s);
		const z = glideZ(s);
		if (e.waitSec <= 0) {
			let best: CreatureRider | null = null;
			let bestD = MOTH_NOTICE_RADIUS;
			for (const r of this.riders) {
				// Moths only eat trails longer than the default 20u length
				if (
					r.state !== VEHICLE_STATE.DRIVING ||
					r.inCinematic ||
					r.trailLengthLimit <= FLOOR_TRAIL_LENGTH + 0.5 ||
					r.trailLength <= FLOOR_TRAIL_LENGTH + 0.5
				) {
					continue;
				}
				const d = Math.hypot(r.tailX - x, r.tailZ - z);
				if (d >= bestD) continue;
				if (
					this.entries.filter((o) => o.state.kind === 'moth' && o.state.beatenSec < 0 && o.state.ownerId === r.playerId).length >=
					MAX_MOTHS_PER_RIDER
				) {
					continue;
				}
				bestD = d;
				best = r;
			}
			if (best) {
				s.ownerId = best.playerId;
				delete s.feeding;
				s.fromX = s.toX = x;
				s.fromZ = s.toZ = z;
				this.report('feed', e, best.playerId);
				return;
			}
		}
		if (s.legElapsedSec >= s.legDurationSec) {
			this.glideOn(s, x, z, MOTH_ROAM_SPEED, 12, 30);
			e.changed = true;
		}
	}

	// --------------------------------------------------------------------------------
	// Hunter
	// --------------------------------------------------------------------------------

	private stepHunter(e: Entry<HunterState>, dt: number): void {
		const s = e.state;
		if (s.mode === 'clamped') {
			const rider = this.getRider(s.targetId);
			if (rider) {
				s.fromX = s.toX = rider.worldX;
				s.fromZ = s.toZ = rider.worldZ;
			} else {
				this.hunterBreakOff(e, s.fromX, s.fromZ, 6);
			}
			return;
		}

		s.legElapsedSec += dt;
		const x = glideX(s);
		const z = glideZ(s);
		if (s.mode === 'chase') {
			const rider = this.getRider(s.targetId);
			e.chaseSec -= dt;
			if (!rider || rider.inCinematic || e.chaseSec <= 0) {
				this.hunterBreakOff(e, x, z, 3);
				return;
			}
			const d = Math.hypot(rider.worldX - x, rider.worldZ - z);
			if (rider.hasSeeker && d < HUNTER_SCARE_RADIUS) {
				// The Seeker takes the fright for its rider, who gets a head start out of it
				this.arena.scareSeeker(rider.playerId);
				this.report('scare', e, rider.playerId);
				this.hunterBreakOff(e, x, z, 3.5);
				return;
			}
			if (d < HUNTER_CATCH_RADIUS && !rider.airborne) {
				s.mode = 'clamped';
				this.report('clamp', e, rider.playerId);
				return;
			}
			if (s.legElapsedSec >= CHASE_LEG_SEC) {
				// Aims a little behind the rider so that it closes in along the trail
				const step = Math.min(d, HUNTER_CHASE_SPEED * CHASE_LEG_SEC);
				s.fromX = x;
				s.fromZ = z;
				s.toX = x + ((rider.worldX - x) / Math.max(d, 1e-6)) * step;
				s.toZ = z + ((rider.worldZ - z) / Math.max(d, 1e-6)) * step;
				s.legElapsedSec = 0;
				s.legDurationSec = CHASE_LEG_SEC;
				e.changed = true;
			}
			return;
		}

		if (e.waitSec <= 0) {
			const rider = this.nearestRider(
				x,
				z,
				HUNTER_NOTICE_RADIUS,
				(r) =>
					!r.inCinematic &&
					!this.entries.some((o) => o.state.kind === 'hunter' && o.state.targetId === r.playerId && o.state.beatenSec < 0)
			);
			if (rider) {
				s.mode = 'chase';
				s.targetId = rider.playerId;
				e.chaseSec = 9;
				s.fromX = s.toX = x;
				s.fromZ = s.toZ = z;
				s.legElapsedSec = CHASE_LEG_SEC;
				s.legDurationSec = CHASE_LEG_SEC;
				this.report('chase', e, rider.playerId);
				return;
			}
		}
		if (s.legElapsedSec >= s.legDurationSec) {
			this.glideOn(s, x, z, HUNTER_PATROL_SPEED, 25, 60);
			e.changed = true;
		}
	}

	private hunterBreakOff(e: Entry<HunterState>, x: number, z: number, restSec: number): void {
		const s = e.state;
		if (s.mode === 'clamped') this.report('release', e, s.targetId);
		s.mode = 'patrol';
		s.targetId = 0;
		e.waitSec = restSec;
		e.changed = true;
		this.glideOn(s, x, z, HUNTER_PATROL_SPEED * 1.5, 30, 60);
	}

	// --------------------------------------------------------------------------------
	// Jellyfish
	// --------------------------------------------------------------------------------

	private stepJelly(e: Entry<JellyState>, dt: number): void {
		const s = e.state;
		if (s.frozenSec > 0) {
			s.frozenSec = Math.max(0, s.frozenSec - dt);
			if (s.frozenSec === 0) {
				this.glideOn(s, s.fromX, s.fromZ, JELLY_DRIFT_SPEED, 12, 30);
				this.report('thaw', e);
			}
			return;
		}
		s.legElapsedSec += dt;
		const x = glideX(s);
		const z = glideZ(s);
		if (getJellyHeight(s) <= JELLY_POP_MAX_Y) {
			const rider = this.nearestRider(x, z, JELLY_POP_RADIUS, (r) => r.airborne);
			if (rider) {
				const gx = worldToGrid(x);
				const gz = worldToGrid(z);
				const [fx, fz] = this.isOpen(gx, gz) ? [gx, gz] : this.findSpireCell(gx, gz);
				const wx = gridToWorld(fx);
				const wz = gridToWorld(fz);
				s.fromX = s.toX = wx;
				s.fromZ = s.toZ = wz;
				s.legElapsedSec = 0;
				s.legDurationSec = 1;
				s.frozenSec = JELLY_FROZEN_SEC;
				this.report('freeze', e, rider.playerId);
				return;
			}
		}
		if (s.legElapsedSec >= s.legDurationSec) {
			this.glideOn(s, x, z, JELLY_DRIFT_SPEED, 12, 30);
			e.changed = true;
		}
	}

	// --------------------------------------------------------------------------------
	// Strider
	// --------------------------------------------------------------------------------

	private stepStrider(e: Entry<StriderState>, dt: number): void {
		const s = e.state;
		const moving = s.feet.findIndex((f) => f.phase === 'lifting' || f.phase === 'landing');
		if (moving >= 0) {
			const f = s.feet[moving];
			f.phaseSec += dt;
			const clear =
				!this.arena.hasTrail(f.gx, f.gz) && !this.arena.hasSpire(f.gx, f.gz) && !this.isCellTaken(f.gx, f.gz, e);
			if (f.phase === 'lifting') {
				if (f.phaseSec < STRIDER_LIFT_SEC) return;
				if (clear && !this.arena.isVehicleNear(f.gx, f.gz, 3)) {
					f.phase = 'landing';
					f.phaseSec = 0;
					e.changed = true;
				} else if (f.phaseSec > STRIDER_LIFT_SEC + 1.5) {
					// Somebody keeps that spot busy: put the foot down somewhere else
					const cell = this.pickFootCell(e, moving, f.gx, f.gz);
					if (cell && (cell[0] !== f.gx || cell[1] !== f.gz)) {
						f.fromGX = f.gx;
						f.fromGZ = f.gz;
						f.gx = cell[0];
						f.gz = cell[1];
						e.changed = true;
					}
					f.phaseSec = STRIDER_LIFT_SEC * 0.5;
				}
				return;
			}
			if (f.phaseSec < STRIDER_LAND_SEC) return;
			if (!clear || this.arena.isVehicleNear(f.gx, f.gz, 1)) {
				f.phase = 'lifting';
				f.fromGX = f.gx;
				f.fromGZ = f.gz;
				f.phaseSec = STRIDER_LIFT_SEC * 0.5;
				e.changed = true;
				return;
			}
			f.phase = 'planted';
			f.phaseSec = 0;
			f.fromGX = f.gx;
			f.fromGZ = f.gz;
			e.waitSec = STRIDER_STEP_PAUSE_SEC + s.feet.filter((o) => o.phase === 'locked').length * STRIDER_LOCKED_LEG_PAUSE_SEC;
			this.hazardsDirty = true;
			this.report('stomp', e, undefined, moving);
			return;
		}
		if (e.waitSec > 0) return;

		for (let k = 0; k < GAIT.length; k++) {
			const index = GAIT[(e.nextFoot + k) % GAIT.length];
			const f = s.feet[index];
			// A foot being ringed by light hesitates, which is what gives a rider the time to close the loop
			if (f.phase !== 'planted' || this.countTrailAround(f.gx, f.gz) >= 3) continue;
			const cell = this.pickFootCell(e, index);
			if (!cell) continue;
			f.fromGX = f.gx;
			f.fromGZ = f.gz;
			f.gx = cell[0];
			f.gz = cell[1];
			f.phase = 'lifting';
			f.phaseSec = 0;
			e.nextFoot = (e.nextFoot + k + 1) % GAIT.length;
			e.changed = true;
			this.hazardsDirty = true;
			return;
		}
		e.waitSec = 0.3;
	}

	private getStriderCenter(s: StriderState): [number, number] {
		return [s.feet.reduce((n, f) => n + f.gx, 0) / 4, s.feet.reduce((n, f) => n + f.gz, 0) / 4];
	}

	/** Distance from a cell to the nearest other Strider still standing. */
	private distToOtherStrider(e: Entry, gx: number, gz: number): number {
		let d = Infinity;
		for (const o of this.entries) {
			if (o === e || o.state.kind !== 'strider' || o.state.beatenSec >= 0) continue;
			const [cx, cz] = this.getStriderCenter(o.state);
			d = Math.min(d, Math.hypot(cx - gx, cz - gz));
		}
		return d;
	}

	private countTrailAround(gx: number, gz: number): number {
		let n = 0;
		for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if ((dx || dz) && this.arena.hasTrail(gx + dx, gz + dz)) n++;
		return n;
	}

	/** Where foot `index` goes next: ahead while walking freely, on the spot once a leg is locked. */
	private pickFootCell(e: Entry<StriderState>, index: number, avoidGX = -1, avoidGZ = -1): [number, number] | null {
		const s = e.state;
		const [cx, cz] = this.getStriderCenter(s);
		const pinned = s.feet.some((f) => f.phase === 'locked');
		let lead = 0;
		if (!pinned) {
			if (e.goalGX < 0 || Math.hypot(e.goalGX - cx, e.goalGZ - cz) < 3) {
				const [gx, gz] = this.randomOpenCell([[Math.round(cx), Math.round(cz)]], 12, (x, z) => {
					const r = STRIDER_FOOT_OFFSET + 1;
					if (this.distToOtherStrider(e, x, z) < STRIDER_CLEARANCE * 2) return false;
					return this.isOpen(x - r, z - r) && this.isOpen(x + r, z - r) && this.isOpen(x - r, z + r) && this.isOpen(x + r, z + r);
				});
				e.goalGX = gx;
				e.goalGZ = gz;
			}
			s.heading = approachAngle(s.heading, Math.atan2(e.goalGX - cx, e.goalGZ - cz), 0.3);
			lead = 1.2;
		}
		const sin = Math.sin(s.heading);
		const cos = Math.cos(s.heading);
		const side = (index % 2 === 0 ? 1 : -1) * STRIDER_FOOT_OFFSET;
		const fore = (index < 2 ? 1 : -1) * STRIDER_FOOT_OFFSET + lead;
		// +side is the walker's left: (cos, -sin) for a heading measured from +Z toward +X
		const wantX = cx + side * cos + fore * sin;
		const wantZ = cz - side * sin + fore * cos;
		const room = this.distToOtherStrider(e, s.feet[index].gx, s.feet[index].gz);
		let best: [number, number] | null = null;
		let bestScore = Infinity;
		for (let dz = -2; dz <= 2; dz++) {
			for (let dx = -2; dx <= 2; dx++) {
				const gx = Math.round(wantX) + dx;
				const gz = Math.round(wantZ) + dz;
				if (gx === avoidGX && gz === avoidGZ) continue;
				if (!this.isOpen(gx, gz) || this.arena.hasTrail(gx, gz) || this.arena.hasSpire(gx, gz)) continue;
				if (this.isCellTaken(gx, gz, e, 1)) continue;
				// Two of these giants must not walk through each other
				if (this.distToOtherStrider(e, gx, gz) < Math.min(STRIDER_CLEARANCE, room)) continue;
				// Room for a rider to loop each foot by itself
				if (s.feet.some((o, i) => i !== index && Math.max(Math.abs(o.gx - gx), Math.abs(o.gz - gz)) < 3)) continue;
				const score = Math.hypot(gx - wantX, gz - wantZ) + this.rand() * (pinned ? 1.6 : 0.2);
				if (score < bestScore) {
					bestScore = score;
					best = [gx, gz];
				}
			}
		}
		if (!best) e.goalGX = -1; // Blocked: head somewhere else
		return best;
	}

	private freeStriderSpires(e: Entry<StriderState>): void {
		for (const f of e.state.feet) {
			const slot = e.spires.shift();
			if (slot === undefined) return;
			const cell = this.findSpireCell(f.gx, f.gz);
			this.freed.push({ slot, gx: cell[0], gz: cell[1] });
		}
	}

	// --------------------------------------------------------------------------------
	// Shield Crab
	// --------------------------------------------------------------------------------

	/** True while a rider is close behind it, and so may drive into its back. */
	private isCrabOpen(s: CrabState): boolean {
		for (const r of this.riders) {
			if (r.state === VEHICLE_STATE.DRIVING && this.isBehindCrab(s, r)) return true;
		}
		return false;
	}

	private isBehindCrab(s: CrabState, r: CreatureRider): boolean {
		const dx = r.worldX - gridToWorld(s.gx);
		const dz = r.worldZ - gridToWorld(s.gz);
		if (Math.hypot(dx, dz) > CRAB_REACH_CELLS * 5) return false;
		return Math.abs(angleDelta(s.facing, Math.atan2(dx, dz))) > CRAB_BACK_ANGLE;
	}

	private stepCrab(e: Entry<CrabState>, dt: number): void {
		const s = e.state;
		const x = gridToWorld(s.gx);
		const z = gridToWorld(s.gz);
		const wasOpen = e.latched;
		s.stepElapsedSec = Math.min(CRAB_STEP_SEC, s.stepElapsedSec + dt);

		for (const r of this.riders) {
			if (r.state !== VEHICLE_STATE.DRIVING || r.airborne || r.nextGX !== s.gx || r.nextGZ !== s.gz) continue;
			if (wasOpen && Math.hypot(r.worldX - x, r.worldZ - z) < 4.6) {
				this.beat(e, r.playerId, x, z);
				return;
			}
		}

		const bait = this.arena.getCrabDistraction(s.id);
		if (bait) {
			if (s.targetId !== 0 || s.baitX !== bait.x || s.baitZ !== bait.z) {
				s.targetId = 0;
				s.baitX = bait.x;
				s.baitZ = bait.z;
				e.changed = true;
			}
			// Mesmerized by the Seeker hovering in front of it: faces the Seeker and holds its ground
			s.facing = approachAngle(s.facing, Math.atan2(bait.x - x, bait.z - z), CRAB_TURN_RATE * dt);
		} else {
			if (s.baitX !== undefined || s.baitZ !== undefined) {
				delete s.baitX;
				delete s.baitZ;
				e.changed = true;
			}
			const target = this.nearestRider(x, z, CRAB_NOTICE_RADIUS);
			const targetId = target ? target.playerId : 0;
			if (targetId !== s.targetId) {
				s.targetId = targetId;
				e.changed = true;
			}
			// Startled while someone is right at its back: it stops turning
			const cornered = target !== null && this.isBehindCrab(s, target) && Math.hypot(target.worldX - x, target.worldZ - z) < 11;
			if (target && !cornered) {
				s.facing = approachAngle(s.facing, Math.atan2(target.worldX - x, target.worldZ - z), CRAB_TURN_RATE * dt);
			}

			// Sidles along, mostly at right angles to where it looks
			if (e.waitSec <= 0 && s.stepElapsedSec >= CRAB_STEP_SEC && !cornered) {
				e.waitSec = CRAB_STEP_INTERVAL_SEC * (0.8 + this.rand() * 0.4);
				let best: readonly [number, number] | null = null;
				let bestScore = -Infinity;
				for (const [dx, dz] of DIRS) {
					const nx = s.gx + dx;
					const nz = s.gz + dz;
					if (!this.isOpen(nx, nz) || this.arena.hasTrail(nx, nz) || this.arena.hasTrailBetween(s.gx, s.gz, nx, nz)) continue;
					if (this.arena.hasSpire(nx, nz) || this.isCellTaken(nx, nz, e, 1) || this.arena.isVehicleNear(nx, nz, 2)) continue;
					const sideways = 1 - Math.abs(dx * Math.sin(s.facing) + dz * Math.cos(s.facing));
					const score = sideways * 2 + this.rand() * 1.5 - (nx === s.fromGX && nz === s.fromGZ ? 1 : 0);
					if (score > bestScore) {
						bestScore = score;
						best = [nx, nz];
					}
				}
				if (best) {
					s.fromGX = s.gx;
					s.fromGZ = s.gz;
					s.gx = best[0];
					s.gz = best[1];
					s.stepElapsedSec = 0;
					e.changed = true;
					this.hazardsDirty = true;
				}
			}
		}

		e.latched = this.isCrabOpen(s);
		if (e.latched !== wasOpen) this.hazardsDirty = true;
	}
}
