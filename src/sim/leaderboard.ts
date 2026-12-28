/***********************************************************************************
Description: Authoritative Leaderboard & Scoring Manager for vector.rush.
Keeps the Top 10 high scores in memory; the host persists them through `onSave`.
***********************************************************************************/

import { getPlayerTag } from '../shared/playerTag.js';
import { type LeaderboardEntry as PublicLeaderboardEntry, type PlayStyleWire } from '../shared/protocol.js';

export interface LeaderboardEntry {
	clientId: string;
	name: string;
	score: number;
	timestamp: number;
	playStyle?: PlayStyleWire;
}

/** Prepares entries for sending to clients, which must not see each other's `clientId`. */
export function toPublicLeaderboard(entries: LeaderboardEntry[]): PublicLeaderboardEntry[] {
	return entries.map(({ clientId, name, score, timestamp, playStyle }) => ({
		playerTag: getPlayerTag(clientId),
		name,
		score,
		timestamp,
		playStyle
	}));
}

export interface PointAwardEvent {
	playerId: number;
	name: string;
	points: number;
	description: string;
	totalScore: number;
	streakTier?: number;
}

export interface LeaderboardManagerOptions {
	/** Previously saved entries; sanitized on load, so unvalidated JSON is fine. */
	initialEntries?: unknown;
	onSave?: (entries: LeaderboardEntry[]) => void;
	logPrefix?: string;
}

export class LeaderboardManager {
	private entries: LeaderboardEntry[] = [];
	private entryRunIds: WeakMap<LeaderboardEntry, string> = new WeakMap<LeaderboardEntry, string>();
	private onSave?: (entries: LeaderboardEntry[]) => void;
	private logPrefix: string;

	constructor(opts: LeaderboardManagerOptions = {}) {
		this.onSave = opts.onSave;
		this.logPrefix = opts.logPrefix || '[LEADERBOARD]';
		this.entries = LeaderboardManager.sanitizeEntries(opts.initialEntries);
	}

	public static sanitizeEntries(raw: unknown): LeaderboardEntry[] {
		if (!Array.isArray(raw)) return [];
		return raw
			.filter((e) => e && typeof e.score === 'number')
			.map((e) => ({
				clientId: typeof e.clientId === 'string' ? e.clientId : '',
				name: String(e.name || 'ANONYMOUS').trim().slice(0, 24).toUpperCase(),
				score: Math.max(0, Math.floor(e.score)),
				timestamp: typeof e.timestamp === 'number' ? e.timestamp : Date.now(),
				playStyle: (e.playStyle === 'guardian' || e.playStyle === 'autojump')
					? e.playStyle
					: ('manual' as const)
			}))
			.sort((a, b) => b.score - a.score || a.timestamp - b.timestamp)
			.slice(0, 10);
	}

	public save(): void {
		if (!this.onSave) return;
		try {
			this.onSave(this.entries.map((e) => ({ ...e })));
		} catch (err) {
			console.error(`${this.logPrefix} Error in onSave callback:`, err);
		}
	}

	/** Takes over entries saved elsewhere, without saving them again. */
	public replaceEntries(raw: unknown): void {
		const keyOf = (e: LeaderboardEntry) => `${e.clientId}|${e.timestamp}|${e.score}`;
		const runIds = new Map(this.entries.map((e) => [keyOf(e), this.entryRunIds.get(e)]));
		this.entries = LeaderboardManager.sanitizeEntries(raw);
		for (const entry of this.entries) {
			const runId = runIds.get(keyOf(entry));
			if (runId) this.entryRunIds.set(entry, runId);
		}
	}

	public getTop10(): LeaderboardEntry[] {
		return this.entries.slice(0, 10);
	}

	public clear(): void {
		this.entries = [];
		this.entryRunIds = new WeakMap<LeaderboardEntry, string>();
		this.save();
		console.log(`${this.logPrefix} Leaderboard cleared.`);
	}

	/**
	 * Updates the player name associated with a specific runId (or clientId) if it exists on the leaderboard.
	 * Returns true if an entry's name was modified.
	 */
	public updateClientName(clientId: string, newName: string, runId?: string): boolean {
		if (!newName) return false;
		const cleanName = newName.trim().slice(0, 24).toUpperCase();
		if (!cleanName) return false;

		let changed = false;
		for (const entry of this.entries) {
			const matches = runId
				? this.entryRunIds.get(entry) === runId
				: Boolean(clientId && entry.clientId === clientId);
			if (matches && entry.name !== cleanName) {
				entry.name = cleanName;
				changed = true;
			}
		}
		if (changed) {
			this.save();
		}
		return changed;
	}

	/**
	 * Records an individual player run's score (upon crash, respawn, or leaving a match).
	 * Multiple entries with the same pilot name or clientId are allowed (tracks top 10 runs),
	 * while `runId` deduplicates multiple triggers within the same life (e.g. crash -> rewind -> crash,
	 * or crash -> respawn/leave). `clientId` continues to be stored in the background.
	 * Returns true if the leaderboard was updated.
	 */
	public recordScore(
		clientId: string,
		name: string,
		score: number,
		runId?: string,
		playStyle: PlayStyleWire = 'manual'
	): boolean {
		if (typeof score !== 'number' || score <= 0) return false;
		const cleanScore = Math.floor(score);
		if (cleanScore <= 0) return false;
		const cleanName = (name || 'PLAYER').trim().slice(0, 24).toUpperCase() || 'PLAYER';
		const safeClientId = typeof clientId === 'string' ? clientId : '';

		const existingIndex = runId
			? this.entries.findIndex((e) => this.entryRunIds.get(e) === runId)
			: -1;

		if (existingIndex >= 0) {
			const existing = this.entries[existingIndex];
			if (cleanScore > existing.score) {
				existing.score = cleanScore;
				existing.name = cleanName;
				existing.clientId = safeClientId || existing.clientId;
				existing.playStyle = playStyle;
				existing.timestamp = Date.now();
			} else {
				if (existing.name !== cleanName) {
					existing.name = cleanName;
					existing.playStyle = playStyle;
					this.save();
					return true;
				}
				return false;
			}
		} else {
			if (this.entries.length < 10 || cleanScore > this.entries[this.entries.length - 1].score) {
				const newEntry: LeaderboardEntry = {
					clientId: safeClientId,
					name: cleanName,
					score: cleanScore,
					timestamp: Date.now(),
					playStyle
				};
				if (runId) {
					this.entryRunIds.set(newEntry, runId);
				}
				this.entries.push(newEntry);
			} else {
				return false;
			}
		}

		this.entries.sort((a, b) => b.score - a.score || a.timestamp - b.timestamp);
		if (this.entries.length > 10) {
			this.entries = this.entries.slice(0, 10);
		}

		const rank =
			this.entries.findIndex((e) =>
				runId ? this.entryRunIds.get(e) === runId : e.clientId === safeClientId && e.score === cleanScore
			) + 1;
		if (rank > 0) {
			console.log(
				`${this.logPrefix} Rank #${rank} | Name: "${cleanName}" | Score: ${cleanScore.toLocaleString()} | Style: ${playStyle} | RunId: ${runId || 'none'} | Client: ${safeClientId || 'none'}`
			);
		}

		this.save();
		return true;
	}
}
