/***********************************************************************************
Description: `GameBackend` for playing against CPUs without a server: runs the game
in a Web Worker and keeps the leaderboard and CPU setup in this browser.
***********************************************************************************/

import type { PageToWorkerMessage, WorkerToPageMessage } from '../local/localProtocol.js';
import { LeaderboardManager, toPublicLeaderboard } from '../sim/leaderboard.js';
import { type RoomInitialConfig, sanitizePersistedBots } from '../sim/roomConfig.js';
import type { GameBackend, GameBackendHandlers } from './gameBackend.js';

const STORAGE_KEY_LOCAL_SAVE = 'vector_rush_local_save';

function loadSave(): RoomInitialConfig {
	let raw: any = null;
	try {
		raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY_LOCAL_SAVE) ?? 'null');
	} catch (err) {
		console.warn('Failed to load the saved leaderboard and CPU setup:', err);
	}
	return {
		bots: sanitizePersistedBots(raw?.bots),
		leaderboard: LeaderboardManager.sanitizeEntries(raw?.leaderboard)
	};
}

function writeSave(data: RoomInitialConfig): void {
	try {
		window.localStorage.setItem(STORAGE_KEY_LOCAL_SAVE, JSON.stringify(data));
	} catch (err) {
		console.warn('Failed to save the leaderboard and CPU setup:', err);
	}
}

export class LocalBackend implements GameBackend {
	private worker: Worker | null = null;
	private ready = false;

	constructor() {
		// Fires only for changes made by other tabs; a null key means everything was cleared
		window.addEventListener('storage', (ev) => {
			if (ev.key === STORAGE_KEY_LOCAL_SAVE || ev.key === null) {
				this.post({ type: 'saved_elsewhere', saved: loadSave() });
			}
		});
	}

	public connect(handlers: GameBackendHandlers): void {
		if (this.worker) return;
		const worker = new Worker(new URL('../local/localWorker.ts', import.meta.url), { type: 'module' });
		this.worker = worker;

		worker.onmessage = (ev: MessageEvent<WorkerToPageMessage>) => {
			const msg = ev.data;
			switch (msg.type) {
				case 'ready':
					this.ready = true;
					handlers.onReady();
					break;
				case 'server_message':
					handlers.onMessage(JSON.parse(msg.json));
					break;
				case 'state_tick':
					handlers.onBinary(new DataView(msg.buffer));
					break;
				case 'save':
					writeSave(msg.data);
					break;
			}
		};

		// The worker failed to load or crashed, which is this backend's lost connection
		worker.onerror = () => {
			this.disconnect();
			handlers.onClose();
		};

		this.post({ type: 'start', saved: loadSave() });
	}

	public disconnect(): void {
		this.ready = false;
		if (!this.worker) return;
		this.worker.onmessage = null;
		this.worker.onerror = null;
		this.worker.terminate();
		this.worker = null;
	}

	public isReady(): boolean {
		return this.ready;
	}

	public send(msg: object): void {
		if (this.ready) {
			this.post({ type: 'client_message', msg });
		}
	}

	public async fetchLeaderboard(): Promise<any> {
		return { leaderboard: toPublicLeaderboard(loadSave().leaderboard) };
	}

	public getRegionName(): string | null {
		return null;
	}

	private post(msg: PageToWorkerMessage): void {
		this.worker?.postMessage(msg);
	}
}
