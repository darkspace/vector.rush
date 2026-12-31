/***********************************************************************************
Description: Leaves the hunt to the players. Whatever a human rider is close to in a Worm
Hunt round (worms, creatures, white spires, free Seekers) is reserved for them, and CPU riders
give it a wide berth until they have moved on.
***********************************************************************************/

import { type CreatureState, glideX, glideZ, isCreatureDown } from '../shared/creatureDefs.js';
import { WORM_INNER_QUADRANT_BOUNDS, worldToGrid } from '../shared/gridDefs.js';
import { VEHICLE_STATE } from '../shared/protocol.js';
import { type BotReadOnlyPlayer, type BotReadOnlySession } from './botAI.js';
import { SeekerField } from './seekers.js';

/** A player this close (in grid squares) has something to themselves. */
export const RESERVE_CELLS = 10;
/** It stays theirs this long after they moved away, for example to come back for a second loop. */
export const RESERVE_HOLD_SEC = 5.0;
/** CPU riders keep this many grid squares away from what is reserved. */
export const KEEP_OUT_CELLS = 8;
/** A player who has not touched the controls for this long is not hunting, so the round can go on without them. */
export const IDLE_PLAYER_MS = 20_000;

/** Grid cells from corner to corner. */
export interface CellBox {
	x0: number;
	x1: number;
	z0: number;
	z1: number;
}

interface Reservation extends CellBox {
	untilSec: number;
}

/** Unique per creature and, for a Strider, foot; never the id of a worm. */
export function huntId(creatureId: number, foot = 0): number {
	return 1000 + creatureId * 10 + foot;
}

const SEEKER_KEY = 100000;

export function distToBox(gx: number, gz: number, b: CellBox): number {
	return Math.max(b.x0 - gx, gx - b.x1, b.z0 - gz, gz - b.z1, 0);
}

/** The cells a creature takes up. */
function getCreatureBox(c: CreatureState): CellBox {
	const xs: number[] = [];
	const zs: number[] = [];
	if (c.kind === 'centipede') {
		c.cells.forEach((v, i) => (i % 2 === 0 ? xs : zs).push(v));
	} else if (c.kind === 'strider') {
		for (const f of c.feet) {
			xs.push(f.gx);
			zs.push(f.gz);
		}
	} else if (c.kind === 'crab') {
		xs.push(c.gx);
		zs.push(c.gz);
	} else {
		xs.push(worldToGrid(glideX(c)));
		zs.push(worldToGrid(glideZ(c)));
	}
	return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
}

/** The rider a creature has attached itself to, or 0. */
function getHeldRider(c: CreatureState): number {
	return c.kind === 'moth' ? c.ownerId : c.kind === 'hunter' ? c.targetId : 0;
}

/** Where a CPU rider waits while there is nothing left for it, or -1. */
export interface RetreatMemory {
	retreatGX: number;
	retreatGZ: number;
}

const RETREAT_GRID_STEP = 4;

export class HuntReservations {
	private readonly reserved = new Map<number, Reservation>();
	/** What CPU riders have to stay away from. Seekers do not mind them passing. */
	private readonly keepOuts: CellBox[] = [];
	private readonly players: BotReadOnlyPlayer[] = [];
	private updatedSec = -1;
	private round = -1;

	/** Call before asking anything; does its work at most once per simulation tick. */
	public update(session: BotReadOnlySession): void {
		const now = session.simTimeSec;
		if (now === this.updatedSec && session.minigameRound === this.round) return;
		if (now < this.updatedSec || session.minigameRound !== this.round) this.reserved.clear();
		this.updatedSec = now;
		this.round = session.minigameRound;

		this.players.length = 0;
		for (const p of session.players.values()) {
			const idle = Date.now() - (p.lastInputTime ?? 0) > IDLE_PLAYER_MS;
			if (!p.isBot && !idle && p.state === VEHICLE_STATE.DRIVING) this.players.push(p);
		}

		const present = new Set<number>();
		for (const w of session.worms ?? []) {
			if (w.state === 'held' || w.state === 'collected') continue;
			this.review(w.id, { x0: Math.min(w.gx, w.prevGX), x1: Math.max(w.gx, w.prevGX), z0: Math.min(w.gz, w.prevGZ), z1: Math.max(w.gz, w.prevGZ) }, present);
		}
		for (const c of session.creatures ?? []) {
			if (c.beatenSec >= 0 || !isCreatureDown(c)) continue;
			const heldId = getHeldRider(c);
			const held = heldId > 0 ? session.players.get(heldId) : undefined;
			// One that hangs on to a CPU rider is that rider's own problem
			if (held?.isBot) continue;
			const id = huntId(c.id);
			const box = getCreatureBox(c);
			const heldByActiveHuman = heldId > 0 && this.players.some((p) => p.playerId === heldId);
			const lasts =
				heldByActiveHuman ||
				((c.kind === 'centipede' || c.kind === 'jelly') && c.frozenSec > 0 && this.reserved.has(id));
			this.review(id, box, present, lasts);
		}
		const seekers = session.seekers ?? [];
		for (const s of seekers) {
			if (s.ownerId > 0) continue;
			const gx = worldToGrid(SeekerField.roamX(s));
			const gz = worldToGrid(SeekerField.roamZ(s));
			const wanted = (p: BotReadOnlyPlayer): boolean => !seekers.some((o) => o.ownerId === p.playerId);
			this.review(SEEKER_KEY + s.id, { x0: gx, x1: gx, z0: gz, z1: gz }, present, false, wanted);
		}
		this.keepOuts.length = 0;
		for (const [id, box] of this.reserved) {
			if (!present.has(id)) this.reserved.delete(id);
			else if (id < SEEKER_KEY) this.keepOuts.push(box);
		}
	}

