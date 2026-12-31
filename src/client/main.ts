/***********************************************************************************
Description: vector.rush 3D WebGL client using Three.js.
***********************************************************************************/

import {
	AmbientLight,
	Clock,
	DirectionalLight,
	MathUtils,
	Quaternion,
	Scene,
	Vector3
} from 'three';
import { preloadAllGameAssets, loadSkybox, hideLoadingIndicator } from './assetLoader.js';
import { clearToasts, initToast, showToast, toastManager } from './toast.js';
import { fpsCounter, initFpsCounter, setFpsText, updateFps, toggleFps } from './fpsCounter.js';
import { initBackgroundMusic } from './music.js';
import { soundFX } from './soundFX.js';
import { setSceneSkybox } from './farFog.js';
import {
	DIK_COMMA,
	DIK_DOWN,
	DIK_ESCAPE,
	DIK_F,
	DIK_F4,
	DIK_F11,
	DIK_GAMEPAD_LT,
	DIK_GAMEPAD_RT,
	DIK_LALT,
	DIK_LEFT,
	DIK_LSHIFT,
	DIK_PERIOD,
	DIK_RALT,
	DIK_RETURN,
	DIK_RIGHT,
	DIK_RSHIFT,
	DIK_S,
	DIK_SLASH,
	DIK_SPACE,
	DIK_TOUCH_STRAFE_LEFT,
	DIK_TOUCH_STRAFE_RIGHT,
	DIK_UP,
	Keyboard
} from './input.js';
import {
	MobileControlsController,
	initMobileSupport,
	toggleMobileLandscapeFullscreen
} from './mobileSupport.js';
import { consumePointerGesture, installGestureGuard } from './gestureGuard.js';
import { GameMenu, type SessionMode } from './gameMenu.js';
import {
	ChatHUD,
	CompassHUD,
	DerezHUD,
	DrivingControlsHUD,
	MinigameHUD,
	SessionSummaryHUD,
	SpectateHUD,
	TopRightActionHUD,
	type OpponentCompassInfo
} from './hudOverlay.js';
import { edition } from './edition.js';
import { MultiplayerClient, ServerTickClock } from './networkClient.js';
import {
	ALL_SQUARES_POWERED_MASK,
	CINEMATIC_LOWERING_DURATION,
	CINEMATIC_LOWERING_FLY_IN_DURATION,
	CINEMATIC_RESTORE_CHARGES_DURATION,
	CINEMATIC_RESTORE_CHARGES_FLY_IN,
	CINEMATIC_RESTORE_REACTOR_DURATION,
	CINEMATIC_RESTORE_REACTOR_FLY_IN,
	CITY_RESTORE_DURATION,
	FLOOR_TRAIL_LENGTH,
	GRID_SQUARES,
	MAX_TRAIL_LENGTH,
	MINIGAME_ROUND_COUNT,
	PERIMETER_MINIGAMES,
	POWER_COLLECTORS,
	POWER_COLLECTOR_IMPACT_Y,
	SESSION_SUMMARY_DURATION,
	SPIRES_PER_MINIGAME,
	SQUARE_POWERUP_DURATION,
	WORM_OUTRO_RESTORE_DURATION_SEC,
	type SwitchKeyState,
	createEmptySwitchKeys,
	getVehicleSpeedTier,
	isCinematicPhase,
	isMinigamePhase,
	isSwitchPhase,
	GRID_SPACING,
	gridToWorld,
	isWormPhase
} from '../shared/gridDefs.js';
import {
	COLLISION_REASONS,
	INTERP_DELAY_TICKS,
	MINIGAME_FLAG_FADING_OUT,
	MINIGAME_FLAG_RACE_STARTED,
	MINIGAME_NO_RISING_SQUARE,
	MINIGAME_RISING_SQ_SHIFT,
	type MinigameSpireState,
	REACTOR_PHASE,
	STATE_TICK_EVENT_BYTES,
	STATE_TICK_HEADER_BYTES,
	STATE_TICK_PLAYER_BYTES,
	TICK_DT,
	TICK_RATE_HZ,
	createEmptyMinigameSpires,
	decodeSignedDir,
	isValidPlayerName,
	readMinigameSpiresFromView,
	readSwitchKeysFromView
} from '../shared/protocol.js';
import {
	exitApp,
	getAspect,
	getCylindricalRenderStats,
	getRenderer,
	initRenderer,
	isBloomEnabled,
	loadPersistedBloomSetting,
	processEvents,
	renderScene,
	savePersistedBloomSetting,
	saveScreenshot,
	setCylindricalRenderConfig,
	setCylindricalRenderEnabled,
	setBloom,
	setReactorRadialDistortion,
	setReflections,
	isReflectionsEnabled,
	setOnReflectionsChange,
	toggleFullscreen,
	triggerForcefieldPassThroughEffect,
	updateForcefieldPassThroughEffect,
	isKeyboardLockActive
} from './renderer.js';
import {
	CAMERA_MODE,
	CameraManager,
	type MinigameDroneTarget,
	type SeekerCameraPose,
	getCameraModeName
} from './cameras.js';
import { Intro } from './intro.js';
import { CARDINAL_DIR, VEHICLE_STATE, Vehicle } from './vehicle.js';
import { NeonCity, type GreeneryWakeSource } from './neonCity.js';
import { FloorObjectiveArrow } from './floorObjectiveArrow.js';
import { CreatureShow } from './creatures/creatureShow.js';
import { SeekerFlock } from './seekerFlock.js';

export enum APP_STATE {
	INTRO_ANIMATING = 0,
	INTRO_IDLE = 1,
	IN_GAME = 2
}

interface RemotePlayerEntry {
	playerId: number;
	name: string;
	color: number;
	vehicle: string;
	state: VEHICLE_STATE;
	vehicleObj: Vehicle;
	score: number;
	isBot?: boolean;
}

const gameName = 'vector.rush';
const gameWidth = 1024;
const gameHeight = 768;

export const keyInput = new Keyboard();
const clock = new Clock();

let localVehicle: Vehicle | null = null;
const vehicleCamera = new CameraManager(gameWidth / gameHeight);
let intro: Intro | null = null;
let gameInBackground = false;
let syncMenuStateFn: (() => void) | null = null;

function pauseGame(active: boolean): void {
	gameInBackground = !active;
	keyInput.syncAcquire(gameInBackground);
	if (syncMenuStateFn) {
		syncMenuStateFn();
	}
}

function handleResize(w: number, h: number, aspect: number): void {
	intro?.handleResize(aspect);
	vehicleCamera.setAspect(aspect);
}

