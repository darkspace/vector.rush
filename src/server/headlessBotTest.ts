/***********************************************************************************
Description: Headless full-speed simulation test harness for vector.rush Bot AI.
Runs actual GameSession + GridVehicleState + BotAIController code with zero delay
between ticks for 1 and 4 simultaneous bots, plus focused AI routing tests. Verifies:
  1. Session capacity limit (up to 4 vectors) and Add/Remove Vector behavior.
  2. Bot configuration invariants (Manual play style, Standard speed, never rewinds,
     never brakes, never accelerates).
  3. Any-order pickup collection (Spires + Magnetic Charges), speedpad routing preference,
     and lateral strafing preference while on speedpads toward Magnetic Charges.
  4. Full-city completion of all 40 Spires + 100 Magnetic Charges, followed by Neon City
     wandering, with every tick under MAX_TICK_BUDGET_MS (100 ms).
***********************************************************************************/

import {
	GameSession,
	PICKUP_PLACEMENTS,
	OBSTACLE_PLACEMENTS
} from '../sim/gameSession.js';
import { OBSTACLE_LOW_BIT, OBSTACLE_TALL_BIT, POWER_TOWER_BIT } from '../sim/gridCore.js';
import { OPEN_SESSION_RULES, PUBLIC_SESSION_RULES } from '../sim/sessionRules.js';
import {
	ALL_RESTORE_SPIRES_MASK,
	CARDINAL_DIR,
	REACTOR_PHASE,
	RESTORE_SWITCH_PLACEMENTS,
	SWITCH_PLACEMENTS,
	gridToWorld
} from '../shared/gridDefs.js';
import { AVAILABLE_COLORS, TICK_DT, VEHICLE_STATE } from '../shared/protocol.js';

const TOTAL_MAGNETIC = OBSTACLE_PLACEMENTS.length;
const MAX_TICKS_PER_RUN = 60000; // 2000 simulated seconds safety cap
const WANDER_VERIFY_TICKS = 600; // 20 simulated seconds of Phase 3 wandering
const MAX_TICK_BUDGET_MS = 100;

interface ScenarioResult {
	botCount: number;
	spiresCollected: number;
	magneticAtSpireCompletion: number;
	magneticCollected: number;
	allSpiresTick: number;
	allPickupsTick: number;
	totalRespawnsDuringCollection: number;
	wanderRespawns: number;
	maxTrailLengthInWander: number;
	turns90Count: number;
	strafeCount: number;
	avgTickMs: number;
	maxTickMs: number;
	elapsedRealMs: number;
	passed: boolean;
	failureReason?: string;
}

function testAddRemoveVectorCapacity(): void {
	const session = new GameSession('test_capacity', OPEN_SESSION_RULES, false);
	const added: number[] = [];
	for (let i = 0; i < 4; i++) {
		const bot = session.addBot();
		if (!bot) {
			throw new Error(`Expected addBot() #${i + 1} to succeed, got null`);
		}
		if (!bot.isBot || bot.playStyle !== 'manual' || bot.gridState.guardianMode !== false || bot.speedTier !== 'STANDARD') {
			throw new Error(`Bot #${i + 1} violated Manual play style / Standard speed invariant`);
		}
		added.push(bot.playerId);
	}
	const fifth = session.addBot();
	if (fifth !== null) {
		throw new Error('Expected 5th addBot() to be rejected at session capacity 4');
	}
	for (let i = 3; i >= 0; i--) {
		const ok = session.removeBot();
		if (!ok || session.players.size !== i) {
			throw new Error(`Expected removeBot() to leave ${i} players, got ${session.players.size}`);
		}
	}
	if (session.removeBot() !== false) {
		throw new Error('Expected removeBot() on empty session to return false');
	}
	session.dispose();
	console.log('[PASS] Add / Remove Vector capacity (up to 4) & Manual/Standard invariants verified.');
}

function testSelfSacrificeWhenBlockedByOwnTrail(): void {
	const session = new GameSession('test_sacrifice', OPEN_SESSION_RULES, false);
	const bot = session.addBot();
	if (!bot) throw new Error('Failed to add bot for sacrifice test');

	// Advance until bot finishes materializing and starts driving with >2 trail segments
	for (let t = 0; t < 60; t++) {
		session.stepHeadlessTick(TICK_DT);
	}

	// Place a test Spire at (150, 98) and wall off the entire 5x5 region around it with the bot's OWN ground + air trail
	// so neither ground nor jump can reach Spire #0 unless the bot self-sacrifices & respawns
	const spire0 = {
		id: 0,
		gx: 150,
		gz: 98,
		worldX: gridToWorld(150),
		worldZ: gridToWorld(98)
	};
	clearObstaclesInRect(session, 145, 155, 93, 103);
	session.arena.rasterizePickups([spire0]);
	Object.assign(session, { pickupPlacements: [spire0] });
	for (let dx = -4; dx <= 4; dx++) {
		for (let dz = -4; dz <= 4; dz++) {
			if (dx === 0 && dz === 0) continue;
			const gx = spire0.gx + dx;
			const gz = spire0.gz + dz;
			if (session.arena.inBounds(gx, gz)) {
				session.arena.setGroundVehicleId(gx, gz, bot.playerId);
				session.arena.setAirVehicleId(gx, gz, bot.playerId);
			}
		}
	}

	// Ensure bot has >2 trail segments so it recognizes its own trail is the blocker
	while (bot.trailSegments.length <= 3) {
		bot.trailSegments.push({
			startX: 0,
			startZ: 0,
			endX: 1,
			endZ: 1,
			dir: bot.gridState.cardinalDir,
			startTurn: 0,
			endTurn: 0
		});
	}

	// Leave only Spire #0 uncollected (remove all other spires & magnetic charges)
	clearAllSpiresExcept(session, 0);
	markAllMagneticCollectedExcept(session, -1);

	let derezed = false;
	let respawned = false;
	let collectedSpire0 = false;

	for (let t = 1; t <= 1500; t++) {
		session.stepHeadlessTick(TICK_DT);
		if (bot.state === VEHICLE_STATE.DEREZ) {
			derezed = true;
		}
		if (derezed && bot.state === VEHICLE_STATE.DRIVING) {
			respawned = true;
		}
		if (!session.arena.hasPickup(spire0.gx, spire0.gz)) {
			collectedSpire0 = true;
			break;
		}
	}

	session.dispose();
	if (!derezed || !respawned || !collectedSpire0) {
		throw new Error(
			`Self-sacrifice test failed: derezed=${derezed}, respawned=${respawned}, collectedSpire0=${collectedSpire0}`
		);
	}
	console.log('[PASS] Self-sacrifice when blocked by own trail -> respawn -> spire collection verified.');
}

