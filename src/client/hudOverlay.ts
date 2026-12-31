/***********************************************************************************
Description: Top-Right Opponent Compass HUD and Bottom-Left In-Game Chat HUD.
***********************************************************************************/

import {
	MINIGAME_PARK_COUNTDOWN_DURATION,
	MINIGAME_ROUND_COUNT,
	PERIMETER_MINIGAMES,
	POWER_COLLECTORS,
	POWER_DOWN_DURATION,
	POWER_DOWN_POST_DELAY,
	POWER_DOWN_TOTAL_DURATION,
	REACTOR_PHASE,
	RESTORE_KEYS_COUNTDOWN_DURATION,
	SESSION_SUMMARY_DURATION,
	SPIRES_PER_MINIGAME,
	SQUARE_POWERUP_DURATION,
	SWITCH_KEYS_COUNTDOWN_DURATION,
	WORM_INNER_QUADRANT_BOUNDS,
	isKeyTrackingPhase,
	isMinigamePhase,
	isSwitchPhase,
	isWormPhase
} from '../shared/gridDefs.js';
import {
	MINIGAME_FLAG_RACE_STARTED,
	type SessionSummaryPayload,
	VEHICLE_STATE
} from '../shared/protocol.js';
import { consumePointerGesture } from './gestureGuard.js';
import { isDomFullscreenActive, supportsDomFullscreen } from './mobileSupport.js';

export interface OpponentCompassInfo {
	playerId: number;
	name: string;
	color: number;
	worldX: number;
	worldZ: number;
	state: VEHICLE_STATE;
}

export interface ActiveKeyCompassInfo {
	armId: number;
	ownerId: number;
	color: number;
	worldX: number;
	worldZ: number;
}

export interface CompassPickupInfo {
	id?: number;
	worldX: number;
	worldZ: number;
	isSpire?: boolean;
	color?: number;
	/** Something to hunt. Only pointed at once no other entry is left. */
	isPrey?: boolean;
	/** What to do about it, shown under the round title while the pointer aims at it. */
	hint?: string;
}

/** The pointer only moves to another target of the same rank once that one is this much closer (world units). */
const OBJECTIVE_SWITCH_MARGIN = 8.0;

function hexToCss(hex: number): string {
	return '#' + Math.max(0, Math.min(0xffffff, hex)).toString(16).padStart(6, '0');
}

export class CompassHUD {
	private parentEl: HTMLElement | null = null;
	private container: HTMLElement | null = null;
	private canvas: HTMLCanvasElement | null = null;
	private edgeIndicatorEl: HTMLElement | null = null;
	private edgePolyEl: SVGPolygonElement | null = null;
	private ctx: CanvasRenderingContext2D | null = null;
	private pickups: CompassPickupInfo[] = [];
	private playerKey: ActiveKeyCompassInfo | null = null;
	private objective: CompassPickupInfo | null = null;
	private cylindricalWrapZ = true;
	private readonly _radarPt = { x: 0, y: 0 };
	private lastEdgeColor = '';
	private lastEdgeVisible = false;
	private cachedParentW = 0;
	private cachedParentH = 0;
	private lastEdgeState: { visible: boolean; x: number; y: number; angle: number; color: string } = {
		visible: false,
		x: 0,
		y: 0,
		angle: 0,
		color: ''
	};
	private readonly resolvedObjectiveTarget = {
		visible: false,
		dx: 0,
		dz: 0,
		dist: 0,
		colorHex: 0xffd700
	};

	private projectRadarBlip(
		worldX: number,
		worldZ: number,
		localX: number,
		localZ: number,
		fx: number,
		fz: number,
		rx: number,
		rz: number,
		cx: number,
		cy: number,
		outerR: number
	): void {
		const dx = worldX - localX;
		let dz = worldZ - localZ;
		if (this.cylindricalWrapZ) {
			if (dz > 500.0) dz -= 1000.0;
			else if (dz < -500.0) dz += 1000.0;
		}
		const dist = Math.hypot(dx, dz);
		const angle = Math.atan2(rx * dx + rz * dz, fx * dx + fz * dz);
		const blipR = Math.min(1.0, dist / 450.0) * (outerR - 10);
		this._radarPt.x = cx + Math.sin(angle) * blipR;
		this._radarPt.y = cy - Math.cos(angle) * blipR;
	}

	public setToroidal(enabled: boolean): void {
		this.cylindricalWrapZ = enabled;
	}

	public setPickups(pickups: CompassPickupInfo[]): void {
		this.pickups = pickups;
	}

	public setPlayerKey(key: ActiveKeyCompassInfo | null): void {
		this.playerKey = key;
	}

	public setObstacles(_obstacles: { worldX: number; worldZ: number }[]): void {
		// Obstacles removed from compass; point-pickups are shown instead
	}

	public init(parentContainerId = 'canvas-container'): void {
		if (typeof document === 'undefined') return;
		const parent = document.getElementById(parentContainerId) || document.body;
		this.parentEl = parent;
		const compassParent = document.getElementById('top-left-col') || parent;

		let wrap = document.getElementById('compass-hud');
		if (!wrap) {
			wrap = document.createElement('div');
			wrap.id = 'compass-hud';
			wrap.className = 'compass-hud compass-hidden';
			wrap.innerHTML = `
				<canvas id="compass-canvas" width="150" height="150"></canvas>
			`;
			if (compassParent.firstChild) {
				compassParent.insertBefore(wrap, compassParent.firstChild);
			} else {
				compassParent.appendChild(wrap);
			}
		}

		this.container = wrap;
		this.canvas = wrap.querySelector('#compass-canvas') as HTMLCanvasElement | null;
		if (this.canvas) {
			this.ctx = this.canvas.getContext('2d');
		}

		// Flight-sim screen-border objective indicator (lightweight GPU-composited neon diamond)
		let edgeEl = document.getElementById('objective-edge-indicator');
		if (!edgeEl) {
			edgeEl = document.createElement('div');
			edgeEl.id = 'objective-edge-indicator';
			edgeEl.className = 'objective-edge-indicator edge-indicator-hidden';
			edgeEl.setAttribute('aria-hidden', 'true');
			edgeEl.innerHTML = `
				<svg class="objective-edge-svg" viewBox="-13 -14 26 28" width="39" height="42" xmlns="http://www.w3.org/2000/svg">
					<polygon id="objective-edge-poly" points="0,-11.5 8.8,0 0,11.5 -8.8,0" fill="#ffd700" stroke="#ffffff" stroke-width="1.4" stroke-linejoin="round" />
				</svg>
			`;
			parent.appendChild(edgeEl);
		}
		this.edgeIndicatorEl = edgeEl;
		this.edgePolyEl = edgeEl.querySelector('#objective-edge-poly') as SVGPolygonElement | null;
		this.refreshParentBounds();
		if (typeof window !== 'undefined') {
			window.addEventListener('resize', () => this.refreshParentBounds());
			window.addEventListener('orientationchange', () => this.refreshParentBounds());
			window.visualViewport?.addEventListener('resize', () => this.refreshParentBounds());
		}
		if (typeof document !== 'undefined') {
			document.addEventListener('fullscreenchange', () => this.refreshParentBounds());
		}
	}

