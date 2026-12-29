/***********************************************************************************
Description: How CPU riders hunt the creatures of Worm Hunt rounds 2-4: what to go for next,
and the short maneuvers (a well-placed jump, circling to a crab's back, shaking off a Hunter)
that the general path search of botAI.ts knows nothing about.
***********************************************************************************/

import {
	angleDelta,
	type CentipedeState,
	CRAB_BACK_ANGLE,
	type CrabState,
	type CreatureState,
	getJellyHeight,
	glideX,
	glideZ,
	isCreatureDown,
	JELLY_POP_MAX_Y,
	JELLY_POP_RADIUS,
	type JellyState,
	MOTH_COLLECTOR_RADIUS
} from '../shared/creatureDefs.js';
import {
	applyTurn,
	CARDINAL_DIR,
	GRID_SPACING,
	gridToWorld,
	JUMP_LANDING_INTERVAL,
	NON_PLAYER_ADJUSTED_SPEED,
	POWER_COLLECTORS,
	worldToGrid
} from '../shared/gridDefs.js';
import { type GridWormState } from '../shared/protocol.js';
import { type BotReadOnlyPlayer, type BotReadOnlySession } from './botAI.js';
import { type DriveRequest, OBSTACLE_LOW_BIT, OBSTACLE_TALL_BIT, POWER_TOWER_BIT } from './gridCore.js';
import { type CellBox, huntId, type HuntReservations, type RetreatMemory } from './huntReservations.js';

/** A box of cells to close a loop of light trail around. */
export interface LassoTarget extends CellBox {
	id: number;
	/** Leave it to a rider who is already this close to it. */
	yieldCells: number;
	/** Changes when a closed loop has done its work, so that the next one starts afresh. */
	stage: number;
	/** The last loop has to come apart before a new one counts. */
	wait: boolean;
}

/** What a CPU rider remembers about its hunt. */
export interface HuntMemory extends RetreatMemory {
	/** What it is heading for (a worm id, or one from `huntId`), or -1. */
	huntTargetId: number;
	/** How strong its claim to that target is: the longer it has been after it, the stronger. */
	huntClaim: number;
	/** What it is circling with its trail, or -1. */
	lassoTargetId: number;
	lassoStage: number;
	/** Intersections left until the end of its trail has passed the Power Collector it just drove by. */
	mothPassSteps: number;
}

/** Path planning helpers shared with `BotAIController`. */
export interface HuntDriver {
	isSafeLassoJump(session: BotReadOnlySession, playerId: number, ax: number, az: number, dir: CARDINAL_DIR): boolean;
	isCellThreatenedByOtherVehicle(session: BotReadOnlySession, selfPlayerId: number, gx: number, gz: number): boolean;
	/** The hunt targets of all other CPU riders in the session, with their strongest claim to each. */
	getOtherHuntClaims(session: BotReadOnlySession, selfPlayerId: number): ReadonlyMap<number, number>;
}

export interface HuntGoal {
	id: number;
	gx: number;
	gz: number;
}

interface Option {
	id: number;
	/** Estimated effort in intersections. */
	cost: number;
	cells: readonly (readonly [number, number])[];
	/** Only waiting nearby while another rider deals with it. */
	standby: boolean;
}

const TURNS = [0, 1, -1] as const;
const SEC_PER_CELL = GRID_SPACING / NON_PLAYER_ADJUSTED_SPEED;
const TAKEN_COST = 28;
const SAME_TARGET_BONUS = 5;
const LONG_TRAIL_CLAIM = 1000;
const STANDBY_COST = 60;
const STANDBY_CELLS = 10;
const MAX_SHAKE_STEPS = 5;

function isHuntable(c: CreatureState): boolean {
	return c.beatenSec < 0 && isCreatureDown(c);
}

function cellsAround(x0: number, x1: number, z0: number, z1: number): [number, number][] {
	return [
		[x0, z0],
		[x1, z0],
		[x1, z1],
		[x0, z1]
	];
}

