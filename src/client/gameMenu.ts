/***********************************************************************************
Description: Overlayed in-game menu with glowing neon typography.
Supports Private Session, Public Session, and Options (Player Name, Vehicle, Vehicle Color
with multiplayer color-locking so no two players in a match share the same color).
***********************************************************************************/

import {
	DIK_DOWN,
	DIK_LEFT,
	DIK_RETURN,
	DIK_RIGHT,
	DIK_SPACE,
	DIK_UP,
	type InputPromptMode,
	Keyboard
} from './input.js';
import { renderGamepadControlsSvg, renderKeyboardControlsSvg } from './controlsGraphic.js';
import { soundFX } from './soundFX.js';
import {
	DEFAULT_MUSIC_STEP,
	DEFAULT_MUSIC_TRACK,
	MUSIC_VOLUME_CAP,
	MUSIC_VOLUME_STEPS,
	STORAGE_KEY_MUSIC_TRACK,
	STORAGE_KEY_MUSIC_VOL,
	getMusicTrack,
	setMusicTrack,
	setMusicVolume,
	type MusicTrackId
} from './music.js';
import {
	isBloomEnabled,
	isReflectionsEnabled,
	setBloom,
	setReflections
} from './renderer.js';
import {
	type VehicleSpeedTier,
	getVehicleSpeedTier
} from '../shared/gridDefs.js';
import { edition } from './edition.js';
import { getOrCreateClientId } from './networkClient.js';
import { getPlayerTag } from '../shared/playerTag.js';
import { type PlayStyleWire } from '../shared/protocol.js';
import { VehiclePreview } from './vehiclePreview.js';
export type { VehicleSpeedTier, PlayStyleWire };

export interface ColorOption {
	name: string;
	hex: number;
	css: string;
}

export const VEHICLE_COLORS: ColorOption[] = [
	{ name: 'RED', hex: 0xff1a1a, css: '#ff1a1a' },
	{ name: 'BLUE', hex: 0x0070e0, css: '#0070e0' },
	{ name: 'YELLOW', hex: 0xffea00, css: '#ffea00' },
	{ name: 'PINK', hex: 0xff2a9d, css: '#ff2a9d' },
	{ name: 'GREEN', hex: 0x00cc36, css: '#00cc36' }
];

export const DEFAULT_VEHICLE = 'PROTOTYPE';
export const VEHICLE_OPTIONS: string[] = ['PROTOTYPE', 'INTERCEPTOR', 'HYPERDRONE', 'HOLOCYCLE', 'ROVER', 'SPECTRUM'];
export const VECTOR_VEHICLE_OPTIONS: string[] = ['PROTOTYPE', 'INTERCEPTOR', 'HYPERDRONE', 'HOLOCYCLE', 'ROVER', 'SPECTRUM'];

export type SessionMode = 'private' | 'public';

export interface GameMenuCallbacks {
	onStartSession?: (mode: SessionMode) => void;
	onNewGame?: () => void;
	onStartPrivate?: () => void;
	onJoinPublic?: () => void;
	onLeaveSession?: () => void;
	onAddVector?: (config?: {
		name?: string;
		vehicle?: string;
		color?: number;
	}) => void;
	onRemoveVector?: () => void;
	onToggleSpectate?: () => void;
	onOptionsOpen?: () => void;
	onOptionsClose?: () => void;
	onGraphicsAudioOpen?: () => void;
	onGraphicsAudioClose?: () => void;
	onLeaderboardOpen?: () => void;
	onLeaderboardClose?: () => void;
	onControlsOpen?: () => void;
	onControlsClose?: () => void;
	onColorSelect?: (colorHex: number) => void;
	onNameChange?: (name: string) => void;
	onVehicleSelect?: (vehicle: string) => void;
	onPlayStyleSelect?: (playStyle: PlayStyleMode) => void;
	onMusicTrackSelect?: (track: MusicTrackId) => void;
	onEngineSoundToggle?: (enabled: boolean) => void;
	onOpen?: () => void;
	onClose?: () => void;
}

export type PlayStyleMode = 'GUARDIAN' | 'AUTO JUMP' | 'MANUAL';

export type MenuViewMode =
	| 'MAIN'
	| 'OPTIONS'
	| 'ADD_VECTOR'
	| 'CONTROLS'
	| 'GRAPHICS_AUDIO'
	| 'LEADERBOARD'
	| 'PRIVATE_VECTORING'
	| 'PUBLIC_VECTORING';

export type MainMenuActionId =
	| 'enter_grid'
	| 'end_session'
	| 'add_cpu'
	| 'remove_cpu'
	| 'spectate'
	| 'options'
	| 'graphics_audio'
	| 'leaderboard'
	| 'controls';

export interface MainMenuItem {
	id: MainMenuActionId;
	label: string;
	disabled: boolean;
}

interface SessionMenuConfig {
	viewMode: MenuViewMode;
	mainMenuIndex: number;
	title: string;
	beginLabel: string;
	endLabel: string;
	allowSpectateToggle: boolean;
}

const SESSION_MENU_CONFIG: Record<SessionMode, SessionMenuConfig> = {
	private: {
		viewMode: 'PRIVATE_VECTORING',
		mainMenuIndex: 0,
		title: 'PRIVATE VECTORING',
		beginLabel: 'BEGIN PRIVATE SERVER',
		endLabel: 'END PRIVATE SERVER',
		allowSpectateToggle: true
	},
	public: {
		viewMode: 'PUBLIC_VECTORING',
		mainMenuIndex: 1,
		title: 'PUBLIC VECTORING',
		beginLabel: 'BEGIN PUBLIC SERVER',
		endLabel: 'END PUBLIC SERVER',
		allowSpectateToggle: true
	}
};

/** The session choices plus CANCEL. */
const ENTER_GRID_ITEM_COUNT = edition.sessionChoices.length + 1;

export interface LeaderboardEntryView {
	playerTag?: string;
	name: string;
	score: number;
	timestamp: number;
	playStyle?: PlayStyleWire | string;
}

const STORAGE_KEY_NAME = 'vector_rush_player_name';
const STORAGE_KEY_COLOR = 'vector_rush_player_color';
const STORAGE_KEY_VEHICLE = 'vector_rush_vehicle';
const STORAGE_KEY_PLAY_STYLE = 'vector_rush_play_style';
const STORAGE_KEY_SFX_VOL = 'vector_rush_sfx_volume';
const STORAGE_KEY_ENGINE_SOUND = 'vector_rush_engine_sound';

/** Volume levels are stored as integer steps 0..10 (0 = OFF, 10 = 100%). */
const VOLUME_STEPS = MUSIC_VOLUME_STEPS;
const DEFAULT_SFX_STEP = 9;

const MENU_BACK_ARROW_SVG = `<svg class="menu-back-arrow-svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>`;

const PLAY_STYLE_DESCRIPTIONS: Record<PlayStyleMode, string> = {
	GUARDIAN: 'Full autopilot handles safe turns and jumps to help prevent crashes.',
	'AUTO JUMP': 'Automatically jumps over low obstacles and trails to avoid a crash.',
	MANUAL: 'Full manual control with no steering or jump assists.'
};

export class GameMenu {
	private active = false;
	private mobileMode = false;
	private externalInputAvailable = false;
	private activeInputMode: 'keyboard' | 'gamepad' = 'keyboard';
	private viewMode: MenuViewMode = 'MAIN';
	private lastViewMode: MenuViewMode = 'MAIN';
	private lastSelectedIndex = 0;
	private activeSessionMode: SessionMode | null = null;
	private isRoomOwner = false;
	private sessionPlayerCount = 0;
	private sessionBotCount = 0;
	private spectating = false;
	private spectatedName = '';
	private selectedIndex = 0;
	private enterGridPopupOpen = false;
	private enterGridPopupIndex = 0;
	private leaveConfirmPopupOpen = false;
	private leaveConfirmPopupIndex = 0;
	private activeColorIndex = 0; // Default RED
	private activeVehicleIndex = 0; // Default VEHICLE
	private activePlayStyle: PlayStyleMode = 'GUARDIAN';
	private playerName = 'PLAYER 1';
	private vectorName = 'CPU 1';
	private vectorVehicleIndex = 0; // 0 = PROTOTYPE, 1 = INTERCEPTOR, 2 = HYPERDRONE, 3 = HOLOCYCLE, 4 = ROVER, 5 = SPECTRUM
	private vectorColorIndex = -1; // -1 = AUTO, 0..4 = RED, BLUE, YELLOW, PINK, GREEN
	private musicTrack: MusicTrackId = DEFAULT_MUSIC_TRACK;
	private musicStep = DEFAULT_MUSIC_STEP;
	private sfxStep = DEFAULT_SFX_STEP;
	private engineSound = true;
	private lastMusicStep = DEFAULT_MUSIC_STEP;
	private lastSfxStep = DEFAULT_SFX_STEP;
	private lockedColors: Record<number, string> = {};
	private leaderboardData: LeaderboardEntryView[] = [];
	private canvas: HTMLCanvasElement | null = null;
	private overlayElem: HTMLElement | null = null;
	private optElements: HTMLElement[] = [];
	private callbacks: GameMenuCallbacks = {};
	private vehiclePreview: VehiclePreview | null = null;

	constructor(callbacks: GameMenuCallbacks = {}) {
		this.callbacks = callbacks;
		this.loadPersistedSettings();
		this.applyAudioVolumes();
		setMusicTrack(this.musicTrack);
	}

	private loadPersistedSettings(): void {
		if (typeof window === 'undefined' || !window.localStorage) return;
		try {
			const savedName = window.localStorage.getItem(STORAGE_KEY_NAME);
			if (savedName && savedName.trim().length > 0) {
				this.playerName = savedName.trim().slice(0, 16).toUpperCase();
			}
			const savedColor = window.localStorage.getItem(STORAGE_KEY_COLOR);
			if (savedColor) {
				const hex = Number(savedColor);
				const idx = VEHICLE_COLORS.findIndex((c) => c.hex === hex);
				if (idx >= 0) {
					this.activeColorIndex = idx;
				}
			}
			const savedVehicle = window.localStorage.getItem(STORAGE_KEY_VEHICLE);
			if (savedVehicle) {
				const vIdx = VEHICLE_OPTIONS.indexOf(savedVehicle.toUpperCase());
				if (vIdx >= 0) {
					this.activeVehicleIndex = vIdx;
				} else {
					this.activeVehicleIndex = VEHICLE_OPTIONS.indexOf(DEFAULT_VEHICLE);
				}
			} else {
				this.activeVehicleIndex = VEHICLE_OPTIONS.indexOf(DEFAULT_VEHICLE);
			}
			const savedPlayStyle = window.localStorage.getItem(STORAGE_KEY_PLAY_STYLE);
			if (savedPlayStyle === 'MANUAL' || savedPlayStyle === 'manual') {
				this.activePlayStyle = 'MANUAL';
			} else if (savedPlayStyle === 'AUTO JUMP' || savedPlayStyle === 'autojump') {
				this.activePlayStyle = 'AUTO JUMP';
			} else {
				this.activePlayStyle = 'GUARDIAN';
			}
			const savedTrack = window.localStorage.getItem(STORAGE_KEY_MUSIC_TRACK);
			if (savedTrack === 'CHILL' || savedTrack === 'ENERGY') {
				this.musicTrack = savedTrack;
			} else {
				this.musicTrack = DEFAULT_MUSIC_TRACK;
			}
			const savedMusic = window.localStorage.getItem(STORAGE_KEY_MUSIC_VOL);
			if (savedMusic !== null && !isNaN(Number(savedMusic))) {
				this.musicStep = Math.max(0, Math.min(VOLUME_STEPS, Math.round(Number(savedMusic))));
			}
			const savedSfx = window.localStorage.getItem(STORAGE_KEY_SFX_VOL);
			if (savedSfx !== null && !isNaN(Number(savedSfx))) {
				this.sfxStep = Math.max(0, Math.min(VOLUME_STEPS, Math.round(Number(savedSfx))));
			}
			const savedEngineSound = window.localStorage.getItem(STORAGE_KEY_ENGINE_SOUND);
			if (savedEngineSound !== null) {
				this.engineSound = savedEngineSound === 'true' || savedEngineSound === '1';
			} else {
				this.engineSound = true;
			}
			if (this.musicStep > 0) this.lastMusicStep = this.musicStep;
			if (this.sfxStep > 0) this.lastSfxStep = this.sfxStep;
		} catch {
			// Ignore storage restrictions
		}
	}

	private savePersistedMusicTrack(): void {
		if (typeof window === 'undefined' || !window.localStorage) return;
		try {
			window.localStorage.setItem(STORAGE_KEY_MUSIC_TRACK, this.musicTrack);
		} catch {
			// Ignore
		}
	}

	private savePersistedVolumes(): void {
		if (typeof window === 'undefined' || !window.localStorage) return;
		try {
			window.localStorage.setItem(STORAGE_KEY_MUSIC_VOL, String(this.musicStep));
			window.localStorage.setItem(STORAGE_KEY_SFX_VOL, String(this.sfxStep));
		} catch {
			// Ignore
		}
	}

	private savePersistedEngineSound(enabled: boolean): void {
		if (typeof window === 'undefined' || !window.localStorage) return;
		try {
			window.localStorage.setItem(STORAGE_KEY_ENGINE_SOUND, String(enabled));
		} catch {
			// Ignore
		}
	}