function clearAllSpiresExcept(session: InstanceType<typeof GameSession>, keepIndex = -1): void {
	for (let i = 0; i < PICKUP_PLACEMENTS.length; i++) {
		if (i === keepIndex) continue;
		const p = PICKUP_PLACEMENTS[i];
		session.arena.clearPickup(p.gx, p.gz);
	}
}

function markAllMagneticCollectedExcept(session: InstanceType<typeof GameSession>, keepIndex = -1): void {
	const markCollected = (session as unknown as { markObstaclePickupCollected(idx: number): void });
	for (let i = 0; i < OBSTACLE_PLACEMENTS.length; i++) {
		if (i !== keepIndex) {
			markCollected.markObstaclePickupCollected(i);
		}
	}
}

function clearObstaclesInRect(
	session: InstanceType<typeof GameSession>,
	minGX: number,
	maxGX: number,
	minGZ: number,
	maxGZ: number,
	keepGX = -1,
	keepGZ = -1
): void {
	for (let gz = minGZ; gz <= maxGZ; gz++) {
		for (let gx = minGX; gx <= maxGX; gx++) {
			if (gx === keepGX && gz === keepGZ) continue;
			if (session.arena.inBounds(gx, gz)) {
				session.arena.matrix[session.arena.getIndex(gx, gz)] &= ~OBSTACLE_LOW_BIT;
			}
		}
	}
}

function testAnyOrderCollectionPrioritizesCloserCharge(): void {
	const session = new GameSession('test_any_order', OPEN_SESSION_RULES, false);
	const bot = session.addBot();
	if (!bot) throw new Error('Failed to add bot for any-order pickup test');

	const targetSpire = {
		id: 0,
		gx: 150,
		gz: 98,
		worldX: gridToWorld(150),
		worldZ: gridToWorld(98)
	};

	// Find an uncollected Magnetic Charge far from targetSpire with an unobstructed 8-cell approach.
	let targetObsIdx = -1;
	let spawnGX = -1;
	let spawnGZ = -1;
	for (let i = 0; i < OBSTACLE_PLACEMENTS.length; i++) {
		const obs = OBSTACLE_PLACEMENTS[i];
		const manhattanToSpire = Math.abs(obs.gx - targetSpire.gx) + Math.abs(obs.gz - targetSpire.gz);
		if (manhattanToSpire < 60) continue;
		let clearApproach = true;
		for (let k = 1; k <= 8; k++) {
			const gx = obs.gx - k;
			const flags = session.arena.getFlags(gx, obs.gz);
			if (
				!session.arena.inBounds(gx, obs.gz) ||
				(flags & (OBSTACLE_LOW_BIT | OBSTACLE_TALL_BIT | POWER_TOWER_BIT)) !== 0
			) {
				clearApproach = false;
				break;
			}
		}
		if (clearApproach) {
			targetObsIdx = i;
			spawnGX = obs.gx - 8;
			spawnGZ = obs.gz;
			break;
		}
	}
	if (targetObsIdx < 0) {
		throw new Error('Could not find suitable obstacle with clear 8-cell approach');
	}

	const targetObs = OBSTACLE_PLACEMENTS[targetObsIdx];
	session.arena.rasterizePickups([targetSpire]);
	Object.assign(session, { pickupPlacements: [targetSpire] });
	markAllMagneticCollectedExcept(session, targetObsIdx);
	bot.spawnAt(session.arena, gridToWorld(spawnGX), gridToWorld(spawnGZ), CARDINAL_DIR.RIGHT);

	let chargeCollectedBeforeSpire = false;
	for (let t = 1; t <= 250; t++) {
		session.stepHeadlessTick(TICK_DT);
		if (!session.isObstaclePickupActive(targetObs.gx, targetObs.gz)) {
			if (session.arena.hasPickup(targetSpire.gx, targetSpire.gz)) {
				chargeCollectedBeforeSpire = true;
			}
			break;
		}
		if (!session.arena.hasPickup(targetSpire.gx, targetSpire.gz)) {
			break;
		}
	}

	session.dispose();
	if (!chargeCollectedBeforeSpire) {
		throw new Error(
			`Expected closer Magnetic Charge #${targetObsIdx}(${targetObs.gx},${targetObs.gz}) to be collected before distant Spire (${targetSpire.gx},${targetSpire.gz})`
		);
	}
	console.log('[PASS] Any-order pickup priority: bot collects closer Magnetic Charge before distant Spire.');
}