	private refreshParentBounds(): void {
		if (!this.parentEl) return;
		this.cachedParentW = this.parentEl.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 0);
		this.cachedParentH = this.parentEl.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 0);
	}

	public getObjectiveEdgeState(): { visible: boolean; x: number; y: number; angle: number; color: string } {
		return { ...this.lastEdgeState };
	}

	/** Returns the latest resolved target objective vector (cylindrically wrapped) & color matching the screen-edge diamond. */
	public getResolvedObjectiveTarget(): Readonly<{
		visible: boolean;
		dx: number;
		dz: number;
		dist: number;
		colorHex: number;
	}> {
		return this.resolvedObjectiveTarget;
	}

	private setEdgeIndicatorVisible(visible: boolean): void {
		if (visible === this.lastEdgeVisible) return;
		this.lastEdgeVisible = visible;
		this.lastEdgeState.visible = visible;
		if (!this.edgeIndicatorEl) return;
		this.edgeIndicatorEl.classList.toggle('edge-indicator-hidden', !visible);
	}

	/** What to do about the current pointer target ('' when it needs no explanation). */
	public getObjectiveHint(): string {
		return this.playerKey === null ? (this.objective?.hint ?? '') : '';
	}

	/** Nearest entry, looking at prey only when there is nothing else. */
	private pickObjective(localX: number, localZ: number): CompassPickupInfo | null {
		let best: CompassPickupInfo | null = null;
		let bestDist = Infinity;
		for (let i = 0; i < this.pickups.length; i++) {
			const p = this.pickups[i];
			if (best && !best.isPrey && p.isPrey) continue;
			const dx = p.worldX - localX;
			let dz = p.worldZ - localZ;
			if (this.cylindricalWrapZ) {
				if (dz > 500.0) dz -= 1000.0;
				else if (dz < -500.0) dz += 1000.0;
			}
			// The lists are rebuilt all the time, so the current target is recognized by its id
			const isCurrent = p.id !== undefined && p.id === this.objective?.id;
			const dist = Math.hypot(dx, dz) - (isCurrent ? OBJECTIVE_SWITCH_MARGIN : 0);
			if (dist < bestDist || (best?.isPrey && !p.isPrey)) {
				bestDist = dist;
				best = p;
			}
		}
		return best;
	}

	private updateEdgeObjectiveIndicator(
		localX: number,
		localZ: number,
		fx: number,
		fz: number,
		rx: number,
		rz: number,
		hideEdgeIndicator: boolean
	): void {
		const objective = this.playerKey === null ? this.pickObjective(localX, localZ) : null;
		this.objective = objective;
		if (!this.edgeIndicatorEl || hideEdgeIndicator) {
			this.resolvedObjectiveTarget.visible = false;
			this.setEdgeIndicatorVisible(false);
			return;
		}

		// Determine current objective: matching Vehicle Key takes priority; otherwise the picked charge/spire/creature
		let targetX = 0;
		let targetZ = 0;
		let targetColor = '';
		let targetColorHex = 0xffd700;
		let hasTarget = false;

		if (this.playerKey !== null) {
			targetX = this.playerKey.worldX;
			targetZ = this.playerKey.worldZ;
			targetColorHex = this.playerKey.color;
			targetColor = hexToCss(this.playerKey.color);
			hasTarget = true;
		} else if (objective) {
			targetX = objective.worldX;
			targetZ = objective.worldZ;
			hasTarget = true;
			targetColorHex =
				typeof objective.color === 'number' && objective.color > 0
					? objective.color
					: objective.isSpire
						? 0xffffff
						: 0xffd700;
			targetColor = hexToCss(targetColorHex);
		}

		if (!hasTarget) {
			this.resolvedObjectiveTarget.visible = false;
			this.setEdgeIndicatorVisible(false);
			return;
		}

		const dx = targetX - localX;
		let dz = targetZ - localZ;
		if (this.cylindricalWrapZ) {
			if (dz > 500.0) dz -= 1000.0;
			else if (dz < -500.0) dz += 1000.0;
		}
		this.resolvedObjectiveTarget.visible = true;
		this.resolvedObjectiveTarget.dx = dx;
		this.resolvedObjectiveTarget.dz = dz;
		this.resolvedObjectiveTarget.dist = Math.hypot(dx, dz);
		this.resolvedObjectiveTarget.colorHex = targetColorHex;

		if (this.cachedParentW <= 0 || this.cachedParentH <= 0) {
			this.refreshParentBounds();
		}
		const w = this.cachedParentW;
		const h = this.cachedParentH;
		if (w <= 40 || h <= 40) {
			this.setEdgeIndicatorVisible(false);
			return;
		}

		const angle = Math.atan2(rx * dx + rz * dz, fx * dx + fz * dz);
		const ux = Math.sin(angle);
		const uy = -Math.cos(angle);

		const cx = w * 0.5;
		const cy = h * 0.5;
		const margin = 24;
		const halfW = Math.max(10, cx - margin);
		const halfH = Math.max(10, cy - margin);

		const tx = Math.abs(ux) > 1e-6 ? halfW / Math.abs(ux) : Infinity;
		const ty = Math.abs(uy) > 1e-6 ? halfH / Math.abs(uy) : Infinity;
		const t = Math.min(tx, ty);

		const px = cx + ux * t;
		const py = cy + uy * t;

		if (targetColor !== this.lastEdgeColor) {
			this.lastEdgeColor = targetColor;
			if (this.edgePolyEl) {
				this.edgePolyEl.setAttribute('fill', targetColor);
			}
			this.edgeIndicatorEl.style.filter = `drop-shadow(0 0 8px ${targetColor}) drop-shadow(0 0 16px ${targetColor})`;
		}

		this.edgeIndicatorEl.style.transform = `translate3d(${(px - 19.5).toFixed(1)}px, ${(py - 21).toFixed(1)}px, 0) rotate(${angle.toFixed(4)}rad)`;
		this.lastEdgeState.x = px;
		this.lastEdgeState.y = py;
		this.lastEdgeState.angle = angle;
		this.lastEdgeState.color = targetColor;
		this.setEdgeIndicatorVisible(true);
	}

	public setVisible(visible: boolean): void {
		if (!this.container) return;
		if (visible) {
			this.container.classList.remove('compass-hidden');
			this.refreshParentBounds();
		} else {
			this.container.classList.add('compass-hidden');
			this.resolvedObjectiveTarget.visible = false;
			this.setEdgeIndicatorVisible(false);
		}
	}

	public setMatchStatus(_text: string): void {
		// Session mode / player-count pill removed from compass HUD
	}

	public update(
		localX: number,
		localZ: number,
		localColor: number,
		camFwdX: number,
		camFwdZ: number,
		opponents: OpponentCompassInfo[],
		hideEdgeIndicator = false
	): void {
		if (!this.ctx || !this.canvas) return;
		const ctx = this.ctx;
		const w = this.canvas.width;
		const h = this.canvas.height;
		const cx = 62;
		const cy = 62;
		const outerR = 54;
		const innerR = 32;

		ctx.clearRect(0, 0, w, h);
		ctx.save();
		ctx.scale(w / 124, h / 124);

		// Normalize horizontal camera forward vector (default to -Z if vertical/overhead)
		let fx = camFwdX;
		let fz = camFwdZ;
		const fLen = Math.hypot(fx, fz);
		if (fLen < 1e-4) {
			fx = 0.0;
			fz = -1.0;
		} else {
			fx /= fLen;
			fz /= fLen;
		}
		// Right-hand horizontal vector: forward x up(0,1,0) = (-fz, fx)
		const rx = -fz;
		const rz = fx;

		// 1. Radar background disc
		const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, outerR);
		grad.addColorStop(0, 'rgba(8, 22, 48, 0.82)');
		grad.addColorStop(1, 'rgba(3, 8, 20, 0.90)');
		ctx.fillStyle = grad;
		ctx.beginPath();
		ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
		ctx.fill();

		// 2. Outer neon ring & inner range ring
		ctx.strokeStyle = 'rgba(0, 229, 255, 0.65)';
		ctx.lineWidth = 1.6;
		ctx.beginPath();
		ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
		ctx.stroke();

		ctx.strokeStyle = 'rgba(45, 110, 185, 0.38)';
		ctx.lineWidth = 1.0;
		ctx.beginPath();
		ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
		ctx.stroke();

		// 3. Crosshairs & 12-o'clock forward notch
		ctx.strokeStyle = 'rgba(45, 110, 185, 0.30)';
		ctx.beginPath();
		ctx.moveTo(cx - outerR + 6, cy);
		ctx.lineTo(cx + outerR - 6, cy);
		ctx.moveTo(cx, cy - outerR + 6);
		ctx.lineTo(cx, cy + outerR - 6);
		ctx.stroke();

		// Due North indicator tick moving around the compass rim (world -Z)
		const northAngle = Math.atan2(-fx, -fz);
		const northSin = Math.sin(northAngle);
		const northCos = Math.cos(northAngle);
		ctx.save();
		ctx.strokeStyle = '#ffffff';
		ctx.shadowColor = 'rgba(255, 255, 255, 0.85)';
		ctx.shadowBlur = 4;
		ctx.lineWidth = 2.2;
		ctx.beginPath();
		ctx.moveTo(cx + northSin * (outerR + 4), cy - northCos * (outerR + 4));
		ctx.lineTo(cx + northSin * (outerR - 5), cy - northCos * (outerR - 5));
		ctx.stroke();
		ctx.restore();

		// 4. Local player center chevron
		const localCss = hexToCss(localColor);
		ctx.save();
		ctx.translate(cx, cy);
		ctx.fillStyle = localCss;
		ctx.shadowColor = localCss;
		ctx.shadowBlur = 6;
		ctx.beginPath();
		ctx.moveTo(0, -6);
		ctx.lineTo(4.5, 5);
		ctx.lineTo(0, 2.5);
		ctx.lineTo(-4.5, 5);
		ctx.closePath();
		ctx.fill();
		ctx.restore();

		// 5. Render active pickups: magnetic charges in yellow, white spires in bright white
		if (this.pickups.length > 0) {
			let hasSpire = false;
			ctx.save();
			ctx.fillStyle = '#ffd700';
			ctx.shadowColor = 'rgba(255, 225, 64, 0.95)';
			ctx.shadowBlur = 5;
			for (let i = 0; i < this.pickups.length; i++) {
				const p = this.pickups[i];
				if (p.isSpire) {
					hasSpire = true;
					continue;
				}
				this.projectRadarBlip(p.worldX, p.worldZ, localX, localZ, fx, fz, rx, rz, cx, cy, outerR);
				ctx.beginPath();
				ctx.arc(this._radarPt.x, this._radarPt.y, 2.2, 0, Math.PI * 2);
				ctx.fill();
			}
			if (hasSpire) {
				for (let i = 0; i < this.pickups.length; i++) {
					const p = this.pickups[i];
					if (!p.isSpire) continue;
					const spireCss = typeof p.color === 'number' && p.color > 0 ? hexToCss(p.color) : '#ffffff';
					ctx.fillStyle = spireCss;
					ctx.shadowColor = spireCss;
					ctx.shadowBlur = 7;
					this.projectRadarBlip(p.worldX, p.worldZ, localX, localZ, fx, fz, rx, rz, cx, cy, outerR);
					ctx.beginPath();
					ctx.arc(this._radarPt.x, this._radarPt.y, 2.8, 0, Math.PI * 2);
					ctx.fill();
				}
			}
			ctx.restore();
		}

		// 5b. Render ONLY the local/viewed player's matching Vehicle Key (radar blip + outer rim beacon)
		if (this.playerKey !== null) {
			const k = this.playerKey;
			const keyCss = hexToCss(k.color);
			const dx = k.worldX - localX;
			let dz = k.worldZ - localZ;
			if (this.cylindricalWrapZ) {
				if (dz > 500.0) dz -= 1000.0;
				else if (dz < -500.0) dz += 1000.0;
			}
			const angle = Math.atan2(rx * dx + rz * dz, fx * dx + fz * dz);
			const sinA = Math.sin(angle);
			const cosA = Math.cos(angle);

			// Directional rim diamond/key beacon on compass perimeter
			const rimR = outerR - 6.5;
			const rkx = cx + sinA * rimR;
			const rky = cy - cosA * rimR;
			ctx.save();
			ctx.translate(rkx, rky);
			ctx.rotate(angle);
			ctx.fillStyle = keyCss;
			ctx.strokeStyle = '#ffffff';
			ctx.lineWidth = 1.1;
			ctx.shadowColor = keyCss;
			ctx.shadowBlur = 10;
			ctx.beginPath();
			ctx.moveTo(0, -5.5);
			ctx.lineTo(4.2, 0);
			ctx.lineTo(0, 5.5);
			ctx.lineTo(-4.2, 0);
			ctx.closePath();
			ctx.fill();
			ctx.stroke();
			ctx.restore();

			// Proportional radar blip drawn as a miniature key-diamond icon
			this.projectRadarBlip(k.worldX, k.worldZ, localX, localZ, fx, fz, rx, rz, cx, cy, outerR);
			ctx.save();
			ctx.translate(this._radarPt.x, this._radarPt.y);
			ctx.fillStyle = keyCss;
			ctx.strokeStyle = '#ffffff';
			ctx.lineWidth = 1.0;
			ctx.shadowColor = keyCss;
			ctx.shadowBlur = 8;
			ctx.beginPath();
			ctx.arc(-1.8, 0, 2.6, 0, Math.PI * 2);
			ctx.fill();
			ctx.stroke();
			ctx.fillRect(0.6, -1.0, 4.2, 2.0);
			ctx.fillRect(3.2, 1.0, 1.4, 1.5);
			ctx.restore();
		}

		// 6. Render each opponent's colored radar dot (no rim arrows)
		for (let i = 0; i < opponents.length; i++) {
			const opp = opponents[i];
			const dx = opp.worldX - localX;
			let dz = opp.worldZ - localZ;
			if (this.cylindricalWrapZ) {
				if (dz > 500.0) dz -= 1000.0;
				else if (dz < -500.0) dz += 1000.0;
			}
			const dist = Math.hypot(dx, dz);

			const fwdDot = fx * dx + fz * dz;
			const rightDot = rx * dx + rz * dz;
			// Angle from 12 o'clock (+right is clockwise)
			const angle = Math.atan2(rightDot, fwdDot);

			const sinA = Math.sin(angle);
			const cosA = Math.cos(angle);

			const colCss = hexToCss(opp.color);
			const isDerez = opp.state === VEHICLE_STATE.DEREZ;

			// Inner proportional radar dot (scaled up to 400 units range)
			const normDist = Math.min(1.0, dist / 400.0);
			const blipR = 8 + normDist * (outerR - 20);
			const bx = cx + sinA * blipR;
			const by = cy - cosA * blipR;

			ctx.save();
			ctx.globalAlpha = isDerez ? 0.35 : 0.9;
			ctx.fillStyle = colCss;
			ctx.shadowColor = colCss;
			ctx.shadowBlur = 6;
			ctx.beginPath();
			ctx.arc(bx, by, 3.0, 0, Math.PI * 2);
			ctx.fill();
			ctx.restore();
		}

		ctx.restore();

		// 7. Update flight-sim screen-border objective triangle
		this.updateEdgeObjectiveIndicator(localX, localZ, fx, fz, rx, rz, hideEdgeIndicator);
	}
}

export type ChatActionCommandHandler = (command: string, args: string, raw: string) => boolean | void;

export class ChatHUD {
	private container: HTMLElement | null = null;
	private messagesEl: HTMLElement | null = null;
	private inputRowEl: HTMLElement | null = null;
	private inputEl: HTMLInputElement | null = null;
	private hintEl: HTMLElement | null = null;
	private inputActive = false;
	private keepFocusOnSend = false;
	private justClosedOnEsc = false;
	private onSendCallback: ((text: string) => void) | null = null;
	private onCommandCallback: ChatActionCommandHandler | null = null;
	private onFocusChangeCallback: ((focused: boolean) => void) | null = null;

	// Message history for Up/Down arrow recall
	private messageHistory: string[] = [];
	private historyIndex = -1;
	private tempInput = '';

	public setActionCommandHandler(handler: ChatActionCommandHandler | null): void {
		this.onCommandCallback = handler;
	}

	public setOnFocusChange(callback: ((focused: boolean) => void) | null): void {
		this.onFocusChangeCallback = callback;
	}

	public setKeepFocusOnSend(keep: boolean): void {
		this.keepFocusOnSend = keep;
	}

	public getKeepFocusOnSend(): boolean {
		return this.keepFocusOnSend;
	}

	public getMessageHistory(): string[] {
		return [...this.messageHistory];
	}

	public getLastTypedMessage(): string {
		return this.messageHistory.length > 0 ? this.messageHistory[this.messageHistory.length - 1] : '';
	}

	public init(parentContainerId = 'canvas-container', onSend: ((text: string) => void) | null = null): void {
		if (onSend) {
			this.onSendCallback = onSend;
		}
		if (typeof document === 'undefined') return;
		const parent = document.getElementById(parentContainerId) || document.body;

		let wrap = document.getElementById('chat-hud');
		if (!wrap) {
			wrap = document.createElement('div');
			wrap.id = 'chat-hud';
			wrap.className = 'chat-hud chat-hidden';
			wrap.innerHTML = `
				<div id="chat-messages" class="chat-messages"></div>
				<div id="chat-input-row" class="chat-input-row chat-input-hidden">
					<span class="chat-prompt">CHAT &gt;</span>
					<input id="chat-input" type="text" maxlength="140" placeholder="Type message or /command..." autocomplete="off" spellcheck="false" />
				</div>
				<div id="chat-hint" class="chat-hint">Press <kbd>Enter</kbd> to chat</div>
			`;
			parent.appendChild(wrap);
		}

		this.container = wrap;
		this.messagesEl = wrap.querySelector('#chat-messages') as HTMLElement | null;
		this.inputRowEl = wrap.querySelector('#chat-input-row') as HTMLElement | null;
		this.inputEl = wrap.querySelector('#chat-input') as HTMLInputElement | null;
		this.hintEl = wrap.querySelector('#chat-hint') as HTMLElement | null;

		if (this.inputEl) {
			this.inputEl.addEventListener('keydown', (e: KeyboardEvent) => {
				if (e.key === 'Enter') {
					e.preventDefault();
					e.stopPropagation();
					const text = this.inputEl ? this.inputEl.value.trim() : '';
					if (text) {
						// Record sent message to history (avoid consecutive duplicates)
						if (this.messageHistory.length === 0 || this.messageHistory[this.messageHistory.length - 1] !== text) {
							this.messageHistory.push(text);
						}
						this.historyIndex = -1;
						this.tempInput = '';

						if (text.startsWith('/')) {
							const match = text.slice(1).match(/^(\S+)(?:\s+(.*))?$/);
							const cmd = match ? match[1].toLowerCase() : '';
							const args = match && match[2] ? match[2].trim() : '';
							let handled = false;
							if (this.onCommandCallback) {
								handled = Boolean(this.onCommandCallback(cmd, args, text));
							}
							if (!handled) {
								if (this.onSendCallback) {
									this.onSendCallback(text);
								} else {
									this.addSystemMessage(`Unknown action command: /${cmd}`);
								}
							}
						} else {
							if (this.onSendCallback) {
								this.onSendCallback(text);
							}
						}
					}
					if (this.keepFocusOnSend) {
						// Retain chat input open & focused for entering more messages
						if (this.inputEl) {
							this.inputEl.value = '';
							this.inputEl.focus();
						}
					} else {
						this.closeInput();
					}
				} else if (e.key === 'Escape') {
					e.preventDefault();
					e.stopPropagation();
					this.justClosedOnEsc = true;
					this.closeInput();
				} else if (e.key === 'ArrowUp' || e.key === 'Up') {
					// Pressing Up Arrow displays the last typed message (or steps back in history)
					e.preventDefault();
					e.stopPropagation();
					if (this.messageHistory.length > 0 && this.inputEl) {
						if (this.historyIndex === -1) {
							this.tempInput = this.inputEl.value;
							this.historyIndex = this.messageHistory.length - 1;
						} else if (this.historyIndex > 0) {
							this.historyIndex--;
						}
						this.inputEl.value = this.messageHistory[this.historyIndex];
						const len = this.inputEl.value.length;
						this.inputEl.setSelectionRange(len, len);
					}
				} else if (e.key === 'ArrowDown' || e.key === 'Down') {
					// Pressing Down Arrow steps forward in history or restores typed draft
					e.preventDefault();
					e.stopPropagation();
					if (this.historyIndex !== -1 && this.inputEl) {
						if (this.historyIndex < this.messageHistory.length - 1) {
							this.historyIndex++;
							this.inputEl.value = this.messageHistory[this.historyIndex];
						} else {
							this.historyIndex = -1;
							this.inputEl.value = this.tempInput;
						}
						const len = this.inputEl.value.length;
						this.inputEl.setSelectionRange(len, len);
					}
				}
			});
			this.inputEl.addEventListener('focus', () => {
				if (!this.inputActive) {
					this.openInput();
				}
			});
			this.inputEl.addEventListener('blur', () => {
				if (this.inputActive && !this.keepFocusOnSend) {
					this.closeInput();
				}
			});
		}

		this.clear();
	}

