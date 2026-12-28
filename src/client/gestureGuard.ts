/***********************************************************************************
Description: Global capture-phase gesture-origin & consumption guard preventing
touch/pointer tap-through ("ghost click") bugs whenever UI transitions occur
between pointerdown and compatibility mousedown/mouseup/click events.
***********************************************************************************/

export interface GestureElementLike {
	id?: string;
	isConnected?: boolean;
	parentElement?: GestureElementLike | null;
	closest?: (selector: string) => GestureElementLike | null;
	contains?: (other: unknown) => boolean;
}

export interface GestureEventTargetLike {
	addEventListener: (type: string, listener: (ev: any) => void, options?: any) => void;
	removeEventListener: (type: string, listener: (ev: any) => void, options?: any) => void;
}

interface GestureRecord {
	pointerId: number;
	downEl: GestureElementLike | null;
	downCtrl: GestureElementLike | null;
	downCtrlId: string;
	x: number;
	y: number;
	startedAt: number;
	endedAt: number;
	consumed: boolean;
	cancelled: boolean;
}

const INTERACTIVE_SELECTOR =
	'button, a, input, select, textarea, label, [role="button"], .neon-item, .vol-arrow, .menu-back-arrow';

const GESTURE_TTL_MS = 600;
const COORD_MATCH_RADIUS_PX = 48;

function defaultNow(): number {
	return typeof performance !== 'undefined' && typeof performance.now === 'function'
		? performance.now()
		: Date.now();
}

function toElement(target: unknown): GestureElementLike | null {
	if (!target || typeof target !== 'object') return null;
	const candidate = target as GestureElementLike;
	if (typeof candidate.closest === 'function' || typeof candidate.contains === 'function') {
		return candidate;
	}
	if (candidate.parentElement) {
		return candidate.parentElement;
	}
	return null;
}

function getInteractiveControl(el: GestureElementLike | null): GestureElementLike | null {
	if (!el || typeof el.closest !== 'function') return null;
	return el.closest(INTERACTIVE_SELECTOR);
}

function safeContains(parent: GestureElementLike | null, child: GestureElementLike | null): boolean {
	if (!parent || !child) return false;
	if (parent === child) return true;
	if (typeof parent.contains === 'function') {
		try {
			return parent.contains(child);
		} catch {
			return false;
		}
	}
	return false;
}

export function isSameGestureTarget(
	downEl: GestureElementLike | null,
	downCtrl: GestureElementLike | null,
	downCtrlId: string,
	targetEl: GestureElementLike | null
): boolean {
	if (!downEl || !targetEl) return false;

	const clickCtrl = getInteractiveControl(targetEl);

	// If the original pointerdown node was removed from the DOM (e.g. menu re-render via innerHTML),
	// only treat it as the same target when the exact same interactive control ID was re-rendered in place.
	if (downEl.isConnected === false) {
		return Boolean(downCtrlId && clickCtrl && clickCtrl.id === downCtrlId);
	}

	// Both start and end belong to interactive controls: must be the same control or nested (e.g. .vol-arrow inside .neon-item)
	if (downCtrl && clickCtrl) {
		return downCtrl === clickCtrl || safeContains(downCtrl, clickCtrl) || safeContains(clickCtrl, downCtrl);
	}

	// Neither belongs to an interactive control (e.g. clicking an overlay/modal backdrop to dismiss): must match exact element
	if (!downCtrl && !clickCtrl) {
		return downEl === targetEl;
	}

	// One is an interactive control and the other is not (e.g. canvas -> menu item, or gear button -> overlay backdrop)
	return false;
}

export class GestureGuard {
	private target: GestureEventTargetLike | null;
	private nowFn: () => number;
	private installed = false;
	private activePointers = new Map<number, GestureRecord>();
	private recentEnded: GestureRecord[] = [];
	private blockedCount = 0;

	private readonly onPointerDownBound: (ev: any) => void;
	private readonly onPointerUpBound: (ev: any) => void;
	private readonly onPointerCancelBound: (ev: any) => void;
	private readonly onMouseOrClickBound: (ev: any) => void;

	constructor(target?: GestureEventTargetLike | null, nowFn: () => number = defaultNow) {
		this.target = target !== undefined ? target : typeof document !== 'undefined' ? document : null;
		this.nowFn = nowFn;

		this.onPointerDownBound = (ev) => this.handlePointerDown(ev);
		this.onPointerUpBound = (ev) => this.handlePointerEnd(ev, false);
		this.onPointerCancelBound = (ev) => this.handlePointerEnd(ev, true);
		this.onMouseOrClickBound = (ev) => this.handleMouseOrClick(ev);
	}

