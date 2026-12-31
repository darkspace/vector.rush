/***********************************************************************************
Description: Seekers - playful bionic flyers that share the Worm Hunt rounds.

A Seeker glides around the round's inner quadrant ignoring everyone until a rider who has
no Seeker yet jumps close to it. It then follows that rider (harmlessly: it never blocks,
crashes or cuts a trail) and raises their trail limit to MAX_TRAIL_LENGTH until they crash.

While following, only the owner is authoritative; clients animate the flight themselves
from the owner's path, so a following Seeker costs no network traffic.
***********************************************************************************/

import {
	CRAB_DISTRACT_RADIUS,
	CRAB_DISTRACT_RELEASE_RADIUS,
	type CrabState,
	type CreatureState,
	isCreatureDown,
	SEEKER_CRAB_BAIT_DIST
} from '../shared/creatureDefs.js';
import {
	MAX_SEEKERS,
	SEEKER_BEFRIEND_RADIUS,
	SEEKER_ROAM_SPEED,
	WORM_INNER_QUADRANT_BOUNDS,
	gridToWorld,
	worldToGrid
} from '../shared/gridDefs.js';
import { type SeekerEvent, type SeekerState, VEHICLE_STATE } from '../shared/protocol.js';

/** What a Seeker needs to know about a player, sampled once per tick. */
export interface SeekerRider {
	playerId: number;
	state: VEHICLE_STATE;
	worldX: number;
	worldZ: number;
	airborne: boolean;
	inCinematic?: boolean;
}

const ROAM_LEG_MIN = 18.0;
const ROAM_LEG_MAX = 45.0;
const MIN_SPAWN_SPACING = 40.0;

/** A rider keeps their Seeker while driving, and while rewinding without having crashed. */
function canKeepSeeker(state: VEHICLE_STATE): boolean {
	return state === VEHICLE_STATE.DRIVING || state === VEHICLE_STATE.REWINDING;
}

export class SeekerField {
	public readonly seekers: SeekerState[] = [];
	private rngState = 0x2f6e2b1;
	private round = 0;
	private readonly scared = new Set<number>();

	constructor(private readonly isOpenCell: (round: number, gx: number, gz: number) => boolean) {}

	private nextRand(): number {
		let x = this.rngState | 0;
		x ^= x << 13;
		x ^= x >>> 17;
		x ^= x << 5;
		this.rngState = x | 0;
		return (x >>> 0) / 4294967296;
	}

	public reset(): void {
		this.seekers.length = 0;
		this.scared.clear();
	}

	public start(round: number, count: number, seed: number): void {
		this.reset();
		this.round = round;
		this.rngState = (seed ^ 0x2f6e2b1) | 0 || 0x2f6e2b1;
		for (let i = 0; i < count; i++) this.spawn();
	}

	public copy(): SeekerState[] {
		return this.seekers.map((s) => ({ ...s }));
	}

	public getFollowing(playerId: number): SeekerState | null {
		for (let i = 0; i < this.seekers.length; i++) {
			if (this.seekers[i].ownerId === playerId) return this.seekers[i];
		}
		return null;
	}

	/** Something frightened the Seeker following `playerId`: it leaves its rider on the next step. */
	public scare(playerId: number): void {
		const s = this.getFollowing(playerId);
		if (s) this.scared.add(s.id);
	}

	/** World spot of the befriended Seeker currently hovering in front of crab `creatureId`, or null. */
	public getCrabDistraction(creatureId: number): { x: number; z: number } | null {
		for (let i = 0; i < this.seekers.length; i++) {
			const s = this.seekers[i];
			if (s.ownerId > 0 && s.distractCreatureId === creatureId && s.distractX !== undefined && s.distractZ !== undefined) {
				return { x: s.distractX, z: s.distractZ };
			}
		}
		return null;
	}

	private clearDistraction(s: SeekerState): void {
		delete s.distractCreatureId;
		delete s.distractX;
		delete s.distractZ;
		delete s.distractLookX;
		delete s.distractLookZ;
	}

	/** Picks one fixed open spot in front of a crab where the Seeker hovers to hold its gaze. */
	private pickCrabBaitSpot(cx: number, cz: number, facing: number): [number, number] {
		for (const dist of [SEEKER_CRAB_BAIT_DIST, 8.5]) {
			for (const offset of [0, 0.35, -0.35, 0.7, -0.7]) {
				const a = facing + offset;
				const bx = cx + Math.sin(a) * dist;
				const bz = cz + Math.cos(a) * dist;
				if (this.isOpenCell(this.round, worldToGrid(bx), worldToGrid(bz))) {
					return [bx, bz];
				}
			}
		}
		return [cx + Math.sin(facing) * 8.5, cz + Math.cos(facing) * 8.5];
	}

