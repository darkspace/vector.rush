/***********************************************************************************
Description: End-to-End Integration Test Harness for the Worker-Thread Pool
Multithreaded Server Architecture (`server/server.ts` + `SessionWorkerPool` +
`sessionWorker.ts`).
Exercises real WebSocket clients + HTTP endpoints over loopback:
  1. Pool initialization with WORKER_POOL_SIZE workers on an ephemeral port.
  2. Concurrent public `join_match` race -> packs 4 players into room 1 and
     spills remaining players into room 2 on another worker.
  3. Zero-copy binary `0x01` `state_tick` streaming, unpacking (`decodeStateTickBinary`),
     buffer ping-pong recycling across 30+ ticks, plus `add_bot`, `rewind`,
     `update_profile`, and `respawn`.
  4. Private session load distribution across workers (`pickLeastLoadedWorker`).
  5. Rapid join -> immediate disconnect (`connId` abort safety, zero ghost sessions).
  6. HTTP `/api/sessions` async worker fan-out and `/api/leaderboard`.
  7. Worker crash recovery: forceful worker termination -> clean socket closure ->
     automatic respawn serving subsequent sessions.
  8. Clean shutdown leaving zero hanging worker handles.
***********************************************************************************/

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { getPlayerTag } from '../shared/playerTag.js';
import {
	AVAILABLE_COLORS,
	PROTOCOL_VERSION,
	VEHICLE_STATE,
	WS_CLOSE_PROTOCOL_MISMATCH,
	decodeStateTickBinary
} from '../shared/protocol.js';

const tmpLeaderboardPath = path.join(
	os.tmpdir(),
	`vector_rush_worker_test_lb_${Date.now()}_${process.pid}.json`
);
const tmpRoomsDir = path.join(
	os.tmpdir(),
	`vector_rush_worker_test_rooms_${Date.now()}_${process.pid}`
);
delete process.env.HEADLESS_TEST;
process.env.PORT = '0';
process.env.WORKER_POOL_SIZE = '4';
process.env.LEADERBOARD_FILE = tmpLeaderboardPath;
process.env.PRIVATE_ROOMS_DIR = tmpRoomsDir;

/** A `clientId` proves who owns a private room, so the server must never send one to anybody. */
function assertNoClientIds(sent: string): void {
	assert.doesNotMatch(sent, /_cid|persist_friend/, 'The server sent a clientId');
}

/** Every message any test client received, checked at the end. */
const receivedJson: string[] = [];