	public setVisible(visible: boolean): void {
		if (!this.container) return;
		if (visible) {
			this.container.classList.remove('chat-hidden');
		} else {
			this.container.classList.add('chat-hidden');
			this.closeInput();
		}
	}

	public isInputActive(): boolean {
		return this.inputActive;
	}

	public ensureFocused(): void {
		if (this.inputActive && this.inputEl && typeof document !== 'undefined') {
			if (document.activeElement !== this.inputEl) {
				this.inputEl.focus();
			}
		}
	}

	public consumeJustClosedOnEsc(): boolean {
		if (this.justClosedOnEsc) {
			this.justClosedOnEsc = false;
			return true;
		}
		return false;
	}

	public openInput(keepFocusOnSend = false, initialText = ''): void {
		if (!this.inputRowEl || !this.inputEl) return;
		const wasActive = this.inputActive;
		this.inputActive = true;
		this.keepFocusOnSend = keepFocusOnSend;
		this.historyIndex = -1;
		this.tempInput = '';
		this.inputRowEl.classList.remove('chat-input-hidden');
		if (this.hintEl) {
			this.hintEl.style.display = 'none';
		}
		this.inputEl.value = initialText;
		this.inputEl.focus();
		if (initialText) {
			const len = initialText.length;
			this.inputEl.setSelectionRange(len, len);
		}
		if (!wasActive && this.onFocusChangeCallback) {
			this.onFocusChangeCallback(true);
		}
	}

	public closeInput(): void {
		const wasActive = this.inputActive;
		this.inputActive = false;
		this.keepFocusOnSend = false;
		this.historyIndex = -1;
		this.tempInput = '';
		if (this.inputRowEl) {
			this.inputRowEl.classList.add('chat-input-hidden');
		}
		if (this.hintEl) {
			this.hintEl.style.display = '';
		}
		if (this.inputEl) {
			this.inputEl.value = '';
			this.inputEl.blur();
		}
		const canvas = document.getElementById('game-canvas') as HTMLElement | null;
		if (canvas) {
			canvas.focus();
		}
		if (wasActive && this.onFocusChangeCallback) {
			this.onFocusChangeCallback(false);
		}
	}

	public clear(): void {
		if (this.messagesEl) {
			this.messagesEl.innerHTML = '';
		}
		this.closeInput();
		this.justClosedOnEsc = false;
		this.addSystemMessage('Type /help for commands.');
	}

	public addMessage(name: string, colorHex: number, text: string, playerId?: number): void {
		if (!this.messagesEl) return;
		const row = document.createElement('div');
		row.className = 'chat-msg-row';
		if (name === 'SYSTEM') {
			row.classList.add('chat-msg-system');
		}
		if (typeof playerId === 'number') {
			row.dataset.playerId = String(playerId);
		}

		const nameSpan = document.createElement('span');
		nameSpan.className = 'chat-msg-name';
		if (name === 'SYSTEM') {
			nameSpan.classList.add('chat-msg-system-name');
		}
		const css = hexToCss(colorHex);
		nameSpan.style.color = css;
		nameSpan.style.textShadow = `0 0 8px ${css}`;
		nameSpan.textContent = `${name}: `;

		const textSpan = document.createElement('span');
		textSpan.className = 'chat-msg-text';
		textSpan.textContent = text;

		row.appendChild(nameSpan);
		row.appendChild(textSpan);
		this.messagesEl.appendChild(row);

		while (this.messagesEl.children.length > 8) {
			this.messagesEl.removeChild(this.messagesEl.firstChild!);
		}
		this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
	}

	public updatePlayerMessages(playerId: number, newColorHex?: number, newName?: string): void {
		if (!this.messagesEl || typeof playerId !== 'number') return;
		const targetId = String(playerId);
		const css = typeof newColorHex === 'number' ? hexToCss(newColorHex) : null;

		for (let i = 0; i < this.messagesEl.children.length; i++) {
			const row = this.messagesEl.children[i] as HTMLElement;
			if (row.dataset.playerId !== targetId) continue;

			const nameSpan = row.querySelector('.chat-msg-name') as HTMLElement | null;
			if (!nameSpan) continue;

			if (css) {
				nameSpan.style.color = css;
				nameSpan.style.textShadow = `0 0 8px ${css}`;
			}
			if (typeof newName === 'string' && newName.trim().length > 0) {
				nameSpan.textContent = `${newName}: `;
			}
		}
	}

	public addSystemMessage(text: string): void {
		if (!this.messagesEl) return;
		const row = document.createElement('div');
		row.className = 'chat-msg-row chat-msg-system';

		const nameSpan = document.createElement('span');
		nameSpan.className = 'chat-msg-name chat-msg-system-name';
		nameSpan.style.color = '#ffffff';
		nameSpan.style.textShadow = '0 0 8px #ffffff';
		nameSpan.textContent = 'SYSTEM: ';

		const textSpan = document.createElement('span');
		textSpan.className = 'chat-msg-text';
		textSpan.textContent = text;

		row.appendChild(nameSpan);
		row.appendChild(textSpan);
		this.messagesEl.appendChild(row);

		while (this.messagesEl.children.length > 8) {
			this.messagesEl.removeChild(this.messagesEl.firstChild!);
		}
		this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
	}
}

export interface TopRightActionCallbacks {
	onGearToggle: () => void;
	onCameraToggle: () => void;
	onFullscreenToggle: () => void;
}

export interface TopRightActionState {
	menuOpen: boolean;
	showCamera: boolean;
	cameraHighlighted?: boolean;
	cameraLabel?: string;
	showFullscreen?: boolean;
}

const TOP_GEAR_ICON_SVG = `
<svg class="menu-gear-svg" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
	<circle cx="12" cy="12" r="3.2"></circle>
	<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
</svg>`;

const TOP_CLOSE_ICON_SVG = `
<svg class="menu-gear-svg" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
	<line x1="18" y1="6" x2="6" y2="18"></line>
	<line x1="6" y1="6" x2="18" y2="18"></line>
</svg>`;

const TOP_CAMERA_ICON_SVG = `
<svg class="menu-gear-svg" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
	<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
	<circle cx="12" cy="13" r="4"></circle>
</svg>`;

const TOP_FULLSCREEN_ENTER_SVG = `
<svg class="menu-gear-svg" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
	<path d="M8 3H5a2 2 0 0 0-2 2v3"></path>
	<path d="M21 8V5a2 2 0 0 0-2-2h-3"></path>
	<path d="M3 16v3a2 2 0 0 0 2 2h3"></path>
	<path d="M16 21h3a2 2 0 0 0 2-2v-3"></path>
</svg>`;

const TOP_FULLSCREEN_EXIT_SVG = `
<svg class="menu-gear-svg" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
	<path d="M8 3v3a2 2 0 0 1-2 2H3"></path>
	<path d="M21 8h-3a2 2 0 0 1-2-2V3"></path>
	<path d="M3 16h3a2 2 0 0 1 2 2v3"></path>
	<path d="M16 21v-3a2 2 0 0 1 2-2h3"></path>
</svg>`;

export class TopRightActionHUD {
	private callbacks: TopRightActionCallbacks;
	private container: HTMLElement | null = null;
	private gearBtn: HTMLButtonElement | null = null;
	private cameraBtn: HTMLButtonElement | null = null;
	private fullscreenBtn: HTMLButtonElement | null = null;
	private cleanups: (() => void)[] = [];
	private fsSupported = false;
	private lastMenuOpen: boolean | null = null;
	private lastShowCamera: boolean | null = null;
	private lastCamHighlight: boolean | null = null;
	private lastCamLabel = '';
	private lastShowFullscreen: boolean | null = null;
	private lastFullscreenActive: boolean | null = null;

	constructor(callbacks: TopRightActionCallbacks) {
		this.callbacks = callbacks;
	}

	public init(parentContainerId = 'canvas-container'): void {
		if (typeof document === 'undefined') return;
		if (this.container) return;

		const parent = document.getElementById(parentContainerId) || document.body;
		this.fsSupported = supportsDomFullscreen(parent);
		const wrap = document.createElement('div');
		wrap.id = 'top-right-actions';
		wrap.className = 'top-right-actions';
		wrap.innerHTML = `
			<button id="menu-gear-btn" type="button" class="menu-gear-btn" tabindex="-1" aria-label="Open Menu" aria-expanded="false">
				${TOP_GEAR_ICON_SVG}
			</button>
			<button id="camera-toggle-btn" type="button" class="menu-gear-btn hud-camera-btn hud-btn-hidden" tabindex="-1" aria-label="Switch Camera">
				${TOP_CAMERA_ICON_SVG}
			</button>
			<button id="fullscreen-toggle-btn" type="button" class="menu-gear-btn hud-fullscreen-btn hud-btn-hidden" tabindex="-1" aria-label="Enter Fullscreen" aria-pressed="false">
				${TOP_FULLSCREEN_ENTER_SVG}
			</button>
		`;
		const topBar = document.getElementById('top-hud-bar') || parent;
		topBar.appendChild(wrap);

		this.container = wrap;
		this.gearBtn = wrap.querySelector('#menu-gear-btn') as HTMLButtonElement | null;
		this.cameraBtn = wrap.querySelector('#camera-toggle-btn') as HTMLButtonElement | null;
		this.fullscreenBtn = wrap.querySelector('#fullscreen-toggle-btn') as HTMLButtonElement | null;

		this.bindInstantButton(this.gearBtn, () => this.callbacks.onGearToggle());
		this.bindInstantButton(this.cameraBtn, () => this.callbacks.onCameraToggle());
		this.bindClickButton(this.fullscreenBtn, () => this.callbacks.onFullscreenToggle());

		const onFsChange = (): void => {
			this.syncFullscreenButtonState();
		};
		document.addEventListener('fullscreenchange', onFsChange);
		document.addEventListener('webkitfullscreenchange', onFsChange);
		this.cleanups.push(() => {
			document.removeEventListener('fullscreenchange', onFsChange);
			document.removeEventListener('webkitfullscreenchange', onFsChange);
		});
		this.syncFullscreenButtonState();
	}

	private bindInstantButton(btn: HTMLButtonElement | null, onActivate: () => void): void {
		if (!btn) return;
		const clearActive = (): void => {
			btn.classList.remove('touch-active');
			if (typeof window !== 'undefined') {
				window.removeEventListener('pointerup', clearActive, true);
				window.removeEventListener('pointercancel', clearActive, true);
				window.removeEventListener('blur', clearActive);
			}
		};
		const onDown = (e: PointerEvent): void => {
			e.preventDefault();
			e.stopPropagation();
			consumePointerGesture(e);
			btn.classList.add('touch-active');
			if (typeof window !== 'undefined') {
				window.addEventListener('pointerup', clearActive, true);
				window.addEventListener('pointercancel', clearActive, true);
				window.addEventListener('blur', clearActive);
			}
			onActivate();
		};
		const onUp = (e: PointerEvent): void => {
			e.stopPropagation();
			clearActive();
		};
		const onClick = (e: Event): void => {
			e.preventDefault();
			e.stopPropagation();
		};
		const onContextMenu = (e: Event): void => {
			e.preventDefault();
		};
		btn.addEventListener('pointerdown', onDown);
		btn.addEventListener('pointerup', onUp);
		btn.addEventListener('pointercancel', onUp);
		btn.addEventListener('pointerleave', clearActive);
		btn.addEventListener('click', onClick);
		btn.addEventListener('contextmenu', onContextMenu);
		this.cleanups.push(() => {
			clearActive();
			btn.removeEventListener('pointerdown', onDown);
			btn.removeEventListener('pointerup', onUp);
			btn.removeEventListener('pointercancel', onUp);
			btn.removeEventListener('pointerleave', clearActive);
			btn.removeEventListener('click', onClick);
			btn.removeEventListener('contextmenu', onContextMenu);
		});
	}

