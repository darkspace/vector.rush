/***********************************************************************************
Description: Headless verification of the creatures of Worm Hunt rounds 2-4. Scripted riders
drive real loops and jumps through the simulation, one creature at a time, and CPU riders
play each round from beginning to end, and leave creatures to a player who is near.
***********************************************************************************/

import assert from 'node:assert/strict';
import { BUILDING_FOOTPRINTS, GameSession } from '../sim/gameSession.js';
import { type CellBox, distToBox, IDLE_PLAYER_MS, KEEP_OUT_CELLS } from '../sim/huntReservations.js';
import { OPEN_SESSION_RULES } from '../sim/sessionRules.js';
import {
	CENTIPEDE_CELLS,
	CENTIPEDE_FROZEN_SEC,
	CENTIPEDE_MIN_HALF_CELLS,
	CRAB_BACK_ANGLE,
	CREATURE_ARRIVE_SEC,
	CREATURE_ARRIVE_WINDOW_SEC,
	type CentipedeState,
	type CrabState,
	type CreatureEvent,
	type CreatureKind,
	type CreatureState,
	HUNTER_CLAMP_SPEED_SCALE,
	type HunterState,
	JELLY_FROZEN_SEC,
	JELLY_HIGH_Y,
	JELLY_LOW_Y,
	JELLY_POP_MAX_Y,
	type JellyState,
	MOTH_EAT_FULL_DURATION_SEC,
	MOTH_EAT_RATE_PER_SEC,
	type MothState,
	ROUND_CREATURES,
	STRIDER_COLLAPSE_SEC,
	type StriderState,
	angleDelta,
	getCreatureSpireCount,
	getJellyHeight,
	glideX,
	glideZ,
	isCreatureDown
} from '../shared/creatureDefs.js';
import {
	CARDINAL_DIR,
	FLOOR_TRAIL_LENGTH,
	MAX_ROUND_SPIRES,
	MAX_TRAIL_LENGTH,
	POWER_COLLECTORS,
	REACTOR_PHASE,
	TOTAL_GRID_SQUARES,
	WORM_TRANSFORM_DURATION_SEC,
	gridToWorld,
	isGridInReactorNoTrailZone,
	isGridInWormInnerQuadrant,
	worldToGrid
} from '../shared/gridDefs.js';
import { AVAILABLE_COLORS, TICK_DT, VEHICLE_STATE } from '../shared/protocol.js';

type Rider = NonNullable<ReturnType<GameSession['addPlayer']>>;
/** A cell where a scripted rider turns (or jumps) toward the next one. */
type Waypoint = readonly [gx: number, gz: number, jump?: boolean];

/** A round with scripted riders, in which each creature can be tried on its own. */
class Stage {
	public readonly session: GameSession;
	public readonly riders: Rider[] = [];
	public readonly events: CreatureEvent[] = [];
	public updates = 0;
	public updateBytes = 0;

	constructor(public readonly round: number, riderCount: number) {
		this.session = new GameSession(`test_creatures_${round}_${riderCount}`, OPEN_SESSION_RULES, false);
		for (let n = 1; n <= riderCount; n++) this.join(n);
		clearCity(this.session);
		const broadcast = this.session.broadcast.bind(this.session);
		this.session.broadcast = (payload: any): void => {
			if (payload.type === 'creature_update') {
				this.updates++;
				this.updateBytes += JSON.stringify(payload).length;
				this.events.push(...payload.events);
			}
			broadcast(payload);
		};
		this.session.startWormRound(round);
	}

	public join(n: number): Rider {
		const p = this.session.addPlayer(null, `P${n}`, AVAILABLE_COLORS[n - 1], 'PROTOTYPE', 'STANDARD', `c${n}`, 'manual', 0, '127.0.0.1', false)!;
		p.state = VEHICLE_STATE.DRIVING;
		p.materializeFraction = 1.0;
		p.parkAt(this.session.arena, gridToWorld(20), gridToWorld(16 + n * 4), CARDINAL_DIR.RIGHT);
		this.riders.push(p);
		return p;
	}

	public get field(): any {
		return (this.session as any).creatureField;
	}

	public get reasons(): string[] {
		return this.events.map((e) => e.reason);
	}

	/** Leaves only one creature of `kind`, already down and with everything it was up to forgotten. */
	public only<S extends CreatureState>(kind: S['kind'], state: Partial<S>): S {
		const entries = this.field.entries as any[];
		const entry = entries.find((e) => e.state.kind === kind);
		entries.splice(0, entries.length, entry);
		Object.assign(entry.state, { ageSec: 100, delaySec: 0 }, structuredClone(state));
		Object.assign(entry, { waitSec: 0, latched: false, feeding: false });
		for (const s of this.session.seekers) Object.assign(s, still(20, 40 + s.id));
		this.session.arena.clearAllTrails();
		this.field.hazardsDirty = true;
		this.events.length = 0;
		return entry.state;
	}

	public entry(id: number): any {
		return this.field.entries.find((e: any) => e.state.id === id);
	}

	public start(p: Rider, gx: number, gz: number, dir: CARDINAL_DIR): void {
		p.spawnAt(this.session.arena, gridToWorld(gx), gridToWorld(gz), dir);
		p.beginDriving(this.session.arena);
		p.gridState.speed = 20;
	}

	public run(seconds: number, everyTick?: () => void): void {
		for (let t = 0; t < seconds / TICK_DT; t++) {
			everyTick?.();
			this.session.stepHeadlessTick(TICK_DT);
		}
	}

	/** Steers `p` along the waypoints, then lets it roll on. Ground creatures stand still meanwhile. */
	public drive(p: Rider, path: readonly Waypoint[], until?: () => boolean): void {
		let i = 0;
		for (let t = 0; t < 40 / TICK_DT; t++) {
			const gs = p.gridState;
			const next = this.session.arena.stepGridCoord(gs.gx, gs.gz, gs.cardinalDir);
			if (i < path.length && next.gx === path[i][0] && next.gz === path[i][1]) {
				const to = path[i + 1];
				const targetDir = to ? directionTo(path[i], to) : null;
				this.session.handleInput(p.playerId, { turnDir: 0, targetDir, jump: path[i][2] === true });
				i++;
			}
			this.freeze();
			this.session.stepHeadlessTick(TICK_DT);
			if (until ? until() : i === path.length && gs.gx === path[i - 1][0] && gs.gz === path[i - 1][1]) return;
			assert.notEqual(p.state, VEHICLE_STATE.DEREZ, `The rider crashed near (${gs.gx},${gs.gz}) at waypoint ${i}`);
		}
		assert.fail(`The rider only got to waypoint ${i} of ${path.length}`);
	}

