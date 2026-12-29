/***********************************************************************************
Description: Comprehensive Headless Verification Suite for the 12 Clockwise
Perimeter Mini-Games, 13-Square Power-Up Architecture, Mitered Short Non-Jumpable
Walls, 12 Center Power Collectors, 4 Center Court White Spires, and Full Restore
Cycle Reset.
***********************************************************************************/

import assert from 'node:assert/strict';
import {
	GameSession,
	BUILDING_FOOTPRINTS,
	OBSTACLE_PLACEMENTS
} from '../sim/gameSession.js';
import {
	GridArena,
	GridVehicleState,
	MINIGAME_SPIRE_OWNER_MASK,
	OBSTACLE_TALL_BIT,
	POWER_TOWER_BIT,
	SHORT_WALL_BIT,
	SPEEDPAD_X_BIT,
	SPEEDPAD_Z_BIT,
	TRAIL_BITS_MASK
} from '../sim/gridCore.js';
import { OPEN_SESSION_RULES, PUBLIC_SESSION_RULES } from '../sim/sessionRules.js';
import {
	ALL_RESTORE_SPIRES_MASK,
	ALL_SQUARES_POWERED_MASK,
	CARDINAL_DIR,
	CENTER_SPIRE_POINTS,
	CENTER_SQUARE_INDEX,
	CINEMATIC_RESTORE_FLY_BACK,
	CINEMATIC_RESTORE_REACTOR_DURATION,
	CITY_RESTORE_DURATION,
	DEFAULT_SPEEDPAD_COUNT,
	GRID_SIZE,
	GRID_SPACING,
	GRID_SQUARES,
	JUMP_PEAK_HEIGHT,
	MAX_TRAIL_INTERSECTIONS,
	FLOOR_TRAIL_INTERSECTIONS,
	FLOOR_TRAIL_LENGTH,
	MAX_TRAIL_LENGTH,
	SPEEDPAD_TRAIL_INTERSECTIONS,
	SPEEDPAD_TRAIL_LENGTH,
	MINIGAME_COUNTDOWN_SEC,
	MINIGAME_ROUND_COUNT,
	OUTER_SQUARE_COUNT,
	OUTER_SQUARE_LAYOUTS,
	PERIMETER_MINIGAMES,
	POWER_COLLECTORS,
	POWER_COLLECTOR_COUNT,
	POWER_COLLECTOR_RADIUS_WORLD,
	POWER_DOWN_DURATION,
	POWER_DOWN_TOTAL_DURATION,
	REACTOR_FORCEFIELD_HALF_SIZE,
	REACTOR_FORCEFIELD_HEIGHT,
	REACTOR_NO_TRAIL_MAX_GRID,
	REACTOR_NO_TRAIL_MIN_GRID,
	REACTOR_PHASE,
	RESTORE_KEYS_COUNTDOWN_DURATION,
	RESTORE_SPIRE_MIN_SPACING_GRID,
	RESTORE_SPIRE_QUADRANT_BOUNDS,
	RESTORE_SWITCH_PLACEMENTS,
	SEED_SPEEDPAD_PLACEMENT,
	SESSION_SUMMARY_DURATION,
	SPIRES_PER_MINIGAME,
	SWITCH_KEYS_COUNTDOWN_DURATION,
	TOTAL_GRID_SQUARES,
	TRAIL_WALL_HEIGHT,
	VEHICLE_HALF_LENGTH,
	WORM_DROP_WINDOW_SEC,
	WORM_FALL_DURATION_SEC,
	WORM_HAZARD_CLEARANCE_GRID,
	WORM_INNER_QUADRANT_BOUNDS,
	WORM_OUTRO_RESTORE_DURATION_SEC,
	WORM_SPIRE_POINTS,
	WORM_TRANSFORM_DURATION_SEC,
	INNER_SQUARE_INDICES,
	areChargesSpawnedForState,
	computeChargePadSinkFrac,
	computeMinigamePrizePoints,
	evaluateReactorForcefieldOverlap,
	generateShortWallCells,
	generateSpeedpadIntersectionTiles,
	generateSpeedpadPlacements,
	getInnerSquareIndexForRound,
	getSquareIndexForGrid,
	getSquareIndexForWorld,
	getWormsPerPlayerForRound,
	gridToWorld,
	isGridInReactorNoTrailZone,
	isGridInWormInnerQuadrant,
	isGridInsidePowerCollector,
	isInnerSquareIndex,
	isPointInsideBuilding,
	isRestoreKeyUnlocked,
	isValidRestoreSpireCell,
	worldToGrid,
	SEEKER_ROAM_SPEED,
	SEEKER_BEFRIEND_RADIUS
} from '../shared/gridDefs.js';
import { getCreatureSpireCount } from '../shared/creatureDefs.js';
import {
	AVAILABLE_COLORS,
	MINIGAME_FLAG_FADING_OUT,
	MINIGAME_FLAG_RACE_STARTED,
	MINIGAME_NO_RISING_SQUARE,
	MINIGAME_RISING_SQ_SHIFT,
	PROTOCOL_VERSION,
	STATE_TICK_HEADER_BYTES,
	STATE_TICK_PLAYER_BYTES,
	TICK_DT,
	VEHICLE_STATE,
	decodeMinigameRisingSquare,
	decodeStateTickBinary,
	writeStateTickHeader,
	writeStateTickPlayer
} from '../shared/protocol.js';

const SPEEDPAD_PLACEMENTS = generateSpeedpadPlacements(undefined, DEFAULT_SPEEDPAD_COUNT, SEED_SPEEDPAD_PLACEMENT);

function test13SquaresAndGeometryIntegrity(): void {
	assert.equal(GRID_SQUARES.length, TOTAL_GRID_SQUARES, 'Expected 16 grid squares (12 outer + 4 inner)');
	assert.equal(TOTAL_GRID_SQUARES, 16);
	assert.equal(OUTER_SQUARE_COUNT, 12);
	assert.equal(CENTER_SQUARE_INDEX, 12);
	assert.equal(ALL_SQUARES_POWERED_MASK, 0xffff);
	for (const innerSq of INNER_SQUARE_INDICES) {
		const bldgs = BUILDING_FOOTPRINTS.filter((b) => b.squareIndex === innerSq);
		assert.ok(bldgs.length >= 6, `Inner square ${innerSq} must contain buildings (got ${bldgs.length})`);
	}

	// Verify full 1000x1000 coverage without overlaps across grid cells (1..199)
	const seenCounts = new Uint8Array(GRID_SIZE * GRID_SIZE);
	for (let gz = 1; gz < GRID_SIZE; gz++) {
		for (let gx = 1; gx < GRID_SIZE; gx++) {
			const sq = getSquareIndexForGrid(gx, gz);
			assert.ok(sq >= 0 && sq < TOTAL_GRID_SQUARES, `Cell (${gx},${gz}) out of square range: ${sq}`);
			seenCounts[gz * GRID_SIZE + gx]++;
		}
	}
	for (let gz = 1; gz < GRID_SIZE; gz++) {
		for (let gx = 1; gx < GRID_SIZE; gx++) {
			assert.equal(seenCounts[gz * GRID_SIZE + gx], 1, `Cell (${gx},${gz}) did not map uniquely to 1 square`);
		}
	}

	// Verify short non-jumpable walls stay strictly inside their squares and never overlap buildings, collectors, charges, spawns, or spires
	const shortWalls = generateShortWallCells(BUILDING_FOOTPRINTS);
	assert.ok(shortWalls.length > 100, `Expected substantial procedural short wall network, got ${shortWalls.length}`);

	const chargeSet = new Set<number>(OBSTACLE_PLACEMENTS.map((o) => o.gz * GRID_SIZE + o.gx));
	const spawnSpireSet = new Set<number>();
	for (const sqLayout of OUTER_SQUARE_LAYOUTS) {
		for (const sp of sqLayout.spawns) spawnSpireSet.add(sp.gz * GRID_SIZE + sp.gx);
		for (const ob of sqLayout.spires) spawnSpireSet.add(ob.gz * GRID_SIZE + ob.gx);
	}

	for (const c of shortWalls) {
		assert.ok(c.squareIndex >= 0 && c.squareIndex < OUTER_SQUARE_COUNT, `Short wall in invalid square ${c.squareIndex}`);
		const sq = GRID_SQUARES[c.squareIndex];
		assert.ok(
			c.worldX >= sq.minX + 2.4 &&
				c.worldX <= sq.maxX - 2.4 &&
				c.worldZ >= sq.minZ + 2.4 &&
				c.worldZ <= sq.maxZ - 2.4,
			`Short wall cell (${c.gx},${c.gz}) world (${c.worldX},${c.worldZ}) protrudes outside Square ${c.squareIndex}`
		);
		for (const b of BUILDING_FOOTPRINTS) {
			assert.ok(
				!isPointInsideBuilding(b, c.worldX, c.worldZ, 0.1),
				`Short wall cell (${c.gx},${c.gz}) overlaps building at (${b.minX}..${b.maxX}, ${b.minZ}..${b.maxZ})`
			);
		}
		const distCollector = Math.hypot(c.worldX - sq.centerX, c.worldZ - sq.centerZ);
		assert.ok(
			distCollector >= POWER_COLLECTOR_RADIUS_WORLD + 2.4,
			`Short wall cell (${c.gx},${c.gz}) overlaps Square ${c.squareIndex} Power Collector (dist=${distCollector.toFixed(1)})`
		);
		assert.ok(!chargeSet.has(c.gz * GRID_SIZE + c.gx), `Short wall overlaps magnetic charge at (${c.gx},${c.gz})`);
		assert.ok(!spawnSpireSet.has(c.gz * GRID_SIZE + c.gx), `Short wall overlaps mini-game spawn/spire at (${c.gx},${c.gz})`);
	}

	// Verify no short wall runs parallel flush along the base of any building (2+ consecutive cells hugging same side)
	const shortWallMap = new Map<number, (typeof shortWalls)[number]>();
	for (const c of shortWalls) shortWallMap.set(c.gz * GRID_SIZE + c.gx, c);
	const hasBldgAtWorld = (wx: number, wz: number): boolean =>
		BUILDING_FOOTPRINTS.some((b) => isPointInsideBuilding(b, wx, wz, 0.25));
	for (const c of shortWalls) {
		const eastNb = shortWallMap.get(c.gz * GRID_SIZE + (c.gx + 1));
		if (eastNb && eastNb.squareIndex === c.squareIndex) {
			assert.ok(
				!(hasBldgAtWorld(c.worldX, c.worldZ - 5) && hasBldgAtWorld(eastNb.worldX, eastNb.worldZ - 5)),
				`Short wall runs flush along North building base at (${c.gx},${c.gz})-(${eastNb.gx},${eastNb.gz}) in Square ${c.squareIndex}`
			);
			assert.ok(
				!(hasBldgAtWorld(c.worldX, c.worldZ + 5) && hasBldgAtWorld(eastNb.worldX, eastNb.worldZ + 5)),
				`Short wall runs flush along South building base at (${c.gx},${c.gz})-(${eastNb.gx},${eastNb.gz}) in Square ${c.squareIndex}`
			);
		}
		const southNb = shortWallMap.get((c.gz + 1) * GRID_SIZE + c.gx);
		if (southNb && southNb.squareIndex === c.squareIndex) {
			assert.ok(
				!(hasBldgAtWorld(c.worldX - 5, c.worldZ) && hasBldgAtWorld(southNb.worldX - 5, southNb.worldZ)),
				`Short wall runs flush along West building base at (${c.gx},${c.gz})-(${southNb.gx},${southNb.gz}) in Square ${c.squareIndex}`
			);
			assert.ok(
				!(hasBldgAtWorld(c.worldX + 5, c.worldZ) && hasBldgAtWorld(southNb.worldX + 5, southNb.worldZ)),
				`Short wall runs flush along East building base at (${c.gx},${c.gz})-(${southNb.gx},${southNb.gz}) in Square ${c.squareIndex}`
			);
		}
	}

	// Verify all 4 colored center spire quadrants sit strictly inside the Reactor forcefield square (±87.5m)
	assert.equal(RESTORE_SPIRE_QUADRANT_BOUNDS.length, 4);
	for (let q = 0; q < 4; q++) {
		const b = RESTORE_SPIRE_QUADRANT_BOUNDS[q];
		let validCount = 0;
		for (let gz = b.minGZ; gz <= b.maxGZ; gz++) {
			for (let gx = b.minGX; gx <= b.maxGX; gx++) {
				if (!isValidRestoreSpireCell(gx, gz, q)) continue;
				validCount++;
				const wx = gridToWorld(gx);
				const wz = gridToWorld(gz);
				assert.ok(
					Math.abs(wx) < REACTOR_FORCEFIELD_HALF_SIZE && Math.abs(wz) < REACTOR_FORCEFIELD_HALF_SIZE,
					`Quadrant ${b.name} cell (${gx},${gz}) must lie strictly inside forcefield ±${REACTOR_FORCEFIELD_HALF_SIZE}m`
				);
				assert.ok(isInnerSquareIndex(getSquareIndexForWorld(wx, wz)));
			}
		}
		assert.ok(validCount >= 100, `Quadrant ${b.name} must have plenty of valid random spire intersections (got ${validCount})`);
	}

	const speedpadArena = new GridArena();
	speedpadArena.rasterizeSpeedpads(SPEEDPAD_PLACEMENTS);

	// Verify West & East outer perimeter boulevards are strictly 3 lanes ([1,2,3] and [197,198,199], NOT 4 lanes)
	for (const edgeCol of [1, 2, 3, 197, 198, 199]) {
		for (let gz = 0; gz < GRID_SIZE; gz++) {
			assert.ok(
				(speedpadArena.getFlags(edgeCol, gz) & SPEEDPAD_Z_BIT) !== 0,
				`W/E 3-lane outer boulevard missing Z-speedpad at (${edgeCol},${gz})`
			);
		}
	}
	assert.equal(
		speedpadArena.getFlags(4, 100) & SPEEDPAD_Z_BIT,
		0,
		'West outer boulevard must be 3 lanes (gx=4 must not be a continuous N-S boulevard lane)'
	);
	assert.equal(
		speedpadArena.getFlags(196, 100) & SPEEDPAD_Z_BIT,
		0,
		'East outer boulevard must be 3 lanes (gx=196 must not be a continuous N-S boulevard lane)'
	);

	// Verify every sector square (0..12) has an exact 3-intersection (15-unit) gap between bordering speedpad edge lanes and buildings
	const mainPadCols = [1, 2, 3, 50, 51, 52, 99, 100, 101, 148, 149, 150, 197, 198, 199];
	const mainPadRows = [0, 1, 2, 50, 51, 52, 99, 100, 101, 148, 149, 150, 198, 199, 200];
	const worldToG = (w: number): number => Math.round(w / GRID_SPACING + 100);
	for (let sq = 0; sq < TOTAL_GRID_SQUARES; sq++) {
		const sqBldgs = BUILDING_FOOTPRINTS.filter((b) => b.squareIndex === sq);
		assert.ok(sqBldgs.length > 0, `Expected buildings in Square ${sq}`);
		const minGX = Math.min(...sqBldgs.map((b) => worldToG(b.minX)));
		const maxGX = Math.max(...sqBldgs.map((b) => worldToG(b.maxX)));
		const minGZ = Math.min(...sqBldgs.map((b) => worldToG(b.minZ)));
		const maxGZ = Math.max(...sqBldgs.map((b) => worldToG(b.maxZ)));
		const padL = Math.max(...mainPadCols.filter((c) => c < minGX));
		const padR = Math.min(...mainPadCols.filter((c) => c > maxGX));
		const padT = Math.max(...mainPadRows.filter((r) => r < minGZ));
		const padB = Math.min(...mainPadRows.filter((r) => r > maxGZ));
		assert.equal(minGX - padL, 3, `Square ${sq} West building-to-speedpad gap must be 3 intersections`);
		assert.equal(padR - maxGX, 3, `Square ${sq} East building-to-speedpad gap must be 3 intersections`);
		assert.equal(minGZ - padT, 3, `Square ${sq} North building-to-speedpad gap must be 3 intersections`);
		assert.equal(padB - maxGZ, 3, `Square ${sq} South building-to-speedpad gap must be 3 intersections`);
	}

	// Verify all 4 sub-quadrant dividers are 3-lane ([50,51,52] and [148,149,150]) across their full spans
	for (const divLane of [50, 51, 52, 148, 149, 150]) {
		for (let gz = 0; gz < GRID_SIZE; gz++) {
			assert.ok(
				(speedpadArena.getFlags(divLane, gz) & SPEEDPAD_Z_BIT) !== 0,
				`N-S 3-lane divider missing Z-speedpad at (${divLane},${gz})`
			);
		}
		for (let gx = 1; gx <= GRID_SIZE - 2; gx++) {
			assert.ok(
				(speedpadArena.getFlags(gx, divLane) & SPEEDPAD_X_BIT) !== 0,
				`E-W 3-lane divider missing X-speedpad at (${gx},${divLane})`
			);
		}
	}

	// Verify 2-lane Center Reactor square ([81,82] & [118,119]) cleanly connects all four 3-lane Grand Ave inner ends
	for (let gx = 81; gx <= 119; gx++) {
		for (const gz of [81, 82, 118, 119]) {
			assert.ok(
				(speedpadArena.getFlags(gx, gz) & SPEEDPAD_X_BIT) !== 0,
				`Reactor 2-lane square missing X-speedpad at (${gx},${gz})`
			);
		}
	}
	for (let gz = 81; gz <= 119; gz++) {
		for (const gx of [81, 82, 118, 119]) {
			assert.ok(
				(speedpadArena.getFlags(gx, gz) & SPEEDPAD_Z_BIT) !== 0,
				`Reactor 2-lane square missing Z-speedpad at (${gx},${gz})`
			);
		}
	}
	// Verify single-lane hashtag (#) speedpads at gx/gz = 88 & 112 filling the entire Center Reactor square [81..119]
	for (let gx = 81; gx <= 119; gx++) {
		for (const gz of [88, 112]) {
			assert.ok(
				(speedpadArena.getFlags(gx, gz) & SPEEDPAD_X_BIT) !== 0,
				`Reactor hashtag (#) missing X-speedpad at (${gx},${gz})`
			);
		}
	}
	for (let gz = 81; gz <= 119; gz++) {
		for (const gx of [88, 112]) {
			assert.ok(
				(speedpadArena.getFlags(gx, gz) & SPEEDPAD_Z_BIT) !== 0,
				`Reactor hashtag (#) missing Z-speedpad at (${gx},${gz})`
			);
		}
	}
	// Verify corridor-reconstructed intersection tiles match canonical default masks bit-for-bit
	const defaultTiles = generateSpeedpadIntersectionTiles(undefined, true);
	const rebuiltTiles = generateSpeedpadIntersectionTiles(SPEEDPAD_PLACEMENTS, true);
	assert.equal(
		rebuiltTiles.length,
		defaultTiles.length,
		`Intersection tile count mismatch: rebuilt=${rebuiltTiles.length}, default=${defaultTiles.length}`
	);
	for (let i = 0; i < defaultTiles.length; i++) {
		assert.deepEqual(rebuiltTiles[i], defaultTiles[i], `Intersection tile mismatch at index ${i}`);
	}

	console.log(`[PASS] 13-square partitioning, ${shortWalls.length} mitered short-wall cells, 3-lane dividers, 2-lane reactor square, and 4 Center Court white spires verified.`);
}