function testFavorsSpeedpadRouteWhenQuicker(): void {
	const session = new GameSession('test_speedpad_route', OPEN_SESSION_RULES, false);
	const bot = session.addBot();
	if (!bot) throw new Error('Failed to add bot for speedpad route test');

	// Place a single Spire 62 cells east on the off-pad street gz=98 directly parallel to West Grand Ave speedpads (gz=99..101).
	markAllMagneticCollectedExcept(session, -1);
	clearObstaclesInRect(session, 12, 80, 97, 101);
	const testSpire = {
		id: 0,
		gx: 76,
		gz: 98,
		worldX: gridToWorld(76),
		worldZ: gridToWorld(98)
	};
	session.arena.rasterizePickups([testSpire]);
	Object.assign(session, { pickupPlacements: [testSpire] });

	bot.spawnAt(session.arena, gridToWorld(14), gridToWorld(98), CARDINAL_DIR.RIGHT);

	let speedpadTicks = 0;
	let collectTick = -1;
	for (let t = 1; t <= 750; t++) {
		session.stepHeadlessTick(TICK_DT);
		if (session.arena.hasSpeedpad(bot.gridState.gx, bot.gridState.gz, bot.gridState.cardinalDir)) {
			speedpadTicks++;
		}
		if (!session.arena.hasPickup(testSpire.gx, testSpire.gz)) {
			collectTick = t;
			break;
		}
	}

	session.dispose();
	// Pure off-pad straight travel takes 62 * 11.25 = ~698 ticks; using parallel speedpad takes <460 ticks.
	if (collectTick < 0 || collectTick >= 480 || speedpadTicks < 100) {
		throw new Error(
			`Bot failed to favor quicker speedpad corridor: collectTick=${collectTick}, speedpadTicks=${speedpadTicks}`
		);
	}
	console.log(
		`[PASS] Speedpad route preference verified: collected in ${collectTick} ticks (vs ~698 off-pad) with ${speedpadTicks} speedpad ticks.`
	);
}

function testPrefersStrafingOnSpeedpadTowardCharge(): void {
	const session = new GameSession('test_speedpad_strafe', OPEN_SESSION_RULES, false);
	const bot = session.addBot();
	if (!bot) throw new Error('Failed to add bot for speedpad strafe test');

	// Pick an existing Magnetic Charge on West Grand Avenue (gz=99..101) with room for a 12-cell parallel speedpad approach.
	let targetObsIdx = -1;
	for (let i = 0; i < OBSTACLE_PLACEMENTS.length; i++) {
		const obs = OBSTACLE_PLACEMENTS[i];
		if (obs.gz >= 99 && obs.gz <= 101 && obs.gx >= 24 && obs.gx <= 84) {
			targetObsIdx = i;
			break;
		}
	}
	if (targetObsIdx < 0) {
		throw new Error('Could not find West Grand Avenue Magnetic Charge obstacle');
	}

	const targetObs = OBSTACLE_PLACEMENTS[targetObsIdx];
	const adjLaneGZ = targetObs.gz === 101 ? 100 : targetObs.gz + 1;
	const spawnGX = targetObs.gx - 12;

	clearAllSpiresExcept(session, -1);
	markAllMagneticCollectedExcept(session, targetObsIdx);
	clearObstaclesInRect(session, spawnGX - 1, targetObs.gx + 2, 99, 101, targetObs.gx, targetObs.gz);

	bot.spawnAt(session.arena, gridToWorld(spawnGX), gridToWorld(adjLaneGZ), CARDINAL_DIR.RIGHT);

	let turns90 = 0;
	let strafes = 0;
	let collectTick = -1;
	let collectSpeed = 0;
	let prevSegs = bot.trailSegments.length;

	for (let t = 1; t <= 160; t++) {
		session.stepHeadlessTick(TICK_DT);
		const curSegs = bot.trailSegments.length;
		for (let s = Math.max(1, prevSegs); s < curSegs; s++) {
			if (bot.trailSegments[s].startTurn !== 0) {
				turns90++;
			} else {
				strafes++;
			}
		}
		prevSegs = curSegs;

		if (!session.isObstaclePickupActive(targetObs.gx, targetObs.gz)) {
			collectTick = t;
			collectSpeed = bot.gridState.speed;
			break;
		}
	}

	session.dispose();
	if (collectTick < 0 || strafes < 1 || turns90 > 0 || collectSpeed <= 25) {
		throw new Error(
			`Expected lateral speedpad strafe toward Magnetic Charge without 90-deg turns: collectTick=${collectTick}, strafes=${strafes}, turns90=${turns90}, speed=${collectSpeed}`
		);
	}
	console.log(
		`[PASS] Speedpad Magnetic Charge strafe preference verified: collected in ${collectTick} ticks via ${strafes} strafe(s), ${turns90} 90-deg turns, speed=${collectSpeed.toFixed(1)} m/s.`
	);
}

