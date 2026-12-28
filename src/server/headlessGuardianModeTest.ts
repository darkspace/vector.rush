/***********************************************************************************
Description: Headless test harness for Guardian Mode thorough collision avoidance and
little-to-no-input zombie clients.
Verifies:
  1. Prefer jumping obstacle / trail forward when left/right turns are also available.
  2. Auto-jump when a player executes a turn directly into a low obstacle / trail
     without requesting a jump.
  3. Zero-input zombie client in Guardian Mode surviving 18,000 ticks (10 simulated min)
      across the Neon City (including speedpads, obstacles, buildings, and own trail).
  4. Little-input zombie client in Guardian Mode (sporadic random turns without jump,
     occasional strafes/jumps) surviving 18,000 ticks (10 simulated min).
  5. Multi-vehicle Guardian Mode zombies + bots sharing the arena simultaneously.
***********************************************************************************/

import { GameSession } from '../sim/gameSession.js';
import {
	CARDINAL_DIR,
	GRID_SIZE,
	GridArena,
	GridVehicleState,
	OBSTACLE_LOW_BIT
} from '../sim/gridCore.js';
import { OPEN_SESSION_RULES } from '../sim/sessionRules.js';
import { TICK_DT, VEHICLE_STATE } from '../shared/protocol.js';

function testPreferJumpForwardOverTurns(): void {
	const arena = new GridArena();
	const vs = new GridVehicleState(1, 'STANDARD');
	vs.guardianMode = true;

	// Case A: Low obstacle directly ahead at (100, 102) while left (101, 101) and right (99, 101) are wide open
	const startX = arena.gridToWorldX(100);
	const startZ = arena.gridToWorldZ(100);
	vs.reset(arena, startX, startZ, CARDINAL_DIR.DOWN); // heading +Z (0)
	arena.matrix[102 * GRID_SIZE + 100] |= OBSTACLE_LOW_BIT;

	let jumpedObstacleForward = false;
	for (let t = 0; t < 60; t++) {
		const evs = vs.step(arena, TICK_DT);
		for (const ev of evs) {
			if (ev.collided) {
				throw new Error(`Expected no collision on forward low obstacle, got ${ev.collisionReason}`);
			}
			if (ev.gx === 100 && ev.gz === 101) {
				if (!ev.jumped || ev.turnDir !== 0 || ev.newCardinalDir !== CARDINAL_DIR.DOWN) {
					throw new Error(
						`Expected Guardian Mode to prefer jumping forward (turnDir=0, jumped=true) over low obstacle when turns are available, got turnDir=${ev.turnDir}, jumped=${ev.jumped}`
					);
				}
				jumpedObstacleForward = true;
			}
		}
	}
	if (!jumpedObstacleForward) {
		throw new Error('Vehicle did not reach (100, 101) in testPreferJumpForwardOverTurns (Case A)');
	}

	// Case B: Vehicle trail directly ahead at (60, 112) while left and right turns are wide open
	// (column 60 is outside the Reactor no-trail zone, where setGroundVehicleId ignores trails)
	arena.clearVehicleTrails(1);
	arena.clearVehicleTrails(2);
	vs.reset(arena, arena.gridToWorldX(60), arena.gridToWorldZ(110), CARDINAL_DIR.DOWN);
	arena.setGroundVehicleId(60, 112, 2); // Another vehicle's trail across (60, 112)

	let jumpedTrailForward = false;
	for (let t = 0; t < 60; t++) {
		const evs = vs.step(arena, TICK_DT);
		for (const ev of evs) {
			if (ev.collided) {
				throw new Error(`Expected no collision on forward trail, got ${ev.collisionReason}`);
			}
			if (ev.gx === 60 && ev.gz === 111) {
				if (!ev.jumped || ev.turnDir !== 0 || ev.newCardinalDir !== CARDINAL_DIR.DOWN) {
					throw new Error(
						`Expected Guardian Mode to prefer jumping forward (turnDir=0, jumped=true) over trail when turns are available, got turnDir=${ev.turnDir}, jumped=${ev.jumped}`
					);
				}
				jumpedTrailForward = true;
			}
		}
	}
	if (!jumpedTrailForward) {
		throw new Error('Vehicle did not reach (60, 111) in testPreferJumpForwardOverTurns (Case B)');
	}

	console.log('[PASS] Unit Test 1: Guardian Mode prefers jumping obstacle / trail forward when turns are also available.');
}