/** Everything a CPU rider may put a loop of trail around right now. */
export function getCreatureLassoTargets(session: BotReadOnlySession, reservations: HuntReservations): LassoTarget[] {
	const targets: LassoTarget[] = [];
	for (const c of session.creatures ?? []) {
		if (!isHuntable(c) || reservations.isCreatureOffLimits(c)) continue;
		if (c.kind === 'centipede' && c.part !== 'whole') {
			const xs = c.cells.filter((_, i) => i % 2 === 0);
			const zs = c.cells.filter((_, i) => i % 2 === 1);
			const box = { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
			const wait = c.frozenSec > 0 && (session.isCreatureLoopStillClosed?.(c.id) ?? false);
			targets.push({ id: huntId(c.id), ...box, yieldCells: 4, stage: c.frozenSec > 0 ? 1 : 0, wait });
		} else if (c.kind === 'strider') {
			c.feet.forEach((f, i) => {
				if (f.phase === 'locked') return;
				targets.push({ id: huntId(c.id, i), x0: f.gx, x1: f.gx, z0: f.gz, z1: f.gz, yieldCells: 2, stage: 0, wait: f.phase !== 'planted' });
			});
		}
	}
	return targets;
}

export class CreatureHunter {
	constructor(
		private readonly driver: HuntDriver,
		private readonly reservations: HuntReservations
	) {}

	/** A maneuver for the approaching intersection (ax, az) that cannot wait, or null. */
	public tryManeuver(session: BotReadOnlySession, player: BotReadOnlyPlayer, mem: HuntMemory, ax: number, az: number): DriveRequest | null {
		const creatures = session.creatures ?? [];
		if (player.gridState.airborne) return null;
		if (creatures.some((c) => c.kind === 'hunter' && c.beatenSec < 0 && c.mode === 'clamped' && c.targetId === player.playerId)) {
			const shake = this.planTrailJump(session, player, ax, az);
			if (shake) return shake;
		}
		if (mem.lassoTargetId >= 0) return null; // Closing a loop comes first
		for (const c of creatures) {
			if (!isHuntable(c) || this.reservations.isCreatureOffLimits(c)) continue;
			let move: DriveRequest | null = null;
			if (c.kind === 'centipede' && c.part === 'whole') move = this.tryCut(session, player, c, ax, az);
			else if (c.kind === 'jelly') move = this.tryPop(session, player, c, ax, az);
			else if (c.kind === 'crab') move = this.tryFlank(session, player, c, ax, az, mem.huntTargetId === huntId(c.id));
			if (move) return move;
		}
		return null;
	}

	/** Where to drive next: cells around whatever is worth the least effort. Updates `mem.huntTargetId`. */
	public pickGoals(
		session: BotReadOnlySession,
		player: BotReadOnlyPlayer,
		mem: HuntMemory,
		ax: number,
		az: number,
		worms: readonly GridWormState[],
		loopLimit: number
	): HuntGoal[] {
		const others = this.driver.getOtherHuntClaims(session, player.playerId);
		const dist = (gx: number, gz: number): number => Math.abs(gx - ax) + Math.abs(gz - az);
		const options: Option[] = [];
		const claims = new Map<number, number>();
		const add = (id: number, cost: number, cells: readonly (readonly [number, number])[], standby = false): void => {
			const open = cells.filter(([gx, gz]) => this.isFree(session, gx, gz) && !this.reservations.isKeepOut(gx, gz));
			if (open.length === 0 || this.reservations.isReserved(id)) return;
			let total = cost;
			if (others.has(id)) total += standby ? STANDBY_COST : TAKEN_COST;
			if (id === mem.huntTargetId) total -= SAME_TARGET_BONUS;
			options.push({ id, cost: total, cells: open, standby });
		};

		for (const w of worms) {
			if (w.state === 'spire') add(w.id, dist(w.gx, w.gz) - 3, [[w.gx, w.gz]]);
		}

		const col = POWER_COLLECTORS[session.minigameRound] ?? POWER_COLLECTORS[0];
		const colGX = worldToGrid(col.worldX);
		const colGZ = worldToGrid(col.worldZ);
		mem.mothPassSteps = Math.max(0, mem.mothPassSteps - 1);
		for (const c of session.creatures ?? []) {
			if (!isHuntable(c)) continue;
			const id = huntId(c.id);
			switch (c.kind) {
				case 'centipede': {
					const n = c.cells.length / 2;
					if (c.part === 'whole') {
						const mid = Math.floor(n / 2);
						add(id, dist(c.cells[mid * 2], c.cells[mid * 2 + 1]) + 2, this.getFlankCells(c));
					}
					break;
				}
				case 'moth':
					if (c.ownerId === player.playerId) {
						if (dist(colGX, colGZ) * GRID_SPACING <= MOTH_COLLECTOR_RADIUS) {
							// The end of the trail comes past later: carry on with something else until then
							mem.mothPassSteps = Math.ceil(player.gridState.getTrailTarget() / GRID_SPACING) + 5;
						}
						if (mem.mothPassSteps === 0) {
							add(id, dist(colGX, colGZ) - 14, [
								[colGX + 3, colGZ],
								[colGX - 3, colGZ],
								[colGX, colGZ + 3],
								[colGX, colGZ - 3]
							]);
						}
					} else if (c.ownerId === 0) {
						this.addNear(add, id, glideX(c), glideZ(c), (d) => Math.max(0, d - 7) + 12, dist);
					}
					break;
				case 'hunter':
					if (c.mode === 'patrol') this.addNear(add, id, glideX(c), glideZ(c), (d) => Math.max(0, d - 8) + 10, dist);
					break;
				case 'jelly': {
					const x = glideX(c);
					const z = glideZ(c);
					const arriveSec = dist(worldToGrid(x), worldToGrid(z)) * SEC_PER_CELL;
					this.addNear(add, id, x, z, () => (arriveSec + this.getWaitForLowJelly(c, arriveSec)) / SEC_PER_CELL + 1, dist);
					break;
				}
				case 'crab':
					add(id, dist(c.gx, c.gz) + 8, cellsAround(c.gx - 2, c.gx + 2, c.gz - 2, c.gz + 2));
					break;
				case 'strider':
					break; // Its feet are lasso targets
			}
		}
		for (const t of getCreatureLassoTargets(session, this.reservations)) {
			const loop = t.x1 - t.x0 + t.z1 - t.z0 + 4;
			const c = session.creatures!.find((o) => t.id - huntId(o.id) >= 0 && t.id - huntId(o.id) < 10)!;
			const urgent = c.kind === 'centipede' && c.frozenSec > 0 ? -16 : 4;
			const fits = loop <= loopLimit;
			// Two riders looping the same thing only cut each other's trails, so all but one keep out of the way
			const claim = (fits ? LONG_TRAIL_CLAIM : 0) + (t.id === mem.huntTargetId ? (mem.huntClaim % LONG_TRAIL_CLAIM) + 1 : 0);
			const standby = (others.get(t.id) ?? -1) >= claim;
			const margin = standby ? STANDBY_CELLS : t.wait ? 4 : 1;
			claims.set(t.id, claim);
			add(
				t.id,
				dist((t.x0 + t.x1) >> 1, (t.z0 + t.z1) >> 1) + loop + urgent + (fits ? 0 : 40),
				cellsAround(t.x0 - margin, t.x1 + margin, t.z0 - margin, t.z1 + margin),
				standby
			);
		}

		let best: Option | null = null;
		for (const o of options) if (!best || o.cost < best.cost) best = o;
		mem.huntTargetId = best && !best.standby ? best.id : -1;
		mem.huntClaim = claims.get(mem.huntTargetId) ?? 0;
		return best ? best.cells.map(([gx, gz], i) => ({ id: 9600 + i, gx, gz })) : [];
	}

	private addNear(
		add: (id: number, cost: number, cells: readonly (readonly [number, number])[]) => void,
		id: number,
		x: number,
		z: number,
		cost: (dist: number) => number,
		dist: (gx: number, gz: number) => number
	): void {
		const gx = worldToGrid(x);
		const gz = worldToGrid(z);
		add(id, cost(dist(gx, gz)), [
			[gx, gz],
			[gx + 1, gz],
			[gx - 1, gz],
			[gx, gz + 1],
			[gx, gz - 1]
		]);
	}

	public isFree(session: BotReadOnlySession, gx: number, gz: number): boolean {
		const arena = session.arena;
		return arena.inBounds(gx, gz) && (arena.getFlags(gx, gz) & (OBSTACLE_TALL_BIT | POWER_TOWER_BIT | OBSTACLE_LOW_BIT)) === 0;
	}

	/** The next cell when driving on into `dir`, if it is safe to do so. */
	private stepSafely(session: BotReadOnlySession, playerId: number, x: number, z: number, dir: CARDINAL_DIR): { gx: number; gz: number } | null {
		const next = session.arena.stepGridCoord(x, z, dir);
		if (!session.arena.inBounds(next.gx, next.gz)) return null;
		if (session.arena.evaluateCollision(next.gx, next.gz, false, 0, playerId) !== 'None') return null;
		return this.driver.isCellThreatenedByOtherVehicle(session, playerId, next.gx, next.gz) ? null : next;
	}

	// --------------------------------------------------------------------------------
	// Centipede
	// --------------------------------------------------------------------------------

	/** Spots two cells to either side of the middle of its body, from where a jump crosses it. */
	private getFlankCells(c: CentipedeState): [number, number][] {
		const cells: [number, number][] = [];
		const n = c.cells.length / 2;
		for (let i = 3; i < n - 3; i++) {
			const x = c.cells[i * 2];
			const z = c.cells[i * 2 + 1];
			const alongX = c.cells[i * 2 - 2] !== x;
			for (const s of [-2, 2]) cells.push(alongX ? [x, z + s] : [x + s, z]);
		}
		return cells;
	}

	private tryCut(session: BotReadOnlySession, player: BotReadOnlyPlayer, c: CentipedeState, ax: number, az: number): DriveRequest | null {
		for (const turnDir of TURNS) {
			const dir = applyTurn(player.gridState.cardinalDir, turnDir);
			let x = ax;
			let z = az;
			for (let step = 1; step < JUMP_LANDING_INTERVAL; step++) {
				({ gx: x, gz: z } = session.arena.stepGridCoord(x, z, dir));
				for (let i = 0; i < c.cells.length; i += 2) {
					if (c.cells[i] !== x || c.cells[i + 1] !== z) continue;
					if (this.driver.isSafeLassoJump(session, player.playerId, ax, az, dir)) return { turnDir, targetDir: null, jump: true };
				}
			}
		}
		return null;
	}

	// --------------------------------------------------------------------------------
	// Hunter
	// --------------------------------------------------------------------------------

	/** The first move of the shortest way to jump over any light trail, its own included. */
	private planTrailJump(session: BotReadOnlySession, player: BotReadOnlyPlayer, ax: number, az: number): DriveRequest | null {
		const arena = session.arena;
		interface Node {
			x: number;
			z: number;
			dir: CARDINAL_DIR;
			path: readonly number[];
			first: (typeof TURNS)[number] | null;
		}
		const key = (x: number, z: number): number => z * 1000 + x;
		let level: Node[] = [{ x: ax, z: az, dir: player.gridState.cardinalDir, path: [key(player.gridState.gx, player.gridState.gz), key(ax, az)], first: null }];
		for (let depth = 0; depth <= MAX_SHAKE_STEPS && level.length > 0; depth++) {
			for (const node of level) {
				for (const turnDir of TURNS) {
					const dir = applyTurn(node.dir, turnDir);
					let x = node.x;
					let z = node.z;
					let crosses = false;
					for (let step = 1; step < JUMP_LANDING_INTERVAL; step++) {
						({ gx: x, gz: z } = arena.stepGridCoord(x, z, dir));
						if (arena.inBounds(x, z) && (arena.getGroundVehicleId(x, z) !== 0 || node.path.includes(key(x, z)))) crosses = true;
					}
					if (!crosses || node.path.includes(key(...this.jumpEnd(session, node.x, node.z, dir)))) continue;
					if (!this.driver.isSafeLassoJump(session, player.playerId, node.x, node.z, dir)) continue;
					return node.first === null ? { turnDir, targetDir: null, jump: true } : { turnDir: node.first, targetDir: null, jump: false };
				}
			}
			const nextLevel: Node[] = [];
			for (const node of level) {
				for (const turnDir of TURNS) {
					const dir = applyTurn(node.dir, turnDir);
					const next = this.stepSafely(session, player.playerId, node.x, node.z, dir);
					if (!next || node.path.includes(key(next.gx, next.gz))) continue;
					nextLevel.push({ x: next.gx, z: next.gz, dir, path: [...node.path, key(next.gx, next.gz)], first: node.first ?? turnDir });
				}
			}
			level = nextLevel;
		}
		return null;
	}

	private jumpEnd(session: BotReadOnlySession, x: number, z: number, dir: CARDINAL_DIR): [number, number] {
		for (let step = 0; step < JUMP_LANDING_INTERVAL; step++) ({ gx: x, gz: z } = session.arena.stepGridCoord(x, z, dir));
		return [x, z];
	}

	// --------------------------------------------------------------------------------
	// Jellyfish
	// --------------------------------------------------------------------------------

	private isJellyLowIn(c: JellyState, sec: number): boolean {
		return getJellyHeight({ ...c, ageSec: c.ageSec + sec }) <= JELLY_POP_MAX_Y - 0.3;
	}

	/** Seconds to wait for it to be low when arriving in `arriveSec`. */
	private getWaitForLowJelly(c: JellyState, arriveSec: number): number {
		for (let wait = 0; wait < 6; wait += 0.25) if (this.isJellyLowIn(c, arriveSec + wait)) return wait;
		return 6;
	}

	private tryPop(session: BotReadOnlySession, player: BotReadOnlyPlayer, c: JellyState, ax: number, az: number): DriveRequest | null {
		const jx = glideX(c);
		const jz = glideZ(c);
		if (Math.hypot(jx - gridToWorld(ax), jz - gridToWorld(az)) > JELLY_POP_RADIUS + JUMP_LANDING_INTERVAL * GRID_SPACING) return null;
		for (const turnDir of TURNS) {
			const dir = applyTurn(player.gridState.cardinalDir, turnDir);
			let x = ax;
			let z = az;
			for (let step = 1; step < JUMP_LANDING_INTERVAL; step++) {
				({ gx: x, gz: z } = session.arena.stepGridCoord(x, z, dir));
				if (Math.hypot(jx - gridToWorld(x), jz - gridToWorld(z)) > JELLY_POP_RADIUS - 1) continue;
				if (!this.isJellyLowIn(c, (step + 0.5) * SEC_PER_CELL)) continue;
				if (this.driver.isSafeLassoJump(session, player.playerId, ax, az, dir)) return { turnDir, targetDir: null, jump: true };
			}
		}
		return null;
	}

	// --------------------------------------------------------------------------------
	// Shield Crab
	// --------------------------------------------------------------------------------

	/** Circles a crab two cells out until its back is ahead, then drives into it. */
	private tryFlank(
		session: BotReadOnlySession,
		player: BotReadOnlyPlayer,
		c: CrabState,
		ax: number,
		az: number,
		isTarget: boolean
	): DriveRequest | null {
		const dx = ax - c.gx;
		const dz = az - c.gz;
		const ring = Math.max(Math.abs(dx), Math.abs(dz));
		if (ring === 0 || ring > 2) return null;
		const heading = player.gridState.cardinalDir;
		const awayFromFront = (x: number, z: number): number => Math.abs(angleDelta(c.facing, Math.atan2(x - c.gx, z - c.gz)));
		const go = (dir: CARDINAL_DIR): DriveRequest | null => {
			const turnDir = TURNS.find((t) => applyTurn(heading, t) === dir);
			return turnDir === undefined ? null : { turnDir, targetDir: null, jump: false };
		};

		if (dx === 0 || dz === 0) {
			const inward = dx > 0 ? CARDINAL_DIR.LEFT : dx < 0 ? CARDINAL_DIR.RIGHT : dz > 0 ? CARDINAL_DIR.UP : CARDINAL_DIR.DOWN;
			const need = CRAB_BACK_ANGLE + (ring === 1 ? 0.05 : 0.2);
			if (awayFromFront(ax, az) > need && (ring === 1 || this.stepSafely(session, player.playerId, ax, az, inward))) {
				const hit = go(inward);
				if (hit) return hit;
			}
		}
		if (!isTarget || ring !== 2) return null;

		let best: DriveRequest | null = null;
		let bestScore = -Infinity;
		for (const turnDir of TURNS) {
			const dir = applyTurn(heading, turnDir);
			const next = this.stepSafely(session, player.playerId, ax, az, dir);
			if (!next || Math.max(Math.abs(next.gx - c.gx), Math.abs(next.gz - c.gz)) !== 2) continue;
			// Keep going around the same way unless the other one is clearly shorter
			const score = awayFromFront(next.gx, next.gz) + (turnDir === 0 ? 0.8 : 0);
			if (score > bestScore) {
				bestScore = score;
				best = { turnDir, targetDir: null, jump: false };
			}
		}
		return best;
	}
}