	/**
	 * Native click binding for actions requiring browser user-activation gating
	 * (such as `requestFullscreen()` and `screen.orientation.lock()`).
	 */
	private bindClickButton(btn: HTMLButtonElement | null, onActivate: () => void): void {
		if (!btn) return;
		const clearActive = (): void => {
			btn.classList.remove('touch-active');
			if (typeof window !== 'undefined') {
				window.removeEventListener('pointerup', clearActive, true);
				window.removeEventListener('pointercancel', clearActive, true);
				window.removeEventListener('blur', clearActive);
			}
		};
		const onDown = (e: PointerEvent): void => {
			e.stopPropagation();
			btn.classList.add('touch-active');
			if (typeof window !== 'undefined') {
				window.addEventListener('pointerup', clearActive, true);
				window.addEventListener('pointercancel', clearActive, true);
				window.addEventListener('blur', clearActive);
			}
		};
		const onUp = (e: PointerEvent): void => {
			e.stopPropagation();
			clearActive();
		};
		const onClick = (e: Event): void => {
			e.preventDefault();
			e.stopPropagation();
			clearActive();
			onActivate();
		};
		const onContextMenu = (e: Event): void => {
			e.preventDefault();
		};
		btn.addEventListener('pointerdown', onDown);
		btn.addEventListener('pointerup', onUp);
		btn.addEventListener('pointercancel', onUp);
		btn.addEventListener('pointerleave', clearActive);
		btn.addEventListener('click', onClick);
		btn.addEventListener('contextmenu', onContextMenu);
		this.cleanups.push(() => {
			clearActive();
			btn.removeEventListener('pointerdown', onDown);
			btn.removeEventListener('pointerup', onUp);
			btn.removeEventListener('pointercancel', onUp);
			btn.removeEventListener('pointerleave', clearActive);
			btn.removeEventListener('click', onClick);
			btn.removeEventListener('contextmenu', onContextMenu);
		});
	}

	public syncFullscreenButtonState(): void {
		if (!this.fullscreenBtn) return;
		const active = isDomFullscreenActive();
		if (active === this.lastFullscreenActive) return;
		this.lastFullscreenActive = active;
		this.fullscreenBtn.classList.toggle('fs-active', active);
		this.fullscreenBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
		this.fullscreenBtn.setAttribute('aria-label', active ? 'Exit Fullscreen' : 'Enter Fullscreen');
		this.fullscreenBtn.innerHTML = active ? TOP_FULLSCREEN_EXIT_SVG : TOP_FULLSCREEN_ENTER_SVG;
	}

	public syncState(state: TopRightActionState): void {
		if (!this.container) return;

		if (state.menuOpen !== this.lastMenuOpen && this.gearBtn) {
			this.lastMenuOpen = state.menuOpen;
			this.gearBtn.classList.toggle('gear-open', state.menuOpen);
			this.gearBtn.setAttribute('aria-expanded', state.menuOpen ? 'true' : 'false');
			this.gearBtn.setAttribute('aria-label', state.menuOpen ? 'Close Menu' : 'Open Menu');
			this.gearBtn.innerHTML = state.menuOpen ? TOP_CLOSE_ICON_SVG : TOP_GEAR_ICON_SVG;
		}

		if (state.showCamera !== this.lastShowCamera && this.cameraBtn) {
			this.lastShowCamera = state.showCamera;
			this.cameraBtn.classList.toggle('hud-btn-hidden', !state.showCamera);
			if (!state.showCamera) {
				this.cameraBtn.classList.remove('touch-active');
			}
		}

		const highlighted = Boolean(state.cameraHighlighted);
		if (highlighted !== this.lastCamHighlight && this.cameraBtn) {
			this.lastCamHighlight = highlighted;
			this.cameraBtn.classList.toggle('cam-far', highlighted);
		}

		const label = state.cameraLabel || 'Switch Camera';
		if (label !== this.lastCamLabel && this.cameraBtn) {
			this.lastCamLabel = label;
			this.cameraBtn.setAttribute('aria-label', label);
		}

		const showFs = this.fsSupported && (state.showFullscreen ?? true);
		if (showFs !== this.lastShowFullscreen && this.fullscreenBtn) {
			this.lastShowFullscreen = showFs;
			this.fullscreenBtn.classList.toggle('hud-btn-hidden', !showFs);
		}
		if (showFs) {
			this.syncFullscreenButtonState();
		}
	}

	public dispose(): void {
		for (let i = 0; i < this.cleanups.length; i++) {
			this.cleanups[i]();
		}
		this.cleanups.length = 0;
		if (this.container && this.container.parentElement) {
			this.container.parentElement.removeChild(this.container);
		}
		this.container = null;
		this.gearBtn = null;
		this.cameraBtn = null;
		this.fullscreenBtn = null;
	}
}

export type SpectateJoinPrompt = 'keyboard' | 'gamepad' | 'none';

export interface SpectateHUDCallbacks {
	onJoinSpectate: () => void;
	onCycleSpectate: (delta: number) => void;
}

export interface SpectateHUDState {
	visible: boolean;
	spectatedName: string;
	spectatedColor: number;
	spectatableCount: number;
	joinPrompt?: SpectateJoinPrompt;
}

export class SpectateHUD {
	private callbacks: SpectateHUDCallbacks;
	private container: HTMLElement | null = null;
	private badgeEl: HTMLElement | null = null;
	private dotEl: HTMLElement | null = null;
	private nameEl: HTMLElement | null = null;
	private prevBtn: HTMLButtonElement | null = null;
	private joinBtn: HTMLButtonElement | null = null;
	private joinPromptEl: HTMLElement | null = null;
	private nextBtn: HTMLButtonElement | null = null;
	private cleanups: (() => void)[] = [];
	private lastVisible: boolean | null = null;
	private lastSpectatedName = '';
	private lastSpectatedColor = -1;
	private lastSpectatableCount = -1;
	private lastJoinPrompt: SpectateJoinPrompt | null = null;
	private badgeFlashTimer: ReturnType<typeof setTimeout> | null = null;

	constructor(callbacks: SpectateHUDCallbacks) {
		this.callbacks = callbacks;
	}

	public init(parentContainerId = 'canvas-container'): void {
		if (typeof document === 'undefined') return;
		if (this.container) return;

		const parent = document.getElementById(parentContainerId) || document.body;
		const wrap = document.createElement('div');
		wrap.id = 'mobile-spectate-controls';
		wrap.className = 'mobile-spectate-controls mobile-layer-hidden';
		wrap.innerHTML = `
			<div id="mobile-spectate-top-row" class="mobile-spectate-bar mobile-spectate-top-row">
				<button id="btn-spec-prev" type="button" class="mobile-action-btn mobile-btn-spec-nav mobile-layer-hidden" tabindex="-1" aria-label="Previous Vector">
					<span>&#9664;</span>
				</button>
				<div id="mobile-spectate-badge" class="mobile-spectate-badge">
					<span id="mobile-spectate-dot" class="mobile-spectate-dot"></span>
					<span class="mobile-spectate-prefix">SPECTATING:</span>
					<span id="mobile-spectate-name" class="mobile-spectate-name"></span>
				</div>
				<button id="btn-spec-next" type="button" class="mobile-action-btn mobile-btn-spec-nav mobile-layer-hidden" tabindex="-1" aria-label="Next Vector">
					<span>&#9654;</span>
				</button>
			</div>
			<div id="mobile-spectate-bar" class="mobile-spectate-bar">
				<button id="btn-spec-join" type="button" class="mobile-action-btn mobile-btn-spec-join" tabindex="-1" aria-label="Join Session">
					<span id="btn-spec-join-prompt" class="spec-join-prompt mobile-layer-hidden" aria-hidden="true"></span>
					<span>JOIN SESSION</span>
				</button>
			</div>
		`;
		parent.appendChild(wrap);

		this.container = wrap;
		this.badgeEl = wrap.querySelector('#mobile-spectate-badge') as HTMLElement | null;
		this.dotEl = wrap.querySelector('#mobile-spectate-dot') as HTMLElement | null;
		this.nameEl = wrap.querySelector('#mobile-spectate-name') as HTMLElement | null;
		this.prevBtn = wrap.querySelector('#btn-spec-prev') as HTMLButtonElement | null;
		this.joinBtn = wrap.querySelector('#btn-spec-join') as HTMLButtonElement | null;
		this.joinPromptEl = wrap.querySelector('#btn-spec-join-prompt') as HTMLElement | null;
		this.nextBtn = wrap.querySelector('#btn-spec-next') as HTMLButtonElement | null;

		this.bindInstantButton(this.joinBtn, () => this.callbacks.onJoinSpectate());
		this.bindInstantButton(this.prevBtn, () => this.callbacks.onCycleSpectate(-1));
		this.bindInstantButton(this.nextBtn, () => this.callbacks.onCycleSpectate(1));
	}

	public flashBadge(): void {
		if (!this.badgeEl) return;
		if (this.badgeFlashTimer !== null) {
			clearTimeout(this.badgeFlashTimer);
			this.badgeFlashTimer = null;
		}
		this.badgeEl.classList.remove('spec-badge-flash');
		void this.badgeEl.offsetWidth;
		this.badgeEl.classList.add('spec-badge-flash');
		this.badgeFlashTimer = setTimeout(() => {
			this.badgeFlashTimer = null;
			this.badgeEl?.classList.remove('spec-badge-flash');
		}, 280);
	}

	private clearActiveStates(): void {
		if (this.badgeFlashTimer !== null) {
			clearTimeout(this.badgeFlashTimer);
			this.badgeFlashTimer = null;
		}
		this.badgeEl?.classList.remove('spec-badge-flash');
		this.prevBtn?.classList.remove('touch-active');
		this.joinBtn?.classList.remove('touch-active');
		this.nextBtn?.classList.remove('touch-active');
		this.prevBtn?.blur();
		this.joinBtn?.blur();
		this.nextBtn?.blur();
	}

	private bindInstantButton(btn: HTMLButtonElement | null, onActivate: () => void): void {
		if (!btn) return;
		const clearActive = (): void => {
			btn.classList.remove('touch-active');
			if (typeof window !== 'undefined') {
				window.removeEventListener('pointerup', clearActive, true);
				window.removeEventListener('pointercancel', clearActive, true);
				window.removeEventListener('blur', clearActive);
			}
		};
		const onDown = (e: PointerEvent): void => {
			e.preventDefault();
			e.stopPropagation();
			if (btn.disabled) return;
			consumePointerGesture(e);
			btn.classList.add('touch-active');
			if (typeof window !== 'undefined') {
				window.addEventListener('pointerup', clearActive, true);
				window.addEventListener('pointercancel', clearActive, true);
				window.addEventListener('blur', clearActive);
			}
			onActivate();
		};
		const onUp = (e: PointerEvent): void => {
			e.stopPropagation();
			clearActive();
		};
		const onClick = (e: Event): void => {
			e.preventDefault();
			e.stopPropagation();
		};
		const onContextMenu = (e: Event): void => {
			e.preventDefault();
		};
		btn.addEventListener('pointerdown', onDown);
		btn.addEventListener('pointerup', onUp);
		btn.addEventListener('pointercancel', onUp);
		btn.addEventListener('pointerleave', clearActive);
		btn.addEventListener('click', onClick);
		btn.addEventListener('contextmenu', onContextMenu);
		this.cleanups.push(() => {
			clearActive();
			btn.removeEventListener('pointerdown', onDown);
			btn.removeEventListener('pointerup', onUp);
			btn.removeEventListener('pointercancel', onUp);
			btn.removeEventListener('pointerleave', clearActive);
			btn.removeEventListener('click', onClick);
			btn.removeEventListener('contextmenu', onContextMenu);
		});
	}

	public setVisible(visible: boolean): void {
		if (!this.container) return;
		if (visible === this.lastVisible) return;
		this.lastVisible = visible;
		this.clearActiveStates();
		this.container.classList.toggle('mobile-layer-hidden', !visible);
	}

