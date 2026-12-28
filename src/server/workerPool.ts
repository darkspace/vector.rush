/***********************************************************************************
Description: Worker Thread Pool Manager (`SessionWorkerPool`) for vector.rush.
Spawns and supervises N persistent `node:worker_threads` Workers, performs weighted
least-loaded session sharding (`bots * 2 + humans + sessions * 0.5`), multiplexes
typed RPCs & zero-copy buffer recycling, and respawns workers after unexpected exits.
***********************************************************************************/

import os from 'node:os';
import { Worker } from 'node:worker_threads';
import type { LeaderboardEntry } from '../sim/leaderboard.js';
import type { SessionSummary } from '../sim/sessionTypes.js';
import type {
	MainToWorkerMessage,
	SessionWorkerData,
	WorkerToMainMessage
} from './workerProtocol.js';

const WORKER_SCRIPT_URL = new URL('./sessionWorker.js', import.meta.url);

export interface WorkerPoolEvents {
	onMessage(workerIndex: number, msg: WorkerToMainMessage): void;
	onWorkerCrashed(workerIndex: number, affectedMatchIds: string[], reason: string): void;
	getLeaderboardTop10(): LeaderboardEntry[];
}

interface WorkerLoadEntry {
	humanCount: number;
	botCount: number;
}

interface WorkerSlot {
	workerIndex: number;
	worker: Worker;
	sessions: Map<string, WorkerLoadEntry>;
}

interface PendingRpc {
	workerIndex: number;
	resolve: (reply: Extract<WorkerToMainMessage, { type: 'rpc_reply' }>) => void;
	reject: (err: Error) => void;
	timer: NodeJS.Timeout;
}

export function resolveWorkerPoolSize(): number {
	const rawEnv = process.env.WORKER_POOL_SIZE;
	if (rawEnv !== undefined && rawEnv.trim().length > 0) {
		const parsed = Number(rawEnv);
		if (Number.isFinite(parsed) && parsed >= 1) {
			return Math.min(32, Math.floor(parsed));
		}
	}
	const cpuCount =
		typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
	return Math.max(1, Math.min(8, cpuCount - 1));
}

export class SessionWorkerPool {
	private readonly poolSize: number;
	private readonly events: WorkerPoolEvents;
	private readonly slots: WorkerSlot[] = [];
	private readonly pendingRpcs: Map<number, PendingRpc> = new Map<number, PendingRpc>();
	private nextReqId = 1;
	private nextTieBreaker = 0;
	private shuttingDown = false;

	constructor(events: WorkerPoolEvents, poolSize: number = resolveWorkerPoolSize()) {
		this.poolSize = Math.max(1, poolSize);
		this.events = events;

		for (let i = 0; i < this.poolSize; i++) {
			this.slots.push(this.createSlot(i));
		}
		console.log(`[WORKER POOL] Started ${this.poolSize} simulation worker thread(s)`);
	}

	private createSlot(workerIndex: number): WorkerSlot {
		const slot: WorkerSlot = {
			workerIndex,
			worker: this.spawnWorker(workerIndex),
			sessions: new Map<string, WorkerLoadEntry>()
		};
		return slot;
	}

	private spawnWorker(workerIndex: number): Worker {
		const workerData: SessionWorkerData = {
			workerIndex,
			initialLeaderboard: this.events.getLeaderboardTop10()
		};
		const worker = new Worker(WORKER_SCRIPT_URL, { workerData });

		let handledFailure = false;
		const handleFailure = (reason: string): void => {
			if (this.shuttingDown || handledFailure) return;
			handledFailure = true;

			const slot = this.slots[workerIndex];
			const affectedMatchIds = slot ? Array.from(slot.sessions.keys()) : [];
			if (slot) {
				slot.sessions.clear();
			}

			for (const [reqId, pending] of this.pendingRpcs.entries()) {
				if (pending.workerIndex === workerIndex) {
					clearTimeout(pending.timer);
					this.pendingRpcs.delete(reqId);
					pending.reject(new Error(`Worker ${workerIndex} exited (${reason})`));
				}
			}

			console.error(
				`[WORKER POOL] Worker ${workerIndex} terminated unexpectedly (${reason}); affected sessions: [${affectedMatchIds.join(', ')}]. Respawning...`
			);
			try {
				this.events.onWorkerCrashed(workerIndex, affectedMatchIds, reason);
			} catch (err) {
				console.error('[WORKER POOL] Error in onWorkerCrashed callback:', err);
			}

			if (!this.shuttingDown && slot) {
				slot.worker = this.spawnWorker(workerIndex);
			}
		};

		worker.on('message', (msg: WorkerToMainMessage) => {
			if (this.shuttingDown) return;
			if (msg.type === 'rpc_reply') {
				const pending = this.pendingRpcs.get(msg.reqId);
				if (pending) {
					clearTimeout(pending.timer);
					this.pendingRpcs.delete(msg.reqId);
					pending.resolve(msg);
					return;
				}
			}
			this.events.onMessage(workerIndex, msg);
		});

		worker.on('error', (err: Error) => {
			handleFailure(err?.message || String(err));
		});

		worker.on('exit', (code: number) => {
			if (!this.shuttingDown && code !== 0) {
				handleFailure(`exit_code_${code}`);
			} else if (!this.shuttingDown) {
				handleFailure('unexpected_exit_0');
			}
		});

		return worker;
	}

	public getPoolSize(): number {
		return this.poolSize;
	}

	public computeWorkerLoad(workerIndex: number): number {
		const slot = this.slots[workerIndex];
		if (!slot) return Number.MAX_SAFE_INTEGER;
		let humans = 0;
		let bots = 0;
		for (const s of slot.sessions.values()) {
			humans += s.humanCount;
			bots += s.botCount;
		}
		return bots * 2 + humans + slot.sessions.size * 0.5;
	}