	/** Keeps crawling and walking creatures where they are. */
	public freeze(): void {
		for (const e of this.field.entries) if (e.state.kind !== 'moth' && e.state.kind !== 'hunter') e.waitSec = 1;
	}

	/** Runs into whatever is ahead and reports whether that was the end of it. */
	public crashesWhenDriving(p: Rider, gx: number, gz: number, dir: CARDINAL_DIR): boolean {
		this.start(p, gx, gz, dir);
		let crashed = false;
		this.run(1.6, () => {
			this.freeze();
			crashed ||= p.state === VEHICLE_STATE.DEREZ;
		});
		return crashed;
	}
}

function clearCity(session: GameSession): void {
	session.poweredSquaresMask = 0;
	for (let sq = 0; sq < TOTAL_GRID_SQUARES; sq++) session.arena.setSquareBuildingsActive(BUILDING_FOOTPRINTS, sq, false);
}

function directionTo(a: Waypoint, b: Waypoint): CARDINAL_DIR {
	if (b[0] !== a[0]) return b[0] > a[0] ? CARDINAL_DIR.RIGHT : CARDINAL_DIR.LEFT;
	return b[1] > a[1] ? CARDINAL_DIR.DOWN : CARDINAL_DIR.UP;
}

/** A flight that stays at one cell. */
function still(gx: number, gz: number): { fromX: number; fromZ: number; toX: number; toZ: number; legElapsedSec: number; legDurationSec: number } {
	const x = gridToWorld(gx);
	const z = gridToWorld(gz);
	return { fromX: x, toX: x, fromZ: z, toZ: z, legElapsedSec: 0, legDurationSec: 1e6 };
}

function cellsOf(c: CreatureState): [number, number][] {
	if (c.kind === 'centipede') return c.cells.flatMap((v, i) => (i % 2 === 0 ? [[v, c.cells[i + 1]] as [number, number]] : []));
	if (c.kind === 'crab') return [[c.gx, c.gz]];
	if (c.kind === 'strider') return c.feet.map((f) => [f.gx, f.gz]);
	return [];
}

function testRoundSetup(): void {
	for (let round = 1; round < ROUND_CREATURES.length; round++) {
		assert.equal(ROUND_CREATURES[round].length, 2, 'Every round must have two kinds of creatures');
		for (let riders = 1; riders <= 4; riders++) {
			const s = new Stage(round, riders);
			for (const spec of ROUND_CREATURES[round]) {
				const count = s.session.creatures.filter((c) => c.kind === spec.kind).length;
				assert.equal(count, spec.perPlayer * riders, `Round ${round + 1}: number of ${spec.kind}s for ${riders} rider(s)`);
			}
			const spires = getCreatureSpireCount(round, riders);
			assert.ok(spires <= MAX_ROUND_SPIRES, 'Clients only have room for so many white spires');
			assert.equal(s.session.worms.length, spires);
			assert.ok(s.session.worms.every((w) => w.state === 'held'), 'All white spires must start out held by the creatures');
			assert.deepEqual(s.field.entries.flatMap((e: any) => e.spires), s.session.worms.map((w) => w.id), 'Each spire must be held by exactly one creature');
			assert.equal(s.session.getReactorSyncState().creatures.length, s.session.creatures.length, 'Joining clients must be told about them');

			// Left alone they come down one by one, move about and keep to the open floor, apart from each other
			s.run(CREATURE_ARRIVE_SEC + CREATURE_ARRIVE_WINDOW_SEC + 0.5);
			assert.ok(s.session.creatures.every(isCreatureDown), 'Everyone must be down after the arrival window');
			const first = JSON.stringify(s.session.creatures.map(cellsOf));
			s.updates = 0;
			s.updateBytes = 0;
			for (let sec = 0; sec < 20; sec++) {
				s.run(1);
				const used = new Set<string>();
				const centers = s.session.creatures.flatMap((c) =>
					c.kind === 'strider' ? [[c.feet.reduce((n, f) => n + f.gx, 0) / 4, c.feet.reduce((n, f) => n + f.gz, 0) / 4]] : []
				);
				centers.forEach(([ax, az], i) =>
					centers.slice(i + 1).forEach(([bx, bz]) => {
						const d = Math.hypot(ax - bx, az - bz);
						assert.ok(d > 5, `Striders must not walk through each other (${d.toFixed(1)} squares apart)`);
					})
				);
				for (const c of s.session.creatures) {
					for (const [gx, gz] of cellsOf(c)) {
						assert.ok(isGridInWormInnerQuadrant(round, gx, gz) && !isGridInReactorNoTrailZone(gx, gz), `${c.kind} left the quadrant at (${gx},${gz})`);
						assert.ok(!used.has(`${gx},${gz}`), `Two creatures share the cell (${gx},${gz})`);
						used.add(`${gx},${gz}`);
					}
				}
			}
			if (round !== 2) assert.notEqual(JSON.stringify(s.session.creatures.map(cellsOf)), first, 'Ground creatures must get around');
			assert.ok(s.session.worms.every((w) => w.state === 'held'), 'Nothing may be beaten without a rider');
			assert.ok(s.updateBytes / 20 < 6000, `Creatures must be cheap to send, not ${(s.updateBytes / 20).toFixed(0)} bytes/s`);

			s.session.startMinigameRound(round);
			assert.equal(s.session.creatures.length, 0, 'They must be gone with the end of the round');
			s.session.dispose();
		}
	}
	console.log('[PASS] Rounds 2-4: two kinds each for 1-4 riders, spires all held, arrive in time, stay in bounds and apart.');
}

/** Checks that a freed white spire rises, stands and can be collected. */
function collectSpire(s: Stage, p: Rider): void {
	const w = s.session.worms.find((o) => o.state === 'transforming' || o.state === 'spire')!;
	assert.ok(w, 'A beaten creature must leave a white spire');
	s.run(WORM_TRANSFORM_DURATION_SEC + 0.1);
	assert.equal(w.state, 'spire');
	s.session.arena.clearAllTrails();
	s.start(p, w.gx - 4, w.gz, CARDINAL_DIR.RIGHT);
	s.run(1.4);
	assert.equal(w.state, 'collected');
	assert.equal(w.collectedBy, p.playerId);
}