	public install(): void {
		if (this.installed || !this.target) return;
		this.installed = true;
		this.target.addEventListener('pointerdown', this.onPointerDownBound, true);
		this.target.addEventListener('pointerup', this.onPointerUpBound, true);
		this.target.addEventListener('pointercancel', this.onPointerCancelBound, true);
		this.target.addEventListener('mousedown', this.onMouseOrClickBound, true);
		this.target.addEventListener('mouseup', this.onMouseOrClickBound, true);
		this.target.addEventListener('click', this.onMouseOrClickBound, true);
	}

	public dispose(): void {
		if (!this.installed || !this.target) return;
		this.installed = false;
		this.target.removeEventListener('pointerdown', this.onPointerDownBound, true);
		this.target.removeEventListener('pointerup', this.onPointerUpBound, true);
		this.target.removeEventListener('pointercancel', this.onPointerCancelBound, true);
		this.target.removeEventListener('mousedown', this.onMouseOrClickBound, true);
		this.target.removeEventListener('mouseup', this.onMouseOrClickBound, true);
		this.target.removeEventListener('click', this.onMouseOrClickBound, true);
		this.activePointers.clear();
		this.recentEnded.length = 0;
	}

	public getBlockedCount(): number {
		return this.blockedCount;
	}

	public consume(evOrPointerId?: Event | number | null): void {
		const now = this.nowFn();
		this.pruneExpired(now);

		const pointerId =
			typeof evOrPointerId === 'number'
				? evOrPointerId
				: evOrPointerId && typeof (evOrPointerId as any).pointerId === 'number'
					? (evOrPointerId as any).pointerId
					: 0;

		if (pointerId > 0) {
			const active = this.activePointers.get(pointerId);
			if (active) {
				active.consumed = true;
				return;
			}
			for (let i = this.recentEnded.length - 1; i >= 0; i--) {
				if (this.recentEnded[i].pointerId === pointerId) {
					this.recentEnded[i].consumed = true;
					return;
				}
			}
		}

		// Fallback: mark the most recently started active pointer, else newest ended gesture
		let latest: GestureRecord | null = null;
		for (const rec of this.activePointers.values()) {
			if (!latest || rec.startedAt >= latest.startedAt) {
				latest = rec;
			}
		}
		if (latest) {
			latest.consumed = true;
			return;
		}
		if (this.recentEnded.length > 0) {
			this.recentEnded[this.recentEnded.length - 1].consumed = true;
		}
	}

	private pruneExpired(now: number): void {
		let writeIdx = 0;
		for (let i = 0; i < this.recentEnded.length; i++) {
			const rec = this.recentEnded[i];
			if (now - rec.endedAt <= GESTURE_TTL_MS) {
				this.recentEnded[writeIdx++] = rec;
			}
		}
		this.recentEnded.length = writeIdx;
	}

	private handlePointerDown(ev: any): void {
		if (!ev || ev.isTrusted === false) return;
		const now = this.nowFn();
		this.pruneExpired(now);

		const pointerId = typeof ev.pointerId === 'number' ? ev.pointerId : 1;
		const downEl = toElement(ev.target);
		const downCtrl = getInteractiveControl(downEl);
		const rec: GestureRecord = {
			pointerId,
			downEl,
			downCtrl,
			downCtrlId: typeof downCtrl?.id === 'string' ? downCtrl.id : '',
			x: typeof ev.clientX === 'number' ? ev.clientX : 0,
			y: typeof ev.clientY === 'number' ? ev.clientY : 0,
			startedAt: now,
			endedAt: 0,
			consumed: false,
			cancelled: false
		};
		this.activePointers.set(pointerId, rec);
	}

	private handlePointerEnd(ev: any, cancelled: boolean): void {
		if (!ev || ev.isTrusted === false) return;
		const now = this.nowFn();
		this.pruneExpired(now);

		const pointerId = typeof ev.pointerId === 'number' ? ev.pointerId : 1;
		const rec = this.activePointers.get(pointerId);
		if (!rec) return;
		this.activePointers.delete(pointerId);
		rec.endedAt = now;
		if (cancelled) {
			rec.cancelled = true;
		}
		this.recentEnded.push(rec);
		if (this.recentEnded.length > 12) {
			this.recentEnded.shift();
		}
	}