	/** Applies the current music / sound FX volume steps to the audio engines. */
	private applyAudioVolumes(): void {
		// Music is capped internally at 50%: 100% on the UI = 0.5 actual volume
		setMusicVolume((this.musicStep / VOLUME_STEPS) * MUSIC_VOLUME_CAP);
		soundFX.setMasterVolume(this.sfxStep / VOLUME_STEPS);
		soundFX.setLocalVehicleEngineSound(this.engineSound);
	}

	public getMusicVolume(): number {
		return (this.musicStep / VOLUME_STEPS) * MUSIC_VOLUME_CAP;
	}

	public getSfxVolume(): number {
		return this.sfxStep / VOLUME_STEPS;
	}

	/** Adjusts the music (channel 0) or sound FX (channel 1) volume by `delta` steps. */
	private adjustVolume(channel: number, delta: number): void {
		if (channel === 0) {
			this.musicStep = Math.max(0, Math.min(VOLUME_STEPS, this.musicStep + delta));
			if (this.musicStep > 0) this.lastMusicStep = this.musicStep;
		} else {
			this.sfxStep = Math.max(0, Math.min(VOLUME_STEPS, this.sfxStep + delta));
			if (this.sfxStep > 0) this.lastSfxStep = this.sfxStep;
		}
		this.applyAudioVolumes();
		this.savePersistedVolumes();
		this.updateAudioVisuals();
		soundFX.menuMove();
	}

	/** Toggles a channel between OFF and its last non-zero level. */
	private toggleMute(channel: number): void {
		if (channel === 0) {
			this.musicStep = this.musicStep > 0 ? 0 : Math.max(1, this.lastMusicStep);
		} else {
			this.sfxStep = this.sfxStep > 0 ? 0 : Math.max(1, this.lastSfxStep);
		}
		this.applyAudioVolumes();
		this.savePersistedVolumes();
		this.updateAudioVisuals();
	}

	private volumeBarHtml(step: number): string {
		if (step <= 0) {
			return `<span class="vol-bar vol-off">${'□'.repeat(VOLUME_STEPS)}</span><span class="vol-pct">OFF</span>`;
		}
		return `<span class="vol-bar">${'■'.repeat(step)}${'□'.repeat(VOLUME_STEPS - step)}</span><span class="vol-pct">${step * 10}%</span>`;
	}

	private toggleBloom(): void {
		const next = !isBloomEnabled();
		setBloom(next);
		soundFX.menuMove();
		this.updateGraphicsAudioVisuals();
	}

	private toggleReflections(): void {
		const next = !isReflectionsEnabled();
		setReflections(next);
		soundFX.menuMove();
		this.updateGraphicsAudioVisuals();
	}

	public getMusicTrack(): MusicTrackId {
		return this.musicTrack;
	}

	public getMusicTrackName(): string {
		return this.musicTrack === 'CHILL' ? 'Chill' : 'Energy';
	}

	private cycleMusicTrack(_delta = 1): void {
		this.musicTrack = this.musicTrack === 'CHILL' ? 'ENERGY' : 'CHILL';
		this.savePersistedMusicTrack();
		setMusicTrack(this.musicTrack);
		soundFX.menuMove();
		this.updateGraphicsAudioVisuals();
		if (this.callbacks.onMusicTrackSelect) {
			this.callbacks.onMusicTrackSelect(this.musicTrack);
		}
	}

	private toggleMusicTrack(): void {
		this.cycleMusicTrack(1);
	}

	private updateGraphicsAudioVisuals(): void {
		if (this.viewMode !== 'GRAPHICS_AUDIO' || typeof document === 'undefined') return;
		const bloomEl = document.getElementById('ga-bloom-value');
		if (bloomEl) {
			const on = isBloomEnabled();
			bloomEl.className = `opt-value ${on ? 'toggle-on' : 'toggle-off'}`;
			bloomEl.textContent = on ? 'ON' : 'OFF';
		}
		const refEl = document.getElementById('ga-reflections-value');
		if (refEl) {
			const on = isReflectionsEnabled();
			refEl.className = `opt-value ${on ? 'toggle-on' : 'toggle-off'}`;
			refEl.textContent = on ? 'ON' : 'OFF';
		}
		const trackEl = document.getElementById('ga-track-value');
		if (trackEl) {
			trackEl.textContent = this.getMusicTrackName().toUpperCase();
		}
		const musicEl = document.getElementById('audio-music-value');
		if (musicEl) musicEl.innerHTML = this.volumeBarHtml(this.musicStep);
		const sfxEl = document.getElementById('audio-sfx-value');
		if (sfxEl) sfxEl.innerHTML = this.volumeBarHtml(this.sfxStep);
		const engineSoundEl = document.getElementById('ga-engine-sound-value');
		if (engineSoundEl) {
			const on = this.isEngineSoundEnabled();
			engineSoundEl.className = `opt-value ${on ? 'toggle-on' : 'toggle-off'}`;
			engineSoundEl.textContent = on ? 'ON' : 'OFF';
		}
	}

	public isEngineSoundEnabled(): boolean {
		return this.engineSound;
	}

	public setEngineSound(enabled: boolean): void {
		this.engineSound = Boolean(enabled);
		this.savePersistedEngineSound(this.engineSound);
		soundFX.setLocalVehicleEngineSound(this.engineSound);
		this.updateGraphicsAudioVisuals();
		if (this.callbacks.onEngineSoundToggle) {
			this.callbacks.onEngineSoundToggle(this.engineSound);
		}
	}

	public toggleEngineSound(): void {
		this.setEngineSound(!this.engineSound);
		soundFX.menuMove();
	}

	private updateAudioVisuals(): void {
		this.updateGraphicsAudioVisuals();
	}

	private savePersistedName(name: string): void {
		if (typeof window === 'undefined' || !window.localStorage) return;
		try {
			window.localStorage.setItem(STORAGE_KEY_NAME, name);
		} catch {
			// Ignore
		}
	}

	private savePersistedColor(hex: number): void {
		if (typeof window === 'undefined' || !window.localStorage) return;
		try {
			window.localStorage.setItem(STORAGE_KEY_COLOR, String(hex));
		} catch {
			// Ignore
		}
	}

	public setCallbacks(callbacks: GameMenuCallbacks): void {
		this.callbacks = { ...this.callbacks, ...callbacks };
	}

	private menuNotice: string | null = null;

	public setNotice(message: string | null): void {
		const next = message && message.trim().length > 0 ? message.trim() : null;
		if (this.menuNotice === next) return;
		this.menuNotice = next;
		if (this.active && this.viewMode === 'MAIN') {
			this.renderDOM();
		}
	}

	public setMobileMode(enabled: boolean): void {
		const next = Boolean(enabled);
		if (this.mobileMode === next) return;
		this.mobileMode = next;
		if (!this.isControlsAvailable() && this.viewMode === 'CONTROLS') {
			this.viewMode = 'MAIN';
			this.overlayElem?.classList.remove('controls-view');
		}
		if (this.active) {
			this.clampSelectionToEnabled();
			this.renderDOM();
		}
	}

	public isMobileMode(): boolean {
		return this.mobileMode;
	}

	/**
	 * Shows the CONTROLS submenu on desktop, and dynamically on mobile/tablet
	 * whenever a gamepad or physical hardware keyboard is connected/detected.
	 */
	public isControlsAvailable(): boolean {
		return !this.mobileMode || this.externalInputAvailable;
	}

	public setExternalInputAvailable(available: boolean): void {
		const next = Boolean(available);
		if (this.externalInputAvailable === next) return;
		const wasAvailable = this.isControlsAvailable();
		this.externalInputAvailable = next;
		const nowAvailable = this.isControlsAvailable();
		if (wasAvailable === nowAvailable) return;

		if (!nowAvailable && this.viewMode === 'CONTROLS') {
			this.viewMode = 'MAIN';
			this.overlayElem?.classList.remove('controls-view');
			if (this.active) {
				this.clampSelectionToEnabled();
				this.renderDOM();
			}
			return;
		}
		if (this.active && this.viewMode === 'MAIN') {
			this.clampSelectionToEnabled();
			this.renderDOM();
		}
	}

	/** Tracks whether Gamepad or Keyboard is currently active so the Controls screen shows the matching graphic. */
	public setActiveInputMode(mode: InputPromptMode): void {
		const next: 'keyboard' | 'gamepad' = mode === 'gamepad' ? 'gamepad' : 'keyboard';
		if (this.activeInputMode === next) return;
		this.activeInputMode = next;
		if (this.active && this.viewMode === 'CONTROLS') {
			this.renderDOM();
		}
	}

	public getActiveInputMode(): 'keyboard' | 'gamepad' {
		return this.activeInputMode;
	}

	public getMainMenuItems(): MainMenuItem[] {
		const inSession = this.hasActiveSession();
		if (inSession) {
			const sessionLabel = this.activeSessionMode === 'private' ? 'END SESSION' : 'LEAVE SESSION';
			const spectateLabel = this.spectating
				? (this.spectatedName ? `STOP SPECTATING (${this.spectatedName})` : 'STOP SPECTATING')
				: 'SPECTATE';
			const items: MainMenuItem[] = [
				{ id: 'end_session', label: sessionLabel, disabled: false }
			];
			if (this.canManageBots()) {
				items.push({ id: 'add_cpu', label: 'ADD CPU', disabled: this.sessionPlayerCount >= 4 });
			}
			if (this.canRemoveBots()) {
				items.push({ id: 'remove_cpu', label: 'REMOVE CPU', disabled: this.sessionBotCount <= 0 });
			}
			items.push(
				{ id: 'spectate', label: spectateLabel, disabled: !this.spectating && this.sessionPlayerCount <= 1 },
				{ id: 'options', label: 'OPTIONS', disabled: false },
				{ id: 'graphics_audio', label: 'GRAPHICS & AUDIO', disabled: false },
				{ id: 'leaderboard', label: 'LEADERBOARD', disabled: false }
			);
			if (this.isControlsAvailable()) {
				items.push({ id: 'controls', label: 'CONTROLS', disabled: false });
			}
			return items;
		}

		const items: MainMenuItem[] = [
			{ id: 'enter_grid', label: 'ENTER GRID', disabled: false }
		];
		items.push(
			{ id: 'options', label: 'OPTIONS', disabled: false },
			{ id: 'graphics_audio', label: 'GRAPHICS & AUDIO', disabled: false },
			{ id: 'leaderboard', label: 'LEADERBOARD', disabled: false }
		);
		if (this.isControlsAvailable()) {
			items.push({ id: 'controls', label: 'CONTROLS', disabled: false });
		}
		return items;
	}

	public init(canvasId = 'game-canvas', overlayId = 'game-menu-overlay'): boolean {
		if (typeof document === 'undefined') return false;

		this.canvas = document.getElementById(canvasId) as HTMLCanvasElement;
		this.overlayElem = document.getElementById(overlayId);

		if (!this.overlayElem && this.canvas && this.canvas.parentElement) {
			this.overlayElem = document.createElement('div');
			this.overlayElem.id = overlayId;
			this.overlayElem.className = 'menu-hidden';
			this.canvas.parentElement.appendChild(this.overlayElem);
		}

		if (this.overlayElem) {
			if (typeof this.overlayElem.addEventListener === 'function') {
				this.overlayElem.addEventListener('click', (ev) => {
					if (
						this.mobileMode &&
						this.active &&
						this.viewMode === 'MAIN' &&
						!this.enterGridPopupOpen &&
						!this.leaveConfirmPopupOpen &&
						ev.target === this.overlayElem
					) {
						this.close();
					}
				});
			}
			this.renderDOM();
		}

		return true;
	}

	public isOpen(): boolean {
		return this.active;
	}

	public isOptionsOpen(): boolean {
		return this.active && this.viewMode === 'OPTIONS';
	}

	public isAddVectorOpen(): boolean {
		return this.active && this.viewMode === 'ADD_VECTOR';
	}

	public isLeaderboardOpen(): boolean {
		return this.active && this.viewMode === 'LEADERBOARD';
	}

	public isSubmenuOpen(): boolean {
		return (this.active && this.viewMode !== 'MAIN') || this.enterGridPopupOpen || this.leaveConfirmPopupOpen;
	}

	public isEnterGridPopupOpen(): boolean {
		return this.enterGridPopupOpen;
	}

	public openEnterGridPopup(): void {
		if (this.enterGridPopupOpen) return;
		this.enterGridPopupOpen = true;
		this.enterGridPopupIndex = 0;
		soundFX.menuOpen();
		this.renderDOM();
	}

	public closeEnterGridPopup(): void {
		if (!this.enterGridPopupOpen) return;
		this.enterGridPopupOpen = false;
		soundFX.menuBack();
		this.renderDOM();
	}

	public isLeaveConfirmPopupOpen(): boolean {
		return this.leaveConfirmPopupOpen;
	}

	public openLeaveConfirmPopup(): void {
		if (this.leaveConfirmPopupOpen) return;
		this.leaveConfirmPopupOpen = true;
		this.leaveConfirmPopupIndex = 0;
		soundFX.menuOpen();
		this.renderDOM();
	}

	public closeLeaveConfirmPopup(): void {
		if (!this.leaveConfirmPopupOpen) return;
		this.leaveConfirmPopupOpen = false;
		soundFX.menuBack();
		this.renderDOM();
	}

	private getSessionModeForView(view: MenuViewMode = this.viewMode): SessionMode | null {
		if (view === 'PRIVATE_VECTORING') return 'private';
		if (view === 'PUBLIC_VECTORING') return 'public';
		return null;
	}