function runScenario(botCount: number): ScenarioResult {
	const startRealMs = Date.now();
	if (PICKUP_PLACEMENTS.length !== 0) {
		throw new Error(`Expected 0 initial PICKUP_PLACEMENTS during charge collection, got ${PICKUP_PLACEMENTS.length}`);
	}

	const session = new GameSession(`headless_${botCount}_bots`, OPEN_SESSION_RULES, false);
	if (session.getAvailableSpires().length !== 0) {
		throw new Error(`Expected 0 initial available spires, got ${session.getAvailableSpires().length}`);
	}

	for (let i = 0; i < botCount; i++) {
		const bot = session.addBot();
		if (!bot) {
			throw new Error(`Failed to add bot ${i + 1} of ${botCount}`);
		}
	}

	const expectedCenterSpires = botCount * 4;
	let firstSpireCollectedTick = -1;
	let availableAtFirstSpireCollect = -1;
	let allSpiresTick = -1;
	let allPickupsTick = -1;
	let switchesCompleted = false;
	let restoreCompleted = false;
	let maxCenterSpiresCollected = 0;
	let magneticAtSpireCompletion = 0;
	let totalRespawns = 0;
	let respawnsAtAllPickups = 0;
	let maxTrailLengthInWander = 0;
	let turns90Count = 0;
	let strafeCount = 0;
	let totalTickMs = 0;
	let maxTickMs = 0;
	let tickSamples = 0;

	const prevStates = new Map<number, number>();
	const prevSegCount = new Map<number, number>();
	for (const p of session.players.values()) {
		prevStates.set(p.playerId, p.state);
		prevSegCount.set(p.playerId, p.trailSegments.length);
	}

	let failureReason: string | undefined;

	for (let tick = 1; tick <= MAX_TICKS_PER_RUN; tick++) {
		const tickStartMs = performance.now();
		session.stepHeadlessTick(TICK_DT);
		const tickElapsedMs = performance.now() - tickStartMs;
		totalTickMs += tickElapsedMs;
		tickSamples++;
		if (tickElapsedMs > maxTickMs) {
			maxTickMs = tickElapsedMs;
		}

		// Verify bot invariants every tick
		for (const p of session.players.values()) {
			if (p.playStyle !== 'manual' || p.gridState.guardianMode) {
				failureReason = `Bot P${p.playerId} entered guardianMode at tick ${tick}`;
				break;
			}
			if (p.speedTier !== 'STANDARD' || p.gridState.speedTier !== 'STANDARD') {
				failureReason = `Bot P${p.playerId} changed speedTier to ${p.speedTier} at tick ${tick}`;
				break;
			}
			if (p.state === VEHICLE_STATE.REWINDING) {
				failureReason = `Bot P${p.playerId} used rewind at tick ${tick}`;
				break;
			}
			if (p.gridState.slowdown) {
				failureReason = `Bot P${p.playerId} used brake/slowdown at tick ${tick}`;
				break;
			}
			if (p.gridState.speedup) {
				failureReason = `Bot P${p.playerId} used accelerate/speedup at tick ${tick}`;
				break;
			}

			const prev = prevStates.get(p.playerId);
			if (prev === VEHICLE_STATE.DEREZ && p.state === VEHICLE_STATE.MATERIALIZING) {
				totalRespawns++;
			}
			prevStates.set(p.playerId, p.state);

			const oldSegs = prevSegCount.get(p.playerId) ?? 0;
			const curSegs = p.trailSegments.length;
			if (curSegs > oldSegs) {
				for (let s = Math.max(1, oldSegs); s < curSegs; s++) {
					if (p.trailSegments[s].startTurn !== 0) {
						turns90Count++;
					} else {
						strafeCount++;
					}
				}
			}
			prevSegCount.set(p.playerId, curSegs);
		}
		if (failureReason) break;

		let collectedCenterSpiresCount = 0;
		for (const p of session.players.values()) {
			collectedCenterSpiresCount += p.centerSpiresCaptured;
		}
		if (collectedCenterSpiresCount > maxCenterSpiresCollected) {
			maxCenterSpiresCollected = collectedCenterSpiresCount;
		}
		const collectedMagCount = session.getCollectedObstaclePickupIds().length;
		if (firstSpireCollectedTick < 0 && collectedCenterSpiresCount > 0) {
			firstSpireCollectedTick = tick;
			availableAtFirstSpireCollect = session.restoreSpires.length;
			if (session.reactorPhase !== REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE) {
				failureReason = `Collected center spire before RESTORE_SWITCHES_ACTIVE phase (phase=${session.reactorPhase})`;
				break;
			}
		}

		if (
			session.reactorPhase === REACTOR_PHASE.SWITCHES_ACTIVE &&
			session.getExpectedSwitchMask() !==
				session.switchKeys.reduce((acc, k) => (k.ownerId > 0 ? acc | (1 << k.armId) : acc), 0)
		) {
			failureReason = 'Switch keys arm mask mismatch during SWITCHES_ACTIVE';
			break;
		}
		if (
			session.reactorPhase === REACTOR_PHASE.CINEMATIC_SHUTDOWN ||
			session.reactorPhase === REACTOR_PHASE.POWER_DOWN ||
			session.reactorPhase === REACTOR_PHASE.MINIGAME_INTRO_CINEMATIC
		) {
			switchesCompleted = true;
		}
		if (
			session.reactorPhase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC ||
			session.reactorPhase === REACTOR_PHASE.RESTORING_CITY
		) {
			restoreCompleted = true;
		}

		if (allSpiresTick < 0 && maxCenterSpiresCollected >= expectedCenterSpires) {
			allSpiresTick = tick;
			magneticAtSpireCompletion = collectedMagCount;
		}

		if (
			allPickupsTick < 0 &&
			(maxCenterSpiresCollected >= expectedCenterSpires || restoreCompleted) &&
			collectedMagCount === TOTAL_MAGNETIC &&
			switchesCompleted
		) {
			allPickupsTick = tick;
			respawnsAtAllPickups = totalRespawns;
		}

		if (allPickupsTick > 0) {
			for (const p of session.players.values()) {
				if (p.trailSegments.length > maxTrailLengthInWander) {
					maxTrailLengthInWander = p.trailSegments.length;
				}
			}
			if (tick >= allPickupsTick + WANDER_VERIFY_TICKS) {
				break;
			}
		}

		if (tick % 5000 === 0) {
			console.log(
				`  [${botCount} bot(s)] tick=${tick}: phase=${session.reactorPhase}, centerSpires=${maxCenterSpiresCollected}/${expectedCenterSpires}, magnetic=${collectedMagCount}/${TOTAL_MAGNETIC}, switches=${session.switchMask.toString(2).padStart(4, '0')}, respawns=${totalRespawns}`
			);
		}
	}

	const collectedMagSet = new Set(session.getCollectedObstaclePickupIds());
	const spiresCollected = maxCenterSpiresCollected;
	const magneticCollected = collectedMagSet.size;
	const wanderRespawns = allPickupsTick > 0 ? totalRespawns - respawnsAtAllPickups : 0;
	const avgTickMs = tickSamples > 0 ? totalTickMs / tickSamples : 0;

	if (!failureReason) {
		if (!restoreCompleted && spiresCollected < expectedCenterSpires) {
			failureReason = `Only collected ${spiresCollected}/${expectedCenterSpires} colored center spires before cap`;
		} else if (firstSpireCollectedTick < 0 || availableAtFirstSpireCollect <= 0) {
			failureReason = `Bot did not collect first colored center spire (firstSpireCollectedTick=${firstSpireCollectedTick}, avail=${availableAtFirstSpireCollect}/${expectedCenterSpires})`;
		} else if (magneticCollected !== TOTAL_MAGNETIC) {
			const missingMag: string[] = [];
			for (let i = 0; i < OBSTACLE_PLACEMENTS.length; i++) {
				if (!collectedMagSet.has(i)) {
					missingMag.push(`#${i}(${OBSTACLE_PLACEMENTS[i].gx},${OBSTACLE_PLACEMENTS[i].gz})`);
				}
			}
			failureReason = `Only collected ${magneticCollected}/${TOTAL_MAGNETIC} magnetic charges. Missing: ${missingMag.join(', ')}`;
		} else if (allSpiresTick > allPickupsTick) {
			failureReason = `allSpiresTick (${allSpiresTick}) > allPickupsTick (${allPickupsTick})`;
		} else if (maxTickMs >= MAX_TICK_BUDGET_MS) {
			failureReason = `Peak tick time ${maxTickMs.toFixed(2)}ms exceeded tick budget ${MAX_TICK_BUDGET_MS.toFixed(2)}ms (avg ${avgTickMs.toFixed(2)}ms)`;
		}
	}

	session.dispose();
	const elapsedRealMs = Date.now() - startRealMs;

	return {
		botCount,
		spiresCollected,
		magneticAtSpireCompletion,
		magneticCollected,
		allSpiresTick,
		allPickupsTick,
		totalRespawnsDuringCollection: respawnsAtAllPickups,
		wanderRespawns,
		maxTrailLengthInWander,
		turns90Count,
		strafeCount,
		avgTickMs,
		maxTickMs,
		elapsedRealMs,
		passed: !failureReason,
		failureReason
	};
}