	private findMatchingGesture(ev: any, now: number): { record: GestureRecord; endedIndex: number } | null {
		const pointerId = typeof ev.pointerId === 'number' ? ev.pointerId : 0;

		// 1. Exact pointerId match (Chromium PointerEvent click & multi-touch)
		if (pointerId > 0) {
			const active = this.activePointers.get(pointerId);
			if (active) {
				return { record: active, endedIndex: -1 };
			}
			for (let i = this.recentEnded.length - 1; i >= 0; i--) {
				if (this.recentEnded[i].pointerId === pointerId) {
					return { record: this.recentEnded[i], endedIndex: i };
				}
			}
		}

		// 2. Coordinate proximity fallback (MouseEvent mousedown/mouseup, or iOS Safari click with reset pointerId)
		const evX = typeof ev.clientX === 'number' ? ev.clientX : NaN;
		const evY = typeof ev.clientY === 'number' ? ev.clientY : NaN;
		if (Number.isFinite(evX) && Number.isFinite(evY)) {
			for (let i = this.recentEnded.length - 1; i >= 0; i--) {
				const rec = this.recentEnded[i];
				if (Math.hypot(rec.x - evX, rec.y - evY) <= COORD_MATCH_RADIUS_PX) {
					return { record: rec, endedIndex: i };
				}
			}
			let bestActive: GestureRecord | null = null;
			for (const rec of this.activePointers.values()) {
				if (Math.hypot(rec.x - evX, rec.y - evY) <= COORD_MATCH_RADIUS_PX) {
					if (!bestActive || rec.startedAt >= bestActive.startedAt) {
						bestActive = rec;
					}
				}
			}
			if (bestActive) {
				return { record: bestActive, endedIndex: -1 };
			}
		}

		// 3. Single-pointer fallback (handles large pointer drag across a wide element when only one pointer is in play)
		if (this.activePointers.size === 0 && this.recentEnded.length === 1) {
			const only = this.recentEnded[0];
			if (now - only.endedAt <= GESTURE_TTL_MS) {
				return { record: only, endedIndex: 0 };
			}
		}
		if (this.activePointers.size === 1 && this.recentEnded.length === 0) {
			const only = this.activePointers.values().next().value as GestureRecord;
			return { record: only, endedIndex: -1 };
		}

		return null;
	}

	private handleMouseOrClick(ev: any): void {
		if (!ev || ev.isTrusted === false) return;

		const evX = typeof ev.clientX === 'number' ? ev.clientX : 0;
		const evY = typeof ev.clientY === 'number' ? ev.clientY : 0;

		// Allow keyboard Enter/Space button activation (detail === 0 at origin with no pointer)
		if (ev.type === 'click' && ev.detail === 0 && evX === 0 && evY === 0) {
			return;
		}

		const now = this.nowFn();
		this.pruneExpired(now);

		const match = this.findMatchingGesture(ev, now);
		if (!match) {
			// No recent pointerdown recorded (e.g. screen reader / accessibility click) -> fail open
			return;
		}

		const { record, endedIndex } = match;
		const targetEl = toElement(ev.target);
		const allowed =
			!record.consumed &&
			!record.cancelled &&
			isSameGestureTarget(record.downEl, record.downCtrl, record.downCtrlId, targetEl);

		if (ev.type === 'click' && endedIndex >= 0) {
			// Retire matched gesture once its click arrives so no stray duplicate click can reuse it
			this.recentEnded.splice(endedIndex, 1);
		}

		if (!allowed) {
			this.blockedCount++;
			if (typeof ev.preventDefault === 'function') {
				ev.preventDefault();
			}
			if (typeof ev.stopImmediatePropagation === 'function') {
				ev.stopImmediatePropagation();
			} else if (typeof ev.stopPropagation === 'function') {
				ev.stopPropagation();
			}
		}
	}
}

let sSingletonGuard: GestureGuard | null = null;

export function installGestureGuard(): GestureGuard {
	if (!sSingletonGuard) {
		sSingletonGuard = new GestureGuard();
	}
	sSingletonGuard.install();
	if (typeof window !== 'undefined') {
		(window as any).__gestureGuard = sSingletonGuard;
	}
	return sSingletonGuard;
}

export function consumePointerGesture(evOrPointerId?: Event | number | null): void {
	sSingletonGuard?.consume(evOrPointerId);
}