	public getActiveSessionMode(): SessionMode | null {
		return this.activeSessionMode;
	}

	public setActiveSessionMode(mode: SessionMode | null, isRoomOwner = false): void {
		this.activeSessionMode = mode;
		this.isRoomOwner = mode === 'private' && Boolean(isRoomOwner);
		if (!mode) {
			this.sessionPlayerCount = 0;
			this.sessionBotCount = 0;
			this.spectating = false;
			this.spectatedName = '';
			this.lockedColors = {};
		}
		if (!this.canManageBots()) {
			if (this.lastViewMode === 'ADD_VECTOR') {
				this.lastViewMode = 'MAIN';
				this.lastSelectedIndex = 0;
			}
			if (this.viewMode === 'ADD_VECTOR') {
				this.viewMode = 'MAIN';
				if (this.overlayElem) {
					this.overlayElem.classList.remove('options-view');
					this.overlayElem.classList.remove('add-vector-view');
				}
			}
		}
		if (this.active) {
			this.clampSelectionToEnabled();
			this.renderDOM();
		}
	}

	private clampSelectionToEnabled(): void {
		if (this.enterGridPopupOpen || this.leaveConfirmPopupOpen) return;
		const total = this.getItemCount();
		if (this.selectedIndex >= total) {
			this.selectedIndex = 0;
		}
		if (!this.isItemDisabled(this.selectedIndex)) return;
		for (let i = 0; i < total; i++) {
			if (!this.isItemDisabled(i)) {
				this.selectedIndex = i;
				break;
			}
		}
	}

	public setSpectateState(spectating: boolean, targetName = ''): void {
		this.spectating = Boolean(spectating);
		this.spectatedName = targetName || '';
		if (this.active && this.viewMode === 'MAIN') {
			this.clampSelectionToEnabled();
			this.renderDOM();
		}
	}

	public setSessionCounts(playerCount: number, botCount: number): void {
		this.sessionPlayerCount = Math.max(0, playerCount);
		this.sessionBotCount = Math.max(0, botCount);
		if (this.active && this.viewMode === 'MAIN') {
			this.clampSelectionToEnabled();
			this.renderDOM();
		}
	}

	public hasActiveSession(): boolean {
		return this.activeSessionMode === 'private' || this.activeSessionMode === 'public';
	}

	public canManageBots(): boolean {
		return this.activeSessionMode === 'public' || (this.activeSessionMode === 'private' && this.isRoomOwner);
	}

	public canRemoveBots(): boolean {
		return this.activeSessionMode === 'public' || (this.activeSessionMode === 'private' && this.isRoomOwner);
	}

	private getNextCpuName(): string {
		const existingNames = new Set<string>();
		if (this.playerName) {
			existingNames.add(this.playerName.trim().toUpperCase());
		}
		for (const locker of Object.values(this.lockedColors)) {
			if (locker) {
				existingNames.add(locker.trim().toUpperCase());
			}
		}
		for (let n = 1; n <= 8; n++) {
			const candidate = `CPU ${n}`;
			if (!existingNames.has(candidate)) {
				return candidate;
			}
		}
		return `CPU ${this.sessionBotCount + 1}`;
	}

	public isItemDisabled(index: number): boolean {
		if (this.enterGridPopupOpen || this.leaveConfirmPopupOpen) return false;
		if (this.viewMode === 'MAIN') {
			const items = this.getMainMenuItems();
			return items[index]?.disabled ?? false;
		}
		if (this.viewMode === 'ADD_VECTOR') {
			if (index === 0) return true; // Name is auto-assigned / non-editable
			if (index >= 3 && index <= 7) {
				const color = VEHICLE_COLORS[index - 3];
				return this.isColorLockedForVector(color.hex);
			}
			return false;
		}
		return false;
	}

	public getPlayerName(): string {
		return this.playerName;
	}

	public setPlayerName(name: string, notify = false): void {
		const oldName = this.playerName;
		const cleaned = String(name || '')
			.replace(/[^\w\s\-_.]/g, '')
			.trim()
			.slice(0, 16)
			.toUpperCase();
		this.playerName = cleaned.length > 0 ? cleaned : 'PLAYER 1';
		const activeHex = this.getActiveColorHex();
		if (this.lockedColors[activeHex] === oldName) {
			this.lockedColors[activeHex] = this.playerName;
		}
		this.savePersistedName(this.playerName);
		if (typeof document !== 'undefined') {
			const inputEl = document.getElementById('player-name-input') as HTMLInputElement | null;
			if (inputEl && inputEl.value !== this.playerName) {
				inputEl.value = this.playerName;
			}
			const activeBadge = document.querySelector(
				`#color-opt-${this.activeColorIndex} .color-locked-badge`
			) as HTMLElement | null;
			if (activeBadge && activeBadge.textContent !== this.playerName) {
				activeBadge.textContent = this.playerName;
			}
		}
		if (notify && this.callbacks.onNameChange) {
			this.callbacks.onNameChange(this.playerName);
		}
	}

	private savePersistedVehicle(vehicle: string): void {
		if (typeof window === 'undefined' || !window.localStorage) return;
		try {
			window.localStorage.setItem(STORAGE_KEY_VEHICLE, vehicle);
		} catch {
			// Ignore
		}
	}

	public getActiveVehicle(): string {
		return VEHICLE_OPTIONS[this.activeVehicleIndex] || DEFAULT_VEHICLE;
	}

	public getVehicleDisplayName(veh?: string): string {
		const v = (veh || this.getActiveVehicle()).toUpperCase();
		if (v === 'ROVER') return 'Rover';
		if (v === 'INTERCEPTOR') return 'Interceptor';
		if (v === 'HYPERDRONE') return 'VTOL Drone';
		if (v === 'HOLOCYCLE') return 'Holo Cycle';
		if (v === 'SPECTRUM') return 'Spectrum';
		return 'Prototype';
	}

	public cycleVehicle(dir = 1): void {
		this.activeVehicleIndex = (this.activeVehicleIndex + dir + VEHICLE_OPTIONS.length) % VEHICLE_OPTIONS.length;
		const veh = this.getActiveVehicle();
		const speedTier = getVehicleSpeedTier(veh);
		this.savePersistedVehicle(veh);
		const textEl = document.getElementById('opt-vehicle-text');
		if (textEl) {
			textEl.textContent = this.getVehicleDisplayName(veh);
		} else {
			const valEl = document.getElementById('opt-vehicle-val');
			if (valEl) {
				valEl.textContent = `◀ ${this.getVehicleDisplayName(veh)} ▶`;
			}
		}
		const spdEl = document.getElementById('opt-speed-text');
		if (spdEl) {
			spdEl.textContent = this.getSpeedDisplayName(speedTier);
		}
		const spdGraphicEl = document.getElementById('opt-speed-graphic');
		if (spdGraphicEl) {
			spdGraphicEl.innerHTML = this.renderSpeedGraphicHtml(speedTier);
		}
		const spdRowEl = document.getElementById('opt-item-1');
		if (spdRowEl) {
			spdRowEl.dataset.speedTier = speedTier;
		}
		const previewNameEl = document.getElementById('opt-preview-name');
		if (previewNameEl) {
			previewNameEl.textContent = this.getVehicleDisplayName(veh).toUpperCase();
		}
		const noneBadgeEl = document.getElementById('opt-preview-none-badge');
		if (noneBadgeEl) {
			noneBadgeEl.classList.remove('visible');
		}
		this.vehiclePreview?.setVehicle(veh, this.getActiveColorHex());
		soundFX.menuMove();
		if (this.callbacks.onVehicleSelect) {
			this.callbacks.onVehicleSelect(veh);
		}
	}

	public getActiveSpeed(): VehicleSpeedTier {
		return getVehicleSpeedTier(this.getActiveVehicle());
	}

	public getSpeedDisplayName(speed?: VehicleSpeedTier): string {
		const s = speed || this.getActiveSpeed();
		if (s === 'SLOWER') return 'Slower';
		if (s === 'HURRY') return 'Quicker';
		return 'Standard';
	}

	public getPlayStyleDescription(style?: PlayStyleMode): string {
		return PLAY_STYLE_DESCRIPTIONS[style || this.activePlayStyle];
	}

	private renderSpeedGraphicHtml(speed: VehicleSpeedTier): string {
		const level = speed === 'SLOWER' ? 1 : speed === 'HURRY' ? 3 : 2;
		// Needle rotation angle from center (0 deg = straight up Standard, -52 deg = Slower, +52 deg = Quicker)
		const needleAngle = level === 1 ? -52 : level === 3 ? 52 : 0;
		const tierClass = level === 1 ? 'tier-slower' : level === 3 ? 'tier-quicker' : 'tier-standard';
		return `
			<span class="speed-gauge ${tierClass}">
				<svg class="speed-dial-svg" viewBox="0 0 36 24" width="32" height="22" aria-hidden="true">
					<path class="speed-dial-track" d="M 4 20 A 14 14 0 0 1 32 20" fill="none" stroke-width="3" stroke-linecap="round" />
					<path class="speed-dial-arc speed-arc-1 ${level >= 1 ? 'lit' : ''}" d="M 4 20 A 14 14 0 0 1 11.4 7.6" fill="none" stroke-width="3.2" stroke-linecap="round" />
					<path class="speed-dial-arc speed-arc-2 ${level >= 2 ? 'lit' : ''}" d="M 13.5 6.7 A 14 14 0 0 1 22.5 6.7" fill="none" stroke-width="3.2" stroke-linecap="round" />
					<path class="speed-dial-arc speed-arc-3 ${level >= 3 ? 'lit' : ''}" d="M 24.6 7.6 A 14 14 0 0 1 32 20" fill="none" stroke-width="3.2" stroke-linecap="round" />
					<g class="speed-dial-needle" transform="rotate(${needleAngle} 18 20)">
						<line x1="18" y1="20" x2="18" y2="7.5" stroke-width="2.2" stroke-linecap="round" />
					</g>
					<circle class="speed-dial-hub" cx="18" cy="20" r="2.4" />
				</svg>
				<span class="speed-bars" aria-hidden="true">
					<span class="speed-bar bar-1 ${level >= 1 ? 'lit' : ''}"></span>
					<span class="speed-bar bar-2 ${level >= 2 ? 'lit' : ''}"></span>
					<span class="speed-bar bar-3 ${level >= 3 ? 'lit' : ''}"></span>
				</span>
			</span>
		`;
	}

	private updateOptionsPreviewColor(colorHex: number): void {
		this.vehiclePreview?.setColor(colorHex);
		if (typeof document === 'undefined') return;
		const color = VEHICLE_COLORS.find((c) => c.hex === colorHex) || VEHICLE_COLORS[this.activeColorIndex];
		if (!color) return;
		const card = this.overlayElem?.querySelector('.options-showcase-card') as HTMLElement | null;
		if (card) {
			card.style.setProperty('--preview-accent', color.css);
		}
		const colorNameEl = document.getElementById('opt-preview-color-name');
		if (colorNameEl) {
			colorNameEl.textContent = color.name;
		}
	}

	private savePersistedPlayStyle(style: PlayStyleMode): void {
		if (typeof window === 'undefined' || !window.localStorage) return;
		try {
			const wire = style === 'GUARDIAN' ? 'guardian' : style === 'AUTO JUMP' ? 'autojump' : 'manual';
			window.localStorage.setItem(STORAGE_KEY_PLAY_STYLE, wire);
		} catch {
			// Ignore
		}
	}

	public getActivePlayStyle(): PlayStyleMode {
		return this.activePlayStyle;
	}

	public getActivePlayStyleWire(): PlayStyleWire {
		return this.activePlayStyle === 'GUARDIAN' ? 'guardian' : this.activePlayStyle === 'AUTO JUMP' ? 'autojump' : 'manual';
	}

	public setPlayStyle(style: PlayStyleMode): void {
		if (style !== 'GUARDIAN' && style !== 'AUTO JUMP' && style !== 'MANUAL') return;
		this.activePlayStyle = style;
		this.savePersistedPlayStyle(style);
		if (typeof document !== 'undefined') {
			const textEl = document.getElementById('opt-playstyle-text');
			if (textEl) {
				textEl.textContent = style;
			} else {
				const valEl = document.getElementById('opt-playstyle-val');
				if (valEl) {
					valEl.textContent = `◀ ${style} ▶`;
				}
			}
			const descEl = document.getElementById('opt-playstyle-desc');
			if (descEl) {
				descEl.textContent = this.getPlayStyleDescription(style);
			}
		}
		if (this.callbacks.onPlayStyleSelect) {
			this.callbacks.onPlayStyleSelect(style);
		}
	}

	public cyclePlayStyle(dir = 1): void {
		const order: PlayStyleMode[] = ['GUARDIAN', 'AUTO JUMP', 'MANUAL'];
		const idx = order.indexOf(this.activePlayStyle);
		const nextIdx = (idx + dir + order.length) % order.length;
		this.setPlayStyle(order[nextIdx]);
		soundFX.menuMove();
	}

	public getActiveColorHex(): number {
		return VEHICLE_COLORS[this.activeColorIndex].hex;
	}