function testAll12MinigamePathsAndSpeedpads(): void {
	const shortWalls = generateShortWallCells(BUILDING_FOOTPRINTS);
	const baseArena = new GridArena();
	baseArena.rasterizeSpeedpads(SPEEDPAD_PLACEMENTS);
	baseArena.rasterizePowerTower();

	// Verify 4 inner-square Power Collectors sit cleanly in Center Court (no overlap with buildings, charges, or speedpads)
	assert.equal(POWER_COLLECTORS.length, POWER_COLLECTOR_COUNT);
	assert.equal(POWER_COLLECTOR_COUNT, 4);
	for (const col of POWER_COLLECTORS) {
		assert.equal(getSquareIndexForGrid(col.gx, col.gz), getInnerSquareIndexForRound(col.index), `Collector ${col.quadrant} must sit in its inner square`);
		for (const b of BUILDING_FOOTPRINTS) {
			assert.ok(
				!isPointInsideBuilding(b, col.worldX, col.worldZ, POWER_COLLECTOR_RADIUS_WORLD),
				`Collector ${col.quadrant} overlaps building`
			);
		}
		for (const o of OBSTACLE_PLACEMENTS) {
			const d = Math.hypot(o.worldX - col.worldX, o.worldZ - col.worldZ);
			assert.ok(d > POWER_COLLECTOR_RADIUS_WORLD + 2.5, `Collector ${col.quadrant} overlaps magnetic charge (d=${d.toFixed(1)})`);
		}
	}

	// Verify outer squares NO LONGER contain Power Collectors while inner squares DO
	const testColArena = new GridArena();
	testColArena.rasterizePowerCollectors(true);
	for (let s = 0; s < OUTER_SQUARE_COUNT; s++) {
		const sq = GRID_SQUARES[s];
		assert.equal(
			testColArena.getFlags(sq.centerGX, sq.centerGZ) & POWER_TOWER_BIT,
			0,
			`Outer square ${s} center must NOT have a Power Collector`
		);
	}
	for (const col of POWER_COLLECTORS) {
		assert.ok(
			(testColArena.getFlags(col.gx, col.gz) & POWER_TOWER_BIT) !== 0,
			`Inner square collector ${col.quadrant} (${col.gx},${col.gz}) must be rasterized`
		);
	}

	// Verify 4 quadrant mini-games: each raises its 3-square L-quadrant after collecting 3 spires into its inner collector
	assert.equal(PERIMETER_MINIGAMES.length, MINIGAME_ROUND_COUNT);
	assert.equal(MINIGAME_ROUND_COUNT, 4);
	assert.equal(SPIRES_PER_MINIGAME, 3);
	const expectedQuads: readonly { collectorIndex: number; targets: readonly [number, number, number]; spires: readonly [number, number, number] }[] = [
		{ collectorIndex: 0, targets: [1, 2, 3], spires: [1, 2, 3] },
		{ collectorIndex: 1, targets: [4, 5, 6], spires: [4, 5, 6] },
		{ collectorIndex: 2, targets: [7, 8, 9], spires: [7, 8, 9] },
		{ collectorIndex: 3, targets: [10, 11, 0], spires: [10, 11, 0] }
	];
	for (let r = 0; r < MINIGAME_ROUND_COUNT; r++) {
		const mg = PERIMETER_MINIGAMES[r];
		const exp = expectedQuads[r];
		assert.equal(mg.round, r);
		assert.equal(mg.collectorIndex, exp.collectorIndex);
		assert.equal(mg.countdownSec, MINIGAME_COUNTDOWN_SEC);
		assert.equal(mg.spawns.length, 4);
		assert.deepEqual([...mg.targetSquares], [...exp.targets]);
		assert.deepEqual([...mg.spireSquares], [...exp.spires]);
		for (let st = 0; st < SPIRES_PER_MINIGAME; st++) {
			assert.equal(mg.spiresByStage[st].length, 4);
			for (let slot = 0; slot < 4; slot++) {
				const ob = mg.spiresByStage[st][slot];
				assert.equal(getSquareIndexForGrid(ob.gx, ob.gz), exp.spires[st]);
			}
		}
	}

	// Verify all 12 outer squares' layouts, speedpad spire placement & BFS reachability
	for (let r = 0; r < OUTER_SQUARE_COUNT; r++) {
		const spec = OUTER_SQUARE_LAYOUTS[r];
		assert.equal(spec.squareIndex, r);
		assert.equal(spec.spawns.length, 4);
		assert.equal(spec.spires.length, 4);

		// Build arena matching the powered state when driving into Square r
		const arena = new GridArena();
		arena.rasterizeSpeedpads(SPEEDPAD_PLACEMENTS);
		arena.rasterizePowerTower();
		arena.rasterizePowerCollectors(true);
		for (let prev = 0; prev < r; prev++) {
			const poweredSq = (prev + 1) % OUTER_SQUARE_COUNT;
			arena.setSquareBuildingsActive(BUILDING_FOOTPRINTS, poweredSq, true);
			arena.rasterizeShortWalls(shortWalls, true, poweredSq);
		}

		const distances: number[] = [];
		for (let slot = 0; slot < 4; slot++) {
			const sp = spec.spawns[slot];
			const obj = spec.spires[slot];
			const spSq = getSquareIndexForGrid(sp.gx, sp.gz);
			const objSq = getSquareIndexForGrid(obj.gx, obj.gz);
			assert.equal(objSq, r, `Round ${r} slot ${slot} spire in square ${objSq}, expected ${r}`);
			if (r === 0) {
				assert.ok(isInnerSquareIndex(spSq), `Round 0 slot ${slot} spawn must be at Center Reactor`);
			} else {
				assert.equal(spSq, r - 1, `Round ${r} slot ${slot} spawn in square ${spSq}, expected ${r - 1}`);
			}

			// Objective spire must sit on a speedpad
			const objFlags = arena.getFlags(obj.gx, obj.gz);
			assert.ok(
				(objFlags & (SPEEDPAD_X_BIT | SPEEDPAD_Z_BIT)) !== 0,
				`Round ${r} slot ${slot} spire (${obj.gx},${obj.gz}) is not on a speedpad!`
			);

			// BFS ground reachability (avoiding buildings, short walls, power tower, and other 3 wrong-color spires)
			const wrongSpires = new Set<number>();
			for (let o = 0; o < 4; o++) {
				if (o !== slot) wrongSpires.add(spec.spires[o].gz * GRID_SIZE + spec.spires[o].gx);
			}
			const distArr = new Int32Array(GRID_SIZE * GRID_SIZE).fill(-1);
			const queue = new Int32Array(GRID_SIZE * GRID_SIZE);
			let qHead = 0;
			let qTail = 0;
			const startIdx = sp.gz * GRID_SIZE + sp.gx;
			const goalIdx = obj.gz * GRID_SIZE + obj.gx;
			distArr[startIdx] = 0;
			queue[qTail++] = startIdx;

			const dirs = [
				[0, -1],
				[1, 0],
				[0, 1],
				[-1, 0]
			];
			while (qHead < qTail) {
				const cur = queue[qHead++];
				if (cur === goalIdx) break;
				const cx = cur % GRID_SIZE;
				const cz = (cur / GRID_SIZE) | 0;
				const cd = distArr[cur];
				for (const [dx, dz] of dirs) {
					const nx = cx + dx;
					let nz = cz + dz;
					if (nx < 1 || nx >= GRID_SIZE) continue;
					if (nz < 0) nz = GRID_SIZE - 1;
					else if (nz >= GRID_SIZE) nz = 0;
					const nIdx = nz * GRID_SIZE + nx;
					if (distArr[nIdx] !== -1) continue;
					const f = arena.getFlags(nx, nz);
					if ((f & (OBSTACLE_TALL_BIT | SHORT_WALL_BIT | POWER_TOWER_BIT)) !== 0) continue;
					if (wrongSpires.has(nIdx)) continue;
					distArr[nIdx] = cd + 1;
					queue[qTail++] = nIdx;
				}
			}

			const pathDist = distArr[goalIdx];
			assert.ok(pathDist > 0, `Round ${r} (${spec.name}) slot ${slot}: NO path from (${sp.gx},${sp.gz}) to (${obj.gx},${obj.gz})!`);
			distances.push(pathDist);
		}
		const minD = Math.min(...distances);
		const maxD = Math.max(...distances);
		assert.ok(maxD <= minD * 2.2 + 12, `Round ${r} (${spec.name}) unbalanced distances: ${distances.join(', ')}`);
	}

	// Verify ZERO speedpad dead-ends into buildings, short walls, or Power Collectors across the entire 201x201 arena
	const fullArena = new GridArena();
	fullArena.enableCylindricalWrap();
	fullArena.rasterizeBuildings(BUILDING_FOOTPRINTS);
	fullArena.rasterizeShortWalls(shortWalls, true);
	fullArena.rasterizePowerCollectors(true);
	fullArena.rasterizePowerTower();
	fullArena.rasterizeSpeedpads(SPEEDPAD_PLACEMENTS);

	// A sculpture stands in the middle of every outer square, with room to drive around it, and comes and goes with the square
	for (const sq of GRID_SQUARES.filter((s) => s.isOuter)) {
		const ringIsFree = (arena: GridArena, r: number, free: boolean): boolean => {
			for (let d = -r; d <= r; d++) {
				for (const [dx, dz] of [[d, -r], [d, r], [-r, d], [r, d]]) {
					if ((arena.evaluateCollision(sq.centerGX + dx, sq.centerGZ + dz, false) === 'None') !== free) return false;
				}
			}
			return true;
		};
		assert.ok(ringIsFree(fullArena, 0, false) && ringIsFree(fullArena, 1, false), `The centerpiece of square ${sq.index} must be solid`);
		assert.ok(ringIsFree(fullArena, 2, true) && ringIsFree(fullArena, 3, true), `There must be room around the centerpiece of square ${sq.index}`);
		const arena = new GridArena();
		arena.setSquareBuildingsActive(BUILDING_FOOTPRINTS, sq.index, true);
		assert.ok(ringIsFree(arena, 1, false), 'It must rise with its square');
		arena.setSquareBuildingsActive(BUILDING_FOOTPRINTS, sq.index, false);
		assert.ok(ringIsFree(arena, 1, true) && ringIsFree(arena, 0, true), 'It must be gone with its square');
	}
	const isSolid = (gx: number, gz: number): boolean => {
		if (gx <= 0 || gx >= GRID_SIZE - 1 || gz < 0 || gz >= GRID_SIZE) return true;
		return (fullArena.getFlags(gx, gz) & (OBSTACLE_TALL_BIT | SHORT_WALL_BIT | POWER_TOWER_BIT)) !== 0;
	};
	for (let gz = 1; gz < GRID_SIZE - 1; gz++) {
		for (let gx = 1; gx < GRID_SIZE - 1; gx++) {
			const f = fullArena.getFlags(gx, gz);
			const hx = (f & SPEEDPAD_X_BIT) !== 0;
			const hz = (f & SPEEDPAD_Z_BIT) !== 0;
			if (hx && !hz) {
				for (const dx of [-1, 1]) {
					if ((fullArena.getFlags(gx + dx, gz) & SPEEDPAD_X_BIT) === 0) {
						for (let d = 1; d <= 4; d++) {
							assert.ok(
								!isSolid(gx + dx * d, gz),
								`X-speedpad dead-ends at (${gx},${gz}) facing obstacle at (${gx + dx * d},${gz}) without a perpendicular joining speedpad!`
							);
						}
					}
				}
			}
			if (hz && !hx) {
				for (const dz of [-1, 1]) {
					if ((fullArena.getFlags(gx, gz + dz) & SPEEDPAD_Z_BIT) === 0) {
						for (let d = 1; d <= 4; d++) {
							assert.ok(
								!isSolid(gx, gz + dz * d),
								`Z-speedpad dead-ends at (${gx},${gz}) facing obstacle at (${gx},${gz + dz * d}) without a perpendicular joining speedpad!`
							);
						}
					}
				}
			}
		}
	}

	// Verify at least 2 independent (vertex-disjoint) speedpad-only paths directly connect every consecutive
	// clockwise sector square SQ s -> SQ (s+1)%12 without leaving SQ s U SQ (s+1) or using outer perimeter seams
	for (let s = 0; s < OUTER_SQUARE_COUNT; s++) {
		const next = (s + 1) % OUTER_SQUARE_COUNT;
		const sqA = GRID_SQUARES[s];
		const sqB = GRID_SQUARES[next];
		const inPairInterior = (gx: number, gz: number): boolean => {
			if (gx <= 4 || gx >= GRID_SIZE - 5 || gz <= 2 || gz >= GRID_SIZE - 3) return false;
			const inA = gx >= sqA.minGX - 1 && gx <= sqA.maxGX + 1 && gz >= sqA.minGZ - 1 && gz <= sqA.maxGZ + 1;
			const inB = gx >= sqB.minGX - 1 && gx <= sqB.maxGX + 1 && gz >= sqB.minGZ - 1 && gz <= sqB.maxGZ + 1;
			if (!inA && !inB) return false;
			if (isSolid(gx, gz)) return false;
			return (fullArena.getFlags(gx, gz) & (SPEEDPAD_X_BIT | SPEEDPAD_Z_BIT)) !== 0;
		};

		// Also verify >= 2 direct interior speedpad lanes crossing the shared border between SQ s and SQ (s+1)%12
		let directCrossings = 0;
		if (sqB.col !== sqA.col) {
			const bx = sqB.col > sqA.col ? sqA.maxGX : sqA.minGX;
			for (let gz = sqA.minGZ + 5; gz <= sqA.maxGZ - 5; gz++) {
				if (
					!isSolid(bx - 1, gz) &&
					!isSolid(bx, gz) &&
					!isSolid(bx + 1, gz) &&
					(fullArena.getFlags(bx - 1, gz) & SPEEDPAD_X_BIT) !== 0 &&
					(fullArena.getFlags(bx, gz) & SPEEDPAD_X_BIT) !== 0 &&
					(fullArena.getFlags(bx + 1, gz) & SPEEDPAD_X_BIT) !== 0
				) {
					directCrossings++;
				}
			}
		} else {
			const bz = sqB.row > sqA.row ? sqA.maxGZ : sqA.minGZ;
			for (let gx = sqA.minGX + 5; gx <= sqA.maxGX - 5; gx++) {
				if (
					!isSolid(gx, bz - 1) &&
					!isSolid(gx, bz) &&
					!isSolid(gx, bz + 1) &&
					(fullArena.getFlags(gx, bz - 1) & SPEEDPAD_Z_BIT) !== 0 &&
					(fullArena.getFlags(gx, bz) & SPEEDPAD_Z_BIT) !== 0 &&
					(fullArena.getFlags(gx, bz + 1) & SPEEDPAD_Z_BIT) !== 0
				) {
					directCrossings++;
				}
			}
		}
		assert.ok(
			directCrossings >= 2,
			`SQ ${s} -> SQ ${next} must have at least 2 direct interior speedpad border crossings, got ${directCrossings}`
		);

		// Node-splitting max-flow for vertex-disjoint speedpad-only paths between spire interiors of SQ s and SQ next
		const N = GRID_SIZE * GRID_SIZE;
		const S = 2 * N;
		const T = 2 * N + 1;
		const adj = new Map<number, { to: number; rev: number; cap: number }[]>();
		const addEdge = (u: number, v: number, cap: number): void => {
			let ul = adj.get(u);
			if (!ul) {
				ul = [];
				adj.set(u, ul);
			}
			let vl = adj.get(v);
			if (!vl) {
				vl = [];
				adj.set(v, vl);
			}
			ul.push({ to: v, rev: vl.length, cap });
			vl.push({ to: u, rev: ul.length - 1, cap: 0 });
		};
		for (let gz = 3; gz < GRID_SIZE - 3; gz++) {
			for (let gx = 5; gx < GRID_SIZE - 5; gx++) {
				if (!inPairInterior(gx, gz)) continue;
				const u = gz * GRID_SIZE + gx;
				const fu = fullArena.getFlags(gx, gz);
				addEdge(2 * u, 2 * u + 1, 1);
				for (const [dx, dz, bit] of [
					[1, 0, SPEEDPAD_X_BIT],
					[-1, 0, SPEEDPAD_X_BIT],
					[0, 1, SPEEDPAD_Z_BIT],
					[0, -1, SPEEDPAD_Z_BIT]
				] as const) {
					if ((fu & bit) === 0) continue;
					const nx = gx + dx;
					const nz = gz + dz;
					if (!inPairInterior(nx, nz)) continue;
					if ((fullArena.getFlags(nx, nz) & bit) === 0) continue;
					addEdge(2 * u + 1, 2 * (nz * GRID_SIZE + nx), 1);
				}
			}
		}
		for (const sp of OUTER_SQUARE_LAYOUTS[s].spires) {
			if (inPairInterior(sp.gx, sp.gz)) addEdge(S, 2 * (sp.gz * GRID_SIZE + sp.gx), 1);
		}
		for (const sp of OUTER_SQUARE_LAYOUTS[next].spires) {
			if (inPairInterior(sp.gx, sp.gz)) addEdge(2 * (sp.gz * GRID_SIZE + sp.gx) + 1, T, 1);
		}
		let flow = 0;
		while (flow < 2) {
			const parent = new Map<number, { from: number; edgeIdx: number } | null>();
			const q = [S];
			parent.set(S, null);
			let qh = 0;
			while (qh < q.length && !parent.has(T)) {
				const cur = q[qh++];
				const edges = adj.get(cur);
				if (!edges) continue;
				for (let i = 0; i < edges.length; i++) {
					const e = edges[i];
					if (e.cap > 0 && !parent.has(e.to)) {
						parent.set(e.to, { from: cur, edgeIdx: i });
						q.push(e.to);
					}
				}
			}
			if (!parent.has(T)) break;
			let cur = T;
			while (cur !== S) {
				const p = parent.get(cur)!;
				const e = adj.get(p.from)![p.edgeIdx];
				e.cap -= 1;
				adj.get(cur)![e.rev].cap += 1;
				cur = p.from;
			}
			flow++;
		}
		assert.ok(
			flow >= 2,
			`SQ ${s} (${OUTER_SQUARE_LAYOUTS[s].name}) -> SQ ${next} (${OUTER_SQUARE_LAYOUTS[next].name}) must allow >= 2 simultaneous vehicles completely on speedpads, got ${flow}`
		);
	}

	console.log('[PASS] All 4 perimeter mini-games (3 spires each at X-3) & 12 outer square layouts verified: zero speedpad dead-ends, speedpad spire placement, BFS reachability & balanced distances.');
}

