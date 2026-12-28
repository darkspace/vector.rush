/***********************************************************************************
Description: Plays the same session through each `GameBackend`, against a real server
and in the local worker, and checks that the client sees the same thing from both.
***********************************************************************************/

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker as NodeWorker } from 'node:worker_threads';
import type { GameBackend } from '../client/gameBackend.js';
import { LocalBackend } from '../client/localBackend.js';
import { MultiplayerClient } from '../client/networkClient.js';
import { WebSocketBackend } from '../client/webSocketBackend.js';
import { LocalServer } from '../local/localServer.js';
import { AVAILABLE_COLORS, VEHICLE_STATE, decodeStateTickBinary } from '../shared/protocol.js';
import type { RoomInitialConfig } from '../sim/roomConfig.js';

const [RED, , , , GREEN] = AVAILABLE_COLORS;
const WAIT_TIMEOUT_MS = 5000;
const SAVED_SCORES = [
	{ clientId: 'someone', name: 'VETERAN', score: 4200, timestamp: 1700000000000, playStyle: 'manual' }
];

function delay(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

const SAVE_KEY = 'vector_rush_local_save';
const storageListeners: ((ev: { key: string }) => void)[] = [];

/** Gives Node what the client expects from a browser. */
function installBrowserGlobals(serverPort: number): void {
	const origin = `http://localhost:${serverPort}`;
	const storage = new Map<string, string>([
		[SAVE_KEY, JSON.stringify({ bots: null, leaderboard: SAVED_SCORES })]
	]);
	const nodeFetch = globalThis.fetch;
	Object.assign(globalThis, {
		window: {
			addEventListener: (type: string, listener: (ev: { key: string }) => void) => {
				if (type === 'storage') storageListeners.push(listener);
			},
			location: new URL(origin),
			localStorage: {
				getItem: (key: string) => storage.get(key) ?? null,
				setItem: (key: string, value: string) => void storage.set(key, value)
			}
		},
		fetch: (url: string, init?: RequestInit) => nodeFetch(new URL(url, origin), init),
		Worker: BrowserWorker
	});
}

const WORKER_BOOTSTRAP = `
	const { parentPort, workerData } = require('node:worker_threads');
	globalThis.self = globalThis;
	globalThis.postMessage = (msg, options) => parentPort.postMessage(msg, options?.transfer);
	import(workerData).then(() => parentPort.on('message', (data) => self.onmessage({ data })));
`;

/** Runs a Web Worker script in a Node worker thread. */
class BrowserWorker {
	public onmessage: ((ev: { data: unknown }) => void) | null = null;
	public onerror: (() => void) | null = null;
	private readonly thread: NodeWorker;

	constructor(url: URL) {
		this.thread = new NodeWorker(WORKER_BOOTSTRAP, {
			eval: true,
			workerData: url.href.replace(/\.ts$/, '.js') // Vite does this when bundling
		});
		this.thread.on('message', (data) => this.onmessage?.({ data }));
		this.thread.on('error', () => this.onerror?.());
	}

	public postMessage(msg: unknown): void {
		this.thread.postMessage(msg);
	}

	public terminate(): void {
		void this.thread.terminate();
	}
}

/** A client that queues what it receives, so a test can wait for one event after another. */
class TestPlayer {
	public readonly client: MultiplayerClient;
	public tickCount = 0;
	private lastTick: any = null;
	private queue: { type: string; msg: any }[] = [];

	constructor(backend: GameBackend) {
		this.client = new MultiplayerClient(backend);
		const on = (type: string) => (msg?: any) => void this.queue.push({ type, msg });
		this.client.setCallbacks({
			onConnect: on('connect'),
			onDisconnect: on('disconnect'),
			onLeaderboard: on('leaderboard'),
			onMatchJoined: on('matchJoined'),
			onPlayerJoined: on('playerJoined'),
			onPlayerUpdated: on('playerUpdated'),
			onTimeScale: on('timeScale'),
			onSessionReset: on('sessionReset'),
			onChat: on('chat'),
			onStateTickBinary: (view, byteLength) => {
				this.tickCount++;
				this.lastTick = decodeStateTickBinary(view, byteLength);
			}
		});
	}

	/** Takes the next event of a type, waiting for it if needed. */
	public async next(type: string, matches: (msg: any) => boolean = () => true): Promise<any> {
		let index = -1;
		await this.until(`a "${type}" event`, () => {
			index = this.queue.findIndex((ev) => ev.type === type && matches(ev.msg));
			return index >= 0;
		});
		return this.queue.splice(index, 1)[0].msg;
	}

	public received(type: string): boolean {
		return this.queue.some((ev) => ev.type === type);
	}

	/** Waits for a state tick in which this player matches. */
	public untilState(what: string, matches: (me: any) => boolean): Promise<void> {
		return this.until(what, () => {
			const me = this.lastTick?.players.find((p: any) => p.playerId === this.client.getLocalPlayerId());
			return Boolean(me) && matches(me);
		});
	}

	public async join(): Promise<any> {
		this.queue = [];
		this.client.joinMatch('private', 'Tester', RED, 'SPECTRUM', 'guardian');
		const joined = await this.next('matchJoined');
		return {
			mode: joined.mode,
			isRoomOwner: joined.isRoomOwner,
			players: joined.players.map((p: any) => ({
				name: p.name,
				vehicle: p.vehicle,
				color: p.color,
				spectating: p.state === VEHICLE_STATE.SPECTATING
			}))
		};
	}

	private async until(what: string, done: () => boolean): Promise<void> {
		const deadline = Date.now() + WAIT_TIMEOUT_MS;
		while (!done()) {
			assert.ok(Date.now() < deadline, `Timed out waiting for ${what}`);
			await delay(5);
		}
	}
}

/** Plays one session and returns everything about it that must not depend on the backend. */
async function playSession(backend: GameBackend, breakConnection: () => void): Promise<Record<string, unknown>> {
	const player = new TestPlayer(backend);
	const { client } = player;
	const seen: Record<string, unknown> = {};

	client.requestLeaderboard();
	seen.leaderboardBeforeConnecting = (await player.next('leaderboard')).leaderboard;

	client.connect();
	assert.equal(client.isConnected(), false, 'Connecting takes a moment');
	await player.next('connect');
	assert.equal(client.isConnected(), true);
	seen.leaderboardOnConnect = (await player.next('leaderboard')).leaderboard;

	seen.firstJoin = await player.join();

	const ticksBefore = player.tickCount;
	await delay(1000);
	const ticksPerSecond = player.tickCount - ticksBefore;
	assert.ok(ticksPerSecond >= 24 && ticksPerSecond <= 36, `Expected about 30 ticks/s, got ${ticksPerSecond}`);

	client.sendSetSpectate(false);
	await player.untilState('the player to start driving', (me) => me.state !== VEHICLE_STATE.SPECTATING);
	const seq = client.sendInput({ turnDir: 0, targetDir: null, jump: false });
	await player.untilState('the input to be acknowledged', (me) => me.lastSeq === seq);

	let rttMs = -1;
	client.sendPing((ms) => (rttMs = ms));
	client.sendChat('hello');
	seen.chat = (await player.next('chat', (msg) => msg.text === 'hello')).name;
	assert.ok(rttMs >= 0, 'The ping was answered before the later chat message');

	client.sendUpdateProfile({ name: 'Renamed' });
	seen.renamed = (await player.next('playerUpdated')).name;

	client.sendAddBot({ name: 'KEEPER', vehicle: 'HYPERDRONE', color: GREEN });
	const added = (await player.next('playerJoined')).player;
	seen.addedCpu = [added.name, added.vehicle, added.color];

	client.sendTimeScale(0.5);
	seen.timeScale = (await player.next('timeScale')).timeScale;

	client.sendResetSession();
	const reset = await player.next('sessionReset');
	seen.reset = [reset.mode, reset.timeScale, reset.players.length];

	client.sendChat('/help');
	seen.help = (await player.next('chat', (msg) => msg.text.startsWith('Available'))).text;

	client.leaveMatch();
	seen.joinWithSavedCpus = await player.join();

	client.sendRemoveBot();
	client.sendRemoveBot();
	client.sendRemoveBot();
	seen.noCpusLeft = (await player.next('chat', (msg) => msg.text.startsWith('Cannot remove'))).text;

	// Disconnecting on purpose is not reported, and saved CPUs outlive the connection
	client.disconnect();
	await delay(100);
	assert.equal(client.isConnected(), false);
	assert.equal(player.received('disconnect'), false);
	seen.joinAfterReconnecting = await player.join();

	breakConnection();
	await player.next('disconnect');
	assert.equal(client.isConnected(), false);
	assert.equal(client.getCurrentMatchId(), '');
	seen.joinAfterLostConnection = await player.join();

	client.disconnect();
	return seen;
}

/** The online server saves scores in files, which headlessWorkerPoolTest covers. */
function testLocalScores(): void {
	const saves: RoomInitialConfig[] = [];
	const server = new LocalServer(
		(msg) => {
			if (msg.type === 'save') saves.push(msg.data);
		},
		{ bots: null, leaderboard: [] }
	);
	const savedScores = () => saves.at(-1)!.leaderboard.map((e) => [e.name, e.score]);

	server.handleClientMessage({ type: 'join_match', name: 'Tester', clientId: 'tester' });
	const session = (server as any).session;
	const player = session.players.get(1);
	player.score = 1234;
	session.recordPlayerRunScore(player);
	assert.deepEqual(savedScores(), [['TESTER', 1234]]);

	server.handleClientMessage({ type: 'update_profile', name: 'Renamed' });
	assert.deepEqual(savedScores(), [['RENAMED', 1234]]);

	// After taking over another tab's save, the same run still updates its own entry
	const other = { clientId: 'x', name: 'OTHER TAB', score: 9000, timestamp: 1, playStyle: 'manual' as const };
	server.useSave({ bots: null, leaderboard: [other, ...saves.at(-1)!.leaderboard] });
	player.score = 2000;
	session.recordPlayerRunScore(player);
	assert.deepEqual(savedScores(), [['OTHER TAB', 9000], ['RENAMED', 2000]]);

	server.handleClientMessage({ type: 'chat', text: '/leaderboard-reset' });
	assert.deepEqual(savedScores(), []);
	server.handleClientMessage({ type: 'leave_match' });
}

/** Each tab keeps the save in memory, so it must pick up what other tabs save. */
async function testOtherTabSaving(): Promise<void> {
	const player = new TestPlayer(new LocalBackend());
	await player.join();

	const otherScore = { ...SAVED_SCORES[0], name: 'OTHER TAB', score: 9000 };
	window.localStorage.setItem(SAVE_KEY, JSON.stringify({ bots: null, leaderboard: [otherScore] }));
	for (const listener of storageListeners) listener({ key: SAVE_KEY });
	await player.next('leaderboard', (msg) => msg.leaderboard[0]?.name === 'OTHER TAB');

	// Adding a CPU makes this tab write the whole save
	player.client.sendAddBot({ name: 'KEEPER' });
	await player.next('playerJoined');
	await delay(50);
	const saved = JSON.parse(window.localStorage.getItem(SAVE_KEY)!);
	assert.deepEqual(saved.leaderboard, [otherScore]);
	assert.ok(saved.bots.some((b: any) => b.name === 'KEEPER'));
	player.client.disconnect();
}

async function main(): Promise<void> {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vector_rush_backend_test_'));
	const leaderboardFile = path.join(tmpDir, 'leaderboard.json');
	fs.writeFileSync(leaderboardFile, JSON.stringify(SAVED_SCORES));
	delete process.env.HEADLESS_TEST;
	delete process.env.INACTIVITY_TIMEOUT_MINUTES;
	process.env.PORT = '0';
	process.env.WORKER_POOL_SIZE = '1';
	process.env.LEADERBOARD_FILE = leaderboardFile;
	process.env.PRIVATE_ROOMS_DIR = path.join(tmpDir, 'rooms');

	const { httpServer, shutdownServer, wss } = await import('../server/server.js');
	if (!httpServer.listening) {
		await new Promise<void>((resolve) => httpServer.once('listening', resolve));
	}
	installBrowserGlobals((httpServer.address() as { port: number }).port);

	try {
		const online = await playSession(new WebSocketBackend(), () => {
			for (const socket of wss.clients) socket.terminate();
		});
		console.log('[PASS] WebSocketBackend: a full session against a real server.');

		const localBackend = new LocalBackend();
		const local = await playSession(localBackend, () => {
			localBackend.send(null as any); // crashes the worker
		});
		console.log('[PASS] LocalBackend: a full session in the local worker.');

		assert.deepEqual(local, online);
		console.log('[PASS] Both backends gave the client the same results.');

		await testOtherTabSaving();
		console.log('[PASS] LocalBackend: keeps what another tab saved.');

		testLocalScores();
		console.log('[PASS] Local scores are saved, renamed and cleared.');
	} finally {
		await shutdownServer();
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
}

main().then(
	() => process.exit(0),
	(err) => {
		console.error('[FAIL]', err);
		process.exit(1);
	}
);