	public setActiveColorHex(hex: number): void {
		const idx = VEHICLE_COLORS.findIndex((c) => c.hex === hex);
		if (idx >= 0) {
			const prevHex = this.getActiveColorHex();
			if (this.playerName && this.lockedColors[prevHex] === this.playerName) {
				delete this.lockedColors[prevHex];
			}
			this.activeColorIndex = idx;
			if (this.playerName) {
				this.lockedColors[hex] = this.playerName;
			}
			this.savePersistedColor(hex);
			if (this.viewMode === 'OPTIONS') {
				this.updateActiveColorVisuals();
				this.updateOptionsPreviewColor(hex);
			}
		}
	}

	public setLockedColors(locked: Record<number, string>): void {
		this.lockedColors = locked || {};
		if (this.active && this.viewMode === 'OPTIONS') {
			this.updateActiveColorVisuals();
		} else if (this.active && this.viewMode === 'ADD_VECTOR') {
			if (this.vectorColorIndex >= 0 && this.isColorLockedForVector(VEHICLE_COLORS[this.vectorColorIndex].hex)) {
				this.vectorColorIndex = -1;
			}
			this.vectorName = this.getNextCpuName();
			if (typeof document !== 'undefined') {
				const nameEl = document.getElementById('vector-name-val');
				if (nameEl) nameEl.textContent = this.vectorName;
			}
			this.updateActiveVectorColorVisuals();
		}
	}

	public isColorLockedByOther(colorHex: number): boolean {
		if (colorHex === this.getActiveColorHex()) {
			return false;
		}
		const locker = this.lockedColors[colorHex];
		if (!locker) {
			return false;
		}
		if (this.playerName && locker.trim().toUpperCase() === this.playerName.trim().toUpperCase()) {
			return false;
		}
		return true;
	}

	public isColorLockedForVector(colorHex: number): boolean {
		if (colorHex === this.getActiveColorHex()) {
			return true;
		}
		return this.isColorLockedByOther(colorHex);
	}

	public getColorLockerForVector(colorHex: number): string {
		if (colorHex === this.getActiveColorHex()) {
			return (this.playerName && this.playerName.trim()) || 'PLAYER 1';
		}
		return this.lockedColors[colorHex] || '';
	}

	private getRestorableViewMode(): MenuViewMode {
		if (this.lastViewMode === 'OPTIONS') return 'OPTIONS';
		if (this.lastViewMode === 'GRAPHICS_AUDIO') return 'GRAPHICS_AUDIO';
		if (this.lastViewMode === 'LEADERBOARD') return 'LEADERBOARD';
		if (this.lastViewMode === 'CONTROLS' && this.isControlsAvailable()) return 'CONTROLS';
		if (this.lastViewMode === 'ADD_VECTOR' && this.canManageBots()) return 'ADD_VECTOR';
		return 'MAIN';
	}

	public open(force = false): void {
		if (this.active && !force) return;
		this.active = true;
		this.enterGridPopupOpen = false;
		this.leaveConfirmPopupOpen = false;
		this.commitNameInputIfPresent();

		const resetToMain = force || Boolean(this.menuNotice);
		if (resetToMain) {
			this.lastViewMode = 'MAIN';
			this.lastSelectedIndex = 0;
		}
		const targetView: MenuViewMode = resetToMain ? 'MAIN' : this.getRestorableViewMode();
		this.viewMode = targetView;

		if (targetView === 'ADD_VECTOR') {
			this.vectorName = this.getNextCpuName();
			this.selectedIndex = this.lastSelectedIndex >= 0 ? this.lastSelectedIndex : 8;
		} else if (targetView === 'MAIN') {
			this.selectedIndex = resetToMain ? 0 : Math.max(0, this.lastSelectedIndex);
		} else if (targetView === 'LEADERBOARD' || targetView === 'CONTROLS') {
			this.selectedIndex = 0;
		} else {
			this.selectedIndex = Math.max(0, this.lastSelectedIndex);
		}
		this.clampSelectionToEnabled();
		soundFX.menuOpen();

		if (this.overlayElem) {
			this.overlayElem.classList.remove('menu-hidden');
			this.overlayElem.classList.remove('options-view');
			this.overlayElem.classList.remove('leaderboard-view');
			this.overlayElem.classList.remove('graphics-audio-view');
			this.overlayElem.classList.remove('vectoring-view');
			this.overlayElem.classList.remove('controls-view');
			this.overlayElem.classList.remove('add-vector-view');
			this.overlayElem.classList.add('menu-visible');

			if (targetView === 'OPTIONS') {
				this.overlayElem.classList.add('options-view');
			} else if (targetView === 'GRAPHICS_AUDIO') {
				this.overlayElem.classList.add('graphics-audio-view');
			} else if (targetView === 'LEADERBOARD') {
				this.overlayElem.classList.add('leaderboard-view');
			} else if (targetView === 'CONTROLS') {
				this.overlayElem.classList.add('controls-view');
			} else if (targetView === 'ADD_VECTOR') {
				this.overlayElem.classList.add('options-view');
				this.overlayElem.classList.add('add-vector-view');
			}
		}
		if (this.canvas && targetView !== 'MAIN') {
			this.canvas.classList.remove('blurred');
		}

		this.renderDOM();

		if (targetView === 'OPTIONS' && this.callbacks.onOptionsOpen) {
			this.callbacks.onOptionsOpen();
		} else if (targetView === 'GRAPHICS_AUDIO' && this.callbacks.onGraphicsAudioOpen) {
			this.callbacks.onGraphicsAudioOpen();
		} else if (targetView === 'LEADERBOARD' && this.callbacks.onLeaderboardOpen) {
			this.callbacks.onLeaderboardOpen();
		} else if (targetView === 'CONTROLS' && this.callbacks.onControlsOpen) {
			this.callbacks.onControlsOpen();
		}

		if (this.callbacks.onOpen) {
			this.callbacks.onOpen();
		}
	}

	public close(silent = false, rememberView = true): void {
		if (!this.active) return;
		if (!silent) soundFX.menuBack();
		this.enterGridPopupOpen = false;
		this.leaveConfirmPopupOpen = false;
		this.menuNotice = null;
		const wasOptions = this.viewMode === 'OPTIONS';
		const wasLb = this.viewMode === 'LEADERBOARD';
		const wasGA = this.viewMode === 'GRAPHICS_AUDIO';
		const wasControls = this.viewMode === 'CONTROLS';
		const wasAddVector = this.viewMode === 'ADD_VECTOR';
		this.commitNameInputIfPresent();
		if (rememberView) {
			this.lastViewMode = this.viewMode;
			this.lastSelectedIndex = this.selectedIndex;
		} else {
			this.lastViewMode = 'MAIN';
			this.lastSelectedIndex = 0;
		}
		this.active = false;
		this.viewMode = 'MAIN';
		this.vehiclePreview?.unmount();

		if (this.overlayElem) {
			this.overlayElem.classList.remove('menu-visible');
			this.overlayElem.classList.remove('options-view');
			this.overlayElem.classList.remove('leaderboard-view');
			this.overlayElem.classList.remove('graphics-audio-view');
			this.overlayElem.classList.remove('vectoring-view');
			this.overlayElem.classList.remove('controls-view');
			this.overlayElem.classList.remove('add-vector-view');
			this.overlayElem.classList.add('menu-hidden');
		}
		if (this.canvas) {
			this.canvas.classList.remove('blurred');
		}

		if (wasOptions && this.callbacks.onOptionsClose) {
			this.callbacks.onOptionsClose();
		}
		if (wasLb && this.callbacks.onLeaderboardClose) {
			this.callbacks.onLeaderboardClose();
		}
		if (wasGA && this.callbacks.onGraphicsAudioClose) {
			this.callbacks.onGraphicsAudioClose();
		}
		if (wasControls && this.callbacks.onControlsClose) {
			this.callbacks.onControlsClose();
		}

		if (this.callbacks.onClose) {
			this.callbacks.onClose();
		}
	}

	public toggle(): void {
		if (this.active) {
			this.close();
		} else {
			this.open();
		}
	}

	public openSessionView(_mode?: SessionMode): void {
		this.open();
	}

	public openPrivateVectoring(): void {
		this.open();
	}

	public openPublicVectoring(): void {
		this.open();
	}

	public openSessionSubmenu(_mode?: SessionMode): void {
		this.open();
	}

	public openOptions(): void {
		this.viewMode = 'OPTIONS';
		// Select the currently active color item (indices 3..7)
		this.selectedIndex = 3 + this.activeColorIndex;

		if (this.overlayElem) {
			this.overlayElem.classList.remove('leaderboard-view');
			this.overlayElem.classList.remove('controls-view');
			this.overlayElem.classList.remove('graphics-audio-view');
			this.overlayElem.classList.remove('vectoring-view');
			this.overlayElem.classList.add('options-view');
		}
		if (this.canvas) {
			this.canvas.classList.remove('blurred');
		}

		this.renderDOM();

		if (this.callbacks.onOptionsOpen) {
			this.callbacks.onOptionsOpen();
		}
	}

	public openAddVector(): void {
		if (!this.canManageBots()) return;
		this.active = true;
		this.viewMode = 'ADD_VECTOR';
		this.vectorName = this.getNextCpuName();
		this.vectorVehicleIndex = 0; // PROTOTYPE
		this.vectorColorIndex = -1; // AUTO
		this.selectedIndex = 8; // Cursor initially on ADD CPU button

		if (this.overlayElem) {
			this.overlayElem.classList.remove('menu-hidden');
			this.overlayElem.classList.remove('leaderboard-view');
			this.overlayElem.classList.remove('controls-view');
			this.overlayElem.classList.remove('graphics-audio-view');
			this.overlayElem.classList.remove('vectoring-view');
			this.overlayElem.classList.add('menu-visible');
			this.overlayElem.classList.add('options-view');
			this.overlayElem.classList.add('add-vector-view');
		}
		if (this.canvas) {
			this.canvas.classList.remove('blurred');
		}

		this.renderDOM();
	}

	public getVectorVehicleDisplayName(veh?: string): string {
		const v = (veh || VECTOR_VEHICLE_OPTIONS[this.vectorVehicleIndex]).toUpperCase();
		if (v === 'ROVER') return 'Rover';
		if (v === 'INTERCEPTOR') return 'Interceptor';
		if (v === 'HYPERDRONE') return 'VTOL Drone';
		if (v === 'HOLOCYCLE') return 'Holo Cycle';
		if (v === 'SPECTRUM') return 'Spectrum';
		return 'Prototype';
	}

	private getVectorPreviewColor(): { hex: number; css: string; label: string; isAuto: boolean } {
		if (this.vectorColorIndex >= 0 && this.vectorColorIndex < VEHICLE_COLORS.length) {
			const c = VEHICLE_COLORS[this.vectorColorIndex];
			return { hex: c.hex, css: c.css, label: c.name, isAuto: false };
		}
		const firstFree = VEHICLE_COLORS.find((c) => !this.isColorLockedForVector(c.hex));
		if (firstFree) {
			return { hex: firstFree.hex, css: '#00e5ff', label: 'AUTO', isAuto: true };
		}
		return { hex: 0x00e5ff, css: '#00e5ff', label: 'AUTO', isAuto: true };
	}

	private updateVectorPreviewColor(): void {
		const info = this.getVectorPreviewColor();
		this.vehiclePreview?.setColor(info.hex);
		if (typeof document === 'undefined') return;
		const card = this.overlayElem?.querySelector('.add-vector-showcase-card') as HTMLElement | null;
		if (card) {
			card.style.setProperty('--preview-accent', info.css);
		}
		const colorNameEl = document.getElementById('vector-preview-color-name');
		if (colorNameEl) {
			colorNameEl.textContent = info.label;
		}
		const dotEl = document.getElementById('vector-preview-color-dot');
		if (dotEl) {
			dotEl.classList.toggle('is-auto', info.isAuto);
		}
	}

	public cycleVectorVehicle(dir = 1): void {
		this.vectorVehicleIndex =
			(this.vectorVehicleIndex + dir + VECTOR_VEHICLE_OPTIONS.length) % VECTOR_VEHICLE_OPTIONS.length;
		const veh = VECTOR_VEHICLE_OPTIONS[this.vectorVehicleIndex];
		const speedTier = getVehicleSpeedTier(veh);
		const textEl = document.getElementById('vector-vehicle-text');
		if (textEl) {
			textEl.textContent = this.getVectorVehicleDisplayName(veh);
		}
		const spdEl = document.getElementById('vector-speed-text');
		if (spdEl) {
			spdEl.textContent = this.getSpeedDisplayName(speedTier);
		}
		const spdGraphicEl = document.getElementById('vector-speed-graphic');
		if (spdGraphicEl) {
			spdGraphicEl.innerHTML = this.renderSpeedGraphicHtml(speedTier);
		}
		const spdRowEl = document.getElementById('vector-opt-item-1');
		if (spdRowEl) {
			spdRowEl.dataset.speedTier = speedTier;
		}
		const previewNameEl = document.getElementById('vector-preview-name');
		if (previewNameEl) {
			previewNameEl.textContent = this.getVectorVehicleDisplayName(veh).toUpperCase();
		}
		const noneBadgeEl = document.getElementById('vector-preview-none-badge');
		if (noneBadgeEl) {
			noneBadgeEl.classList.remove('visible');
		}
		this.vehiclePreview?.setVehicle(veh, this.getVectorPreviewColor().hex);
		soundFX.menuMove();
	}