	/** `lasts`: reserved whether or not a player is near. */
	private review(id: number, box: CellBox, present: Set<number>, lasts = false, wanted?: (p: BotReadOnlyPlayer) => boolean): void {
		const near =
			lasts || this.players.some((p) => distToBox(p.gridState.gx, p.gridState.gz, box) <= RESERVE_CELLS && (!wanted || wanted(p)));
		const old = this.reserved.get(id);
		const untilSec = near ? this.updatedSec + RESERVE_HOLD_SEC : (old?.untilSec ?? -1);
		if (untilSec < this.updatedSec) return;
		present.add(id);
		this.reserved.set(id, { ...box, untilSec });
	}

	/** `targetId`: a worm or white spire id, or one from `huntId` (any foot of a Strider stands for all of it). */
	public isReserved(targetId: number): boolean {
		return this.reserved.has(targetId >= 1000 ? targetId - (targetId % 10) : targetId);
	}

	public isSeekerReserved(seekerId: number): boolean {
		return this.reserved.has(SEEKER_KEY + seekerId);
	}

	/** True on and around anything reserved: that is where the player needs the room. */
	public isKeepOut(gx: number, gz: number, margin = KEEP_OUT_CELLS): boolean {
		return this.keepOuts.some((b) => distToBox(gx, gz, b) <= margin);
	}

	/** Whether CPU riders have to leave a creature alone, be it for its own sake or for what is next to it. */
	public isCreatureOffLimits(c: CreatureState): boolean {
		if (this.keepOuts.length === 0) return false;
		const b = getCreatureBox(c);
		return this.isReserved(huntId(c.id)) || this.isKeepOut((b.x0 + b.x1) >> 1, (b.z0 + b.z1) >> 1);
	}

	/** Calls back for every cell around what is reserved. */
	public forEachKeepOutCell(visit: (gx: number, gz: number) => void): void {
		for (const b of this.keepOuts) {
			for (let gz = b.z0 - KEEP_OUT_CELLS; gz <= b.z1 + KEEP_OUT_CELLS; gz++) {
				for (let gx = b.x0 - KEEP_OUT_CELLS; gx <= b.x1 + KEEP_OUT_CELLS; gx++) visit(gx, gz);
			}
		}
	}

	/** A place in the quadrant for a CPU rider at (ax, az) to pass the time out of everyone's way, or null. */
	public pickRetreat(mem: RetreatMemory, ax: number, az: number, isFree: (gx: number, gz: number) => boolean): [number, number] | null {
		const dist = (gx: number, gz: number): number => Math.abs(gx - ax) + Math.abs(gz - az);
		const suits = (gx: number, gz: number): boolean => !this.isKeepOut(gx, gz, KEEP_OUT_CELLS + 3) && isFree(gx, gz);
		if (mem.retreatGX >= 0 && dist(mem.retreatGX, mem.retreatGZ) > 3 && suits(mem.retreatGX, mem.retreatGZ)) {
			return [mem.retreatGX, mem.retreatGZ];
		}
		mem.retreatGX = -1;
		const bounds = WORM_INNER_QUADRANT_BOUNDS[this.round];
		let bestD = Infinity;
		for (let gz = bounds.minGZ + 2; gz <= bounds.maxGZ - 2; gz += RETREAT_GRID_STEP) {
			for (let gx = bounds.minGX + 2; gx <= bounds.maxGX - 2; gx += RETREAT_GRID_STEP) {
				// Far enough to keep it moving
				const d = Math.abs(dist(gx, gz) - 14);
				if (d >= bestD || dist(gx, gz) < 8 || !suits(gx, gz)) continue;
				bestD = d;
				mem.retreatGX = gx;
				mem.retreatGZ = gz;
			}
		}
		return mem.retreatGX >= 0 ? [mem.retreatGX, mem.retreatGZ] : null;
	}
}
