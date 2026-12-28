/***********************************************************************************
Description: Mobile / tablet host detection, landscape fullscreen & orientation
guard, and multi-touch neon on-screen controls (Turn, Strafe, Jump, Gear Settings,
Crash Rewind/Respawn, and Spectate Join/Switch) for vector.rush.
***********************************************************************************/

import { VEHICLE_STATE } from '../shared/protocol.js';
import { consumePointerGesture } from './gestureGuard.js';

export interface MobileDetectEnv {
	userAgent?: string;
	platform?: string;
	maxTouchPoints?: number;
	userAgentDataMobile?: boolean;
	search?: string;
	matchMedia?: (query: string) => { matches: boolean };
}

const MOBILE_UA_REGEX =
	/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet|Silk|Kindle|PlayBook/i;

/**
 * Pure mobile/tablet detection helper supporting explicit query overrides
 * (`?mobile=1` / `?mobile=0`), User-Agent Client Hints, standard mobile/tablet
 * UAs, desktop-class iPadOS Safari (`Macintosh` + `maxTouchPoints > 1`), and
 * coarse-only primary pointer devices (while excluding desktop touch laptops).
 */
export function detectMobileDevice(env?: MobileDetectEnv): boolean {
	const search =
		env?.search !== undefined
			? env.search
			: typeof window !== 'undefined' && window.location
				? window.location.search
				: '';

	if (search) {
		try {
			const params = new URLSearchParams(search);
			const override = params.get('mobile');
			if (override !== null) {
				const lower = override.trim().toLowerCase();
				if (lower === '1' || lower === 'true' || lower === 'yes') return true;
				if (lower === '0' || lower === 'false' || lower === 'no') return false;
			}
		} catch {
			// Ignore malformed search strings
		}
	}

	const nav = typeof navigator !== 'undefined' ? navigator : undefined;
	const uaDataMobile =
		env?.userAgentDataMobile !== undefined
			? env.userAgentDataMobile
			: Boolean((nav as any)?.userAgentData?.mobile);
	if (uaDataMobile) return true;

	const ua = env?.userAgent !== undefined ? env.userAgent : nav?.userAgent || '';
	if (MOBILE_UA_REGEX.test(ua)) return true;

	const platform = env?.platform !== undefined ? env.platform : nav?.platform || '';
	const maxTouchPoints =
		env?.maxTouchPoints !== undefined ? env.maxTouchPoints : nav?.maxTouchPoints || 0;

	// iPadOS 13+ reports Macintosh UA & MacIntel platform with multi-touch support
	if ((platform === 'MacIntel' || /Macintosh/i.test(ua)) && maxTouchPoints > 1) {
		return true;
	}

	// Fallback: devices whose primary pointer is coarse with no hover capability
	const mm =
		env?.matchMedia ??
		(typeof window !== 'undefined' && typeof window.matchMedia === 'function'
			? (q: string) => window.matchMedia(q)
			: undefined);
	if (mm && maxTouchPoints > 0) {
		try {
			if (mm('(pointer: coarse) and (hover: none)').matches) {
				return true;
			}
		} catch {
			// Ignore unsupported media queries
		}
	}

	return false;
}

let sMobileInitialized = false;
let sIsMobile = false;

export function isMobileDevice(): boolean {
	if (!sMobileInitialized) {
		sIsMobile = detectMobileDevice();
		sMobileInitialized = true;
	}
	return sIsMobile;
}

export function setMobileDeviceOverrideForTests(value: boolean | null): void {
	if (value === null) {
		sMobileInitialized = false;
		sIsMobile = false;
	} else {
		sMobileInitialized = true;
		sIsMobile = Boolean(value);
	}
}

export function supportsDomFullscreen(target?: Element | null): boolean {
	if (typeof document === 'undefined') return false;
	const el = (target || document.getElementById('canvas-container') || document.documentElement) as any;
	if (!el) return false;
	return (
		typeof el.requestFullscreen === 'function' ||
		typeof el.webkitRequestFullscreen === 'function'
	);
}

export function isDomFullscreenActive(): boolean {
	if (typeof document === 'undefined') return false;
	return Boolean(document.fullscreenElement || (document as any).webkitFullscreenElement);
}