function testVehicleKeyMatchingAndRemoval(): void {
	const session = new GameSession('test_vehicle_keys', PUBLIC_SESSION_RULES, false);
	const p1 = session.addPlayer(null, 'RED', AVAILABLE_COLORS[0], 'PROTOTYPE', 'STANDARD', 'c1', 'manual', 0, '127.0.0.1', false);
	const p2 = session.addPlayer(null, 'YELLOW', AVAILABLE_COLORS[2], 'PROTOTYPE', 'STANDARD', 'c2', 'manual', 0, '127.0.0.1', false);
	if (!p1 || !p2) {
		throw new Error('Failed to add test players for Vehicle Key test');
	}

	// Mark all magnetic charges collected and trigger lowering -> SWITCHES_ACTIVE
	markAllMagneticCollectedExcept(session, -1);
	(session as unknown as { checkElevatedLoweringTransition(): void }).checkElevatedLoweringTransition();
	if (session.reactorPhase !== REACTOR_PHASE.CINEMATIC_LOWERING) {
		throw new Error(`Expected CINEMATIC_LOWERING after 100 magnetics, got ${session.reactorPhase}`);
	}

	// Step through cinematic until SWITCHES_ACTIVE
	for (let t = 0; t < 900 && (session.reactorPhase as REACTOR_PHASE) !== REACTOR_PHASE.SWITCHES_ACTIVE; t++) {
		session.stepHeadlessTick(TICK_DT);
	}
	if ((session.reactorPhase as REACTOR_PHASE) !== REACTOR_PHASE.SWITCHES_ACTIVE) {
		throw new Error(`Expected SWITCHES_ACTIVE after lowering cinematic, got ${session.reactorPhase}`);
	}

	const k1 = session.switchKeys.find((k) => k.ownerId === p1.playerId);
	const k2 = session.switchKeys.find((k) => k.ownerId === p2.playerId);
	const unusedCount = session.switchKeys.filter((k) => k.ownerId === 0).length;
	if (!k1 || !k2 || unusedCount !== 2) {
		throw new Error(`Expected exactly 2 active keys and 2 empty arms, got unused=${unusedCount}`);
	}
	if (k1.color !== p1.color || k2.color !== p2.color) {
		throw new Error('Assigned key colors do not match owning vehicles');
	}

	const sw1 = SWITCH_PLACEMENTS[k1.armId];
	const sw2 = SWITCH_PLACEMENTS[k2.armId];

	// Wrong color vehicle MUST NOT collect another player's key
	if (session.isSwitchActive(sw2.gx, sw2.gz, p1.playerId)) {
		throw new Error('P1 should not be allowed to target P2 key');
	}
	(session as unknown as { tryActivateSwitch(p: unknown, gx: number, gz: number, spd: number): void }).tryActivateSwitch(
		p1,
		sw2.gx,
		sw2.gz,
		20
	);
	if (k2.collected || !session.arena.hasSwitch(sw2.gx, sw2.gz)) {
		throw new Error('Wrong-color player was wrongly able to pick up another player key!');
	}

	// Wrong color vehicle passing through another player's key (ground or air) MUST NOT collide, and MUST NOT collect the key!
	if (session.arena.evaluateCollision(sw2.gx, sw2.gz, false, 0, p1.playerId) !== 'None') {
		throw new Error('Wrong-color key must be non-colliding on ground');
	}
	if (session.arena.evaluateCollision(sw2.gx, sw2.gz, true, 0, p1.playerId) !== 'None') {
		throw new Error('Wrong-color key must be non-colliding in air');
	}
	session.arena.clearVehicleTrails(p1.playerId);
	p1.spawnAt(session.arena, gridToWorld(sw2.gx), gridToWorld(sw2.gz - 1), CARDINAL_DIR.DOWN);
	p1.beginDriving(session.arena);
	p1.gridState.airborne = true;
	p1.gridState.jumpStep = 1;
	p1.gridState.jumpLaunchDist = p1.gridState.odometer;
	p1.gridState.speed = 20;
	const wrongColorEvents = p1.gridState.step(session.arena, 0.25);
	const mismatchEv = wrongColorEvents.find((e) => e.collided);
	if (mismatchEv) {
		throw new Error(`Expected non-colliding pass when jumping through wrong-color key, got ${mismatchEv.collisionReason}`);
	}
	if (k2.collected || !session.arena.hasSwitch(sw2.gx, sw2.gz)) {
		throw new Error('Wrong-color pass altered key state');
	}
	// Correct-color owner (P2) can still pass cleanly through (sw2.gx, sw2.gz)
	session.arena.clearVehicleTrails(p1.playerId);
	if (session.arena.evaluateCollision(sw2.gx, sw2.gz, true, 0, p2.playerId) !== 'None') {
		throw new Error('Matching-color owner should be allowed through own key air cell');
	}
	p1.spawnAt(session.arena, gridToWorld(100), gridToWorld(135), CARDINAL_DIR.DOWN);
	p1.beginDriving(session.arena);

	// Matching color vehicle picks up its own key cleanly
	(session as unknown as { tryActivateSwitch(p: unknown, gx: number, gz: number, spd: number): void }).tryActivateSwitch(
		p1,
		sw1.gx,
		sw1.gz,
		20
	);
	if (!k1.collected || session.arena.hasSwitch(sw1.gx, sw1.gz)) {
		throw new Error('Matching-color player failed to collect own Vehicle Key');
	}
	if ((session.reactorPhase as REACTOR_PHASE) !== REACTOR_PHASE.SWITCHES_ACTIVE) {
		throw new Error('Session should wait for remaining key before shutting down reactor');
	}

	// Mid-phase join adds a 3rd key, then removing uncollected owners transitions cleanly once only P1 remains
	const p3 = session.addPlayer(null, 'BLUE', AVAILABLE_COLORS[1], 'PROTOTYPE', 'STANDARD', 'c3', 'manual', 0, '127.0.0.1', false);
	if (!p3) throw new Error('Failed to add P3 mid-phase');
	const k3 = session.switchKeys.find((k) => k.ownerId === p3.playerId);
	if (!k3 || k3.color !== p3.color || !session.arena.hasSwitch(SWITCH_PLACEMENTS[k3.armId].gx, SWITCH_PLACEMENTS[k3.armId].gz)) {
		throw new Error('Mid-phase joining player did not receive an active key on switch grid');
	}

	// Color update recolors P3's uncollected key
	session.handleUpdateProfile(p3.playerId, { color: AVAILABLE_COLORS[4] });
	if (k3.color !== AVAILABLE_COLORS[4]) {
		throw new Error('Color change did not update player key color');
	}

	// Leaving removes player keys and triggers shutdown once remaining keys are all collected
	session.removePlayer(p3.playerId, 'test_leave_p3');
	if (session.switchKeys.some((k) => k.ownerId === p3.playerId) || session.arena.hasSwitch(SWITCH_PLACEMENTS[k3.armId].gx, SWITCH_PLACEMENTS[k3.armId].gz)) {
		throw new Error('Leaving player key was not removed from session/grid');
	}
	if ((session.reactorPhase as REACTOR_PHASE) !== REACTOR_PHASE.SWITCHES_ACTIVE) {
		throw new Error('Should still wait while P2 uncollected key remains');
	}

	session.removePlayer(p2.playerId, 'test_leave_p2');
	if ((session.reactorPhase as REACTOR_PHASE) !== REACTOR_PHASE.CINEMATIC_SHUTDOWN) {
		throw new Error(`Expected CINEMATIC_SHUTDOWN after last uncollected player left, got ${session.reactorPhase}`);
	}

	session.dispose();
	console.log('[PASS] Vehicle Key color matching, wrong-color rejection, mid-phase join/recolor & player-leave removal verified.');
}