function testPrizesCollisionsAndBinaryProtocol(): void {
	// 1. Doubled lowest-N prize table (argument is remainingUnclaimedBeforeClaim)
	assert.deepEqual([1].map((rem) => computeMinigamePrizePoints(rem)), [5000]);
	assert.deepEqual([2, 1].map((rem) => computeMinigamePrizePoints(rem)), [10000, 5000]);
	assert.deepEqual([3, 2, 1].map((rem) => computeMinigamePrizePoints(rem)), [15000, 10000, 5000]);
	assert.deepEqual([4, 3, 2, 1].map((rem) => computeMinigamePrizePoints(rem)), [20000, 15000, 10000, 5000]);

	// 2. Live session park-in-place launch (3..2..1..GO!), opening turn queue, 3-spire progression (no park on 1 & 2, park + prize on 3), wrong-color spire crash, short-wall crash, countdown expiry, unlimited respawn, and Center Spires no-spawn launch
	const session = new GameSession('test_perimeter_rules', PUBLIC_SESSION_RULES, false);
	const p1 = session.addPlayer(null, 'P1', AVAILABLE_COLORS[0], 'PROTOTYPE', 'STANDARD', 'c1', 'manual', 0, '127.0.0.1', false)!;
	const p2 = session.addPlayer(null, 'P2', AVAILABLE_COLORS[1], 'PROTOTYPE', 'STANDARD', 'c2', 'manual', 0, '127.0.0.1', false)!;

	// Park players in-place at explicit safe open cells before starting Round 1 (spireSquares=[0,1,2], targets=[3,4,5])
	const r1Spawn0 = PERIMETER_MINIGAMES[1].spawns[0];
	const r1Spawn1 = PERIMETER_MINIGAMES[1].spawns[1];
	p1.parkAt(session.arena, r1Spawn0.worldX, r1Spawn0.worldZ, r1Spawn0.dir as CARDINAL_DIR);
	p2.parkAt(session.arena, r1Spawn1.worldX, r1Spawn1.worldZ, r1Spawn1.dir as CARDINAL_DIR);
	const p1StartGX = p1.gridState.gx;
	const p1StartGZ = p1.gridState.gz;
	const p1StartDir = p1.gridState.cardinalDir;

	session.startMinigameRound(1);
	assert.equal(session.reactorPhase, REACTOR_PHASE.MINIGAME_INTRO_CINEMATIC);
	assert.equal(session.minigameRound, 1);
	assert.equal(p1.state, VEHICLE_STATE.DRIVING, 'Round start must park vehicle in solid DRIVING state (no materialization)');
	assert.equal(p1.gridState.speed, 0, 'Parked vehicle speed must be 0 during intro cinematic');
	assert.equal(p1.gridState.gx, p1StartGX, 'Safe player must stay parked in-place (X)');
	assert.equal(p1.gridState.gz, p1StartGZ, 'Safe player must stay parked in-place (Z)');
	assert.equal(p1.gridState.cardinalDir, p1StartDir, 'Parked player must keep heading');

	// Advance through intro cinematic into MINIGAME_ACTIVE 3..2..1 countdown hold
	for (let t = 0; t < 400 && (session.reactorPhase as REACTOR_PHASE) !== REACTOR_PHASE.MINIGAME_ACTIVE; t++) {
		session.stepHeadlessTick(TICK_DT);
	}
	assert.equal(session.reactorPhase, REACTOR_PHASE.MINIGAME_ACTIVE);
	assert.equal(session.minigameRaceStarted, false, 'Race must hold parked during 3..2..1 countdown');
	assert.equal(p1.state, VEHICLE_STATE.DRIVING, 'Vehicle must stay parked in DRIVING state (no materialization)');
	assert.equal(p1.gridState.speed, 0, 'Parked vehicle speed must remain 0 during 3..2..1 countdown');
	assert.ok(session.minigameTimerSec > 2.5 && session.minigameTimerSec <= 3.01, `Expected ~3.0s park countdown, got ${session.minigameTimerSec}`);

	// Verify Space skipMaterialize / jump / respawn are rejected while parked in 3..2..1 countdown,
	// while queueing a turn during 3..2..1 applies cleanly at the parked cell on GO!
	session.handleInput(p1.playerId, { skipMaterialize: true, jump: true });
	session.handleRespawn(p1.playerId);
	assert.equal(session.minigameRaceStarted, false, 'Space must not bypass 3..2..1 launch hold');
	assert.equal(p1.state, VEHICLE_STATE.DRIVING, 'Respawn must be blocked while parked in 3..2..1 countdown');
	session.handleInput(p1.playerId, { turnDir: 1 });

	// Wait for 3.0s synchronized launch (~90 ticks at 30 Hz)
	let launchEvents: ReturnType<typeof session.stepHeadlessTick> = [];
	for (let t = 0; t < 200 && !session.minigameRaceStarted; t++) {
		launchEvents = session.stepHeadlessTick(TICK_DT);
	}
	assert.equal(session.minigameRaceStarted, true, 'Race must launch after 3..2..1 countdown');
	assert.equal(p1.state, VEHICLE_STATE.DRIVING);
	assert.ok(p1.gridState.speed > 0, 'Vehicle must accelerate immediately on GO!');
	const expectedTurnedDir = ((p1StartDir + 1) % 4) as CARDINAL_DIR;
	assert.equal(p1.gridState.cardinalDir, expectedTurnedDir, 'Queued turn during 3..2..1 must apply immediately on GO!');
	assert.ok(
		launchEvents.some((ev) => ev.playerId === p1.playerId && ev.turnDir === 1 && ev.newCardinalDir === expectedTurnedDir),
		'Launch turn must emit authoritative turn event for zero-drift client sync'
	);

	// Verify wrong-color mini-game spire causes ColorMismatch crash on ground AND air
	const p2Spire = session.getMinigameSpireForPlayer(p2.playerId)!;
	assert.ok(p2Spire, 'Expected active mini-game spire for P2');
	assert.ok((session.arena.getFlags(p2Spire.gx, p2Spire.gz) & MINIGAME_SPIRE_OWNER_MASK) !== 0);

	session.arena.clearVehicleTrails(p1.playerId);
	p1.spawnAt(session.arena, gridToWorld(p2Spire.gx), gridToWorld(p2Spire.gz - 1), CARDINAL_DIR.DOWN);
	p1.beginDriving(session.arena);
	p1.gridState.airborne = true;
	p1.gridState.jumpStep = 1;
	p1.gridState.jumpLaunchDist = p1.gridState.odometer;
	p1.gridState.speed = 20;
	const airWrongEv = p1.gridState.step(session.arena, 0.25).find((e) => e.collided);
	assert.equal(airWrongEv?.collisionReason, 'ColorMismatch', 'Jumping into wrong-color mini-game spire must crash as ColorMismatch');

	// Verify short non-jumpable wall crashes even when airborne
	const shortWalls = generateShortWallCells(BUILDING_FOOTPRINTS);
	const wallInSq1 = shortWalls.find((w) => w.squareIndex === 1)!;
	session.arena.rasterizeShortWalls(shortWalls, true, 1);
	assert.ok((session.arena.getFlags(wallInSq1.gx, wallInSq1.gz) & SHORT_WALL_BIT) !== 0);
	session.arena.clearVehicleTrails(p1.playerId);
	p1.spawnAt(session.arena, gridToWorld(wallInSq1.gx), gridToWorld(wallInSq1.gz - 1), CARDINAL_DIR.DOWN);
	p1.beginDriving(session.arena);
	p1.gridState.airborne = true;
	p1.gridState.jumpStep = 1;
	p1.gridState.jumpLaunchDist = p1.gridState.odometer;
	p1.gridState.speed = 20;
	const shortWallEv = p1.gridState.step(session.arena, 0.25).find((e) => e.collided);
	assert.equal(shortWallEv?.collisionReason, 'Wall', 'Jumping into short wall must crash as Wall (non-jumpable)');

	// Verify unlimited respawn returns player to current stage's assigned spawn
	p1.state = VEHICLE_STATE.DEREZ;
	p1.derezTime = 1.0;
	session.handleRespawn(p1.playerId);
	assert.equal(p1.state, VEHICLE_STATE.MATERIALIZING);
	const expectedSpawn = PERIMETER_MINIGAMES[1].spawns[p1.minigameSlot];
	assert.equal(p1.gridState.gx, expectedSpawn.gx);
	assert.equal(p1.gridState.gz, expectedSpawn.gz);

	// Verify 3-spire independent progression for P2 in Round 1 (SE: spires in [4,5,6], SE inner collector 1 -> restores inner SE sq 13):
	// Spire 1 -> Stage 1 (no park, 0 pts), Spire 2 -> Stage 2 (no park, 0 pts), Spire 3 -> Claimed (parked + 10,000 pts)
	const p2ScoreInit = p2.score;
	const p2Stage0 = session.getMinigameSpireForPlayer(p2.playerId)!;
	assert.equal(p2Stage0.stage, 0);
	assert.equal(getSquareIndexForGrid(p2Stage0.gx, p2Stage0.gz), 4);
	(session as any).tryClaimMinigameSpire(p2, p2Stage0.gx, p2Stage0.gz);
	assert.equal(p2.finishedMinigame, false, 'Spire 1 must NOT park player');
	assert.equal(p2.score, p2ScoreInit, 'Spire 1 must award 0 points');
	assert.equal(session.reactorPhase, REACTOR_PHASE.MINIGAME_ACTIVE, 'Spire 1 must NOT trigger a cinematic');
	const p2Stage1 = session.getMinigameSpireForPlayer(p2.playerId)!;
	assert.equal(p2Stage1.stage, 1);
	assert.equal(getSquareIndexForGrid(p2Stage1.gx, p2Stage1.gz), 5);
	assert.ok((session.arena.getFlags(p2Stage1.gx, p2Stage1.gz) & MINIGAME_SPIRE_OWNER_MASK) !== 0, 'Stage 1 spire must immediately rasterize');

	(session as any).tryClaimMinigameSpire(p2, p2Stage1.gx, p2Stage1.gz);
	assert.equal(p2.finishedMinigame, false, 'Spire 2 must NOT park player');
	assert.equal(p2.score, p2ScoreInit, 'Spire 2 must award 0 points');
	const p2Stage2 = session.getMinigameSpireForPlayer(p2.playerId)!;
	assert.equal(p2Stage2.stage, 2);
	assert.equal(getSquareIndexForGrid(p2Stage2.gx, p2Stage2.gz), 6);
	assert.ok((session.arena.getFlags(p2Stage2.gx, p2Stage2.gz) & MINIGAME_SPIRE_OWNER_MASK) !== 0, 'Stage 2 spire must immediately rasterize');

	(session as any).tryClaimMinigameSpire(p2, p2Stage2.gx, p2Stage2.gz);
	assert.equal(p2.finishedMinigame, true, 'Spire 3 must park player');
	assert.equal(p2.gridState.speed, 0, 'Parked Spire 3 finisher must have speed 0');
	assert.equal(p2.score - p2ScoreInit, 10000, '1st of 2 racers claiming Spire 3 must earn doubled 10,000 pts');
	assert.equal(session.getMinigameSpireForPlayer(p2.playerId), null);

	// Verify countdown expiry awards 0 points to unfinished P1 and triggers MINIGAME_OUTRO_POWERUP restoring inner SE square (13)
	const p1ScoreBefore = p1.score;
	const p2ScoreBefore = p2.score;
	session.minigameTimerSec = 0.01;
	session.stepHeadlessTick(TICK_DT);
	assert.equal(session.reactorPhase, REACTOR_PHASE.MINIGAME_OUTRO_POWERUP);
	assert.equal(session.minigameRisingSquare, getInnerSquareIndexForRound(1), 'Inner SE square (13) should be minigameRisingSquare');
	assert.ok((session.poweredSquaresMask & (1 << getInnerSquareIndexForRound(1))) !== 0, 'Inner SE square (13) must power up on Round 1 finish');
	assert.equal(p1.score, p1ScoreBefore, 'Unfinished player must earn 0 points on countdown expiry');
	assert.equal(p2.score, p2ScoreBefore, 'Finished player score must remain unchanged on countdown expiry');

	// Verify Round 1 outro -> Worm Round 2 (SW inner quadrant), and Round 3 outro -> RESTORE_CHARGES_CINEMATIC
	session.collapseElapsedSec = 9.99;
	session.stepHeadlessTick(TICK_DT);
	assert.equal(session.reactorPhase, REACTOR_PHASE.WORM_ROUND_ACTIVE, 'Round 1 outro must advance to Worm Round 2');
	assert.equal(session.minigameRound, 2);
	assert.equal(session.worms.length, getCreatureSpireCount(2, 2), 'The Hunters and Jellyfish of 2 active players must hold 8 white spires');
	assert.equal(session.creatures.length, 8, '2 active players must get 4 Hunters and 4 Jellyfish in the SW quadrant (round 3)');

	// Verify Final Round (round 3) outro -> RESTORE_CHARGES_CINEMATIC keeping safe vehicles parked in place
	const sq11Spawn = OUTER_SQUARE_LAYOUTS[11].spawns[0];
	p1.parkAt(session.arena, sq11Spawn.worldX, sq11Spawn.worldZ, sq11Spawn.dir as CARDINAL_DIR);
	p2.state = VEHICLE_STATE.DEREZ;
	session.reactorPhase = REACTOR_PHASE.MINIGAME_OUTRO_POWERUP;
	session.minigameRound = MINIGAME_ROUND_COUNT - 1;
	session.collapseElapsedSec = 9.99;
	session.stepHeadlessTick(TICK_DT);
	assert.equal(session.reactorPhase, REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC, 'Final Round 3 outro must enter RESTORE_CHARGES_CINEMATIC');
	assert.equal(session.minigameTimerSec, RESTORE_KEYS_COUNTDOWN_DURATION, 'Restore countdown must initialize to 60.0s');
	assert.equal(p1.gridState.gx, sq11Spawn.gx, 'Safe player must stay in place entering restore cinematic (X)');
	assert.equal(p1.gridState.gz, sq11Spawn.gz, 'Safe player must stay in place entering restore cinematic (Z)');
	assert.equal(p1.gridState.speed, 0, 'Safe player must remain parked during RESTORE_CHARGES_CINEMATIC');
	assert.equal(session.restoreSpires.length, 8, 'Expected 4 colored center spires per active player (2 * 4 = 8)');

	// Verify 1 spire per quadrant per player, all strictly inside forcefield and spaced >= RESTORE_SPIRE_MIN_SPACING_GRID apart
	for (const pid of [p1.playerId, p2.playerId]) {
		const mine = session.restoreSpires.filter((s) => s.ownerId === pid);
		assert.equal(mine.length, 4);
		assert.deepEqual(mine.map((s) => s.quadrant).sort(), [0, 1, 2, 3], 'Each player must have 1 spire per quadrant NW/NE/SW/SE');
		for (const sp of mine) {
			assert.ok(isValidRestoreSpireCell(sp.gx, sp.gz, sp.quadrant));
		}
	}
	for (let i = 0; i < session.restoreSpires.length; i++) {
		for (let j = i + 1; j < session.restoreSpires.length; j++) {
			const a = session.restoreSpires[i];
			const b = session.restoreSpires[j];
			const cheb = Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gz - b.gz));
			assert.ok(cheb >= RESTORE_SPIRE_MIN_SPACING_GRID, `Center spires too close (${cheb} < ${RESTORE_SPIRE_MIN_SPACING_GRID})`);
		}
	}

	// Advance through RESTORE_CHARGES_CINEMATIC -> RESTORE_SWITCHES_ACTIVE: vehicles unpark in place with 60.0s countdown
	for (let t = 0; t < 600 && (session.reactorPhase as REACTOR_PHASE) !== REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE; t++) {
		session.stepHeadlessTick(TICK_DT);
	}
	assert.equal(session.reactorPhase, REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE);
	assert.equal(session.minigameTimerSec, RESTORE_KEYS_COUNTDOWN_DURATION);
	assert.equal(p1.state, VEHICLE_STATE.DRIVING, 'Safe player must unpark directly into DRIVING on restore active start');
	assert.equal(p1.gridState.gx, sq11Spawn.gx, 'Safe player must NOT teleport when restore active starts (X)');
	assert.equal(p1.gridState.gz, sq11Spawn.gz, 'Safe player must NOT teleport when restore active starts (Z)');
	session.stepHeadlessTick(TICK_DT);
	assert.ok(p1.gridState.speed > 0 && p1.gridState.odometer > 0, 'Safe player must drive immediately when RESTORE_SWITCHES_ACTIVE begins');

	// Verify wrong-color center spire causes solid ColorMismatch crash (ground & air), while own-color spire awards 10,000 base pts with streak
	const p1Spires = session.restoreSpires.filter((s) => s.ownerId === p1.playerId);
	const p2Spires = session.restoreSpires.filter((s) => s.ownerId === p2.playerId);
	assert.equal(session.arena.evaluateCollision(p2Spires[0].gx, p2Spires[0].gz, false, 0, p1.playerId), 'ColorMismatch');
	assert.equal(session.arena.evaluateCollision(p2Spires[0].gx, p2Spires[0].gz, true, 0, p1.playerId), 'ColorMismatch');
	assert.equal(session.arena.evaluateCollision(p1Spires[0].gx, p1Spires[0].gz, false, 0, p1.playerId), 'None');

	const p1Key = session.switchKeys.find((k) => k.ownerId === p1.playerId)!;
	const p1Sw = RESTORE_SWITCH_PLACEMENTS[p1Key.armId];
	assert.equal(session.arena.hasSwitch(p1Sw.gx, p1Sw.gz), false, 'P1 restore key must be locked until all 4 center spires are collected');
	p1.pickupStreak = 0;
	p1.lastPickupTime = 0;
	const scoreBeforeSpire1 = p1.score;
	(session as any).tryCollectRestoreSpire(p1, p1Spires[0].gx, p1Spires[0].gz, 20); // 1x streak at 20 m/s = 1,000
	assert.equal(p1.score - scoreBeforeSpire1, CENTER_SPIRE_POINTS, '1st center spire at 20 m/s must award 1,000 pts');
	const scoreBeforeSpire2 = p1.score;
	(session as any).tryCollectRestoreSpire(p1, p1Spires[1].gx, p1Spires[1].gz, 20); // 2x streak at 20 m/s = 2,000
	assert.equal(p1.score - scoreBeforeSpire2, CENTER_SPIRE_POINTS * 2, '2nd center spire within 4s must award 2x streak (2,000 pts)');
	assert.equal(isRestoreKeyUnlocked(p1Key), false, 'Key must still be locked after 2/4 spires');
	(session as any).tryCollectRestoreSpire(p1, p1Spires[2].gx, p1Spires[2].gz, 20);
	assert.equal(isRestoreKeyUnlocked(p1Key), false, 'Key must still be locked after 3/4 spires');
	(session as any).tryCollectRestoreSpire(p1, p1Spires[3].gx, p1Spires[3].gz, 20);
	assert.equal(isRestoreKeyUnlocked(p1Key), true, 'Key must unlock after 4/4 center spires');
	assert.equal(session.arena.hasSwitch(p1Sw.gx, p1Sw.gz), true, 'Key bit must rasterize onto arena upon 4th center spire');
	assert.equal(p1.centerSpiresCaptured, 4);

	// 3. Binary protocol round-trip (44-byte header including switchKeys spiresMask bits 3..6 + finishedMinigame flag bit 0x2000)
	const buf = new ArrayBuffer(STATE_TICK_HEADER_BYTES + STATE_TICK_PLAYER_BYTES);
	const view = new DataView(buf);
	const syncState = session.getReactorSyncState();
	writeStateTickHeader(
		view,
		1,
		0,
		999,
		0,
		0,
		REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE,
		0,
		0.5,
		1.25,
		syncState.switchKeys,
		3,
		MINIGAME_FLAG_RACE_STARTED | (5 << MINIGAME_RISING_SQ_SHIFT),
		0x001f,
		18.75,
		[
			{ slot: 0, ownerId: 1, color: 0xff1a1a, claimed: true, stage: 3 },
			{ slot: 1, ownerId: 2, color: 0x00e5ff, claimed: false, stage: 2 },
			{ slot: 2, ownerId: 3, color: 0xffea00, claimed: false, stage: 1 },
			{ slot: 3, ownerId: 0, color: 0, claimed: false, stage: 0 }
		]
	);
	writeStateTickPlayer(
		view,
		STATE_TICK_HEADER_BYTES,
		1,
		VEHICLE_STATE.DRIVING,
		120,
		60,
		CARDINAL_DIR.RIGHT,
		false,
		false,
		true,
		'STANDARD',
		[],
		1,
		40,
		100,
		-200,
		7,
		50000,
		123.5,
		true,
		false,
		35
	);
	const decoded = decodeStateTickBinary(view, buf.byteLength)!;
	assert.ok(decoded);
	assert.equal(PROTOCOL_VERSION, 4);
	assert.equal(decoded.players[0].trailTarget, 35, 'Trail limits shortened by creatures must reach the clients');
	assert.equal(decoded.minigameRound, 3);
	assert.equal(decodeMinigameRisingSquare(decoded.minigameFlags), 5);
	assert.equal(decoded.poweredSquaresMask, 0x001f);

	// Exhaustive rising-square bitfield decode check across all 16 squares (0..15) + MINIGAME_NO_RISING_SQUARE (63)
	for (const sq of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, MINIGAME_NO_RISING_SQUARE]) {
		for (const lowBits of [0, MINIGAME_FLAG_RACE_STARTED, MINIGAME_FLAG_FADING_OUT, MINIGAME_FLAG_RACE_STARTED | MINIGAME_FLAG_FADING_OUT]) {
			const flags = ((sq & 0x3f) << MINIGAME_RISING_SQ_SHIFT) | lowBits;
			assert.equal(
				decodeMinigameRisingSquare(flags),
				sq,
				`decodeMinigameRisingSquare mismatch for sq=${sq}, lowBits=${lowBits}`
			);
		}
	}
	assert.ok(Math.abs(decoded.minigameTimerSec - 18.75) < 0.02);
	assert.equal(decoded.minigameSpires[0].ownerId, 1);
	assert.equal(decoded.minigameSpires[0].claimed, true);
	assert.equal(decoded.minigameSpires[0].stage, 3);
	assert.equal(decoded.minigameSpires[1].ownerId, 2);
	assert.equal(decoded.minigameSpires[1].claimed, false);
	assert.equal(decoded.minigameSpires[1].stage, 2);
	assert.equal(decoded.minigameSpires[2].ownerId, 3);
	assert.equal(decoded.minigameSpires[2].stage, 1);
	assert.equal(decoded.switchKeys[p1Key.armId].spiresMask, ALL_RESTORE_SPIRES_MASK, 'Binary header must preserve 4-bit spiresMask');
	assert.equal(decoded.players[0].finishedMinigame, true);

	session.dispose();
	console.log('[PASS] Lowest-N prizes, wrong-color ColorMismatch, non-jumpable short walls, skip-materialize lock, countdown expiry, and binary v4 round-trip verified.');
}