/**
 * Requests DOM fullscreen on `#canvas-container` (when supported) and locks
 * screen orientation to landscape. Must be called from a user gesture on browsers
 * that enforce activation gating; fails safely on iOS Safari and desktop.
 */
export async function requestMobileLandscapeFullscreen(): Promise<void> {
	if (!isMobileDevice() || typeof document === 'undefined') return;

	const target = (document.getElementById('canvas-container') || document.documentElement) as any;
	if (target && !isDomFullscreenActive()) {
		try {
			if (typeof target.requestFullscreen === 'function') {
				try {
					await target.requestFullscreen({ navigationUI: 'hide' });
				} catch {
					await target.requestFullscreen();
				}
			} else if (typeof target.webkitRequestFullscreen === 'function') {
				await target.webkitRequestFullscreen();
			}
		} catch {
			// Fullscreen rejected or unsupported (e.g., iOS Safari or non-gesture call)
		}
	}

	try {
		const orient = typeof screen !== 'undefined' ? (screen as any).orientation : null;
		if (orient && typeof orient.lock === 'function') {
			await orient.lock('landscape');
		}
	} catch {
		// Orientation lock unsupported or requires fullscreen
	}
}

export async function exitMobileFullscreen(): Promise<void> {
	if (typeof document === 'undefined' || !isDomFullscreenActive()) return;
	try {
		if (typeof document.exitFullscreen === 'function') {
			await document.exitFullscreen();
		} else if (typeof (document as any).webkitExitFullscreen === 'function') {
			await (document as any).webkitExitFullscreen();
		}
	} catch {
		// Ignore fullscreen exit errors
	}
}

export async function toggleMobileLandscapeFullscreen(): Promise<boolean> {
	if (!isMobileDevice() || typeof document === 'undefined') return false;
	if (isDomFullscreenActive()) {
		await exitMobileFullscreen();
	} else {
		await requestMobileLandscapeFullscreen();
	}
	return isDomFullscreenActive();
}

export function initMobileSupport(): boolean {
	sIsMobile = detectMobileDevice();
	sMobileInitialized = true;

	if (typeof document !== 'undefined') {
		if (sIsMobile) {
			document.documentElement?.classList.add('is-mobile');
			document.body?.classList.add('is-mobile');
		} else {
			document.documentElement?.classList.remove('is-mobile');
			document.body?.classList.remove('is-mobile');
		}
	}

	if (typeof window !== 'undefined') {
		(window as any).__isMobileDevice = isMobileDevice;
	}

	return sIsMobile;
}

export function isViewportPortrait(): boolean {
	if (typeof window === 'undefined') return false;
	const vv = window.visualViewport;
	const w = vv ? vv.width : window.innerWidth;
	const h = vv ? vv.height : window.innerHeight;
	if (h > w + 1) return true;
	if (w > h + 1) return false;
	const type = typeof screen !== 'undefined' ? (screen as any).orientation?.type : '';
	return typeof type === 'string' && type.startsWith('portrait');
}

export interface MobileControlsCallbacks {
	onTurnLeft: (down: boolean) => void;
	onTurnRight: (down: boolean) => void;
	onStrafeLeft: (down: boolean) => void;
	onStrafeRight: (down: boolean) => void;
	onJump: (down: boolean) => void;
	onRewindHold?: (down: boolean) => void;
	onRespawn?: () => void;
	onOrientationChange?: (isPortrait: boolean) => void;
}

export interface MobileHudState {
	inGame: boolean;
	menuOpen: boolean;
	submenuOpen?: boolean;
	isSpectating: boolean;
	vehicleState: VEHICLE_STATE;
	canRespawn?: boolean;
	respawnPrompt?: 'keyboard' | 'gamepad' | 'none';
}

interface HoldButtonBinding {
	el: HTMLElement;
	pointers: Set<number>;
	onChange: (down: boolean) => void;
	cleanup: () => void;
}