	public syncState(state: SpectateHUDState): void {
		if (!this.container) return;
		const wasVisible = this.lastVisible === true;
		this.setVisible(state.visible);
		if (!state.visible) return;

		const targetChanged =
			state.spectatedName !== this.lastSpectatedName ||
			state.spectatedColor !== this.lastSpectatedColor;

		if (state.spectatedName !== this.lastSpectatedName && this.nameEl) {
			this.lastSpectatedName = state.spectatedName;
			this.nameEl.textContent = state.spectatedName || 'VECTOR';
		}
		if (state.spectatedColor !== this.lastSpectatedColor) {
			this.lastSpectatedColor = state.spectatedColor;
			const css = hexToCss(state.spectatedColor || 0x00ffff);
			if (this.dotEl) {
				this.dotEl.style.backgroundColor = css;
				this.dotEl.style.boxShadow = `0 0 8px ${css}`;
			}
			if (this.nameEl) {
				this.nameEl.style.color = css;
				this.nameEl.style.textShadow = `0 0 8px ${css}`;
			}
			if (this.badgeEl) {
				this.badgeEl.style.borderColor = css;
				this.badgeEl.style.setProperty?.('--spec-color', css);
			}
		}
		if (wasVisible && targetChanged) {
			this.flashBadge();
		}
		if (state.spectatableCount !== this.lastSpectatableCount) {
			this.lastSpectatableCount = state.spectatableCount;
			const showNav = state.spectatableCount > 1;
			this.prevBtn?.classList.toggle('mobile-layer-hidden', !showNav);
			this.nextBtn?.classList.toggle('mobile-layer-hidden', !showNav);
		}
		const promptMode: SpectateJoinPrompt = state.joinPrompt ?? 'none';
		if (promptMode !== this.lastJoinPrompt && this.joinPromptEl) {
			this.lastJoinPrompt = promptMode;
			if (promptMode === 'keyboard') {
				this.joinPromptEl.innerHTML = '<kbd class="spec-hotkey-key">Space</kbd>';
				this.joinPromptEl.classList.remove('mobile-layer-hidden');
			} else if (promptMode === 'gamepad') {
				this.joinPromptEl.innerHTML = '<span class="spec-hotkey-gamepad">A</span>';
				this.joinPromptEl.classList.remove('mobile-layer-hidden');
			} else {
				this.joinPromptEl.innerHTML = '';
				this.joinPromptEl.classList.add('mobile-layer-hidden');
			}
		}
	}

	public dispose(): void {
		this.clearActiveStates();
		for (let i = 0; i < this.cleanups.length; i++) {
			this.cleanups[i]();
		}
		this.cleanups.length = 0;
		if (this.container && this.container.parentElement) {
			this.container.parentElement.removeChild(this.container);
		}
		this.container = null;
		this.badgeEl = null;
		this.dotEl = null;
		this.nameEl = null;
		this.prevBtn = null;
		this.joinBtn = null;
		this.joinPromptEl = null;
		this.nextBtn = null;
	}
}

export type DerezPromptMode = 'keyboard' | 'gamepad' | 'none';

export interface DerezHUDCallbacks {
	onRewindHold: (down: boolean) => void;
	onRespawn: () => void;
}

export interface DerezHUDState {
	visible: boolean;
	isRewinding: boolean;
	canRespawn: boolean;
	promptMode: DerezPromptMode;
	rewindArrow?: string;
}

/**
 * Unified contextual post-crash (Rewind / Respawn) overlay rendered at the bottom-center
 * across all platforms (desktop, tablet, phone) with dynamic keyboard / gamepad / touch prompts.
 */
export class DerezHUD {
	private callbacks: DerezHUDCallbacks;
	private container: HTMLElement | null = null;
	private rewindBtn: HTMLButtonElement | null = null;
	private rewindIconEl: HTMLElement | null = null;
	private rewindPromptEl: HTMLElement | null = null;
	private rewindLabelEl: HTMLElement | null = null;
	private respawnBtn: HTMLButtonElement | null = null;
	private respawnPromptEl: HTMLElement | null = null;
	private cleanups: (() => void)[] = [];
	private rewindPointers = new Set<number>();
	private rewindHeld = false;
	private lastVisible: boolean | null = null;
	private lastIsRewinding: boolean | null = null;
	private lastCanRespawn: boolean | null = null;
	private lastPromptKey = '';

	constructor(callbacks: DerezHUDCallbacks) {
		this.callbacks = callbacks;
	}

	public init(parentContainerId = 'canvas-container'): void {
		if (typeof document === 'undefined') return;
		if (this.container) return;

		const parent = document.getElementById(parentContainerId) || document.body;
		const wrap = document.createElement('div');
		wrap.id = 'mobile-derez-controls';
		wrap.className = 'mobile-derez-controls mobile-layer-hidden';
		wrap.innerHTML = `
			<button id="btn-mobile-rewind" type="button" class="mobile-action-btn mobile-btn-rewind" tabindex="-1" aria-label="Hold to Rewind">
				<span id="btn-mobile-rewind-icon" class="derez-rewind-icon" aria-hidden="true">
					<svg viewBox="0 0 28 24" width="20" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
						<polygon points="13 19 4 12 13 5 13 19"></polygon>
						<polygon points="24 19 15 12 24 5 24 19"></polygon>
					</svg>
				</span>
				<span id="btn-mobile-rewind-prompt" class="spec-join-prompt mobile-layer-hidden" aria-hidden="true"></span>
				<span id="btn-mobile-rewind-label">HOLD TO REWIND</span>
			</button>
			<button id="btn-mobile-respawn" type="button" class="mobile-action-btn mobile-btn-respawn" tabindex="-1" aria-label="Respawn">
				<span id="btn-mobile-respawn-prompt" class="spec-join-prompt mobile-layer-hidden" aria-hidden="true"></span>
				<span>RESPAWN</span>
			</button>
		`;
		parent.appendChild(wrap);

		this.container = wrap;
		this.rewindBtn = wrap.querySelector('#btn-mobile-rewind') as HTMLButtonElement | null;
		this.rewindIconEl = wrap.querySelector('#btn-mobile-rewind-icon') as HTMLElement | null;
		this.rewindPromptEl = wrap.querySelector('#btn-mobile-rewind-prompt') as HTMLElement | null;
		this.rewindLabelEl = wrap.querySelector('#btn-mobile-rewind-label') as HTMLElement | null;
		this.respawnBtn = wrap.querySelector('#btn-mobile-respawn') as HTMLButtonElement | null;
		this.respawnPromptEl = wrap.querySelector('#btn-mobile-respawn-prompt') as HTMLElement | null;

		this.bindRewindHold(this.rewindBtn);
		this.bindInstantButton(this.respawnBtn, () => this.callbacks.onRespawn());
	}

	public isRewindButtonHeld(): boolean {
		return this.rewindHeld;
	}

	public clearActiveStates(): void {
		this.rewindPointers.clear();
		if (this.rewindHeld) {
			this.rewindHeld = false;
			this.callbacks.onRewindHold(false);
		}
		this.rewindBtn?.classList.remove('touch-active');
		this.respawnBtn?.classList.remove('touch-active');
		this.rewindBtn?.blur();
		this.respawnBtn?.blur();
	}

	private bindRewindHold(btn: HTMLButtonElement | null): void {
		if (!btn) return;
		const releaseAll = (): void => {
			this.rewindPointers.clear();
			btn.classList.remove('touch-active');
			if (this.rewindHeld) {
				this.rewindHeld = false;
				this.callbacks.onRewindHold(false);
			}
		};
		const onDown = (e: PointerEvent): void => {
			e.preventDefault();
			e.stopPropagation();
			if (btn.disabled) return;
			consumePointerGesture(e);
			try {
				btn.setPointerCapture(e.pointerId);
			} catch {
				// Ignore
			}
			const wasEmpty = this.rewindPointers.size === 0;
			this.rewindPointers.add(e.pointerId);
			if (wasEmpty) {
				btn.classList.add('touch-active');
				this.rewindHeld = true;
				this.callbacks.onRewindHold(true);
			}
		};
		const onRelease = (e: PointerEvent): void => {
			if (!this.rewindPointers.has(e.pointerId)) return;
			e.preventDefault();
			e.stopPropagation();
			this.rewindPointers.delete(e.pointerId);
			try {
				if (btn.hasPointerCapture(e.pointerId)) {
					btn.releasePointerCapture(e.pointerId);
				}
			} catch {
				// Ignore
			}
			if (this.rewindPointers.size === 0) {
				btn.classList.remove('touch-active');
				if (this.rewindHeld) {
					this.rewindHeld = false;
					this.callbacks.onRewindHold(false);
				}
			}
		};
		const onClick = (e: Event): void => {
			e.preventDefault();
			e.stopPropagation();
		};
		const onContextMenu = (e: Event): void => {
			e.preventDefault();
		};
		btn.addEventListener('pointerdown', onDown);
		btn.addEventListener('pointerup', onRelease);
		btn.addEventListener('pointercancel', onRelease);
		btn.addEventListener('lostpointercapture', onRelease);
		btn.addEventListener('click', onClick);
		btn.addEventListener('contextmenu', onContextMenu);
		if (typeof window !== 'undefined') {
			window.addEventListener('blur', releaseAll);
		}
		this.cleanups.push(() => {
			releaseAll();
			btn.removeEventListener('pointerdown', onDown);
			btn.removeEventListener('pointerup', onRelease);
			btn.removeEventListener('pointercancel', onRelease);
			btn.removeEventListener('lostpointercapture', onRelease);
			btn.removeEventListener('click', onClick);
			btn.removeEventListener('contextmenu', onContextMenu);
			if (typeof window !== 'undefined') {
				window.removeEventListener('blur', releaseAll);
			}
		});
	}

	private bindInstantButton(btn: HTMLButtonElement | null, onActivate: () => void): void {
		if (!btn) return;
		const clearActive = (): void => {
			btn.classList.remove('touch-active');
			if (typeof window !== 'undefined') {
				window.removeEventListener('pointerup', clearActive, true);
				window.removeEventListener('pointercancel', clearActive, true);
				window.removeEventListener('blur', clearActive);
			}
		};
		const onDown = (e: PointerEvent): void => {
			e.preventDefault();
			e.stopPropagation();
			if (btn.disabled) return;
			consumePointerGesture(e);
			btn.classList.add('touch-active');
			if (typeof window !== 'undefined') {
				window.addEventListener('pointerup', clearActive, true);
				window.addEventListener('pointercancel', clearActive, true);
				window.addEventListener('blur', clearActive);
			}
			onActivate();
		};
		const onUp = (e: PointerEvent): void => {
			e.stopPropagation();
			clearActive();
		};
		const onClick = (e: Event): void => {
			e.preventDefault();
			e.stopPropagation();
		};
		const onContextMenu = (e: Event): void => {
			e.preventDefault();
		};
		btn.addEventListener('pointerdown', onDown);
		btn.addEventListener('pointerup', onUp);
		btn.addEventListener('pointercancel', onUp);
		btn.addEventListener('pointerleave', clearActive);
		btn.addEventListener('click', onClick);
		btn.addEventListener('contextmenu', onContextMenu);
		this.cleanups.push(() => {
			clearActive();
			btn.removeEventListener('pointerdown', onDown);
			btn.removeEventListener('pointerup', onUp);
			btn.removeEventListener('pointercancel', onUp);
			btn.removeEventListener('pointerleave', clearActive);
			btn.removeEventListener('click', onClick);
			btn.removeEventListener('contextmenu', onContextMenu);
		});
	}

	public setVisible(visible: boolean): void {
		if (!this.container) return;
		if (visible === this.lastVisible) return;
		this.lastVisible = visible;
		if (!visible) {
			this.clearActiveStates();
		}
		this.container.classList.toggle('mobile-layer-hidden', !visible);
	}

	public syncState(state: DerezHUDState): void {
		if (!this.container) return;
		this.setVisible(state.visible);
		if (!state.visible) return;

		const isRewinding = state.isRewinding || this.rewindHeld;
		const arrow = state.rewindArrow || '↓';
		const promptMode = state.promptMode;
		const promptKey = `${promptMode}|${arrow}|${isRewinding ? 1 : 0}`;

		if (isRewinding !== this.lastIsRewinding) {
			this.lastIsRewinding = isRewinding;
			this.rewindBtn?.classList.toggle('is-rewinding', isRewinding);
			this.respawnBtn?.classList.toggle('mobile-layer-hidden', isRewinding);
		}

		if (state.canRespawn !== this.lastCanRespawn && this.respawnBtn) {
			this.lastCanRespawn = state.canRespawn;
			this.respawnBtn.disabled = !state.canRespawn;
		}

		if (promptKey !== this.lastPromptKey) {
			this.lastPromptKey = promptKey;

			if (this.rewindLabelEl) {
				if (isRewinding) {
					this.rewindLabelEl.textContent = 'REWINDING...';
				} else if (promptMode === 'none') {
					this.rewindLabelEl.textContent = 'HOLD TO REWIND';
				} else {
					this.rewindLabelEl.textContent = 'TO REWIND';
				}
			}

			if (this.rewindIconEl && this.rewindPromptEl) {
				if (promptMode === 'keyboard' || promptMode === 'gamepad') {
					this.rewindIconEl.classList.add('mobile-layer-hidden');
					this.rewindPromptEl.innerHTML = `<kbd class="derez-hotkey-key">${arrow}</kbd>`;
					this.rewindPromptEl.classList.remove('mobile-layer-hidden');
				} else {
					this.rewindIconEl.classList.remove('mobile-layer-hidden');
					this.rewindPromptEl.innerHTML = '';
					this.rewindPromptEl.classList.add('mobile-layer-hidden');
				}
			}

			if (this.respawnPromptEl) {
				if (promptMode === 'keyboard') {
					this.respawnPromptEl.innerHTML = '<kbd class="spec-hotkey-key">Space</kbd>';
					this.respawnPromptEl.classList.remove('mobile-layer-hidden');
				} else if (promptMode === 'gamepad') {
					this.respawnPromptEl.innerHTML = '<span class="spec-hotkey-gamepad">A</span>';
					this.respawnPromptEl.classList.remove('mobile-layer-hidden');
				} else {
					this.respawnPromptEl.innerHTML = '';
					this.respawnPromptEl.classList.add('mobile-layer-hidden');
				}
			}
		}
	}