export async function main(): Promise<number> {
	// Detect mobile/tablet host early so renderer and CSS initialize in full-viewport mode
	const mobileDevice = initMobileSupport();

	// Initialize renderer
	initRenderer({
		canvasId: 'game-canvas',
		width: gameWidth,
		height: gameHeight,
		onActivate: pauseGame,
		onResize: handleResize
	});

	initToast('game-canvas');
	initFpsCounter('game-canvas');
	initBackgroundMusic();
	soundFX.init();

	if (!keyInput.init()) {
		console.error('Failed to initialize keyboard input.');
		return -1;
	}
	keyInput.setFullscreenRequestCallback(() => {
		void toggleFullscreen();
	});

	// Preload all assets
	await preloadAllGameAssets();

	// Initialize main game scene
	const scene = new Scene();
	const skyboxTexture = await loadSkybox('purple-nebula');
	setSceneSkybox(scene, skyboxTexture);
	scene.environment = isReflectionsEnabled() ? skyboxTexture : null;

	const dirLight = new DirectionalLight(0xffffff, 1.5);
	dirLight.position.set(-45, 45, 0);
	scene.add(dirLight);

	const ambLight = new AmbientLight(0xffffff, 0.45);
	scene.add(ambLight);

	const neonCity = new NeonCity();
	neonCity.init(scene);
	setCylindricalRenderConfig({
		halfExtentZ: neonCity.getHalfSize(),
		reflectionReachZ: 750.0,
		scene,
		onPrepareReflection: (renderer, renderSceneTarget, camera, reflGhostShiftsZ) => {
			neonCity.renderCylindricalReflection(renderer, renderSceneTarget, camera, reflGhostShiftsZ);
		},
		onEndReflection: () => {
			neonCity.endCylindricalReflection();
		}
	});
	setCylindricalRenderEnabled(true);
	neonCity.setCityPickupsVisible(false);
	neonCity.setReflections(isReflectionsEnabled());

	setOnReflectionsChange((enabled: boolean) => {
		scene.environment = enabled ? skyboxTexture : null;
		neonCity.setReflections(enabled);
		intro?.setReflections(enabled);
	});
	if (typeof window !== 'undefined') {
		(window as any).__neonCity = neonCity;
		(window as any).__lightGrid = neonCity;
		(window as any).__getCylindricalRenderStats = getCylindricalRenderStats;
	}

	installGestureGuard();

	const gameMenu = new GameMenu();
	gameMenu.setMobileMode(mobileDevice);
	gameMenu.setExternalInputAvailable(keyInput.hasExternalInputDevice());
	gameMenu.setActiveInputMode(keyInput.getActivePromptMode(mobileDevice));
	keyInput.setInputDeviceChangeCallback(({ hardwareKeyboard, gamepad }) => {
		gameMenu.setExternalInputAvailable(hardwareKeyboard || gamepad);
		gameMenu.setActiveInputMode(keyInput.getActivePromptMode(mobileDevice));
	});
	gameMenu.init('game-canvas', 'game-menu-overlay');

	const compassHud = new CompassHUD();
	compassHud.init('canvas-container');

	const floorObjectiveArrow = new FloorObjectiveArrow();
	scene.add(floorObjectiveArrow.mesh);

	const getRider = (playerId: number): Vehicle | null =>
		playerId === netClient.getLocalPlayerId() && !isSpectating
			? localVehicle
			: (remotePlayers.get(playerId)?.vehicleObj ?? null);
	const seekerFlock = new SeekerFlock(scene, getRider);
	const creatureShow = new CreatureShow(scene, getRider);

	const minigameHud = new MinigameHUD();
	minigameHud.init('game-canvas');
	minigameHud.onCountdownTick = (urgent: boolean) => {
		soundFX.minigameCountdownTick(urgent);
	};
	minigameHud.onLaunchGo = () => {
		soundFX.minigameLaunchGo();
	};

	const sessionSummaryHud = new SessionSummaryHUD({
		onAcknowledge: () => {
			if (appState !== APP_STATE.IN_GAME || isLeavingMatch) return;
			if (currentReactorPhase !== REACTOR_PHASE.SESSION_SUMMARY) return;
			netClient.sendSummaryAck();
		},
		onLeave: () => {
			if (appState !== APP_STATE.IN_GAME || isLeavingMatch) return;
			void leaveMatch(true);
		}
	});
	sessionSummaryHud.init('canvas-container');

	let currentReactorPhase: REACTOR_PHASE = REACTOR_PHASE.ELEVATED;
	let currentSwitchMask = 0;
	let currentSwitchKeys: SwitchKeyState[] = createEmptySwitchKeys();
	const scratchTickSwitchKeys: SwitchKeyState[] = createEmptySwitchKeys();
	let currentCinematicProgress = 0.0;
	let currentCollapseElapsedSec = 0.0;
	let currentMinigameRound = 255;
	let currentMinigameFlags = 0;
	let currentPoweredSquaresMask = ALL_SQUARES_POWERED_MASK;
	let currentMinigameTimerSec = 0.0;
	let currentMinigameSpires: MinigameSpireState[] = createEmptyMinigameSpires();
	const scratchTickMinigameSpires: MinigameSpireState[] = createEmptyMinigameSpires();
	const scratchMinigameDroneTarget: MinigameDroneTarget = {};
	let clearedTrailsForKeyPhase: REACTOR_PHASE | null = null;
	let lastCompassSpireTotal = -1;
	let lastCompassMagSpawned = -1;
	let distortionElapsedSec = 0.0;
	let isSpectating = false;
	let spectatedPlayerId: number | null = null;
	const netClient = new MultiplayerClient(edition.createBackend());

	compassHud.setPickups(neonCity.getActivePickupPlacements());
	updateCompassObjective();

	const chatHud = new ChatHUD();
	const chatAvailable = edition.hasChat && !mobileDevice;
	chatHud.init('canvas-container', (text: string) => {
		netClient.sendChat(text);
	});

	let mobileControls: MobileControlsController | null = null;
	let topRightActions: TopRightActionHUD | null = null;
	let spectateHud: SpectateHUD | null = null;
	let derezHud: DerezHUD | null = null;
	let drivingControlsHud: DrivingControlsHUD | null = null;
	let derezRewindButtonHeld = false;

	function syncTopRightActions(): void {
		if (!topRightActions) return;
		const portrait = mobileControls?.isPortrait() ?? false;
		const menuOpen = gameMenu.isOpen();
		const showCamera =
			appState === APP_STATE.IN_GAME &&
			!portrait &&
			!isCinematicPhase(currentReactorPhase);
		const camMode = vehicleCamera.getCameraMode();
		topRightActions.syncState({
			menuOpen,
			showCamera,
			cameraHighlighted: false,
			cameraLabel: `Switch Camera: ${getCameraModeName(camMode)}`,
			showFullscreen: !portrait
		});
	}

	function syncMenuState(): void {
		const isMenuOpen = gameMenu.isOpen() || gameInBackground || (mobileControls?.isPortrait() ?? false);
		const isChatOpen = chatHud.isInputActive();
		netClient.sendMenuState(isMenuOpen, isChatOpen);
		syncTopRightActions();
	}
	syncMenuStateFn = syncMenuState;

	chatHud.setOnFocusChange((focused) => {
		if (!focused) {
			keyInput.consumeAll();
		}
		syncMenuState();
	});
	chatHud.setActionCommandHandler((cmd: string, args: string, _fullText: string) => {
		if (cmd === 'time') {
			if (netClient.getCurrentMode() !== 'private') {
				chatHud.addSystemMessage('/time is only available in private sessions.');
				return true;
			}
			let scale = 1.0;
			if (args) {
				const numMatch = args.match(/^([0-9]+(?:\.[0-9]+)?)/);
				if (numMatch) {
					scale = parseFloat(numMatch[1]);
				} else {
					chatHud.addSystemMessage('Usage: /time <0 to 4.0>');
					return true;
				}
			} else {
				chatHud.addSystemMessage('Usage: /time <0 to 4.0>');
				return true;
			}
			if (isNaN(scale) || scale < 0 || scale > 4.0) {
				chatHud.addSystemMessage('Invalid time scale. Must be between 0 and 4.0.');
				return true;
			}
			chatHud.addSystemMessage(
				scale === 0 ? 'Freezing simulation time (0.00x)...' : `Setting time scale to ${scale.toFixed(2)}x...`
			);
			netClient.sendTimeScale(scale);
			return true;
		} else if (cmd === 'interp') {
			const trimmed = (args || '').trim();
			if (!trimmed) {
				const cur = tickClock.getInterpDelayTicks();
				const def = tickClock.getDefaultInterpDelayTicks();
				const ms = (cur * TICK_DT * 1000).toFixed(1);
				chatHud.addSystemMessage(
					`Current interpolation delay: ${cur} ticks (~${ms}ms at ${TICK_RATE_HZ}Hz). Default: ${def} ticks. Usage: /interp <0-10> (or /interp default)`
				);
				return true;
			}
			const lower = trimmed.toLowerCase();
			if (lower === 'default' || lower === 'reset') {
				const def = tickClock.resetToDefaultInterpDelayTicks();
				const ms = (def * TICK_DT * 1000).toFixed(1);
				chatHud.addSystemMessage(`Interpolation delay reset to default: ${def} ticks (~${ms}ms).`);
				return true;
			}
			const numMatch = trimmed.match(/^([0-9]+(?:\.[0-9]+)?)/);
			if (!numMatch) {
				chatHud.addSystemMessage('Invalid ticks. Usage: /interp <0-10> or /interp default');
				return true;
			}
			const parsed = parseFloat(numMatch[1]);
			if (isNaN(parsed) || parsed < 0 || parsed > 10) {
				chatHud.addSystemMessage('Invalid ticks. Must be between 0 and 10 ticks.');
				return true;
			}
			tickClock.setInterpDelayTicks(parsed);
			const ms = (parsed * TICK_DT * 1000).toFixed(1);
			chatHud.addSystemMessage(`Interpolation delay set to ${parsed} ticks (~${ms}ms).`);
			return true;
		} else if (cmd === 'reset') {
			if (args && args.trim().length > 0) {
				chatHud.addSystemMessage('Usage: /reset');
				return true;
			}
			netClient.sendResetSession();
			return true;
		} else if (cmd === 'ping') {
			if (args && args.trim().length > 0) {
				chatHud.addSystemMessage('Usage: /ping');
				return true;
			}
			if (!netClient.isConnected()) {
				chatHud.addSystemMessage('Cannot ping: Not connected to server.');
				return true;
			}
			netClient.sendPing((rttMs: number) => {
				const regionName = netClient.getRegionName();
				const regionTag = regionName ? ` [${regionName}]` : '';
				chatHud.addSystemMessage(`Pong! (${Math.round(rttMs)} ms)${regionTag}`);
			});
			return true;
		} else if (cmd === 'help') {
			chatHud.addSystemMessage(
				netClient.getCurrentMode() === 'private'
					? 'Available commands:\n/time <0 to 4.0>\n/reset\n/leaderboard-reset\n/powerdown\n/minigame [0-3]\n/center-spires\n/interp [0-10]\n/ping'
					: 'Available commands:\n/interp [0-10]\n/ping'
			);
			return true;
		}
		return false;
	});

	const respawnPrompt = typeof document !== 'undefined' ? document.getElementById('respawn-prompt') : null;

	localVehicle = new Vehicle(1);
	localVehicle.isLocal = true;
	localVehicle.playerName = gameMenu.getPlayerName();
	localVehicle.setVehicleColor(gameMenu.getActiveColorHex());
	localVehicle.setVehicleType(gameMenu.getActiveVehicle());
	localVehicle.setSpeedTier(getVehicleSpeedTier(gameMenu.getActiveVehicle()));
	localVehicle.root.visible = false;
	localVehicle.wallGroup.visible = false;
	localVehicle.onToroidalWrap = (dx, dz) => {
		if (appState === APP_STATE.IN_GAME && vehicleCamera.getTarget() === localVehicle!.getObject()) {
			vehicleCamera.applyToroidalWrapOffset(dx, dz);
		}
	};
	scene.add(localVehicle.root);
	scene.add(localVehicle.wallGroup);

	if (typeof window !== 'undefined') {
		(window as any).__vehicle = localVehicle;
	}

	vehicleCamera.setAspect(getAspect());
	vehicleCamera.init(localVehicle.getObject(), false, localVehicle.getVehicleType());
	if (mobileDevice) {
		vehicleCamera.setFollowModesOnly(true);
	}
	if (typeof window !== 'undefined') {
		(window as any).__vehicleCamera = vehicleCamera;
	}

	const remotePlayers: Map<number, RemotePlayerEntry> = new Map<number, RemotePlayerEntry>();
	const tickClock = new ServerTickClock();

	const scoreboardEl = typeof document !== 'undefined' ? document.getElementById('session-scoreboard') : null;
	const serverDisconnectEl = typeof document !== 'undefined' ? document.getElementById('server-disconnect-icon') : null;
	const disconnectLabelEl = serverDisconnectEl?.querySelector('.disconnect-label');
	if (disconnectLabelEl) {
		disconnectLabelEl.textContent = edition.text.disconnected;
	}
	let localPlayerScore = 0;
	let lastSentSlowdown = false;
	let lastSentSpeedup = false;
	let intentionalDisconnect = false;
	let isLeavingMatch = false;
	let pendingInviteJoin = false;
	let pendingSpectateBot = false;
	let pendingSpectateTimeout: ReturnType<typeof setTimeout> | null = null;

	function readRawRoomParamFromUrl(): string {
		if (typeof window === 'undefined') return '';
		try {
			return (new URLSearchParams(window.location.search).get('room') || '').trim();
		} catch {
			return '';
		}
	}

	function parseValidRoomCode(raw: string): string {
		const upper = raw.trim().toUpperCase();
		return /^[A-Z0-9]{4,12}$/.test(upper) ? upper : '';
	}

	function setRoomCodeInUrl(roomCode: string | null): void {
		if (typeof window === 'undefined' || !window.history?.replaceState) return;
		try {
			const url = new URL(window.location.href);
			if (roomCode && roomCode.trim().length > 0) {
				url.searchParams.set('room', roomCode.trim().toUpperCase());
			} else {
				url.searchParams.delete('room');
			}
			window.history.replaceState(window.history.state, '', url.toString());
		} catch {
			// Ignore history errors on opaque origins
		}
	}

	function setServerDisconnectVisible(visible: boolean): void {
		if (!serverDisconnectEl) return;
		if (visible) {
			serverDisconnectEl.classList.remove('disconnect-hidden');
		} else {
			serverDisconnectEl.classList.add('disconnect-hidden');
		}
	}

	function getSpectatableTargets(): RemotePlayerEntry[] {
		const targets: RemotePlayerEntry[] = [];
		for (const rp of remotePlayers.values()) {
			if (rp.state !== VEHICLE_STATE.SPECTATING) {
				targets.push(rp);
			}
		}
		targets.sort((a, b) => a.playerId - b.playerId);
		return targets;
	}

	function bindSpectateTarget(target: RemotePlayerEntry, announce = true): void {
		const targetChanged = spectatedPlayerId !== target.playerId;
		spectatedPlayerId = target.playerId;
		if (targetChanged) {
			clearToasts();
		}
		if (localVehicle) {
			localVehicle.root.visible = false;
			localVehicle.wallGroup.visible = false;
		}
		for (const rp of remotePlayers.values()) {
			if (rp.state !== VEHICLE_STATE.SPECTATING) {
				rp.vehicleObj.root.visible = true;
			}
		}
		if (targetChanged || vehicleCamera.getTarget() !== target.vehicleObj.getObject()) {
			vehicleCamera.setTarget(target.vehicleObj.getObject(), target.vehicleObj.getVehicleType(), true);
		}
		gameMenu.setSpectateState(true, target.name);
		updateScoreboard();
		updateCompassObjective();
	}

	function startSpectating(preferredTargetId?: number, announce = true): boolean {
		if (appState !== APP_STATE.IN_GAME) return false;
		const targets = getSpectatableTargets();
		if (targets.length === 0) {
			return false;
		}
		let chosen = targets[0];
		if (preferredTargetId !== undefined) {
			const found = targets.find((t) => t.playerId === preferredTargetId);
			if (found) chosen = found;
		} else if (spectatedPlayerId !== null) {
			const found = targets.find((t) => t.playerId === spectatedPlayerId);
			if (found) chosen = found;
		}
		if (!isSpectating) {
			isSpectating = true;
			netClient.sendSetSpectate(true);
		}
		bindSpectateTarget(chosen, announce);
		return true;
	}

	function cycleSpectateTarget(delta: number): void {
		if (!isSpectating) return;
		const targets = getSpectatableTargets();
		if (targets.length <= 1) {
			if (targets.length === 0) {
				stopSpectating(true, true);
			}
			return;
		}
		const idx = targets.findIndex((t) => t.playerId === spectatedPlayerId);
		const nextIdx = idx < 0 ? 0 : (idx + delta + targets.length) % targets.length;
		const nextTarget = targets[nextIdx];
		if (!nextTarget || nextTarget.playerId === spectatedPlayerId) {
			return;
		}
		bindSpectateTarget(nextTarget, true);
	}

	function stopSpectating(notifyServer = true, announce = true): void {
		if (notifyServer && isSpectating && localVehicle && localVehicle.state === VEHICLE_STATE.SPECTATING) {
			lastPostCrashActionTime = performance.now();
			keyInput.consumeAll();
			netClient.sendSetSpectate(false);
			return;
		}
		const wasSpectating = isSpectating;
		isSpectating = false;
		spectatedPlayerId = null;
		gameMenu.setSpectateState(false, '');
		for (const rp of remotePlayers.values()) {
			if (rp.state !== VEHICLE_STATE.SPECTATING) {
				rp.vehicleObj.root.visible = true;
			}
		}
		if (localVehicle) {
			vehicleCamera.setTarget(localVehicle.getObject(), localVehicle.getVehicleType(), true);
		}
		if (wasSpectating && notifyServer) {
			lastPostCrashActionTime = performance.now();
			keyInput.consumeAll();
			netClient.sendSetSpectate(false);
		}
		updateScoreboard();
		updateCompassObjective();
	}

	function updateScoreboard(): void {
		if (!scoreboardEl) return;
		if (appState !== APP_STATE.IN_GAME || currentReactorPhase === REACTOR_PHASE.SESSION_SUMMARY) {
			scoreboardEl.classList.add('scoreboard-hidden');
			return;
		}
		scoreboardEl.classList.remove('scoreboard-hidden');

		const list: { name: string; score: number; color: number }[] = [];
		const localName = gameMenu.getPlayerName();
		const playStyleTag = gameMenu.getActivePlayStyle() === 'GUARDIAN'
			? ' [GUARDIAN]'
			: gameMenu.getActivePlayStyle() === 'AUTO JUMP'
			? ' [AUTO JUMP]'
			: '';
		const localTag = isSpectating
			? `${localName} [SPECTATOR]`
			: `${localName}${playStyleTag}`;
		list.push({
			name: localTag,
			score: localPlayerScore,
			color: gameMenu.getActiveColorHex()
		});
		for (const rp of remotePlayers.values()) {
			const isViewed = isSpectating && rp.playerId === spectatedPlayerId;
			const rpName = isViewed
				? `▶ ${rp.name}`
				: (rp.state === VEHICLE_STATE.SPECTATING ? `${rp.name} [SPECTATOR]` : rp.name);
			list.push({
				name: rpName,
				score: rp.score || 0,
				color: rp.color || 0x38bdf8
			});
		}
		list.sort((a, b) => b.score - a.score);

		let html = '';
		for (let i = 0; i < list.length; i++) {
			const item = list[i];
			const colorCss = `#${(item.color & 0xffffff).toString(16).padStart(6, '0')}`;
			html += `<div class="scoreboard-row"><span class="scoreboard-name" style="color: ${colorCss}; text-shadow: 0 0 6px ${colorCss};">${item.name}</span><span class="scoreboard-points">${item.score.toLocaleString()} PTS</span></div>`;
		}
		scoreboardEl.innerHTML = html;
	}

	let lastPostCrashActionTime = 0;
	let wasEjected = false;

	let appState: APP_STATE = APP_STATE.INTRO_ANIMATING;
	let matchLaunching = false;

	function clearAllRemotePlayers(): void {
		for (const entry of remotePlayers.values()) {
			scene.remove(entry.vehicleObj.root);
			scene.remove(entry.vehicleObj.wallGroup);
			entry.vehicleObj.dispose();
		}
		remotePlayers.clear();
	}

	function updateCompassMatchStatus(): void {
		let botCount = 0;
		for (const rp of remotePlayers.values()) {
			if (rp.isBot) botCount++;
		}
		gameMenu.setSessionCounts(1 + remotePlayers.size, botCount);
	}

	function setAllVehicleTrailOpacity(opacity: number): void {
		localVehicle?.setTrailOpacity(opacity);
		for (const entry of remotePlayers.values()) {
			entry.vehicleObj.setTrailOpacity(opacity);
		}
	}

	function clearAllVehicleTrailsKeepPose(): void {
		localVehicle?.clearTrailKeepPose();
		for (const entry of remotePlayers.values()) {
			entry.vehicleObj.clearTrailKeepPose();
		}
	}

	function smoothstep01(edge0: number, edge1: number, x: number): number {
		const t = Math.max(0.0, Math.min(1.0, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
		return t * t * (3.0 - 2.0 * t);
	}

	const CINEMATIC_TRAIL_WIPE_CONFIG: ReadonlyMap<
		REACTOR_PHASE,
		{ readonly wipeThreshold: number; readonly nextPhase: REACTOR_PHASE }
	> = new Map([
		[
			REACTOR_PHASE.CINEMATIC_LOWERING,
			{
				wipeThreshold: CINEMATIC_LOWERING_FLY_IN_DURATION / CINEMATIC_LOWERING_DURATION,
				nextPhase: REACTOR_PHASE.SWITCHES_ACTIVE
			}
		],
		[
			REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC,
			{
				wipeThreshold: CINEMATIC_RESTORE_CHARGES_FLY_IN / CINEMATIC_RESTORE_CHARGES_DURATION,
				nextPhase: REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE
			}
		],
		[
			REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC,
			{
				wipeThreshold: CINEMATIC_RESTORE_REACTOR_FLY_IN / CINEMATIC_RESTORE_REACTOR_DURATION,
				nextPhase: REACTOR_PHASE.RESTORING_CITY
			}
		]
	]);

	function syncRestorationTrailWipe(prevPhase: REACTOR_PHASE, phase: REACTOR_PHASE, cinematicProgress: number): void {
		const wipeCfg = CINEMATIC_TRAIL_WIPE_CONFIG.get(phase);

		if (wipeCfg) {
			if (clearedTrailsForKeyPhase !== null && clearedTrailsForKeyPhase !== phase) {
				clearedTrailsForKeyPhase = null;
			}
			if (clearedTrailsForKeyPhase !== phase) {
				if (cinematicProgress >= wipeCfg.wipeThreshold) {
					clearedTrailsForKeyPhase = phase;
					clearAllVehicleTrailsKeepPose();
				} else {
					const fadeU = cinematicProgress / wipeCfg.wipeThreshold;
					const opacity = 1.0 - smoothstep01(0.08, 1.0, fadeU);
					setAllVehicleTrailOpacity(opacity);
				}
			}
		} else {
			const prevCfg = CINEMATIC_TRAIL_WIPE_CONFIG.get(prevPhase);
			if (clearedTrailsForKeyPhase === null && prevCfg && phase === prevCfg.nextPhase) {
				clearAllVehicleTrailsKeepPose();
			} else if (
				(prevCfg !== undefined || clearedTrailsForKeyPhase !== null) &&
				phase !== REACTOR_PHASE.MINIGAME_OUTRO_POWERUP &&
				!(phase === REACTOR_PHASE.WORM_ROUND_ACTIVE && (currentMinigameFlags & MINIGAME_FLAG_FADING_OUT) !== 0) &&
				phase !== REACTOR_PHASE.MINIGAME_ACTIVE &&
				phase !== REACTOR_PHASE.RESTORING_CITY &&
				phase !== REACTOR_PHASE.SESSION_SUMMARY
			) {
				setAllVehicleTrailOpacity(1.0);
			}
			clearedTrailsForKeyPhase = null;
		}
	}

	function isHardProgressionReset(prevPhase: REACTOR_PHASE, prevCollapseElapsed: number, nextPhase: REACTOR_PHASE): boolean {
		if (nextPhase !== REACTOR_PHASE.ELEVATED || prevPhase === REACTOR_PHASE.ELEVATED) return false;
		return !(prevPhase === REACTOR_PHASE.RESTORING_CITY && prevCollapseElapsed >= CITY_RESTORE_DURATION - 0.5);
	}

	function copyMinigameSpiresInto(src: readonly MinigameSpireState[], dst: MinigameSpireState[]): boolean {
		let changed = false;
		for (let i = 0; i < 4; i++) {
			const s = src[i];
			const d = dst[i];
			if (!s || !d) continue;
			const incomingStage = typeof s.stage === 'number' ? s.stage : 0;
			if (
				d.ownerId !== s.ownerId ||
				d.color !== s.color ||
				d.claimed !== s.claimed ||
				d.stage !== incomingStage
			) {
				changed = true;
			}
			d.slot = s.slot ?? i;
			d.ownerId = s.ownerId || 0;
			d.color = s.color || 0;
			d.claimed = Boolean(s.claimed);
			d.stage = incomingStage;
		}
		return changed;
	}

	function copySwitchKeysInto(src: readonly SwitchKeyState[], dst: SwitchKeyState[]): boolean {
		let changed = false;
		for (let i = 0; i < 4; i++) {
			const s = src[i];
			const d = dst[i];
			if (!s || !d) continue;
			const incomingMask = typeof s.spiresMask === 'number' ? (s.spiresMask & 0x0f) : 0;
			if (
				d.ownerId !== s.ownerId ||
				d.color !== s.color ||
				d.collected !== s.collected ||
				d.spiresMask !== incomingMask
			) {
				changed = true;
			}
			d.armId = s.armId ?? i;
			d.ownerId = s.ownerId || 0;
			d.color = s.color || 0;
			d.collected = Boolean(s.collected);
			d.spiresMask = incomingMask;
		}
		return changed;
	}

	function syncSwitchKeysFromMsg(msg: any): void {
		if (Array.isArray(msg?.switchKeys)) {
			copySwitchKeysInto(msg.switchKeys, currentSwitchKeys);
		}
		if (Array.isArray(msg?.minigameSpires)) {
			copyMinigameSpiresInto(msg.minigameSpires, currentMinigameSpires);
		}
		const incomingRestoreSpires = Array.isArray(msg?.restoreSpires) ? msg.restoreSpires : undefined;
		if (!Array.isArray(msg?.switchKeys) && !Array.isArray(msg?.minigameSpires) && !incomingRestoreSpires) return;
		neonCity.syncProgressionState(
			currentReactorPhase,
			currentSwitchMask,
			currentCinematicProgress,
			currentCollapseElapsedSec,
			false,
			currentSwitchKeys,
			currentMinigameRound,
			currentMinigameFlags,
			currentPoweredSquaresMask,
			currentMinigameTimerSec,
			currentMinigameSpires,
			incomingRestoreSpires
		);
		updateCompassObjective();
	}

	function applyServerProgressionState(msg: any, immediate = false): void {
		const phase = (typeof msg?.reactorPhase === 'number' ? msg.reactorPhase : REACTOR_PHASE.ELEVATED) as REACTOR_PHASE;
		const switchMask = typeof msg?.switchMask === 'number' ? msg.switchMask : 0;
		const cinematicProgress = typeof msg?.cinematicProgress === 'number' ? msg.cinematicProgress : 0;
		const collapseElapsedSec = typeof msg?.collapseElapsedSec === 'number' ? msg.collapseElapsedSec : 0;
		const minigameRound = typeof msg?.minigameRound === 'number' ? msg.minigameRound : 255;
		const minigameFlags =
			typeof msg?.minigameFlags === 'number'
				? msg.minigameFlags
				: (MINIGAME_NO_RISING_SQUARE << MINIGAME_RISING_SQ_SHIFT);
		const poweredSquaresMask =
			typeof msg?.poweredSquaresMask === 'number' ? msg.poweredSquaresMask : ALL_SQUARES_POWERED_MASK;
		const minigameTimerSec = typeof msg?.minigameTimerSec === 'number' ? msg.minigameTimerSec : 0;
		const prevPhase = currentReactorPhase;
		const hardReset = isHardProgressionReset(currentReactorPhase, currentCollapseElapsedSec, phase);
		currentReactorPhase = phase;
		currentSwitchMask = switchMask;
		currentCinematicProgress = cinematicProgress;
		currentCollapseElapsedSec = collapseElapsedSec;
		currentMinigameRound = minigameRound;
		currentMinigameFlags = minigameFlags;
		currentPoweredSquaresMask = poweredSquaresMask;
		currentMinigameTimerSec = minigameTimerSec;
		let incomingKeys: SwitchKeyState[] | undefined;
		if (Array.isArray(msg?.switchKeys)) {
			copySwitchKeysInto(msg.switchKeys, currentSwitchKeys);
			incomingKeys = currentSwitchKeys;
		}
		let incomingMinigameSpires: MinigameSpireState[] | undefined;
		if (Array.isArray(msg?.minigameSpires)) {
			copyMinigameSpiresInto(msg.minigameSpires, currentMinigameSpires);
			incomingMinigameSpires = currentMinigameSpires;
		} else if (!isMinigamePhase(phase)) {
			for (let i = 0; i < 4; i++) {
				currentMinigameSpires[i].ownerId = 0;
				currentMinigameSpires[i].color = 0;
				currentMinigameSpires[i].claimed = false;
			}
			incomingMinigameSpires = currentMinigameSpires;
		}
		if (hardReset) {
			neonCity.resetVisualState();
			clearedTrailsForKeyPhase = null;
			setAllVehicleTrailOpacity(1.0);
			if (!incomingKeys) {
				for (let i = 0; i < 4; i++) {
					currentSwitchKeys[i].ownerId = 0;
					currentSwitchKeys[i].color = 0;
					currentSwitchKeys[i].collected = false;
					currentSwitchKeys[i].spiresMask = 0;
				}
			}
		}
		const incomingRestoreSpires = Array.isArray(msg?.restoreSpires) ? msg.restoreSpires : undefined;
		const incomingWorms = Array.isArray(msg?.worms) ? msg.worms : undefined;
		syncRestorationTrailWipe(prevPhase, phase, cinematicProgress);
		neonCity.syncProgressionState(
			phase,
			switchMask,
			cinematicProgress,
			collapseElapsedSec,
			immediate || hardReset,
			incomingKeys,
			minigameRound,
			minigameFlags,
			poweredSquaresMask,
			minigameTimerSec,
			incomingMinigameSpires,
			incomingRestoreSpires,
			incomingWorms
		);
		if (!isWormPhase(phase)) {
			seekerFlock.clear();
			creatureShow.clear();
		} else {
			if (Array.isArray(msg?.seekers)) seekerFlock.sync(msg.seekers);
			if (Array.isArray(msg?.creatures)) creatureShow.sync(msg.creatures);
		}
		compassHud.setToroidal(true);
		updateCompassObjective();
	}

	function updateCompassObjective(): void {
		lastCompassSpireTotal = neonCity.getSpireStats().total;
		lastCompassMagSpawned = neonCity.getSpawnedMagneticCount();
		const viewPlayerId =
			isSpectating && spectatedPlayerId !== null ? spectatedPlayerId : netClient.getLocalPlayerId();
		// Once every worm and creature is beaten only the spires matter
		const seekerBlips = seekerFlock.getRadarBlips(viewPlayerId, neonCity.hasUncaughtWorms() || creatureShow.hasLiving());
		// If a Light Moth is attached and eating this vehicle's tail, lock the primary objective onto the Power Collector
		const mothCollector = creatureShow.getMothCollectorObjective(viewPlayerId, currentMinigameRound);
		if (mothCollector) {
			compassHud.setPickups([
				...neonCity.getActivePickupPlacements(viewPlayerId).map((p) => ({ ...p, isPrey: true })),
				...creatureShow.getObjectives(viewPlayerId).map((p) => {
					p.isPrey = true;
					return p;
				}),
				...seekerBlips.map((p) => ({ ...p, isPrey: true })),
				{ ...mothCollector, isPrey: false }
			]);
		} else {
			// Without a Seeker the nearest free one comes before any worm or creature
			const mayHunt = seekerBlips.length === 0;
			compassHud.setPickups([
				...neonCity.getActivePickupPlacements(viewPlayerId).map((p) => (mayHunt ? { ...p, isPrey: false } : p)),
				...creatureShow.getObjectives(viewPlayerId).map((p) => {
					p.isPrey = !mayHunt;
					return p;
				}),
				...seekerBlips
			]);
		}
		const activeObjective = isMinigamePhase(currentReactorPhase)
			? neonCity.getActiveMinigameSpireForPlayer(viewPlayerId)
			: neonCity.getActiveKeyForPlayer(viewPlayerId);
		compassHud.setPlayerKey(activeObjective);
	}

	function upsertRemotePlayer(snap: any, serverTick: number): RemotePlayerEntry {
		let entry = remotePlayers.get(snap.playerId);
		if (!entry) {
			const remoteVehicle = new Vehicle(snap.playerId);
			remoteVehicle.playerName = snap.name || `PLAYER ${snap.playerId}`;
			if (snap.vehicle) {
				remoteVehicle.setVehicleType(snap.vehicle);
			}
			remoteVehicle.onToroidalWrap = (dx, dz) => {
				if (appState === APP_STATE.IN_GAME && vehicleCamera.getTarget() === remoteVehicle.getObject()) {
					vehicleCamera.applyToroidalWrapOffset(dx, dz);
				}
			};
			scene.add(remoteVehicle.root);
			scene.add(remoteVehicle.wallGroup);
			entry = {
				playerId: snap.playerId,
				name: snap.name || `PLAYER ${snap.playerId}`,
				color: snap.color || 0x0070e0,
				vehicle: snap.vehicle || 'PROTOTYPE',
				state: snap.state ?? VEHICLE_STATE.MATERIALIZING,
				vehicleObj: remoteVehicle,
				score: typeof snap.score === 'number' ? snap.score : 0,
				isBot: Boolean(snap.isBot)
			};
			remotePlayers.set(snap.playerId, entry);
		} else {
			entry.name = snap.name || entry.name;
			entry.color = snap.color || entry.color;
			if (snap.vehicle && snap.vehicle !== entry.vehicle) {
				entry.vehicle = snap.vehicle;
				entry.vehicleObj.setVehicleType(snap.vehicle);
			}
			entry.state = snap.state ?? entry.state;
			entry.vehicleObj.playerName = entry.name;
			if (typeof snap.score === 'number') {
				entry.score = snap.score;
			}
			if (typeof snap.isBot === 'boolean') {
				entry.isBot = snap.isBot;
			}
		}
		entry.vehicleObj.applySnapshot(snap, serverTick);
		return entry;
	}

	netClient.setCallbacks({
		onMatchJoined(msg: any) {
			matchLaunching = false;
			gameMenu.setNotice(null);
			gameMenu.setActiveSessionMode(
				msg.mode === 'public' ? 'public' : 'private',
				Boolean(msg.isRoomOwner)
			);
			if (gameMenu.isOpen()) {
				gameMenu.close(true);
			}
			const privateRoomCode =
				msg.mode === 'private' && typeof msg.roomCode === 'string' && msg.roomCode.trim().length > 0
					? msg.roomCode.trim().toUpperCase()
					: null;
			setRoomCodeInUrl(privateRoomCode);
			chatHud.clear();
			isSpectating = false;
			spectatedPlayerId = null;
			gameMenu.setSpectateState(false, '');
			clearAllRemotePlayers();
			localPlayerScore = 0;
			lastSentSlowdown = false;
			lastSentSpeedup = false;
			tickClock.reset(msg.serverTick || 0, performance.now());
			if (typeof msg.timeScale === 'number') {
				tickClock.setTimeScale(msg.timeScale, performance.now());
			}
			syncMenuState();

			if (typeof msg.assignedColor === 'number') {
				gameMenu.setActiveColorHex(msg.assignedColor);
				localVehicle!.setVehicleColor(msg.assignedColor);
			}
			if (msg.lockedColors) {
				gameMenu.setLockedColors(msg.lockedColors);
			}
			if (typeof msg.name === 'string' && localVehicle) {
				localVehicle.playerName = msg.name;
			}

			keyInput.consumeAll();
			let localSnapState: number | undefined;
			if (Array.isArray(msg.players)) {
				for (let i = 0; i < msg.players.length; i++) {
					const p = msg.players[i];
					if (p.playerId === msg.playerId) {
						localSnapState = p.state;
						if (p.vehicle) {
							localVehicle!.setVehicleType(p.vehicle);
						}
						localVehicle!.applySnapshot(p, msg.serverTick || 0);
						localPlayerScore = typeof p.score === 'number' ? p.score : 0;
					} else {
						upsertRemotePlayer(p, msg.serverTick || 0);
					}
				}
			}

			const startsSpectating = localSnapState === VEHICLE_STATE.SPECTATING;
			if (startsSpectating) {
				isSpectating = true;
				if (localVehicle) {
					localVehicle.root.visible = false;
					localVehicle.wallGroup.visible = false;
				}
				const targets = getSpectatableTargets();
				if (targets.length > 0) {
					bindSpectateTarget(targets[0], false);
					vehicleCamera.snapToTarget();
				}
			} else {
				isSpectating = false;
				if (localVehicle) {
					localVehicle.root.visible = true;
					localVehicle.wallGroup.visible = true;
					vehicleCamera.init(localVehicle.getObject(), false, localVehicle.getVehicleType());
				}
			}

			if (intro) {
				intro.dispose();
				intro = null;
			}
			clock.getDelta();
			appState = APP_STATE.IN_GAME;
			neonCity.setCityPickupsVisible(true);

			compassHud.setVisible(true);
			chatHud.setVisible(chatAvailable);
			chatHud.clear();

			if (Array.isArray(msg.leaderboard)) {
				gameMenu.setLeaderboardData(msg.leaderboard);
			}

			neonCity.resetVisualState();
			applyServerProgressionState(msg, true);
			if (msg.reactorPhase === REACTOR_PHASE.SESSION_SUMMARY && msg.sessionSummary) {
				sessionSummaryHud.setSummary(msg.sessionSummary, msg.playerId);
				compassHud.setVisible(false);
				floorObjectiveArrow.setVisible(false);
				chatHud.setVisible(false);
				if (scoreboardEl) {
					scoreboardEl.classList.add('scoreboard-hidden');
				}
			} else {
				sessionSummaryHud.setSummary(null, msg.playerId);
			}
			neonCity.syncCollectedPickups(Array.isArray(msg.collectedPickups) ? msg.collectedPickups : [], false);
			neonCity.syncCollectedObstaclePickups(Array.isArray(msg.collectedObstaclePickups) ? msg.collectedObstaclePickups : [], false);
			compassHud.setPickups(neonCity.getActivePickupPlacements());
			updateCompassObjective();

			syncMenuState();
			updateCompassMatchStatus();
			if (msg.reactorPhase !== REACTOR_PHASE.SESSION_SUMMARY) {
				updateScoreboard();
			}
			const wasInvite = pendingInviteJoin;
			pendingInviteJoin = false;
			const joinChatMsg =
				msg.mode === 'public'
					? `Joined Public Session (${msg.players?.length || 1}/4)`
					: wasInvite
						? `Joined Private Session (${msg.players?.length || 1}/4)`
						: edition.text.sessionStarted;
			chatHud.addSystemMessage(joinChatMsg);
		},
		onJoinRejected(msg: any) {
			matchLaunching = false;
			pendingInviteJoin = false;
			isSpectating = false;
			spectatedPlayerId = null;
			setRoomCodeInUrl(null);
			gameMenu.setActiveSessionMode(null);
			gameMenu.setNotice(
				typeof msg?.message === 'string' && msg.message.trim().length > 0
					? msg.message.trim()
					: 'Private session not found or has ended.'
			);
			if (appState !== APP_STATE.IN_GAME) {
				if (intro) {
					intro.skipToIdle();
				}
				appState = APP_STATE.INTRO_IDLE;
				gameMenu.open(true);
			}
		},
		onPlayerJoined(msg: any) {
			if (appState !== APP_STATE.IN_GAME || isLeavingMatch) return;
			const p = msg.player;
			if (!p || p.playerId === netClient.getLocalPlayerId()) return;
			upsertRemotePlayer(p, msg.serverTick || 0);
			if (msg.lockedColors) {
				gameMenu.setLockedColors(msg.lockedColors);
			}
			if (typeof msg.reactorPhase === 'number') {
				applyServerProgressionState(msg, false);
			} else {
				syncSwitchKeysFromMsg(msg);
			}
			updateCompassMatchStatus();
			updateScoreboard();
			chatHud.addSystemMessage(`${p.name} joined the session`);

			if (pendingSpectateBot && p.isBot) {
				pendingSpectateBot = false;
				if (pendingSpectateTimeout) {
					clearTimeout(pendingSpectateTimeout);
					pendingSpectateTimeout = null;
				}
				if (gameMenu.isOpen()) {
					gameMenu.close(true);
				}
				startSpectating(p.playerId, true);
			}
		},
		onPlayerLeft(msg: any) {
			if (appState !== APP_STATE.IN_GAME || isLeavingMatch) return;
			const entry = remotePlayers.get(msg.playerId);
			if (entry) {
				scene.remove(entry.vehicleObj.root);
				scene.remove(entry.vehicleObj.wallGroup);
				entry.vehicleObj.dispose();
				remotePlayers.delete(msg.playerId);
				chatHud.addSystemMessage(`${entry.name} left the session`);
			}
			if (isSpectating && msg.playerId === spectatedPlayerId) {
				const remaining = getSpectatableTargets();
				if (remaining.length > 0) {
					bindSpectateTarget(remaining[0], true);
				} else {
					stopSpectating(true, true);
				}
			}
			if (msg.lockedColors) {
				gameMenu.setLockedColors(msg.lockedColors);
			}
			if (typeof msg.reactorPhase === 'number') {
				applyServerProgressionState(msg, false);
			} else {
				syncSwitchKeysFromMsg(msg);
			}
			updateCompassMatchStatus();
			updateScoreboard();
		},
		onPlayerUpdated(msg: any) {
			if (appState !== APP_STATE.IN_GAME || isLeavingMatch) return;
			if (msg.lockedColors) {
				gameMenu.setLockedColors(msg.lockedColors);
			}
			if (typeof msg.playerId === 'number') {
				chatHud.updatePlayerMessages(msg.playerId, msg.color, msg.name);
			}
			if (msg.playerId === netClient.getLocalPlayerId()) {
				if (typeof msg.name === 'string' && localVehicle) {
					localVehicle.playerName = msg.name;
				}
				if (typeof msg.color === 'number') {
					gameMenu.setActiveColorHex(msg.color);
					localVehicle!.setVehicleColor(msg.color);
				}
				if (typeof msg.vehicle === 'string') {
					if (localVehicle) {
						localVehicle.setVehicleType(msg.vehicle);
						vehicleCamera.setVehicleType(msg.vehicle);
					}
					if (intro) {
						intro.setVehicleType(msg.vehicle);
					}
				}
			} else {
				const entry = remotePlayers.get(msg.playerId);
				if (entry) {
					if (typeof msg.name === 'string') {
						entry.name = msg.name;
						entry.vehicleObj.playerName = msg.name;
					}
					if (typeof msg.color === 'number') {
						entry.color = msg.color;
						entry.vehicleObj.setVehicleColor(msg.color);
					}
					if (typeof msg.vehicle === 'string') {
						entry.vehicle = msg.vehicle;
						entry.vehicleObj.setVehicleType(msg.vehicle);
					}
				}
			}
			updateScoreboard();
			syncSwitchKeysFromMsg(msg);
		},
		onColorRejected(msg: any) {
			if (typeof msg.assignedColor === 'number') {
				gameMenu.setActiveColorHex(msg.assignedColor);
				localVehicle!.setVehicleColor(msg.assignedColor);
				chatHud.updatePlayerMessages(netClient.getLocalPlayerId(), msg.assignedColor);
			}
			if (msg.lockedColors) {
				gameMenu.setLockedColors(msg.lockedColors);
			}
			updateScoreboard();
		},
		onPlayerRespawned(msg: any) {
			if (appState !== APP_STATE.IN_GAME || isLeavingMatch) return;
			const p = msg.player;
			if (!p) return;
			if (typeof msg.reactorPhase === 'number') {
				applyServerProgressionState(msg, false);
			}
			if (Array.isArray(msg.collectedPickups)) {
				neonCity.syncCollectedPickups(msg.collectedPickups, false);
			}
			if (Array.isArray(msg.collectedObstaclePickups)) {
				neonCity.syncCollectedObstaclePickups(msg.collectedObstaclePickups, false);
			}
			compassHud.setPickups(neonCity.getActivePickupPlacements());
			updateCompassObjective();
			if (p.playerId === netClient.getLocalPlayerId()) {
				if (typeof p.score === 'number') {
					localPlayerScore = p.score;
				}
				if (typeof p.name === 'string' && p.name.trim().length > 0) {
					gameMenu.setPlayerName(p.name.trim());
					chatHud.updatePlayerMessages(p.playerId, undefined, p.name.trim());
				}
				lastPostCrashActionTime = performance.now();
				keyInput.consumeAll();
				localVehicle!.applySnapshot(p, msg.serverTick || 0);
				if (isSpectating && p.state !== VEHICLE_STATE.SPECTATING) {
					stopSpectating(false, true);
				}
				if (p.state !== VEHICLE_STATE.SPECTATING && !isSpectating) {
					localVehicle!.root.visible = true;
					localVehicle!.wallGroup.visible = true;
					vehicleCamera.init(localVehicle!.getObject(), false, localVehicle!.getVehicleType());
				} else {
					localVehicle!.root.visible = false;
					localVehicle!.wallGroup.visible = false;
				}
				lastSentSlowdown = false;
				lastSentSpeedup = false;
			} else {
				const rp = upsertRemotePlayer(p, msg.serverTick || 0);
				if (typeof p.score === 'number') {
					rp.score = p.score;
				}
				if (typeof p.name === 'string' && p.name.trim().length > 0) {
					chatHud.updatePlayerMessages(p.playerId, undefined, p.name.trim());
				}
				if (msg.lockedColors) {
					gameMenu.setLockedColors(msg.lockedColors);
				}
				if (isSpectating && p.playerId === spectatedPlayerId) {
					if (p.state === VEHICLE_STATE.SPECTATING) {
						const remaining = getSpectatableTargets();
						if (remaining.length > 0) {
							bindSpectateTarget(remaining[0], true);
						} else {
							stopSpectating(true, true);
						}
					} else {
						vehicleCamera.setTarget(rp.vehicleObj.getObject(), rp.vehicleObj.getVehicleType(), false);
						vehicleCamera.snapToTarget();
					}
				}
			}
			updateScoreboard();
			syncSwitchKeysFromMsg(msg);
		},
		onPlayerRewound(msg: any) {
			if (appState !== APP_STATE.IN_GAME || isLeavingMatch) return;
			const p = msg.player;
			if (!p) return;
			if (typeof msg.reactorPhase === 'number') {
				applyServerProgressionState(msg, false);
			}
			if (Array.isArray(msg.collectedPickups)) {
				neonCity.syncCollectedPickups(msg.collectedPickups, false);
			}
			if (Array.isArray(msg.collectedObstaclePickups)) {
				neonCity.syncCollectedObstaclePickups(msg.collectedObstaclePickups, false);
			}
			compassHud.setPickups(neonCity.getActivePickupPlacements());
			updateCompassObjective();
			const localId = netClient.getLocalPlayerId();
			if (p.playerId === localId) {
				const serverTick = typeof msg.serverTick === 'number' ? msg.serverTick : 0;
				lastPostCrashActionTime = performance.now();
				keyInput.consumeAll();
				tickClock.reset(serverTick, performance.now());
				localVehicle!.applySnapshot(p, serverTick);
				if (typeof p.score === 'number') {
					localPlayerScore = p.score;
				}
				vehicleCamera.snapToTarget();
				lastSentSlowdown = false;
				lastSentSpeedup = false;
			} else {
				const rp = upsertRemotePlayer(p, msg.serverTick || 0);
				if (typeof p.score === 'number') {
					rp.score = p.score;
				}
			}
			updateScoreboard();
			syncSwitchKeysFromMsg(msg);
		},
		onMinigameRoundStart(msg: any) {
			if (appState !== APP_STATE.IN_GAME || isLeavingMatch) return;
			const serverTick = typeof msg.serverTick === 'number' ? msg.serverTick : 0;
			const localId = netClient.getLocalPlayerId();
			lastSentSlowdown = false;
			lastSentSpeedup = false;
			prevDerez = false;
			keyInput.consumeAll();

			if (Array.isArray(msg.players)) {
				for (let i = 0; i < msg.players.length; i++) {
					const p = msg.players[i];
					if (p.playerId === localId) {
						if (p.vehicle) {
							localVehicle!.setVehicleType(p.vehicle);
						}
						localVehicle!.applySnapshot(p, serverTick);
						localVehicle!.finishedMinigame = false;
						localVehicle!.setFadeAlpha(1.0);
						localVehicle!.setTrailOpacity(1.0);
						localVehicle!.wallGroup.visible = p.state !== VEHICLE_STATE.SPECTATING;
						if (typeof p.score === 'number') {
							localPlayerScore = p.score;
						}
					} else {
						const rp = upsertRemotePlayer(p, serverTick);
						rp.vehicleObj.finishedMinigame = false;
						rp.vehicleObj.setFadeAlpha(1.0);
						rp.vehicleObj.setTrailOpacity(1.0);
						rp.vehicleObj.wallGroup.visible = p.state !== VEHICLE_STATE.SPECTATING;
					}
				}
			}

			applyServerProgressionState(msg, false);
			updateScoreboard();
		},
		onWormUpdate(msg: any) {
			if (appState !== APP_STATE.IN_GAME || isLeavingMatch) return;
			if (Array.isArray(msg?.worms)) {
				neonCity.syncWorms(msg.worms, msg.reason, msg.eventIds, false);
				if (msg.reason === 'lasso' || msg.reason === 'collect') {
					for (const w of msg.worms) {
						if (!msg.eventIds?.includes(w.id)) continue;
						seekerFlock.celebrate(
							msg.reason === 'collect'
								? w.collectedBy
								: seekerFlock.getNearestFollowedPlayer(gridToWorld(w.gx), gridToWorld(w.gz), 40)
						);
					}
				}
				updateCompassObjective();
			}
		},
		onSeekerUpdate(msg: any) {
			if (appState !== APP_STATE.IN_GAME || isLeavingMatch) return;
			if (!isWormPhase(currentReactorPhase) || !Array.isArray(msg?.seekers)) return;
			seekerFlock.sync(msg.seekers, msg.events);
			if (Array.isArray(msg.events)) {
				const viewedId = isSpectating && spectatedPlayerId !== null ? spectatedPlayerId : netClient.getLocalPlayerId();
				for (let i = 0; i < msg.events.length; i++) {
					const ev = msg.events[i];
					if (ev?.reason !== 'befriend') continue;
					const sk = msg.seekers.find((s: any) => s.id === ev.seekerId);
					const ownerId = sk?.ownerId ?? 0;
					const ownerVehicle = ownerId > 0 ? getRider(ownerId) : null;
					if (ownerVehicle) {
						ownerVehicle.startSeekerLengthenCinematic();
						if (ownerId === viewedId && !vehicleCamera.isDroneCinematicActive()) {
							const trailPts: Vector3[] = [];
							ownerVehicle.sampleTrailHistoryPoints(trailPts);
							vehicleCamera.startSeekerLengthenCinematic(trailPts, MathUtils.degToRad(ownerVehicle.ry));
						}
					}
				}
			}
			updateCompassObjective();
		},
		onCreatureUpdate(msg: any) {
			if (appState !== APP_STATE.IN_GAME || isLeavingMatch) return;
			if (!isWormPhase(currentReactorPhase) || !Array.isArray(msg?.creatures)) return;
			creatureShow.apply(msg.creatures, msg.removed ?? [], msg.events ?? []);
			updateCompassObjective();
		},
		onSessionSummary(msg: any) {
			if (appState !== APP_STATE.IN_GAME || isLeavingMatch) return;
			lastSentSlowdown = false;
			lastSentSpeedup = false;
			prevDerez = false;
			keyInput.consumeAll();
			if (chatHud.isInputActive()) {
				chatHud.closeInput();
			}
			clearAllVehicleTrailsKeepPose();
			if (Array.isArray(msg.leaderboard)) {
				gameMenu.setLeaderboardData(msg.leaderboard);
			}
			applyServerProgressionState(msg, false);
			if (msg.summary) {
				sessionSummaryHud.setSummary(msg.summary, netClient.getLocalPlayerId());
			}
			compassHud.setVisible(false);
			floorObjectiveArrow.setVisible(false);
			chatHud.setVisible(false);
			if (scoreboardEl) {
				scoreboardEl.classList.add('scoreboard-hidden');
			}
		},
		onSessionSummaryReady(msg: any) {
			if (appState !== APP_STATE.IN_GAME || isLeavingMatch) return;
			sessionSummaryHud.updateReadyState(
				Array.isArray(msg.requiredHumanIds) ? msg.requiredHumanIds : [],
				Array.isArray(msg.readyPlayerIds) ? msg.readyPlayerIds : [],
				typeof msg.remainingSec === 'number' ? msg.remainingSec : undefined,
				Array.isArray(msg.players) ? msg.players : undefined
			);
		},
		onSessionReset(msg: any) {
			if (appState !== APP_STATE.IN_GAME || isLeavingMatch) return;
			sessionSummaryHud.setSummary(null, netClient.getLocalPlayerId());
			compassHud.setVisible(true);
			chatHud.setVisible(chatAvailable);
			if (pendingSpectateTimeout) {
				clearTimeout(pendingSpectateTimeout);
				pendingSpectateTimeout = null;
			}
			pendingSpectateBot = false;
			lastSentSlowdown = false;
			lastSentSpeedup = false;
			lastPostCrashActionTime = performance.now();
			prevDerez = false;
			keyInput.consumeAll();
			if (respawnPrompt) {
				respawnPrompt.classList.add('prompt-hidden');
			}
			chatHud.setKeepFocusOnSend(false);

			const serverTick = typeof msg.serverTick === 'number' ? msg.serverTick : 0;
			const nowMs = performance.now();
			if (typeof msg.timeScale === 'number') {
				tickClock.setTimeScale(msg.timeScale, nowMs);
			}
			tickClock.reset(serverTick, nowMs);

			syncMenuState();

			if (msg.lockedColors) {
				gameMenu.setLockedColors(msg.lockedColors);
			}

			const localId = netClient.getLocalPlayerId();
			let localRemainsSpectating = false;
			if (Array.isArray(msg.players)) {
				const localSnap = msg.players.find((p: any) => p.playerId === localId);
				if (localSnap && localSnap.state === VEHICLE_STATE.SPECTATING) {
					localRemainsSpectating = true;
				}
			}
			if (!localRemainsSpectating) {
				isSpectating = false;
				spectatedPlayerId = null;
				gameMenu.setSpectateState(false, '');
			}

			localPlayerScore = 0;
			const presentIds = new Set<number>();
			if (Array.isArray(msg.players)) {
				for (let i = 0; i < msg.players.length; i++) {
					const p = msg.players[i];
					presentIds.add(p.playerId);
					if (p.playerId === localId) {
						if (p.vehicle) {
							localVehicle!.setVehicleType(p.vehicle);
						}
						localVehicle!.applySnapshot(p, serverTick);
						localVehicle!.finishedMinigame = false;
						localVehicle!.setFadeAlpha(1.0);
						localVehicle!.setTrailOpacity(1.0);
						localPlayerScore = typeof p.score === 'number' ? p.score : 0;
						if (p.state === VEHICLE_STATE.SPECTATING) {
							isSpectating = true;
							localVehicle!.root.visible = false;
							localVehicle!.wallGroup.visible = false;
						} else {
							localVehicle!.root.visible = true;
							localVehicle!.wallGroup.visible = true;
							vehicleCamera.init(localVehicle!.getObject(), false, localVehicle!.getVehicleType());
						}
					} else {
						const rp = upsertRemotePlayer(p, serverTick);
						rp.vehicleObj.finishedMinigame = false;
						rp.vehicleObj.setFadeAlpha(1.0);
						rp.vehicleObj.setTrailOpacity(1.0);
						rp.vehicleObj.wallGroup.visible = p.state !== VEHICLE_STATE.SPECTATING;
						rp.score = typeof p.score === 'number' ? p.score : 0;
					}
				}
			}

			for (const [id, entry] of remotePlayers.entries()) {
				if (!presentIds.has(id)) {
					scene.remove(entry.vehicleObj.root);
					scene.remove(entry.vehicleObj.wallGroup);
					entry.vehicleObj.dispose();
					remotePlayers.delete(id);
				}
			}

			if (isSpectating) {
				const targets = getSpectatableTargets();
				if (targets.length > 0) {
					bindSpectateTarget(targets[0], false);
					vehicleCamera.snapToTarget();
				}
			}

			if (Array.isArray(msg.leaderboard)) {
				gameMenu.setLeaderboardData(msg.leaderboard);
			}

			neonCity.resetVisualState();
			applyServerProgressionState(msg, true);
			neonCity.syncCollectedPickups(Array.isArray(msg.collectedPickups) ? msg.collectedPickups : [], false);
			neonCity.syncCollectedObstaclePickups(Array.isArray(msg.collectedObstaclePickups) ? msg.collectedObstaclePickups : [], false);
			compassHud.setPickups(neonCity.getActivePickupPlacements());
			updateCompassObjective();
			updateCompassMatchStatus();
			updateScoreboard();
		},
		onTimeScale(msg: any) {
			if (typeof msg.timeScale === 'number') {
				tickClock.setTimeScale(msg.timeScale, performance.now());
			}
		},
		onStateTickBinary(view: DataView, byteLength: number) {
			if (appState !== APP_STATE.IN_GAME || isLeavingMatch) return;
			if (byteLength < STATE_TICK_HEADER_BYTES) return;

			const playerCount = view.getUint8(1);
			const eventCount = view.getUint16(2, true);
			const serverTick = view.getUint32(4, true);
			const pickupByteCount = view.getUint16(8, true);
			const obstacleByteCount = view.getUint16(10, true);
			const reactorPhase = view.getUint8(12) as REACTOR_PHASE;
			const switchMask = view.getUint8(13);
			const cinematicProgress = view.getUint16(14, true) / 65535.0;
			const collapseElapsedSec = view.getFloat32(16, true);
			readSwitchKeysFromView(view, scratchTickSwitchKeys);
			const minigameRound = view.getUint8(28);
			const minigameFlags = view.getUint8(29);
			const poweredSquaresMask = view.getUint16(30, true);
			const minigameTimerSec = view.getFloat32(32, true);
			readMinigameSpiresFromView(view, scratchTickMinigameSpires);

			const prevPhase = currentReactorPhase;
			const phaseChanged = reactorPhase !== currentReactorPhase;
			const switchChanged = switchMask !== currentSwitchMask;
			const keysChanged = copySwitchKeysInto(scratchTickSwitchKeys, currentSwitchKeys);
			const minigameSpiresChanged = copyMinigameSpiresInto(scratchTickMinigameSpires, currentMinigameSpires);
			const roundChanged = minigameRound !== currentMinigameRound;
			const hardReset = isHardProgressionReset(currentReactorPhase, currentCollapseElapsedSec, reactorPhase);
			currentReactorPhase = reactorPhase;
			currentSwitchMask = switchMask;
			currentCinematicProgress = cinematicProgress;
			currentCollapseElapsedSec = collapseElapsedSec;
			currentMinigameRound = minigameRound;
			currentMinigameFlags = minigameFlags;
			currentPoweredSquaresMask = poweredSquaresMask;
			currentMinigameTimerSec = minigameTimerSec;
			if (hardReset) {
				neonCity.resetVisualState();
			}
			syncRestorationTrailWipe(prevPhase, reactorPhase, cinematicProgress);
			neonCity.syncProgressionState(
				reactorPhase,
				switchMask,
				cinematicProgress,
				collapseElapsedSec,
				hardReset,
				currentSwitchKeys,
				minigameRound,
				minigameFlags,
				poweredSquaresMask,
				minigameTimerSec,
				currentMinigameSpires
			);
			compassHud.setToroidal(true);

			const pickupOffset = STATE_TICK_HEADER_BYTES;
			const obstacleOffset = pickupOffset + pickupByteCount;
			const playersOffset = obstacleOffset + obstacleByteCount;
			const eventsOffset = playersOffset + playerCount * STATE_TICK_PLAYER_BYTES;
			if (byteLength < eventsOffset + eventCount * STATE_TICK_EVENT_BYTES) return;

			const localId = netClient.getLocalPlayerId();
			const nowMs = performance.now();
			tickClock.onServerTick(serverTick, nowMs);

			// Authoritative turn / jump / landing / collision / toroidal-wrap events (applied before samples)
			for (let i = 0; i < eventCount; i++) {
				const eOff = eventsOffset + i * STATE_TICK_EVENT_BYTES;
				const evPlayerId = view.getUint8(eOff);
				const flags = view.getUint16(eOff + 3, true);
				const newCardinalDir = (flags & 0x03) as CARDINAL_DIR;
				const jumped = (flags & 0x08) !== 0;
				const collided = (flags & 0x10) !== 0;
				const turnDir = decodeSignedDir((flags >> 5) & 0x03);
				const strafeDir = decodeSignedDir((flags >> 7) & 0x03);
				const collisionReason = COLLISION_REASONS[(flags >> 9) & 0x07] ?? 'None';
				const wrapped = (flags & 0x1000) !== 0;
				const worldX = view.getFloat32(eOff + 9, true);
				const worldZ = view.getFloat32(eOff + 13, true);
				const dist = view.getFloat64(eOff + 17, true);

				if (evPlayerId === localId) {
					if (collided) {
						lastPostCrashActionTime = nowMs;
						keyInput.consume(DIK_SPACE);
						keyInput.consume(DIK_RETURN);
					}
					localVehicle!.applyServerEventValues(
						turnDir,
						strafeDir,
						dist,
						worldX,
						worldZ,
						newCardinalDir,
						jumped,
						collided,
						collisionReason,
						wrapped
					);
				} else {
					const entry = remotePlayers.get(evPlayerId);
					if (entry) {
						entry.vehicleObj.applyServerEventValues(
							turnDir,
							strafeDir,
							dist,
							worldX,
							worldZ,
							newCardinalDir,
							jumped,
							collided,
							collisionReason,
							wrapped
						);
					}
				}
			}

			const spiresChanged = neonCity.syncCollectedPickupsFromBitmask(view, pickupOffset, pickupByteCount, true);
			const chargesChanged = neonCity.syncCollectedObstaclePickupsFromBitmask(view, obstacleOffset, obstacleByteCount, true);
			const curSpireTotal = neonCity.getSpireStats().total;
			if (
				spiresChanged ||
				chargesChanged ||
				phaseChanged ||
				switchChanged ||
				keysChanged ||
				minigameSpiresChanged ||
				roundChanged ||
				curSpireTotal !== lastCompassSpireTotal
			) {
				compassHud.setPickups(neonCity.getActivePickupPlacements());
				updateCompassObjective();
			}

			let scoreboardDirty = false;
			for (let i = 0; i < playerCount; i++) {
				const pOff = playersOffset + i * STATE_TICK_PLAYER_BYTES;
				const playerId = view.getUint8(pOff);
				const state = view.getUint8(pOff + 1) as VEHICLE_STATE;
				const flags = view.getUint16(pOff + 4, true);
				const cardinalDir = (flags & 0x03) as CARDINAL_DIR;
				const speedpadBoosted = (flags & 0x10) !== 0;
				const finishedMinigame = (flags & 0x2000) !== 0;
				const braking = (flags & 0x4000) !== 0;
				const materializeFraction = view.getFloat32(pOff + 6, true);
				const speed = view.getFloat32(pOff + 10, true);
				const worldX = view.getFloat32(pOff + 14, true);
				const worldZ = view.getFloat32(pOff + 18, true);
				const score = view.getUint32(pOff + 26, true);
				const dist = view.getFloat64(pOff + 30, true);
				const trailTarget = view.getUint8(pOff + 38) * 0.5;

				if (playerId === localId) {
					if (localPlayerScore !== score) {
						localPlayerScore = score;
						scoreboardDirty = true;
					}
					localVehicle!.finishedMinigame = finishedMinigame;
					localVehicle!.pushTickStateValues(
						serverTick,
						state,
						materializeFraction,
						dist,
						speed,
						worldX,
						worldZ,
						cardinalDir,
						speedpadBoosted,
						braking,
						trailTarget
					);
				} else {
					const entry = remotePlayers.get(playerId);
					if (entry) {
						if (entry.state !== state || entry.score !== score) {
							entry.state = state;
							entry.score = score;
							scoreboardDirty = true;
						}
						entry.vehicleObj.finishedMinigame = finishedMinigame;
						entry.vehicleObj.pushTickStateValues(
							serverTick,
							state,
							materializeFraction,
							dist,
							speed,
							worldX,
							worldZ,
							cardinalDir,
							speedpadBoosted,
							braking,
							trailTarget
						);
					}
				}
			}
			if (scoreboardDirty) {
				updateScoreboard();
			}
		},
		onPointAward(msg: any) {
			if (appState !== APP_STATE.IN_GAME || isLeavingMatch) return;
			const localId = netClient.getLocalPlayerId();
			const isLocal = msg.playerId === localId;
			const isViewed =
				isSpectating && spectatedPlayerId !== null ? msg.playerId === spectatedPlayerId : isLocal;
			if (isLocal) {
				localPlayerScore = typeof msg.totalScore === 'number' ? msg.totalScore : localPlayerScore + msg.points;
			} else {
				const entry = remotePlayers.get(msg.playerId);
				if (entry) {
					entry.score = typeof msg.totalScore === 'number' ? msg.totalScore : entry.score + msg.points;
				}
			}
			updateScoreboard();

			const streakTier = typeof msg.streakTier === 'number' && msg.streakTier > 1 ? msg.streakTier : 1;
			if (isViewed && msg.description !== 'TRAIL LENGTH') {
				// Active player (local or currently spectated): chime for every point award except trail length
				if (streakTier > 1) {
					soundFX.pickupStreak(streakTier, null);
				} else {
					soundFX.pickup(null);
				}
			} else if (!isViewed && (msg.broadcastToast || (typeof msg.description === 'string' && (msg.description.includes('PICKUP') || msg.description.includes('SPIRE') || msg.description.includes('MAGNETIC') || msg.description.includes('KEY') || msg.description.includes('unlocked'))))) {
				// Other remote player's pickup is heard spatially at their vehicle
				const entry = remotePlayers.get(msg.playerId);
				const pos = entry ? entry.vehicleObj.position : null;
				if (streakTier > 1) {
					soundFX.pickupStreak(streakTier, pos);
				} else {
					soundFX.pickup(pos);
				}
			}

			// Suppress toasts for non-viewed players (except broadcast toasts like key unlocks) and trail length points
			if (msg.description === 'TRAIL LENGTH' || (!isViewed && !msg.broadcastToast)) {
				return;
			}

			showToast(`+${msg.points} ${msg.description}`, 2500);
		},
		onLeaderboard(msg: any) {
			if (Array.isArray(msg.leaderboard)) {
				gameMenu.setLeaderboardData(msg.leaderboard);
			}
		},
		onChat(msg: any) {
			chatHud.addMessage(msg.name || 'PLAYER', msg.color || 0x00ffff, msg.text || '', msg.playerId);
			const isSystem = !msg.playerId || msg.playerId === 0;
			if (edition.hasChat && (isSystem || msg.playerId !== netClient.getLocalPlayerId())) {
				soundFX.chatNotify(isSystem);
			}
		},
		onEjected(msg: any) {
			wasEjected = true;
			const reason = msg.reason || 'Ejected for inactivity: No input received for 10 minutes';
			clearToasts();
			setRoomCodeInUrl(null);
			chatHud.addSystemMessage(reason);
			if (localVehicle) {
				localVehicle.root.visible = false;
				localVehicle.wallGroup.visible = false;
			}
			gameMenu.open(true);
		},
		onConnect() {
			setServerDisconnectVisible(false);
		},
		onDisconnect() {
			setServerDisconnectVisible(true);
			if (!wasEjected && !intentionalDisconnect && appState === APP_STATE.IN_GAME) {
				clearToasts();
			}
			wasEjected = false;
			intentionalDisconnect = false;
			handleDisconnectSessionCleanup();
		},
		onProtocolMismatch() {
			setServerDisconnectVisible(true);
			wasEjected = false;
			intentionalDisconnect = false;
			if (appState === APP_STATE.IN_GAME) {
				clearToasts();
			}
			handleDisconnectSessionCleanup();
		}
	});
	netClient.connect();

	if (typeof window !== 'undefined') {
		window.addEventListener('pagehide', () => {
			netClient.leaveMatch();
			netClient.disconnect();
		});
		window.addEventListener('pageshow', (ev: PageTransitionEvent) => {
			if (ev.persisted) {
				window.location.reload();
			}
		});
	}

	function handleDisconnectSessionCleanup(): void {
		if (appState === APP_STATE.IN_GAME) {
			leaveMatch(false).catch((err) => console.error(err));
		} else if (matchLaunching || gameMenu.getActiveSessionMode() !== null) {
			matchLaunching = false;
			isSpectating = false;
			spectatedPlayerId = null;
			gameMenu.setActiveSessionMode(null);
			gameMenu.open(true);
		}
	}

	function launchMatch(mode: SessionMode, roomCode = ''): boolean {
		// `leaveMatch` ends on the title screen, which would hide a session started before then
		if (isLeavingMatch || netClient.hasProtocolMismatch()) {
			gameMenu.setActiveSessionMode(null);
			gameMenu.open(true);
			return false;
		}
		const cleanRoom = parseValidRoomCode(roomCode);
		wasEjected = false;
		matchLaunching = true;
		pendingInviteJoin = cleanRoom.length > 0;
		gameMenu.setNotice(null);
		isSpectating = true;
		spectatedPlayerId = null;
		gameMenu.setSpectateState(isSpectating, '');
		clearAllRemotePlayers();

		if (respawnPrompt) {
			respawnPrompt.classList.add('prompt-hidden');
		}

		lastSentSlowdown = false;
		lastSentSpeedup = false;
		netClient.joinMatch(
			mode,
			gameMenu.getPlayerName(),
			gameMenu.getActiveColorHex(),
			gameMenu.getActiveVehicle(),
			gameMenu.getActivePlayStyleWire(),
			cleanRoom
		);
		return true;
	}

	async function leaveMatch(clearSessionToasts = true): Promise<void> {
		if (isLeavingMatch) return;
		isLeavingMatch = true;
		try {
			matchLaunching = false;
			pendingInviteJoin = false;
			setRoomCodeInUrl(null);
			isSpectating = false;
			spectatedPlayerId = null;
			if (pendingSpectateTimeout) {
				clearTimeout(pendingSpectateTimeout);
				pendingSpectateTimeout = null;
			}
			pendingSpectateBot = false;
			mobileControls?.clearAllTouchInputs();
			keyInput.clearVirtualKeys();
			gameMenu.setActiveSessionMode(null);
			gameMenu.setSpectateState(false, '');
			soundFX.setGameplayActive(false);
			compassHud.setVisible(false);
			floorObjectiveArrow.setVisible(false);
			sessionSummaryHud.setSummary(null, 0);
			spectateHud?.setVisible(false);
			derezHud?.setVisible(false);
			drivingControlsHud?.setVisible(false);
			derezRewindButtonHeld = false;
			chatHud.setVisible(false);
			chatHud.clear();
			if (clearSessionToasts) {
				clearToasts();
			}
			if (respawnPrompt) {
				respawnPrompt.classList.add('prompt-hidden');
			}
			if (scoreboardEl) {
				scoreboardEl.classList.add('scoreboard-hidden');
			}

			clearAllRemotePlayers();
			if (localVehicle) {
				localVehicle.root.visible = false;
				localVehicle.wallGroup.visible = false;
				localVehicle.reset();
			}

			appState = APP_STATE.INTRO_IDLE;
			netClient.leaveMatch();
			const resetTitleCityState = (): void => {
				currentReactorPhase = REACTOR_PHASE.ELEVATED;
				currentSwitchMask = 0;
				for (let i = 0; i < 4; i++) {
					currentSwitchKeys[i].ownerId = 0;
					currentSwitchKeys[i].color = 0;
					currentSwitchKeys[i].collected = false;
				}
				currentCinematicProgress = 0;
				currentCollapseElapsedSec = 0;
				clearedTrailsForKeyPhase = null;
				setAllVehicleTrailOpacity(1.0);
				neonCity.resetVisualState();
				neonCity.setCityPickupsVisible(false);
				soundFX.setReactorSoundState(neonCity.isReactorVisualPowered(), neonCity.getReactorCenterWorldY());
			};
			resetTitleCityState();

			// Re-initialize Intro in idle state with 3D title marquee before rendering the title screen
			if (intro) {
				intro.dispose();
				intro = null;
			}
			const nextIntro = new Intro(scene, neonCity);
			await nextIntro.init(gameMenu.getActiveVehicle(), gameMenu.getActiveColorHex());
			resetTitleCityState();
			await nextIntro.precompile();
			resetTitleCityState();
			nextIntro.skipToIdle();
			intro = nextIntro;
			if (typeof window !== 'undefined') {
				(window as any).__intro = intro;
			}

			appState = APP_STATE.INTRO_IDLE;
			gameMenu.open(true);
		} finally {
			isLeavingMatch = false;
		}
	}

	gameMenu.setCallbacks({
		onStartSession(mode: SessionMode) {
			if (launchMatch(mode)) {
				gameMenu.close(true);
			}
		},
		onStartPrivate() {
			if (launchMatch('private')) {
				gameMenu.close(true);
			}
		},
		onJoinPublic() {
			if (launchMatch('public')) {
				gameMenu.close(true);
			}
		},
		onLeaveSession() {
			leaveMatch().catch((err) => console.error(err));
		},
		onAddVector(config) {
			if (!gameMenu.canManageBots()) {
				return;
			}
			const netMode = netClient.getCurrentMode();
			if (netMode !== 'private' && netMode !== 'public') {
				return;
			}
			if (pendingSpectateTimeout) {
				clearTimeout(pendingSpectateTimeout);
			}
			pendingSpectateBot = true;
			pendingSpectateTimeout = setTimeout(() => {
				pendingSpectateBot = false;
				pendingSpectateTimeout = null;
			}, 5000);
			if (gameMenu.isOpen()) {
				gameMenu.close(true);
			}
			netClient.sendAddBot(config);
		},
		onRemoveVector() {
			if (!gameMenu.canRemoveBots()) {
				return;
			}
			const netMode = netClient.getCurrentMode();
			if (netMode !== 'private' && netMode !== 'public') {
				return;
			}
			netClient.sendRemoveBot();
		},
		onToggleSpectate() {
			if (isSpectating) {
				stopSpectating(true, true);
			} else {
				startSpectating();
			}
		},
		onNewGame() {
			if (launchMatch('private')) {
				gameMenu.close(true);
			}
		},
		onLeaderboardOpen() {
			netClient.requestLeaderboard();
		},
		onOpen() {
			mobileControls?.clearAllTouchInputs();
			keyInput.clearVirtualKeys();
			syncMenuState();
			updateScoreboard();
		},
		onClose() {
			mobileControls?.clearAllTouchInputs();
			keyInput.clearVirtualKeys();
			syncMenuState();
			updateScoreboard();
		},
		onColorSelect(hex: number) {
			if (localVehicle) localVehicle.setVehicleColor(hex);
			if (intro) intro.setVehicleColor(hex);
			chatHud.updatePlayerMessages(netClient.getLocalPlayerId(), hex);
			netClient.sendUpdateProfile({ color: hex });
		},
		onNameChange(name: string) {
			if (localVehicle) localVehicle.playerName = name;
			chatHud.updatePlayerMessages(netClient.getLocalPlayerId(), undefined, name);
			netClient.sendUpdateProfile({ name });
		},
		onVehicleSelect(vehicle: string) {
			if (localVehicle) {
				localVehicle.setVehicleType(vehicle);
				localVehicle.setSpeedTier(getVehicleSpeedTier(vehicle));
				vehicleCamera.setVehicleType(vehicle);
			}
			if (intro) {
				intro.setVehicleType(vehicle, gameMenu.getActiveColorHex());
			}
			netClient.sendUpdateProfile({ vehicle });
		},
		onPlayStyleSelect(_style) {
			netClient.setPlayStyle(gameMenu.getActivePlayStyleWire());
			updateScoreboard();
		},
		onEngineSoundToggle(enabled) {
			soundFX.setLocalVehicleEngineSound(enabled);
		}
	});

	topRightActions = new TopRightActionHUD({
		onGearToggle: () => {
			if (chatHud.isInputActive()) {
				chatHud.closeInput();
			}
			gameMenu.toggle();
			syncTopRightActions();
		},
		onCameraToggle: () => {
			if (
				appState !== APP_STATE.IN_GAME ||
				isCinematicPhase(currentReactorPhase) ||
				currentReactorPhase === REACTOR_PHASE.MINIGAME_OUTRO_POWERUP ||
				vehicleCamera.isDroneCinematicActive() ||
				(mobileControls?.isPortrait() ?? false)
			) {
				return;
			}
			vehicleCamera.cycleNextCameraMode();
			syncTopRightActions();
		},
		onFullscreenToggle: () => {
			if (mobileDevice) {
				void toggleMobileLandscapeFullscreen().finally(() => {
					syncTopRightActions();
				});
			} else {
				void toggleFullscreen().finally(() => {
					syncTopRightActions();
				});
			}
		}
	});
	topRightActions.init('canvas-container');
	syncTopRightActions();

	spectateHud = new SpectateHUD({
		onJoinSpectate: () => {
			if (isSpectating) {
				stopSpectating(true, true);
			}
		},
		onCycleSpectate: (delta) => {
			if (isSpectating) {
				cycleSpectateTarget(delta);
			}
		}
	});
	spectateHud.init('canvas-container');

	derezHud = new DerezHUD({
		onRewindHold: (down) => {
			derezRewindButtonHeld = down;
		},
		onRespawn: () => {
			if (
				appState !== APP_STATE.IN_GAME ||
				!localVehicle ||
				localVehicle.state !== VEHICLE_STATE.DEREZ ||
				isSpectating ||
				gameMenu.isOpen()
			) {
				return;
			}
			const inPostCrashCooldown =
				performance.now() - lastPostCrashActionTime < 250 || !localVehicle.canRequestRespawn();
			if (inPostCrashCooldown) return;
			lastPostCrashActionTime = performance.now();
			keyInput.consume(DIK_SPACE);
			keyInput.consume(DIK_RETURN);
			netClient.sendRespawn();
		}
	});
	derezHud.init('canvas-container');

	if (!mobileDevice) {
		drivingControlsHud = new DrivingControlsHUD();
		drivingControlsHud.init('canvas-container');
	}

	if (mobileDevice) {
		mobileControls = new MobileControlsController({
			onTurnLeft: (down) => keyInput.setVirtualKey(DIK_LEFT, down),
			onTurnRight: (down) => keyInput.setVirtualKey(DIK_RIGHT, down),
			onStrafeLeft: (down) => keyInput.setVirtualKey(DIK_TOUCH_STRAFE_LEFT, down),
			onStrafeRight: (down) => keyInput.setVirtualKey(DIK_TOUCH_STRAFE_RIGHT, down),
			onJump: (down) => keyInput.setVirtualKey(DIK_SPACE, down),
			onOrientationChange: (portrait) => {
				if (portrait) {
					keyInput.clearVirtualKeys();
					derezHud?.clearActiveStates();
					derezRewindButtonHeld = false;
				}
				syncMenuState();
			}
		});
		mobileControls.init('canvas-container');

		if (typeof document !== 'undefined') {
			const canvasEl = document.getElementById('game-canvas');
			if (canvasEl) {
				canvasEl.addEventListener('pointerdown', (e) => {
					if (
						(appState === APP_STATE.INTRO_ANIMATING || appState === APP_STATE.INTRO_IDLE) &&
						!gameMenu.isOpen() &&
						!matchLaunching
					) {
						consumePointerGesture(e);
						gameMenu.open();
					}
				});
			}
		}
	}

	if (typeof window !== 'undefined') {
		(window as any).__gameMenu = gameMenu;
		(window as any).__toast = toastManager;
		(window as any).__fpsCounter = fpsCounter;
		(window as any).__appState = () => appState;
		(window as any).__netClient = netClient;
		(window as any).__remotePlayers = remotePlayers;
		(window as any).__seekerFlock = seekerFlock;
		(window as any).__creatureShow = creatureShow;
		(window as any).__compassHud = compassHud;
		(window as any).__topRightActions = topRightActions;
		(window as any).__spectateHud = spectateHud;
		(window as any).__derezHud = derezHud;
		(window as any).__drivingControlsHud = drivingControlsHud;
		(window as any).__chatHud = chatHud;
		(window as any).__tickClock = tickClock;
		(window as any).__setBloom = setBloom;
		(window as any).__isBloomEnabled = isBloomEnabled;
		(window as any).__loadPersistedBloomSetting = loadPersistedBloomSetting;
		(window as any).__savePersistedBloomSetting = savePersistedBloomSetting;
	}

	// Initialize Intro (sharing main Scene & NeonCity) with player preferred vehicle and color
	intro = new Intro(scene, neonCity);
	await intro.init(gameMenu.getActiveVehicle(), gameMenu.getActiveColorHex());
	if (typeof window !== 'undefined') {
		(window as any).__intro = intro;
	}
	const loadingSubText = typeof document !== 'undefined' ? document.getElementById('loading-sub-text') : null;
	if (loadingSubText) {
		loadingSubText.textContent = 'COMPILING SHADERS...';
	}
	const prevPickupsVisible = neonCity.isCityPickupsVisible();
	neonCity.setCityPickupsVisible(true);
	try {
		await intro.precompile();
	} finally {
		neonCity.setCityPickupsVisible(prevPickupsVisible);
	}
	hideLoadingIndicator();

	// Auto-join private session directly when opened via a ?room=CODE invite link
	const initialRawRoom = edition.hasRoomLinks ? readRawRoomParamFromUrl() : '';
	if (initialRawRoom.length > 0) {
		const validRoom = parseValidRoomCode(initialRawRoom);
		intro.skipToIdle();
		appState = APP_STATE.INTRO_IDLE;
		if (validRoom) {
			gameMenu.setActiveSessionMode('private');
			launchMatch('private', validRoom);
		} else {
			setRoomCodeInUrl(null);
			gameMenu.setNotice('Private session not found or has ended.');
			gameMenu.open(true);
		}
	}

	clock.start();
	const renderer = getRenderer();
	const camDirVec = new Vector3();
	const losCutoutTargetVec = new Vector3();
	const listenerPosVec = new Vector3();
	const scratchSeekerPose: SeekerCameraPose = {
		position: new Vector3(),
		velocity: new Vector3(),
		yaw: 0,
		pitch: 0,
		bank: 0,
		gap: 8,
		lateral: 0
	};
	const greeneryWakeSources: GreeneryWakeSource[] = [];
	const scratchWakeFwd = new Vector3();
	const listenerFwdVec = new Vector3();
	const listenerUpVec = new Vector3();
	const listenerQuat = new Quaternion();
	const opponentsList: OpponentCompassInfo[] = [];
	let prevDerez = false;
	let firstFrameRendered = false;

	return await new Promise<number>((resolve) => {
		const shutdown = (): void => {
			renderer.setAnimationLoop(null);
			topRightActions?.dispose();
			topRightActions = null;
			spectateHud?.dispose();
			spectateHud = null;
			derezHud?.dispose();
			derezHud = null;
			drivingControlsHud?.dispose();
			drivingControlsHud = null;
			derezRewindButtonHeld = false;
			mobileControls?.dispose();
			mobileControls = null;
			if (respawnPrompt) {
				respawnPrompt.classList.add('prompt-hidden');
			}
			keyInput.shutdown();
			clearAllRemotePlayers();
			if (typeof window !== 'undefined') {
				delete (window as any).__vehicle;
				delete (window as any).__vehicleCamera;
				delete (window as any).__toast;
				delete (window as any).__fpsCounter;
				delete (window as any).__gameMenu;
				delete (window as any).__intro;
				delete (window as any).__appState;
				delete (window as any).__netClient;
				delete (window as any).__remotePlayers;
				delete (window as any).__seekerFlock;
				delete (window as any).__creatureShow;
				delete (window as any).__compassHud;
				delete (window as any).__chatHud;
				delete (window as any).__tickClock;
			}
			intro?.dispose();
			intro = null;
			localVehicle?.dispose();
			localVehicle = null;
			neonCity.dispose();
			exitApp();
			resolve(0);
		};

		// Main Application Loop (WebGLRenderer.setAnimationLoop)
		renderer.setAnimationLoop(() => {
			if (!firstFrameRendered) {
				firstFrameRendered = true;
				hideLoadingIndicator();
			}

			if (!processEvents()) {
				shutdown();
				return;
			}

			const rawDt = clock.getDelta();
			const dt = Math.min(rawDt, 0.1);

			keyInput.updateKeys();

			// App exit shortcut: Alt+F4
			if (
				keyInput.pressed(DIK_F4) &&
				(keyInput.pressed(DIK_LALT) ||
					keyInput.pressed(DIK_RALT))
			) {
				shutdown();
				return;
			}

			const chatTyping = chatHud.isInputActive();
			const justClosedChat = chatHud.consumeJustClosedOnEsc();

			if (!chatTyping) {
				// Fullscreen shortcut: Alt+Enter (DOM fullscreen fallback; F11 is handled natively by the browser)
				if (
					(keyInput.pressed(DIK_LALT) || keyInput.pressed(DIK_RALT)) &&
					keyInput.toggled(DIK_RETURN)
				) {
					toggleFullscreen();
				}

				// FPS HUD toggle: F
				if (keyInput.toggled(DIK_F)) {
					toggleFps();
				}

				// Screenshot: S
				if (keyInput.toggled(DIK_S)) {
					saveScreenshot();
				}

				// Escape key toggles menu in all states (unless Esc just closed the chat input)
				const escapeToggled =
					!justClosedChat &&
					keyInput.toggled(DIK_ESCAPE);

				if (!gameMenu.isOpen()) {
					if (escapeToggled) {
						gameMenu.open();
					}
				} else {
					if (escapeToggled) {
						if (gameMenu.isSubmenuOpen()) {
							gameMenu.backToMain();
						} else {
							gameMenu.close();
						}
					}
				}

				// Update menu if open (non-blocking: game continues running)
				if (gameMenu.isOpen()) {
					gameMenu.setActiveInputMode(keyInput.getActivePromptMode(mobileDevice));
					gameMenu.update(keyInput);
				}
			}

			const simFrozen = appState === APP_STATE.IN_GAME && tickClock.getTimeScale() <= 0;
			const simDt = simFrozen ? 0.0 : dt;
			distortionElapsedSec += simDt;

			// --- INTRO ANIMATING STATE ---
			if (appState === APP_STATE.INTRO_ANIMATING && intro) {
				// Space key skips animation and opens the Main Menu immediately
				if (!gameMenu.isOpen() && keyInput.toggled(DIK_SPACE)) {
					intro.skipToIdle();
					appState = APP_STATE.INTRO_IDLE;
					gameMenu.open();
				} else {
					intro.update(dt);
					if (intro.isIdle()) {
						appState = APP_STATE.INTRO_IDLE;
						gameMenu.open();
					}
				}

				syncTopRightActions();
				spectateHud?.setVisible(false);
				derezHud?.setVisible(false);
				drivingControlsHud?.setVisible(false);
				minigameHud.setVisible(false);
				sessionSummaryHud.setVisible(false);
				mobileControls?.syncState({
					inGame: false,
					menuOpen: gameMenu.isOpen(),
					submenuOpen: gameMenu.isSubmenuOpen(),
					isSpectating: false,
					vehicleState: VEHICLE_STATE.DRIVING,
					canRespawn: false
				});

				setReactorRadialDistortion(
					neonCity.isReactorVisualPowered(),
					0,
					neonCity.getReactorCenterWorldY(),
					0,
					22.0,
					0.70 * neonCity.getReactorGlowIntensity(),
					distortionElapsedSec
				);
				intro.render(renderer);
				updateFps(dt);
				return;
			}

			// --- INTRO IDLE STATE ---
			if (appState === APP_STATE.INTRO_IDLE && intro) {
				// If menu was closed in idle state, pressing Space or Enter opens the Main Menu (unless launching a match)
				if (!gameMenu.isOpen() && !matchLaunching && (keyInput.toggled(DIK_SPACE) || keyInput.toggled(DIK_RETURN))) {
					gameMenu.open();
				} else {
					intro.updateIdle(dt);
				}

				syncTopRightActions();
				spectateHud?.setVisible(false);
				derezHud?.setVisible(false);
				drivingControlsHud?.setVisible(false);
				minigameHud.setVisible(false);
				sessionSummaryHud.setVisible(false);
				mobileControls?.syncState({
					inGame: false,
					menuOpen: gameMenu.isOpen(),
					submenuOpen: gameMenu.isSubmenuOpen(),
					isSpectating: false,
					vehicleState: VEHICLE_STATE.DRIVING,
					canRespawn: false
				});

				setReactorRadialDistortion(
					neonCity.isReactorVisualPowered(),
					0,
					neonCity.getReactorCenterWorldY(),
					0,
					22.0,
					0.70 * neonCity.getReactorGlowIntensity(),
					distortionElapsedSec
				);
				intro.render(renderer);
				updateFps(dt);
				return;
			}

			// --- IN-GAME STATE ---
			if (appState !== APP_STATE.IN_GAME) {
				if (intro) {
					setReactorRadialDistortion(false);
					intro.render(renderer);
				}
				updateFps(dt);
				return;
			}

			const activeNeonViewerPos = (
				isSpectating && spectatedPlayerId !== null ? remotePlayers.get(spectatedPlayerId)?.vehicleObj : localVehicle
			)?.position;
			neonCity.update(simDt, vehicleCamera.getActiveCamera(), activeNeonViewerPos);
			const curMagSpawned = neonCity.getSpawnedMagneticCount();
			if (
				(currentReactorPhase === REACTOR_PHASE.RESTORING_CITY || currentReactorPhase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC) &&
				curMagSpawned !== lastCompassMagSpawned
			) {
				lastCompassMagSpawned = curMagSpawned;
				updateCompassObjective();
			}
			soundFX.setGameplayActive(true);
			soundFX.setGameplayDucked(gameMenu.isOpen());

			if (isSpectating) {
				const currentTarget = spectatedPlayerId !== null ? remotePlayers.get(spectatedPlayerId) : undefined;
				if (!currentTarget || currentTarget.state === VEHICLE_STATE.SPECTATING) {
					const remaining = getSpectatableTargets();
					if (remaining.length > 0) {
						bindSpectateTarget(remaining[0], true);
					} else {
						stopSpectating(true, true);
					}
				}
			}

			const nowMs = performance.now();
			const inGame = (appState as APP_STATE) === APP_STATE.IN_GAME;
			const isDerez = inGame && !isSpectating && localVehicle !== null && localVehicle.state === VEHICLE_STATE.DEREZ;

			// On initial transition into derez state: set cooldown timer, eat jump/confirm input, and retain chat focus if typing
			if (isDerez && !prevDerez) {
				lastPostCrashActionTime = performance.now();
				keyInput.consume(DIK_SPACE);
				keyInput.consume(DIK_RETURN);
				if (chatHud.isInputActive()) {
					chatHud.ensureFocused();
				}
			}
			if (!isDerez && prevDerez) {
				// On exiting derez (e.g. respawn / rewind), restore normal driving chat behavior
				chatHud.setKeepFocusOnSend(false);
			}
			prevDerez = isDerez;

			let turnDir = 0;
			let targetDir: CARDINAL_DIR | null = null;
			let jump = false;
			let strafe = false;

			const portraitPaused = mobileControls?.isPortrait() ?? false;
			const isSessionSummary = currentReactorPhase === REACTOR_PHASE.SESSION_SUMMARY;
			const isWormOutro =
				currentReactorPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE &&
				(currentMinigameFlags & MINIGAME_FLAG_FADING_OUT) !== 0;

			// Active in-game input handling (only when not in pause menu, portrait guard, or typing)
			if (!gameMenu.isOpen() && !portraitPaused) {
				if (isSessionSummary) {
					if (!chatTyping && chatAvailable && keyInput.toggled(DIK_SLASH)) {
						chatHud.openInput(false, '/');
					} else if (!chatTyping && (keyInput.toggled(DIK_SPACE) || keyInput.toggled(DIK_RETURN))) {
						keyInput.consume(DIK_SPACE);
						keyInput.consume(DIK_RETURN);
						if (sessionSummaryHud.canLocalAcknowledge()) {
							netClient.sendSummaryAck();
						}
					}
				} else {
					// Open chat box on Enter or forward slash when menu is closed
					if (!chatTyping && chatAvailable) {
						if (keyInput.toggled(DIK_RETURN)) {
							chatHud.openInput();
						} else if (keyInput.toggled(DIK_SLASH)) {
							chatHud.openInput(false, '/');
						}
					}

					if (!chatTyping && isSpectating) {
						if (keyInput.toggled(DIK_LEFT)) {
							cycleSpectateTarget(-1);
						} else if (keyInput.toggled(DIK_RIGHT)) {
							cycleSpectateTarget(1);
						} else if (keyInput.toggled(DIK_SPACE)) {
							stopSpectating(true, true);
						}
					} else if (!chatTyping && !isDerez) {
						const inPostCrashCooldown = performance.now() - lastPostCrashActionTime < 250;
						if (inPostCrashCooldown) {
							keyInput.consume(DIK_SPACE);
						}
						jump = !inPostCrashCooldown && keyInput.toggled(DIK_SPACE);
						const shiftHeld = keyInput.pressed(DIK_LSHIFT) || keyInput.pressed(DIK_RSHIFT);
						if (vehicleCamera.isOverhead()) {
							// Overhead controls request an absolute heading; the server converts it into a
							// relative turn from the heading after any turns it already has queued.
							const currentDir = localVehicle!.getCardinalDir();
							const oppositeDir = ((currentDir + 2) % 4) as CARDINAL_DIR;

							if (keyInput.toggled(DIK_UP)) {
								if (CARDINAL_DIR.UP !== currentDir && CARDINAL_DIR.UP !== oppositeDir) {
									targetDir = CARDINAL_DIR.UP;
								}
							} else if (keyInput.toggled(DIK_DOWN)) {
								if (CARDINAL_DIR.DOWN !== currentDir && CARDINAL_DIR.DOWN !== oppositeDir) {
									targetDir = CARDINAL_DIR.DOWN;
								}
							} else if (keyInput.toggled(DIK_LEFT)) {
								if (CARDINAL_DIR.LEFT !== currentDir && CARDINAL_DIR.LEFT !== oppositeDir) {
									targetDir = CARDINAL_DIR.LEFT;
								}
							} else if (keyInput.toggled(DIK_RIGHT)) {
								if (CARDINAL_DIR.RIGHT !== currentDir && CARDINAL_DIR.RIGHT !== oppositeDir) {
									targetDir = CARDINAL_DIR.RIGHT;
								}
							}
							if (targetDir !== null && shiftHeld) {
								strafe = true;
							}
						} else {
							if (keyInput.toggled(DIK_TOUCH_STRAFE_LEFT)) {
								turnDir = 1;
								strafe = true;
							} else if (keyInput.toggled(DIK_TOUCH_STRAFE_RIGHT)) {
								turnDir = -1;
								strafe = true;
							} else if (keyInput.toggled(DIK_LEFT)) {
								turnDir = 1;
								strafe = shiftHeld;
							} else if (keyInput.toggled(DIK_RIGHT)) {
								turnDir = -1;
								strafe = shiftHeld;
							}
						}
					}
				}
			}

			let dirSlowdown = false;
			let dirSpeedup = false;
			if (localVehicle && !isSpectating) {
				if (vehicleCamera.isOverhead()) {
					const currentDir = localVehicle.getCardinalDir();
					const oppositeDir = (currentDir + 2) % 4;
					const forwardDir = currentDir;

					if (
						(oppositeDir === CARDINAL_DIR.UP && keyInput.pressed(DIK_UP)) ||
						(oppositeDir === CARDINAL_DIR.DOWN && keyInput.pressed(DIK_DOWN)) ||
						(oppositeDir === CARDINAL_DIR.LEFT && keyInput.pressed(DIK_LEFT)) ||
						(oppositeDir === CARDINAL_DIR.RIGHT && keyInput.pressed(DIK_RIGHT))
					) {
						dirSlowdown = true;
					}

					if (
						(forwardDir === CARDINAL_DIR.UP && keyInput.pressed(DIK_UP)) ||
						(forwardDir === CARDINAL_DIR.DOWN && keyInput.pressed(DIK_DOWN)) ||
						(forwardDir === CARDINAL_DIR.LEFT && keyInput.pressed(DIK_LEFT)) ||
						(forwardDir === CARDINAL_DIR.RIGHT && keyInput.pressed(DIK_RIGHT))
					) {
						dirSpeedup = true;
					}
				} else {
					if (keyInput.pressed(DIK_DOWN)) dirSlowdown = true;
					if (keyInput.pressed(DIK_UP)) dirSpeedup = true;
				}
			}

			const canControl =
				!chatTyping &&
				!gameMenu.isOpen() &&
				!isSpectating &&
				!portraitPaused &&
				!isSessionSummary &&
				!isWormOutro &&
				currentReactorPhase !== REACTOR_PHASE.RESTORING_CITY;
			const slowdownHeld = canControl && (
				keyInput.pressed(DIK_GAMEPAD_LT) ||
				dirSlowdown ||
				derezRewindButtonHeld
			);
			const speedupHeld = canControl && (keyInput.pressed(DIK_GAMEPAD_RT) || dirSpeedup);
			localVehicle!.localBrakingInput =
				!isSpectating && localVehicle!.state === VEHICLE_STATE.DRIVING && slowdownHeld;

			if (!isSpectating) {
				if (localVehicle!.state === VEHICLE_STATE.DRIVING || localVehicle!.state === VEHICLE_STATE.REWINDING) {
					if (
						turnDir !== 0 ||
						targetDir !== null ||
						jump ||
						slowdownHeld !== lastSentSlowdown ||
						speedupHeld !== lastSentSpeedup
					) {
						lastSentSlowdown = slowdownHeld;
						lastSentSpeedup = speedupHeld;
						netClient.sendInput({
							turnDir,
							targetDir,
							jump,
							strafe,
							slowdown: slowdownHeld,
							speedup: speedupHeld
						});
					}
				} else if (localVehicle!.state === VEHICLE_STATE.MATERIALIZING) {
					const inPostCrashCooldown = performance.now() - lastPostCrashActionTime < 250;
					const isParkedPreLaunch =
						currentReactorPhase === REACTOR_PHASE.MINIGAME_ACTIVE &&
						(currentMinigameFlags & MINIGAME_FLAG_RACE_STARTED) === 0;
					if (inPostCrashCooldown || isParkedPreLaunch) {
						keyInput.consume(DIK_SPACE);
					} else if (jump) {
						netClient.sendSkipMaterialize();
					}
				} else if (localVehicle!.state === VEHICLE_STATE.DEREZ) {
					const inPostCrashCooldown = (performance.now() - lastPostCrashActionTime < 250) || !localVehicle!.canRequestRespawn();
					if (inPostCrashCooldown) {
						keyInput.consume(DIK_SPACE);
						keyInput.consume(DIK_RETURN);
					} else if (canControl && (keyInput.toggled(DIK_SPACE) || keyInput.toggled(DIK_RETURN))) {
						lastPostCrashActionTime = performance.now();
						keyInput.consume(DIK_SPACE);
						keyInput.consume(DIK_RETURN);
						netClient.sendRespawn();
					}
					if (slowdownHeld !== lastSentSlowdown) {
						lastSentSlowdown = slowdownHeld;
						netClient.sendInput({
							turnDir: 0,
							targetDir: null,
							jump: false,
							strafe: false,
							slowdown: slowdownHeld,
							speedup: false
						});
					}
				}
			}

			// Render every vehicle on the shared authoritative timeline
			const renderTick = tickClock.getRenderTick(nowMs);
			localVehicle!.update(renderTick, simDt);
			for (const entry of remotePlayers.values()) {
				entry.vehicleObj.update(renderTick, simDt);
			}

			// Push active driving/rewinding vehicles into the greenery aerodynamic wake simulation
			let wakeCount = 0;
			const pushVehicleWake = (v: Vehicle): void => {
				if (v.state !== VEHICLE_STATE.DRIVING && v.state !== VEHICLE_STATE.REWINDING) return;
				const spd = Math.abs(v.speed);
				if (spd < 1.5) return;
				const sign = v.state === VEHICLE_STATE.REWINDING ? -1.0 : 1.0;
				scratchWakeFwd.set(0, 0, sign).applyQuaternion(v.getObject().quaternion);
				const horiz = Math.hypot(scratchWakeFwd.x, scratchWakeFwd.z);
				if (horiz < 1e-4) return;
				const invH = spd / horiz;
				let slot = greeneryWakeSources[wakeCount];
				if (!slot) {
					slot = { x: 0, y: 0, z: 0, vx: 0, vz: 0 };
					greeneryWakeSources[wakeCount] = slot;
				}
				slot.x = v.position.x;
				slot.y = v.position.y;
				slot.z = v.position.z;
				slot.vx = scratchWakeFwd.x * invH;
				slot.vz = scratchWakeFwd.z * invH;
				wakeCount++;
			};
			if (!isSpectating && localVehicle) {
				pushVehicleWake(localVehicle);
			}
			for (const entry of remotePlayers.values()) {
				pushVehicleWake(entry.vehicleObj);
			}
			neonCity.updateGreeneryWake(simDt, greeneryWakeSources, wakeCount);

			// Keep parked vehicles 100% solid & visible while smoothly fading & clearing trails for early finishers and round outro
			const updateParkedTrailFade = (v: Vehicle): void => {
				if (v.state === VEHICLE_STATE.SPECTATING) return;
				if (v.getFadeAlpha() < 0.999) {
					v.setFadeAlpha(1.0);
				}
				if (currentReactorPhase === REACTOR_PHASE.MINIGAME_OUTRO_POWERUP || isWormOutro) {
					const outroFade = Math.max(0.0, 1.0 - currentCollapseElapsedSec / 0.85);
					const nextOp = Math.min(v.getTrailOpacity(), outroFade);
					if (nextOp > 0.01) {
						v.setTrailOpacity(nextOp);
					} else if (v.wallGroup.visible) {
						v.clearTrailKeepPose();
						v.setTrailOpacity(0.0);
						v.wallGroup.visible = false;
					}
				} else if (
					currentReactorPhase === REACTOR_PHASE.SESSION_SUMMARY ||
					currentReactorPhase === REACTOR_PHASE.RESTORING_CITY
				) {
					if (v.wallGroup.visible || v.getTrailOpacity() > 0.0) {
						v.clearTrailKeepPose();
						v.setTrailOpacity(0.0);
						v.wallGroup.visible = false;
					}
				} else if (currentReactorPhase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE) {
					if (v.finishedMinigame) {
						if (v.wallGroup.visible || v.getTrailOpacity() > 0.0) {
							v.clearTrailKeepPose();
							v.setTrailOpacity(0.0);
							v.wallGroup.visible = false;
						}
					} else {
						if (!v.wallGroup.visible) {
							v.wallGroup.visible = true;
						}
						if (v.getTrailOpacity() < 0.999) {
							v.setTrailOpacity(1.0);
						}
					}
				} else if (currentReactorPhase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC) {
					if (v.finishedMinigame) {
						if (v.wallGroup.visible || v.getTrailOpacity() > 0.0) {
							v.clearTrailKeepPose();
							v.setTrailOpacity(0.0);
							v.wallGroup.visible = false;
						}
					}
				} else if (currentReactorPhase === REACTOR_PHASE.MINIGAME_ACTIVE) {
					if (v.finishedMinigame) {
						const nextOp = Math.max(0.0, v.getTrailOpacity() - simDt / 0.85);
						if (nextOp > 0.01) {
							v.setTrailOpacity(nextOp);
						} else if (v.wallGroup.visible) {
							v.clearTrailKeepPose();
							v.setTrailOpacity(0.0);
							v.wallGroup.visible = false;
						}
					} else {
						if (!v.wallGroup.visible) {
							v.wallGroup.visible = true;
						}
						if (v.getTrailOpacity() < 0.999) {
							v.setTrailOpacity(1.0);
						}
					}
				} else if (!CINEMATIC_TRAIL_WIPE_CONFIG.has(currentReactorPhase)) {
					if (!v.wallGroup.visible) {
						v.wallGroup.visible = true;
					}
					if (v.getTrailOpacity() < 0.999) {
						v.setTrailOpacity(1.0);
					}
				}
			};
			updateParkedTrailFade(localVehicle!);
			for (const entry of remotePlayers.values()) {
				updateParkedTrailFade(entry.vehicleObj);
			}

			let spectatedEntry = isSpectating && spectatedPlayerId !== null ? remotePlayers.get(spectatedPlayerId) : undefined;
			if (isSpectating && !spectatedEntry) {
				const targets = getSpectatableTargets();
				if (targets.length > 0) {
					bindSpectateTarget(targets[0], false);
					vehicleCamera.snapToTarget();
					spectatedEntry = spectatedPlayerId !== null ? remotePlayers.get(spectatedPlayerId) : undefined;
				}
			}
			const activeViewVehicle = spectatedEntry ? spectatedEntry.vehicleObj : localVehicle!;
			const activeViewPlayerId = spectatedEntry ? spectatedEntry.playerId : netClient.getLocalPlayerId();
			seekerFlock.update(simDt, activeViewPlayerId, isWormPhase(currentReactorPhase));
			creatureShow.update(simDt, activeViewPlayerId, currentMinigameRound, isWormPhase(currentReactorPhase));

			const isMinigameOutro = currentReactorPhase === REACTOR_PHASE.MINIGAME_OUTRO_POWERUP;
			const isMinigameFinisherWatch =
				currentReactorPhase === REACTOR_PHASE.MINIGAME_ACTIVE &&
				Boolean(activeViewVehicle?.finishedMinigame);
			const isRestoreKeyFinisherWatch =
				currentReactorPhase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE &&
				Boolean(activeViewVehicle?.finishedMinigame);
			const isRestoringCity = currentReactorPhase === REACTOR_PHASE.RESTORING_CITY;
			const isDroneCinematic =
				isCinematicPhase(currentReactorPhase) ||
				isMinigameOutro ||
				isWormOutro ||
				isMinigameFinisherWatch ||
				isRestoreKeyFinisherWatch ||
				isRestoringCity ||
				isSessionSummary;
			const droneProgress = isMinigameOutro
				? Math.max(0.0, Math.min(1.0, currentCollapseElapsedSec / SQUARE_POWERUP_DURATION))
				: isWormOutro
					? Math.max(0.0, Math.min(1.0, currentCollapseElapsedSec / WORM_OUTRO_RESTORE_DURATION_SEC))
					: isRestoringCity
						? Math.max(0.0, Math.min(1.0, currentCollapseElapsedSec / CITY_RESTORE_DURATION))
						: isSessionSummary
							? Math.max(0.0, Math.min(1.0, currentCollapseElapsedSec / SESSION_SUMMARY_DURATION))
							: currentCinematicProgress;
			scratchMinigameDroneTarget.arcActive = false;
			if (currentReactorPhase === REACTOR_PHASE.MINIGAME_INTRO_CINEMATIC) {
				const spireInfo = neonCity.getActiveMinigameSpireForPlayer(activeViewPlayerId);
				if (spireInfo) {
					scratchMinigameDroneTarget.spireX = spireInfo.worldX;
					scratchMinigameDroneTarget.spireZ = spireInfo.worldZ;
				} else if (currentMinigameRound < MINIGAME_ROUND_COUNT) {
					const spec = PERIMETER_MINIGAMES[currentMinigameRound];
					const sq = spec ? GRID_SQUARES[spec.spireSquares[0]] : GRID_SQUARES[0];
					scratchMinigameDroneTarget.spireX = sq.centerX;
					scratchMinigameDroneTarget.spireZ = sq.centerZ;
				}
			} else if (isMinigameFinisherWatch && currentMinigameRound < MINIGAME_ROUND_COUNT) {
				// Frame the 3 spire squares of the active race so early finishers can watch remaining racers finish
				const spec = PERIMETER_MINIGAMES[currentMinigameRound];
				if (spec) {
					let minX = Infinity;
					let maxX = -Infinity;
					let minZ = Infinity;
					let maxZ = -Infinity;
					for (let k = 0; k < spec.spireSquares.length; k++) {
						const sq = GRID_SQUARES[spec.spireSquares[k]];
						if (!sq) continue;
						minX = Math.min(minX, sq.minX);
						maxX = Math.max(maxX, sq.maxX);
						minZ = Math.min(minZ, sq.minZ);
						maxZ = Math.max(maxZ, sq.maxZ);
					}
					const colSpec = POWER_COLLECTORS[spec.collectorIndex];
					if (isFinite(minX) && isFinite(maxX)) {
						scratchMinigameDroneTarget.watchCenterX = (minX + maxX) * 0.5;
						scratchMinigameDroneTarget.watchCenterZ = (minZ + maxZ) * 0.5;
						scratchMinigameDroneTarget.watchSpanX = Math.max(260.0, maxX - minX + 30.0);
						scratchMinigameDroneTarget.watchSpanZ = Math.max(240.0, maxZ - minZ + 30.0);
					}
					if (colSpec) {
						scratchMinigameDroneTarget.collectorX = colSpec.worldX;
						scratchMinigameDroneTarget.collectorY = POWER_COLLECTOR_IMPACT_Y;
						scratchMinigameDroneTarget.collectorZ = colSpec.worldZ;
					}
				}
				const flying = neonCity.getFlyingMinigameSpirePos(activeViewPlayerId);
				if (flying) {
					scratchMinigameDroneTarget.arcActive = true;
					scratchMinigameDroneTarget.arcX = flying.x;
					scratchMinigameDroneTarget.arcY = flying.y;
					scratchMinigameDroneTarget.arcZ = flying.z;
					scratchMinigameDroneTarget.collectorX = flying.targetX;
					scratchMinigameDroneTarget.collectorY = flying.targetY;
					scratchMinigameDroneTarget.collectorZ = flying.targetZ;
				}
			} else if (isMinigameOutro) {
				const riseBounds = neonCity.getMinigameRisingBounds();
				if (riseBounds) {
					scratchMinigameDroneTarget.risingSquareX = riseBounds.centerX;
					scratchMinigameDroneTarget.risingSquareZ = riseBounds.centerZ;
					scratchMinigameDroneTarget.risingSpanX = riseBounds.spanX;
					scratchMinigameDroneTarget.risingSpanZ = riseBounds.spanZ;
					scratchMinigameDroneTarget.collectorX = riseBounds.collectorX;
					scratchMinigameDroneTarget.collectorY = POWER_COLLECTOR_IMPACT_Y;
					scratchMinigameDroneTarget.collectorZ = riseBounds.collectorZ;
				}
				const flying = neonCity.getFlyingMinigameSpirePos(activeViewPlayerId);
				if (flying) {
					scratchMinigameDroneTarget.arcActive = true;
					scratchMinigameDroneTarget.arcX = flying.x;
					scratchMinigameDroneTarget.arcY = flying.y;
					scratchMinigameDroneTarget.arcZ = flying.z;
					scratchMinigameDroneTarget.collectorX = flying.targetX;
					scratchMinigameDroneTarget.collectorY = flying.targetY;
					scratchMinigameDroneTarget.collectorZ = flying.targetZ;
				}
			} else if (isWormOutro) {
				const wormTarget = neonCity.getWormOutroRestoreTarget();
				if (wormTarget) {
					scratchMinigameDroneTarget.collectorX = wormTarget.collectorX;
					scratchMinigameDroneTarget.collectorY = POWER_COLLECTOR_IMPACT_Y;
					scratchMinigameDroneTarget.collectorZ = wormTarget.collectorZ;
				}
				const flying = neonCity.getFlyingMinigameSpirePos(activeViewPlayerId);
				if (flying) {
					scratchMinigameDroneTarget.arcActive = true;
					scratchMinigameDroneTarget.arcX = flying.x;
					scratchMinigameDroneTarget.arcY = flying.y;
					scratchMinigameDroneTarget.arcZ = flying.z;
					scratchMinigameDroneTarget.collectorX = flying.targetX;
					scratchMinigameDroneTarget.collectorY = flying.targetY;
					scratchMinigameDroneTarget.collectorZ = flying.targetZ;
				}
			}
			vehicleCamera.setDroneCinematic(
				isDroneCinematic,
				currentReactorPhase,
				droneProgress,
				neonCity.getReactorCenterWorldY(),
				scratchMinigameDroneTarget
			);
			vehicleCamera.setTarget(activeViewVehicle.getObject(), activeViewVehicle.getVehicleType(), false);
			vehicleCamera.setAspect(getAspect());
			const hasFollowingSeeker = seekerFlock.getFollowingSeekerPose(activeViewPlayerId, scratchSeekerPose);
			vehicleCamera.setSeekerPose(hasFollowingSeeker ? scratchSeekerPose : null);
			const activeViewSpeed =
				activeViewVehicle.state === VEHICLE_STATE.DRIVING ||
				activeViewVehicle.state === VEHICLE_STATE.REWINDING
					? Math.abs(activeViewVehicle.speed)
					: 0.0;
			if (vehicleCamera.isSeekerLengthenCinematicActive()) {
				if (activeViewVehicle.state !== VEHICLE_STATE.DRIVING) {
					vehicleCamera.cancelSeekerLengthenCinematic(true);
				} else {
					vehicleCamera.syncSeekerLengthenCinematic(activeViewVehicle.getSeekerCinematicElapsedSec());
				}
			}
			const cameraLockedByCinematic = isDroneCinematic || vehicleCamera.isSeekerLengthenCinematicActive();
			vehicleCamera.animate(
				!cameraLockedByCinematic && !gameMenu.isOpen() && !chatTyping && keyInput.toggled(DIK_COMMA),
				!cameraLockedByCinematic && !gameMenu.isOpen() && !chatTyping && keyInput.toggled(DIK_PERIOD),
				dt,
				!isSpectating && activeViewVehicle.state === VEHICLE_STATE.MATERIALIZING,
				activeViewVehicle.materializeFraction,
				activeViewVehicle.getVehicleType(),
				activeViewSpeed
			);
			seekerFlock.setHiddenPovPlayerId(vehicleCamera.isInsideSeekerPov() ? activeViewPlayerId : 0);

			const localPlayerIdForHud = netClient.getLocalPlayerId();
			let keysTotal = 0;
			let keysCollected = 0;
			let localKeyAssigned = false;
			let localKeyCollected = false;
			for (let i = 0; i < currentSwitchKeys.length; i++) {
				const sk = currentSwitchKeys[i];
				if (sk.ownerId > 0) {
					keysTotal++;
					if (sk.collected) keysCollected++;
					if (!isSpectating && sk.ownerId === localPlayerIdForHud) {
						localKeyAssigned = true;
						localKeyCollected = sk.collected;
					}
				}
			}

			const hudMagStats = neonCity.getMagneticStats();
			const hudSpireStats = isMinigamePhase(currentReactorPhase)
				? neonCity.getMinigameSpireCountForPlayer(localPlayerIdForHud)
				: neonCity.getRestoreSpireCountForPlayer(localPlayerIdForHud);
			const hudWormStats = isWormPhase(currentReactorPhase)
				? neonCity.getWormStats()
				: null;

			const mothDrainFrac =
				isWormPhase(currentReactorPhase) && creatureShow.isMothAttachedTo(activeViewPlayerId)
					? MathUtils.clamp(
							(activeViewVehicle.getTrailLengthLimit() - FLOOR_TRAIL_LENGTH) /
								(MAX_TRAIL_LENGTH - FLOOR_TRAIL_LENGTH),
							0,
							1
						)
					: null;

			minigameHud.syncState({
				visible: !isSessionSummary && !portraitPaused,
				phase: currentReactorPhase,
				round: currentMinigameRound,
				flags: currentMinigameFlags,
				timerSec: currentMinigameTimerSec,
				collapseElapsedSec: currentCollapseElapsedSec,
				finishedLocal: !isSpectating && Boolean(localVehicle?.finishedMinigame),
				isSpectating,
				localKeyAssigned,
				localKeyCollected,
				keysCollected,
				keysTotal,
				magnetronsCollected: hudMagStats.pickedUp,
				magnetronsTotal: hudMagStats.total,
				spiresCollected: hudSpireStats.collected,
				spiresTotal: hudSpireStats.total || SPIRES_PER_MINIGAME,
				wormsCollected: hudWormStats ? hudWormStats.collected : 0,
				wormsTotal: hudWormStats ? hudWormStats.total : 0,
				wormsActiveCount: hudWormStats ? hudWormStats.activeWormCount : 0,
				wormsSpireCount: hudWormStats ? hudWormStats.activeSpireCount : 0,
				wormsHint: creatureShow.getUrgentHint(activeViewPlayerId) || compassHud.getObjectiveHint(),
				mothDrainFrac
			});
			const activePromptMode = keyInput.getActivePromptMode(mobileDevice);

			sessionSummaryHud.syncCountdown(
				isSessionSummary && !gameMenu.isOpen() && !portraitPaused,
				currentCollapseElapsedSec,
				netClient.getLocalPlayerId(),
				activePromptMode
			);

			// Chat resume prompt (desktop only; Spectate & Post-Crash overlays are unified across all platforms via SpectateHUD & DerezHUD)
			if (respawnPrompt) {
				if (!mobileDevice && chatTyping && !gameMenu.isOpen()) {
					const chatHtml = '<div style="text-align:center"><kbd>Esc</kbd> Resume</div>';
					if (respawnPrompt.innerHTML !== chatHtml) {
						respawnPrompt.innerHTML = chatHtml;
					}
					respawnPrompt.classList.remove('prompt-hidden');
				} else {
					respawnPrompt.classList.add('prompt-hidden');
				}
			}

			syncTopRightActions();

			spectateHud?.syncState({
				visible: !isSessionSummary && isSpectating && !gameMenu.isOpen() && !portraitPaused && !chatTyping,
				spectatedName: spectatedEntry ? spectatedEntry.name : '',
				spectatedColor: spectatedEntry ? spectatedEntry.color : 0x00ffff,
				spectatableCount: isSpectating ? getSpectatableTargets().length : 0,
				joinPrompt: activePromptMode
			});

			let rewindArrow = '↓';
			if (vehicleCamera.isOverhead() && localVehicle) {
				const currentDir = localVehicle.getCardinalDir();
				const oppositeDir = ((currentDir + 2) % 4) as CARDINAL_DIR;
				if (oppositeDir === CARDINAL_DIR.UP) {
					rewindArrow = '↑';
				} else if (oppositeDir === CARDINAL_DIR.DOWN) {
					rewindArrow = '↓';
				} else if (oppositeDir === CARDINAL_DIR.LEFT) {
					rewindArrow = '←';
				} else if (oppositeDir === CARDINAL_DIR.RIGHT) {
					rewindArrow = '→';
				}
			}
			const isRewindingNow =
				(localVehicle !== null && localVehicle.state === VEHICLE_STATE.REWINDING) ||
				derezRewindButtonHeld;
			const canRespawnNow =
				isDerez &&
				localVehicle !== null &&
				performance.now() - lastPostCrashActionTime >= 250 &&
				localVehicle.canRequestRespawn();
			const showDerezHud =
				!isSessionSummary &&
				!isRestoringCity &&
				!isWormOutro &&
				!gameMenu.isOpen() &&
				!portraitPaused &&
				!chatTyping &&
				!isSpectating &&
				(isDerez || isRewindingNow);
			derezHud?.syncState({
				visible: showDerezHud,
				isRewinding: isRewindingNow,
				canRespawn: canRespawnNow,
				promptMode: activePromptMode,
				rewindArrow
			});

			const showDrivingControlsHud =
				!mobileDevice &&
				!isSpectating &&
				!isSessionSummary &&
				!isDroneCinematic &&
				!gameMenu.isOpen() &&
				!chatTyping &&
				!portraitPaused &&
				localVehicle !== null &&
				localVehicle.state === VEHICLE_STATE.DRIVING &&
				!localVehicle.finishedMinigame;
			drivingControlsHud?.syncState({
				visible: showDrivingControlsHud,
				promptMode: activePromptMode === 'gamepad' ? 'gamepad' : 'keyboard',
				isOverhead: vehicleCamera.isOverhead()
			});

			if (mobileControls) {
				mobileControls.syncState({
					inGame: !isSessionSummary,
					menuOpen: gameMenu.isOpen(),
					submenuOpen: gameMenu.isSubmenuOpen(),
					isSpectating,
					vehicleState: localVehicle ? localVehicle.state : VEHICLE_STATE.DRIVING,
					canRespawn: canRespawnNow
				});
			}

			// Update top-right camera-relative opponent compass
			const activeCam = vehicleCamera.getActiveCamera();
			let camFwdX = 0.0;
			let camFwdZ = -1.0;
			if (!vehicleCamera.isOverhead()) {
				activeCam.getWorldDirection(camDirVec);
				camFwdX = camDirVec.x;
				camFwdZ = camDirVec.z;
			}
			opponentsList.length = 0;
			for (const entry of remotePlayers.values()) {
				if (spectatedEntry && entry.playerId === spectatedEntry.playerId) continue;
				if (entry.state === VEHICLE_STATE.SPECTATING) continue;
				opponentsList.push({
					playerId: entry.playerId,
					name: entry.name,
					color: entry.color,
					worldX: entry.vehicleObj.position.x,
					worldZ: entry.vehicleObj.position.z,
					state: entry.state
				});
			}
			compassHud.update(
				activeViewVehicle.position.x,
				activeViewVehicle.position.z,
				activeViewVehicle.currentColor.getHex(),
				camFwdX,
				camFwdZ,
				opponentsList,
				isDroneCinematic || gameMenu.isOpen()
			);

			const objTarget = compassHud.getResolvedObjectiveTarget();
			const showFloorArrow =
				objTarget.visible &&
				!isSessionSummary &&
				activeViewVehicle.state !== VEHICLE_STATE.SPECTATING &&
				activeViewVehicle.getFadeAlpha() > 0.01;
			floorObjectiveArrow.update(
				activeViewVehicle.position.x,
				activeViewVehicle.position.z,
				objTarget.dx,
				objTarget.dz,
				objTarget.dist,
				objTarget.colorHex,
				showFloorArrow,
				dt
			);

			// Feed resolved objective yaw to active vehicle (e.g. Rover top turret) and remote Rovers
			activeViewVehicle.setObjectiveWorldYaw(
				objTarget.visible && objTarget.dist > 1e-4 ? Math.atan2(objTarget.dx, objTarget.dz) : null
			);
			for (const entry of remotePlayers.values()) {
				const rv = entry.vehicleObj;
				if (rv === activeViewVehicle || rv.getVehicleType() !== 'ROVER') continue;
				const personalObj = isMinigamePhase(currentReactorPhase)
					? neonCity.getActiveMinigameSpireForPlayer(entry.playerId)
					: neonCity.getActiveKeyForPlayer(entry.playerId);
				const mothCollector = creatureShow.getMothCollectorObjective(entry.playerId, currentMinigameRound);
				if (personalObj) {
					rv.setObjectiveWorldYaw(
						Math.atan2(personalObj.worldX - rv.position.x, personalObj.worldZ - rv.position.z)
					);
				} else if (mothCollector) {
					rv.setObjectiveWorldYaw(
						Math.atan2(mothCollector.worldX - rv.position.x, mothCollector.worldZ - rv.position.z)
					);
				} else {
					let bestD2 = Infinity;
					let bestYaw: number | null = null;
					const consider = (tx: number, tz: number): void => {
						const dx = tx - rv.position.x;
						const dz = tz - rv.position.z;
						const d2 = dx * dx + dz * dz;
						if (d2 > 1e-4 && d2 < bestD2) {
							bestD2 = d2;
							bestYaw = Math.atan2(dx, dz);
						}
					};
					for (const p of neonCity.getActivePickupPlacements(entry.playerId)) consider(p.worldX, p.worldZ);
					for (const c of creatureShow.getObjectives(entry.playerId)) consider(c.worldX, c.worldZ);
					rv.setObjectiveWorldYaw(bestYaw);
				}
			}

			// When faded out after mini-game or spectating, do not render the vehicle
			if (isSpectating || localVehicle!.state === VEHICLE_STATE.SPECTATING || localVehicle!.getFadeAlpha() <= 0.01) {
				localVehicle!.root.visible = false;
				localVehicle!.wallGroup.visible = false;
			} else {
				localVehicle!.root.visible = true;
			}
			for (const entry of remotePlayers.values()) {
				const rv = entry.vehicleObj;
				if (entry.state === VEHICLE_STATE.SPECTATING || rv.state === VEHICLE_STATE.SPECTATING || rv.getFadeAlpha() <= 0.01) {
					rv.root.visible = false;
					rv.wallGroup.visible = false;
				} else {
					rv.root.visible = true;
				}
			}

			// Sync live vehicles with the Reactor no-trail forcefield shader & pass-through post-FX
			const ffList: { id: number; x: number; y: number; z: number; r: number; g: number; b: number; isViewed: boolean }[] = [];
			if (
				localVehicle &&
				!isSpectating &&
				localVehicle.state !== VEHICLE_STATE.SPECTATING &&
				localVehicle.state !== VEHICLE_STATE.DEREZ &&
				localVehicle.state !== VEHICLE_STATE.EXPLODING &&
				localVehicle.getFadeAlpha() > 0.01
			) {
				ffList.push({
					id: netClient.getLocalPlayerId() || 1,
					x: localVehicle.position.x,
					y: localVehicle.position.y,
					z: localVehicle.position.z,
					r: localVehicle.currentColor.r,
					g: localVehicle.currentColor.g,
					b: localVehicle.currentColor.b,
					isViewed: activeViewVehicle === localVehicle
				});
			}
			for (const entry of remotePlayers.values()) {
				const rv = entry.vehicleObj;
				if (
					entry.state !== VEHICLE_STATE.SPECTATING &&
					rv.state !== VEHICLE_STATE.SPECTATING &&
					rv.state !== VEHICLE_STATE.DEREZ &&
					rv.state !== VEHICLE_STATE.EXPLODING &&
					rv.getFadeAlpha() > 0.01
				) {
					ffList.push({
						id: entry.playerId,
						x: rv.position.x,
						y: rv.position.y,
						z: rv.position.z,
						r: rv.currentColor.r,
						g: rv.currentColor.g,
						b: rv.currentColor.b,
						isViewed: activeViewVehicle === rv
					});
				}
			}
			neonCity.updateReactorForcefieldVehicles(ffList, simDt, triggerForcefieldPassThroughEffect);
			updateForcefieldPassThroughEffect(simDt);

			// Update GPU line-of-sight building/structure occlusion cutout around viewed vehicle or cinematic focal point
			let cutoutEnabled = false;
			let cutoutTargetX = activeViewVehicle.position.x;
			let cutoutTargetY = activeViewVehicle.position.y + 1.8;
			let cutoutTargetZ = activeViewVehicle.position.z;
			let cutoutOptions:
				| { innerRadius?: number; outerRadius?: number; excludeSecondTier?: boolean }
				| undefined;
			if (isDroneCinematic) {
				const droneCutout = vehicleCamera.getDroneLosCutoutTarget(losCutoutTargetVec);
				if (droneCutout.active) {
					cutoutEnabled = true;
					cutoutTargetX = losCutoutTargetVec.x;
					cutoutTargetY = losCutoutTargetVec.y;
					cutoutTargetZ = losCutoutTargetVec.z;
					cutoutOptions = droneCutout;
				}
			} else if (vehicleCamera.isSeekerLengthenCinematicActive()) {
				const seekerCutout = vehicleCamera.getSeekerCinematicLosCutoutTarget(losCutoutTargetVec);
				if (seekerCutout.active) {
					cutoutEnabled = true;
					cutoutTargetX = losCutoutTargetVec.x;
					cutoutTargetY = losCutoutTargetVec.y;
					cutoutTargetZ = losCutoutTargetVec.z;
					cutoutOptions = seekerCutout;
				}
			} else {
				cutoutEnabled =
					!isSessionSummary &&
					activeViewVehicle.state !== VEHICLE_STATE.SPECTATING &&
					activeViewVehicle.getFadeAlpha() > 0.01;
			}
			neonCity.updateCameraOcclusionCutout(
				activeCam,
				cutoutTargetX,
				cutoutTargetY,
				cutoutTargetZ,
				cutoutEnabled,
				dt,
				cutoutOptions
			);

			// Sync radial lens distortion around reactor core and render scene with post-processing
			setReactorRadialDistortion(
				neonCity.isReactorVisualPowered(),
				0,
				neonCity.getReactorCenterWorldY(),
				0,
				24.0,
				0.78 * neonCity.getReactorGlowIntensity(),
				distortionElapsedSec
			);
			renderScene(scene, activeCam);

			// 3D spatial sound: listener follows the active camera; reactor synth tracks reactor 3D height & power state
			soundFX.setReactorSoundState(neonCity.isReactorVisualPowered(), neonCity.getReactorCenterWorldY());

			// 3D spatial sound: listener follows the active camera; engine voices follow vehicles
			if (vehicleCamera.isOverhead()) {
				listenerPosVec.set(activeViewVehicle.position.x, activeViewVehicle.position.y + 18, activeViewVehicle.position.z);
				listenerFwdVec.set(0, -1, 0);
				listenerUpVec.set(0, 0, -1);
			} else {
				activeCam.getWorldPosition(listenerPosVec);
				activeCam.getWorldDirection(listenerFwdVec);
				activeCam.getWorldQuaternion(listenerQuat);
				listenerUpVec.set(0, 1, 0).applyQuaternion(listenerQuat);
			}
			soundFX.updateListener(listenerPosVec, listenerFwdVec, listenerUpVec);
			soundFX.updateVehicle(localVehicle!, {
				state: localVehicle!.state,
				position: localVehicle!.position,
				cardinalDir: localVehicle!.getCardinalDir(),
				speed: simFrozen ? 0.0 : localVehicle!.speed,
				boosted: localVehicle!.speedpadBoosted,
				airborne: localVehicle!.isAirBorn(),
				materializeFraction: localVehicle!.materializeFraction,
				isLocal: !isSpectating
			}, dt);
			for (const entry of remotePlayers.values()) {
				const rv = entry.vehicleObj;
				soundFX.updateVehicle(rv, {
					state: rv.state,
					position: rv.position,
					cardinalDir: rv.getCardinalDir(),
					speed: simFrozen ? 0.0 : rv.speed,
					boosted: rv.speedpadBoosted,
					airborne: rv.isAirBorn(),
					materializeFraction: rv.materializeFraction,
					isLocal: Boolean(spectatedEntry && entry.playerId === spectatedEntry.playerId)
				}, dt);
			}
			soundFX.update(dt);

			// FPS counter
			updateFps(dt);
		});
	});
}

if (typeof window !== 'undefined') {
	const startApp = (): void => {
		main().catch((err) => console.error(err));
	};
	if (typeof document !== 'undefined' && document.readyState === 'loading') {
		window.addEventListener('DOMContentLoaded', startApp);
	} else {
		startApp();
	}
}