function testRestoreReactorTrailClear(): void {
	const session = new GameSession('test_restore_reactor_trail_clear', PUBLIC_SESSION_RULES, false);
	const player = session.addPlayer(null, 'RED', AVAILABLE_COLORS[0], 'PROTOTYPE', 'STANDARD', 'c_restore', 'manual', 0, '127.0.0.1', false);
	if (!player) throw new Error('Failed to add player for restore reactor trail clear test');

	session.arena.clearObstacles();
	session.reactorPhase = REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC;
	(session as unknown as { assignKeysForActivePlayers(): void }).assignKeysForActivePlayers();
	for (let t = 0; t < 500 && (session.reactorPhase as REACTOR_PHASE) !== REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE; t++) {
		session.stepHeadlessTick(TICK_DT);
	}
	if ((session.reactorPhase as REACTOR_PHASE) !== REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE) {
		throw new Error(`Expected RESTORE_SWITCHES_ACTIVE after restore charges cinematic, got ${session.reactorPhase}`);
	}
	session.arena.clearVehicleTrails(player.playerId);
	player.menuOpen = false;
	player.chatOpen = false;
	player.spawnAt(session.arena, gridToWorld(100), gridToWorld(160), CARDINAL_DIR.DOWN);
	player.beginDriving(session.arena);

	const originGX = player.gridState.gx;
	const originGZ = player.gridState.gz;
	for (let t = 0; t < 80; t++) {
		session.stepHeadlessTick(TICK_DT);
	}
	if (player.gridState.gz <= originGZ + 1) {
		throw new Error(
			`Expected player to drive past origin cell (${originGX},${originGZ}), at (${player.gridState.gx},${player.gridState.gz}) state=${player.state} speed=${player.gridState.speed}`
		);
	}
	const activeTrailGZ = player.gridState.gz - 2;
	if (session.arena.getGroundVehicleId(originGX, activeTrailGZ) !== player.playerId) {
		throw new Error('Expected player to lay down a trail cell during RESTORE_SWITCHES_ACTIVE');
	}
	if (player.history.length === 0) {
		throw new Error('Expected player rewind history to be populated before key collection');
	}

	const key = session.switchKeys.find((k) => k.ownerId === player.playerId);
	if (!key) throw new Error('Expected player to own a restore key');
	const sw = RESTORE_SWITCH_PLACEMENTS[key.armId];
	// Before collecting all 4 center spires, restore key MUST remain locked & uncollectible
	if (session.arena.hasSwitch(sw.gx, sw.gz) || session.isSwitchActive(sw.gx, sw.gz, player.playerId)) {
		throw new Error('Restore key must remain hidden/locked until player collects all 4 colored center spires');
	}
	// Collect all 4 colored center spires for player to unlock their restore key
	const mySpires = session.restoreSpires.filter((s) => s.ownerId === player.playerId);
	if (mySpires.length !== 4) {
		throw new Error(`Expected 4 colored center spires for player, got ${mySpires.length}`);
	}
	for (const sp of mySpires) {
		(session as unknown as { tryCollectRestoreSpire(p: unknown, gx: number, gz: number, spd: number): void }).tryCollectRestoreSpire(
			player,
			sp.gx,
			sp.gz,
			20
		);
	}
	if ((key.spiresMask & ALL_RESTORE_SPIRES_MASK) !== ALL_RESTORE_SPIRES_MASK || !session.arena.hasSwitch(sw.gx, sw.gz)) {
		throw new Error('Restore key failed to unlock after collecting all 4 colored center spires');
	}
	const scoreBeforeKey = player.score;
	player.pickupStreak = 4;
	player.lastPickupTime = Date.now();
	(session as unknown as { tryActivateSwitch(p: unknown, gx: number, gz: number, spd: number): void }).tryActivateSwitch(
		player,
		sw.gx,
		sw.gz,
		40
	);
	const keyDelta = player.score - scoreBeforeKey;
	if (keyDelta !== 10000) {
		throw new Error(`Expected 1-player 1st key at 40 m/s (2.0x speed factor, no streak multiplier) to award 10000, got ${keyDelta}`);
	}

	if ((session.reactorPhase as REACTOR_PHASE) !== REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC) {
		throw new Error(`Expected RESTORE_REACTOR_CINEMATIC after collecting restore key, got ${session.reactorPhase}`);
	}
	if (session.arena.getGroundVehicleId(originGX, activeTrailGZ) !== 0) {
		throw new Error('Expected prior arena trails to be cleared when entering RESTORE_REACTOR_CINEMATIC');
	}
	if (player.history.length !== 0) {
		throw new Error(`Expected rewind history cleared on RESTORE_REACTOR_CINEMATIC start, got len=${player.history.length}`);
	}
	if (
		player.trailSegments.length !== 1 ||
		player.trailSegments[0].startX !== player.trailSegments[0].endX ||
		player.trailSegments[0].startZ !== player.trailSegments[0].endZ
	) {
		throw new Error('Expected player trailSegments to be re-seeded at current pose on RESTORE_REACTOR_CINEMATIC start');
	}

	session.dispose();

	// Verify key order rewards for N = 1..4 players: N players claim the lowest N prizes from [200k, 150k, 100k, 50k]
	const prizeTiersByPlayerCount: Record<number, number[]> = {
		1: [5000],
		2: [10000, 5000],
		3: [15000, 10000, 5000],
		4: [20000, 15000, 10000, 5000]
	};
	const testSpeeds = [20, 30, 40, 20];
	for (const playerCount of [1, 2, 3, 4]) {
		const sn = new GameSession(`test_${playerCount}key_order_points`, PUBLIC_SESSION_RULES, false);
		const players = [];
		for (let i = 0; i < playerCount; i++) {
			players.push(
				sn.addPlayer(null, `P${i + 1}`, AVAILABLE_COLORS[i], 'PROTOTYPE', 'STANDARD', `kp_${playerCount}_${i}`, 'manual', 0, '127.0.0.1', false)!
			);
		}
		markAllMagneticCollectedExcept(sn, -1);
		(sn as unknown as { checkElevatedLoweringTransition(): void }).checkElevatedLoweringTransition();
		for (let t = 0; t < 900 && (sn.reactorPhase as REACTOR_PHASE) !== REACTOR_PHASE.SWITCHES_ACTIVE; t++) {
			sn.stepHeadlessTick(TICK_DT);
		}
		const expectedBase = prizeTiersByPlayerCount[playerCount];
		for (let idx = 0; idx < playerCount; idx++) {
			const p = players[idx];
			const k = sn.switchKeys.find((sk) => sk.ownerId === p.playerId)!;
			const swPos = SWITCH_PLACEMENTS[k.armId];
			const before = p.score;
			p.pickupStreak = 5;
			p.lastPickupTime = Date.now();
			(sn as unknown as { tryActivateSwitch(pl: unknown, gx: number, gz: number, spd: number): void }).tryActivateSwitch(
				p,
				swPos.gx,
				swPos.gz,
				testSpeeds[idx]
			);
			const expectedPts = Math.round(expectedBase[idx] * (testSpeeds[idx] / 20));
			const actualPts = p.score - before;
			if (actualPts !== expectedPts) {
				throw new Error(
					`Expected ${playerCount}-player key #${idx + 1} at speed ${testSpeeds[idx]} to award ${expectedPts}, got ${actualPts}`
				);
			}
		}
		sn.dispose();
	}
	console.log('[PASS] Collecting restore keys clears server trails/rewind history & N-player lowest-N key rewards (1..4 players) verified.');
}