	public dispose(): void {
		this.clearActiveStates();
		for (let i = 0; i < this.cleanups.length; i++) {
			this.cleanups[i]();
		}
		this.cleanups.length = 0;
		if (this.container && this.container.parentElement) {
			this.container.parentElement.removeChild(this.container);
		}
		this.container = null;
		this.rewindBtn = null;
		this.rewindIconEl = null;
		this.rewindPromptEl = null;
		this.rewindLabelEl = null;
		this.respawnBtn = null;
		this.respawnPromptEl = null;
	}
}

const WORM_ROUND_TITLES: readonly string[] = ['WORM HUNT', 'CENTIPEDES & LIGHT MOTHS', 'HUNTERS & JELLYFISH', 'STRIDERS & SHIELD CRABS'];

export interface MinigameHUDState {
	visible: boolean;
	phase: REACTOR_PHASE;
	round: number;
	flags: number;
	timerSec: number;
	collapseElapsedSec: number;
	finishedLocal: boolean;
	isSpectating?: boolean;
	localKeyAssigned?: boolean;
	localKeyCollected?: boolean;
	keysCollected?: number;
	keysTotal?: number;
	magnetronsCollected?: number;
	magnetronsTotal?: number;
	spiresCollected?: number;
	spiresTotal?: number;
	wormsCollected?: number;
	wormsTotal?: number;
	wormsActiveCount?: number;
	wormsSpireCount?: number;
	/** What to do about the thing the objective pointer aims at, if it aims at anything. */
	wormsHint?: string;
	/** 0..1 remaining trail above default 20u while a Light Moth is eating the viewed vehicle's tail (null/undefined otherwise). */
	mothDrainFrac?: number | null;
}

export class MinigameHUD {
	private container: HTMLElement | null = null;
	private titleEl: HTMLElement | null = null;
	private timerEl: HTMLElement | null = null;
	private statusEl: HTMLElement | null = null;
	private barTrackEl: HTMLElement | null = null;
	private barFillEl: HTMLElement | null = null;
	private launchEl: HTMLElement | null = null;
	private launchLabelEl: HTMLElement | null = null;
	private launchNumEl: HTMLElement | null = null;
	private lastVisible = false;
	private lastTitle = '';
	private lastTimer = '';
	private lastStatus = '';
	private lastUrgent = false;
	private lastMothUrgent = false;
	private lastShowBar = false;
	private lastCountdownBeepSec = -1;
	private lastLaunchVisible = false;
	private lastLaunchLabel = '';
	private lastLaunchNum = '';
	private lastLaunchMode: 'none' | 'wait' | 'ready' | 'go' = 'none';
	private lastLaunchBeepSec = -1;
	private wasWaitingForLaunch = false;
	private lastRoundIdx = -1;
	private goFlashUntilMs = 0;
	public onCountdownTick: ((urgent: boolean) => void) | null = null;
	public onLaunchGo: (() => void) | null = null;

	public init(canvasId = 'game-canvas'): void {
		if (typeof document === 'undefined') return;
		const canvas = document.getElementById(canvasId);
		const parent = canvas?.parentElement;
		if (!parent) return;

		const container = document.createElement('div');
		container.id = 'minigame-hud';
		container.className = 'minigame-hud minigame-hud-hidden';
		container.innerHTML = `
			<div class="minigame-hud-title"></div>
			<div class="minigame-hud-timer"></div>
			<div class="minigame-hud-status"></div>
			<div class="minigame-hud-bar-track minigame-hud-bar-hidden"><div class="minigame-hud-bar-fill"></div></div>
		`;
		const slot = document.getElementById('minigame-hud-slot') || parent;
		slot.appendChild(container);
		this.container = container;
		this.titleEl = container.querySelector('.minigame-hud-title');
		this.timerEl = container.querySelector('.minigame-hud-timer');
		this.statusEl = container.querySelector('.minigame-hud-status');
		this.barTrackEl = container.querySelector('.minigame-hud-bar-track');
		this.barFillEl = container.querySelector('.minigame-hud-bar-fill');

		const launchEl = document.createElement('div');
		launchEl.id = 'minigame-launch-countdown';
		launchEl.className = 'minigame-launch-countdown minigame-launch-hidden';
		launchEl.innerHTML = `
			<div class="minigame-launch-label"></div>
			<div class="minigame-launch-num"></div>
		`;
		parent.appendChild(launchEl);
		this.launchEl = launchEl;
		this.launchLabelEl = launchEl.querySelector('.minigame-launch-label');
		this.launchNumEl = launchEl.querySelector('.minigame-launch-num');
	}

	private setLaunchOverlay(visible: boolean, label = '', num = '', mode: 'none' | 'wait' | 'ready' | 'go' = 'none'): void {
		if (!this.launchEl) return;
		if (visible !== this.lastLaunchVisible) {
			this.lastLaunchVisible = visible;
			this.launchEl.classList.toggle('minigame-launch-hidden', !visible);
		}
		if (!visible) return;
		if (this.launchLabelEl && label !== this.lastLaunchLabel) {
			this.lastLaunchLabel = label;
			this.launchLabelEl.textContent = label;
		}
		if (mode !== this.lastLaunchMode) {
			this.lastLaunchMode = mode;
			this.launchEl.classList.toggle('minigame-launch-ready', mode === 'ready');
			this.launchEl.classList.toggle('minigame-launch-go', mode === 'go');
		}
		if (this.launchNumEl && num !== this.lastLaunchNum) {
			this.lastLaunchNum = num;
			this.launchNumEl.textContent = num;
			this.launchNumEl.classList.remove('minigame-launch-pop');
			// Force reflow so each countdown step replays the pop keyframe cleanly
			void this.launchNumEl.offsetWidth;
			this.launchNumEl.classList.add('minigame-launch-pop');
		}
	}

	public setVisible(visible: boolean): void {
		if (!this.container || visible === this.lastVisible) return;
		this.lastVisible = visible;
		this.container.classList.toggle('minigame-hud-hidden', !visible);
		if (!visible) {
			this.lastCountdownBeepSec = -1;
			this.lastLaunchBeepSec = -1;
			this.wasWaitingForLaunch = false;
			this.goFlashUntilMs = 0;
			if (this.lastMothUrgent) {
				this.lastMothUrgent = false;
				this.container.classList.remove('minigame-hud-moth-urgent');
			}
			this.setLaunchOverlay(false);
		}
	}