	public pickLeastLoadedWorker(): number {
		let bestIdx = this.nextTieBreaker % this.poolSize;
		let bestLoad = this.computeWorkerLoad(bestIdx);
		for (let offset = 1; offset < this.poolSize; offset++) {
			const idx = (this.nextTieBreaker + offset) % this.poolSize;
			const load = this.computeWorkerLoad(idx);
			if (load < bestLoad) {
				bestLoad = load;
				bestIdx = idx;
			}
		}
		this.nextTieBreaker = (bestIdx + 1) % this.poolSize;
		return bestIdx;
	}

	public reserveSessionLoad(workerIndex: number, matchId: string, humanCount = 0, botCount = 0): void {
		const slot = this.slots[workerIndex];
		if (!slot) return;
		slot.sessions.set(matchId, { humanCount, botCount });
	}

	public updateSessionLoad(workerIndex: number, matchId: string, humanCount: number, botCount: number): void {
		const slot = this.slots[workerIndex];
		if (!slot) return;
		slot.sessions.set(matchId, { humanCount, botCount });
	}

	public removeSessionLoad(workerIndex: number, matchId: string): void {
		const slot = this.slots[workerIndex];
		if (!slot) return;
		slot.sessions.delete(matchId);
	}

	public sendToWorker(
		workerIndex: number,
		msg: MainToWorkerMessage,
		transferList?: ArrayBuffer[]
	): void {
		if (this.shuttingDown) return;
		const slot = this.slots[workerIndex];
		if (!slot) return;
		try {
			if (transferList && transferList.length > 0) {
				slot.worker.postMessage(msg, transferList);
			} else {
				slot.worker.postMessage(msg);
			}
		} catch (err) {
			console.error(`[WORKER POOL] Failed posting message to worker ${workerIndex}:`, err);
		}
	}

	public rpcToWorker(
		workerIndex: number,
		buildMsg: (reqId: number) => MainToWorkerMessage,
		timeoutMs = 5000
	): Promise<Extract<WorkerToMainMessage, { type: 'rpc_reply' }>> {
		if (this.shuttingDown) {
			return Promise.reject(new Error('Worker pool is shutting down'));
		}
		const slot = this.slots[workerIndex];
		if (!slot) {
			return Promise.reject(new Error(`Invalid worker index ${workerIndex}`));
		}
		const reqId = this.nextReqId++;
		const msg = buildMsg(reqId);

		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				if (this.pendingRpcs.delete(reqId)) {
					reject(new Error(`RPC ${msg.type} (reqId=${reqId}) timed out on worker ${workerIndex}`));
				}
			}, timeoutMs);
			if (typeof timer.unref === 'function') {
				timer.unref();
			}

			this.pendingRpcs.set(reqId, {
				workerIndex,
				resolve,
				reject,
				timer
			});

			try {
				slot.worker.postMessage(msg);
			} catch (err) {
				clearTimeout(timer);
				this.pendingRpcs.delete(reqId);
				reject(err instanceof Error ? err : new Error(String(err)));
			}
		});
	}

	public broadcastAllWorkers(msg: MainToWorkerMessage): void {
		if (this.shuttingDown) return;
		for (let i = 0; i < this.slots.length; i++) {
			this.sendToWorker(i, msg);
		}
	}

	public recycleTickBuffer(workerIndex: number, buffer: ArrayBuffer): void {
		if (this.shuttingDown || !buffer || buffer.byteLength <= 0) return;
		const slot = this.slots[workerIndex];
		if (!slot) return;
		try {
			slot.worker.postMessage({ type: 'recycle_tick_buffer', buffer }, [buffer]);
		} catch {
			// Worker may have just crashed or terminated while the TCP write drained; drop safely.
		}
	}

	public async getAllSessionsSummary(timeoutMs = 1500): Promise<SessionSummary[]> {
		if (this.shuttingDown) return [];
		const activeIndices: number[] = [];
		for (const slot of this.slots) {
			if (slot.sessions.size > 0) {
				activeIndices.push(slot.workerIndex);
			}
		}
		if (activeIndices.length === 0) return [];

		const settled = await Promise.allSettled(
			activeIndices.map((idx) =>
				this.rpcToWorker(idx, (reqId) => ({ type: 'get_sessions_summary', reqId }), timeoutMs)
			)
		);
		const results: SessionSummary[] = [];
		for (const item of settled) {
			if (item.status === 'fulfilled' && item.value.ok && Array.isArray(item.value.summary)) {
				for (const s of item.value.summary) {
					results.push(s);
				}
			}
		}
		return results;
	}

	public getAggregateCounts(): { sessions: number; players: number; bots: number } {
		let sessions = 0;
		let players = 0;
		let bots = 0;
		for (const slot of this.slots) {
			sessions += slot.sessions.size;
			for (const entry of slot.sessions.values()) {
				players += entry.humanCount;
				bots += entry.botCount;
			}
		}
		return { sessions, players, bots };
	}

	/** Exposed primarily for integration/crash-recovery testing. */
	public async terminateWorkerForTest(workerIndex: number): Promise<void> {
		const slot = this.slots[workerIndex];
		if (!slot) return;
		await slot.worker.terminate();
	}

	public async shutdown(): Promise<void> {
		if (this.shuttingDown) return;
		this.shuttingDown = true;

		for (const [reqId, pending] of this.pendingRpcs.entries()) {
			clearTimeout(pending.timer);
			this.pendingRpcs.delete(reqId);
			pending.reject(new Error('Worker pool shut down'));
		}

		await Promise.allSettled(this.slots.map((slot) => slot.worker.terminate()));
	}
}