	private updateActiveVectorColorVisuals(): void {
		if (this.viewMode !== 'ADD_VECTOR' || typeof document === 'undefined') return;
		const autoEl = document.getElementById('vector-color-opt-auto');
		if (autoEl) {
			if (this.vectorColorIndex === -1) {
				autoEl.classList.add('active-color');
			} else {
				autoEl.classList.remove('active-color');
			}
		}
		for (let i = 0; i < 5; i++) {
			const el = document.getElementById(`vector-color-opt-${i}`);
			if (!el) continue;
			const color = VEHICLE_COLORS[i];
			const lockedBy = this.getColorLockerForVector(color.hex);
			if (i === this.vectorColorIndex) {
				el.classList.add('active-color');
			} else {
				el.classList.remove('active-color');
			}
			if (lockedBy) {
				el.classList.add('color-locked', 'disabled');
			} else {
				el.classList.remove('color-locked', 'disabled');
			}
			const badgeEl = el.querySelector('.color-locked-badge') as HTMLElement | null;
			if (badgeEl) {
				badgeEl.textContent = lockedBy || '';
				badgeEl.style.color = color.css;
				badgeEl.style.textShadow = `0 0 4px ${color.css}, 0 0 10px ${color.css}`;
			}
		}
		this.updateVectorPreviewColor();
	}

	private confirmAddVector(): void {
		if (!this.canManageBots()) return;
		const finalName = this.getNextCpuName();
		const vehOpt = VECTOR_VEHICLE_OPTIONS[this.vectorVehicleIndex];
		const config: {
			name?: string;
			vehicle?: string;
			color?: number;
		} = {
			name: finalName,
			vehicle: vehOpt,
			color: this.vectorColorIndex === -1 ? undefined : VEHICLE_COLORS[this.vectorColorIndex].hex
		};
		this.close(true, false);
		this.selectedIndex = 1;
		if (this.callbacks.onAddVector) {
			this.callbacks.onAddVector(config);
		}
	}

	public openControls(): void {
		if (!this.isControlsAvailable()) return;
		this.viewMode = 'CONTROLS';
		this.selectedIndex = 0; // Focus on Back button

		if (this.overlayElem) {
			this.overlayElem.classList.remove('leaderboard-view');
			this.overlayElem.classList.remove('options-view');
			this.overlayElem.classList.remove('graphics-audio-view');
			this.overlayElem.classList.remove('vectoring-view');
			this.overlayElem.classList.add('controls-view');
		}
		if (this.canvas) {
			this.canvas.classList.remove('blurred');
		}

		this.renderDOM();

		if (this.callbacks.onControlsOpen) {
			this.callbacks.onControlsOpen();
		}
	}

	public isControlsOpen(): boolean {
		return this.active && this.viewMode === 'CONTROLS';
	}

	public openGraphicsAudio(): void {
		this.viewMode = 'GRAPHICS_AUDIO';
		this.selectedIndex = 0;

		if (this.overlayElem) {
			this.overlayElem.classList.remove('leaderboard-view');
			this.overlayElem.classList.remove('options-view');
			this.overlayElem.classList.remove('controls-view');
			this.overlayElem.classList.remove('vectoring-view');
			this.overlayElem.classList.add('graphics-audio-view');
		}
		if (this.canvas) {
			this.canvas.classList.remove('blurred');
		}

		this.renderDOM();

		if (this.callbacks.onGraphicsAudioOpen) {
			this.callbacks.onGraphicsAudioOpen();
		}
	}

	public openAudio(): void {
		this.openGraphicsAudio();
	}

	public isGraphicsAudioOpen(): boolean {
		return this.active && this.viewMode === 'GRAPHICS_AUDIO';
	}

	public isAudioOpen(): boolean {
		return this.isGraphicsAudioOpen();
	}

	public openLeaderboard(): void {
		this.viewMode = 'LEADERBOARD';
		this.selectedIndex = 0; // Focus on Back button

		if (this.overlayElem) {
			this.overlayElem.classList.remove('options-view');
			this.overlayElem.classList.remove('controls-view');
			this.overlayElem.classList.remove('graphics-audio-view');
			this.overlayElem.classList.remove('vectoring-view');
			this.overlayElem.classList.add('leaderboard-view');
		}
		if (this.canvas) {
			this.canvas.classList.remove('blurred');
		}

		this.renderDOM();

		if (this.callbacks.onLeaderboardOpen) {
			this.callbacks.onLeaderboardOpen();
		}
	}

	public setLeaderboardData(entries: LeaderboardEntryView[]): void {
		this.leaderboardData = entries || [];
		if (this.active && this.viewMode === 'LEADERBOARD') {
			this.renderDOM();
		}
	}

	public backToMain(silent = false): void {
		if (this.enterGridPopupOpen) {
			this.closeEnterGridPopup();
			return;
		}
		if (this.leaveConfirmPopupOpen) {
			this.closeLeaveConfirmPopup();
			return;
		}
		if (!silent) soundFX.menuBack();
		const wasOptions = this.viewMode === 'OPTIONS';
		const wasControls = this.viewMode === 'CONTROLS';
		const wasLb = this.viewMode === 'LEADERBOARD';
		const wasGA = this.viewMode === 'GRAPHICS_AUDIO';
		const wasAddVector = this.viewMode === 'ADD_VECTOR';
		this.commitNameInputIfPresent();
		this.viewMode = 'MAIN';
		this.lastViewMode = 'MAIN';
		this.vehiclePreview?.unmount();

		const targetId: MainMenuActionId | null = wasAddVector
			? 'add_cpu'
			: wasOptions
				? 'options'
				: wasGA
					? 'graphics_audio'
					: wasLb
						? 'leaderboard'
						: wasControls
							? 'controls'
							: null;
		if (targetId) {
			const idx = this.getMainMenuItems().findIndex((item) => item.id === targetId);
			this.selectedIndex = idx >= 0 ? idx : 0;
		} else {
			this.selectedIndex = 0;
		}

		this.clampSelectionToEnabled();

		if (this.overlayElem) {
			this.overlayElem.classList.remove('options-view');
			this.overlayElem.classList.remove('leaderboard-view');
			this.overlayElem.classList.remove('graphics-audio-view');
			this.overlayElem.classList.remove('vectoring-view');
			this.overlayElem.classList.remove('controls-view');
			this.overlayElem.classList.remove('add-vector-view');
		}

		this.renderDOM();

		if (wasOptions && this.callbacks.onOptionsClose) {
			this.callbacks.onOptionsClose();
		}
		if (wasLb && this.callbacks.onLeaderboardClose) {
			this.callbacks.onLeaderboardClose();
		}
		if (wasGA && this.callbacks.onGraphicsAudioClose) {
			this.callbacks.onGraphicsAudioClose();
		}
		if (wasControls && this.callbacks.onControlsClose) {
			this.callbacks.onControlsClose();
		}
	}

	private commitNameInputIfPresent(blurInput = true): void {
		if (typeof document === 'undefined') return;
		const inputEl = document.getElementById('player-name-input') as HTMLInputElement | null;
		if (!inputEl) return;
		const cleaned = inputEl.value
			.replace(/[^\w\s\-_.]/g, '')
			.trim()
			.slice(0, 16)
			.toUpperCase();
		if (cleaned.length > 0 && cleaned !== this.playerName) {
			this.setPlayerName(cleaned, true);
		} else if (inputEl.value !== this.playerName) {
			inputEl.value = this.playerName;
		}
		if (blurInput) {
			inputEl.blur();
		}
	}

	public getSelectedIndex(): number {
		return this.selectedIndex;
	}

	private getItemCount(): number {
		if (this.viewMode === 'MAIN') {
			if (this.enterGridPopupOpen) return ENTER_GRID_ITEM_COUNT;
			if (this.leaveConfirmPopupOpen) return 2;
			return this.getMainMenuItems().length;
		}
		if (this.viewMode === 'OPTIONS') return 9;
		if (this.viewMode === 'ADD_VECTOR') return 10;
		if (this.viewMode === 'CONTROLS') return 1;
		if (this.viewMode === 'GRAPHICS_AUDIO') return 7;
		if (this.viewMode === 'LEADERBOARD') return 1;
		return 1;
	}

	public navigateUp(): void {
		this.commitNameInputIfPresent();
		if (this.enterGridPopupOpen) {
			this.enterGridPopupIndex =
				(this.enterGridPopupIndex - 1 + ENTER_GRID_ITEM_COUNT) % ENTER_GRID_ITEM_COUNT;
			soundFX.menuMove();
			this.updateSelectionVisuals();
			return;
		}
		if (this.leaveConfirmPopupOpen) {
			this.leaveConfirmPopupIndex = (this.leaveConfirmPopupIndex - 1 + 2) % 2;
			soundFX.menuMove();
			this.updateSelectionVisuals();
			return;
		}
		const total = this.getItemCount();
		if (total <= 1) return;
		let prev = (this.selectedIndex - 1 + total) % total;
		let tries = 0;
		while (this.isItemDisabled(prev) && tries < total) {
			prev = (prev - 1 + total) % total;
			tries++;
		}
		if (!this.isItemDisabled(prev)) {
			this.selectedIndex = prev;
			soundFX.menuMove();
			this.updateSelectionVisuals();
		}
	}

	public navigateDown(): void {
		this.commitNameInputIfPresent();
		if (this.enterGridPopupOpen) {
			this.enterGridPopupIndex = (this.enterGridPopupIndex + 1) % ENTER_GRID_ITEM_COUNT;
			soundFX.menuMove();
			this.updateSelectionVisuals();
			return;
		}
		if (this.leaveConfirmPopupOpen) {
			this.leaveConfirmPopupIndex = (this.leaveConfirmPopupIndex + 1) % 2;
			soundFX.menuMove();
			this.updateSelectionVisuals();
			return;
		}
		const total = this.getItemCount();
		if (total <= 1) return;
		let next = (this.selectedIndex + 1) % total;
		let tries = 0;
		while (this.isItemDisabled(next) && tries < total) {
			next = (next + 1) % total;
			tries++;
		}
		if (!this.isItemDisabled(next)) {
			this.selectedIndex = next;
			soundFX.menuMove();
			this.updateSelectionVisuals();
		}
	}

	private startSession(mode: SessionMode): void {
		this.enterGridPopupOpen = false;
		this.activeSessionMode = mode;
		this.close(true);
		const startMode = mode === 'private' ? this.callbacks.onStartPrivate : this.callbacks.onJoinPublic;
		if (this.callbacks.onStartSession) {
			this.callbacks.onStartSession(mode);
		} else if (startMode) {
			startMode();
		} else if (this.callbacks.onNewGame) {
			this.callbacks.onNewGame();
		}
	}