function testCentipede(): void {
	const s = new Stage(1, 1);
	const [p] = s.riders;
	const cells: number[] = [];
	for (let i = 0; i < CENTIPEDE_CELLS; i++) cells.push(138 - i, 135);
	const whole = { cells: cells.slice(), tailGX: 130, tailGZ: 135, stepElapsedSec: 1, frozenSec: 0 };
	const c = s.only<CentipedeState>('centipede', whole);

	// Head, front, and tail ends must remain solid
	assert.equal(s.crashesWhenDriving(p, 142, 135, CARDINAL_DIR.LEFT), true, 'Its head must be solid');
	assert.deepEqual(s.reasons, []);
	s.run(4);
	s.only<CentipedeState>('centipede', whole);
	assert.equal(s.crashesWhenDriving(p, 137, 131, CARDINAL_DIR.DOWN), true, 'Its front end must be solid');
	assert.deepEqual(s.reasons, []);
	s.run(4);
	s.only<CentipedeState>('centipede', whole);
	assert.equal(s.crashesWhenDriving(p, 131, 131, CARDINAL_DIR.DOWN), true, 'Its tail end must be solid');
	assert.deepEqual(s.reasons, []);
	s.run(4);
	s.only<CentipedeState>('centipede', whole);

	// Jumping over the middle must be safe and must NOT cut it
	s.start(p, 134, 130, CARDINAL_DIR.DOWN);
	s.drive(p, [[134, 133, true], [134, 139]]);
	assert.equal(p.state, VEHICLE_STATE.DRIVING, 'Jumping over it must be safe');
	assert.deepEqual(s.reasons, [], 'Jumping over it must not cut it');
	assert.equal(s.session.creatures.length, 1);

	// Driving straight into the side of the middle cuts it cleanly in two
	s.only<CentipedeState>('centipede', whole);
	s.start(p, 134, 130, CARDINAL_DIR.DOWN);
	s.drive(p, [[134, 139]]);
	assert.equal(p.state, VEHICLE_STATE.DRIVING, 'Driving into its weak side must be safe');
	assert.deepEqual(s.reasons, ['cut']);
	assert.equal(s.session.creatures.length, 2);
	const [front, rear] = s.session.creatures as CentipedeState[];
	assert.equal(front, c);
	assert.deepEqual([front.part, rear.part], ['front', 'rear']);
	assert.equal(front.cells.length + rear.cells.length, (CENTIPEDE_CELLS - 1) * 2, 'Only the cut cell may go');
	assert.ok(Math.min(front.cells.length, rear.cells.length) >= CENTIPEDE_MIN_HALF_CELLS * 2);
	assert.deepEqual(cellsOf(front), [[138, 135], [137, 135], [136, 135], [135, 135]]);
	assert.deepEqual([s.entry(front.id).spires.length, s.entry(rear.id).spires.length], [1, 1], 'Each half must hold one of its spires');

	// Cut halves are solid again
	assert.equal(s.crashesWhenDriving(p, 136, 131, CARDINAL_DIR.DOWN), true, 'A cut half must be solid');
	s.run(4, () => s.freeze());

	// A loop around the front half freezes it. That takes the longer trail of a Seeker.
	const seeker = s.session.seekers[0];
	seeker.ownerId = p.playerId;
	// Closed by a jump over its own beginning
	const loop: Waypoint[] = [[139, 134], [139, 136], [134, 136], [134, 135, true], [134, 131]];
	const goAround = (): void => {
		s.session.arena.clearAllTrails();
		s.start(p, 132, 134, CARDINAL_DIR.RIGHT);
		p.gridState.trailLengthLimit = MAX_TRAIL_LENGTH;
		const seen = s.events.length;
		s.drive(p, loop, () => s.events.length > seen);
	};
	s.events.length = 0;
	goAround();
	assert.equal(p.gridState.trailLengthLimit, MAX_TRAIL_LENGTH);
	assert.deepEqual(s.reasons, ['freeze']);
	assert.ok(front.frozenSec > CENTIPEDE_FROZEN_SEC - 0.1 && front.beatenSec < 0, 'The first loop must only freeze it');
	assert.equal(rear.frozenSec, 0, 'The other half was not in the loop');
	assert.equal(s.session.isCreatureLoopStillClosed(front.id), true);

	// The same loop does not count twice, and left alone the half thaws
	s.drive(p, [[134, 129], [130, 129]]);
	assert.deepEqual(s.reasons, ['freeze'], 'The loop that froze it must not finish it as well');
	const before = JSON.stringify(front.cells);
	p.parkAt(s.session.arena, gridToWorld(20), gridToWorld(20), CARDINAL_DIR.RIGHT);
	s.session.arena.clearAllTrails();
	s.run(5, () => (s.entry(rear.id).waitSec = 1));
	assert.equal(JSON.stringify(front.cells), before, 'A frozen half must not move');
	s.run(CENTIPEDE_FROZEN_SEC - 4, () => s.freeze());
	assert.deepEqual(s.reasons, ['freeze', 'thaw']);
	assert.equal(s.session.isCreatureLoopStillClosed(front.id), false);

	// Two loops in a row neutralize it, and only it
	goAround();
	p.parkAt(s.session.arena, gridToWorld(20), gridToWorld(20), CARDINAL_DIR.RIGHT);
	s.session.arena.clearAllTrails();
	s.run(0.2);
	goAround();
	assert.deepEqual(s.reasons, ['freeze', 'thaw', 'freeze', 'beaten']);
	assert.ok(rear.beatenSec < 0);
	assert.equal(s.session.worms.filter((w) => w.state === 'transforming').length, 1);
	s.field.entries.splice(0, s.field.entries.length, s.entry(front.id));
	s.field.hazardsDirty = true;
	collectSpire(s, p);
	assert.ok(!s.session.creatures.includes(front), 'A beaten half must disappear');
	s.session.dispose();
	console.log('[PASS] Centipede: ends solid, jumpable without cutting, cut by driving into its side, halves solid, looped twice, thaws, 1 spire per half.');
}

