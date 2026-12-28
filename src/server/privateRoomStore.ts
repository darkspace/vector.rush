import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { type LeaderboardEntry, LeaderboardManager } from '../sim/leaderboard.js';
import { type PersistedBotConfig, type RoomInitialConfig, sanitizePersistedBots } from '../sim/roomConfig.js';

export const PRIVATE_ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PRIVATE_ROOM_CODE_LENGTH = 6;

export interface PersistedPrivateRoomData {
	roomCode: string;
	bots: PersistedBotConfig[] | null;
	leaderboard: LeaderboardEntry[];
}

interface RoomCacheEntry {
	data: PersistedPrivateRoomData;
	leaderboardManager: LeaderboardManager;
}

/** Normalize and validate a 6-character private room code; returns '' when invalid. */
export function normalizeRoomCode(raw: unknown): string {
	if (typeof raw !== 'string') return '';
	const clean = raw.trim().toUpperCase();
	if (clean.length !== PRIVATE_ROOM_CODE_LENGTH) return '';
	for (let i = 0; i < clean.length; i++) {
		if (!PRIVATE_ROOM_CODE_ALPHABET.includes(clean[i])) {
			return '';
		}
	}
	return clean;
}

/**
 * Derive a deterministic 6-character room code from a client's persistent clientId.
 * Falls back to cryptographic random characters when clientId is empty.
 */
export function derivePrivateRoomCode(clientId: string): string {
	const trimmed = typeof clientId === 'string' ? clientId.trim() : '';
	if (!trimmed) {
		const bytes = crypto.randomBytes(PRIVATE_ROOM_CODE_LENGTH);
		let out = '';
		for (let i = 0; i < PRIVATE_ROOM_CODE_LENGTH; i++) {
			out += PRIVATE_ROOM_CODE_ALPHABET[bytes[i] % PRIVATE_ROOM_CODE_ALPHABET.length];
		}
		return out;
	}
	const digest = crypto.createHash('sha256').update(trimmed).digest();
	let out = '';
	for (let i = 0; i < PRIVATE_ROOM_CODE_LENGTH; i++) {
		out += PRIVATE_ROOM_CODE_ALPHABET[digest[i] % PRIVATE_ROOM_CODE_ALPHABET.length];
	}
	return out;
}

/** Manages atomic disk persistence of per-room bot setups and isolated Top 10 leaderboards. */
export class PrivateRoomStore {
	private roomsDir: string;
	private cache: Map<string, RoomCacheEntry> = new Map<string, RoomCacheEntry>();

	constructor(roomsDir?: string) {
		this.roomsDir =
			roomsDir || process.env.PRIVATE_ROOMS_DIR || path.join(process.cwd(), 'data', 'rooms');
	}

	private getFilePath(roomCode: string): string {
		return path.join(this.roomsDir, `${roomCode}.json`);
	}

	public roomExistsOnDisk(roomCode: string): boolean {
		const norm = normalizeRoomCode(roomCode);
		if (!norm) return false;
		if (this.cache.has(norm)) return true;
		return fs.existsSync(this.getFilePath(norm));
	}

	private createCacheEntry(data: PersistedPrivateRoomData): RoomCacheEntry {
		const roomCode = data.roomCode;
		const lbManager = new LeaderboardManager({
			initialEntries: data.leaderboard,
			logPrefix: `[ROOM ${roomCode} LB]`,
			onSave: (entries) => {
				const existing = this.cache.get(roomCode);
				const target = existing ? existing.data : data;
				target.leaderboard = LeaderboardManager.sanitizeEntries(entries);
				this.writeRoomAtomic(target);
			}
		});
		const entry: RoomCacheEntry = { data, leaderboardManager: lbManager };
		this.cache.set(roomCode, entry);
		return entry;
	}

	private readRoomFromDisk(roomCode: string): PersistedPrivateRoomData | null {
		const filePath = this.getFilePath(roomCode);
		if (!fs.existsSync(filePath)) return null;
		try {
			const raw = fs.readFileSync(filePath, 'utf8');
			const parsed = JSON.parse(raw) as Record<string, unknown>;
			return {
				roomCode,
				bots: sanitizePersistedBots(parsed?.bots),
				leaderboard: LeaderboardManager.sanitizeEntries(parsed?.leaderboard)
			};
		} catch (err) {
			console.error(`[ROOM STORE] Error reading room ${roomCode}:`, err);
			return {
				roomCode,
				bots: null,
				leaderboard: []
			};
		}
	}

	private writeRoomAtomic(data: PersistedPrivateRoomData): void {
		try {
			if (!fs.existsSync(this.roomsDir)) {
				fs.mkdirSync(this.roomsDir, { recursive: true });
			}
			const filePath = this.getFilePath(data.roomCode);
			const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
			const payload: PersistedPrivateRoomData = {
				roomCode: data.roomCode,
				bots: data.bots === null ? null : data.bots.map((b) => ({ ...b })),
				leaderboard: LeaderboardManager.sanitizeEntries(data.leaderboard)
			};
			fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
			fs.renameSync(tmpPath, filePath);
		} catch (err) {
			console.error(`[ROOM STORE] Error writing room ${data.roomCode}:`, err);
		}
	}

	/** Load an existing room from cache/disk; returns null if not present on disk. */
	public loadExistingRoom(rawCode: string): RoomCacheEntry | null {
		const roomCode = normalizeRoomCode(rawCode);
		if (!roomCode) return null;
		const cached = this.cache.get(roomCode);
		if (cached) return cached;
		const loaded = this.readRoomFromDisk(roomCode);
		if (!loaded) return null;
		return this.createCacheEntry(loaded);
	}

	/** Load an existing room or create and persist a fresh empty room file if missing. */
	public getOrCreateRoom(rawCode: string): RoomCacheEntry {
		const roomCode = normalizeRoomCode(rawCode);
		if (!roomCode) {
			throw new Error(`Invalid private room code: ${String(rawCode)}`);
		}
		const existing = this.loadExistingRoom(roomCode);
		if (existing) return existing;
		const fresh: PersistedPrivateRoomData = {
			roomCode,
			bots: null,
			leaderboard: []
		};
		const entry = this.createCacheEntry(fresh);
		this.writeRoomAtomic(fresh);
		return entry;
	}

	public getInitialConfig(rawCode: string): RoomInitialConfig {
		const entry = this.getOrCreateRoom(rawCode);
		return {
			bots: entry.data.bots === null ? null : entry.data.bots.map((b) => ({ ...b })),
			leaderboard: entry.leaderboardManager.getTop10()
		};
	}

	public getLeaderboardManager(rawCode: string): LeaderboardManager {
		return this.getOrCreateRoom(rawCode).leaderboardManager;
	}

	public saveBots(rawCode: string, bots: PersistedBotConfig[]): void {
		const entry = this.getOrCreateRoom(rawCode);
		const sanitized = sanitizePersistedBots(bots) || [];
		entry.data.bots = sanitized;
		this.writeRoomAtomic(entry.data);
	}

	public clearLeaderboard(rawCode: string): void {
		const entry = this.getOrCreateRoom(rawCode);
		entry.leaderboardManager.clear();
	}
}