	public selectCurrent(): void {
		if (this.enterGridPopupOpen) {
			soundFX.menuSelect();
			const choice = edition.sessionChoices[this.enterGridPopupIndex];
			if (choice) {
				this.startSession(choice.mode);
			} else {
				// CANCEL
				this.closeEnterGridPopup();
			}
			return;
		}

		if (this.leaveConfirmPopupOpen) {
			if (this.leaveConfirmPopupIndex === 0) {
				// CONFIRM: End Session / Leave Session
				soundFX.menuSelect();
				this.leaveConfirmPopupOpen = false;
				this.activeSessionMode = null;
				this.sessionPlayerCount = 0;
				this.sessionBotCount = 0;
				this.spectating = false;
				this.spectatedName = '';
				this.selectedIndex = 0;
				this.renderDOM();
				if (this.callbacks.onLeaveSession) {
					this.callbacks.onLeaveSession();
				}
			} else {
				// CANCEL
				this.closeLeaveConfirmPopup();
			}
			return;
		}

		if (this.isItemDisabled(this.selectedIndex)) {
			return;
		}

		const isBackItem =
			this.viewMode === 'LEADERBOARD' ||
			this.viewMode === 'CONTROLS' ||
			(this.viewMode === 'OPTIONS' && this.selectedIndex === 8) ||
			(this.viewMode === 'GRAPHICS_AUDIO' && this.selectedIndex === 6) ||
			(this.viewMode === 'ADD_VECTOR' && this.selectedIndex === 9);
		if (!isBackItem) {
			soundFX.menuSelect();
		}
		if (this.viewMode === 'MAIN') {
			const item = this.getMainMenuItems()[this.selectedIndex];
			if (!item) return;
			switch (item.id) {
				case 'end_session':
					this.openLeaveConfirmPopup();
					break;
				case 'add_cpu':
					this.openAddVector();
					break;
				case 'remove_cpu':
					if (this.callbacks.onRemoveVector) {
						this.callbacks.onRemoveVector();
					}
					break;
				case 'spectate':
					this.close(true);
					if (this.callbacks.onToggleSpectate) {
						this.callbacks.onToggleSpectate();
					}
					break;
				case 'enter_grid':
					if (edition.sessionChoices.length === 1) {
						this.startSession(edition.sessionChoices[0].mode);
					} else {
						this.openEnterGridPopup();
					}
					break;
				case 'options':
					this.openOptions();
					break;
				case 'graphics_audio':
					this.openGraphicsAudio();
					break;
				case 'leaderboard':
					this.openLeaderboard();
					break;
				case 'controls':
					if (this.isControlsAvailable()) {
						this.openControls();
					}
					break;
			}
		} else if (this.viewMode === 'CONTROLS') {
			if (this.selectedIndex === 0) {
				this.backToMain();
			}
		} else if (this.viewMode === 'LEADERBOARD') {
			// LEADERBOARD view: 0 = Back
			if (this.selectedIndex === 0) {
				this.backToMain();
			}
		} else if (this.viewMode === 'GRAPHICS_AUDIO') {
			// GRAPHICS & AUDIO view:
			// 0 = Bloom (toggle ON/OFF)
			// 1 = Reflections (toggle ON/OFF)
			// 2 = Music Track (cycle Chill / Energy)
			// 3 = Music Volume (toggle mute)
			// 4 = Sound FX Volume (toggle mute)
			// 5 = Engine Sound (toggle ON/OFF)
			// 6 = Back
			if (this.selectedIndex === 0) {
				this.toggleBloom();
			} else if (this.selectedIndex === 1) {
				this.toggleReflections();
			} else if (this.selectedIndex === 2) {
				this.toggleMusicTrack();
			} else if (this.selectedIndex === 3 || this.selectedIndex === 4) {
				this.toggleMute(this.selectedIndex - 3);
			} else if (this.selectedIndex === 5) {
				this.toggleEngineSound();
			} else if (this.selectedIndex === 6) {
				this.backToMain();
			}
		} else if (this.viewMode === 'OPTIONS') {
			// OPTIONS view:
			// 0 = Player Name, 1 = Vehicle, 2 = Play Style, 3..7 = Colors, 8 = Back
			if (this.selectedIndex === 0) {
				const inputEl = document.getElementById('player-name-input') as HTMLInputElement | null;
				if (inputEl) {
					inputEl.focus();
					inputEl.select();
				}
			} else if (this.selectedIndex === 1) {
				this.cycleVehicle(1);
			} else if (this.selectedIndex === 2) {
				this.cyclePlayStyle(1);
			} else if (this.selectedIndex >= 3 && this.selectedIndex <= 7) {
				const colorIdx = this.selectedIndex - 3;
				const colorHex = VEHICLE_COLORS[colorIdx].hex;
				if (this.isColorLockedByOther(colorHex)) {
					return;
				}
				const prevHex = this.getActiveColorHex();
				if (this.playerName && this.lockedColors[prevHex] === this.playerName) {
					delete this.lockedColors[prevHex];
				}
				this.activeColorIndex = colorIdx;
				if (this.playerName) {
					this.lockedColors[colorHex] = this.playerName;
				}
				this.savePersistedColor(colorHex);
				this.updateActiveColorVisuals();
				this.updateOptionsPreviewColor(colorHex);
				if (this.callbacks.onColorSelect) {
					this.callbacks.onColorSelect(colorHex);
				}
			} else if (this.selectedIndex === 8) {
				this.backToMain();
			}
		} else if (this.viewMode === 'ADD_VECTOR') {
			// 0 = Name (disabled), 1 = Vehicle + Speed, 2 = AUTO color, 3..7 = Colors, 8 = Add CPU, 9 = Cancel
			if (this.selectedIndex === 1) {
				this.cycleVectorVehicle(1);
			} else if (this.selectedIndex === 2) {
				this.vectorColorIndex = -1;
				this.updateActiveVectorColorVisuals();
			} else if (this.selectedIndex >= 3 && this.selectedIndex <= 7) {
				const colorIdx = this.selectedIndex - 3;
				const colorHex = VEHICLE_COLORS[colorIdx].hex;
				if (!this.isColorLockedForVector(colorHex)) {
					this.vectorColorIndex = colorIdx;
					this.updateActiveVectorColorVisuals();
				}
			} else if (this.selectedIndex === 8) {
				this.confirmAddVector();
			} else if (this.selectedIndex === 9) {
				this.backToMain();
			}
		}
	}

	public update(keyInput: Keyboard): void {
		if (!this.active) return;

		// Menu navigation: Arrow keys ONLY
		if (keyInput.toggled(DIK_UP)) {
			this.navigateUp();
		} else if (keyInput.toggled(DIK_DOWN)) {
			this.navigateDown();
		} else if (keyInput.toggled(DIK_LEFT)) {
			if (this.leaveConfirmPopupOpen) {
				this.leaveConfirmPopupIndex = (this.leaveConfirmPopupIndex - 1 + 2) % 2;
				soundFX.menuMove();
				this.updateSelectionVisuals();
			} else if (this.viewMode === 'GRAPHICS_AUDIO') {
				if (this.selectedIndex === 0) {
					this.toggleBloom();
				} else if (this.selectedIndex === 1) {
					this.toggleReflections();
				} else if (this.selectedIndex === 2) {
					this.cycleMusicTrack(-1);
				} else if (this.selectedIndex === 3 || this.selectedIndex === 4) {
					this.adjustVolume(this.selectedIndex - 3, -1);
				} else if (this.selectedIndex === 5) {
					this.toggleEngineSound();
				}
			} else if (this.viewMode === 'OPTIONS' && this.selectedIndex !== 0) {
				if (this.selectedIndex === 1) {
					this.cycleVehicle(-1);
				} else if (this.selectedIndex === 2) {
					this.cyclePlayStyle(-1);
				} else {
					this.navigateUp();
				}
			} else if (this.viewMode === 'ADD_VECTOR' && this.selectedIndex !== 0) {
				if (this.selectedIndex === 1) {
					this.cycleVectorVehicle(-1);
				} else {
					this.navigateUp();
				}
			}
		} else if (keyInput.toggled(DIK_RIGHT)) {
			if (this.leaveConfirmPopupOpen) {
				this.leaveConfirmPopupIndex = (this.leaveConfirmPopupIndex + 1) % 2;
				soundFX.menuMove();
				this.updateSelectionVisuals();
			} else if (this.viewMode === 'GRAPHICS_AUDIO') {
				if (this.selectedIndex === 0) {
					this.toggleBloom();
				} else if (this.selectedIndex === 1) {
					this.toggleReflections();
				} else if (this.selectedIndex === 2) {
					this.cycleMusicTrack(1);
				} else if (this.selectedIndex === 3 || this.selectedIndex === 4) {
					this.adjustVolume(this.selectedIndex - 3, 1);
				} else if (this.selectedIndex === 5) {
					this.toggleEngineSound();
				}
			} else if (this.viewMode === 'OPTIONS' && this.selectedIndex !== 0) {
				if (this.selectedIndex === 1) {
					this.cycleVehicle(1);
				} else if (this.selectedIndex === 2) {
					this.cyclePlayStyle(1);
				} else {
					this.navigateDown();
				}
			} else if (this.viewMode === 'ADD_VECTOR' && this.selectedIndex !== 0) {
				if (this.selectedIndex === 1) {
					this.cycleVectorVehicle(1);
				} else {
					this.navigateDown();
				}
			}
		}

		// Selection: Enter or Space (also Gamepad A button)
		if (keyInput.toggled(DIK_RETURN) || keyInput.toggled(DIK_SPACE)) {
			this.selectCurrent();
		}
	}

	private updateSelectionVisuals(): void {
		if (this.enterGridPopupOpen) {
			for (let i = 0; i < ENTER_GRID_ITEM_COUNT; i++) {
				const el = document.getElementById(`eg-opt-${i}`);
				if (!el) continue;
				const cursor = el.querySelector('.neon-cursor');
				if (i === this.enterGridPopupIndex) {
					el.classList.add('selected');
					if (cursor) cursor.textContent = '▶ ';
				} else {
					el.classList.remove('selected');
					if (cursor) cursor.textContent = '   ';
				}
			}
			return;
		}
		if (this.leaveConfirmPopupOpen) {
			for (let i = 0; i < 2; i++) {
				const el = document.getElementById(`lc-opt-${i}`);
				if (!el) continue;
				const cursor = el.querySelector('.neon-cursor');
				if (i === this.leaveConfirmPopupIndex) {
					el.classList.add('selected');
					if (cursor) cursor.textContent = '▶ ';
				} else {
					el.classList.remove('selected');
					if (cursor) cursor.textContent = '   ';
				}
			}
			return;
		}
		for (let i = 0; i < this.optElements.length; i++) {
			const el = this.optElements[i];
			if (!el) continue;
			const cursor = el.querySelector('.neon-cursor');
			if (i === this.selectedIndex && !this.isItemDisabled(i)) {
				el.classList.add('selected');
				if (cursor) cursor.textContent = '▶ ';
			} else {
				el.classList.remove('selected');
				if (cursor) cursor.textContent = '   ';
			}
		}
	}

	private updateActiveColorVisuals(): void {
		for (let i = 0; i < 5; i++) {
			const el = document.getElementById(`color-opt-${i}`);
			if (!el) continue;
			const color = VEHICLE_COLORS[i];
			const isSelf = i === this.activeColorIndex;
			const isOther = this.isColorLockedByOther(color.hex);
			const lockerName = isSelf ? ((this.playerName && this.playerName.trim()) || 'PLAYER 1') : (isOther ? this.lockedColors[color.hex] : '');

			if (isSelf) {
				el.classList.add('active-color');
			} else {
				el.classList.remove('active-color');
			}

			if (isOther) {
				el.classList.add('color-locked');
			} else {
				el.classList.remove('color-locked');
			}

			const badgeEl = el.querySelector('.color-locked-badge') as HTMLElement | null;
			if (badgeEl) {
				badgeEl.textContent = lockerName || '';
				badgeEl.style.color = color.css;
				badgeEl.style.textShadow = `0 0 4px ${color.css}, 0 0 10px ${color.css}`;
			}
		}
	}