export class MobileControlsController {
	private callbacks: MobileControlsCallbacks;
	private parent: HTMLElement | null = null;
	private rootEl: HTMLElement | null = null;
	private driveLayer: HTMLElement | null = null;
	private jumpLabelEl: HTMLElement | null = null;
	private rotateOverlay: HTMLElement | null = null;
	private rotateFsBtn: HTMLButtonElement | null = null;

	private holdBindings: HoldButtonBinding[] = [];
	private cleanups: (() => void)[] = [];
	private portrait = false;
	private fsSupported = false;

	// Dirty-check state for zero-allocation per-frame sync
	private lastMode: 'none' | 'drive' = 'none';
	private lastMaterializing = false;

	constructor(callbacks: MobileControlsCallbacks) {
		this.callbacks = callbacks;
	}

	public init(parentContainerId = 'canvas-container'): boolean {
		if (!isMobileDevice() || typeof document === 'undefined') return false;
		if (this.rootEl) return true;

		this.parent = document.getElementById(parentContainerId) || document.body;
		const root = document.createElement('div');
		root.id = 'mobile-ui-root';
		root.className = 'mobile-ui-root';
		root.innerHTML = `
			<div id="mobile-drive-controls" class="mobile-drive-controls mobile-layer-hidden">
				<div class="mobile-side-cluster mobile-side-left">
					<button id="btn-strafe-left" type="button" class="mobile-ctrl-btn mobile-btn-strafe" aria-label="Strafe Left">
						<svg viewBox="0 0 36 28" width="28" height="22" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<polyline points="17 6 9 14 17 22"></polyline>
							<polyline points="27 6 19 14 27 22"></polyline>
						</svg>
						<span class="mobile-btn-label">STRAFE</span>
					</button>
					<button id="btn-turn-left" type="button" class="mobile-ctrl-btn mobile-btn-turn" aria-label="Turn Left">
						<svg viewBox="0 0 36 28" width="28" height="22" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<path d="M26 23V12H10"></path>
							<polyline points="16 6 10 12 16 18"></polyline>
						</svg>
						<span class="mobile-btn-label">LEFT</span>
					</button>
				</div>

				<div class="mobile-bottom-center">
					<button id="btn-jump" type="button" class="mobile-ctrl-btn mobile-btn-jump" aria-label="Jump">
						<svg viewBox="0 0 36 26" width="26" height="20" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<polyline points="8 17 18 7 28 17"></polyline>
							<line x1="11" y1="22" x2="25" y2="22"></line>
						</svg>
						<span id="btn-jump-label" class="mobile-btn-label">JUMP</span>
					</button>
				</div>

				<div class="mobile-side-cluster mobile-side-right">
					<button id="btn-strafe-right" type="button" class="mobile-ctrl-btn mobile-btn-strafe" aria-label="Strafe Right">
						<svg viewBox="0 0 36 28" width="28" height="22" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<polyline points="19 6 27 14 19 22"></polyline>
							<polyline points="9 6 17 14 9 22"></polyline>
						</svg>
						<span class="mobile-btn-label">STRAFE</span>
					</button>
					<button id="btn-turn-right" type="button" class="mobile-ctrl-btn mobile-btn-turn" aria-label="Turn Right">
						<svg viewBox="0 0 36 28" width="28" height="22" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<path d="M10 23V12H26"></path>
							<polyline points="20 6 26 12 20 18"></polyline>
						</svg>
						<span class="mobile-btn-label">RIGHT</span>
					</button>
				</div>
			</div>

			<div id="mobile-rotate-overlay" class="mobile-rotate-overlay mobile-layer-hidden" role="dialog" aria-modal="true" aria-label="Rotate Device to Landscape">
				<div class="mobile-rotate-card">
					<svg class="mobile-rotate-svg" viewBox="0 0 64 64" width="64" height="64" fill="none" stroke="#00ffff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<rect x="20" y="10" width="24" height="44" rx="4" fill="rgba(0, 229, 255, 0.1)"></rect>
						<line x1="29" y1="48" x2="35" y2="48"></line>
						<path d="M51 23a21 21 0 0 1 0 18" stroke="#ff2a9d"></path>
						<polyline points="55 37 51 41 47 36" stroke="#ff2a9d"></polyline>
					</svg>
					<div class="mobile-rotate-title">ROTATE TO LANDSCAPE</div>
					<div class="mobile-rotate-sub">vector.rush plays in landscape fullscreen</div>
					<button id="btn-rotate-fullscreen" type="button" class="mobile-action-btn mobile-btn-rotate-fs">
						ENTER LANDSCAPE FULLSCREEN
					</button>
				</div>
			</div>
		`;

		this.parent.appendChild(root);
		this.rootEl = root;

		this.driveLayer = root.querySelector('#mobile-drive-controls') as HTMLElement;
		this.jumpLabelEl = root.querySelector('#btn-jump-label') as HTMLElement;
		this.rotateOverlay = root.querySelector('#mobile-rotate-overlay') as HTMLElement;
		this.rotateFsBtn = root.querySelector('#btn-rotate-fullscreen') as HTMLButtonElement;

		this.fsSupported = supportsDomFullscreen(this.parent);

		// Hide rotate fullscreen button if browser does not support DOM fullscreen (e.g. iPhone Safari)
		if (this.rotateFsBtn && !this.fsSupported) {
			this.rotateFsBtn.classList.add('mobile-layer-hidden');
		}

		this.bindEvents();
		this.updateOrientation();

		if (typeof window !== 'undefined') {
			(window as any).__mobileControls = this;
		}
		return true;
	}