function runFullAutonomousCycle(botCount: number): void {
	const session = new GameSession(`test_full_cycle_${botCount}`, OPEN_SESSION_RULES, false);

	const bots = [];
	for (let i = 0; i < botCount; i++) {
		const bot = session.addBot();
		assert.ok(bot, `Failed to add bot ${i + 1}`);
		bots.push(bot);
	}

	// Trigger POWER_DOWN via private command to test the complete new post-switch progression loop end-to-end
	session.handleChat(bots[0].playerId, { text: '/powerdown' });
	assert.equal(session.reactorPhase, REACTOR_PHASE.POWER_DOWN);

	const visitedPhases = new Set<REACTOR_PHASE>([session.reactorPhase]);
	const completedMinigameRounds = new Set<number>();
	let sawRestoreSwitches = false;
	let sawRestoringCity = false;
	let cycleReturnedToElevated = false;
	let powerDownDurationTicks = 0;
	let restoreCityDurationTicks = 0;
	let minigameOutroCounts = 0;
	let prevPhase: REACTOR_PHASE = session.reactorPhase;
	let prevRound = session.minigameRound;

	const MAX_TICKS = 45000; // 1000 simulated seconds
	for (let t = 1; t <= MAX_TICKS; t++) {
		session.stepHeadlessTick(TICK_DT);
		const ph = session.reactorPhase as REACTOR_PHASE;
		visitedPhases.add(ph);

		if (ph === REACTOR_PHASE.POWER_DOWN) powerDownDurationTicks++;
		if (ph === REACTOR_PHASE.RESTORING_CITY) {
			sawRestoringCity = true;
			restoreCityDurationTicks++;
		}
		if (ph === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE) {
			sawRestoreSwitches = true;
		}
		if (ph === REACTOR_PHASE.MINIGAME_INTRO_CINEMATIC && prevPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE) {
			const r = session.minigameRound;
			if (r < MINIGAME_ROUND_COUNT) {
				for (const expectedOuterSq of PERIMETER_MINIGAMES[r].targetSquares) {
					assert.ok(
						(session.poweredSquaresMask & (1 << expectedOuterSq)) !== 0,
						`Expected outer square ${expectedOuterSq} powered after Worm Round ${r}`
					);
				}
			}
		}
		if (ph === REACTOR_PHASE.MINIGAME_OUTRO_POWERUP && prevPhase !== REACTOR_PHASE.MINIGAME_OUTRO_POWERUP) {
			minigameOutroCounts++;
			if (prevRound < MINIGAME_ROUND_COUNT) {
				completedMinigameRounds.add(prevRound);
				const expectedInnerSq = getInnerSquareIndexForRound(prevRound);
				assert.equal(
					decodeMinigameRisingSquare(session.getMinigameFlags()),
					expectedInnerSq,
					`Expected decoded rising inner square ${expectedInnerSq} after round ${prevRound}, got ${decodeMinigameRisingSquare(session.getMinigameFlags())}`
				);
				assert.ok(
					(session.poweredSquaresMask & (1 << expectedInnerSq)) !== 0,
					`Expected inner square ${expectedInnerSq} powered after round ${prevRound}`
				);
			}
		}
		if (sawRestoringCity && ph === REACTOR_PHASE.ELEVATED) {
			cycleReturnedToElevated = true;
			break;
		}
		prevPhase = ph;
		prevRound = session.minigameRound;
	}

	assert.ok(cycleReturnedToElevated, `Cycle with ${botCount} bot(s) did not complete full loop (last phase=${session.reactorPhase}, round=${session.minigameRound})`);
	assert.equal(completedMinigameRounds.size, MINIGAME_ROUND_COUNT, `Expected all ${MINIGAME_ROUND_COUNT} mini-game rounds to run, got ${completedMinigameRounds.size}`);
	assert.equal(minigameOutroCounts, MINIGAME_ROUND_COUNT, `Expected ${MINIGAME_ROUND_COUNT} 3-sector power-up outros, got ${minigameOutroCounts}`);
	assert.ok(sawRestoreSwitches, 'Expected RESTORE_SWITCHES_ACTIVE phase');
	assert.ok(sawRestoringCity, 'Expected RESTORING_CITY phase');

	// Verify 30-second POWER_DOWN (10s lower + 20s wait) and 10-second RESTORING_CITY timings
	const powerDownSec = powerDownDurationTicks * TICK_DT;
	const restoreSec = restoreCityDurationTicks * TICK_DT;
	assert.ok(
		Math.abs(powerDownSec - POWER_DOWN_TOTAL_DURATION) <= 0.35,
		`POWER_DOWN lasted ${powerDownSec.toFixed(2)}s, expected ${POWER_DOWN_TOTAL_DURATION}s`
	);
	assert.ok(
		Math.abs(restoreSec - CITY_RESTORE_DURATION) <= 0.35,
		`RESTORING_CITY lasted ${restoreSec.toFixed(2)}s, expected ${CITY_RESTORE_DURATION}s`
	);

	// Verify cycle completion recorded lastSessionSummary (auto-advancing with 0 humans) and reset all scores/stats to 0
	assert.ok(session.lastSessionSummary, 'Expected lastSessionSummary to be captured on cycle completion');
	assert.equal(session.lastSessionSummary.requiredHumanIds.length, 0);
	assert.equal(session.lastSessionSummary.players.length, botCount);
	assert.ok(session.lastSessionSummary.cycleDurationSec > 10.0, 'Expected realistic cycleDurationSec');
	assert.ok(
		session.lastSessionSummary.players.some((p) => p.coloredSpiresCaptured > 0 && p.bestSpireTimeSec !== null),
		'Expected bots to record coloredSpiresCaptured & bestSpireTimeSec'
	);
	assert.equal(session.poweredSquaresMask, ALL_SQUARES_POWERED_MASK);
	for (const p of session.players.values()) {
		assert.equal(p.score, 0, `Expected score reset to 0 after cycle completion, got ${p.score}`);
		assert.equal(p.coloredSpiresCaptured, 0, 'Expected coloredSpiresCaptured reset to 0');
		assert.equal(p.chargesCollected, 0, 'Expected chargesCollected reset to 0');
		assert.equal(p.bestSpireTimeSec, null, 'Expected bestSpireTimeSec reset to null');
		assert.ok(
			isInnerSquareIndex(getSquareIndexForGrid(p.gridState.gx, p.gridState.gz)),
			`Expected Center Court respawn after cycle reset`
		);
	}

	session.dispose();
	console.log(
		`[PASS] Full autonomous cycle (${botCount} bot(s)): POWER_DOWN (${powerDownSec.toFixed(1)}s) -> 12 Mini-Games -> 4 Center Spires -> Restore Keys -> RESTORING_CITY (${restoreSec.toFixed(1)}s) -> Cycle Reset verified.`
	);
}

function testSessionSummaryFlow(): void {
	// 1. Verify leaderboard ONLY records when vehicles park just prior to final city restore
	//    (restore key pickup or restore countdown timeout), and NEVER on disconnect, spectate,
	//    respawn, crash, /reset, or enterSessionSummary.
	const recordedEvents: { clientId: string; name: string; score: number; runId: string }[] = [];
	const mockTop10: { clientId: string; name: string; score: number; timestamp: number }[] = [];
	const trackingHost = {
		sendJson: () => {},
		broadcastJson: () => {},
		acquireTickBuffer: (minBytes: number) => {
			const buffer = new ArrayBuffer(Math.max(1024, minBytes));
			return { buffer, bytes: new Uint8Array(buffer), view: new DataView(buffer) };
		},
		sendBinaryTick: () => {},
		getLeaderboardTop10: () => mockTop10.map((e) => ({ ...e })),
		recordScore: (clientId: string, displayName: string, score: number, runId: string) => {
			recordedEvents.push({ clientId, name: displayName, score: Math.floor(score), runId });
			const existing = mockTop10.find((e) => e.clientId === clientId && e.name === displayName.toUpperCase());
			if (existing) {
				if (Math.floor(score) > existing.score) {
					existing.score = Math.floor(score);
					existing.timestamp = Date.now();
				}
			} else {
				mockTop10.push({
					clientId,
					name: displayName.toUpperCase(),
					score: Math.floor(score),
					timestamp: Date.now()
				});
			}
			mockTop10.sort((a, b) => b.score - a.score || a.timestamp - b.timestamp);
			return true;
		},
		updateLeaderboardName: () => false,
		onMetaChanged: () => {},
		onPlayerEjected: () => {}
	};

	const session = new GameSession('test_session_summary', PUBLIC_SESSION_RULES, false, trackingHost);
	const p1 = session.addPlayer(null, 'ALPHA', AVAILABLE_COLORS[0], 'PROTOTYPE', 'STANDARD', 'cid_alpha', 'manual', 0, '127.0.0.1', false)!;
	const p2 = session.addPlayer(null, 'BRAVO', AVAILABLE_COLORS[1], 'PROTOTYPE', 'STANDARD', 'cid_bravo', 'manual', 0, '127.0.0.1', false)!;
	const p3 = session.addPlayer(null, 'SPEC', AVAILABLE_COLORS[2], 'PROTOTYPE', 'STANDARD', 'cid_spec', 'manual', 0, '127.0.0.1', true)!;
	const p4 = session.addPlayer(null, 'QUITTER', AVAILABLE_COLORS[3], 'PROTOTYPE', 'STANDARD', 'cid_quit', 'manual', 0, '127.0.0.1', false)!;

	// Seed realistic cycle stats & remove QUITTER before city restore
	p1.state = VEHICLE_STATE.DRIVING;
	p1.materializeFraction = 1.0;
	p1.score = 88000;
	p1.chargesCollected = 17;
	p1.coloredSpiresCaptured = 6;
	p1.firstPlaceFinishes = 4;
	p1.bestSpireTimeSec = 5.12;
	p1.bestSpireSector = 4;
	p1.centerSpiresCaptured = 4;
	p1.crashes = 1;
	p1.rewinds = 2;
	p1.cycleActiveTimeSec = 142.5;

	p2.state = VEHICLE_STATE.DRIVING;
	p2.materializeFraction = 1.0;
	p2.score = 62000;
	p2.chargesCollected = 12;
	p2.coloredSpiresCaptured = 5;
	p2.firstPlaceFinishes = 2;
	p2.bestSpireTimeSec = 6.45;
	p2.bestSpireSector = 7;
	p2.centerSpiresCaptured = 3;
	p2.crashes = 3;
	p2.rewinds = 1;
	p2.cycleActiveTimeSec = 140.0;

	p4.state = VEHICLE_STATE.DRIVING;
	p4.score = 31000;
	p4.chargesCollected = 8;
	p4.coloredSpiresCaptured = 2;
	p4.bestSpireTimeSec = 7.8;
	p4.bestSpireSector = 2;
	p4.cycleActiveTimeSec = 75.0;

	// Verify spectate, respawn, and disconnect do NOT record to leaderboard
	session.handleSetSpectate(p4.playerId, true);
	assert.equal(recordedEvents.length, 0, 'Entering spectate must NOT record to leaderboard');
	session.handleSetSpectate(p4.playerId, false);
	assert.equal(recordedEvents.length, 0, 'Respawning from spectate must NOT record to leaderboard');
	session.removePlayer(p4.playerId, 'disconnect');
	assert.equal(recordedEvents.length, 0, 'Disconnecting mid-session must NOT record to leaderboard');

	// Enter RESTORE_SWITCHES_ACTIVE: p1 collects restore key & parks -> records p1;
	// then restore countdown expires -> parks & records p2 without double-recording p1!
	session.arena.clearObstacles();
	session.reactorPhase = REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE;
	session.minigameTimerSec = 1.0;
	(session as any).assignKeysForActivePlayers();
	const p1KeyIdx = session.switchKeys.findIndex((k) => k.ownerId === p1.playerId);
	assert.ok(p1KeyIdx >= 0, 'Expected restore key assigned to P1');
	session.switchKeys[p1KeyIdx].spiresMask = 0x0f;
	const swPos = RESTORE_SWITCH_PLACEMENTS[p1KeyIdx];
	session.arena.rasterizeSwitches(false);
	session.arena.setSwitchBit(swPos.gx, swPos.gz, p1.playerId);
	(session as any).tryActivateSwitch(p1, swPos.gx, swPos.gz, 20.0);
	assert.equal(p1.finishedMinigame, true, 'P1 must park upon collecting restore key');
	assert.equal(recordedEvents.length, 1, 'P1 must record to leaderboard when parking on restore key');
	assert.equal(recordedEvents[0].clientId, 'cid_alpha');

	// Expire remaining restore countdown -> P2 parks & records just prior to final city restore
	session.minigameTimerSec = 0.001;
	session.stepHeadlessTick(TICK_DT);
	assert.equal(session.reactorPhase, REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC);
	assert.equal(recordedEvents.length, 2, 'P2 must record on restore park without double-recording P1');
	assert.equal(recordedEvents[1].clientId, 'cid_bravo');

	// Trigger end of RESTORING_CITY -> SESSION_SUMMARY (must NOT record again; charges remain un-restored)
	session.reactorPhase = REACTOR_PHASE.RESTORING_CITY;
	assert.equal(areChargesSpawnedForState(REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC, 1.0), false);
	assert.equal(areChargesSpawnedForState(REACTOR_PHASE.RESTORING_CITY, 0.0), false);
	assert.equal(computeChargePadSinkFrac(REACTOR_PHASE.RESTORING_CITY, 0.0, 5.0), 1.0);
	assert.equal(session.isObstaclePickupIndexActive(0), false, 'Charges must not be active during RESTORING_CITY');
	session.collapseElapsedSec = CITY_RESTORE_DURATION - 0.001;
	session.stepHeadlessTick(TICK_DT);
	assert.equal(recordedEvents.length, 2, 'Entering SESSION_SUMMARY must NOT trigger additional leaderboard recordings');

	assert.equal(session.reactorPhase, REACTOR_PHASE.SESSION_SUMMARY, 'Expected transition into SESSION_SUMMARY with active humans');
	assert.equal(areChargesSpawnedForState(REACTOR_PHASE.SESSION_SUMMARY, 0.0), false);
	assert.equal(computeChargePadSinkFrac(REACTOR_PHASE.SESSION_SUMMARY, 0.0, 5.0), 1.0);
	assert.equal(session.isObstaclePickupIndexActive(0), false, 'Charges must not be active during SESSION_SUMMARY');
	const summary = session.activeSessionSummary!;
	assert.ok(summary, 'Expected activeSessionSummary payload');
	assert.deepEqual(
		summary.requiredHumanIds,
		[p1.playerId, p2.playerId, p3.playerId],
		'Every connected human (including pure spectators) must be eligible to acknowledge'
	);
	assert.deepEqual(summary.readyPlayerIds, []);
	assert.equal(summary.players.length, 4, 'Expected connected humans, spectator, and departed scorer on summary');
	assert.equal(summary.players[0].name, 'ALPHA', 'Expected rows sorted descending by points');
	assert.equal(summary.players[0].leaderboardRank, 1, 'Expected Top-10 leaderboard rank on high scorer');
	assert.equal(summary.players[0].isNewHighScore, true);
	assert.equal(summary.players[0].bestSpireTimeSec, 5.12);
	assert.equal(summary.players[0].bestSpireSector, 4);
	assert.equal(summary.players[0].chargesCollected, 17);
	assert.equal(summary.players[0].crashes, 1);
	assert.equal(summary.players[0].rewinds, 2);
	const quitterRow = summary.players.find((r) => r.name === 'QUITTER');
	assert.ok(quitterRow && quitterRow.status === 'left' && quitterRow.points === 31000, 'Departed scorer must remain in summary');
	assert.doesNotMatch(JSON.stringify(summary), /cid_/, 'The summary must not reveal any clientId');
	assert.equal(quitterRow.leaderboardRank, null, 'Departed player who never parked for restore must NOT receive leaderboard rank');
	assert.ok(summary.players.some((r) => r.name === 'SPEC' && r.status === 'spectating'), 'Spectator must appear with SPECTATING status');

	// Spectator + P1 acks keep summary open waiting for P2
	session.handleSummaryAck(p3.playerId);
	assert.equal(session.reactorPhase, REACTOR_PHASE.SESSION_SUMMARY);
	assert.deepEqual(session.activeSessionSummary!.readyPlayerIds, [p3.playerId]);
	session.handleSummaryAck(p1.playerId);
	assert.equal(session.reactorPhase, REACTOR_PHASE.SESSION_SUMMARY, 'Must wait until all connected humans acknowledge');
	assert.deepEqual(session.activeSessionSummary!.readyPlayerIds, [p1.playerId, p3.playerId]);

	// P2 ack immediately launches next session, restores all 100 charges & resets scores/cycle stats
	session.handleSummaryAck(p2.playerId);
	assert.equal(session.reactorPhase, REACTOR_PHASE.ELEVATED, 'All humans acknowledged -> next session must start immediately');
	assert.equal(areChargesSpawnedForState(REACTOR_PHASE.ELEVATED, 0.0), true);
	assert.equal(computeChargePadSinkFrac(REACTOR_PHASE.ELEVATED, 0.0, 0.0), 0.0);
	assert.equal(session.isObstaclePickupIndexActive(0), true, 'Charges must restore immediately after SESSION_SUMMARY');
	assert.equal(session.getCollectedObstaclePickupIds().length, 0);
	assert.equal(session.activeSessionSummary, null);
	assert.equal(p1.score, 0);
	assert.equal(p1.chargesCollected, 0);
	assert.equal(p1.bestSpireTimeSec, null);
	assert.equal(p3.state, VEHICLE_STATE.SPECTATING, 'Pure spectator must remain spectating in the new session');

	// 2. Disconnect mid-summary auto-advances when last remaining unready human leaves
	p1.score = 15000;
	p2.score = 12000;
	session.enterSessionSummary();
	assert.equal(session.reactorPhase, REACTOR_PHASE.SESSION_SUMMARY);
	session.handleSummaryAck(p1.playerId);
	session.handleSummaryAck(p3.playerId);
	assert.equal(session.reactorPhase, REACTOR_PHASE.SESSION_SUMMARY);
	session.removePlayer(p2.playerId, 'disconnect');
	assert.equal(session.reactorPhase, REACTOR_PHASE.ELEVATED, 'Disconnecting last unready human must immediately start next session');

	// 3. 60-second timeout auto-advances even if human does not click Ready
	p1.score = 22000;
	session.enterSessionSummary();
	assert.equal(session.reactorPhase, REACTOR_PHASE.SESSION_SUMMARY);
	session.collapseElapsedSec = SESSION_SUMMARY_DURATION - TICK_DT * 0.5;
	session.stepHeadlessTick(TICK_DT);
	assert.equal(session.reactorPhase, REACTOR_PHASE.ELEVATED, '60s timeout must automatically start next session');

	// 4. Pure 0-point spectators watching a bot MUST still see & ack the summary and stay spectating in the new session;
	//    only sessions with 0 connected humans at all (bot-only) auto-skip.
	session.handleSetSpectate(p1.playerId, true);
	assert.equal(p1.state, VEHICLE_STATE.SPECTATING);
	assert.equal(p1.score, 0);
	assert.equal(p3.score, 0);
	const bot = session.addBot();
	assert.ok(bot, 'Expected bot for spectator summary check');
	bot.score = 42000;
	session.enterSessionSummary();
	assert.equal(
		session.reactorPhase,
		REACTOR_PHASE.SESSION_SUMMARY,
		'Summary must display when pure 0-point spectators are watching a bot'
	);
	assert.deepEqual(session.activeSessionSummary!.requiredHumanIds, [p1.playerId, p3.playerId]);
	assert.ok(session.activeSessionSummary!.players.some((r) => r.isBot && r.points === 42000));
	assert.ok(session.activeSessionSummary!.players.some((r) => r.playerId === p3.playerId && r.status === 'spectating'));
	session.handleSummaryAck(p1.playerId);
	assert.equal(session.reactorPhase, REACTOR_PHASE.SESSION_SUMMARY);
	session.handleSummaryAck(p3.playerId);
	assert.equal(session.reactorPhase, REACTOR_PHASE.ELEVATED, 'All spectating humans acknowledged -> launch next session');
	assert.equal(p1.state, VEHICLE_STATE.SPECTATING, 'Spectating humans must remain spectating after summary');
	assert.equal(p3.state, VEHICLE_STATE.SPECTATING, 'Spectating humans must remain spectating after summary');

	// Disconnect all humans -> bot-only session auto-skips immediately
	session.removePlayer(p1.playerId, 'disconnect');
	session.removePlayer(p3.playerId, 'disconnect');
	session.enterSessionSummary();
	assert.equal(
		session.reactorPhase,
		REACTOR_PHASE.ELEVATED,
		'Summary must auto-skip when 0 connected human players exist'
	);

	session.dispose();
	console.log('[PASS] Session Summary: stat tracking, departed scorers, leaderboard ranks, multi-human ack, mid-summary disconnect & 60s timeout verified.');
}