	public syncState(state: MinigameHUDState): void {
		if (!this.container) return;
		const phase = state.phase;
		const shouldShow =
			state.visible &&
			(phase === REACTOR_PHASE.ELEVATED ||
				phase === REACTOR_PHASE.POWER_DOWN ||
				isMinigamePhase(phase) ||
				isWormPhase(phase) ||
				isKeyTrackingPhase(phase));
		this.setVisible(shouldShow);
		if (!shouldShow) return;

		let title = '';
		let timerText = '';
		let statusText = '';
		let urgent = false;
		let mothUrgent = false;
		let showBar = false;
		let barPct = 0;
		let showLaunch = false;
		let launchLabel = '';
		let launchNum = '';
		let launchMode: 'none' | 'wait' | 'ready' | 'go' = 'none';

		if (phase === REACTOR_PHASE.ELEVATED) {
			const total = state.magnetronsTotal ?? 100;
			const picked = Math.max(0, Math.min(total, state.magnetronsCollected ?? 0));
			title = 'MAGNETRON COLLECTION';
			timerText = `${picked} / ${total}`;
			statusText =
				total > 0 && picked >= total
					? 'ALL MAGNETRONS COLLECTED'
					: 'JUMP MAGNETRONS ON SPEEDPADS';
			showBar = true;
			barPct = total > 0 ? Math.max(0, Math.min(100, (picked / total) * 100)) : 0;
			this.lastCountdownBeepSec = -1;
			this.lastLaunchBeepSec = -1;
			this.wasWaitingForLaunch = false;
			this.goFlashUntilMs = 0;
		} else if (isKeyTrackingPhase(phase)) {
			const isRestore =
				phase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC ||
				phase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE;
			title = isRestore ? 'REACTOR RESTORE' : 'REACTOR SHUTDOWN';
			this.lastLaunchBeepSec = -1;
			this.wasWaitingForLaunch = false;
			this.goFlashUntilMs = 0;

			if (!isSwitchPhase(phase)) {
				const initDur = isRestore ? RESTORE_KEYS_COUNTDOWN_DURATION : SWITCH_KEYS_COUNTDOWN_DURATION;
				timerText = `${initDur.toFixed(1)}s`;
				statusText = isRestore ? 'DEPLOYING CENTER SPIRES...' : 'DEPLOYING SHUTDOWN KEYS...';
				this.lastCountdownBeepSec = -1;
			} else {
				const rem = Math.max(0.0, state.timerSec);
				timerText = `${rem.toFixed(1)}s`;
				const keysCollected = state.keysCollected ?? 0;
				const keysTotal = state.keysTotal ?? 0;
				const localSpiresCollected = state.spiresCollected ?? 0;
				const localSpiresTotal = state.spiresTotal ?? 4;
				if (state.isSpectating) {
					statusText = keysTotal > 0 ? `SPECTATING — KEYS ${keysCollected} / ${keysTotal}` : 'SPECTATING';
					this.lastCountdownBeepSec = -1;
				} else if (state.localKeyCollected || !state.localKeyAssigned) {
					statusText =
						keysTotal > 1
							? `KEY COLLECTED — WAITING FOR OTHERS (${keysCollected} / ${keysTotal})`
							: 'KEY COLLECTED — WAITING FOR OTHERS';
					this.lastCountdownBeepSec = -1;
				} else if (isRestore && localSpiresCollected < localSpiresTotal) {
					statusText = `COLLECT YOUR SPIRES (${localSpiresCollected} / ${localSpiresTotal})`;
					urgent = rem <= 5.0 && rem > 0.0;
					const ceilSec = Math.ceil(rem);
					if (ceilSec >= 1 && ceilSec <= 5 && ceilSec !== this.lastCountdownBeepSec) {
						this.lastCountdownBeepSec = ceilSec;
						this.onCountdownTick?.(ceilSec <= 2);
					}
				} else {
					statusText = keysTotal > 1 ? `COLLECT YOUR KEY — ${keysCollected} / ${keysTotal}` : 'COLLECT YOUR KEY';
					urgent = rem <= 5.0 && rem > 0.0;
					const ceilSec = Math.ceil(rem);
					if (ceilSec >= 1 && ceilSec <= 5 && ceilSec !== this.lastCountdownBeepSec) {
						this.lastCountdownBeepSec = ceilSec;
						this.onCountdownTick?.(ceilSec <= 2);
					}
				}
			}
		} else if (phase === REACTOR_PHASE.POWER_DOWN) {
			const rem = Math.max(0.0, POWER_DOWN_TOTAL_DURATION - state.collapseElapsedSec);
			const isLowered = POWER_DOWN_POST_DELAY > 0 && state.collapseElapsedSec >= POWER_DOWN_DURATION;
			title = isLowered ? 'PERIMETER CIRCUIT' : 'GRID POWERING DOWN';
			timerText = `${rem.toFixed(1)}s`;
			statusText = isLowered ? 'CIRCUIT STARTING SOON' : 'PREPARE FOR PERIMETER CIRCUIT';
			showBar = true;
			barPct = isLowered
				? Math.max(0, Math.min(100, ((state.collapseElapsedSec - POWER_DOWN_DURATION) / POWER_DOWN_POST_DELAY) * 100))
				: Math.max(0, Math.min(100, (state.collapseElapsedSec / POWER_DOWN_DURATION) * 100));
			this.lastCountdownBeepSec = -1;
			this.lastLaunchBeepSec = -1;
			this.wasWaitingForLaunch = false;
			this.goFlashUntilMs = 0;
		} else if (isWormPhase(phase)) {
			const roundIdx = Math.max(0, Math.min(MINIGAME_ROUND_COUNT - 1, state.round));
			const bounds = WORM_INNER_QUADRANT_BOUNDS[roundIdx];
			const total = state.wormsTotal ?? 0;
			const collected = Math.max(0, Math.min(total, state.wormsCollected ?? 0));
			const activeWorms = state.wormsActiveCount ?? 0;
			title = `${WORM_ROUND_TITLES[roundIdx]} — ${bounds ? bounds.quadrant : 'INNER'} QUADRANT`;
			timerText = `${collected} / ${total}`;
			statusText =
				total > 0 && collected >= total
					? 'RESTORING OUTER SECTORS...'
					: state.wormsHint ||
						(activeWorms > 0 ? 'BEAT THE CREATURES FOR THEIR WHITE SPIRES' : 'COLLECT WHITE SPIRES');
			showBar = true;
			if (typeof state.mothDrainFrac === 'number' && Number.isFinite(state.mothDrainFrac)) {
				mothUrgent = true;
				barPct = Math.max(0, Math.min(100, state.mothDrainFrac * 100));
			} else {
				barPct = total > 0 ? Math.max(0, Math.min(100, (collected / total) * 100)) : 0;
			}
			this.lastCountdownBeepSec = -1;
			this.lastLaunchBeepSec = -1;
			this.wasWaitingForLaunch = false;
			this.goFlashUntilMs = 0;
		} else {
			const roundIdx = Math.max(0, Math.min(MINIGAME_ROUND_COUNT - 1, state.round));
			if (roundIdx !== this.lastRoundIdx) {
				this.lastRoundIdx = roundIdx;
				this.wasWaitingForLaunch = false;
				this.lastLaunchBeepSec = -1;
				this.goFlashUntilMs = 0;
			}
			const spec = PERIMETER_MINIGAMES[roundIdx];
			title = `RACE ${roundIdx + 1} / ${MINIGAME_ROUND_COUNT} — ${spec ? spec.name.toUpperCase() : 'PERIMETER RUN'}`;

			if (phase === REACTOR_PHASE.MINIGAME_INTRO_CINEMATIC) {
				timerText = `${(spec ? spec.countdownSec : 60).toFixed(1)}s`;
				statusText = `LOCATING SPIRE 1 / ${SPIRES_PER_MINIGAME}...`;
				this.lastCountdownBeepSec = -1;
				this.lastLaunchBeepSec = -1;
				this.wasWaitingForLaunch = false;
				this.goFlashUntilMs = 0;
			} else if (phase === REACTOR_PHASE.MINIGAME_ACTIVE) {
				const raceStarted = (state.flags & MINIGAME_FLAG_RACE_STARTED) !== 0;
				const rem = Math.max(0.0, state.timerSec);
				if (!raceStarted) {
					const launchRemSec = Math.max(0.0, Math.min(MINIGAME_PARK_COUNTDOWN_DURATION, rem));
					const launchCount = Math.max(
						1,
						Math.min(Math.ceil(MINIGAME_PARK_COUNTDOWN_DURATION), Math.ceil(launchRemSec))
					);
					timerText = `${(spec ? spec.countdownSec : 60).toFixed(1)}s`;
					statusText = 'LAUNCH COUNTDOWN';
					this.lastCountdownBeepSec = -1;
					this.wasWaitingForLaunch = true;
					this.goFlashUntilMs = 0;

					showLaunch = true;
					launchLabel = 'GET READY';
					launchNum = String(launchCount);
					launchMode = 'ready';

					if (launchCount !== this.lastLaunchBeepSec) {
						this.lastLaunchBeepSec = launchCount;
						this.onCountdownTick?.(launchCount === 1);
					}
				} else {
					const nowMs = performance.now();
					if (this.wasWaitingForLaunch) {
						this.wasWaitingForLaunch = false;
						this.lastLaunchBeepSec = -1;
						this.goFlashUntilMs = nowMs + 750;
						this.onLaunchGo?.();
					}
					if (nowMs < this.goFlashUntilMs) {
						showLaunch = true;
						launchLabel = 'RACE START';
						launchNum = 'GO!';
						launchMode = 'go';
					}

					timerText = `${rem.toFixed(1)}s`;
					const spireTotal = state.spiresTotal ?? SPIRES_PER_MINIGAME;
					const spireDone = Math.max(0, Math.min(spireTotal, state.spiresCollected ?? 0));
					if (state.finishedLocal) {
						statusText = `${spireTotal} / ${spireTotal} SPIRES CLAIMED — WAITING FOR FINISHERS`;
						this.lastCountdownBeepSec = -1;
					} else if (state.isSpectating) {
						statusText = `SPECTATING ${spireTotal}-SPIRE RACE`;
						this.lastCountdownBeepSec = -1;
					} else {
						const curSpire = Math.min(spireTotal, spireDone + 1);
						statusText = `SPIRE ${curSpire} / ${spireTotal} — REACH YOUR SPIRE`;
						urgent = rem <= 5.0 && rem > 0.0;
						const ceilSec = Math.ceil(rem);
						if (ceilSec >= 1 && ceilSec <= 5 && ceilSec !== this.lastCountdownBeepSec) {
							this.lastCountdownBeepSec = ceilSec;
							this.onCountdownTick?.(ceilSec <= 2);
						}
					}
				}
			} else if (phase === REACTOR_PHASE.MINIGAME_OUTRO_POWERUP) {
				const rem = Math.max(0.0, SQUARE_POWERUP_DURATION - state.collapseElapsedSec);
				const colSpec = spec ? POWER_COLLECTORS[spec.collectorIndex] : undefined;
				title = `POWERING INNER ${colSpec ? colSpec.quadrant : 'SECTOR'}`;
				timerText = `${rem.toFixed(1)}s`;
				statusText = 'RESTORING STRUCTURES...';
				showBar = true;
				barPct = Math.max(0, Math.min(100, (state.collapseElapsedSec / SQUARE_POWERUP_DURATION) * 100));
				this.lastCountdownBeepSec = -1;
				this.lastLaunchBeepSec = -1;
				this.wasWaitingForLaunch = false;
				this.goFlashUntilMs = 0;
			}
		}

		if (this.titleEl && title !== this.lastTitle) {
			this.lastTitle = title;
			this.titleEl.textContent = title;
		}
		if (this.timerEl && timerText !== this.lastTimer) {
			this.lastTimer = timerText;
			this.timerEl.textContent = timerText;
		}
		if (this.statusEl && statusText !== this.lastStatus) {
			this.lastStatus = statusText;
			this.statusEl.textContent = statusText;
		}
		if (urgent !== this.lastUrgent) {
			this.lastUrgent = urgent;
			this.container.classList.toggle('minigame-hud-urgent', urgent);
		}
		if (mothUrgent !== this.lastMothUrgent) {
			this.lastMothUrgent = mothUrgent;
			this.container.classList.toggle('minigame-hud-moth-urgent', mothUrgent);
		}
		if (showBar !== this.lastShowBar) {
			this.lastShowBar = showBar;
			this.barTrackEl?.classList.toggle('minigame-hud-bar-hidden', !showBar);
		}
		if (showBar && this.barFillEl) {
			this.barFillEl.style.width = `${barPct.toFixed(1)}%`;
		}
		this.setLaunchOverlay(showLaunch, launchLabel, launchNum, launchMode);
	}

	public dispose(): void {
		if (this.container && this.container.parentElement) {
			this.container.parentElement.removeChild(this.container);
		}
		if (this.launchEl && this.launchEl.parentElement) {
			this.launchEl.parentElement.removeChild(this.launchEl);
		}
		this.container = null;
		this.titleEl = null;
		this.timerEl = null;
		this.statusEl = null;
		this.barTrackEl = null;
		this.barFillEl = null;
		this.launchEl = null;
		this.launchLabelEl = null;
		this.launchNumEl = null;
	}
}

export interface SessionSummaryHUDCallbacks {
	onAcknowledge: () => void;
	onLeave: () => void;
}