function testJoinStartsSpectatingAndAutoSpawnsBot(): void {
	// 1. Private session: joining enters SPECTATING and spawns 1 bot to spectate
	const priv = new GameSession('test_join_spectate_private', OPEN_SESSION_RULES, false);
	const pPrivate = priv.addPlayer(null, 'PRIV_P1', AVAILABLE_COLORS[0], 'PROTOTYPE', 'STANDARD', 'sp1');
	if (!pPrivate || pPrivate.state !== VEHICLE_STATE.SPECTATING) {
		throw new Error(`Expected private join player to start SPECTATING, got state=${pPrivate?.state}`);
	}
	const privBots = Array.from(priv.players.values()).filter((p) => p.isBot);
	if (privBots.length !== 1 || privBots[0].state === VEHICLE_STATE.SPECTATING) {
		throw new Error(`Expected 1 active auto-bot in private session, got ${privBots.length}`);
	}
	// Exiting spectate spawns player cleanly
	priv.handleSetSpectate(pPrivate.playerId, false);
	if ((pPrivate.state as VEHICLE_STATE) !== VEHICLE_STATE.MATERIALIZING) {
		throw new Error(`Expected private player to enter MATERIALIZING on exit spectate, got ${pPrivate.state}`);
	}
	priv.dispose();

	// 2. Public session: 1st join spawns 1 bot; 2nd join enters SPECTATING without spawning another bot
	const pub = new GameSession('test_join_spectate_public', PUBLIC_SESSION_RULES, false);
	const pub1 = pub.addPlayer(null, 'PUB_P1', AVAILABLE_COLORS[0], 'PROTOTYPE', 'STANDARD', 'pp1');
	if (!pub1 || pub1.state !== VEHICLE_STATE.SPECTATING) {
		throw new Error(`Expected public P1 to start SPECTATING, got state=${pub1?.state}`);
	}
	if (Array.from(pub.players.values()).filter((p) => p.isBot).length !== 1) {
		throw new Error('Expected 1 auto-bot when first human joins empty public session');
	}
	const pub2 = pub.addPlayer(null, 'PUB_P2', AVAILABLE_COLORS[1], 'PROTOTYPE', 'STANDARD', 'pp2');
	if (!pub2 || pub2.state !== VEHICLE_STATE.SPECTATING) {
		throw new Error(`Expected public P2 to start SPECTATING, got state=${pub2?.state}`);
	}
	if (Array.from(pub.players.values()).filter((p) => p.isBot).length !== 1) {
		throw new Error('Expected NO extra auto-bot when another active bot/player already exists');
	}
	if (!pub.handleRemoveBot(pub1.playerId)) {
		throw new Error('Expected human player in public session to be able to remove CPU');
	}
	if (Array.from(pub.players.values()).filter((p) => p.isBot).length !== 0) {
		throw new Error('Expected 0 bots remaining in public session after handleRemoveBot');
	}
	if (pub.handleRemoveBot(pub1.playerId)) {
		throw new Error('Expected handleRemoveBot to return false when no CPUs remain in public session');
	}
	pub.dispose();

	// 3. Public session where an active human already exists (no bots): new join enters SPECTATING with 0 bots spawned
	const pubExisting = new GameSession('test_join_spectate_existing_human', PUBLIC_SESSION_RULES, false);
	const driver = pubExisting.addPlayer(null, 'DRIVER', AVAILABLE_COLORS[0], 'PROTOTYPE', 'STANDARD', 'd1', 'manual', 0, '127.0.0.1', false);
	if (!driver || driver.state === VEHICLE_STATE.SPECTATING) {
		throw new Error('Expected active driver for test 3');
	}
	const joiner = pubExisting.addPlayer(null, 'JOINER', AVAILABLE_COLORS[1], 'PROTOTYPE', 'STANDARD', 'j1');
	if (!joiner || joiner.state !== VEHICLE_STATE.SPECTATING) {
		throw new Error(`Expected joiner to start SPECTATING, got state=${joiner?.state}`);
	}
	if (Array.from(pubExisting.players.values()).some((p) => p.isBot)) {
		throw new Error('Expected 0 bots spawned when an active human player already exists to spectate');
	}
	pubExisting.dispose();

	console.log('[PASS] Private & Public session joins immediately enter spectate mode and auto-spawn 1 bot only when no other active player/bot exists.');
}