function testSpectatorJoinDuringSectorGames(): void {
	// 1. Join from spectate during active racing (MINIGAME_ACTIVE with minigameRaceStarted === true)
	const s1 = new GameSession('test_spec_join_active', PUBLIC_SESSION_RULES, false);
	const p1 = s1.addPlayer(null, 'SPEC1', AVAILABLE_COLORS[0], 'PROTOTYPE', 'STANDARD', 'sj1', 'manual', 0, '127.0.0.1', true)!;
	assert.equal(p1.state, VEHICLE_STATE.SPECTATING);
	s1.startMinigameRound(2, true);
	// Advance past intro cinematic & 3..2..1 countdown into active racing
	for (let i = 0; i < 600; i++) {
		s1.stepHeadlessTick(TICK_DT);
		if (s1.reactorPhase === REACTOR_PHASE.MINIGAME_ACTIVE && s1.minigameRaceStarted) break;
	}
	assert.equal(s1.reactorPhase, REACTOR_PHASE.MINIGAME_ACTIVE);
	assert.equal(s1.minigameRaceStarted, true);
	s1.handleSetSpectate(p1.playerId, false);
	assert.notEqual(
		p1.state,
		VEHICLE_STATE.SPECTATING,
		'Spectating player must transition out of SPECTATING when joining during active sector game'
	);
	assert.ok(p1.minigameSlot >= 0 && p1.minigameSlot < 4, `Expected assigned minigame spire slot, got ${p1.minigameSlot}`);
	assert.equal(
		s1.minigameSpires[p1.minigameSlot].ownerId,
		p1.playerId,
		'Newly joined player must own their assigned colored spire'
	);
	// Materializes smoothly into DRIVING
	for (let i = 0; i < 60 && (p1.state as VEHICLE_STATE) !== VEHICLE_STATE.DRIVING; i++) {
		s1.stepHeadlessTick(TICK_DT);
	}
	assert.equal(p1.state, VEHICLE_STATE.DRIVING, 'Joined player must enter DRIVING cleanly');
	s1.dispose();

	// 2. Join from spectate during MINIGAME_INTRO_CINEMATIC -> parked with assigned spire slot
	const s2 = new GameSession('test_spec_join_intro', PUBLIC_SESSION_RULES, false);
	const p2 = s2.addPlayer(null, 'SPEC2', AVAILABLE_COLORS[1], 'PROTOTYPE', 'STANDARD', 'sj2', 'manual', 0, '127.0.0.1', true)!;
	s2.startMinigameRound(3, true);
	assert.equal(s2.reactorPhase, REACTOR_PHASE.MINIGAME_INTRO_CINEMATIC);
	s2.handleSetSpectate(p2.playerId, false);
	assert.equal(p2.state, VEHICLE_STATE.DRIVING, 'Joining during intro cinematic should park cleanly in DRIVING at speed 0');
	assert.equal(p2.gridState.speed, 0);
	assert.ok(p2.minigameSlot >= 0 && p2.minigameSlot < 4, 'Joining during intro cinematic must assign a colored spire slot');
	assert.equal(s2.minigameSpires[p2.minigameSlot].ownerId, p2.playerId);
	s2.dispose();

	// 3. Join from spectate during MINIGAME_ACTIVE pre-GO countdown -> parked with assigned spire slot, then launches on GO
	const s3 = new GameSession('test_spec_join_prego', PUBLIC_SESSION_RULES, false);
	const p3 = s3.addPlayer(null, 'SPEC3', AVAILABLE_COLORS[2], 'PROTOTYPE', 'STANDARD', 'sj3', 'manual', 0, '127.0.0.1', true)!;
	s3.startMinigameRound(4, true);
	for (let i = 0; i < 450; i++) {
		s3.stepHeadlessTick(TICK_DT);
		if (s3.reactorPhase === REACTOR_PHASE.MINIGAME_ACTIVE) break;
	}
	assert.equal(s3.reactorPhase, REACTOR_PHASE.MINIGAME_ACTIVE);
	assert.equal(s3.minigameRaceStarted, false);
	s3.handleSetSpectate(p3.playerId, false);
	assert.equal(p3.state, VEHICLE_STATE.DRIVING);
	assert.equal(p3.gridState.speed, 0);
	assert.ok(p3.minigameSlot >= 0 && p3.minigameSlot < 4);
	// Advance until GO launches everyone
	for (let i = 0; i < 250; i++) {
		s3.stepHeadlessTick(TICK_DT);
		if (s3.minigameRaceStarted) break;
	}
	assert.equal(s3.minigameRaceStarted, true);
	s3.stepHeadlessTick(TICK_DT);
	assert.ok(p3.gridState.speed > 0, 'Player joined during pre-GO countdown must launch when GO triggers');
	s3.dispose();

	console.log('[PASS] Joining from spectate works during MINIGAME_INTRO_CINEMATIC, pre-GO countdown, and active sector racing.');
}

function testReactorNoTrailZone(): void {
	assert.equal(REACTOR_NO_TRAIL_MIN_GRID, 83);
	assert.equal(REACTOR_NO_TRAIL_MAX_GRID, 117);
	assert.equal(REACTOR_FORCEFIELD_HALF_SIZE, 87.5);
	assert.ok(
		REACTOR_FORCEFIELD_HEIGHT > JUMP_PEAK_HEIGHT + TRAIL_WALL_HEIGHT,
		`Forcefield height (${REACTOR_FORCEFIELD_HEIGHT}) must exceed jump trail peak (${JUMP_PEAK_HEIGHT + TRAIL_WALL_HEIGHT})`
	);

	const arena = new GridArena();
	arena.rasterizeSpeedpads(SPEEDPAD_PLACEMENTS);
	arena.rasterizePowerTower();

	// 1. Vehicle 1 drives straight South from (90, 80) into the North Reactor forcefield boundary
	const v1 = new GridVehicleState(1);
	v1.reset(arena, gridToWorld(90), gridToWorld(80), CARDINAL_DIR.DOWN);
	v1.speed = 20;
	for (let step = 0; step < 100 && v1.gz < 86; step++) {
		v1.step(arena, 0.05);
	}
	assert.equal(v1.collided, false, 'Vehicle 1 should cross North forcefield cleanly');
	assert.equal(arena.getGroundVehicleId(90, 80), 1, 'Outside North cell (90,80) must have V1 ground trail');
	assert.equal(arena.getGroundVehicleId(90, 81), 1, 'Outer speedpad lane (90,81) must have V1 ground trail');
	assert.equal(arena.getGroundVehicleId(90, 82), 1, 'Inner speedpad lane (90,82) must have V1 ground trail');
	for (let gz = REACTOR_NO_TRAIL_MIN_GRID; gz <= 86; gz++) {
		assert.equal(
			arena.getFlags(90, gz) & TRAIL_BITS_MASK,
			0,
			`No trail/edge bits may be stamped inside Reactor square at (90,${gz})`
		);
	}

	// Vehicle 3 crossing V1's still-active trail OUTSIDE on inner speedpad lane (90, 82) MUST collide
	const v3 = new GridVehicleState(3);
	v3.reset(arena, gridToWorld(88), gridToWorld(82), CARDINAL_DIR.RIGHT);
	v3.speed = 20;
	for (let step = 0; step < 50 && !v3.collided; step++) {
		v3.step(arena, 0.05);
	}
	assert.equal(v3.collided, true, 'Crossing V1 trail on speedpad lane (90,82) outside wall must collide');
	assert.equal(v3.collisionReason, 'Trail');
	arena.clearVehicleTrails(3);

	// Continue Vehicle 1 through the rest of the Reactor square [83..117] out to (90, 119)
	for (let step = 0; step < 300 && v1.gz < 119; step++) {
		v1.step(arena, 0.05);
	}
	assert.equal(v1.collided, false, 'Vehicle 1 should drive straight through (90, 80..119) cleanly');
	for (let gz = REACTOR_NO_TRAIL_MIN_GRID; gz <= REACTOR_NO_TRAIL_MAX_GRID; gz++) {
		assert.equal(
			arena.getFlags(90, gz) & TRAIL_BITS_MASK,
			0,
			`No trail/edge bits may be stamped inside Reactor square at (90,${gz})`
		);
	}
	assert.equal(arena.getGroundVehicleId(90, 118), 1, 'Exiting onto South inner speedpad lane (90,118) must resume trail');
	assert.equal(arena.getGroundVehicleId(90, 119), 1, 'Continuing onto South outer speedpad lane (90,119) must continue trail');

	// 2. Vehicle 2 crosses V1's path INSIDE the no-trail square at (90, 90) without colliding
	const v2 = new GridVehicleState(2);
	v2.reset(arena, gridToWorld(86), gridToWorld(90), CARDINAL_DIR.RIGHT);
	v2.speed = 20;
	for (let step = 0; step < 80 && v2.gx < 94; step++) {
		v2.step(arena, 0.05);
	}
	assert.equal(v2.collided, false, 'Crossing another vehicle path inside Reactor no-trail square must not collide');
	assert.equal(arena.getFlags(90, 90) & TRAIL_BITS_MASK, 0);

	// 4. Jumping across the North forcefield boundary ((89, 80) -> launch at (89, 81) -> airborne over 82, 83, 84 -> land 85)
	const v4 = new GridVehicleState(4);
	v4.reset(arena, gridToWorld(89), gridToWorld(80), CARDINAL_DIR.DOWN);
	v4.speed = 20;
	v4.handleRequest({ turnDir: 0, targetDir: null, jump: true });
	for (let step = 0; step < 120 && v4.gz < 86; step++) {
		v4.step(arena, 0.05);
	}
	assert.equal(v4.collided, false, 'Jumping through Reactor forcefield boundary must succeed cleanly');
	assert.equal(arena.getAirVehicleId(89, 82), 4, 'Airborne cell (89,82) outside wall must carry V4 air trail');
	for (let gz = 83; gz <= 86; gz++) {
		assert.equal(
			arena.getFlags(89, gz) & TRAIL_BITS_MASK,
			0,
			`Jump crossing into Reactor square must leave zero air/ground trail at (89,${gz})`
		);
	}

	// 5. Center Power Tower inside no-trail zone still collides normally
	assert.equal(arena.evaluateCollision(100, 100, false, 0, 1), 'PowerTower');

	// 6. Forcefield pass-through audio overlap uses single symmetric VEHICLE_HALF_LENGTH (3.75m)
	assert.equal(VEHICLE_HALF_LENGTH, 3.75);
	const H = REACTOR_FORCEFIELD_HALF_SIZE; // 87.5
	const L = VEHICLE_HALF_LENGTH; // 3.75
	// Approaching North wall (z = -87.5) heading South: front is at z + L
	assert.equal(evaluateReactorForcefieldOverlap(0, -H - L - 0.01, CARDINAL_DIR.DOWN).active, false);
	const onEnter = evaluateReactorForcefieldOverlap(0, -H - L + 0.05, CARDINAL_DIR.DOWN);
	assert.equal(onEnter.active, true);
	assert.ok(onEnter.progress > 0 && onEnter.progress < 0.05);
	const atCenter = evaluateReactorForcefieldOverlap(0, -H, CARDINAL_DIR.DOWN);
	assert.equal(atCenter.active, true);
	assert.ok(Math.abs(atCenter.progress - 0.5) < 1e-6 && Math.abs(atCenter.envelope - 1.0) < 1e-6);
	const beforeExit = evaluateReactorForcefieldOverlap(0, -H + L - 0.05, CARDINAL_DIR.DOWN);
	assert.equal(beforeExit.active, true);
	assert.ok(beforeExit.progress > 0.95 && beforeExit.progress < 1.0);
	assert.equal(evaluateReactorForcefieldOverlap(0, -H + L + 0.01, CARDINAL_DIR.DOWN).active, false);
	// Parallel driving along inner speedpad lane (z = -90) heading East past x = ±87.5 must NOT trigger wall overlap
	assert.equal(evaluateReactorForcefieldOverlap(-H, -90, CARDINAL_DIR.RIGHT).active, false);
	assert.equal(evaluateReactorForcefieldOverlap(H, -90, CARDINAL_DIR.RIGHT).active, false);

	console.log('[PASS] Reactor no-trail zone ([83..117], wall ±87.5m, h=6.5m): zero trails inside, exact boundary stop/start, jump crossing, PowerTower collision & pass-through audio overlap verified.');
}

function testSwitchKeysCountdownTimeout(): void {
	assert.equal(SWITCH_KEYS_COUNTDOWN_DURATION, 45.0);

	// 1. Shutdown keys (CINEMATIC_LOWERING -> SWITCHES_ACTIVE -> 45s timeout -> CINEMATIC_SHUTDOWN, 0 pts awarded)
	const s1 = new GameSession('test_shutdown_keys_timeout', OPEN_SESSION_RULES, false);
	const p1 = s1.addPlayer(null, 'P1', AVAILABLE_COLORS[0], 'PROTOTYPE', 'STANDARD', 'sk1', 'manual', 0, '127.0.0.1', false)!;
	p1.state = VEHICLE_STATE.DRIVING;
	p1.materializeFraction = 1.0;
	p1.menuOpen = true;
	p1.parkAt(s1.arena, gridToWorld(150), gridToWorld(150), CARDINAL_DIR.RIGHT);
	// Collect all 100 magnetic charges via internal trigger to enter CINEMATIC_LOWERING
	(s1 as any).collectedObstaclePickupIds = new Set(Array.from({ length: 100 }, (_, i) => i));
	(s1 as any).checkElevatedLoweringTransition();
	assert.equal(s1.reactorPhase, REACTOR_PHASE.CINEMATIC_LOWERING);
	assert.equal(s1.minigameTimerSec, 45.0);

	// Advance past CINEMATIC_LOWERING into SWITCHES_ACTIVE
	for (let i = 0; i < 900; i++) {
		s1.stepHeadlessTick(TICK_DT);
		if ((s1.reactorPhase as REACTOR_PHASE) === REACTOR_PHASE.SWITCHES_ACTIVE) break;
	}
	assert.equal(s1.reactorPhase, REACTOR_PHASE.SWITCHES_ACTIVE);
	assert.equal(s1.minigameTimerSec, 45.0);
	const scoreBefore = p1.score;

	// Step 20s and verify countdown ticks down accurately while staying in SWITCHES_ACTIVE
	const ticks20s = Math.round(20.0 / TICK_DT);
	for (let i = 0; i < ticks20s; i++) {
		s1.stepHeadlessTick(TICK_DT);
	}
	assert.equal(s1.reactorPhase, REACTOR_PHASE.SWITCHES_ACTIVE);
	assert.ok(s1.minigameTimerSec > 24.5 && s1.minigameTimerSec < 25.5, `Expected ~25s remaining, got ${s1.minigameTimerSec}`);

	// Step remaining 25s+ and verify timeout auto-advances to CINEMATIC_SHUTDOWN with 0 pts awarded
	for (let i = 0; i < 1200; i++) {
		s1.stepHeadlessTick(TICK_DT);
		if (s1.reactorPhase === REACTOR_PHASE.CINEMATIC_SHUTDOWN) break;
	}
	assert.equal(s1.reactorPhase, REACTOR_PHASE.CINEMATIC_SHUTDOWN);
	assert.equal(s1.minigameTimerSec, 0);
	assert.equal(p1.score, scoreBefore, 'Timed-out uncollected player must receive 0 key points');
	assert.ok(s1.getSwitchKeysCopy().every((k) => !k.collected), 'No key should be marked collected on timeout');
	s1.dispose();

	// 2. Restore keys (RESTORE_CHARGES_CINEMATIC -> RESTORE_SWITCHES_ACTIVE -> 60s timeout -> RESTORE_REACTOR_CINEMATIC)
	const s2 = new GameSession('test_restore_keys_timeout', OPEN_SESSION_RULES, false);
	const p2 = s2.addPlayer(null, 'P2', AVAILABLE_COLORS[1], 'PROTOTYPE', 'STANDARD', 'sk2', 'manual', 0, '127.0.0.1', false)!;
	p2.state = VEHICLE_STATE.DRIVING;
	p2.materializeFraction = 1.0;
	p2.menuOpen = true;
	p2.parkAt(s2.arena, gridToWorld(150), gridToWorld(150), CARDINAL_DIR.RIGHT);
	s2.startRestorePhase();
	assert.equal(s2.reactorPhase, REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC);
	assert.equal(s2.minigameTimerSec, RESTORE_KEYS_COUNTDOWN_DURATION);

	for (let i = 0; i < 600; i++) {
		s2.stepHeadlessTick(TICK_DT);
		if ((s2.reactorPhase as REACTOR_PHASE) === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE) break;
	}
	assert.equal(s2.reactorPhase, REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE);
	assert.equal(s2.minigameTimerSec, RESTORE_KEYS_COUNTDOWN_DURATION);

	for (let i = 0; i < 2900; i++) {
		s2.stepHeadlessTick(TICK_DT);
		if (s2.reactorPhase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC) break;
	}
	assert.equal(s2.reactorPhase, REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC);
	assert.equal(s2.minigameTimerSec, 0);
	s2.dispose();

	console.log('[PASS] Shutdown (45.0s) & Restore (60.0s) key phases: countdown initialization, tick decay & auto-advance timeout verified.');
}