function testMoth(): void {
	const s = new Stage(1, 1);
	const [p] = s.riders;
	const col = POWER_COLLECTORS[1];
	const colGX = worldToGrid(col.worldX);
	const colGZ = worldToGrid(col.worldZ);

	// 1. Moths must ignore default-length (20u) trails
	const m0 = s.only<MothState>('moth', { ...still(135, 118), ownerId: 0 });
	s.start(p, 129, 118, CARDINAL_DIR.RIGHT);
	s.run(2.0);
	assert.equal(m0.ownerId, 0, 'Moths must NOT attach to or eat default 20u trails');
	assert.deepEqual(s.reasons, []);

	// 2. On a fully grown 100u trail, a moth attaches, takes 10s (8u/s) to eat it down to 20u, and then breaks away
	const m = s.only<MothState>('moth', { ...still(135, 118), ownerId: 0 });
	s.start(p, 129, 118, CARDINAL_DIR.RIGHT);
	p.gridState.trailLengthLimit = MAX_TRAIL_LENGTH;
	// Drive > 20u so tail length exceeds default 20u while tail stays within MOTH_NOTICE_RADIUS (45u)
	for (let t = 0; t < 120 && m.ownerId === 0; t++) s.run(TICK_DT);
	assert.equal(m.ownerId, p.playerId, 'It must come for the end of a >20u trail nearby');
	assert.deepEqual(s.reasons, ['feed']);
	// Wait until moth reaches the tail and begins feeding
	for (let t = 0; t < 120 && !s.entry(m.id).feeding; t++) s.run(TICK_DT);
	assert.equal(s.entry(m.id).feeding, true);
	// Keep driving around an open rectangle inside the SE inner quadrant while verifying the exact 10s eat (100u -> 20u at 8u/s)
	const limitAtFeedStart = p.gridState.trailLengthLimit;
	let eatTicks = 0;
	const box: Waypoint[] = [[148, 118], [148, 142], [125, 142], [125, 118], [148, 118]];
	s.drive(p, box, () => {
		eatTicks++;
		return eatTicks >= Math.round((MOTH_EAT_FULL_DURATION_SEC * 0.5) / TICK_DT);
	});
	assert.equal(m.ownerId, p.playerId, 'Moth must still be feeding halfway through the 10s eat');
	assert.ok(
		Math.abs(limitAtFeedStart - p.gridState.trailLengthLimit - MOTH_EAT_RATE_PER_SEC * 5.0) < 2.0,
		`After 5s of feeding, expected ~40u eaten, got ${(limitAtFeedStart - p.gridState.trailLengthLimit).toFixed(2)}`
	);
	const tail = p.gridState.activeTrail[0];
	assert.ok(Math.hypot(m.fromX - gridToWorld(tail.fromGX), m.fromZ - gridToWorld(tail.fromGZ)) < 10, 'It must stay at the end of the trail');
	// Continue driving the remaining 5s (+ small margin): trail reaches 20u and the moth breaks away
	let moreTicks = 0;
	const remTicks = Math.round((MOTH_EAT_FULL_DURATION_SEC * 0.5 + 0.4) / TICK_DT);
	s.drive(p, [[148, 142], [125, 142], [125, 118], [148, 118], [148, 142]], () => {
		moreTicks++;
		return moreTicks >= remTicks;
	});
	assert.equal(p.gridState.trailLengthLimit, FLOOR_TRAIL_LENGTH, 'Moth must eat trail down to 20u');
	assert.equal(m.ownerId, 0, 'Moth must break away once trail is eaten down to 20u');
	assert.deepEqual(s.reasons, ['feed', 'leave']);

	// 3. Leading an attached moth past the Power Collector before 10s zaps it (and with Seeker following, trail regrows)
	const mZap = s.only<MothState>('moth', { ...still(colGX + 18, colGZ + 3), ownerId: 0 });
	s.session.seekers[0].ownerId = p.playerId;
	s.start(p, colGX + 22, colGZ + 3, CARDINAL_DIR.LEFT);
	p.gridState.trailLengthLimit = MAX_TRAIL_LENGTH;
	s.drive(p, [[colGX + 3, colGZ + 3], [colGX + 3, colGZ + 26]], () => mZap.beatenSec >= 0);
	assert.deepEqual(s.reasons, ['feed', 'beaten'], 'The Power Collector must zap it before it finishes eating');
	collectSpire(s, p);

	// 4. Max 1 moth per rider trail at a time, and it leaves when its rider crashes
	const s2 = new Stage(1, 1);
	const [q] = s2.riders;
	const mothEntries = (s2.field.entries as any[]).filter((e) => e.state.kind === 'moth').slice(0, 2);
	assert.equal(mothEntries.length, 2, 'Round 2 must have at least two moths to test the per-rider cap');
	s2.field.entries.splice(0, s2.field.entries.length, ...mothEntries);
	for (const e of mothEntries) {
		Object.assign(e.state, { ageSec: 100, delaySec: 0, ...still(135, 118), ownerId: 0 });
		Object.assign(e, { waitSec: 0, latched: false, feeding: false });
	}
	for (const sk of s2.session.seekers) Object.assign(sk, still(20, 40 + sk.id));
	s2.session.seekers[0].ownerId = q.playerId;
	s2.session.arena.clearAllTrails();
	s2.field.hazardsDirty = true;
	const [m2, m3] = mothEntries.map((e) => e.state as MothState);
	s2.start(q, 129, 118, CARDINAL_DIR.RIGHT);
	q.gridState.trailLengthLimit = MAX_TRAIL_LENGTH;
	s2.run(3.5);
	const attached = [m2, m3].filter((moth) => moth.ownerId === q.playerId);
	const free = [m2, m3].filter((moth) => moth.ownerId === 0);
	assert.equal(attached.length, 1, 'Only one moth may attach to a rider trail at a time');
	assert.equal(free.length, 1, 'The second moth must remain free while one is already feeding');
	assert.ok(q.gridState.trailLengthLimit < MAX_TRAIL_LENGTH - 10, 'Feeding moth must actively drain the 100u trail even while Seeker follows');
	s2.session.arena.setGroundVehicleId(q.gridState.gx + 2, 118, 9);
	s2.run(1);
	assert.equal(q.state, VEHICLE_STATE.DEREZ);
	assert.equal(attached[0].ownerId, 0, 'It must leave a rider who crashed');
	s.session.dispose();
	s2.session.dispose();
	console.log('[PASS] Light Moth: ignores 20u default trails, max 1 per trail, eats 100u->20u in 10s then breaks away, zapped at Power Collector, leaves on crash.');
}