function escapeHtmlSummary(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

function formatSummaryDuration(totalSec: number): string {
	const clamped = Math.max(0, Math.round(totalSec));
	const hrs = Math.floor(clamped / 3600);
	const mins = Math.floor((clamped % 3600) / 60);
	const secs = clamped % 60;
	if (hrs > 0) {
		return `${hrs}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
	}
	if (mins > 0) {
		return `${mins}m ${String(secs).padStart(2, '0')}s`;
	}
	return `${secs}s`;
}

export class SessionSummaryHUD {
	private callbacks: SessionSummaryHUDCallbacks;
	private overlay: HTMLElement | null = null;
	private cycleTimeEl: HTMLElement | null = null;
	private countdownEl: HTMLElement | null = null;
	private readyStatusEl: HTMLElement | null = null;
	private barFillEl: HTMLElement | null = null;
	private listEl: HTMLElement | null = null;
	private readyBtn: HTMLButtonElement | null = null;
	private readyPromptEl: HTMLElement | null = null;
	private leaveBtn: HTMLButtonElement | null = null;
	private spectateNoteEl: HTMLElement | null = null;
	private visible = false;
	private summary: SessionSummaryPayload | null = null;
	private localPlayerId = 0;
	private lastTimerSec = -1;
	private lastRenderSignature = '';
	private lastPromptMode: SpectateJoinPrompt | null = null;
	private lastPromptHidden = true;
	private cleanups: (() => void)[] = [];

	constructor(callbacks: SessionSummaryHUDCallbacks) {
		this.callbacks = callbacks;
	}

	public init(containerId = 'canvas-container'): void {
		if (typeof document === 'undefined') return;
		const parent = document.getElementById(containerId);
		if (!parent) return;

		const overlay = document.createElement('div');
		overlay.id = 'session-summary-overlay';
		overlay.className = 'session-summary-overlay session-summary-hidden';
		overlay.innerHTML = `
			<div class="session-summary-card" role="dialog" aria-label="Session Summary">
				<div class="session-summary-header">
					<div class="session-summary-eyebrow">CITY RESTORED</div>
					<div class="session-summary-title">SESSION SUMMARY</div>
					<div class="session-summary-meta">
						<span class="session-summary-pill session-summary-cycle-pill">TIME <strong class="ss-cycle-time">0s</strong></span>
						<span class="session-summary-pill session-summary-ready-pill ss-ready-status">READY 0 / 1</span>
						<span class="session-summary-pill session-summary-timer-pill">NEXT SESSION IN <strong class="ss-countdown">60s</strong></span>
					</div>
					<div class="session-summary-bar-track"><div class="session-summary-bar-fill"></div></div>
				</div>
				<div class="session-summary-list"></div>
				<div class="session-summary-footer">
					<div class="session-summary-spectate-note session-summary-hidden">SPECTATING — WAITING FOR ACTIVE PILOTS</div>
					<button type="button" class="session-summary-btn session-summary-btn-primary" id="ss-ready-btn">
						<span class="ss-ready-btn-prompt spec-join-prompt session-summary-hidden" aria-hidden="true"></span>
						<span class="ss-ready-btn-label">NEXT SESSION</span>
					</button>
					<button type="button" class="session-summary-btn session-summary-btn-secondary" id="ss-leave-btn">
						LEAVE SESSION
					</button>
				</div>
			</div>
		`;
		parent.appendChild(overlay);

		this.overlay = overlay;
		this.cycleTimeEl = overlay.querySelector('.ss-cycle-time');
		this.countdownEl = overlay.querySelector('.ss-countdown');
		this.readyStatusEl = overlay.querySelector('.ss-ready-status');
		this.barFillEl = overlay.querySelector('.session-summary-bar-fill');
		this.listEl = overlay.querySelector('.session-summary-list');
		this.readyBtn = overlay.querySelector('#ss-ready-btn');
		this.readyPromptEl = overlay.querySelector('.ss-ready-btn-prompt');
		this.leaveBtn = overlay.querySelector('#ss-leave-btn');
		this.spectateNoteEl = overlay.querySelector('.session-summary-spectate-note');

		const onReadyClick = (e: Event): void => {
			consumePointerGesture(e);
			if (!this.visible || !this.canLocalAcknowledge()) return;
			this.callbacks.onAcknowledge();
		};
		const onLeaveClick = (e: Event): void => {
			consumePointerGesture(e);
			if (!this.visible) return;
			this.callbacks.onLeave();
		};
		this.readyBtn?.addEventListener('click', onReadyClick);
		this.leaveBtn?.addEventListener('click', onLeaveClick);
		this.cleanups.push(() => {
			this.readyBtn?.removeEventListener('click', onReadyClick);
			this.leaveBtn?.removeEventListener('click', onLeaveClick);
		});
	}

	public isVisible(): boolean {
		return this.visible;
	}

	public canLocalAcknowledge(): boolean {
		if (!this.summary || this.localPlayerId <= 0) return false;
		return (
			this.summary.requiredHumanIds.includes(this.localPlayerId) &&
			!this.summary.readyPlayerIds.includes(this.localPlayerId)
		);
	}

	public setSummary(summary: SessionSummaryPayload | null, localPlayerId: number): void {
		this.summary = summary;
		this.localPlayerId = localPlayerId;
		this.lastRenderSignature = '';
		this.lastTimerSec = -1;
		if (!summary) {
			this.setVisible(false);
			return;
		}
		this.renderRows();
	}

	public updateReadyState(
		requiredHumanIds: number[],
		readyPlayerIds: number[],
		remainingSec?: number,
		players?: SessionSummaryPayload['players']
	): void {
		if (!this.summary) return;
		this.summary.requiredHumanIds = requiredHumanIds.slice();
		this.summary.readyPlayerIds = readyPlayerIds.slice();
		if (typeof remainingSec === 'number') {
			this.summary.remainingSec = remainingSec;
		}
		if (Array.isArray(players)) {
			this.summary.players = players;
		} else {
			for (let i = 0; i < this.summary.players.length; i++) {
				const p = this.summary.players[i];
				if (p.playerId > 0) {
					p.ready = readyPlayerIds.includes(p.playerId);
				}
			}
		}
		this.renderRows();
	}

	public setVisible(visible: boolean): void {
		if (!this.overlay) return;
		if (visible === this.visible) return;
		this.visible = visible;
		this.overlay.classList.toggle('session-summary-hidden', !visible);
		if (!visible) {
			this.lastTimerSec = -1;
		}
	}

	public syncCountdown(
		visible: boolean,
		elapsedSec: number,
		localPlayerId: number,
		promptMode: SpectateJoinPrompt = 'none'
	): void {
		if (localPlayerId !== this.localPlayerId) {
			this.localPlayerId = localPlayerId;
			if (this.summary) this.renderRows();
		}
		const shouldShow = visible && this.summary !== null;
		this.setVisible(shouldShow);
		if (!shouldShow || !this.summary) return;

		this.syncReadyPrompt(promptMode);

		const totalSec = Math.max(1.0, this.summary.totalWaitSec || SESSION_SUMMARY_DURATION);
		const remSec = Math.max(0.0, totalSec - Math.max(0.0, elapsedSec));
		const ceilSec = Math.ceil(remSec);
		if (ceilSec !== this.lastTimerSec) {
			this.lastTimerSec = ceilSec;
			if (this.countdownEl) {
				this.countdownEl.textContent = `${ceilSec}s`;
			}
		}
		if (this.barFillEl) {
			const pct = Math.max(0, Math.min(100, (remSec / totalSec) * 100));
			this.barFillEl.style.width = `${pct.toFixed(1)}%`;
		}
	}

	private syncReadyPrompt(promptMode: SpectateJoinPrompt): void {
		if (!this.readyPromptEl) return;
		const shouldHide = !this.canLocalAcknowledge() || promptMode === 'none';
		if (promptMode !== this.lastPromptMode) {
			this.lastPromptMode = promptMode;
			if (promptMode === 'keyboard') {
				this.readyPromptEl.innerHTML = '<kbd class="spec-hotkey-key">Space</kbd>';
			} else if (promptMode === 'gamepad') {
				this.readyPromptEl.innerHTML = '<span class="spec-hotkey-gamepad">A</span>';
			} else {
				this.readyPromptEl.innerHTML = '';
			}
		}
		if (shouldHide !== this.lastPromptHidden) {
			this.lastPromptHidden = shouldHide;
			this.readyPromptEl.classList.toggle('session-summary-hidden', shouldHide);
		}
	}

	private renderRows(): void {
		if (!this.summary || !this.listEl) return;
		const s = this.summary;
		const reqCount = s.requiredHumanIds.length;
		const readyCount = s.readyPlayerIds.length;
		const isRequired = this.localPlayerId > 0 && s.requiredHumanIds.includes(this.localPlayerId);
		const isLocalReady = this.localPlayerId > 0 && s.readyPlayerIds.includes(this.localPlayerId);

		const sig = JSON.stringify({
			cycle: s.cycleDurationSec,
			req: s.requiredHumanIds,
			rdy: s.readyPlayerIds,
			local: this.localPlayerId,
			players: s.players.map((p) => [p.key, p.status, p.ready, p.points, p.leaderboardRank])
		});
		if (sig === this.lastRenderSignature) return;
		this.lastRenderSignature = sig;

		if (this.cycleTimeEl) {
			this.cycleTimeEl.textContent = formatSummaryDuration(s.cycleDurationSec);
		}
		if (this.readyStatusEl) {
			this.readyStatusEl.textContent = `READY ${readyCount} / ${reqCount}`;
			this.readyStatusEl.classList.toggle('session-summary-hidden', reqCount <= 1);
		}

		if (this.readyBtn && this.spectateNoteEl) {
			if (!isRequired) {
				this.readyBtn.classList.add('session-summary-hidden');
				this.spectateNoteEl.classList.remove('session-summary-hidden');
			} else {
				this.readyBtn.classList.remove('session-summary-hidden');
				this.spectateNoteEl.classList.add('session-summary-hidden');
				const labelEl = this.readyBtn.querySelector('.ss-ready-btn-label');
				if (isLocalReady) {
					this.readyBtn.disabled = true;
					this.readyBtn.classList.add('session-summary-btn-confirmed');
					if (labelEl) {
						labelEl.textContent =
							reqCount > 1
								? `✓ READY — WAITING (${readyCount}/${reqCount})`
								: '✓ STARTING NEXT SESSION...';
					}
					if (this.readyPromptEl) {
						this.readyPromptEl.classList.add('session-summary-hidden');
						this.lastPromptHidden = true;
					}
				} else {
					this.readyBtn.disabled = false;
					this.readyBtn.classList.remove('session-summary-btn-confirmed');
					if (labelEl) {
						labelEl.textContent = reqCount > 1 ? 'READY FOR NEXT SESSION' : 'NEXT SESSION';
					}
					if (this.lastPromptMode !== null) {
						this.syncReadyPrompt(this.lastPromptMode);
					}
				}
			}
		}

		let html = '';
		for (let i = 0; i < s.players.length; i++) {
			const p = s.players[i];
			const colorCss = hexToCss(p.color);
			const isLocal = p.playerId > 0 && p.playerId === this.localPlayerId;
			const safeName = escapeHtmlSummary(p.name);

			let statusBadge = '';
			const isRowRequired = p.playerId > 0 && s.requiredHumanIds.includes(p.playerId);
			if (p.isBot) {
				statusBadge = '<span class="ss-tag ss-tag-cpu">CPU</span>';
			} else if (p.status === 'left') {
				statusBadge = '<span class="ss-tag ss-tag-left">LEFT</span>';
			} else {
				if (p.status === 'spectating') {
					statusBadge += '<span class="ss-tag ss-tag-spec">SPECTATING</span>';
				}
				if (isRowRequired) {
					if (p.ready) {
						statusBadge += '<span class="ss-tag ss-tag-ready">✓ READY</span>';
					} else if (reqCount > 1) {
						statusBadge += '<span class="ss-tag ss-tag-wait">WAITING</span>';
					}
				}
			}

			let lbBadge = '';
			if (p.leaderboardRank !== null && p.leaderboardRank >= 1 && p.leaderboardRank <= 10) {
				const lbLabel = p.isNewHighScore
					? `★ NEW HIGH SCORE · #${p.leaderboardRank}`
					: `★ TOP 10 · #${p.leaderboardRank}`;
				lbBadge = `<span class="ss-tag ss-tag-lb">${lbLabel}</span>`;
			}

			const bestSpireText =
				p.bestSpireTimeSec !== null
					? `${p.bestSpireTimeSec.toFixed(2)}s${p.bestSpireSector ? ` (S${String(p.bestSpireSector).padStart(2, '0')})` : ''}`
					: '—';
			const totalSpiresCaptured =
				p.coloredSpiresCaptured + p.centerSpiresCaptured + (p.wormSpiresCaptured ?? 0);
			const raceWinsText =
				p.firstPlaceFinishes > 0
					? `<span class="ss-sub">${p.firstPlaceFinishes}</span> / ${MINIGAME_ROUND_COUNT}`
					: `0 / ${MINIGAME_ROUND_COUNT}`;

			html += `
				<div class="ss-player-row${isLocal ? ' ss-player-local' : ''}" style="--pilot-color: ${colorCss};">
					<div class="ss-player-top">
						<div class="ss-player-id">
							<span class="ss-rank">#${i + 1}</span>
							<span class="ss-color-bar"></span>
							<span class="ss-name">${safeName}</span>
							${isLocal ? '<span class="ss-tag ss-tag-you">YOU</span>' : ''}
							${statusBadge}
							${lbBadge}
						</div>
						<div class="ss-points">${p.points.toLocaleString()} <span class="ss-pts-unit">PTS</span></div>
					</div>
					<div class="ss-stats-grid">
						<div class="ss-stat">
							<span class="ss-stat-label">SESSION TIME</span>
							<span class="ss-stat-value">${formatSummaryDuration(p.sessionTimeSec)}</span>
						</div>
						<div class="ss-stat">
							<span class="ss-stat-label">BEST SPIRE</span>
							<span class="ss-stat-value">${bestSpireText}</span>
						</div>
						<div class="ss-stat">
							<span class="ss-stat-label">MAGNETRONS</span>
							<span class="ss-stat-value">${p.chargesCollected} / 100</span>
						</div>
						<div class="ss-stat">
							<span class="ss-stat-label">SPIRES</span>
							<span class="ss-stat-value">${totalSpiresCaptured}</span>
						</div>
						<div class="ss-stat">
							<span class="ss-stat-label">RACE WINS</span>
							<span class="ss-stat-value">${raceWinsText}</span>
						</div>
						<div class="ss-stat">
							<span class="ss-stat-label">COLLIDE</span>
							<span class="ss-stat-value">${p.crashes}</span>
						</div>
					</div>
				</div>
			`;
		}

		this.listEl.innerHTML = html;
	}

	public dispose(): void {
		for (let i = 0; i < this.cleanups.length; i++) {
			this.cleanups[i]();
		}
		this.cleanups.length = 0;
		if (this.overlay && this.overlay.parentElement) {
			this.overlay.parentElement.removeChild(this.overlay);
		}
		this.overlay = null;
		this.cycleTimeEl = null;
		this.countdownEl = null;
		this.readyStatusEl = null;
		this.barFillEl = null;
		this.listEl = null;
		this.readyBtn = null;
		this.readyPromptEl = null;
		this.leaveBtn = null;
		this.spectateNoteEl = null;
		this.summary = null;
	}
}

export type DrivingControlsPromptMode = 'keyboard' | 'gamepad';

export interface DrivingControlsHUDState {
	visible: boolean;
	promptMode: DrivingControlsPromptMode;
	isOverhead: boolean;
}

/**
 * Compact bottom-center driving controls help bar shown on desktop (non-mobile)
 * while actively driving (not spectating). Automatically adapts between keyboard
 * and gamepad contexts and updates arrow hints for Overhead view.
 */
export class DrivingControlsHUD {
	private container: HTMLDivElement | null = null;
	private visible = false;
	private lastKey = '';

	public init(containerId: string): void {
		if (typeof document === 'undefined') return;
		const parent = document.getElementById(containerId);
		if (!parent) return;

		const el = document.createElement('div');
		el.id = 'driving-controls-hud';
		el.className = 'driving-controls-hud driving-controls-hidden';
		el.setAttribute('aria-hidden', 'true');
		parent.appendChild(el);
		this.container = el;
	}

	public setVisible(visible: boolean): void {
		if (!this.container) return;
		if (visible === this.visible) return;
		this.visible = visible;
		this.container.classList.toggle('driving-controls-hidden', !visible);
	}

	public syncState(state: DrivingControlsHUDState): void {
		if (!this.container) return;
		this.setVisible(state.visible);
		if (!state.visible) return;

		const key = `${state.promptMode}|${state.isOverhead ? 1 : 0}`;
		if (key === this.lastKey) return;
		this.lastKey = key;

		if (state.promptMode === 'gamepad') {
			this.container.innerHTML =
				'<span class="dch-item">' +
					'<kbd class="dch-key">Left Stick</kbd><span class="dch-sep">/</span><kbd class="dch-key">D-Pad</kbd>' +
					'<span class="dch-label">Turn</span>' +
				'</span>' +
				'<span class="dch-divider"></span>' +
				'<span class="dch-item">' +
					'<span class="dch-gp-btn dch-gp-x">X</span><span class="dch-plus">+</span><kbd class="dch-key">Stick</kbd><span class="dch-sep">/</span><kbd class="dch-key">D-Pad</kbd>' +
					'<span class="dch-label">Strafe</span>' +
				'</span>' +
				'<span class="dch-divider"></span>' +
				'<span class="dch-item">' +
					'<span class="dch-gp-btn dch-gp-a">A</span>' +
					'<span class="dch-label">Jump</span>' +
				'</span>';
		} else {
			const arrowsHtml = state.isOverhead
				? '<kbd class="dch-key">↑</kbd><kbd class="dch-key">↓</kbd><kbd class="dch-key">←</kbd><kbd class="dch-key">→</kbd>'
				: '<kbd class="dch-key">←</kbd><kbd class="dch-key">→</kbd>';
			this.container.innerHTML =
				'<span class="dch-item">' +
					arrowsHtml +
					'<span class="dch-label">Turn</span>' +
				'</span>' +
				'<span class="dch-divider"></span>' +
				'<span class="dch-item">' +
					'<kbd class="dch-key">Shift</kbd><span class="dch-plus">+</span>' + arrowsHtml +
					'<span class="dch-label">Strafe</span>' +
				'</span>' +
				'<span class="dch-divider"></span>' +
				'<span class="dch-item">' +
					'<kbd class="dch-key">Space</kbd>' +
					'<span class="dch-label">Jump</span>' +
				'</span>';
		}
	}

	public dispose(): void {
		if (this.container && this.container.parentElement) {
			this.container.parentElement.removeChild(this.container);
		}
		this.container = null;
		this.visible = false;
		this.lastKey = '';
	}
}