	private renderDOM(): void {
		if (!this.overlayElem) return;

		if (!this.active || (this.viewMode !== 'OPTIONS' && this.viewMode !== 'ADD_VECTOR')) {
			this.vehiclePreview?.unmount();
		}

		if (this.viewMode === 'MAIN') {
			const mainItems = this.getMainMenuItems();

			const itemsHtml = mainItems
				.map((item, idx) => {
					const dis = item.disabled;
					return `<li id="menu-opt-${idx}" class="neon-item ${dis ? 'disabled' : ''}"><span class="neon-cursor">   </span>${item.label}</li>`;
				})
				.join('');

			const confirmTitle = this.activeSessionMode === 'private' ? 'END SESSION?' : 'LEAVE SESSION?';
			const choicesHtml = edition.sessionChoices
				.map(
					(choice, idx) =>
						`<li id="eg-opt-${idx}" class="neon-item"><span class="neon-cursor">   </span>${choice.label}</li>`
				)
				.join('');
			const popupHtml = this.enterGridPopupOpen
				? `
					<div id="enter-grid-modal" class="modal-overlay">
						<div class="menu-card enter-grid-card">
							<h2 class="neon-section-title" style="font-size: 26px; margin-bottom: 14px;">ENTER GRID</h2>
							<ul class="menu-list">
								${choicesHtml}
								<li id="eg-opt-${edition.sessionChoices.length}" class="neon-item menu-back-item"><span class="neon-cursor">   </span>CANCEL</li>
							</ul>
						</div>
					</div>
				`
				: this.leaveConfirmPopupOpen
				? `
					<div id="leave-confirm-modal" class="modal-overlay">
						<div class="menu-card enter-grid-card">
							<h2 class="neon-section-title" style="font-size: 26px; margin-bottom: 14px;">${confirmTitle}</h2>
							<ul class="menu-list">
								<li id="lc-opt-0" class="neon-item"><span class="neon-cursor">   </span>CONFIRM</li>
								<li id="lc-opt-1" class="neon-item menu-back-item"><span class="neon-cursor">   </span>CANCEL</li>
							</ul>
						</div>
					</div>
				`
				: '';

			const escapedNotice = this.menuNotice
				? this.menuNotice
						.replace(/&/g, '&amp;')
						.replace(/</g, '&lt;')
						.replace(/>/g, '&gt;')
				: '';
			const noticeHtml = escapedNotice
				? `<div id="menu-notice" style="margin: -6px 0 14px; padding: 8px 14px; border-radius: 6px; border: 1px solid rgba(255, 90, 120, 0.55); background: rgba(255, 40, 80, 0.14); color: #ff9ab0; font-size: 13px; letter-spacing: 0.08em; text-transform: uppercase; text-align: center;">${escapedNotice}</div>`
				: '';

			this.overlayElem.innerHTML = `
				<div class="menu-card">
					<h1 class="neon-title">VECTOR.RUSH</h1>
					${noticeHtml}
					<ul class="menu-list">
						${itemsHtml}
					</ul>
				</div>
				${popupHtml}
			`;

			if (this.enterGridPopupOpen) {
				const egElements = this.overlayElem.querySelectorAll<HTMLElement>('#enter-grid-modal .neon-item');

				egElements.forEach((el, index) => {
					el.addEventListener('mouseenter', () => {
						if (this.mobileMode) return;
						if (this.enterGridPopupIndex !== index) soundFX.menuMove();
						this.enterGridPopupIndex = index;
						this.updateSelectionVisuals();
					});
					el.addEventListener('click', (ev) => {
						ev.stopPropagation();
						this.enterGridPopupIndex = index;
						this.selectCurrent();
					});
				});

				const modalBackdrop = this.overlayElem.querySelector('#enter-grid-modal') as HTMLElement | null;
				if (modalBackdrop) {
					modalBackdrop.addEventListener('click', (ev) => {
						if (ev.target === modalBackdrop) {
							this.closeEnterGridPopup();
						}
					});
				}
				this.updateSelectionVisuals();
			} else if (this.leaveConfirmPopupOpen) {
				const lcElements = [
					this.overlayElem.querySelector('#lc-opt-0') as HTMLElement,
					this.overlayElem.querySelector('#lc-opt-1') as HTMLElement
				].filter(Boolean);

				lcElements.forEach((el, index) => {
					el.addEventListener('mouseenter', () => {
						if (this.mobileMode) return;
						if (this.leaveConfirmPopupIndex !== index) soundFX.menuMove();
						this.leaveConfirmPopupIndex = index;
						this.updateSelectionVisuals();
					});
					el.addEventListener('click', (ev) => {
						ev.stopPropagation();
						this.leaveConfirmPopupIndex = index;
						this.selectCurrent();
					});
				});

				const modalBackdrop = this.overlayElem.querySelector('#leave-confirm-modal') as HTMLElement | null;
				if (modalBackdrop) {
					modalBackdrop.addEventListener('click', (ev) => {
						if (ev.target === modalBackdrop) {
							this.closeLeaveConfirmPopup();
						}
					});
				}
				this.updateSelectionVisuals();
			} else {
				this.optElements = mainItems
					.map((_, idx) => this.overlayElem!.querySelector(`#menu-opt-${idx}`) as HTMLElement)
					.filter(Boolean);

				this.optElements.forEach((el, index) => {
					el.addEventListener('mouseenter', () => {
						if (this.mobileMode || this.isItemDisabled(index)) return;
						if (this.selectedIndex !== index) soundFX.menuMove();
						this.selectedIndex = index;
						this.updateSelectionVisuals();
					});
					el.addEventListener('click', () => {
						if (this.isItemDisabled(index)) return;
						this.selectedIndex = index;
						this.selectCurrent();
					});
				});
			}
		} else if (this.viewMode === 'GRAPHICS_AUDIO') {
			const bloomOn = isBloomEnabled();
			const reflectionsOn = isReflectionsEnabled();
			const engineSoundOn = this.isEngineSoundEnabled();

			this.overlayElem.innerHTML = `
				<div class="menu-card graphics-audio-card">
					<button id="ga-item-6" type="button" class="menu-back-arrow" aria-label="Back">${MENU_BACK_ARROW_SVG}</button>
					<h2 class="neon-section-title">GRAPHICS</h2>
					<ul class="menu-list ga-graphics-list">
						<li id="ga-item-0" class="neon-item option-row-item">
							<span class="neon-cursor">   </span>
							<span class="opt-label">BLOOM:</span>
							<span class="vol-arrow" data-field="bloom" data-dir="-1">&#9664;</span>
							<span id="ga-bloom-value" class="opt-value ${bloomOn ? 'toggle-on' : 'toggle-off'}">${bloomOn ? 'ON' : 'OFF'}</span>
							<span class="vol-arrow" data-field="bloom" data-dir="1">&#9654;</span>
						</li>
						<li id="ga-item-1" class="neon-item option-row-item">
							<span class="neon-cursor">   </span>
							<span class="opt-label">REFLECTIONS:</span>
							<span class="vol-arrow" data-field="reflections" data-dir="-1">&#9664;</span>
							<span id="ga-reflections-value" class="opt-value ${reflectionsOn ? 'toggle-on' : 'toggle-off'}">${reflectionsOn ? 'ON' : 'OFF'}</span>
							<span class="vol-arrow" data-field="reflections" data-dir="1">&#9654;</span>
						</li>
					</ul>
					<h2 class="neon-section-title audio-section-title">AUDIO</h2>
					<ul class="menu-list ga-audio-list">
						<li id="ga-item-2" class="neon-item option-row-item">
							<span class="neon-cursor">   </span>
							<span class="opt-label">MUSIC TRACK:</span>
							<span class="vol-arrow" data-field="music-track" data-dir="-1">&#9664;</span>
							<span id="ga-track-value" class="opt-value toggle-on">${this.getMusicTrackName().toUpperCase()}</span>
							<span class="vol-arrow" data-field="music-track" data-dir="1">&#9654;</span>
						</li>
						<li id="ga-item-3" class="neon-item option-row-item">
							<span class="neon-cursor">   </span>
							<span class="opt-label">MUSIC VOL:</span>
							<span class="vol-arrow" data-channel="0" data-dir="-1">&#9664;</span>
							<span id="audio-music-value" class="opt-value vol-value">${this.volumeBarHtml(this.musicStep)}</span>
							<span class="vol-arrow" data-channel="0" data-dir="1">&#9654;</span>
						</li>
						<li id="ga-item-4" class="neon-item option-row-item">
							<span class="neon-cursor">   </span>
							<span class="opt-label">SOUND FX:</span>
							<span class="vol-arrow" data-channel="1" data-dir="-1">&#9664;</span>
							<span id="audio-sfx-value" class="opt-value vol-value">${this.volumeBarHtml(this.sfxStep)}</span>
							<span class="vol-arrow" data-channel="1" data-dir="1">&#9654;</span>
						</li>
						<li id="ga-item-5" class="neon-item option-row-item">
							<span class="neon-cursor">   </span>
							<span class="opt-label">ENGINE SOUND:</span>
							<span class="vol-arrow" data-field="engine-sound" data-dir="-1">&#9664;</span>
							<span id="ga-engine-sound-value" class="opt-value ${engineSoundOn ? 'toggle-on' : 'toggle-off'}">${engineSoundOn ? 'ON' : 'OFF'}</span>
							<span class="vol-arrow" data-field="engine-sound" data-dir="1">&#9654;</span>
						</li>
					</ul>
				</div>
			`;

			this.optElements = [
				this.overlayElem.querySelector('#ga-item-0') as HTMLElement,
				this.overlayElem.querySelector('#ga-item-1') as HTMLElement,
				this.overlayElem.querySelector('#ga-item-2') as HTMLElement,
				this.overlayElem.querySelector('#ga-item-3') as HTMLElement,
				this.overlayElem.querySelector('#ga-item-4') as HTMLElement,
				this.overlayElem.querySelector('#ga-item-5') as HTMLElement,
				this.overlayElem.querySelector('#ga-item-6') as HTMLElement
			].filter(Boolean);

			this.optElements.forEach((el, i) => {
				el.addEventListener('mouseenter', () => {
					if (this.mobileMode) return;
					if (this.selectedIndex !== i) soundFX.menuMove();
					this.selectedIndex = i;
					this.updateSelectionVisuals();
				});
				el.addEventListener('click', (ev) => {
					this.selectedIndex = i;
					this.updateSelectionVisuals();
					const target = ev.target as HTMLElement | null;
					const arrow = target ? (target.closest('.vol-arrow') as HTMLElement | null) : null;
					if (arrow) {
						if (arrow.dataset.field === 'bloom') {
							this.toggleBloom();
						} else if (arrow.dataset.field === 'reflections') {
							this.toggleReflections();
						} else if (arrow.dataset.field === 'music-track') {
							this.cycleMusicTrack(Number(arrow.dataset.dir));
						} else if (arrow.dataset.field === 'engine-sound') {
							this.toggleEngineSound();
						} else if (arrow.dataset.channel !== undefined) {
							this.adjustVolume(Number(arrow.dataset.channel), Number(arrow.dataset.dir));
						}
					} else {
						this.selectCurrent();
					}
				});
			});
		} else if (this.viewMode === 'LEADERBOARD') {
			// LEADERBOARD submenu view
			const ownTag = getPlayerTag(getOrCreateClientId());
			let rowsHtml = '';
			if (!this.leaderboardData || this.leaderboardData.length === 0) {
				rowsHtml = `<div class="lb-empty">NO HIGH SCORES RECORDED YET</div>`;
			} else {
				this.leaderboardData.forEach((entry) => {
					const dateStr = entry.timestamp ? new Date(entry.timestamp).toISOString().slice(5, 10) : '--';
					const isSelf = Boolean(entry.playerTag && entry.playerTag === ownTag);
					const nameClass = isSelf ? 'lb-col-name lb-name-self' : 'lb-col-name lb-name-other';
					const isGuardian = Boolean(entry.playStyle === 'guardian' || (entry.name && entry.name.includes('[GUARDIAN]')));
					const isAutoJump = Boolean(entry.playStyle === 'autojump' || (entry.name && entry.name.includes('[AUTO JUMP]')));
					const cleanName = (entry.name || 'ANONYMOUS').replace(/\s*\[(GUARDIAN|AUTO JUMP)\]/gi, '').trim();
					const modeLabel = isGuardian ? 'GUARDIAN' : isAutoJump ? 'AUTO JUMP' : 'MANUAL';
					const modeClass = isGuardian ? 'lb-col-mode lb-mode-guardian' : isAutoJump ? 'lb-col-mode lb-mode-autojump' : 'lb-col-mode lb-mode-manual';
					rowsHtml += `
						<div class="lb-row lb-item">
							<span class="${nameClass}">${cleanName}</span>
							<span class="${modeClass}">${modeLabel}</span>
							<span class="lb-col-score">${entry.score.toLocaleString()}</span>
							<span class="lb-col-date">${dateStr}</span>
						</div>
					`;
				});
			}

			const leaderboardTitle =
				this.activeSessionMode === 'private'
					? edition.text.sessionLeaderboard
					: 'ALL-TIME LEADERBOARD';
			this.overlayElem.innerHTML = `
				<div class="menu-card leaderboard-card">
					<button id="lb-back-item" type="button" class="menu-back-arrow selected" aria-label="Back">${MENU_BACK_ARROW_SVG}</button>
					<h1 class="neon-title">${leaderboardTitle}</h1>
					<div class="leaderboard-table">
						<div class="lb-row lb-header">
							<span class="lb-col-name">PILOT</span>
							<span class="lb-col-mode">MODE</span>
							<span class="lb-col-score">SCORE</span>
							<span class="lb-col-date">DATE</span>
						</div>
						${rowsHtml}
					</div>
				</div>
			`;

			this.optElements = [
				this.overlayElem.querySelector('#lb-back-item') as HTMLElement
			].filter(Boolean);

			this.optElements.forEach((el) => {
				el.addEventListener('click', () => {
					this.backToMain();
				});
			});
		} else if (this.viewMode === 'CONTROLS') {
			const isGamepad = this.activeInputMode === 'gamepad';
			const deviceLabel = isGamepad ? 'GAMEPAD' : 'KEYBOARD';
			const diagramHtml = isGamepad
				? renderGamepadControlsSvg()
				: renderKeyboardControlsSvg(edition.hasChat);
			const tipText = isGamepad
				? 'In Overhead view, Left Stick or D-Pad steers directly. Left / Right switches player while spectating.'
				: 'In Overhead view, Arrow keys steer directly. Left / Right switches player while spectating.';

			this.overlayElem.innerHTML = `
				<div class="menu-card controls-card controls-graphic-card" data-input-mode="${this.activeInputMode}">
					<button id="ctrl-back-item" type="button" class="menu-back-arrow selected" aria-label="Back">${MENU_BACK_ARROW_SVG}</button>
					<div class="controls-header-bar">
						<h1 class="neon-title">CONTROLS</h1>
						<span id="controls-device-badge" class="controls-device-badge">${deviceLabel}</span>
					</div>
					<div class="controls-stage">
						${diagramHtml}
					</div>
					<div class="controls-footer-tip">${tipText}</div>
				</div>
			`;

			this.optElements = [
				this.overlayElem.querySelector('#ctrl-back-item') as HTMLElement
			].filter(Boolean);

			this.optElements.forEach((el) => {
				el.addEventListener('mouseenter', () => {
					if (this.selectedIndex !== 0) soundFX.menuMove();
					this.selectedIndex = 0;
					this.updateSelectionVisuals();
				});
				el.addEventListener('click', () => {
					this.backToMain();
				});
			});
		} else if (this.viewMode === 'OPTIONS') {
			// OPTIONS view (overhauled showcase layout with embedded live 3D vehicle preview)
			const activeVehicle = this.getActiveVehicle();
			const activeSpeed = this.getActiveSpeed();
			const activeColor = VEHICLE_COLORS[this.activeColorIndex] || VEHICLE_COLORS[0];

			const fieldsHtml = `
				<li id="opt-item-0" class="neon-item option-row-item">
					<span class="neon-cursor">   </span>
					<span class="opt-label">NAME:</span>
					<input id="player-name-input" class="neon-text-input" type="text" maxlength="16" value="${this.playerName}" autocomplete="off" spellcheck="false" />
				</li>
				<li id="opt-item-1" class="neon-item option-row-item vehicle-speed-row" data-speed-tier="${activeSpeed}">
					<div class="vehicle-row-top">
						<span class="neon-cursor">   </span>
						<span class="opt-label">VEHICLE:</span>
						<span class="opt-value" id="opt-vehicle-val"><span class="vol-arrow" data-opt-field="vehicle" data-dir="-1">&#9664;</span> <span id="opt-vehicle-text">${this.getVehicleDisplayName(activeVehicle)}</span> <span class="vol-arrow" data-opt-field="vehicle" data-dir="1">&#9654;</span></span>
					</div>
					<div class="vehicle-speed-subrow">
						<span class="opt-sublabel">SPEED:</span>
						<span class="opt-value speed-value-wrap" id="opt-speed-val">
							<span id="opt-speed-graphic" class="speed-graphic" aria-hidden="true">${this.renderSpeedGraphicHtml(activeSpeed)}</span>
							<span id="opt-speed-text" class="speed-text">${this.getSpeedDisplayName(activeSpeed)}</span>
						</span>
					</div>
				</li>
				<li id="opt-item-2" class="neon-item option-row-item playstyle-row">
					<div class="playstyle-row-top">
						<span class="neon-cursor">   </span>
						<span class="opt-label">PLAY STYLE:</span>
						<span class="opt-value" id="opt-playstyle-val"><span class="vol-arrow" data-opt-field="playstyle" data-dir="-1">&#9664;</span> <span id="opt-playstyle-text">${this.activePlayStyle}</span> <span class="vol-arrow" data-opt-field="playstyle" data-dir="1">&#9654;</span></span>
					</div>
					<div id="opt-playstyle-desc" class="playstyle-desc">${this.getPlayStyleDescription(this.activePlayStyle)}</div>
				</li>
			`;

			let colorTilesHtml = '';
			VEHICLE_COLORS.forEach((color, i) => {
				const isSelf = i === this.activeColorIndex;
				const isOther = this.isColorLockedByOther(color.hex);
				const lockerName = isSelf ? ((this.playerName && this.playerName.trim()) || 'PLAYER 1') : (isOther ? this.lockedColors[color.hex] : '');
				const optIdx = 3 + i;
				colorTilesHtml += `
					<li id="color-opt-${i}" data-opt-index="${optIdx}" class="neon-item color-item color-tile ${isSelf ? 'active-color' : ''} ${isOther ? 'color-locked' : ''}" style="--swatch-color: ${color.css};">
						<span class="color-swatch" style="background-color: ${color.css}; box-shadow: 0 0 18px ${color.css};">
							<span class="color-check">&#10003;</span>
						</span>
						<span class="color-name">${color.name}</span>
						<span class="color-locked-badge" style="color: ${color.css}; text-shadow: 0 0 4px ${color.css}, 0 0 10px ${color.css};">${lockerName || ''}</span>
					</li>
				`;
			});

			this.overlayElem.innerHTML = `
				<div class="menu-card options-card options-showcase-card" style="--preview-accent: ${activeColor.css};">
					<button id="opt-item-8" type="button" class="menu-back-arrow" aria-label="Back">${MENU_BACK_ARROW_SVG}</button>
					<h1 class="neon-title">OPTIONS</h1>
					<div class="options-layout">
						<div class="options-preview-panel">
							<div class="options-preview-header">
								<span class="options-preview-kicker">VEHICLE PREVIEW</span>
								<span id="opt-preview-name" class="options-preview-name">${this.getVehicleDisplayName(activeVehicle).toUpperCase()}</span>
							</div>
							<div id="options-vehicle-stage" class="options-vehicle-stage"></div>
							<div class="options-preview-footer">
								<span class="options-preview-hint">${this.mobileMode ? 'SWIPE TO ROTATE' : 'DRAG TO ROTATE'}</span>
								<span class="options-preview-color-pill">
									<span class="preview-color-dot"></span>
									<span id="opt-preview-color-name">${activeColor.name}</span>
								</span>
							</div>
						</div>
						<div class="options-controls-panel">
							<ul class="menu-list options-fields-list">
								${fieldsHtml}
							</ul>
							<div class="options-color-section">
								<div class="options-section-label">COLOR</div>
								<ul class="menu-list options-color-grid">
									${colorTilesHtml}
								</ul>
							</div>
						</div>
					</div>
				</div>
			`;

			const stageEl = this.overlayElem.querySelector('#options-vehicle-stage') as HTMLElement | null;
			if (stageEl && this.active) {
				if (!this.vehiclePreview) {
					this.vehiclePreview = new VehiclePreview();
				}
				this.vehiclePreview.mount(stageEl, activeVehicle, activeColor.hex);
			}

			this.optElements = [
				this.overlayElem.querySelector('#opt-item-0') as HTMLElement,
				this.overlayElem.querySelector('#opt-item-1') as HTMLElement,
				this.overlayElem.querySelector('#opt-item-2') as HTMLElement,
				this.overlayElem.querySelector('#color-opt-0') as HTMLElement,
				this.overlayElem.querySelector('#color-opt-1') as HTMLElement,
				this.overlayElem.querySelector('#color-opt-2') as HTMLElement,
				this.overlayElem.querySelector('#color-opt-3') as HTMLElement,
				this.overlayElem.querySelector('#color-opt-4') as HTMLElement,
				this.overlayElem.querySelector('#opt-item-8') as HTMLElement
			].filter(Boolean);

			this.optElements.forEach((el, i) => {
				el.addEventListener('mouseenter', () => {
					if (this.mobileMode) return;
					if (this.selectedIndex !== i) soundFX.menuMove();
					this.selectedIndex = i;
					this.updateSelectionVisuals();
				});
				el.addEventListener('click', (ev) => {
					this.selectedIndex = i;
					this.updateSelectionVisuals();
					const target = ev.target as HTMLElement | null;
					if (target?.id === 'player-name-input') {
						return;
					}
					const arrow = target ? (target.closest('.vol-arrow') as HTMLElement | null) : null;
					if (arrow && arrow.dataset.optField) {
						const dir = Number(arrow.dataset.dir) || 1;
						if (arrow.dataset.optField === 'vehicle') {
							this.cycleVehicle(dir);
						} else if (arrow.dataset.optField === 'playstyle') {
							this.cyclePlayStyle(dir);
						}
						return;
					}
					this.selectCurrent();
				});
			});

			const nameInput = this.overlayElem.querySelector('#player-name-input') as HTMLInputElement | null;
			if (nameInput) {
				nameInput.addEventListener('input', () => {
					const cleaned = nameInput.value.replace(/[^\w\s\-_.]/g, '').slice(0, 16).toUpperCase();
					if (nameInput.value !== cleaned) {
						nameInput.value = cleaned;
					}
				});
				nameInput.addEventListener('blur', () => {
					this.commitNameInputIfPresent(false);
				});
				nameInput.addEventListener('keydown', (e: KeyboardEvent) => {
					if (e.key === 'Enter') {
						e.preventDefault();
						e.stopPropagation();
						this.setPlayerName(nameInput.value, true);
						nameInput.blur();
						if (this.canvas) this.canvas.focus();
					} else if (e.key === 'Escape') {
						e.preventDefault();
						e.stopPropagation();
						nameInput.value = this.playerName;
						nameInput.blur();
						if (this.canvas) this.canvas.focus();
					} else if (e.key === 'ArrowDown') {
						e.preventDefault();
						e.stopPropagation();
						this.navigateDown();
						if (this.canvas) this.canvas.focus();
					} else if (e.key === 'ArrowUp') {
						e.preventDefault();
						e.stopPropagation();
						this.navigateUp();
						if (this.canvas) this.canvas.focus();
					}
				});
			}
		} else if (this.viewMode === 'ADD_VECTOR') {
			this.vectorName = this.getNextCpuName();
			const activeVectorVehicle = VECTOR_VEHICLE_OPTIONS[this.vectorVehicleIndex] || DEFAULT_VEHICLE;
			const activeVectorSpeed = getVehicleSpeedTier(activeVectorVehicle);
			const previewColor = this.getVectorPreviewColor();

			const fieldsHtml = `
				<li id="vector-opt-item-0" class="neon-item option-row-item disabled vector-readonly-row">
					<span class="neon-cursor">   </span>
					<span class="opt-label">NAME:</span>
					<span class="opt-value vector-name-value" id="vector-name-val">${this.vectorName}</span>
				</li>
				<li id="vector-opt-item-1" class="neon-item option-row-item vehicle-speed-row" data-speed-tier="${activeVectorSpeed}">
					<div class="vehicle-row-top">
						<span class="neon-cursor">   </span>
						<span class="opt-label">VEHICLE:</span>
						<span class="opt-value" id="vector-opt-vehicle-val"><span class="vol-arrow" data-veh-dir="-1">&#9664;</span> <span id="vector-vehicle-text">${this.getVectorVehicleDisplayName(activeVectorVehicle)}</span> <span class="vol-arrow" data-veh-dir="1">&#9654;</span></span>
					</div>
					<div class="vehicle-speed-subrow">
						<span class="opt-sublabel">SPEED:</span>
						<span class="opt-value speed-value-wrap" id="vector-opt-speed-val">
							<span id="vector-speed-graphic" class="speed-graphic" aria-hidden="true">${this.renderSpeedGraphicHtml(activeVectorSpeed)}</span>
							<span id="vector-speed-text" class="speed-text">${this.getSpeedDisplayName(activeVectorSpeed)}</span>
						</span>
					</div>
				</li>
			`;

			let colorTilesHtml = `
				<li id="vector-color-opt-auto" data-opt-index="2" class="neon-item color-item color-tile ${this.vectorColorIndex === -1 ? 'active-color' : ''}" style="--swatch-color: #00e5ff;">
					<span class="color-swatch vector-auto-swatch">
						<span class="color-check">&#10003;</span>
					</span>
					<span class="color-name">AUTO</span>
					<span class="color-locked-badge"></span>
				</li>
			`;

			VEHICLE_COLORS.forEach((color, i) => {
				const isActive = this.vectorColorIndex === i;
				const lockedBy = this.getColorLockerForVector(color.hex);
				const isLocked = Boolean(lockedBy);
				const optIdx = 3 + i;
				colorTilesHtml += `
					<li id="vector-color-opt-${i}" data-opt-index="${optIdx}" class="neon-item color-item color-tile ${isActive ? 'active-color' : ''} ${isLocked ? 'color-locked disabled' : ''}" style="--swatch-color: ${color.css};">
						<span class="color-swatch" style="background-color: ${color.css}; box-shadow: 0 0 18px ${color.css};">
							<span class="color-check">&#10003;</span>
						</span>
						<span class="color-name">${color.name}</span>
						<span class="color-locked-badge" style="color: ${color.css}; text-shadow: 0 0 4px ${color.css}, 0 0 10px ${color.css};">${lockedBy || ''}</span>
					</li>
				`;
			});

			this.overlayElem.innerHTML = `
				<div class="menu-card options-card options-showcase-card add-vector-card add-vector-showcase-card" style="--preview-accent: ${previewColor.css};">
					<button id="vector-btn-cancel" type="button" class="menu-back-arrow" aria-label="Back">${MENU_BACK_ARROW_SVG}</button>
					<h1 class="neon-title">ADD CPU</h1>
					<div class="options-layout">
						<div class="options-preview-panel">
							<div class="options-preview-header">
								<span class="options-preview-kicker">CPU PREVIEW</span>
								<span id="vector-preview-name" class="options-preview-name">${this.getVectorVehicleDisplayName(activeVectorVehicle).toUpperCase()}</span>
							</div>
							<div id="vector-vehicle-stage" class="options-vehicle-stage"></div>
							<div class="options-preview-footer">
								<span class="options-preview-hint">${this.mobileMode ? 'SWIPE TO ROTATE' : 'DRAG TO ROTATE'}</span>
								<span class="options-preview-color-pill">
									<span id="vector-preview-color-dot" class="preview-color-dot${previewColor.isAuto ? ' is-auto' : ''}"></span>
									<span id="vector-preview-color-name">${previewColor.label}</span>
								</span>
							</div>
						</div>
						<div class="options-controls-panel">
							<ul class="menu-list options-fields-list">
								${fieldsHtml}
							</ul>
							<div class="options-color-section">
								<div class="options-section-label">COLOR</div>
								<ul class="menu-list options-color-grid vector-color-grid">
									${colorTilesHtml}
								</ul>
							</div>
							<ul class="menu-list vector-action-list">
								<li id="vector-btn-add" class="neon-item vector-add-btn">
									<span class="neon-cursor">   </span>ADD CPU
								</li>
							</ul>
						</div>
					</div>
				</div>
			`;

			const stageEl = this.overlayElem.querySelector('#vector-vehicle-stage') as HTMLElement | null;
			if (stageEl && this.active) {
				if (!this.vehiclePreview) {
					this.vehiclePreview = new VehiclePreview();
				}
				this.vehiclePreview.mount(stageEl, activeVectorVehicle, previewColor.hex);
			}

			this.optElements = [
				this.overlayElem.querySelector('#vector-opt-item-0') as HTMLElement,
				this.overlayElem.querySelector('#vector-opt-item-1') as HTMLElement,
				this.overlayElem.querySelector('#vector-color-opt-auto') as HTMLElement,
				this.overlayElem.querySelector('#vector-color-opt-0') as HTMLElement,
				this.overlayElem.querySelector('#vector-color-opt-1') as HTMLElement,
				this.overlayElem.querySelector('#vector-color-opt-2') as HTMLElement,
				this.overlayElem.querySelector('#vector-color-opt-3') as HTMLElement,
				this.overlayElem.querySelector('#vector-color-opt-4') as HTMLElement,
				this.overlayElem.querySelector('#vector-btn-add') as HTMLElement,
				this.overlayElem.querySelector('#vector-btn-cancel') as HTMLElement
			].filter(Boolean);

			this.optElements.forEach((el, i) => {
				el.addEventListener('mouseenter', () => {
					if (this.mobileMode || this.isItemDisabled(i)) return;
					if (this.selectedIndex !== i) soundFX.menuMove();
					this.selectedIndex = i;
					this.updateSelectionVisuals();
				});
				el.addEventListener('click', (ev) => {
					if (this.isItemDisabled(i)) return;
					this.selectedIndex = i;
					this.updateSelectionVisuals();
					const target = ev.target as HTMLElement | null;
					const arrow = target ? (target.closest('.vol-arrow') as HTMLElement | null) : null;
					if (arrow) {
						if (arrow.dataset.vehDir) {
							this.cycleVectorVehicle(Number(arrow.dataset.vehDir));
						}
					} else {
						this.selectCurrent();
					}
				});
			});
		}

		this.updateSelectionVisuals();
	}
}