function testAutoJumpOnPlayerTurnIntoLowObstacleOrTrail(): void {
	const arena = new GridArena();
	const vs = new GridVehicleState(1, 'STANDARD');
	vs.guardianMode = true;

	// Case A: Player turns Left (from DOWN -> RIGHT, +X) at (100, 101) directly into a low obstacle at (101, 101) without requesting jump
	vs.reset(arena, arena.gridToWorldX(100), arena.gridToWorldZ(100), CARDINAL_DIR.DOWN);
	arena.matrix[101 * GRID_SIZE + 101] |= OBSTACLE_LOW_BIT;
	vs.handleRequest({ turnDir: 1, targetDir: null, jump: false });

	let autoJumpedObstacle = false;
	for (let t = 0; t < 60; t++) {
		const evs = vs.step(arena, TICK_DT);
		for (const ev of evs) {
			if (ev.collided) {
				throw new Error(`Expected auto-jump to prevent crash when turning into low obstacle, got ${ev.collisionReason}`);
			}
			if (ev.gx === 100 && ev.gz === 101) {
				if (ev.turnDir !== 1 || !ev.jumped || ev.newCardinalDir !== CARDINAL_DIR.RIGHT) {
					throw new Error(
						`Expected player turn (turnDir=1) into low obstacle to auto-jump (jumped=true), got turnDir=${ev.turnDir}, jumped=${ev.jumped}`
					);
				}
				autoJumpedObstacle = true;
			}
		}
	}
	if (!autoJumpedObstacle) {
		throw new Error('Did not observe intersection (100, 101) in Case A');
	}

	// Case B: Player turns Right (from DOWN -> LEFT, -X) at (60, 101) directly into a trail at (59, 101) without requesting jump
	// (column 60 is outside the Reactor no-trail zone, where setGroundVehicleId ignores trails)
	arena.matrix[101 * GRID_SIZE + 101] &= ~OBSTACLE_LOW_BIT;
	arena.clearVehicleTrails(1);
	arena.clearVehicleTrails(2);
	vs.reset(arena, arena.gridToWorldX(60), arena.gridToWorldZ(100), CARDINAL_DIR.DOWN);
	arena.setGroundVehicleId(59, 101, 2); // Trail at (59, 101)
	vs.handleRequest({ turnDir: -1, targetDir: null, jump: false });

	let autoJumpedTrail = false;
	for (let t = 0; t < 60; t++) {
		const evs = vs.step(arena, TICK_DT);
		for (const ev of evs) {
			if (ev.collided) {
				throw new Error(`Expected auto-jump to prevent crash when turning into trail, got ${ev.collisionReason}`);
			}
			if (ev.gx === 60 && ev.gz === 101) {
				if (ev.turnDir !== -1 || !ev.jumped || ev.newCardinalDir !== CARDINAL_DIR.LEFT) {
					throw new Error(
						`Expected player turn (turnDir=-1) into trail to auto-jump (jumped=true), got turnDir=${ev.turnDir}, jumped=${ev.jumped}`
					);
				}
				autoJumpedTrail = true;
			}
		}
	}
	if (!autoJumpedTrail) {
		throw new Error('Did not observe intersection (60, 101) in Case B');
	}

	console.log('[PASS] Unit Test 2: Guardian Mode auto-jumps when player executes a turn directly into a low obstacle or trail without requesting a jump.');
}

