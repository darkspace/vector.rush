/***********************************************************************************
Description: Bounded circular ring-buffer storage for player rewind history.
Reuses pre-warmed slot objects across ticks so steady driving inside the
32-intersection rewind window triggers zero per-tick GC and stores full grid
coordinates without bit-packing truncation.
***********************************************************************************/

import {
	CARDINAL_DIR,
	type ClaimedSegment,
	GridVehicleState,
	type GridVehicleStateSnapshot
} from './gridCore.js';
import { VEHICLE_STATE } from '../shared/protocol.js';

const INITIAL_RING_CAPACITY = 64;

export interface DecodedHistoryEntry {
	serverTick: number;
	playerState: {
		state: VEHICLE_STATE;
		materializeFraction: number;
		gridState: GridVehicleStateSnapshot;
		trailSegCount: number;
		jumpCount: number;
		score: number;
	};
	claimedNext?: ClaimedSegment[];
}

interface HistorySlot {
	serverTick: number;
	state: VEHICLE_STATE;
	materializeFraction: number;
	gridState: GridVehicleStateSnapshot;
	trailSegCount: number;
	jumpCount: number;
	score: number;
	claimCount: number;
	claims: ClaimedSegment[];
}

export interface PlayerRestoreTarget {
	state: VEHICLE_STATE;
	materializeFraction: number;
	derezTime: number;
	gridState: GridVehicleState;
	trailSegments: { endTurn: number; endX: number; endZ: number }[];
	jumps: number[];
	score: number;
	jumpedTrailsThisLeap: Set<string>;
	updateCurrentTrailEnd(arena: any): void;
}

/**
 * Circular ring buffer holding recent per-tick snapshots and segment-claim deltas
 * within the active rewind window.
 */
export class PlayerHistoryBuffer {
	private ring: (HistorySlot | undefined)[] = [];
	private head = 0;
	private _length = 0;

	public get length(): number {
		return this._length;
	}

	public set length(newLength: number) {
		const target = Math.max(0, Math.min(this._length, newLength | 0));
		if (target === this._length) return;
		for (let i = target; i < this._length; i++) {
			this.slotAt(i).claimCount = 0;
		}
		this._length = target;
	}

	public clear(): void {
		this.ring = [];
		this.head = 0;
		this._length = 0;
	}

	private slotAt(index: number): HistorySlot {
		return this.ring[(this.head + index) & (this.ring.length - 1)]!;
	}

	private ensureCapacity(): void {
		if (this.ring.length === 0) {
			this.ring = new Array<HistorySlot | undefined>(INITIAL_RING_CAPACITY);
			this.head = 0;
			return;
		}
		if (this._length < this.ring.length) {
			return;
		}
		const oldCap = this.ring.length;
		const nextRing = new Array<HistorySlot | undefined>(oldCap * 2);
		for (let i = 0; i < this._length; i++) {
			nextRing[i] = this.ring[(this.head + i) & (oldCap - 1)];
		}
		this.ring = nextRing;
		this.head = 0;
	}

	/**
	 * Drops oldest history entries strictly before the retention floor `minDist` while keeping
	 * at least one entry at or below `minDist` so the full `[minDist, head]` span remains rewindable.
	 */
	public trimBeforeOdometer(minDist: number): void {
		const mask = this.ring.length - 1;
		while (this._length > 1 && this.slotAt(1).gridState.odometer < minDist) {
			this.slotAt(0).claimCount = 0;
			this.head = (this.head + 1) & mask;
			this._length--;
		}
	}

	public pushTick(
		serverTick: number,
		state: VEHICLE_STATE,
		materializeFraction: number,
		gs: GridVehicleState,
		trailSegCount: number,
		jumpCount: number,
		score: number
	): number {
		this.ensureCapacity();
		const logicalIndex = this._length;
		const physIndex = (this.head + logicalIndex) & (this.ring.length - 1);
		let slot = this.ring[physIndex];
		if (!slot) {
			slot = {
				serverTick: 0,
				state,
				materializeFraction,
				gridState: gs.cloneState(false),
				trailSegCount: 0,
				jumpCount: 0,
				score: 0,
				claimCount: 0,
				claims: []
			};
			this.ring[physIndex] = slot;
		} else {
			gs.copyStateInto(slot.gridState, false);
		}
		slot.serverTick = serverTick | 0;
		slot.state = state;
		slot.materializeFraction = materializeFraction;
		slot.trailSegCount = trailSegCount | 0;
		slot.jumpCount = jumpCount | 0;
		slot.score = score;
		slot.claimCount = 0;

		this._length = logicalIndex + 1;
		return logicalIndex;
	}