function testHunter(): void {
	const s = new Stage(2, 2);
	const [p, other] = s.riders;
	const patrol = { ...still(70, 132), mode: 'patrol' as const, targetId: 0 };
	const h = s.only<HunterState>('hunter', patrol);
	const catchRider = (): void => {
		s.start(p, 56, 132, CARDINAL_DIR.RIGHT);
		for (let t = 0; t < 3 / TICK_DT && h.mode !== 'clamped'; t++) s.run(TICK_DT);
		assert.equal(h.mode, 'clamped', 'It must catch a rider who drives right up to it');
		assert.equal(h.targetId, p.playerId);
	};

	// It slows the rider down, does NOT shorten a 100u trail, and stays latched indefinitely while driving
	catchRider();
	p.gridState.trailLengthLimit = MAX_TRAIL_LENGTH;
	assert.deepEqual(s.reasons, ['chase', 'clamp']);
	s.run(1.5);
	const x0 = p.gridState.getWorldX(s.session.arena);
	s.run(1);
	const speed = p.gridState.getWorldX(s.session.arena) - x0;
	assert.ok(Math.abs(speed - 20 * HUNTER_CLAMP_SPEED_SCALE) < 1.5, `A clamped rider must be slowed to 50%, not ${speed.toFixed(1)}u/s`);
	assert.equal(p.gridState.trailLengthLimit, MAX_TRAIL_LENGTH, 'A clamped Hunter must NOT shorten the rider trail');
	s.run(8.0);
	assert.equal(h.mode, 'clamped', 'Hunter must stay latched indefinitely while the rider keeps driving');
	assert.equal(p.gridState.trailLengthLimit, MAX_TRAIL_LENGTH, 'Trail length must remain intact while latched');
	assert.equal(p.state, VEHICLE_STATE.DRIVING, 'It must never crash its rider');
	assert.deepEqual(s.reasons, ['chase', 'clamp'], 'It must not auto-release on a timer');

	// Jumping over a ground trail must NOT shake it off anymore
	s.only<HunterState>('hunter', patrol);
	catchRider();
	const wallGX = p.gridState.gx + 4;
	for (let gz = 129; gz <= 135; gz++) s.session.arena.setGroundVehicleId(wallGX, gz, other.playerId);
	s.drive(p, [[wallGX - 2, 132, true], [wallGX + 4, 132]]);
	assert.equal(h.mode, 'clamped', 'Jumping over a ground trail must not shake it off');
	assert.deepEqual(s.reasons, ['chase', 'clamp']);

	// Driving under a partial airborne trail arc (even a single remaining ramp cell) defeats it
	s.session.arena.clearAllTrails();
	s.only<HunterState>('hunter', patrol);
	catchRider();
	const arcGX = p.gridState.gx + 4;
	s.session.arena.setAirVehicleId(arcGX, 132, other.playerId);
	s.session.arena.setGroundVehicleId(arcGX, 133, other.playerId);
	s.session.arena.setSegmentRamp(arcGX, 132, true, arcGX, 133, false);
	s.drive(p, [[arcGX + 2, 132]], () => h.beatenSec >= 0);
	assert.deepEqual(s.reasons, ['chase', 'clamp', 'beaten']);
	collectSpire(s, p);

	// A solo rider can jump and U-turn under their own (partially trimmed) trail arc to beat it
	const sSelf = new Stage(2, 1);
	const [solo] = sSelf.riders;
	const hSelf = sSelf.only<HunterState>('hunter', patrol);
	sSelf.start(solo, 56, 132, CARDINAL_DIR.RIGHT);
	for (let t = 0; t < 3 / TICK_DT && hSelf.mode !== 'clamped'; t++) sSelf.run(TICK_DT);
	assert.equal(hSelf.mode, 'clamped');
	const jx = solo.gridState.gx + 2;
	// Jump right from (jx, 132) -> air at (jx+1..jx+3, 132) -> land at (jx+4, 132), then tight 1-cell U-turn under (jx+3, 132)
	sSelf.drive(
		solo,
		[[jx, 132, true], [jx + 4, 132], [jx + 4, 133], [jx + 3, 133], [jx + 3, 131]],
		() => hSelf.beatenSec >= 0
	);
	assert.deepEqual(sSelf.reasons, ['chase', 'clamp', 'beaten'], 'Driving under own partial jump arc must beat the Hunter');
	collectSpire(sSelf, solo);
	sSelf.session.dispose();

	// Someone with a Seeker loses only that at first
	const s2 = new Stage(2, 1);
	const [q] = s2.riders;
	const h2 = s2.only<HunterState>('hunter', patrol);
	s2.session.seekers[0].ownerId = q.playerId;
	s2.start(q, 56, 132, CARDINAL_DIR.RIGHT);
	s2.run(2);
	assert.deepEqual(s2.reasons, ['chase', 'scare']);
	assert.equal(h2.mode, 'patrol', 'It must back off after scaring the Seeker');
	assert.equal(s2.session.seekers[0].ownerId, 0, 'The Seeker must have fled');
	s.session.dispose();
	s2.session.dispose();
	console.log('[PASS] Hunter: chases, scares off the Seeker first, stays latched slowing to 50% without shortening trail, beaten by driving under a full or partial trail arc.');
}