function delay(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

interface TestClient {
	ws: WebSocket;
	jsonMsgs: any[];
	binaryTicks: any[];
	closedCode: number | null;
	waitForJson(type: string, timeoutMs?: number): Promise<any>;
	waitForBinaryTicks(minCount: number, timeoutMs?: number): Promise<any[]>;
	waitForClose(timeoutMs?: number): Promise<number>;
}

async function connectClient(port: number): Promise<TestClient> {
	const ws = new WebSocket(`ws://127.0.0.1:${port}`);
	const jsonMsgs: any[] = [];
	const binaryTicks: any[] = [];
	let closedCode: number | null = null;
	const jsonWaiters: { type: string; resolve: (msg: any) => void }[] = [];
	const tickWaiters: { minCount: number; resolve: (ticks: any[]) => void }[] = [];
	const closeWaiters: ((code: number) => void)[] = [];

	ws.on('message', (data: any, isBinary: boolean) => {
		if (isBinary) {
			const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
			const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
			const decoded = decodeStateTickBinary(view, buf.byteLength);
			if (decoded) {
				binaryTicks.push(decoded);
				for (let i = tickWaiters.length - 1; i >= 0; i--) {
					if (binaryTicks.length >= tickWaiters[i].minCount) {
						const w = tickWaiters.splice(i, 1)[0];
						w.resolve(binaryTicks);
					}
				}
			}
			return;
		}
		receivedJson.push(data.toString());
		try {
			const parsed = JSON.parse(data.toString());
			jsonMsgs.push(parsed);
			for (let i = jsonWaiters.length - 1; i >= 0; i--) {
				if (jsonWaiters[i].type === parsed.type) {
					const w = jsonWaiters.splice(i, 1)[0];
					w.resolve(parsed);
				}
			}
		} catch {}
	});

	ws.on('close', (code: number) => {
		closedCode = code;
		for (const cb of closeWaiters.splice(0)) {
			cb(code);
		}
	});

	await new Promise<void>((resolve, reject) => {
		ws.once('open', () => resolve());
		ws.once('error', reject);
	});

	return {
		ws,
		jsonMsgs,
		binaryTicks,
		get closedCode() {
			return closedCode;
		},
		waitForJson(type: string, timeoutMs = 4000): Promise<any> {
			const existing = jsonMsgs.find((m) => m.type === type);
			if (existing) return Promise.resolve(existing);
			return new Promise((resolve, reject) => {
				const timer = setTimeout(
					() => reject(new Error(`Timed out waiting for JSON '${type}'`)),
					timeoutMs
				);
				jsonWaiters.push({
					type,
					resolve: (msg) => {
						clearTimeout(timer);
						resolve(msg);
					}
				});
			});
		},
		waitForBinaryTicks(minCount: number, timeoutMs = 4000): Promise<any[]> {
			if (binaryTicks.length >= minCount) return Promise.resolve(binaryTicks);
			return new Promise((resolve, reject) => {
				const timer = setTimeout(
					() =>
						reject(
							new Error(
								`Timed out waiting for ${minCount} binary ticks (got ${binaryTicks.length})`
							)
						),
					timeoutMs
				);
				tickWaiters.push({
					minCount,
					resolve: (ticks) => {
						clearTimeout(timer);
						resolve(ticks);
					}
				});
			});
		},
		waitForClose(timeoutMs = 4000): Promise<number> {
			if (closedCode !== null) return Promise.resolve(closedCode);
			return new Promise((resolve, reject) => {
				const timer = setTimeout(
					() => reject(new Error('Timed out waiting for WS close')),
					timeoutMs
				);
				closeWaiters.push((code) => {
					clearTimeout(timer);
					resolve(code);
				});
			});
		}
	};
}

function httpGetJson(port: number, urlPath: string): Promise<any> {
	return new Promise((resolve, reject) => {
		http
			.get(`http://127.0.0.1:${port}${urlPath}`, (res) => {
				let body = '';
				res.setEncoding('utf8');
				res.on('data', (chunk) => {
					body += chunk;
				});
				res.on('end', () => {
					try {
						assertNoClientIds(body);
						resolve(JSON.parse(body));
					} catch (err) {
						reject(err);
					}
				});
			})
			.on('error', reject);
	});
}

async function runTests(): Promise<void> {
	console.log('================================================================================');
	console.log(' vector.rush Worker Thread Pool Integration Test Harness');
	console.log('================================================================================');

	const serverMod = await import('./server.js');
	const { httpServer, matchManager, shutdownServer } = serverMod;

	if (!httpServer.listening) {
		await new Promise<void>((resolve) => httpServer.once('listening', resolve));
	}
	const addr = httpServer.address();
	const port = typeof addr === 'object' && addr ? addr.port : 0;
	assert.ok(port > 0, `Expected valid ephemeral port, got ${port}`);

	const pool = matchManager.getWorkerPool();
	assert.ok(pool, 'Expected SessionWorkerPool to be initialized');
	assert.equal(pool.getPoolSize(), 4, 'Expected WORKER_POOL_SIZE=4 workers');
	console.log(`[PASS] Test 1: Worker pool booted with 4 workers on ephemeral port ${port}.`);

	try {
		// -------------------------------------------------------------------------
		// Test 2: Concurrent 6-player public join -> 3 humans + 1 auto-bot per room
		//         (all joining humans immediately enter SPECTATING with an active bot to watch)
		// -------------------------------------------------------------------------
		const mpClients = await Promise.all(
			Array.from({ length: 6 }, () => connectClient(port))
		);
		await Promise.all(
			mpClients.map((c, idx) => {
				c.ws.send(
					JSON.stringify({
						type: 'join_match',
						mode: 'public',
						name: `RACER_${idx + 1}`,
						preferredColor: AVAILABLE_COLORS[0], // deliberately request same color to test server conflict resolution
						vehicle: 'PROTOTYPE',
						speed: 'STANDARD',
						clientId: `mp_cid_${idx + 1}`,
						playStyle: 'manual'
					})
				);
				return c.waitForJson('match_joined');
			})
		);

		const joinedMsgs = mpClients.map((c) => c.jsonMsgs.find((m) => m.type === 'match_joined'));
		const byMatch = new Map<string, any[]>();
		for (const j of joinedMsgs) {
			const selfSnap = j.players.find((p: any) => p.playerId === j.playerId);
			assert.equal(selfSnap?.state, VEHICLE_STATE.SPECTATING, 'Public joiner should start in SPECTATING');
			const activeBots = j.players.filter((p: any) => p.isBot && p.state !== VEHICLE_STATE.SPECTATING);
			assert.equal(activeBots.length, 1, 'Empty public session should auto-spawn 1 active bot to spectate');
			if (!byMatch.has(j.matchId)) byMatch.set(j.matchId, []);
			byMatch.get(j.matchId)!.push(j);
		}
		assert.equal(byMatch.size, 2, `Expected 6 players split across 2 rooms, got ${byMatch.size}`);
		const roomSizes = Array.from(byMatch.values())
			.map((arr) => arr.length)
			.sort((a, b) => b - a);
		assert.deepEqual(roomSizes, [3, 3], `Expected human room sizes [3, 3] (+1 bot each), got ${JSON.stringify(roomSizes)}`);

		for (const [matchId, joins] of byMatch.entries()) {
			const colors = new Set(joins.map((j) => j.assignedColor));
			const pIds = new Set(joins.map((j) => j.playerId));
			assert.equal(colors.size, joins.length, `Duplicate colors in ${matchId}`);
			assert.equal(pIds.size, joins.length, `Duplicate playerIds in ${matchId}`);
		}
		console.log('[PASS] Test 2: Concurrent 6-player public race packed [3, 3] (+1 bot each), all start SPECTATING with unique playerIds & colors.');

		// -------------------------------------------------------------------------
		// Test 3: Binary state_tick streaming + ping-pong buffer recycling + /api/sessions
		// -------------------------------------------------------------------------
		await Promise.all(mpClients.map((c) => c.waitForBinaryTicks(15)));
		for (const c of mpClients) {
			const ticks = c.binaryTicks;
			assert.ok(ticks.length >= 15);
			assert.ok(ticks[ticks.length - 1].serverTick > ticks[0].serverTick, 'serverTick should advance');
			assert.ok(ticks[0].players.length >= 1, 'state_tick should contain players');
		}

		const sessionsResp = await httpGetJson(port, '/api/sessions');
		assert.equal(sessionsResp.sessions.length, 2, 'GET /api/sessions should report 2 rooms');
		const totalHttpPlayers = sessionsResp.sessions.reduce(
			(acc: number, s: any) => acc + s.playerCount,
			0
		);
		assert.equal(totalHttpPlayers, 8, 'GET /api/sessions should report all 6 humans + 2 auto-bots');

		const lbResp = await httpGetJson(port, '/api/leaderboard');
		assert.ok(Array.isArray(lbResp.leaderboard), 'GET /api/leaderboard should return array');

		for (const c of mpClients) c.ws.close();
		await delay(100);
		console.log('[PASS] Test 3: Zero-copy binary state_tick & /api/sessions fan-out verified.');

		// -------------------------------------------------------------------------
		// Test 4: Private sharding across workers + bot / rewind / profile round-trips
		// -------------------------------------------------------------------------
		const privateClients = await Promise.all(
			Array.from({ length: 4 }, () => connectClient(port))
		);
		await Promise.all(
			privateClients.map((c, idx) => {
				c.ws.send(
					JSON.stringify({
						type: 'join_match',
						mode: 'private',
						name: `PRIVATE_${idx + 1}`,
						preferredColor: AVAILABLE_COLORS[idx % AVAILABLE_COLORS.length],
						vehicle: 'PROTOTYPE',
						speed: 'STANDARD',
						clientId: `private_cid_${idx + 1}`,
						playStyle: 'manual'
					})
				);
				return c.waitForJson('match_joined');
			})
		);

		const privateWorkerSet = new Set<number>();
		for (const c of privateClients) {
			const mj = c.jsonMsgs.find((m) => m.type === 'match_joined');
			const selfSnap = mj.players.find((p: any) => p.playerId === mj.playerId);
			assert.equal(selfSnap?.state, VEHICLE_STATE.SPECTATING, 'Private joiner should start in SPECTATING');
			assert.equal(
				mj.players.filter((p: any) => p.isBot && p.state !== VEHICLE_STATE.SPECTATING).length,
				1,
				'Private session should auto-spawn 1 bot to spectate'
			);
			privateWorkerSet.add(matchManager.getSessionWorkerIndex(mj.matchId));
		}
		assert.equal(
			privateWorkerSet.size,
			4,
			`Expected 4 private sessions sharded across all 4 workers, got workers ${JSON.stringify(Array.from(privateWorkerSet))}`
		);

		// Exit spectate, drive & exercise add_bot + update_profile + rewind + respawn on privateClients[0]
		const sc0 = privateClients[0];
		sc0.ws.send(JSON.stringify({ type: 'add_bot' }));
		await sc0.waitForJson('player_joined');

		sc0.ws.send(JSON.stringify({ type: 'update_profile', name: 'RENAMED_ACE' }));
		const updatedMsg = await sc0.waitForJson('player_updated');
		assert.equal(updatedMsg.name, 'RENAMED_ACE');

		sc0.ws.send(JSON.stringify({ type: 'set_spectate', spectating: false }));
		await sc0.waitForJson('player_respawned');

		sc0.ws.send(JSON.stringify({ type: 'input', seq: 1, skipMaterialize: true }));
		await sc0.waitForBinaryTicks(sc0.binaryTicks.length + 30); // allow >0.6s driving so rewind history builds

		// The server refuses to respawn a moving vehicle, so rewind to the start of the run (speed 0)
		// and send the respawn back-to-back, before the vehicle can accelerate again.
		const prevRespawnCount = sc0.jsonMsgs.filter((m) => m.type === 'player_respawned').length;
		sc0.ws.send(JSON.stringify({ type: 'rewind', seconds: 60 }));
		sc0.ws.send(JSON.stringify({ type: 'respawn', name: 'RENAMED_ACE' }));
		await sc0.waitForJson('player_rewound');
		for (let i = 0; i < 40; i++) {
			if (sc0.jsonMsgs.filter((m) => m.type === 'player_respawned').length > prevRespawnCount) break;
			await delay(50);
		}
		assert.ok(
			sc0.jsonMsgs.filter((m) => m.type === 'player_respawned').length > prevRespawnCount,
			'Expected player_respawned after respawn command'
		);

		for (const c of privateClients) c.ws.close();
		await delay(100);
		console.log('[PASS] Test 4: 4 private sessions sharded 1-per-worker; add_bot/update_profile/rewind/respawn verified.');

		// -------------------------------------------------------------------------
		// Test 5: Rapid join -> immediate disconnect (pre-ack abort safety)
		// -------------------------------------------------------------------------
		const blitzClients = await Promise.all(
			Array.from({ length: 8 }, () => connectClient(port))
		);
		for (let i = 0; i < blitzClients.length; i++) {
			const c = blitzClients[i];
			c.ws.send(
				JSON.stringify({
					type: 'join_match',
					mode: 'public',
					name: `BLITZ_${i}`,
					preferredColor: AVAILABLE_COLORS[0],
					vehicle: 'PROTOTYPE',
					speed: 'STANDARD',
					clientId: `blitz_${i}`,
					playStyle: 'manual'
				})
			);
			c.ws.close();
		}
		await delay(200);
		const afterBlitzResp = await httpGetJson(port, '/api/sessions');
		assert.equal(
			afterBlitzResp.sessions.length,
			0,
			`Expected 0 ghost sessions after immediate disconnect, got ${JSON.stringify(afterBlitzResp.sessions)}`
		);
		console.log('[PASS] Test 5: Pre-ack rapid disconnect left zero ghost sessions.');

		// -------------------------------------------------------------------------
		// Test 6: Worker crash recovery & respawn
		// -------------------------------------------------------------------------
		const crashVictim = await connectClient(port);
		crashVictim.ws.send(
			JSON.stringify({
				type: 'join_match',
				mode: 'private',
				name: 'CRASH_TEST',
				preferredColor: AVAILABLE_COLORS[0],
				vehicle: 'PROTOTYPE',
				speed: 'STANDARD',
				clientId: 'crash_cid',
				playStyle: 'manual'
			})
		);
		const crashJoin = await crashVictim.waitForJson('match_joined');
		const victimWorkerIdx = matchManager.getSessionWorkerIndex(crashJoin.matchId);
		assert.ok(victimWorkerIdx >= 0, 'Expected valid worker index for crash test');

		await pool.terminateWorkerForTest(victimWorkerIdx);
		const closeCode = await crashVictim.waitForClose(4000);
		assert.equal(closeCode, 1011, `Expected close code 1011 on worker termination, got ${closeCode}`);

		// Give pool a brief moment to spawn the replacement worker and verify pool keeps serving 4 sessions across 4 workers
		await delay(150);
		const recoveryClients = await Promise.all(
			Array.from({ length: 4 }, () => connectClient(port))
		);
		await Promise.all(
			recoveryClients.map((c, idx) => {
				c.ws.send(
					JSON.stringify({
						type: 'join_match',
						mode: 'private',
						name: `RECOVER_${idx}`,
						preferredColor: AVAILABLE_COLORS[0],
						vehicle: 'PROTOTYPE',
						speed: 'STANDARD',
						clientId: `recover_cid_${idx}`,
						playStyle: 'manual'
					})
				);
				return c.waitForJson('match_joined');
			})
		);
		const recoveredWorkers = new Set(
			recoveryClients.map((c) =>
				matchManager.getSessionWorkerIndex(c.jsonMsgs.find((m) => m.type === 'match_joined').matchId)
			)
		);
		assert.ok(
			recoveredWorkers.has(victimWorkerIdx),
			`Expected respawned worker ${victimWorkerIdx} to accept new sessions (got ${JSON.stringify(Array.from(recoveredWorkers))})`
		);
		await Promise.all(recoveryClients.map((c) => c.waitForBinaryTicks(5)));
		for (const c of recoveryClients) c.ws.close();
		await delay(100);
		console.log('[PASS] Test 6: Forceful worker crash cleaned up sockets cleanly and respawned worker.');

		// -------------------------------------------------------------------------
		// Test 7: Protocol version hello + mismatch rejection
		// -------------------------------------------------------------------------
		const staleClient = await connectClient(port);
		const helloMsg = await staleClient.waitForJson('hello');
		assert.equal(
			helloMsg.protocolVersion,
			PROTOCOL_VERSION,
			`Expected hello.protocolVersion === ${PROTOCOL_VERSION}, got ${helloMsg.protocolVersion}`
		);
		staleClient.ws.send(
			JSON.stringify({
				type: 'join_match',
				mode: 'private',
				name: 'STALE_CLIENT',
				preferredColor: AVAILABLE_COLORS[0],
				vehicle: 'PROTOTYPE',
				speed: 'STANDARD',
				clientId: 'stale_cid',
				playStyle: 'manual',
				protocolVersion: PROTOCOL_VERSION + 999
			})
		);
		const mismatchCloseCode = await staleClient.waitForClose(4000);
		assert.equal(
			mismatchCloseCode,
			WS_CLOSE_PROTOCOL_MISMATCH,
			`Expected close code ${WS_CLOSE_PROTOCOL_MISMATCH} on protocol mismatch, got ${mismatchCloseCode}`
		);
		const afterMismatchSessions = await httpGetJson(port, '/api/sessions');
		assert.equal(
			afterMismatchSessions.sessions.length,
			0,
			`Expected 0 sessions after protocol mismatch rejection, got ${JSON.stringify(afterMismatchSessions.sessions)}`
		);
		console.log('[PASS] Test 7: Protocol version hello & mismatch rejection verified.');

		// -------------------------------------------------------------------------
		// Test 8: Persistent Private Rooms (deterministic code, bots, isolated LB)
		// -------------------------------------------------------------------------
		const { derivePrivateRoomCode } = await import('./privateRoomStore.js');

		const waitUntilZeroSessions = async (): Promise<void> => {
			for (let i = 0; i < 40; i++) {
				const resp = await httpGetJson(port, '/api/sessions');
				if (resp.sessions.length === 0) return;
				await delay(50);
			}
			const finalResp = await httpGetJson(port, '/api/sessions');
			assert.equal(
				finalResp.sessions.length,
				0,
				`Expected 0 live sessions, found ${JSON.stringify(finalResp.sessions)}`
			);
		};

		const waitForCondition = async (fn: () => boolean, label: string, timeoutMs = 2000): Promise<void> => {
			const steps = Math.max(1, Math.ceil(timeoutMs / 50));
			for (let i = 0; i < steps; i++) {
				if (fn()) return;
				await delay(50);
			}
			assert.ok(fn(), `Timed out waiting for: ${label}`);
		};

		const owner1 = await connectClient(port);
		owner1.ws.send(
			JSON.stringify({
				type: 'join_match',
				mode: 'private',
				name: 'ROOM_OWNER',
				preferredColor: AVAILABLE_COLORS[2],
				vehicle: 'PROTOTYPE',
				speed: 'STANDARD',
				clientId: 'persist_owner_cid',
				playStyle: 'manual'
			})
		);
		const ownerJoin = await owner1.waitForJson('match_joined');
		const personalCode: string = ownerJoin.roomCode;
		assert.equal(personalCode, derivePrivateRoomCode('persist_owner_cid'));
		assert.equal(personalCode.length, 6);

		// Verify fixed vehicle speed tier mapping across all 6 vehicles
		const { getVehicleSpeedTier } = await import('../shared/gridDefs.js');
		assert.equal(getVehicleSpeedTier('SPECTRUM'), 'SLOWER');
		assert.equal(getVehicleSpeedTier('ROVER'), 'SLOWER');
		assert.equal(getVehicleSpeedTier('PROTOTYPE'), 'STANDARD');
		assert.equal(getVehicleSpeedTier('INTERCEPTOR'), 'STANDARD');
		assert.equal(getVehicleSpeedTier('HYPERDRONE'), 'HURRY');
		assert.equal(getVehicleSpeedTier('HOLOCYCLE'), 'HURRY');

		// Customize room bots: remove default bot and add Bladebot (HYPERDRONE -> fixed HURRY / AVAILABLE_COLORS[0])
		owner1.ws.send(JSON.stringify({ type: 'remove_bot' }));
		await owner1.waitForJson('player_left');
		owner1.ws.send(
			JSON.stringify({
				type: 'add_bot',
				name: 'BLADEBOT',
				vehicle: 'HYPERDRONE',
				color: AVAILABLE_COLORS[0]
			})
		);
		const customBotJoin = await owner1.waitForJson('player_joined');
		assert.equal(customBotJoin.player.isBot, true);
		assert.equal(customBotJoin.player.vehicle, 'HYPERDRONE');
		assert.equal(customBotJoin.player.speedTier, 'HURRY');
		assert.equal(customBotJoin.player.color, AVAILABLE_COLORS[0]);

		const roomFilePath = path.join(tmpRoomsDir, `${personalCode}.json`);
		await waitForCondition(() => {
			if (!fs.existsSync(roomFilePath)) return false;
			try {
				const parsed = JSON.parse(fs.readFileSync(roomFilePath, 'utf8'));
				return Array.isArray(parsed.bots) && parsed.bots.length === 1 && parsed.bots[0].vehicle === 'HYPERDRONE';
			} catch {
				return false;
			}
		}, 'custom bot persisted to room JSON');

		// Drive briefly to earn score > 0, then verify leave_match does NOT record mid-session;
		// then trigger /restore at 4x speed so vehicle parks prior to final city restore and records to isolated room leaderboard
		owner1.ws.send(JSON.stringify({ type: 'set_spectate', spectating: false }));
		await owner1.waitForJson('player_respawned');
		owner1.ws.send(JSON.stringify({ type: 'input', seq: 1, skipMaterialize: true }));
		await (async () => {
			for (let i = 0; i < 60; i++) {
				if (owner1.jsonMsgs.some((m) => m.type === 'point_award' && m.playerId === ownerJoin.playerId && m.totalScore > 0)) {
					return;
				}
				await delay(50);
			}
			throw new Error('Timed out waiting for point_award > 0 in Test 8');
		})();
		// Trigger restore phase at 4x speed so vehicle parks just prior to final city restore and records to private leaderboard
		owner1.ws.send(JSON.stringify({ type: 'chat', text: '/time 4' }));
		owner1.ws.send(JSON.stringify({ type: 'chat', text: '/center-spires' }));
		await waitForCondition(
			() => {
				if (!fs.existsSync(roomFilePath)) return false;
				try {
					const parsed = JSON.parse(fs.readFileSync(roomFilePath, 'utf8'));
					return Array.isArray(parsed.leaderboard) && parsed.leaderboard.some((e: any) => e.clientId === 'persist_owner_cid');
				} catch {
					return false;
				}
			},
			'private room leaderboard entry saved to disk when vehicle parks prior to final city restore',
			25000
		);
		const prevLbCount = owner1.jsonMsgs.filter((m) => m.type === 'leaderboard_update').length;
		owner1.ws.send(JSON.stringify({ type: 'leave_match' }));
		await waitForCondition(
			() => owner1.jsonMsgs.filter((m) => m.type === 'leaderboard_update').length > prevLbCount,
			'global leaderboard update after leave_match'
		);
		const leaveLbUpdates = owner1.jsonMsgs.filter((m) => m.type === 'leaderboard_update');
		const latestMenuLb = leaveLbUpdates[leaveLbUpdates.length - 1].leaderboard;
		assert.equal(
			latestMenuLb.some((e: any) => e.name === 'ROOM_OWNER'),
			false,
			'Private room score must NOT leak into global leaderboard'
		);
		owner1.ws.close();
		await waitUntilZeroSessions();

		const globalApiLb = await httpGetJson(port, '/api/leaderboard');
		assert.equal(
			globalApiLb.leaderboard.some((e: any) => e.name === 'ROOM_OWNER'),
			false,
			'Global /api/leaderboard must exclude private room scores'
		);

		// Unknown typo code must be rejected with room_not_found
		const typoClient = await connectClient(port);
		const unknownCode = personalCode === 'ZZZZZZ' ? 'YYYYYY' : 'ZZZZZZ';
		typoClient.ws.send(
			JSON.stringify({
				type: 'join_match',
				mode: 'private',
				roomCode: unknownCode,
				name: 'TYPO',
				preferredColor: AVAILABLE_COLORS[0],
				vehicle: 'PROTOTYPE',
				speed: 'STANDARD',
				clientId: 'typo_cid',
				playStyle: 'manual'
			})
		);
		const typoReject = await typoClient.waitForJson('join_rejected');
		assert.equal(typoReject.reason, 'room_not_found');
		typoClient.ws.close();

		// Bookmark reopen (?room=personalCode) by friend claiming AVAILABLE_COLORS[0] first
		const friend1 = await connectClient(port);
		friend1.ws.send(
			JSON.stringify({
				type: 'join_match',
				mode: 'private',
				roomCode: personalCode,
				name: 'FRIEND_1',
				preferredColor: AVAILABLE_COLORS[0],
				vehicle: 'PROTOTYPE',
				speed: 'STANDARD',
				clientId: 'persist_friend_1',
				playStyle: 'manual'
			})
		);
		const friendJoin = await friend1.waitForJson('match_joined');
		assert.equal(friendJoin.roomCode, personalCode);
		assert.equal(friendJoin.assignedColor, AVAILABLE_COLORS[0], 'Human must get priority for preferredColor');
		const hydratedBot = friendJoin.players.find((p: any) => p.isBot);
		assert.ok(hydratedBot, 'Expected saved custom bot to hydrate on room reopen');
		assert.equal(hydratedBot.name, 'BLADEBOT');
		assert.equal(hydratedBot.vehicle, 'HYPERDRONE');
		assert.equal(hydratedBot.speedTier, 'HURRY');
		assert.notEqual(
			hydratedBot.color,
			AVAILABLE_COLORS[0],
			'Colliding bot color must reassign for this session'
		);
		assert.equal(
			friendJoin.leaderboard.some((e: any) => e.playerTag === getPlayerTag('persist_owner_cid')),
			true,
			'Reopened private room must restore its own leaderboard'
		);
		const diskAfterReopen = JSON.parse(fs.readFileSync(roomFilePath, 'utf8'));
		assert.equal(
			diskAfterReopen.bots[0].color,
			AVAILABLE_COLORS[0],
			'Session collision reassignment must NOT overwrite saved bot color on disk'
		);

		// Fill remaining 2 slots (1 human + 1 bot + 2 humans = 4/4), then verify 4th human gets room_full
		const friend2 = await connectClient(port);
		const friend3 = await connectClient(port);
		for (const [idx, fc] of [friend2, friend3].entries()) {
			fc.ws.send(
				JSON.stringify({
					type: 'join_match',
					mode: 'private',
					roomCode: personalCode,
					name: `FRIEND_${idx + 2}`,
					preferredColor: AVAILABLE_COLORS[3],
					vehicle: 'PROTOTYPE',
					speed: 'STANDARD',
					clientId: `persist_friend_${idx + 2}`,
					playStyle: 'manual'
				})
			);
			await fc.waitForJson('match_joined');
		}
		const extraClient = await connectClient(port);
		extraClient.ws.send(
			JSON.stringify({
				type: 'join_match',
				mode: 'private',
				roomCode: personalCode,
				name: 'FIFTH_WHEEL',
				preferredColor: AVAILABLE_COLORS[0],
				vehicle: 'PROTOTYPE',
				speed: 'STANDARD',
				clientId: 'extra_cid',
				playStyle: 'manual'
			})
		);
		const fullReject = await extraClient.waitForJson('join_rejected');
		assert.equal(fullReject.reason, 'room_full');
		friend1.ws.close();
		friend2.ws.close();
		friend3.ws.close();
		extraClient.ws.close();
		await waitUntilZeroSessions();

		// Remove all CPUs (bots: []) via Start Private Session -> verify reopening drops directly into driving
		const owner2 = await connectClient(port);
		owner2.ws.send(
			JSON.stringify({
				type: 'join_match',
				mode: 'private',
				name: 'ROOM_OWNER',
				preferredColor: AVAILABLE_COLORS[2],
				vehicle: 'PROTOTYPE',
				speed: 'STANDARD',
				clientId: 'persist_owner_cid',
				playStyle: 'manual'
			})
		);
		const ownerRejoin = await owner2.waitForJson('match_joined');
		assert.equal(ownerRejoin.roomCode, personalCode);
		owner2.ws.send(JSON.stringify({ type: 'remove_bot' }));
		await owner2.waitForJson('player_left');
		await waitForCondition(() => {
			const parsed = JSON.parse(fs.readFileSync(roomFilePath, 'utf8'));
			return Array.isArray(parsed.bots) && parsed.bots.length === 0;
		}, 'empty bots array persisted to disk');
		owner2.ws.close();
		await waitUntilZeroSessions();

		const owner3 = await connectClient(port);
		owner3.ws.send(
			JSON.stringify({
				type: 'join_match',
				mode: 'private',
				name: 'ROOM_OWNER',
				preferredColor: AVAILABLE_COLORS[2],
				vehicle: 'PROTOTYPE',
				speed: 'STANDARD',
				clientId: 'persist_owner_cid',
				playStyle: 'manual'
			})
		);
		const zeroBotJoin = await owner3.waitForJson('match_joined');
		assert.equal(zeroBotJoin.roomCode, personalCode);
		assert.equal(zeroBotJoin.players.length, 1);
		assert.equal(
			zeroBotJoin.players[0].state !== VEHICLE_STATE.SPECTATING,
			true,
			`Expected 0-bot room reopen to drop player straight into gameplay, got state=${zeroBotJoin.players[0].state}`
		);
		owner3.ws.close();
		await waitUntilZeroSessions();

		console.log('[PASS] Test 8: Persistent Private Rooms verified (deterministic code, bots, 0-bot spawn, isolated LB, room_not_found, room_full).');

		// -------------------------------------------------------------------------
		// Test 9: Private command ownership, /reset private-only, env inactivity
		// -------------------------------------------------------------------------
		const { resolveConfiguredInactivityTimeoutMs } = await import('./inactivityConfig.js');
		const prevInactivityEnv = process.env.INACTIVITY_TIMEOUT_MINUTES;
		try {
			delete process.env.INACTIVITY_TIMEOUT_MINUTES;
			assert.equal(resolveConfiguredInactivityTimeoutMs(), 0);
			process.env.INACTIVITY_TIMEOUT_MINUTES = '0';
			assert.equal(resolveConfiguredInactivityTimeoutMs(), 0);
			process.env.INACTIVITY_TIMEOUT_MINUTES = '20';
			assert.equal(resolveConfiguredInactivityTimeoutMs(), 20 * 60 * 1000);
		} finally {
			if (prevInactivityEnv === undefined) {
				delete process.env.INACTIVITY_TIMEOUT_MINUTES;
			} else {
				process.env.INACTIVITY_TIMEOUT_MINUTES = prevInactivityEnv;
			}
		}

		// Public session: /reset and /inactivity must be rejected
		const pubCmdClient = await connectClient(port);
		pubCmdClient.ws.send(
			JSON.stringify({
				type: 'join_match',
				mode: 'public',
				name: 'PUB_USER',
				preferredColor: AVAILABLE_COLORS[0],
				vehicle: 'PROTOTYPE',
				speed: 'STANDARD',
				clientId: 'pub_cmd_cid',
				playStyle: 'manual'
			})
		);
		await pubCmdClient.waitForJson('match_joined');
		pubCmdClient.ws.send(JSON.stringify({ type: 'reset_session' }));
		pubCmdClient.ws.send(JSON.stringify({ type: 'chat', text: '/time 2' }));
		pubCmdClient.ws.send(JSON.stringify({ type: 'chat', text: '/leaderboard-reset' }));
		pubCmdClient.ws.send(JSON.stringify({ type: 'chat', text: '/inactivity 10' }));
		pubCmdClient.ws.send(JSON.stringify({ type: 'chat', text: '/summary' }));
		pubCmdClient.ws.send(JSON.stringify({ type: 'chat', text: '/help' }));
		await waitForCondition(
			() =>
				pubCmdClient.jsonMsgs.some(
					(m) => m.type === 'chat' && typeof m.text === 'string' && m.text.includes('/reset is only available in private sessions')
				) &&
				pubCmdClient.jsonMsgs.some(
					(m) => m.type === 'chat' && typeof m.text === 'string' && m.text.includes('/time is only available in private sessions')
				) &&
				pubCmdClient.jsonMsgs.some(
					(m) => m.type === 'chat' && typeof m.text === 'string' && m.text.includes('/leaderboard-reset is only available in private sessions')
				) &&
				pubCmdClient.jsonMsgs.some(
					(m) => m.type === 'chat' && typeof m.text === 'string' && m.text.includes('Unknown command: /inactivity')
				) &&
				pubCmdClient.jsonMsgs.some(
					(m) => m.type === 'chat' && typeof m.text === 'string' && m.text.includes('Unknown command: /summary')
				) &&
				pubCmdClient.jsonMsgs.some(
					(m) => m.type === 'chat' && typeof m.text === 'string' && m.text.startsWith('Available commands:') && !m.text.includes('(private)')
				),
			'public /time, /reset, /leaderboard-reset rejection, removed /inactivity & /summary, and public /help without (private) commands'
		);
		assert.equal(
			pubCmdClient.jsonMsgs.some((m) => m.type === 'session_reset'),
			false,
			'Public session must never execute reset_session'
		);
		pubCmdClient.ws.close();
		await waitUntilZeroSessions();

		// Private session: only the room owner (clientId matching hashed roomCode) can run private commands or add/remove CPUs
		const privOwner = await connectClient(port);
		privOwner.ws.send(
			JSON.stringify({
				type: 'join_match',
				mode: 'private',
				name: 'ROOM_HOST',
				preferredColor: AVAILABLE_COLORS[0],
				vehicle: 'PROTOTYPE',
				speed: 'STANDARD',
				clientId: 'cmd_owner_cid',
				playStyle: 'manual'
			})
		);
		const privOwnerJoin = await privOwner.waitForJson('match_joined');
		const ownedRoomCode: string = privOwnerJoin.roomCode;
		assert.equal(privOwnerJoin.isRoomOwner, true, 'Room owner should receive isRoomOwner=true');

		const privGuest = await connectClient(port);
		privGuest.ws.send(
			JSON.stringify({
				type: 'join_match',
				mode: 'private',
				roomCode: ownedRoomCode,
				name: 'ROOM_GUEST',
				preferredColor: AVAILABLE_COLORS[1],
				vehicle: 'PROTOTYPE',
				speed: 'STANDARD',
				clientId: 'cmd_guest_cid',
				playStyle: 'manual'
			})
		);
		const privGuestJoin = await privGuest.waitForJson('match_joined');
		assert.equal(privGuestJoin.isRoomOwner, false, 'Non-owner guest should receive isRoomOwner=false');

		// Seed a score in this private room's leaderboard via owner driving briefly then resetting
		privOwner.ws.send(JSON.stringify({ type: 'set_spectate', spectating: false }));
		await privOwner.waitForJson('player_respawned');
		privOwner.ws.send(JSON.stringify({ type: 'input', seq: 1, skipMaterialize: true }));
		await waitForCondition(
			() => privOwner.jsonMsgs.some((m) => m.type === 'point_award' && m.playerId === privOwnerJoin.playerId && m.totalScore > 0),
			'owner earns score before reset_session'
		);

		// Guest tries all private commands + add/remove CPU -> every one must be denied
		privGuest.ws.send(JSON.stringify({ type: 'reset_session' }));
		privGuest.ws.send(JSON.stringify({ type: 'add_bot', vehicle: 'PROTOTYPE' }));
		privGuest.ws.send(JSON.stringify({ type: 'remove_bot' }));
		for (const cmdText of ['/time 2', '/reset', '/leaderboard-reset', '/powerdown', '/minigame 0', '/center-spires']) {
			privGuest.ws.send(JSON.stringify({ type: 'chat', text: cmdText }));
		}
		await waitForCondition(() => {
			const cmdDenials = privGuest.jsonMsgs.filter(
				(m) => m.type === 'chat' && typeof m.text === 'string' && m.text.startsWith('Only the room owner can use /')
			);
			const addBotDenied = privGuest.jsonMsgs.some(
				(m) => m.type === 'chat' && m.text === 'Only the room owner can add CPUs.'
			);
			const remBotDenied = privGuest.jsonMsgs.some(
				(m) => m.type === 'chat' && m.text === 'Only the room owner can remove CPUs.'
			);
			return cmdDenials.length >= 7 && addBotDenied && remBotDenied;
		}, 'guest denied for all private commands and add/remove CPUs');
		assert.equal(
			privOwner.jsonMsgs.some((m) => m.type === 'session_reset'),
			false,
			'Guest must not trigger session_reset'
		);

		// Owner runs reset_session -> must reset for both players WITHOUT recording score to room leaderboard
		privOwner.ws.send(JSON.stringify({ type: 'reset_session' }));
		await Promise.all([
			privOwner.waitForJson('session_reset'),
			privGuest.waitForJson('session_reset')
		]);
		await delay(250);
		const ownedRoomFile = path.join(tmpRoomsDir, `${ownedRoomCode}.json`);
		if (fs.existsSync(ownedRoomFile)) {
			const parsedAfterReset = JSON.parse(fs.readFileSync(ownedRoomFile, 'utf8'));
			assert.equal(
				Array.isArray(parsedAfterReset.leaderboard) ? parsedAfterReset.leaderboard.length : 0,
				0,
				'reset_session must NOT record scores to room leaderboard'
			);
		}

		// Now earn score and park via /restore at 4x speed so owner score IS recorded to room leaderboard
		privOwner.ws.send(JSON.stringify({ type: 'input', seq: 2, skipMaterialize: true }));
		await waitForCondition(
			() => privOwner.jsonMsgs.filter((m) => m.type === 'point_award' && m.playerId === privOwnerJoin.playerId && m.totalScore > 0).length >= 2,
			'owner earns score after reset_session'
		);
		privOwner.ws.send(JSON.stringify({ type: 'chat', text: '/time 4' }));
		privOwner.ws.send(JSON.stringify({ type: 'chat', text: '/center-spires' }));
		await waitForCondition(
			() => {
				if (!fs.existsSync(ownedRoomFile)) return false;
				const parsed = JSON.parse(fs.readFileSync(ownedRoomFile, 'utf8'));
				return Array.isArray(parsed.leaderboard) && parsed.leaderboard.length > 0;
			},
			'owner score saved to room leaderboard when vehicle parks prior to final city restore',
			25000
		);

		// Owner can add and remove a CPU
		const prevOwnerJoinCount = privOwner.jsonMsgs.filter((m) => m.type === 'player_joined').length;
		privOwner.ws.send(JSON.stringify({ type: 'add_bot', vehicle: 'SPECTRUM' }));
		await waitForCondition(
			() => privOwner.jsonMsgs.filter((m) => m.type === 'player_joined').length > prevOwnerJoinCount,
			'owner add_bot succeeded'
		);
		const prevOwnerLeftCount = privOwner.jsonMsgs.filter((m) => m.type === 'player_left').length;
		privOwner.ws.send(JSON.stringify({ type: 'remove_bot' }));
		await waitForCondition(
			() => privOwner.jsonMsgs.filter((m) => m.type === 'player_left').length > prevOwnerLeftCount,
			'owner remove_bot succeeded'
		);

		// Owner runs /leaderboard-reset -> must clear room leaderboard on disk and broadcast empty leaderboard
		const prevGuestLbCount = privGuest.jsonMsgs.filter((m) => m.type === 'leaderboard_update').length;
		privOwner.ws.send(JSON.stringify({ type: 'chat', text: '/leaderboard-reset' }));
		await waitForCondition(() => {
			const lbMsgs = privGuest.jsonMsgs.filter((m) => m.type === 'leaderboard_update');
			if (lbMsgs.length <= prevGuestLbCount) return false;
			const latest = lbMsgs[lbMsgs.length - 1];
			return Array.isArray(latest.leaderboard) && latest.leaderboard.length === 0;
		}, 'guest received cleared room leaderboard_update');
		await waitForCondition(() => {
			const parsed = JSON.parse(fs.readFileSync(ownedRoomFile, 'utf8'));
			return Array.isArray(parsed.leaderboard) && parsed.leaderboard.length === 0;
		}, 'room leaderboard cleared on disk');

		privOwner.ws.close();
		privGuest.ws.close();
		await waitUntilZeroSessions();

		console.log('[PASS] Test 9: Private command & bot owner restrictions, /reset & /leaderboard-reset private-only, removed /inactivity, and env inactivity verified.');

		for (const json of receivedJson) assertNoClientIds(json);
		console.log('[PASS] No client ever received a clientId.');
	} finally {
		await shutdownServer();
		try {
			fs.unlinkSync(tmpLeaderboardPath);
		} catch {}
		try {
			fs.rmSync(tmpRoomsDir, { recursive: true, force: true });
		} catch {}
	}

	console.log('================================================================================');
	console.log(' ALL WORKER POOL INTEGRATION TESTS PASSED');
	console.log('================================================================================');
}

runTests().catch((err) => {
	console.error('[FAIL] Worker Pool Integration Test failed:', err);
	process.exit(1);
});