function runZombieSimulation(
	label: string,
	ticks: number,
	inputMode: 'zero' | 'little',
	speedTier: 'STANDARD' | 'HURRY' = 'STANDARD',
	extraBots = 0
): void {
	const t0 = Date.now();
	const session = new GameSession(`zombie_${inputMode}_${speedTier}`, OPEN_SESSION_RULES, false);
	const mockWs = { readyState: 0, send: (): void => {} } as any;
	const zombieVehicle = speedTier === 'HURRY' ? 'HYPERDRONE' : 'PROTOTYPE';
	const zombie = session.addPlayer(
		mockWs,
		'ZOMBIE_GUARDIAN',
		0x00cc36,
		zombieVehicle,
		speedTier,
		'zombie_client_1',
		'guardian',
		0,
		'127.0.0.1',
		false
	);
	if (!zombie) {
		throw new Error('Failed to add zombie player to session');
	}

	for (let b = 0; b < extraBots; b++) {
		session.addBot();
	}

	let crashes = 0;
	let jumpsCount = 0;
	let prevJumpsLen = 0;
	let inputsSent = 0;
	let maxTrail = 0;

	for (let tick = 1; tick <= ticks; tick++) {
		// Skip materialization once at start so zombie starts driving right away
		if (zombie.state === VEHICLE_STATE.MATERIALIZING && zombie.materializeFraction >= 0.05) {
			session.handleInput(zombie.playerId, {
				turnDir: 0,
				targetDir: null,
				jump: false,
				skipMaterialize: true
			});
		}

		// Little-input zombie sporadically sends random turns (without jump!) every 35..75 ticks
		if (inputMode === 'little' && zombie.state === VEHICLE_STATE.DRIVING) {
			if (tick % 47 === 0) {
				const randomTurn = Math.random() < 0.5 ? 1 : -1;
				session.handleInput(zombie.playerId, {
					turnDir: randomTurn,
					targetDir: null,
					jump: false,
					strafe: Math.random() < 0.15
				});
				inputsSent++;
			} else if (tick % 173 === 0) {
				session.handleInput(zombie.playerId, {
					turnDir: 0,
					targetDir: null,
					jump: true,
					strafe: false
				});
				inputsSent++;
			}
		}

		session.stepHeadlessTick(TICK_DT);

		if (zombie.jumps.length > prevJumpsLen) {
			jumpsCount += zombie.jumps.length - prevJumpsLen;
		}
		prevJumpsLen = zombie.jumps.length;

		if (zombie.trailSegments.length > maxTrail) {
			maxTrail = zombie.trailSegments.length;
		}

		if (zombie.state === VEHICLE_STATE.DEREZ || zombie.gridState.collided) {
			crashes++;
			throw new Error(
				`[${label}] Zombie crashed at tick ${tick} (pos=${zombie.gridState.gx},${zombie.gridState.gz}, reason=${zombie.gridState.collisionReason})`
			);
		}
	}

	const elapsedMs = Date.now() - t0;
	const distDriven = Math.round(zombie.gridState.odometer);
	session.dispose();

	console.log(
		`[PASS] ${label}: ticks=${ticks} (${(ticks * TICK_DT).toFixed(0)}s sim), ` +
		`crashes=${crashes}, dist=${distDriven}m, autoJumps=${jumpsCount}, ` +
		`inputsSent=${inputsSent}, maxTrail=${maxTrail}, wallTime=${elapsedMs}ms`
	);
}

function main(): void {
	console.log('================================================================================');
	console.log(' vector.rush Guardian Mode Collision Avoidance & Zombie Client Test Harness');
	console.log('================================================================================');

	testPreferJumpForwardOverTurns();
	testAutoJumpOnPlayerTurnIntoLowObstacleOrTrail();

	// 1. Zero-input zombie client (STANDARD speed, 18,000 ticks = 600s = 10 min simulated)
	runZombieSimulation('Zero-Input Zombie (STANDARD, Private)', 18000, 'zero', 'STANDARD', 0);

	// 2. Zero-input zombie client (HURRY speed, 18,000 ticks = 600s = 10 min simulated)
	runZombieSimulation('Zero-Input Zombie (HURRY, Private)', 18000, 'zero', 'HURRY', 0);

	// 3. Little-input zombie client (sporadic random turns without jump, 18,000 ticks = 10 min simulated)
	runZombieSimulation('Little-Input Zombie (STANDARD, Private)', 18000, 'little', 'STANDARD', 0);

	// 4. Little-input zombie client at HURRY speed with 3 active Bots sharing the arena (12,000 ticks)
	runZombieSimulation('Little-Input Zombie + 3 Bots (HURRY, 4-Player Arena)', 12000, 'little', 'HURRY', 3);

	console.log('================================================================================');
	console.log(' ALL GUARDIAN MODE ZOMBIE CLIENT TESTS PASSED (0 CRASHES)');
	console.log('================================================================================');
}

main();