function main(): void {
	console.log('================================================================================');
	console.log(' vector.rush Headless Bot AI Simulation Test Harness (1 and 4 Vectors)');
	console.log('================================================================================');

	testJoinStartsSpectatingAndAutoSpawnsBot();
	testAddRemoveVectorCapacity();
	testSelfSacrificeWhenBlockedByOwnTrail();
	testAnyOrderCollectionPrioritizesCloserCharge();
	testFavorsSpeedpadRouteWhenQuicker();
	testPrefersStrafingOnSpeedpadTowardCharge();
	testVehicleKeyMatchingAndRemoval();
	testRestoreReactorTrailClear();

	const results: ScenarioResult[] = [];
	let allPassed = true;

	for (const botCount of [1, 4]) {
		console.log(`\nRunning headless simulation with ${botCount} simultaneous bot(s)...`);
		const res = runScenario(botCount);
		results.push(res);
		if (res.passed) {
			console.log(
				`[PASS] ${botCount} Bot(s):` +
				` Spires=${res.spiresCollected}/${res.botCount * 4} (at tick ${res.allSpiresTick}, ${(res.allSpiresTick * TICK_DT).toFixed(1)}s sim),` +
				` MagAtAllSpires=${res.magneticAtSpireCompletion}/${TOTAL_MAGNETIC},` +
				` AllPickups=${res.spiresCollected}/${res.botCount * 4}+${res.magneticCollected}/${TOTAL_MAGNETIC} (at tick ${res.allPickupsTick}, ${(res.allPickupsTick * TICK_DT).toFixed(1)}s sim),` +
				` CollectionRespawns=${res.totalRespawnsDuringCollection},` +
				` WanderRespawns=${res.wanderRespawns},` +
				` MaxWanderTrail=${res.maxTrailLengthInWander},` +
				` 90DegTurns=${res.turns90Count},` +
				` Strafes=${res.strafeCount},` +
				` AvgTick=${res.avgTickMs.toFixed(3)}ms,` +
				` MaxTick=${res.maxTickMs.toFixed(3)}ms/${MAX_TICK_BUDGET_MS}ms,` +
				` RealTime=${res.elapsedRealMs}ms`
			);
		} else {
			allPassed = false;
			console.error(
				`[FAIL] ${botCount} Bot(s): ${res.failureReason}` +
				` (AvgTick=${res.avgTickMs.toFixed(3)}ms, MaxTick=${res.maxTickMs.toFixed(3)}ms/${MAX_TICK_BUDGET_MS}ms)`
			);
		}
	}

	console.log('\n--------------------------------------------------------------------------------');
	console.log(' Summary:');
	for (const r of results) {
		console.log(
			`  ${r.botCount} Vector(s): ${r.passed ? 'PASS' : 'FAIL'} | ` +
			`Spires: ${r.spiresCollected}/${r.botCount * 4} @ ${r.allSpiresTick}t | ` +
			`Mag: ${r.magneticCollected}/${TOTAL_MAGNETIC} (MagAtAllSpires: ${r.magneticAtSpireCompletion}) @ ${r.allPickupsTick}t | ` +
			`TickMs avg=${r.avgTickMs.toFixed(3)} max=${r.maxTickMs.toFixed(3)}/<${MAX_TICK_BUDGET_MS} | ` +
			`WallTime: ${r.elapsedRealMs}ms`
		);
	}
	console.log('--------------------------------------------------------------------------------');

	if (!allPassed) {
		process.exit(1);
	}
}

main();