function testJellyfish(): void {
	const s = new Stage(2, 1);
	const [p] = s.riders;
	const j = s.only<JellyState>('jelly', { ...still(75, 132), frozenSec: 0 });
	let low = 0;
	let minY = Infinity;
	let maxY = -Infinity;
	for (let sec = 0; sec < 5.2; sec += 0.05) {
		const y = getJellyHeight({ ...j, ageSec: sec });
		if (y <= JELLY_POP_MAX_Y) low++;
		minY = Math.min(minY, y);
		maxY = Math.max(maxY, y);
	}
	assert.ok(low / 104 > 0.3 && low / 104 < 0.55, `It must hang low for part of the time, not ${((low / 104) * 100).toFixed(0)}%`);
	assert.ok(Math.abs(minY - JELLY_LOW_Y) < 0.01 && Math.abs(maxY - JELLY_HIGH_Y) < 0.1);

	const visit = (age: number, jump: boolean): void => {
		s.session.arena.clearAllTrails();
		s.start(p, 70, 132, CARDINAL_DIR.RIGHT);
		j.ageSec = age;
		s.drive(p, [[73, 132, jump], [79, 132]]);
	};
	const findAge = (wantLow: boolean): number => {
		for (let age = 100; ; age += 0.05) {
			let ok = true;
			for (let t = 0; t <= 2.2 && ok; t += 0.1) ok = getJellyHeight({ ...j, ageSec: age + t }) <= JELLY_POP_MAX_Y === wantLow;
			if (ok) return age;
		}
	};
	visit(findAge(true), false);
	assert.deepEqual(s.reasons, [], 'Driving below it must do nothing');
	visit(findAge(false), true);
	assert.deepEqual(s.reasons, [], 'Jumping below a high one must do nothing');
	assert.equal(p.state, VEHICLE_STATE.DRIVING);
	const lowAge = (() => {
		for (let age = 100; ; age += 0.05) if ([0.6, 1.0, 1.4].every((t) => getJellyHeight({ ...j, ageSec: age + t }) <= JELLY_POP_MAX_Y)) return age;
	})();
	visit(lowAge, true);
	assert.deepEqual(s.reasons, ['freeze'], 'Jumping through a low jellyfish must freeze it');
	assert.ok(j.frozenSec > JELLY_FROZEN_SEC - 2.0 && j.beatenSec < 0, 'Jumping must freeze, not immediately defeat it');
	assert.equal(p.state, VEHICLE_STATE.DRIVING);

	// If not looped in time, it thaws back out
	s.run(JELLY_FROZEN_SEC + 0.5, () => s.freeze());
	assert.equal(j.frozenSec, 0, 'A frozen jellyfish must thaw after JELLY_FROZEN_SEC');
	assert.deepEqual(s.reasons, ['freeze', 'thaw']);

	// Freeze it again, then loop around it for the final blow
	const j2 = s.only<JellyState>('jelly', { ...still(75, 132), frozenSec: 0 });
	visit(lowAge, true);
	assert.deepEqual(s.reasons, ['freeze']);
	assert.ok(j2.frozenSec > 0 && j2.beatenSec < 0);
	const fx = worldToGrid(j2.fromX);
	const fz = worldToGrid(j2.fromZ);
	s.session.arena.clearAllTrails();
	s.start(p, fx - 4, fz - 1, CARDINAL_DIR.RIGHT);
	p.gridState.trailLengthLimit = MAX_TRAIL_LENGTH;
	s.drive(
		p,
		[
			[fx + 1, fz - 1],
			[fx + 1, fz + 1],
			[fx - 1, fz + 1],
			[fx - 1, fz, true],
			[fx - 1, fz - 4]
		],
		() => j2.beatenSec >= 0
	);
	assert.deepEqual(s.reasons, ['freeze', 'beaten'], 'Looping the frozen jellyfish must deliver the final blow');
	assert.equal(p.state, VEHICLE_STATE.DRIVING);
	collectSpire(s, p);
	s.session.dispose();
	console.log('[PASS] Jellyfish: bobs, harmless, frozen by jumping through while low, thaws, defeated by looping while frozen.');
}

function testStrider(): void {
	const s = new Stage(3, 2);
	const [p] = s.riders;
	const foot = (gx: number, gz: number) => ({ gx, gz, fromGX: gx, fromGZ: gz, phase: 'planted' as const, phaseSec: 0 });
	const feet = [foot(82, 66), foot(78, 66), foot(82, 62), foot(78, 62)];
	const c = s.only<StriderState>('strider', { heading: 0, feet: feet.map((f) => ({ ...f })) });
	s.run(TICK_DT, () => s.freeze());
	assert.ok(s.session.arena.hasTallObstacle(82, 66), 'Its feet must stand like pillars');
	assert.equal(s.crashesWhenDriving(p, 82, 70, CARDINAL_DIR.UP), true);
	assert.equal(s.crashesWhenDriving(p, 80, 70, CARDINAL_DIR.UP), false, 'There must be room to drive between its legs');

	// Locking a 40u loop around each Strider foot requires a befriended Seeker's 100u trail
	s.session.seekers[0].ownerId = p.playerId;
	for (let i = 0; i < feet.length; i++) {
		const { gx, gz } = feet[i];
		const east = gx > 80;
		const x0 = gx - 1;
		const x1 = gx + 1;
		s.session.arena.clearAllTrails();
		s.events.length = 0;
		const top = gz - 1;
		if (east) {
			s.start(p, x1 + 3, top, CARDINAL_DIR.LEFT);
			p.gridState.trailLengthLimit = MAX_TRAIL_LENGTH;
			s.drive(p, [[x0, top], [x0, gz + 1], [x1, gz + 1], [x1, gz, true], [x1, gz - 4]], () => c.feet[i].phase === 'locked');
		} else {
			s.start(p, x0 - 3, top, CARDINAL_DIR.RIGHT);
			p.gridState.trailLengthLimit = MAX_TRAIL_LENGTH;
			s.drive(p, [[x1, top], [x1, gz + 1], [x0, gz + 1], [x0, gz, true], [x0, gz - 4]], () => c.feet[i].phase === 'locked');
		}
		assert.equal(p.gridState.trailLengthLimit, MAX_TRAIL_LENGTH);
		assert.deepEqual(s.events.map((e) => [e.reason, e.foot]), i < 3 ? [['lock', i]] : [['lock', i], ['beaten', undefined]]);
		if (i === 0) {
			// The other legs keep stepping, this one does not
			p.parkAt(s.session.arena, gridToWorld(20), gridToWorld(20), CARDINAL_DIR.RIGHT);
			s.session.arena.clearAllTrails();
			s.entry(c.id).waitSec = 0;
			s.run(8);
			assert.deepEqual([c.feet[0].gx, c.feet[0].gz, c.feet[0].phase], [82, 66, 'locked']);
			assert.ok(s.reasons.filter((r) => r === 'stomp').length >= 2, 'It must go on struggling');
			for (let k = 1; k < 4; k++) Object.assign(c.feet[k], feet[k]);
			s.field.hazardsDirty = true;
		}
	}
	s.run(STRIDER_COLLAPSE_SEC + 0.2);
	assert.equal(s.session.creatures.length, 0);
	const spires = s.session.worms.filter((w) => w.state === 'transforming' || w.state === 'spire');
	assert.equal(spires.length, 4, 'It must fall apart into 4 white spires');
	assert.equal(new Set(spires.map((w) => `${w.gx},${w.gz}`)).size, 4);
	assert.ok(!s.session.arena.hasTallObstacle(82, 66), 'Nothing solid may be left of it');
	s.session.dispose();
	console.log('[PASS] Strider: solid feet, a 40u loop locks each leg for good, all four bring it down for 4 spires.');
}