	private bindHoldButton(selector: string, onChange: (down: boolean) => void): void {
		const el = this.rootEl?.querySelector(selector) as HTMLElement | null;
		if (!el) return;

		const pointers = new Set<number>();

		const setActive = (active: boolean): void => {
			el.classList.toggle('touch-active', active);
			onChange(active);
		};

		const onPointerDown = (e: PointerEvent): void => {
			e.preventDefault();
			e.stopPropagation();
			consumePointerGesture(e);
			const wasEmpty = pointers.size === 0;
			pointers.add(e.pointerId);
			try {
				el.setPointerCapture?.(e.pointerId);
			} catch {
				// Ignore capture errors
			}
			if (wasEmpty) {
				setActive(true);
			}
		};

		const onPointerRelease = (e: PointerEvent): void => {
			if (!pointers.has(e.pointerId)) return;
			e.preventDefault();
			e.stopPropagation();
			pointers.delete(e.pointerId);
			if (pointers.size === 0) {
				setActive(false);
			}
		};

		const onContextMenu = (e: Event): void => {
			e.preventDefault();
		};

		el.addEventListener('pointerdown', onPointerDown);
		el.addEventListener('pointerup', onPointerRelease);
		el.addEventListener('pointercancel', onPointerRelease);
		el.addEventListener('lostpointercapture', onPointerRelease);
		el.addEventListener('contextmenu', onContextMenu);

		const cleanup = (): void => {
			el.removeEventListener('pointerdown', onPointerDown);
			el.removeEventListener('pointerup', onPointerRelease);
			el.removeEventListener('pointercancel', onPointerRelease);
			el.removeEventListener('lostpointercapture', onPointerRelease);
			el.removeEventListener('contextmenu', onContextMenu);
		};

		this.holdBindings.push({ el, pointers, onChange, cleanup });
	}