function testRestoreKeyParkingAndCityRestoreOrbit(): void {
	assert.equal(CINEMATIC_RESTORE_FLY_BACK, 0.0, 'Restore reactor cinematic must stay high with no fly-back');
	assert.ok(
		Math.abs(CINEMATIC_RESTORE_REACTOR_DURATION - 14.6) < 1e-6,
		`Expected 14.6s restore reactor cinematic, got ${CINEMATIC_RESTORE_REACTOR_DURATION}`
	);

	const s = new GameSession('test_restore_key_park_and_orbit', PUBLIC_SESSION_RULES, false);
	const p1 = s.addPlayer(null, 'P1', AVAILABLE_COLORS[0], 'PROTOTYPE', 'STANDARD', 'rk1', 'manual', 0, '127.0.0.1', false)!;
	const p2 = s.addPlayer(null, 'P2', AVAILABLE_COLORS[1], 'PROTOTYPE', 'STANDARD', 'rk2', 'manual', 0, '127.0.0.1', false)!;
	p1.state = VEHICLE_STATE.DRIVING;
	p1.materializeFraction = 1.0;
	p2.state = VEHICLE_STATE.DRIVING;
	p2.materializeFraction = 1.0;

	// Enter RESTORE_CHARGES_CINEMATIC -> RESTORE_SWITCHES_ACTIVE directly
	s.startRestorePhase();
	for (let i = 0; i < 600; i++) {
		s.stepHeadlessTick(TICK_DT);
		if ((s.reactorPhase as REACTOR_PHASE) === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE) break;
	}
	assert.equal(s.reactorPhase, REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE);

	const k1 = s.switchKeys.find((k) => k.ownerId === p1.playerId)!;
	const k2 = s.switchKeys.find((k) => k.ownerId === p2.playerId)!;
	assert.ok(k1 && k2, 'Both players must own restore keys');
	const sw1 = RESTORE_SWITCH_PLACEMENTS[k1.armId];
	const sw2 = RESTORE_SWITCH_PLACEMENTS[k2.armId];

	// Collect all 4 colored center spires for both players to unlock their restore keys
	for (const p of [p1, p2]) {
		for (const sp of s.restoreSpires.filter((r) => r.ownerId === p.playerId)) {
			(s as any).tryCollectRestoreSpire(p, sp.gx, sp.gz, 20);
		}
	}
	assert.equal(isRestoreKeyUnlocked(k1), true, 'P1 restore key must unlock after 4 spires');
	assert.equal(isRestoreKeyUnlocked(k2), true, 'P2 restore key must unlock after 4 spires');

	// Stamp a real trail for P1 outside the no-trail zone, then place P1 approaching sw1 and jumping over it
	p1.spawnAt(s.arena, gridToWorld(150), gridToWorld(150), CARDINAL_DIR.RIGHT);
	p1.beginDriving(s.arena);
	for (let i = 0; i < 10; i++) s.stepHeadlessTick(TICK_DT);
	assert.equal(s.arena.getGroundVehicleId(150, 150), p1.playerId, 'P1 must leave a trail outside Reactor square');

	// Place P2 safely driving inside the obstacle-free Reactor courtyard so P2 continues moving while P1 waits
	p2.spawnAt(s.arena, gridToWorld(85), gridToWorld(85), CARDINAL_DIR.RIGHT);
	p2.beginDriving(s.arena);

	// Line P1 up 3 cells West of sw1, jump so P1 is mid-air crossing sw1
	p1.gridState.gx = sw1.gx - 3;
	p1.gridState.gz = sw1.gz;
	p1.gridState.segmentProgress = 0;
	p1.gridState.cardinalDir = CARDINAL_DIR.RIGHT;
	p1.gridState.speed = 20;
	p1.gridState.airborne = false;
	p1.gridState.jumpStep = 0;
	p1.gridState.segmentClaimed = false;
	s.handleInput(p1.playerId, { turnDir: 0, targetDir: null, jump: true });

	for (let i = 0; i < 90; i++) {
		s.stepHeadlessTick(TICK_DT);
		if (p1.finishedMinigame) break;
	}
	assert.equal(p1.finishedMinigame, true, 'P1 must be marked finishedMinigame upon collecting restore key');
	assert.equal(s.reactorPhase, REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE, 'Phase must wait for P2');
	assert.equal(p1.gridState.gx, sw1.gx, 'P1 must park at exact restore key X cell');
	assert.equal(p1.gridState.gz, sw1.gz, 'P1 must park at exact restore key Z cell');
	assert.equal(p1.gridState.speed, 0, 'P1 speed must be 0 when parked');
	assert.equal(p1.gridState.airborne, true, 'P1 jumping into key must stay parked in mid-air without ground-settling');
	assert.equal(p1.jumps.length, 1, 'P1 mid-air parked snapshot must preserve active jump launch distance');
	assert.equal(s.arena.getGroundVehicleId(150, 150), 0, 'P1 arena trails must be cleared immediately on key pickup');
	assert.equal(p1.history.length, 0, 'P1 rewind history must be cleared on key pickup');

	// Verify restore keys are non-colliding for both wrong-color and own-color players
	assert.equal(s.arena.evaluateCollision(sw2.gx, sw2.gz, false, 0, p1.playerId), 'None');
	assert.equal(s.arena.evaluateCollision(sw2.gx, sw2.gz, true, 0, p1.playerId), 'None');
	assert.equal(s.arena.evaluateCollision(sw2.gx, sw2.gz, false, 0, p2.playerId), 'None');

	// Further inputs/rewinds/respawns must keep P1 parked in place while P2 keeps driving
	const p2GxBefore = p2.gridState.gx;
	s.handleInput(p1.playerId, { turnDir: 1, targetDir: null, jump: true, speedup: true });
	s.handleRewind(p1.playerId, 3.0);
	s.handleRespawn(p1.playerId);
	for (let i = 0; i < 30; i++) s.stepHeadlessTick(TICK_DT);
	assert.equal(p1.gridState.gx, sw1.gx);
	assert.equal(p1.gridState.gz, sw1.gz);
	assert.equal(p1.gridState.speed, 0);
	assert.equal(p1.gridState.airborne, true);
	assert.ok(p2.gridState.gx > p2GxBefore, 'P2 must continue driving while P1 waits');

	// Now drive P2 ON THE GROUND (no jump!) straight into sw2 -> collects key on ground, parks cleanly, enters RESTORE_REACTOR_CINEMATIC
	p2.spawnAt(s.arena, gridToWorld(sw2.gx - 2), gridToWorld(sw2.gz), CARDINAL_DIR.RIGHT);
	p2.beginDriving(s.arena);
	p2.gridState.speed = 20;
	for (let i = 0; i < 60; i++) {
		s.stepHeadlessTick(TICK_DT);
		if (p2.finishedMinigame) break;
	}
	assert.equal(p2.finishedMinigame, true, 'P2 driving on ground onto own key must collect it without jumping');
	assert.equal(p2.gridState.gx, sw2.gx);
	assert.equal(p2.gridState.gz, sw2.gz);
	assert.equal(p2.gridState.speed, 0);
	assert.equal(p2.gridState.airborne, false);
	assert.equal(s.reactorPhase, REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC);

	// Advance through RESTORE_REACTOR_CINEMATIC into RESTORING_CITY
	for (let i = 0; i < 900; i++) {
		s.stepHeadlessTick(TICK_DT);
		if ((s.reactorPhase as REACTOR_PHASE) === REACTOR_PHASE.RESTORING_CITY) break;
	}
	assert.equal(s.reactorPhase, REACTOR_PHASE.RESTORING_CITY);

	// Step through RESTORING_CITY (10s full 360-deg orbit) and verify vehicles stay parked until SESSION_SUMMARY
	let restoreTicks = 0;
	for (let i = 0; i < 600; i++) {
		if (i === 60) {
			s.handleInput(p1.playerId, { turnDir: 1, targetDir: null, jump: true, speedup: true });
			s.handleRewind(p2.playerId, 3.0);
			s.handleRespawn(p1.playerId);
		}
		s.stepHeadlessTick(TICK_DT);
		restoreTicks++;
		if ((s.reactorPhase as REACTOR_PHASE) === REACTOR_PHASE.SESSION_SUMMARY) break;
		assert.equal(p1.gridState.speed, 0, 'P1 must stay parked during RESTORING_CITY');
		assert.equal(p2.gridState.speed, 0, 'P2 must stay parked during RESTORING_CITY');
		assert.equal(p1.gridState.gx, sw1.gx);
		assert.equal(p1.gridState.gz, sw1.gz);
	}
	assert.equal(s.reactorPhase, REACTOR_PHASE.SESSION_SUMMARY, 'Must enter SESSION_SUMMARY immediately after 360-deg RESTORING_CITY orbit');
	const restoreSec = restoreTicks * TICK_DT;
	assert.ok(
		Math.abs(restoreSec - CITY_RESTORE_DURATION) < 0.2,
		`RESTORING_CITY lasted ${restoreSec.toFixed(2)}s, expected ${CITY_RESTORE_DURATION}s`
	);

	s.dispose();
	console.log('[PASS] Restore key parking, immediate trail clear, parked RESTORING_CITY 360-deg orbit & SESSION_SUMMARY transition verified.');
}

function testSpireArrivalWithBlockedCellBehind(): void {
	const s = new GameSession('test_spire_blocked_behind', PUBLIC_SESSION_RULES, false);
	const p1 = s.addPlayer(null, 'YELLOW', AVAILABLE_COLORS[2], 'PROTOTYPE', 'STANDARD', 'sb1', 'manual', 0, '127.0.0.1', false)!;
	const p2 = s.addPlayer(null, 'BLUE', AVAILABLE_COLORS[1], 'PROTOTYPE', 'STANDARD', 'sb2', 'manual', 0, '127.0.0.1', false)!;
	p1.state = VEHICLE_STATE.DRIVING;
	p1.materializeFraction = 1.0;
	p2.state = VEHICLE_STATE.DRIVING;
	p2.materializeFraction = 1.0;

	// Start Sector 0 mini-game and advance to active racing
	s.startMinigameRound(0, true);
	for (let i = 0; i < 600 && (s.reactorPhase !== REACTOR_PHASE.MINIGAME_ACTIVE || !s.minigameRaceStarted); i++) {
		s.stepHeadlessTick(TICK_DT);
	}
	assert.equal(s.reactorPhase, REACTOR_PHASE.MINIGAME_ACTIVE);
	assert.equal(s.minigameRaceStarted, true);

	const spec = PERIMETER_MINIGAMES[0];
	// Advance P1 to Stage 2 (3rd / final spire) where arrival parks the vehicle
	s.minigameSpires[p1.minigameSlot].stage = SPIRES_PER_MINIGAME - 1;
	s.arena.rasterizeMinigameSpires(0, s.minigameSpires);
	const p1Spire = spec.spiresByStage[SPIRES_PER_MINIGAME - 1][p1.minigameSlot];
	assert.ok(p1Spire, 'Expected P1 final stage spire');

	// Verify findSafeSpawn / generic evaluateCollision (selfVehicleId=0) treats spire cells as blocked
	assert.equal(
		s.arena.evaluateCollision(p1Spire.gx, p1Spire.gz, false),
		'ColorMismatch',
		'Generic evaluateCollision (selfVehicleId=0) must treat active spire cell as blocked so findSafeSpawn never spawns on it'
	);

	// 1. Place P2's trail directly 1 cell PAST P1's own yellow spire along P1's driving direction (+X)
	s.arena.clearVehicleTrails(p1.playerId);
	s.arena.clearVehicleTrails(p2.playerId);
	p2.parkAt(s.arena, gridToWorld(10), gridToWorld(10), CARDINAL_DIR.RIGHT);
	s.arena.setGroundVehicleId(p1Spire.gx + 1, p1Spire.gz, p2.playerId);

	// Drive P1 straight onto its own yellow spire with P2's trail 1 cell past the spire
	p1.spawnAt(s.arena, gridToWorld(p1Spire.gx - 2), gridToWorld(p1Spire.gz), CARDINAL_DIR.RIGHT);
	p1.beginDriving(s.arena);
	p1.gridState.speed = 20;
	for (let i = 0; i < 60 && !p1.finishedMinigame && p1.state === VEHICLE_STATE.DRIVING; i++) {
		s.stepHeadlessTick(TICK_DT);
	}
	assert.equal(p1.state, VEHICLE_STATE.DRIVING, 'P1 must NOT crash when another trail sits 1 cell behind P1 own spire');
	assert.equal(p1.finishedMinigame, true, 'P1 must collect own spire and finish cleanly despite trail 1 cell past spire');
	assert.equal(p1.gridState.gx, p1Spire.gx);
	assert.equal(p1.gridState.gz, p1Spire.gz);
	assert.equal(p1.gridState.speed, 0);

	// 2. Also test mid-air jump arrival AND strafing onto own spire with a trail 1 cell behind it
	const s2 = new GameSession('test_spire_blocked_behind_strafe_jump', PUBLIC_SESSION_RULES, false);
	const j1 = s2.addPlayer(null, 'J1', AVAILABLE_COLORS[2], 'PROTOTYPE', 'STANDARD', 'sbj1', 'manual', 0, '127.0.0.1', false)!;
	const j2 = s2.addPlayer(null, 'J2', AVAILABLE_COLORS[1], 'PROTOTYPE', 'STANDARD', 'sbj2', 'manual', 0, '127.0.0.1', false)!;
	j1.state = VEHICLE_STATE.DRIVING;
	j1.materializeFraction = 1.0;
	j2.state = VEHICLE_STATE.DRIVING;
	j2.materializeFraction = 1.0;
	s2.startMinigameRound(0, true);
	for (let i = 0; i < 600 && (s2.reactorPhase !== REACTOR_PHASE.MINIGAME_ACTIVE || !s2.minigameRaceStarted); i++) {
		s2.stepHeadlessTick(TICK_DT);
	}
	s2.minigameSpires[j1.minigameSlot].stage = SPIRES_PER_MINIGAME - 1;
	s2.minigameSpires[j2.minigameSlot].stage = SPIRES_PER_MINIGAME - 1;
	s2.arena.rasterizeMinigameSpires(0, s2.minigameSpires);
	const j1Spire = spec.spiresByStage[SPIRES_PER_MINIGAME - 1][j1.minigameSlot];
	const j2Spire = spec.spiresByStage[SPIRES_PER_MINIGAME - 1][j2.minigameSlot];
	s2.arena.clearAllTrails();
	// Block BOTH ground and air 1 cell past j1Spire (+X), and block ground 1 cell past j2Spire (+X)
	s2.arena.setAirVehicleId(j1Spire.gx + 1, j1Spire.gz, j2.playerId);
	s2.arena.setGroundVehicleId(j1Spire.gx + 1, j1Spire.gz, j2.playerId);
	s2.arena.setGroundVehicleId(j2Spire.gx + 1, j2Spire.gz, j1.playerId);

	// j1 jumps so it crosses j1Spire mid-air (jumpStep=2) with air blocked 1 cell behind it
	j1.spawnAt(s2.arena, gridToWorld(j1Spire.gx - 2), gridToWorld(j1Spire.gz), CARDINAL_DIR.RIGHT);
	j1.beginDriving(s2.arena);
	j1.gridState.speed = 20;
	s2.handleInput(j1.playerId, { turnDir: 0, targetDir: null, jump: true });

	// j2 drives 1 lane North of j2Spire and strafes RIGHT (+Z) onto j2Spire with ground blocked 1 cell behind it
	j2.spawnAt(s2.arena, gridToWorld(j2Spire.gx - 1), gridToWorld(j2Spire.gz - 1), CARDINAL_DIR.RIGHT);
	j2.beginDriving(s2.arena);
	j2.gridState.speed = 20;
	s2.handleInput(j2.playerId, { turnDir: -1, targetDir: null, jump: false, strafe: true });

	for (let i = 0; i < 60 && !(j1.finishedMinigame && j2.finishedMinigame); i++) {
		s2.stepHeadlessTick(TICK_DT);
	}
	assert.equal(j1.state, VEHICLE_STATE.DRIVING, 'Mid-air jumper must NOT crash into air trail 1 cell past own spire');
	assert.equal(j1.finishedMinigame, true, 'Mid-air jumper must collect own spire and park cleanly in mid-air');
	assert.equal(j1.gridState.airborne, true);
	assert.equal(j2.state, VEHICLE_STATE.DRIVING, 'Strafing player must NOT crash into trail 1 cell past own spire');
	assert.equal(j2.finishedMinigame, true, 'Strafing player must collect own spire and park cleanly');

	s.dispose();
	s2.dispose();
	console.log('[PASS] Own-spire arrival (ground, mid-air jump, and strafe) with trail 1 cell behind spire & safe-spawn spire exclusion verified.');
}