function testCrab(): void {
	const s = new Stage(3, 1);
	const [p] = s.riders;
	const at = { gx: 80, gz: 65, fromGX: 80, fromGZ: 65, targetId: 0 };
	const c = s.only<CrabState>('crab', { ...at, facing: 0 });

	// It keeps turning its shield to the rider
	s.start(p, 88, 58, CARDINAL_DIR.DOWN);
	s.run(3, () => s.freeze());
	const toRider = Math.atan2(p.gridState.getWorldX(s.session.arena) - gridToWorld(80), p.gridState.getWorldZ(s.session.arena) - gridToWorld(65));
	assert.ok(Math.abs(angleDelta(c.facing, toRider)) < 0.5, 'Its shield must follow the rider');

	// Front: a wall. Above: free. Back: its weak spot.
	s.only<CrabState>('crab', { ...at, facing: 0 });
	assert.equal(s.crashesWhenDriving(p, 80, 70, CARDINAL_DIR.UP), true, 'The shield must stop a rider');
	assert.deepEqual(s.reasons, []);
	s.run(4);
	s.only<CrabState>('crab', { ...at, facing: 0 });
	s.start(p, 80, 70, CARDINAL_DIR.UP);
	s.drive(p, [[80, 67, true], [80, 60]]);
	assert.deepEqual(s.reasons, [], 'Jumping over it must be safe and do nothing');
	s.only<CrabState>('crab', { ...at, facing: 0 });
	s.start(p, 80, 60, CARDINAL_DIR.DOWN);
	assert.ok(CRAB_BACK_ANGLE < Math.PI);
	s.drive(p, [[80, 68]], () => c.beatenSec >= 0);
	assert.deepEqual(s.reasons, ['beaten']);
	s.run(0.5);
	assert.equal(p.state, VEHICLE_STATE.DRIVING, 'Hitting its back must be safe');
	collectSpire(s, p);
	s.session.dispose();

	// A befriended Seeker hovers in one spot in front of a crab so it faces the Seeker instead of the rider
	const sd = new Stage(3, 1);
	const [pd] = sd.riders;
	const cd = sd.only<CrabState>('crab', { ...at, facing: 0 });
	const seeker = sd.session.seekers[0];
	seeker.ownerId = pd.playerId;

	// Approach from the side (within 5 squares); Seeker parks in front of the crab (+Z since facing = 0) and keeps trail length intact
	sd.start(pd, 84, 65, CARDINAL_DIR.UP);
	pd.gridState.trailLengthLimit = MAX_TRAIL_LENGTH;
	sd.run(0.5);
	assert.equal(seeker.distractCreatureId, cd.id, 'Befriended Seeker must move to distract nearby crab');
	assert.equal(pd.gridState.trailLengthLimit, MAX_TRAIL_LENGTH, 'Trail length must NOT shrink when the Seeker breaks away to distract a crab');
	assert.ok(seeker.distractX !== undefined && seeker.distractZ !== undefined);
	assert.ok(seeker.distractZ! > gridToWorld(cd.gz) + 5, 'Seeker must hover in front of the crab');
	const [spotX, spotZ] = [seeker.distractX!, seeker.distractZ!];
	const [crabGX, crabGZ] = [cd.gx, cd.gz];
	assert.equal(cd.targetId, 0, 'Distracted crab must stop targeting the rider');
	assert.equal(cd.baitX, spotX);
	assert.equal(cd.baitZ, spotZ);

	// Drive around to the crab's back (-Z) within the 6-square recall radius: Seeker stays in one spot and crab keeps facing the Seeker
	sd.drive(pd, [[84, 61], [crabGX, 61]]);
	assert.equal(seeker.distractX, spotX, 'Seeker must stay in one fixed spot');
	assert.equal(seeker.distractZ, spotZ, 'Seeker must stay in one fixed spot');
	assert.ok(Math.abs(angleDelta(cd.facing, 0)) < 0.25, 'Crab must stay facing the Seeker instead of turning to the rider');
	assert.deepEqual([cd.gx, cd.gz], [crabGX, crabGZ], 'Distracted crab must hold its ground');

	// Driving far away recalls the Seeker and frees the crab to track again
	pd.parkAt(sd.session.arena, gridToWorld(20), gridToWorld(20), CARDINAL_DIR.RIGHT);
	sd.run(0.2);
	assert.equal(seeker.distractCreatureId, undefined, 'Seeker must return when rider moves far away');
	assert.equal(seeker.ownerId, pd.playerId, 'Rider must keep their Seeker after recall');
	assert.equal(cd.baitX, undefined);

	// Come back near the crab (within 5 squares): Seeker distracts again, letting the rider drive straight into its back
	sd.start(pd, crabGX, crabGZ - 4, CARDINAL_DIR.DOWN);
	sd.run(0.2);
	assert.equal(seeker.distractCreatureId, cd.id);
	sd.drive(pd, [[cd.gx, cd.gz + 3]], () => cd.beatenSec >= 0);
	assert.deepEqual(sd.reasons, ['beaten']);
	assert.equal(pd.state, VEHICLE_STATE.DRIVING, 'Driving into the distracted crab from behind must be safe');
	sd.run(0.1);
	assert.equal(seeker.distractCreatureId, undefined, 'Seeker must return once the crab is beaten');
	assert.equal(seeker.ownerId, pd.playerId, 'Rider must keep their Seeker after beating the crab');
	collectSpire(sd, pd);
	sd.session.dispose();
	console.log('[PASS] Shield Crab: turns its shield to the rider, solid in front, jumpable, beaten from behind, distracted by befriended Seeker.');
}