	public setClaims(index: number, segments: readonly ClaimedSegment[]): void {
		if (segments.length === 0 || index < 0 || index >= this._length) return;
		const slot = this.slotAt(index);
		const count = segments.length;
		for (let i = 0; i < count; i++) {
			const src = segments[i];
			const dst = slot.claims[i];
			if (dst) {
				dst.fromGX = src.fromGX;
				dst.fromGZ = src.fromGZ;
				dst.fromAirborne = src.fromAirborne;
				dst.toGX = src.toGX;
				dst.toGZ = src.toGZ;
				dst.toAirborne = src.toAirborne;
			} else {
				slot.claims[i] = { ...src };
			}
		}
		slot.claimCount = count;
	}

	public unwindRange(
		fromIndex: number,
		targetIndex: number,
		unclaimFn: (
			fromGX: number,
			fromGZ: number,
			fromAirborne: boolean,
			toGX: number,
			toGZ: number,
			toAirborne: boolean
		) => void
	): void {
		const hi = Math.min(fromIndex, this._length - 1);
		for (let i = hi; i >= targetIndex; i--) {
			const slot = this.slotAt(i);
			const count = slot.claimCount;
			if (count > 0) {
				for (let j = count - 1; j >= 0; j--) {
					const seg = slot.claims[j];
					unclaimFn(seg.fromGX, seg.fromGZ, seg.fromAirborne, seg.toGX, seg.toGZ, seg.toAirborne);
				}
				slot.claimCount = 0;
			}
		}
	}

	public restoreInto(index: number, player: PlayerRestoreTarget, arena: unknown): void {
		const slot = this.slotAt(index);
		player.state = slot.state;
		player.materializeFraction = slot.materializeFraction;
		player.derezTime = 0.0;
		player.gridState.restoreState(slot.gridState);

		if (player.trailSegments.length > slot.trailSegCount) {
			player.trailSegments.length = slot.trailSegCount;
		}
		if (player.trailSegments.length > 0) {
			player.trailSegments[player.trailSegments.length - 1].endTurn = 0;
			player.updateCurrentTrailEnd(arena);
		}
		if (player.jumps.length > slot.jumpCount) {
			player.jumps.length = slot.jumpCount;
		}
		player.score = slot.score;
		player.jumpedTrailsThisLeap.clear();
	}

	public getServerTick(index: number): number {
		return this.slotAt(index).serverTick;
	}

	public getOdometer(index: number): number {
		return this.slotAt(index).gridState.odometer;
	}

	public getSegmentProgress(index: number): number {
		return this.slotAt(index).gridState.segmentProgress;
	}

	public getGx(index: number): number {
		return this.slotAt(index).gridState.gx;
	}

	public getGz(index: number): number {
		return this.slotAt(index).gridState.gz;
	}

	public getCardinalDir(index: number): CARDINAL_DIR {
		return this.slotAt(index).gridState.cardinalDir;
	}

	public getJumpStep(index: number): number {
		return this.slotAt(index).gridState.jumpStep;
	}

	public getAirborne(index: number): boolean {
		return this.slotAt(index).gridState.airborne;
	}

	public getSegmentClaimed(index: number): boolean {
		return this.slotAt(index).gridState.segmentClaimed;
	}

	/** Decodes an entry into a plain object (diagnostic / test use only). */
	public getEntry(index: number): DecodedHistoryEntry {
		const slot = this.slotAt(index);
		let claimedNext: ClaimedSegment[] | undefined;
		if (slot.claimCount > 0) {
			claimedNext = [];
			for (let j = 0; j < slot.claimCount; j++) {
				claimedNext.push({ ...slot.claims[j] });
			}
		}
		return {
			serverTick: slot.serverTick,
			playerState: {
				state: slot.state,
				materializeFraction: slot.materializeFraction,
				gridState: { ...slot.gridState, turnQueue: [] },
				trailSegCount: slot.trailSegCount,
				jumpCount: slot.jumpCount,
				score: slot.score
			},
			claimedNext
		};
	}

	/** Array-compatible helper for test / diagnostic callers. */
	public filter(predicate: (entry: DecodedHistoryEntry, index: number) => boolean): DecodedHistoryEntry[] {
		const out: DecodedHistoryEntry[] = [];
		for (let i = 0; i < this._length; i++) {
			const e = this.getEntry(i);
			if (predicate(e, i)) {
				out.push(e);
			}
		}
		return out;
	}
}