function testTrailLengthLimit60Units(): void {
	assert.equal(MAX_TRAIL_INTERSECTIONS, 20);
	assert.equal(MAX_TRAIL_LENGTH, 100);
	assert.equal(FLOOR_TRAIL_INTERSECTIONS, 10);
	assert.equal(FLOOR_TRAIL_LENGTH, 50);
	assert.equal(SPEEDPAD_TRAIL_INTERSECTIONS, 5);
	assert.equal(SPEEDPAD_TRAIL_LENGTH, 25);

	// 1. Straight driving on regular floor > 100 units (28 intersections = 140 units): verify older tail cells vacate
	//    while the active 100-unit span stays solid.
	const arena = new GridArena();
	const v1 = new GridVehicleState(1);
	v1.reset(arena, gridToWorld(20), gridToWorld(20), CARDINAL_DIR.RIGHT);
	v1.speed = 20;
	for (let step = 0; step < 300 && v1.odometer < 140.0; step++) {
		v1.step(arena, 0.05);
	}
	assert.ok(v1.odometer >= 140.0, `Expected odometer >= 140, got ${v1.odometer}`);
	assert.equal(v1.collided, false);
	assert.equal(v1.trailLengthLimit, FLOOR_TRAIL_LENGTH);
	assert.equal(v1.activeTrail.length, FLOOR_TRAIL_INTERSECTIONS, 'Active trail FIFO on regular floor must stay capped at 10 segments (50 units)');

	// At odometer >= 140 (gx=48 claiming 48->49), the oldest segments (gx 20..38) are vacated;
	// active trail segments 39->40 .. 48->49 keep gx 39..49 solid (10 segments = 50 units).
	for (let gx = 20; gx <= 38; gx++) {
		assert.equal(arena.getGroundVehicleId(gx, 20), 0, `Evicted tail cell (${gx},20) must be cleared`);
		assert.equal(arena.evaluateCollision(gx, 20, false, 0, 2), 'None', `Evicted tail cell (${gx},20) must be passable`);
	}
	for (let gx = 39; gx <= 49; gx++) {
		assert.equal(arena.getGroundVehicleId(gx, 20), 1, `Active trail cell (${gx},20) must remain solid`);
		assert.equal(arena.evaluateCollision(gx, 20, false, 0, 2), 'Trail', `Active trail cell (${gx},20) must block vehicles`);
	}

	// 1b. Dynamic trail length transitions: regular floor (100) -> speedpad (50) -> regular floor (100) smoothly (no abrupt truncation!)
	const padArena = new GridArena();
	// Place a long East-West speedpad corridor along gz=30 from gx=45..70 (25 intersections = 125 units)
	padArena.rasterizeSpeedpads([
		{
			id: 1,
			axis: 'x',
			minGX: 45,
			maxGX: 70,
			minGZ: 30,
			maxGZ: 30,
			width: 1,
			length: 26,
			worldCenterX: gridToWorld(57.5),
			worldCenterZ: gridToWorld(30),
			worldLength: 130,
			worldWidth: 5
		}
	]);
	const vp = new GridVehicleState(1);
	vp.reset(padArena, gridToWorld(20), gridToWorld(30), CARDINAL_DIR.RIGHT);
	vp.speed = 20;
	// Drive 120 units on regular floor (gx 20 -> 44, strictly before speedpad at gx=45): full 50-unit trail (10 segments)
	for (let step = 0; step < 400 && vp.gx < 44; step++) {
		vp.step(padArena, 0.025);
	}
	assert.equal(vp.speedpadBoosted, false);
	assert.equal(vp.activeTrail.length, 10, 'Before entering speedpad, trail must be 10 segments (50 units)');
	assert.equal(vp.trailLengthLimit, 50);

	// Drive ~20 units onto speedpad: must smoothly shorten (NO immediate jump to 25!)
	for (let step = 0; step < 200 && vp.gx < 49; step++) {
		vp.step(padArena, 0.025);
	}
	assert.equal(vp.speedpadBoosted, true);
	assert.ok(
		vp.trailLengthLimit > 25 && vp.trailLengthLimit < 40,
		`After ~20u on speedpad, trailLengthLimit must transition smoothly (~30), got ${vp.trailLengthLimit}`
	);
	assert.ok(
		vp.activeTrail.length >= 5 && vp.activeTrail.length < 10,
		`After ~20u on speedpad, activeTrail must shrink gradually, got ${vp.activeTrail.length}`
	);

	// Continue on speedpad to gx=65: must settle cleanly at 25 units (5 segments)
	for (let step = 0; step < 400 && vp.gx < 65; step++) {
		vp.step(padArena, 0.025);
	}
	assert.equal(vp.speedpadBoosted, true);
	assert.equal(vp.trailLengthLimit, SPEEDPAD_TRAIL_LENGTH, 'Sustained speedpad driving must cap trailLengthLimit at 25');
	assert.equal(vp.activeTrail.length, SPEEDPAD_TRAIL_INTERSECTIONS, 'Sustained speedpad driving must cap activeTrail at 5 segments (25 units)');

	// Exit speedpad and drive ~20 units on regular floor: must smoothly grow (~45 units)
	for (let step = 0; step < 400 && vp.gx < 75; step++) {
		vp.step(padArena, 0.025);
	}
	assert.equal(vp.speedpadBoosted, false);
	assert.ok(
		vp.trailLengthLimit > 35 && vp.trailLengthLimit < 50,
		`After exiting speedpad for ~20u, trailLengthLimit must grow smoothly, got ${vp.trailLengthLimit}`
	);
	assert.ok(
		vp.activeTrail.length >= 5 && vp.activeTrail.length < 10,
		`After exiting speedpad for ~20u, activeTrail must grow smoothly, got ${vp.activeTrail.length}`
	);

	// Continue on regular floor to gx=90: must return cleanly to 50 units (10 segments)
	for (let step = 0; step < 600 && vp.gx < 90; step++) {
		vp.step(padArena, 0.025);
	}
	assert.equal(vp.trailLengthLimit, FLOOR_TRAIL_LENGTH, 'Sustained regular floor driving must restore trailLengthLimit to 50');
	assert.equal(vp.activeTrail.length, FLOOR_TRAIL_INTERSECTIONS, 'Sustained regular floor driving must restore activeTrail to 10 segments (50 units)');

	// Followed by a Seeker: limit smoothly grows 50 -> 100 (20 segments), then shrinks back once it is gone.
	vp.seekerBoost = true;
	for (let step = 0; step < 400 && vp.gx < 95; step++) {
		vp.step(padArena, 0.025);
	}
	assert.ok(
		vp.trailLengthLimit > 60 && vp.trailLengthLimit < 90,
		`With a Seeker the limit must grow smoothly toward 100, got ${vp.trailLengthLimit}`
	);
	for (let step = 0; step < 600 && vp.gx < 105; step++) {
		vp.step(padArena, 0.025);
	}
	assert.equal(vp.trailLengthLimit, MAX_TRAIL_LENGTH, 'Sustained driving with a Seeker must reach trailLengthLimit 100');
	assert.equal(vp.activeTrail.length, MAX_TRAIL_INTERSECTIONS, 'Trail with a Seeker must reach 20 segments (100 units)');
	vp.seekerBoost = false;
	for (let step = 0; step < 800 && vp.gx < 125; step++) {
		vp.step(padArena, 0.025);
	}
	assert.equal(vp.trailLengthLimit, FLOOR_TRAIL_LENGTH, 'Losing the Seeker must smoothly return the limit to 50');
	assert.equal(vp.activeTrail.length, FLOOR_TRAIL_INTERSECTIONS);

	// 2. Jump arch trail cleanup: jumping early then driving > 100 units clears all airborne cells & ramp bits
	const arenaAir = new GridArena();
	const vAir = new GridVehicleState(1);
	vAir.reset(arenaAir, gridToWorld(20), gridToWorld(25), CARDINAL_DIR.RIGHT);
	vAir.speed = 20;
	vAir.handleRequest({ turnDir: 0, targetDir: null, jump: true });
	for (let step = 0; step < 360 && vAir.odometer < 150.0; step++) {
		vAir.step(arenaAir, 0.05);
	}
	assert.equal(vAir.collided, false);
	for (let gx = 20; gx <= 28; gx++) {
		assert.equal(arenaAir.getGroundVehicleId(gx, 25), 0, `Old ground cell (${gx},25) after jump must clear`);
		assert.equal(arenaAir.getAirVehicleId(gx, 25), 0, `Old airborne cell (${gx},25) after jump must clear`);
		assert.equal(arenaAir.getFlags(gx, 25) & TRAIL_BITS_MASK, 0, `All trail/ramp bits at (${gx},25) must clear`);
	}

	// 3. Live GameSession: verify snapshot trail length <= 100 units AND rewinding past the evicted tail
	//    never corrupts another player's claim on a previously evicted cell.
	const session = new GameSession('test_trail_limit_100', OPEN_SESSION_RULES, false);
	session.arena.clearObstacles();
	for (const b of BUILDING_FOOTPRINTS) session.arena.clearBuildingFootprint(b);
	session.arena.rasterizeShortWalls(generateShortWallCells(BUILDING_FOOTPRINTS), false);
	session.arena.rasterizePowerCollectors(false);
	session.arena.rasterizeCenterpieces(false);

	const p1 = session.addPlayer(null, 'P1', AVAILABLE_COLORS[0], 'PROTOTYPE', 'STANDARD', 'tl1', 'manual', 0, '127.0.0.1', false)!;
	const p2 = session.addPlayer(null, 'P2', AVAILABLE_COLORS[1], 'PROTOTYPE', 'STANDARD', 'tl2', 'manual', 0, '127.0.0.1', false)!;
	p1.spawnAt(session.arena, gridToWorld(20), gridToWorld(30), CARDINAL_DIR.RIGHT);
	p1.beginDriving(session.arena);
	p1.gridState.speed = 20;
	p2.parkAt(session.arena, gridToWorld(150), gridToWorld(150), CARDINAL_DIR.RIGHT);

	// Drive P1 straight for ~140 units (28 intersections, off speedpad)
	for (let t = 0; t < 480 && p1.gridState.odometer < 140.0; t++) {
		session.stepHeadlessTick(TICK_DT);
	}
	assert.equal(p1.state, VEHICLE_STATE.DRIVING);
	assert.ok(p1.gridState.odometer >= 140.0);
	assert.equal(session.arena.getGroundVehicleId(22, 30), 0, 'Cell (22,30) must already be evicted');

	const snap = p1.toSnapshot(session.arena);
	const snapTrailLen = snap.trailSegments.reduce(
		(acc, seg) => acc + Math.hypot(seg.endX - seg.startX, seg.endZ - seg.startZ),
		0
	);
	assert.ok(
		snapTrailLen <= FLOOR_TRAIL_LENGTH + 0.05 && snapTrailLen >= FLOOR_TRAIL_LENGTH - 0.05,
		`Expected snapshot trail length ~50.0 units, got ${snapTrailLen.toFixed(3)}`
	);

	// P2 claims the evicted segment (22,30) -> (23,30); now P1 rewinds all the way past its 100-unit tail!
	session.arena.setGroundVehicleId(22, 30, p2.playerId);
	session.arena.setGroundVehicleId(23, 30, p2.playerId);
	session.arena.setSegmentLevelEdge(22, 30, 23, 30, false);

	const odoBeforeRewind = p1.gridState.odometer;
	session.handleRewind(p1.playerId, 10.0); // Rewind to oldest retained history (~32 intersections = 160u back -> past evicted tail)
	assert.ok(p1.gridState.odometer < odoBeforeRewind - FLOOR_TRAIL_LENGTH, 'Expected P1 to rewind past its 50-unit tail');
	assert.equal(p1.gridState.activeTrail.length, 0, 'Rewinding past evicted tail must leave activeTrail empty');
	assert.equal(session.arena.getGroundVehicleId(22, 30), p2.playerId, 'P1 rewind must NOT clear P2 claim on evicted cell (22,30)');
	assert.equal(session.arena.getGroundVehicleId(23, 30), p2.playerId, 'P1 rewind must NOT clear P2 claim on evicted cell (23,30)');
	assert.ok(session.arena.hasIncidentEdge(22, 30, false), 'P1 rewind must NOT clear P2 edge bit on evicted cell (22,30)');

	// Snapshot right after rewinding past tail must have 0-length trail
	const snapAfterRewind = p1.toSnapshot(session.arena);
	const lenAfterRewind = snapAfterRewind.trailSegments.reduce(
		(acc, seg) => acc + Math.hypot(seg.endX - seg.startX, seg.endZ - seg.startZ),
		0
	);
	assert.ok(lenAfterRewind <= 0.05, `Expected 0-length snapshot trail after rewinding past tail, got ${lenAfterRewind}`);

	session.dispose();
	console.log('[PASS] Dynamic trail length (25u speedpad / 50u floor / 100u with a Seeker): smooth shrink/grow transitions, ground/air tail eviction, snapshot trimming & safe rewind verified.');
}

function testWormHuntMechanics(): void {
	const session = new GameSession('test_worm_hunt', OPEN_SESSION_RULES, false);
	const p1 = session.addPlayer(null, 'P1', AVAILABLE_COLORS[0], 'PROTOTYPE', 'STANDARD', 'w1', 'manual', 0, '127.0.0.1', false)!;
	const p2 = session.addPlayer(null, 'P2', AVAILABLE_COLORS[1], 'PROTOTYPE', 'STANDARD', 'w2', 'manual', 0, '127.0.0.1', false)!;
	p1.state = VEHICLE_STATE.DRIVING;
	p2.state = VEHICLE_STATE.DRIVING;
	p1.materializeFraction = 1.0;
	p2.materializeFraction = 1.0;

	// Clear all 16 squares (as during POWER_DOWN) and launch Worm Round 0 (NE inner quadrant)
	session.poweredSquaresMask = 0;
	for (let sq = 0; sq < TOTAL_GRID_SQUARES; sq++) {
		session.arena.setSquareBuildingsActive(BUILDING_FOOTPRINTS, sq, false);
	}
	session.startWormRound(0);
	assert.equal(session.reactorPhase, REACTOR_PHASE.WORM_ROUND_ACTIVE);
	assert.equal(session.minigameRound, 0);
	assert.equal(session.worms.length, 2 * getWormsPerPlayerForRound(0), '2 active players at Round 0 start must spawn exactly 4 worms (2/player)');

	// Verify mid-round player join does NOT spawn additional worms
	const p3 = session.addPlayer(null, 'P3', AVAILABLE_COLORS[2], 'PROTOTYPE', 'STANDARD', 'w3', 'manual', 0, '127.0.0.1', false)!;
	p3.state = VEHICLE_STATE.DRIVING;
	assert.equal(session.worms.length, 4, 'Joining mid-worm-round must NOT add more worms');

	// Verify staggered 20s sky-drop delays & strictly valid NE inner-quadrant cells (no speedpads, no forcefield, no collector)
	const delays = session.worms.map((w) => w.fallDelaySec);
	assert.ok(Math.min(...delays) < 1.0, 'First worm should begin falling promptly');
	assert.ok(
		Math.max(...delays) + WORM_FALL_DURATION_SEC <= WORM_DROP_WINDOW_SEC + 0.05,
		'All worms must touch down within the 20s drop window'
	);
	const assertWormClearance = (gx: number, gz: number, context: string): void => {
		const clr = WORM_HAZARD_CLEARANCE_GRID - 1;
		for (let dz = -clr; dz <= clr; dz++) {
			for (let dx = -clr; dx <= clr; dx++) {
				assert.ok(
					!session.arena.hasSpeedpad(gx + dx, gz + dz),
					`${context}: cell (${gx},${gz}) within ${WORM_HAZARD_CLEARANCE_GRID} intersections of speedpad at (${gx + dx},${gz + dz})`
				);
				assert.ok(
					!session.arena.hasTallObstacle(gx + dx, gz + dz),
					`${context}: cell (${gx},${gz}) within ${WORM_HAZARD_CLEARANCE_GRID} intersections of fixed structure at (${gx + dx},${gz + dz})`
				);
			}
		}
	};

	// Direct boundary assertions for 3-intersection clearance from speedpads, Reactor ring, and Power Collector
	assert.equal(session.isValidWormCell(0, 125, 54), false, 'Distance 2 from North speedpad (gz=52) must be invalid');
	assert.equal(session.isValidWormCell(0, 125, 55), true, 'Distance 3 from North speedpad (gz=52) must be valid');
	assert.equal(session.isValidWormCell(0, 146, 75), false, 'Distance 2 from East speedpad (gx=148) must be invalid');
	assert.equal(session.isValidWormCell(0, 145, 75), true, 'Distance 3 from East speedpad (gx=148) must be valid');
	assert.equal(session.isValidWormCell(0, 121, 85), false, 'Distance 2 from Reactor speedpad ring (gx=119) must be invalid');
	assert.equal(session.isValidWormCell(0, 122, 85), true, 'Distance 3 from Reactor speedpad ring (gx=119) must be valid');
	assert.equal(session.isValidWormCell(0, 129, 75), false, 'Distance 2 from NE Power Collector edge (127,75) must be invalid');
	assert.equal(session.isValidWormCell(0, 130, 75), true, 'Distance 3 from NE Power Collector edge (127,75) must be valid');

	for (const w of session.worms) {
		assert.equal(w.state, 'falling');
		assert.ok(isGridInWormInnerQuadrant(0, w.gx, w.gz), `Worm (${w.gx},${w.gz}) outside NE inner quadrant`);
		assert.ok(!isGridInReactorNoTrailZone(w.gx, w.gz), 'Worm must not spawn inside forcefield');
		assertWormClearance(w.gx, w.gz, 'spawn head');
		assertWormClearance(w.prevGX, w.prevGZ, 'spawn tail');
		assert.ok(!isGridInsidePowerCollector(w.gx, w.gz, WORM_HAZARD_CLEARANCE_GRID - 1), 'Worm must stay >=3 cells from Power Collector');
	}

	// Keep vehicles parked out of the way while all worms land & take several Slinky steps
	p1.parkAt(session.arena, gridToWorld(155), gridToWorld(75), CARDINAL_DIR.RIGHT);
	p2.parkAt(session.arena, gridToWorld(155), gridToWorld(77), CARDINAL_DIR.RIGHT);
	p3.parkAt(session.arena, gridToWorld(155), gridToWorld(79), CARDINAL_DIR.RIGHT);

	for (let t = 0; t < Math.ceil((WORM_DROP_WINDOW_SEC + 4.0) / TICK_DT); t++) {
		session.stepHeadlessTick(TICK_DT);
	}
	assert.ok(session.worms.every((w) => w.state === 'active'), 'All worms should be landed & active after drop window');
	assert.ok(session.worms.some((w) => w.stepCount >= 1), 'Active worms must take Slinky steps');
	for (const w of session.worms) {
		assert.equal(Math.abs(w.gx - w.prevGX) + Math.abs(w.gz - w.prevGZ), 1, 'Each worm step must connect adjacent intersections');
		assert.ok(isGridInWormInnerQuadrant(0, w.gx, w.gz) && !isGridInReactorNoTrailZone(w.gx, w.gz));
		assertWormClearance(w.gx, w.gz, 'stepped head');
		assertWormClearance(w.prevGX, w.prevGZ, 'stepped tail');
		assert.ok(session.arena.hasObstacle(w.gx, w.gz), 'Grounded active worm must stamp jumpable OBSTACLE_LOW_BIT');
	}

	// Verify ground contact with worm crashes vehicle (Obstacle) while jumping clears it cleanly
	const wHit = session.worms[0];
	assert.equal(session.arena.evaluateCollision(wHit.gx, wHit.gz, false, 0, p1.playerId), 'Obstacle');
	assert.equal(session.arena.evaluateCollision(wHit.gx, wHit.gz, true, 0, p1.playerId), 'None');

	// Verify incomplete U-shape / 5-unit gap trail does NOT transform worms, whereas closed trail loop transforms ALL enclosed worms simultaneously
	const w0 = session.worms[0];
	const w1 = session.worms[1];
	// Position w0 and w1 side-by-side inside a clean 3x2 / 3x3 lasso region at (135..136, 65..66)
	session.arena.clearAllTrails();
	w0.gx = 135; w0.gz = 65; w0.prevGX = 136; w0.prevGZ = 65; w0.state = 'active';
	w1.gx = 135; w1.gz = 66; w1.prevGX = 136; w1.prevGZ = 66; w1.state = 'active';
	(session as any).refreshWormArenaHazards();

	// Verify jumping directly lengthwise over a worm (e.g. Guardian/AutoJump auto-jump!) does NOT transform it
	const stampEdge = (ax: number, az: number, bx: number, bz: number, airA = false, airB = false, pid = p1.playerId): void => {
		if (airA) session.arena.setAirVehicleId(ax, az, pid); else session.arena.setGroundVehicleId(ax, az, pid);
		if (airB) session.arena.setAirVehicleId(bx, bz, pid); else session.arena.setGroundVehicleId(bx, bz, pid);
		if (airA !== airB) session.arena.setSegmentRamp(ax, az, airA, bx, bz, airB);
		else session.arena.setSegmentLevelEdge(ax, az, bx, bz, airA);
	};
	stampEdge(134, 65, 135, 65, false, true);
	stampEdge(135, 65, 136, 65, true, true);
	stampEdge(136, 65, 137, 65, true, true);
	stampEdge(137, 65, 138, 65, true, false);
	assert.deepEqual(session.checkWormLassoEnclosures(), [], 'Jumping directly lengthwise over a worm must NOT transform it');
	assert.equal(w0.state, 'active', 'Worm jumped over directly must remain active');
	session.arena.clearAllTrails();

	// Draw rectangle x in [134..137], z in [64..67] EXCEPT leaving a single 5-unit open gap (134,65)->(134,64)
	for (let x = 134; x < 137; x++) stampEdge(x, 64, x + 1, 64);
	for (let z = 64; z < 67; z++) stampEdge(137, z, 137, z + 1);
	for (let x = 137; x > 134; x--) stampEdge(x, 67, x - 1, 67);
	stampEdge(134, 67, 134, 66);
	stampEdge(134, 66, 134, 65);
	// Even though (134,65) and (134,64) are adjacent cells with trails, the edge between them is OPEN -> MUST NOT CAPTURE!
	assert.deepEqual(session.checkWormLassoEnclosures(), [], 'Trail loop with a 5-unit open edge gap must NOT capture worms');

	// Now jump-close the final edge (134,65) ground -> (134,64) air! Both w0 and w1 must transform simultaneously with 0 lasso points!
	const p1ScoreBeforeLasso = p1.score;
	stampEdge(134, 65, 134, 64, false, true);
	const captured = session.checkWormLassoEnclosures();
	assert.deepEqual(captured.sort((a, b) => a - b), [0, 1], 'Jump-closed loop must simultaneously capture all enclosed worms');
	assert.equal(w0.state, 'transforming');
	assert.equal(w1.state, 'transforming');
	assert.equal(p1.score, p1ScoreBeforeLasso, 'Lassoing worms must award 0 bonus points');
	assert.ok(!session.arena.hasObstacle(w0.gx, w0.gz), 'Transforming worm must clear its ground OBSTACLE_LOW_BIT hazard');

	// Verify incomplete U-shape resting against the North speedpad (gz=52) does NOT capture a worm on gz=53
	const w2 = session.worms[2];
	w2.gx = 120; w2.gz = 53; w2.prevGX = 121; w2.prevGZ = 53; w2.state = 'active';
	stampEdge(119, 53, 119, 54);
	stampEdge(119, 54, 120, 54);
	stampEdge(120, 54, 121, 54);
	stampEdge(121, 54, 122, 54);
	stampEdge(122, 54, 122, 53);
	assert.deepEqual(session.checkWormLassoEnclosures(), [], 'Speedpad border must NOT count as a closed lasso wall');

	// Step WORM_TRANSFORM_DURATION_SEC (1.0s) -> w0 & w1 become white spires collectable by ANY player (no color lock!)
	for (let t = 0; t < Math.ceil((WORM_TRANSFORM_DURATION_SEC + 0.1) / TICK_DT); t++) {
		session.stepHeadlessTick(TICK_DT);
	}
	assert.equal(w0.state, 'spire');
	assert.equal(w1.state, 'spire');

	// P3 (who joined mid-round and didn't draw the lasso!) collects w0's white spire at 20 m/s -> 1,000 pts!
	const p3ScoreBefore = p3.score;
	(session as any).tryCollectWormSpire(p3, w0.gx, w0.gz, 20.0);
	assert.equal(w0.state, 'collected');
	assert.equal(p3.score - p3ScoreBefore, WORM_SPIRE_POINTS, `Collecting white worm spire at 20 m/s must award ${WORM_SPIRE_POINTS} pts`);

	// Verify binary state_tick header encodes REACTOR_PHASE.WORM_ROUND_ACTIVE (13) cleanly
	const binBuf = new ArrayBuffer(STATE_TICK_HEADER_BYTES);
	const binView = new DataView(binBuf);
	writeStateTickHeader(binView, 0, 0, 777, 0, 0, REACTOR_PHASE.WORM_ROUND_ACTIVE, 0, 0, 3.5, undefined, 0);
	const decoded = decodeStateTickBinary(binView, STATE_TICK_HEADER_BYTES)!;
	assert.equal(decoded.reactorPhase, REACTOR_PHASE.WORM_ROUND_ACTIVE);
	assert.equal(decoded.minigameRound, 0);

	// Collect all remaining spires in Worm Round 0 (NE) -> powers up & restores the 3 NE outer perimeter squares [1,2,3],
	// holds for WORM_OUTRO_RESTORE_DURATION_SEC (4.0s), then advances cleanly to NE Perimeter Mini-Game Round 0
	const neOuterSquares = PERIMETER_MINIGAMES[0].targetSquares; // [1, 2, 3]
	const neInnerSq = getInnerSquareIndexForRound(0); // 12
	const seOuterSquares = PERIMETER_MINIGAMES[1].targetSquares; // [4, 5, 6]
	const neOuterBldg = BUILDING_FOOTPRINTS.find((b) => b.squareIndex === neOuterSquares[0])!;
	const neOuterBldgGX = Math.round(((neOuterBldg.minX + neOuterBldg.maxX) * 0.5) / GRID_SPACING) + 100;
	const neOuterBldgGZ = Math.round(((neOuterBldg.minZ + neOuterBldg.maxZ) * 0.5) / GRID_SPACING) + 100;
	for (const sq of neOuterSquares) {
		assert.equal((session.poweredSquaresMask & (1 << sq)) !== 0, false, `NE outer square ${sq} starts dark before NE worm spires finish`);
	}
	assert.equal(session.arena.hasTallObstacle(neOuterBldgGX, neOuterBldgGZ), false, 'NE outer building must be sunken before NE worm spires finish');

	// Position players directly on/adjacent to newly-rising NE outer square buildings before final worm spire:
	// P1 inside outer sq 1 building footprint, P2 inside outer sq 2 building footprint, P3 1 cell outside outer sq 1 building facing directly into it
	const sq1Bldg = BUILDING_FOOTPRINTS.find((b) => b.squareIndex === 1)!;
	const sq2Bldg = BUILDING_FOOTPRINTS.find((b) => b.squareIndex === 2)!;
	const sq1CenterGX = Math.round(((sq1Bldg.minX + sq1Bldg.maxX) * 0.5) / GRID_SPACING) + 100;
	const sq1CenterGZ = Math.round(((sq1Bldg.minZ + sq1Bldg.maxZ) * 0.5) / GRID_SPACING) + 100;
	const sq2CenterGX = Math.round(((sq2Bldg.minX + sq2Bldg.maxX) * 0.5) / GRID_SPACING) + 100;
	const sq2CenterGZ = Math.round(((sq2Bldg.minZ + sq2Bldg.maxZ) * 0.5) / GRID_SPACING) + 100;
	const sq1NorthEdgeGZ = Math.floor(sq1Bldg.minZ / GRID_SPACING) + 100 - 1;
	p1.parkAt(session.arena, gridToWorld(sq1CenterGX), gridToWorld(sq1CenterGZ), CARDINAL_DIR.RIGHT);
	p2.parkAt(session.arena, gridToWorld(sq2CenterGX), gridToWorld(sq2CenterGZ), CARDINAL_DIR.RIGHT);
	p3.parkAt(session.arena, gridToWorld(sq1CenterGX), gridToWorld(sq1NorthEdgeGZ), CARDINAL_DIR.DOWN);

	for (const w of session.worms) {
		if (w.state !== 'collected') {
			w.state = 'spire';
			(session as any).tryCollectWormSpire(p2, w.gx, w.gz, 20.0);
		}
	}
	assert.equal(session.reactorPhase, REACTOR_PHASE.WORM_ROUND_ACTIVE, 'Must hold briefly in WORM_ROUND_ACTIVE while final spire arcs to collector & 3 outer squares restore');
	for (const sq of neOuterSquares) {
		assert.ok((session.poweredSquaresMask & (1 << sq)) !== 0, `Clearing Worm Round 0 must immediately power up NE outer square ${sq}`);
	}
	assert.equal((session.poweredSquaresMask & (1 << neInnerSq)) !== 0, false, 'NE inner square must stay dark until NE perimeter spire race finishes');
	for (const sq of seOuterSquares) {
		assert.equal((session.poweredSquaresMask & (1 << sq)) !== 0, false, `SE outer square ${sq} must remain dark until Worm Round 1 finishes`);
	}
	assert.equal(session.arena.hasTallObstacle(neOuterBldgGX, neOuterBldgGZ), true, 'NE outer square buildings must activate on NE worm spire completion');

	for (let t = 0; t < Math.ceil((WORM_OUTRO_RESTORE_DURATION_SEC + 0.2) / TICK_DT); t++) {
		session.stepHeadlessTick(TICK_DT);
		if ((session.reactorPhase as REACTOR_PHASE) !== REACTOR_PHASE.WORM_ROUND_ACTIVE) break;
	}
	assert.equal(session.reactorPhase, REACTOR_PHASE.MINIGAME_INTRO_CINEMATIC, 'After outro hold, Worm Round 0 must start NE Perimeter Mini-Game Round 0');
	assert.equal(session.minigameRound, 0);

	// Verify all 3 players were nudged/oriented with >= 6 clear runway intersections & survive >= 1.0s after cinematic + GO!
	for (const pl of [p1, p2, p3]) {
		assert.equal(session.arena.hasTallObstacle(pl.gridState.gx, pl.gridState.gz), false, `${pl.name} must not remain inside risen building`);
		let cx = pl.gridState.gx;
		let cz = pl.gridState.gz;
		let runway = 0;
		for (let step = 1; step <= 6; step++) {
			const nxt = session.arena.stepGridCoord(cx, cz, pl.gridState.cardinalDir);
			if (session.arena.evaluateCollision(nxt.gx, nxt.gz, false, 0, pl.playerId) !== 'None') break;
			cx = nxt.gx;
			cz = nxt.gz;
			runway = step;
		}
		assert.ok(runway >= 6, `${pl.name} parked at (${pl.gridState.gx},${pl.gridState.gz}) dir=${pl.gridState.cardinalDir} must have >= 6 runway cells, got ${runway}`);
	}
	// Advance through intro cinematic -> pre-GO countdown -> 1.0s of active driving (including P3 tapping a blocked opening turn!)
	for (let t = 0; t < Math.ceil(12.0 / TICK_DT); t++) {
		session.stepHeadlessTick(TICK_DT);
		if (session.reactorPhase === REACTOR_PHASE.MINIGAME_ACTIVE && !session.minigameRaceStarted && p3.gridState.turnQueue.length === 0) {
			session.handleInput(p3.playerId, { targetDir: CARDINAL_DIR.DOWN });
		}
		if (session.reactorPhase === REACTOR_PHASE.MINIGAME_ACTIVE && session.minigameRaceStarted) break;
	}
	assert.equal(session.reactorPhase, REACTOR_PHASE.MINIGAME_ACTIVE);
	assert.equal(session.minigameRaceStarted, true);
	for (let t = 0; t < Math.ceil(1.0 / TICK_DT); t++) {
		session.stepHeadlessTick(TICK_DT);
	}
	for (const pl of [p1, p2, p3]) {
		assert.equal(pl.gridState.collided, false, `${pl.name} must NOT immediately crash after building nudge + cinematic launch (reason=${pl.gridState.collisionReason})`);
		assert.equal(pl.state, VEHICLE_STATE.DRIVING, `${pl.name} must still be driving cleanly 1s after launch`);
	}

	// Verify Worm Round 3 (NW, final worm round) restores NW outer squares [10,11,0] and advances to NW Mini-Game Round 3,
	// whose outro restores NW inner square (15) and enters RESTORE_CHARGES_CINEMATIC
	const nwOuterSquares = PERIMETER_MINIGAMES[MINIGAME_ROUND_COUNT - 1].targetSquares; // [10, 11, 0]
	const nwInnerSq = getInnerSquareIndexForRound(MINIGAME_ROUND_COUNT - 1); // 15
	for (const sq of nwOuterSquares) {
		session.poweredSquaresMask &= ~(1 << sq);
		session.arena.setSquareBuildingsActive(BUILDING_FOOTPRINTS, sq, false);
	}
	session.poweredSquaresMask &= ~(1 << nwInnerSq);
	session.arena.setSquareBuildingsActive(BUILDING_FOOTPRINTS, nwInnerSq, false);
	session.startWormRound(MINIGAME_ROUND_COUNT - 1);
	assert.equal(session.reactorPhase, REACTOR_PHASE.WORM_ROUND_ACTIVE);
	assert.equal(session.minigameRound, MINIGAME_ROUND_COUNT - 1);
	for (const w of session.worms) {
		w.state = 'spire';
		(session as any).tryCollectWormSpire(p1, w.gx, w.gz, 20.0);
	}
	for (const sq of nwOuterSquares) {
		assert.ok((session.poweredSquaresMask & (1 << sq)) !== 0, `Clearing Worm Round 3 must power up NW outer square ${sq}`);
	}
	for (let t = 0; t < Math.ceil((WORM_OUTRO_RESTORE_DURATION_SEC + 0.2) / TICK_DT); t++) {
		session.stepHeadlessTick(TICK_DT);
		if ((session.reactorPhase as REACTOR_PHASE) !== REACTOR_PHASE.WORM_ROUND_ACTIVE) break;
	}
	assert.equal(session.reactorPhase, REACTOR_PHASE.MINIGAME_INTRO_CINEMATIC, 'Clearing Worm Round 3 must advance to NW Perimeter Mini-Game Round 3');
	assert.equal(session.minigameRound, MINIGAME_ROUND_COUNT - 1);
	(session as any).finishMinigameRound();
	assert.equal(session.reactorPhase, REACTOR_PHASE.MINIGAME_OUTRO_POWERUP);
	assert.equal(session.minigameRisingSquare, nwInnerSq, 'Finishing NW Perimeter Mini-Game Round 3 must raise NW inner square (15)');
	assert.ok((session.poweredSquaresMask & (1 << nwInnerSq)) !== 0, 'Finishing NW Perimeter Mini-Game Round 3 must power up NW inner square (15)');
	session.collapseElapsedSec = 9.99;
	session.stepHeadlessTick(TICK_DT);
	assert.equal(session.reactorPhase, REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC, 'Finishing Round 3 outro must enter RESTORE_CHARGES_CINEMATIC');
	assert.equal(session.poweredSquaresMask, ALL_SQUARES_POWERED_MASK, 'All 16 squares must be powered entering RESTORE_CHARGES_CINEMATIC');

	session.dispose();
	console.log('[PASS] Grid Worm Hunt mechanics: 4/player spawn (no mid-round extras), 20s sky-drop, bounds/hazards, edge-exact jump-closed lasso, multi-capture, collector launch, 3-outer-square restore & inner-square perimeter race transitions verified.');
}