function testRidersComeAndGo(): void {
	const holds: Record<string, (c: any, p: Rider) => boolean> = {
		moth: (c, p) => c.ownerId === p.playerId,
		hunter: (c, p) => c.targetId === p.playerId,
		crab: (c, p) => c.targetId === p.playerId
	};
	for (const [round, kind, gx, gz] of [[1, 'moth', 120, 118], [2, 'hunter', 60, 132], [3, 'crab', 74, 66]] as [number, CreatureKind, number, number][]) {
		const s = new Stage(round, 2);
		const [p] = s.riders;
		const count = s.session.creatures.length;
		const late = s.join(3);
		s.run(0.1);
		assert.equal(s.session.creatures.length, count, 'Joining mid-round must not add creatures');
		const where = kind === 'crab' ? { gx: gx + 8, gz, fromGX: gx + 8, fromGZ: gz } : still(gx + 6, gz);
		const c = s.only(kind as any, where as any);
		s.start(p, gx, gz, CARDINAL_DIR.RIGHT);
		if (kind === 'moth') p.gridState.trailLengthLimit = MAX_TRAIL_LENGTH;
		s.run(kind === 'moth' ? 1.4 : 0.9);
		assert.ok(holds[kind](c, p), `The ${kind} must be after P1`);
		s.session.removePlayer(p.playerId);
		s.run(0.2);
		assert.ok(!holds[kind](c, p), `The ${kind} must forget a rider who left`);
		assert.equal(late.state, VEHICLE_STATE.DRIVING);
		s.session.dispose();
	}
	console.log('[PASS] Riders joining and leaving mid-round.');
}

function testCpuRidersFinishRounds(): void {
	const times: string[] = [];
	for (const [round, bots] of [[1, 1], [1, 4], [2, 1], [2, 4], [3, 1], [3, 4]]) {
		const session = new GameSession(`test_cpu_${round}_${bots}`, OPEN_SESSION_RULES, false);
		for (let i = 0; i < bots; i++) {
			const b = session.addBot()!;
			b.state = VEHICLE_STATE.DRIVING;
			b.materializeFraction = 1;
		}
		clearCity(session);
		session.startWormRound(round);
		let sec = 0;
		while (session.reactorPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE && sec < 300) {
			session.stepHeadlessTick(TICK_DT);
			sec += TICK_DT;
		}
		assert.ok(sec < 300, `${bots} CPU rider(s) must finish round ${round + 1} within 300s`);
		times.push(`R${round + 1}x${bots} ${sec.toFixed(0)}s`);
		session.dispose();
	}
	console.log(`[PASS] CPU riders finish every round: ${times.join(', ')}.`);
}

/** A player waits next to something to hunt while three CPU riders are around. */
function testCpuRidersMakeWay(): void {
	const shares: string[] = [];
	for (const [round, kind, playerGoesIdle] of [
		[0, 'worm', false],
		[1, 'centipede', false],
		[2, 'jelly', true],
		[3, 'strider', false],
		[3, 'crab', true]
	] as [number, CreatureKind | 'worm', boolean][]) {
		const s = new Stage(round, 1);
		const [player] = s.riders;
		for (let i = 0; i < 3; i++) {
			const b = s.session.addBot()!;
			b.state = VEHICLE_STATE.DRIVING;
			b.materializeFraction = 1;
		}
		const creature = s.session.creatures.find((c) => c.kind === kind);
		const worm = s.session.worms[0];
		const getBox = (): CellBox => {
			const cells: [number, number][] = !creature
				? [[worm.gx, worm.gz]]
				: creature.kind === 'jelly'
					? [[worldToGrid(glideX(creature)), worldToGrid(glideZ(creature))]]
					: cellsOf(creature);
			const xs = cells.map((c) => c[0]);
			const zs = cells.map((c) => c[1]);
			return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
		};
		const isDown = (): boolean => (creature ? isCreatureDown(creature) : worm.state === 'active');
		const isTouched = (): boolean =>
			creature ? s.events.some((e) => e.creatureId === creature.id && ['cut', 'freeze', 'lock', 'beaten'].includes(e.reason)) : isDown() !== true;
		const stayClose = (): void => {
			const box = getBox();
			const d = distToBox(player.gridState.gx, player.gridState.gz, box);
			if (d >= 3 && d <= 6) return;
			player.parkAt(s.session.arena, gridToWorld(box.x0 - 4), gridToWorld(box.z0), CARDINAL_DIR.LEFT);
		};

		for (let t = 0; !isDown(); t++) {
			assert.ok(t < 20 / TICK_DT, `The ${kind} must come down`);
			stayClose();
			s.session.stepHeadlessTick(TICK_DT);
		}
		let ticks = 0;
		let crowded = 0;
		s.run(30, () => {
			stayClose();
			assert.ok(!isTouched(), `CPU riders must leave the ${kind} to the player next to it (after ${(ticks * TICK_DT).toFixed(1)}s)`);
			if (++ticks < 5 / TICK_DT) return; // Time to clear off
			const box = getBox();
			const near = [...s.session.players.values()].some(
				(p) => p.isBot && p.state === VEHICLE_STATE.DRIVING && distToBox(p.gridState.gx, p.gridState.gz, box) <= KEEP_OUT_CELLS - 3
			);
			if (near) crowded++;
		});
		const share = crowded / ticks;
		assert.ok(share < 0.15, `CPU riders must keep away from the ${kind} next to the player, not be there ${(share * 100).toFixed(0)}% of the time`);
		shares.push(`${kind} ${(share * 100).toFixed(0)}%`);

		// Once the player has gone, or no longer plays, it is anyone's again
		if (playerGoesIdle) player.lastInputTime = Date.now() - IDLE_PLAYER_MS - 1000;
		else player.parkAt(s.session.arena, gridToWorld(20), gridToWorld(20), CARDINAL_DIR.RIGHT);
		let sec = 0;
		for (; !isTouched() && sec < 150; sec += TICK_DT) {
			if (playerGoesIdle) stayClose();
			s.session.stepHeadlessTick(TICK_DT);
		}
		assert.ok(sec < 150, `CPU riders must hunt the ${kind} again after the player ${playerGoesIdle ? 'stopped playing' : 'left'}`);
		s.session.dispose();
	}
	console.log(`[PASS] CPU riders leave what a player is near alone, keep away (within 5 squares: ${shares.join(', ')}) and carry on afterwards.`);
}

console.log('=== vector.rush Headless Creature Test Suite ===');
testRoundSetup();
testCentipede();
testMoth();
testHunter();
testJellyfish();
testStrider();
testCrab();
testRidersComeAndGo();
testCpuRidersFinishRounds();
testCpuRidersMakeWay();
console.log('=== ALL CREATURE TESTS PASSED ===');
process.exit(0);