	public static roamX(s: SeekerState): number {
		return s.fromX + (s.toX - s.fromX) * Math.min(1, s.legElapsedSec / s.legDurationSec);
	}

	public static roamZ(s: SeekerState): number {
		return s.fromZ + (s.toZ - s.fromZ) * Math.min(1, s.legElapsedSec / s.legDurationSec);
	}

	private spawn(): SeekerState | null {
		if (this.seekers.length >= MAX_SEEKERS) return null;
		const b = WORM_INNER_QUADRANT_BOUNDS[this.round];
		let spot: { x: number; z: number } | null = null;
		for (let attempt = 0; attempt < 80; attempt++) {
			const gx = b.minGX + Math.floor(this.nextRand() * (b.maxGX - b.minGX + 1));
			const gz = b.minGZ + Math.floor(this.nextRand() * (b.maxGZ - b.minGZ + 1));
			if (!this.isOpenCell(this.round, gx, gz)) continue;
			spot = { x: gridToWorld(gx), z: gridToWorld(gz) };
			const crowded = this.seekers.some(
				(s) => Math.hypot(SeekerField.roamX(s) - spot!.x, SeekerField.roamZ(s) - spot!.z) < MIN_SPAWN_SPACING
			);
			// Settle for a crowded spot late on rather than leave a rider without a Seeker
			if (!crowded || attempt > 60) break;
		}
		if (!spot) return null;
		const s: SeekerState = {
			id: this.seekers.length,
			ownerId: 0,
			fromX: spot.x,
			fromZ: spot.z,
			toX: spot.x,
			toZ: spot.z,
			legElapsedSec: 0,
			legDurationSec: 1
		};
		this.seekers.push(s);
		this.pickRoamLeg(s, spot.x, spot.z);
		return s;
	}