function testSeekerMechanics(): void {
	const session = new GameSession('test_seekers', OPEN_SESSION_RULES, false);
	const join = (n: number) =>
		session.addPlayer(null, `P${n}`, AVAILABLE_COLORS[n - 1], 'PROTOTYPE', 'STANDARD', `s${n}`, 'manual', 0, '127.0.0.1', false)!;
	const p1 = join(1);
	const p2 = join(2);
	for (const p of [p1, p2]) {
		p.state = VEHICLE_STATE.DRIVING;
		p.materializeFraction = 1.0;
	}
	session.poweredSquaresMask = 0;
	for (let sq = 0; sq < TOTAL_GRID_SQUARES; sq++) {
		session.arena.setSquareBuildingsActive(BUILDING_FOOTPRINTS, sq, false);
	}

	const sent: any[] = [];
	const realBroadcast = session.broadcast.bind(session);
	session.broadcast = (payload: any): void => {
		if (payload.type === 'seeker_update') sent.push(payload);
		realBroadcast(payload);
	};
	const reasons = (): string[] => sent.flatMap((m) => m.events.map((e: any) => e.reason));
	const ownerOf = (id: number): number => session.seekers[id].ownerId;

	session.startWormRound(0);
	assert.equal(session.seekers.length, 2, 'Each of the 2 riders must get a Seeker');
	assert.ok(session.seekers.every((s) => s.ownerId === 0), 'Seekers must start out ignoring everyone');
	assert.equal(session.getReactorSyncState().seekers.length, 2, 'Joining clients must be told about the Seekers');

	// Free Seekers keep to the quadrant's open floor, glide smoothly and never touch the arena
	p1.parkAt(session.arena, gridToWorld(20), gridToWorld(20), CARDINAL_DIR.RIGHT);
	p2.parkAt(session.arena, gridToWorld(20), gridToWorld(24), CARDINAL_DIR.RIGHT);
	const seekerXZ = (id: number): [number, number] => {
		const s = session.seekers[id];
		const u = Math.min(1, s.legElapsedSec / s.legDurationSec);
		return [s.fromX + (s.toX - s.fromX) * u, s.fromZ + (s.toZ - s.fromZ) * u];
	};
	let last = [seekerXZ(0), seekerXZ(1)];
	for (let t = 0; t < 60 / TICK_DT; t++) {
		session.stepHeadlessTick(TICK_DT);
		for (let id = 0; id < 2; id++) {
			const [x, z] = seekerXZ(id);
			const gx = worldToGrid(x);
			const gz = worldToGrid(z);
			assert.ok(isGridInWormInnerQuadrant(0, gx, gz) && !isGridInReactorNoTrailZone(gx, gz), `Seeker ${id} strayed to (${gx},${gz})`);
			assert.ok(!session.arena.hasTallObstacle(gx, gz), `Seeker ${id} flew into a structure at (${gx},${gz})`);
			const moved = Math.hypot(x - last[id][0], z - last[id][1]);
			assert.ok(moved <= SEEKER_ROAM_SPEED * TICK_DT + 0.01, `Seeker ${id} jumped ${moved.toFixed(2)}u in one tick`);
			last[id] = [x, z];
		}
	}
	assert.ok(reasons().filter((r) => r === 'roam').length >= 10, 'Free Seekers must keep choosing new places to go');
	assert.ok(session.seekers.every((s) => s.ownerId === 0), 'Nobody came near, so nobody may be followed');

	// Hold the Seekers and worms still so that each rule can be checked on its own
	const place = (id: number, gx: number, gz: number): void => {
		Object.assign(session.seekers[id], {
			fromX: gridToWorld(gx), toX: gridToWorld(gx), fromZ: gridToWorld(gz), toZ: gridToWorld(gz), legElapsedSec: 0, legDurationSec: 1e6
		});
	};
	const start = (p: typeof p1, gx: number, gz: number): void => {
		p.spawnAt(session.arena, gridToWorld(gx), gridToWorld(gz), CARDINAL_DIR.RIGHT);
		p.beginDriving(session.arena);
		p.gridState.speed = 20;
	};
	const run = (seconds: number): void => {
		for (let t = 0; t < seconds / TICK_DT; t++) session.stepHeadlessTick(TICK_DT);
	};
	const jump = (p: typeof p1): void => session.handleInput(p.playerId, { turnDir: 0, targetDir: null, jump: true });
	for (const w of session.worms) {
		Object.assign(w, { state: 'falling', fallDelaySec: 1e6, fallElapsedSec: 0 });
	}
	(session as any).refreshWormArenaHazards();
	session.arena.clearAllTrails();
	place(0, 120, 60);
	place(1, 120, 92);

	// Driving right under it is not enough, and neither is a jump far away
	start(p1, 108, 60);
	run(4);
	assert.ok(p1.gridState.gx > 122, 'P1 must have driven past the Seeker');
	assert.equal(ownerOf(0), 0, 'Passing by without jumping must not win a Seeker over');
	jump(p1);
	run(1);
	assert.equal(ownerOf(0), 0, `A jump farther than ${SEEKER_BEFRIEND_RADIUS}u away must not win a Seeker over`);
	assert.equal(p1.gridState.trailLengthLimit, FLOOR_TRAIL_LENGTH, 'Without a Seeker the trail must stay at 50u');

	// Jumping close to it is
	sent.length = 0;
	start(p1, 114, 60);
	run(0.6);
	jump(p1);
	run(0.6);
	assert.equal(ownerOf(0), p1.playerId, 'Jumping next to a free Seeker must make it follow');
	assert.deepEqual(reasons(), ['befriend'], 'Winning a Seeker over must be announced exactly once');
	place(1, p1.gridState.gx + 7, 60);
	sent.length = 0;
	run(3.2);
	assert.equal(p1.gridState.seekerBoost, true);
	assert.equal(p1.gridState.trailLengthLimit, MAX_TRAIL_LENGTH, 'A following Seeker must raise the trail limit to 100u');
	assert.deepEqual(sent, [], 'A following Seeker must not cost any network traffic');

	// One each: its rider cannot collect a second one, and another rider cannot take it
	place(1, p1.gridState.gx + 2, 60);
	jump(p1);
	run(0.8);
	assert.equal(ownerOf(1), 0, 'A rider who has a Seeker must not win over a second one');
	place(1, 60, 60);
	start(p2, p1.gridState.gx - 2, 61);
	jump(p2);
	run(0.8);
	assert.equal(ownerOf(0), p1.playerId, 'Jumping next to a Seeker that follows someone must not take it from them');

	// A crash sends it off again, and the trail bonus with it
	sent.length = 0;
	p2.parkAt(session.arena, gridToWorld(20), gridToWorld(24), CARDINAL_DIR.RIGHT);
	const front = session.arena.stepGridCoord(p1.gridState.gx, p1.gridState.gz, CARDINAL_DIR.RIGHT);
	for (let k = 0; k < 3; k++) session.arena.setGroundVehicleId(front.gx + k, front.gz, p2.playerId);
	run(1);
	assert.equal(p1.state, VEHICLE_STATE.DEREZ, 'P1 must have crashed');
	assert.equal(ownerOf(0), 0, 'A crash must cost the rider their Seeker');
	assert.deepEqual(reasons(), ['lost']);
	assert.ok(Math.hypot(seekerXZ(0)[0] - p1.gridState.getWorldX(session.arena), seekerXZ(0)[1] - p1.gridState.getWorldZ(session.arena)) < 15, 'It must set off from where its rider crashed');
	session.arena.clearAllTrails();
	start(p1, 112, 70);
	run(0.2);
	assert.equal(p1.gridState.seekerBoost, false, 'Without the Seeker the bonus must be gone');

	// It can be won back, and is let go when its rider leaves
	place(0, 116, 70);
	jump(p1);
	run(0.6);
	assert.equal(ownerOf(0), p1.playerId, 'A lost Seeker must be winnable again');
	const p3 = join(3);
	p3.state = VEHICLE_STATE.DRIVING;
	run(0.1);
	assert.equal(session.seekers.length, 3, 'Someone joining mid-round must get a Seeker to win over too');
	session.removePlayer(p1.playerId);
	run(0.1);
	assert.equal(ownerOf(0), 0, 'A Seeker must be free again when its rider leaves');

	// CPU riders look for one before they lasso, and get the longer trail from it
	const bot = session.addBot()!;
	run(0.1);
	assert.equal(session.seekers.length, 3, 'There must be no more Seekers than riders');
	for (const w of session.worms) w.fallDelaySec = 1;
	bot.state = VEHICLE_STATE.DRIVING;
	start(bot, 106, 60);
	let befriendedAfter = -1;
	for (let t = 0; t < 30 / TICK_DT && befriendedAfter < 0; t++) {
		session.stepHeadlessTick(TICK_DT);
		if (session.seekers.some((s) => s.ownerId === bot.playerId)) befriendedAfter = t * TICK_DT;
	}
	assert.ok(befriendedAfter >= 0, 'A CPU rider must win a Seeker over within 30s');

	// They leave with the worms
	session.startMinigameRound(0);
	assert.equal(session.seekers.length, 0, 'Seekers must be gone once the worm round is over');

	session.dispose();
	console.log('[PASS] Seekers: 1/rider, roam within the quadrant, follow only after a jump within 15u, 100u trail, one each, lost on crash/leave, CPU riders win them over.');
}

console.log('=== vector.rush Headless Perimeter Mini-Game & 13-Square Test Suite ===');
test13SquaresAndGeometryIntegrity();
testReactorNoTrailZone();
testTrailLengthLimit60Units();
testSwitchKeysCountdownTimeout();
testRestoreKeyParkingAndCityRestoreOrbit();
testSpireArrivalWithBlockedCellBehind();
testAll12MinigamePathsAndSpeedpads();
testPrizesCollisionsAndBinaryProtocol();
testWormHuntMechanics();
testSeekerMechanics();
testSessionSummaryFlow();
testSpectatorJoinDuringSectorGames();
runFullAutonomousCycle(1);
runFullAutonomousCycle(4);
console.log('=== ALL PERIMETER MINI-GAME TESTS PASSED ===');