	private bindEvents(): void {
		// Driving buttons (multi-touch hold-safe)
		this.bindHoldButton('#btn-turn-left', (down) => this.callbacks.onTurnLeft(down));
		this.bindHoldButton('#btn-turn-right', (down) => this.callbacks.onTurnRight(down));
		this.bindHoldButton('#btn-strafe-left', (down) => this.callbacks.onStrafeLeft(down));
		this.bindHoldButton('#btn-strafe-right', (down) => this.callbacks.onStrafeRight(down));
		this.bindHoldButton('#btn-jump', (down) => this.callbacks.onJump(down));

		// Rotate overlay fullscreen trigger
		if (this.rotateFsBtn) {
			const onRotateFs = (e: Event): void => {
				e.preventDefault();
				e.stopPropagation();
				void requestMobileLandscapeFullscreen();
			};
			this.rotateFsBtn.addEventListener('click', onRotateFs);
			this.cleanups.push(() => {
				this.rotateFsBtn?.removeEventListener('click', onRotateFs);
			});
		}

		// Orientation & viewport listeners
		if (typeof window !== 'undefined') {
			const onOrient = (): void => {
				this.updateOrientation();
				setTimeout(() => this.updateOrientation(), 80);
				setTimeout(() => this.updateOrientation(), 200);
			};
			const onBlur = (): void => {
				this.clearAllTouchInputs();
			};
			window.addEventListener('resize', onOrient);
			window.addEventListener('orientationchange', onOrient);
			window.addEventListener('blur', onBlur);
			const vv = window.visualViewport;
			vv?.addEventListener('resize', onOrient);

			const screenOrient = typeof screen !== 'undefined' ? (screen as any).orientation : null;
			if (screenOrient && typeof screenOrient.addEventListener === 'function') {
				screenOrient.addEventListener('change', onOrient);
			}

			this.cleanups.push(() => {
				window.removeEventListener('resize', onOrient);
				window.removeEventListener('orientationchange', onOrient);
				window.removeEventListener('blur', onBlur);
				vv?.removeEventListener('resize', onOrient);
				if (screenOrient && typeof screenOrient.removeEventListener === 'function') {
					screenOrient.removeEventListener('change', onOrient);
				}
			});
		}
	}

	public isPortrait(): boolean {
		return this.portrait;
	}

	public updateOrientation(): void {
		const nextPortrait = isViewportPortrait();
		const changed = nextPortrait !== this.portrait;
		this.portrait = nextPortrait;

		if (this.rotateOverlay) {
			this.rotateOverlay.classList.toggle('mobile-layer-hidden', !this.portrait);
		}
		if (typeof document !== 'undefined' && document.body) {
			document.body.classList.toggle('is-portrait', this.portrait);
		}

		if (this.portrait) {
			this.clearAllTouchInputs();
		}

		if (changed && this.callbacks.onOrientationChange) {
			this.callbacks.onOrientationChange(this.portrait);
		}
	}

	public clearAllTouchInputs(): void {
		for (let i = 0; i < this.holdBindings.length; i++) {
			const b = this.holdBindings[i];
			if (b.pointers.size > 0 || b.el.classList.contains('touch-active')) {
				b.pointers.clear();
				b.el.classList.remove('touch-active');
				b.onChange(false);
			}
		}
	}

	public syncState(state: MobileHudState): void {
		if (!this.rootEl) return;

		// Determine active touch driving mode (spectate & post-crash overlays are rendered universally via SpectateHUD & DerezHUD)
		let nextMode: 'none' | 'drive' = 'none';
		if (
			state.inGame &&
			!state.menuOpen &&
			!this.portrait &&
			!state.isSpectating &&
			state.vehicleState !== VEHICLE_STATE.DEREZ &&
			state.vehicleState !== VEHICLE_STATE.REWINDING
		) {
			nextMode = 'drive';
		}

		if (nextMode !== this.lastMode) {
			if (this.lastMode === 'drive' && nextMode !== 'drive') {
				this.clearAllTouchInputs();
			}
			this.lastMode = nextMode;
			this.driveLayer?.classList.toggle('mobile-layer-hidden', nextMode !== 'drive');
		}

		// Update contextual sub-labels only when changed
		if (nextMode === 'drive') {
			const isMat = state.vehicleState === VEHICLE_STATE.MATERIALIZING;
			if (isMat !== this.lastMaterializing && this.jumpLabelEl) {
				this.lastMaterializing = isMat;
				this.jumpLabelEl.textContent = isMat ? 'SKIP' : 'JUMP';
			}
		}
	}

	public dispose(): void {
		this.clearAllTouchInputs();
		for (let i = 0; i < this.holdBindings.length; i++) {
			this.holdBindings[i].cleanup();
		}
		this.holdBindings.length = 0;
		for (let i = 0; i < this.cleanups.length; i++) {
			this.cleanups[i]();
		}
		this.cleanups.length = 0;
		if (this.rootEl && this.rootEl.parentElement) {
			this.rootEl.parentElement.removeChild(this.rootEl);
		}
		this.rootEl = null;
		if (typeof window !== 'undefined') {
			delete (window as any).__mobileControls;
		}
	}
}