	/** True when every cell along the straight glide is open, so roaming never crosses the Reactor or a collector. */
	private isGlideClear(x0: number, z0: number, x1: number, z1: number): boolean {
		const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 5));
		for (let i = 1; i <= steps; i++) {
			const u = i / steps;
			if (!this.isOpenCell(this.round, worldToGrid(x0 + (x1 - x0) * u), worldToGrid(z0 + (z1 - z0) * u))) {
				return false;
			}
		}
		return true;
	}

	private pickRoamLeg(s: SeekerState, x: number, z: number): void {
		const b = WORM_INNER_QUADRANT_BOUNDS[this.round];
		let toX = x;
		let toZ = z;
		let found = false;
		for (let attempt = 0; attempt < 24 && !found; attempt++) {
			const ang = this.nextRand() * Math.PI * 2;
			const len = ROAM_LEG_MIN + this.nextRand() * (ROAM_LEG_MAX - ROAM_LEG_MIN);
			const cx = gridToWorld(worldToGrid(x + Math.cos(ang) * len));
			const cz = gridToWorld(worldToGrid(z + Math.sin(ang) * len));
			if (this.isGlideClear(x, z, cx, cz)) {
				toX = cx;
				toZ = cz;
				found = true;
			}
		}
		// Let go outside the quadrant (its rider crashed far away): fly straight back to any open cell
		for (let attempt = 0; attempt < 80 && !found; attempt++) {
			const gx = b.minGX + Math.floor(this.nextRand() * (b.maxGX - b.minGX + 1));
			const gz = b.minGZ + Math.floor(this.nextRand() * (b.maxGZ - b.minGZ + 1));
			if (this.isOpenCell(this.round, gx, gz)) {
				toX = gridToWorld(gx);
				toZ = gridToWorld(gz);
				found = true;
			}
		}
		s.fromX = x;
		s.fromZ = z;
		s.toX = toX;
		s.toZ = toZ;
		s.legElapsedSec = 0;
		s.legDurationSec = Math.max(0.5, Math.hypot(toX - x, toZ - z) / SEEKER_ROAM_SPEED);
	}

	/** Advances every Seeker by one tick. `riders` holds everyone in the round who is not spectating. */
	public step(dt: number, riders: readonly SeekerRider[], creatures: readonly CreatureState[] = []): SeekerEvent[] {
		const events: SeekerEvent[] = [];

		// Someone joined mid-round: make sure there is a Seeker for them too
		if (riders.length > this.seekers.length) {
			const added = this.spawn();
			if (added) events.push({ reason: 'spawn', seekerId: added.id });
		}

		for (let i = 0; i < this.seekers.length; i++) {
			const s = this.seekers[i];
			if (s.ownerId > 0) {
				const rider = riders.find((r) => r.playerId === s.ownerId);
				if (rider && canKeepSeeker(rider.state) && !this.scared.delete(s.id)) {
					if (s.distractCreatureId) {
						const crab = creatures.find(
							(c): c is CrabState => c.kind === 'crab' && c.id === s.distractCreatureId
						);
						const stillValid =
							crab !== undefined &&
							crab.beatenSec < 0 &&
							isCreatureDown(crab) &&
							rider.state === VEHICLE_STATE.DRIVING &&
							Math.hypot(rider.worldX - gridToWorld(crab.gx), rider.worldZ - gridToWorld(crab.gz)) <=
								CRAB_DISTRACT_RELEASE_RADIUS;
						if (stillValid) {
							s.fromX = s.toX = s.distractX!;
							s.fromZ = s.toZ = s.distractZ!;
							continue;
						}
						this.clearDistraction(s);
						s.fromX = s.toX = rider.worldX;
						s.fromZ = s.toZ = rider.worldZ;
						events.push({ reason: 'return', seekerId: s.id });
						continue;
					}

					// Remembered so that it has somewhere to start from if its rider vanishes
					s.fromX = s.toX = rider.worldX;
					s.fromZ = s.toZ = rider.worldZ;

					if (rider.state === VEHICLE_STATE.DRIVING && !rider.inCinematic && creatures.length > 0) {
						let bestCrab: CrabState | null = null;
						let bestD = CRAB_DISTRACT_RADIUS;
						for (let j = 0; j < creatures.length; j++) {
							const c = creatures[j];
							if (c.kind !== 'crab' || c.beatenSec >= 0 || !isCreatureDown(c)) continue;
							if (this.seekers.some((o) => o.ownerId > 0 && o.distractCreatureId === c.id)) continue;
							const d = Math.hypot(rider.worldX - gridToWorld(c.gx), rider.worldZ - gridToWorld(c.gz));
							if (d <= bestD) {
								bestD = d;
								bestCrab = c;
							}
						}
						if (bestCrab) {
							const cx = gridToWorld(bestCrab.gx);
							const cz = gridToWorld(bestCrab.gz);
							const [baitX, baitZ] = this.pickCrabBaitSpot(cx, cz, bestCrab.facing);
							s.distractCreatureId = bestCrab.id;
							s.distractX = baitX;
							s.distractZ = baitZ;
							s.distractLookX = cx;
							s.distractLookZ = cz;
							s.fromX = s.toX = baitX;
							s.fromZ = s.toZ = baitZ;
							events.push({ reason: 'distract', seekerId: s.id });
						}
					}
					continue;
				}
				const startX = s.distractX ?? (rider ? rider.worldX : s.fromX);
				const startZ = s.distractZ ?? (rider ? rider.worldZ : s.fromZ);
				this.clearDistraction(s);
				s.ownerId = 0;
				this.pickRoamLeg(s, startX, startZ);
				events.push({ reason: 'lost', seekerId: s.id });
				continue;
			}

			s.legElapsedSec += dt;
			const sx = SeekerField.roamX(s);
			const sz = SeekerField.roamZ(s);

			let bestRider: SeekerRider | null = null;
			let bestD2 = SEEKER_BEFRIEND_RADIUS * SEEKER_BEFRIEND_RADIUS;
			for (let r = 0; r < riders.length; r++) {
				const rider = riders[r];
				if (!rider.airborne || rider.state !== VEHICLE_STATE.DRIVING) continue;
				const dx = rider.worldX - sx;
				const dz = rider.worldZ - sz;
				const d2 = dx * dx + dz * dz;
				if (d2 <= bestD2 && !this.getFollowing(rider.playerId)) {
					bestD2 = d2;
					bestRider = rider;
				}
			}
			if (bestRider) {
				s.ownerId = bestRider.playerId;
				s.fromX = s.toX = bestRider.worldX;
				s.fromZ = s.toZ = bestRider.worldZ;
				s.legElapsedSec = 0;
				events.push({ reason: 'befriend', seekerId: s.id });
			} else if (s.legElapsedSec >= s.legDurationSec) {
				this.pickRoamLeg(s, s.toX, s.toZ);
				events.push({ reason: 'roam', seekerId: s.id });
			}
		}
		this.scared.clear();
		return events;
	}
}
