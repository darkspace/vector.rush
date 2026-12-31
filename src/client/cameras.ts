/***********************************************************************************
Description: Camera manager for vector.rush using Three.js cameras.
***********************************************************************************/

import {
	Camera,
	Euler,
	MathUtils,
	Object3D,
	PerspectiveCamera,
	Vector3
} from 'three';
import {
	CINEMATIC_LOWERING_DURATION,
	CINEMATIC_LOWERING_FLY_BACK_DURATION,
	CINEMATIC_LOWERING_FLY_IN_DURATION,
	CINEMATIC_RESTORE_ARMS_DURATION,
	CINEMATIC_RESTORE_CHARGES_DURATION,
	CINEMATIC_RESTORE_CHARGES_FLY_BACK,
	CINEMATIC_RESTORE_CHARGES_FLY_IN,
	CINEMATIC_RESTORE_POWER_ON_DURATION,
	CINEMATIC_RESTORE_REACTOR_DURATION,
	CINEMATIC_RESTORE_REACTOR_FLY_IN,
	CINEMATIC_RESTORE_RETRACT_DURATION,
	CINEMATIC_RESTORE_TIER_RISE_DURATION,
	DEFAULT_SPEED_TIER,
	GRID_HALF_EXTENT,
	GRID_SPACING,
	MINIGAME_INTRO_DURATION,
	MINIGAME_INTRO_FLY_BACK_DURATION,
	MINIGAME_INTRO_FLY_TO_DURATION,
	PLAYER_BOOST_MULTIPLIER,
	REACTOR_PHASE,
	SEEKER_CINEMATIC_DURATION_SEC,
	SEEKER_CINEMATIC_GROW_SEC,
	SEEKER_CINEMATIC_RETURN_SEC,
	SPEEDPAD_BOOST_MULTIPLIER,
	SPEED_TIERS,
	SQUARE_POWERUP_DURATION,
	WORM_OUTRO_RESTORE_DURATION_SEC,
	getVehicleSpeedTier
} from '../shared/gridDefs.js';

export interface DroneLosCutoutTarget {
	active: boolean;
	innerRadius?: number;
	outerRadius?: number;
	excludeSecondTier?: boolean;
}

export interface MinigameDroneTarget {
	spireX?: number;
	spireZ?: number;
	risingSquareX?: number;
	risingSquareZ?: number;
	risingSpanX?: number;
	risingSpanZ?: number;
	/** South bird's-eye box center & spans (for early finishers watching active spire squares + collector). */
	watchCenterX?: number;
	watchCenterZ?: number;
	watchSpanX?: number;
	watchSpanZ?: number;
	/** Live arcing spire tracking point during the launch arc right after release. */
	arcActive?: boolean;
	arcX?: number;
	arcY?: number;
	arcZ?: number;
	/** Target Power Collector center in Square X+1 (used as seamless look fallback as spire impacts). */
	collectorX?: number;
	collectorY?: number;
	collectorZ?: number;
}

export interface SeekerCameraPose {
	/** World position of the Seeker's body root. */
	readonly position: Vector3;
	/** World velocity of the Seeker. */
	readonly velocity: Vector3;
	/** Seeker heading yaw (radians). */
	yaw: number;
	/** Seeker flight pitch (radians). */
	pitch: number;
	/** Seeker flight roll/bank (radians). */
	bank: number;
	/** Current distance behind the rider along the path. */
	gap: number;
	/** Current lateral offset from the rider's path. */
	lateral: number;
}

export enum CAMERA_MODE {
	FRONT_VIEW = 0,
	FAR_FOLLOW = 1,
	OVERHEAD = 2,
	SEEKER_VIEW = 3
}

export function getCameraModeName(mode: CAMERA_MODE): string {
	switch (mode) {
		case CAMERA_MODE.FRONT_VIEW:
			return 'Drone View';
		case CAMERA_MODE.FAR_FOLLOW:
			return 'Far Follow';
		case CAMERA_MODE.OVERHEAD:
			return 'Overhead';
		case CAMERA_MODE.SEEKER_VIEW:
			return 'Seeker View';
		default:
			return String(mode);
	}
}

// Materialization camera sweep parameters (unified circular arc for all vehicle types):
// Sweeps from front-right vantage (x=5.0, y=1.8, z=8.0) directly into FAR_FOLLOW_CAM_DEST (0, 16.6875, -24.86875)
const MATERIALIZE_CAM_R0 = 9.43398; // Math.hypot(5.0, 8.0)
const MATERIALIZE_CAM_PHI0 = Math.atan2(5.0, 8.0); // ~0.5586 rad (~32 deg)
const MATERIALIZE_CAM_PHI1 = Math.PI; // 180 deg (straight behind)

// Look-at height for camera tracking across all vehicle types (centered craft)
const VEHICLE_LOOK_Y = 2.0;

// Overhead camera altitude is ~3x the tallest building (~300 max height with towers/spires)
const OVERHEAD_CAM_ALTITUDE = 900.0;

export const PERSP_NEAR = 1.0;
export const PERSP_FAR = 1500.0;
const OVERHEAD_NEAR = 50.0;
const OVERHEAD_FAR = 1500.0;
const PERSP_FOV = 80.0;

// Chase view horizon at 1/3 from top of screen (2/3 from bottom => NDC y = +1/3):
// tan(downPitch) = (1/3) * tan(PERSP_FOV / 2) ≈ 0.27970 (~15.63 deg downward pitch)
const CHASE_HORIZON_NDC_Y = 1.0 / 3.0;
const CHASE_PITCH_TAN = CHASE_HORIZON_NDC_Y * Math.tan(MathUtils.degToRad(PERSP_FOV * 0.5));

export const FRONT_VIEW_CAM_DEST = new Vector3(0, 2.75, 7.0);
export const FRONT_VIEW_LOOK_Y = 1.35;
export const FRONT_VIEW_DISTANCE = Math.hypot(
	FRONT_VIEW_CAM_DEST.y - FRONT_VIEW_LOOK_Y,
	Math.abs(FRONT_VIEW_CAM_DEST.z)
);
const FRONT_DRONE_ORBIT_PERIOD_SEC = 18.0;

// Midpoint between former Close Follow (0, 7.5, -11.0) and previous Far Follow (0, 25.875, -38.7375)
export const FAR_FOLLOW_CAM_DEST = new Vector3(0, 16.6875, -24.86875);
export const FAR_FOLLOW_LOOK_Y = FAR_FOLLOW_CAM_DEST.y - Math.abs(FAR_FOLLOW_CAM_DEST.z) * CHASE_PITCH_TAN;
export const FAR_FOLLOW_DISTANCE = Math.hypot(
	FAR_FOLLOW_CAM_DEST.y - FAR_FOLLOW_LOOK_Y,
	Math.abs(FAR_FOLLOW_CAM_DEST.z)
);

const FOLLOW_CAM_CONFIG: Partial<
	Record<CAMERA_MODE, { dest: Vector3; distance: number; lookY: number; lockChaseHorizon: boolean }>
> = {
	[CAMERA_MODE.FRONT_VIEW]: {
		dest: FRONT_VIEW_CAM_DEST,
		distance: FRONT_VIEW_DISTANCE,
		lookY: FRONT_VIEW_LOOK_Y,
		lockChaseHorizon: false
	},
	[CAMERA_MODE.FAR_FOLLOW]: {
		dest: FAR_FOLLOW_CAM_DEST,
		distance: FAR_FOLLOW_DISTANCE,
		lookY: FAR_FOLLOW_LOOK_Y,
		lockChaseHorizon: true
	}
};

// Pre-allocated scratch vectors for zero-GC camera updates
const _scratchLocal = new Vector3();
const _scratchWorldCamDest = new Vector3();
const _scratchWorldDragTarget = new Vector3();
const _scratchChaseLook = new Vector3();
const _scratchDollyVec = new Vector3();
const _scratchDesiredPos = new Vector3();
const _scratchDronePos = new Vector3();
const _scratchDroneLook = new Vector3();
const _scratchReturnPos = new Vector3();
const _scratchReturnLook = new Vector3();
const _scratchBlendPos = new Vector3();
const _scratchBlendLook = new Vector3();
const _scratchArcLook = new Vector3();
const _scratchUpY = new Vector3(0, 1, 0);
const _scratchUpNorth = new Vector3(0, 0, -1);
const _scratchTransEuler = new Euler(0, 0, 0, 'YXZ');
const _scratchTransFwd = new Vector3();
const _scratchTransLookRel = new Vector3();
const _scratchTransPos = new Vector3();
const _scratchTransDir = new Vector3();
const _scratchVehFwd = new Vector3();

interface ModePose {
	pos: Vector3;
	look: Vector3;
	yaw: number;
	pitch: number;
	fov: number;
	near: number;
	far: number;
}

function createModePose(): ModePose {
	return {
		pos: new Vector3(),
		look: new Vector3(),
		yaw: 0.0,
		pitch: 0.0,
		fov: PERSP_FOV,
		near: PERSP_NEAR,
		far: PERSP_FAR
	};
}

const _scratchTargetPose: ModePose = createModePose();

function isOverheadMode(mode: CAMERA_MODE): boolean {
	return mode === CAMERA_MODE.OVERHEAD;
}

/** Extracts YXZ Euler (pitch, yaw) with roll=0 from a unit camera forward direction. */
function extractYawPitchFromForward(fwd: Vector3, fallbackYaw = 0.0): { yaw: number; pitch: number } {
	const fy = Math.max(-1.0, Math.min(1.0, fwd.y));
	const pitch = Math.asin(fy);
	const horiz = Math.hypot(fwd.x, fwd.z);
	const yaw = horiz > 1e-4 ? Math.atan2(-fwd.x, -fwd.z) : fallbackYaw;
	return { yaw, pitch };
}

/** Returns shortest signed angular delta in (-PI, PI] with deterministic +PI tie-break for 180-deg swings. */
function shortestYawDelta(fromYaw: number, toYaw: number): number {
	let d = toYaw - fromYaw;
	while (d > Math.PI) d -= Math.PI * 2.0;
	while (d <= -Math.PI) d += Math.PI * 2.0;
	if (Math.abs(Math.abs(d) - Math.PI) < 1e-3) {
		return Math.PI;
	}
	return d;
}

/** Unwraps `angle` to the closest 2*PI equivalent relative to `reference`. */
function unwrapAngleNear(angle: number, reference: number): number {
	let a = angle;
	while (a - reference > Math.PI) a -= Math.PI * 2.0;
	while (a - reference < -Math.PI) a += Math.PI * 2.0;
	return a;
}

function logLerp(a: number, b: number, t: number): number {
	if (a <= 1e-4 || b <= 1e-4) {
		return MathUtils.lerp(a, b, t);
	}
	return a * Math.pow(b / a, t);
}

function smoothstep01(t: number): number {
	const c = Math.max(0.0, Math.min(1.0, t));
	return c * c * (3.0 - 2.0 * c);
}

export interface DroneStabilizationConfig {
	/** Positional amplitude multiplier (meters; 1.0 for close-up drone, scaled up for high aerial shots). */
	readonly posScale: number;
	/** Look-target micro-float amplitude multiplier (meters). */
	readonly lookScale: number;
	/** Gimbal micro-roll multiplier (1.0 ≈ ±0.9° organic roll; add `extraRollRad` for sweep banking). */
	readonly rollScale: number;
	/** Frequency scale (1.0 for nimble close-up drone, lower for weighty high-altitude drones). */
	readonly freqScale: number;
	/** Minimum clamped camera Y after vertical bobbing. */
	readonly minY?: number;
}

/** Nimble low-altitude cinema drone (Front View chase sweep). */
export const DRONE_STABILIZE_FRONT_VIEW: DroneStabilizationConfig = {
	posScale: 1.0,
	lookScale: 1.0,
	rollScale: 1.0,
	freqScale: 1.0,
	minY: 1.45
};

/** Calm hovering drone for the title-screen idle framing. */
export const DRONE_STABILIZE_IDLE: DroneStabilizationConfig = {
	posScale: 0.45,
	lookScale: 0.25,
	rollScale: 0.5,
	freqScale: 0.55,
	minY: 1.5
};

/** Mid-altitude orbiting cinema drone (title 360° orbit, Reactor cinematics, RESTORING_CITY, Session Summary). */
export const DRONE_STABILIZE_ORBIT: DroneStabilizationConfig = {
	posScale: 2.2,
	lookScale: 1.0,
	rollScale: 0.72,
	freqScale: 0.48,
	minY: 8.0
};

/** High-altitude wide aerial drone (mini-game finisher watch, sector power-up, Reactor square waiting view). */
export const DRONE_STABILIZE_AERIAL: DroneStabilizationConfig = {
	posScale: 5.5,
	lookScale: 2.0,
	rollScale: 0.55,
	freqScale: 0.36,
	minY: 20.0
};

const _stabFwd = new Vector3();
const _stabRight = new Vector3();
const _stabUp = new Vector3();

/**
 * Adds layered incommensurate-frequency cinema-drone hover bobbing, radial breathing, lateral
 * micro-drift, and subtle gimbal aim float directly onto `camPos` and `lookTarget`.
 */
export function applyDroneStabilizationOffset(
	camPos: Vector3,
	lookTarget: Vector3,
	timeSec: number,
	cfg: DroneStabilizationConfig,
	weight = 1.0
): void {
	const w = Math.max(0.0, Math.min(1.0, weight));
	if (w <= 1e-4) return;

	_stabFwd.subVectors(lookTarget, camPos);
	if (_stabFwd.lengthSq() < 1e-6) return;
	_stabFwd.normalize();
	_stabRight.crossVectors(_stabFwd, _scratchUpY);
	if (_stabRight.lengthSq() < 1e-6) {
		_stabRight.set(1, 0, 0);
	} else {
		_stabRight.normalize();
	}

	const t = timeSec * cfg.freqScale;
	const posAmp = cfg.posScale * w;
	const lookAmp = cfg.lookScale * w;

	const radDrift = (0.42 * Math.sin(t * 0.93 + 1.1) + 0.15 * Math.sin(t * 2.47 + 2.6)) * posAmp;
	const latDrift = (0.32 * Math.sin(t * 1.19 + 2.3) + 0.12 * Math.sin(t * 2.83 + 0.7)) * posAmp;
	const bobY =
		(0.28 * Math.sin(t * 1.42 + 0.5) +
			0.13 * Math.sin(t * 3.15 + 1.8) +
			0.05 * Math.sin(t * 5.7 + 0.3)) *
		posAmp;

	camPos.addScaledVector(_stabFwd, -radDrift);
	camPos.addScaledVector(_stabRight, latDrift);
	camPos.y = Math.max(cfg.minY ?? 0.5, camPos.y + bobY);

	const lookRight = (0.16 * Math.sin(t * 1.31 + 1.4) + 0.06 * Math.sin(t * 3.4 + 0.2)) * lookAmp;
	const lookUp = (0.10 * Math.sin(t * 1.73 + 2.2) + 0.04 * Math.sin(t * 4.1 + 1.1)) * lookAmp;
	lookTarget.addScaledVector(_stabRight, lookRight);
	lookTarget.y += lookUp;
}

/**
 * Applies organic cinema-drone gimbal micro-roll (plus optional sweep bank `extraRollRad`)
 * around the view axis onto `upOut`, preserving any custom reference up vector already in `upOut`.
 */
export function applyDroneGimbalUp(
	camPos: Vector3,
	lookTarget: Vector3,
	upOut: Vector3,
	timeSec: number,
	cfg: DroneStabilizationConfig,
	weight = 1.0,
	extraRollRad = 0.0
): void {
	const w = Math.max(0.0, Math.min(1.0, weight));
	if (w <= 1e-4) return;

	_stabFwd.subVectors(lookTarget, camPos);
	if (_stabFwd.lengthSq() < 1e-6) return;
	_stabFwd.normalize();

	const refUp = upOut.lengthSq() > 1e-6 ? upOut : _scratchUpY;
	_stabRight.crossVectors(_stabFwd, refUp);
	if (_stabRight.lengthSq() < 1e-6) {
		_stabRight.crossVectors(_stabFwd, _scratchUpY);
		if (_stabRight.lengthSq() < 1e-6) return;
	}
	_stabRight.normalize();
	_stabUp.crossVectors(_stabRight, _stabFwd).normalize();

	const t = timeSec * cfg.freqScale;
	const rollRad =
		(extraRollRad +
			(0.011 * Math.sin(t * 2.15 + 0.9) + 0.005 * Math.sin(t * 4.6 + 2.0)) * cfg.rollScale) *
		w;
	upOut
		.copy(_stabUp)
		.multiplyScalar(Math.cos(rollRad))
		.addScaledVector(_stabRight, Math.sin(rollRad))
		.normalize();
}

/**
 * Full unified cinema-drone stabilization: applies multi-frequency position/look hover drift
 * followed by matching gimbal micro-roll onto `upOut`.
 */
export function applyDroneStabilization(
	camPos: Vector3,
	lookTarget: Vector3,
	upOut: Vector3,
	timeSec: number,
	cfg: DroneStabilizationConfig,
	weight = 1.0,
	extraRollRad = 0.0
): void {
	const w = Math.max(0.0, Math.min(1.0, weight));
	if (w <= 1e-4) return;
	applyDroneStabilizationOffset(camPos, lookTarget, timeSec, cfg, w);
	applyDroneGimbalUp(camPos, lookTarget, upOut, timeSec, cfg, w, extraRollRad);
}

export class CameraManager {
	private prevCameraMode: CAMERA_MODE = CAMERA_MODE.FAR_FOLLOW;
	private currCameraMode: CAMERA_MODE = CAMERA_MODE.FAR_FOLLOW;
	private closeFollowOnly = false;
	private trackObj: Object3D | null = null;
	private vehicleType = 'PROTOTYPE';
	private isMaterializing = true;
	private wasMaterializing = true;
	private materializeFraction = 0.0;
	private droneActive = false;
	private dronePhase: REACTOR_PHASE = REACTOR_PHASE.ELEVATED;
	private droneProgress = 0.0;
	private droneReactorWorldY = 20.0;
	private droneMinigameSpireX = 0.0;
	private droneMinigameSpireZ = 0.0;
	private droneRisingSqX = 0.0;
	private droneRisingSqZ = 0.0;
	private droneRisingSpanX = 276.0;
	private droneRisingSpanZ = 276.0;
	private droneWatchCenterX = 0.0;
	private droneWatchCenterZ = 0.0;
	private droneWatchSpanX = 320.0;
	private droneWatchSpanZ = 260.0;
	private droneArcActive = false;
	private droneHadInitialArc = false;
	private droneArcPos = new Vector3();
	private droneCollectorPos = new Vector3(0, 18.5, 0);
	private dronePhaseElapsedSec = 0.0;
	private droneStabilizeTime = 0.0;
	private droneStartedFromDrone = false;
	private lastDroneBasePos = new Vector3();
	private droneStartPos = new Vector3();
	private droneStartLook = new Vector3();
	private droneStartUp = new Vector3(0, 1, 0);
	private droneStartFov = 80.0;
	private droneStartFar = PERSP_FAR;

	private perspCamera: PerspectiveCamera;
	private overheadCamera: PerspectiveCamera;
	private aspect = 4.0 / 3.0;

	/* Smooth follow tracking points */
	private lookAtPos: Vector3 = new Vector3();
	private dragPos: Vector3 = new Vector3();
	private camPos: Vector3 = new Vector3();
	private lastRenderedLookAt: Vector3 = new Vector3();
	private chaseHorizonBlend = 1.0;
	private frontDroneTime = 0.0;
	private frontDroneAzimuth = 0.0;
	private frontDroneAzimuthInit = false;
	private frontDroneOmega = (Math.PI * 2.0) / FRONT_DRONE_ORBIT_PERIOD_SEC;
	private frontDroneDir = 1.0;
	private trackedVehicleSpeed = 0.0;

	/* Live following Seeker creature perspective state */
	private seekerAvailable = false;
	private seekerPos = new Vector3();
	private seekerVel = new Vector3();
	private seekerYaw = 0.0;
	private seekerPitch = 0.0;
	private seekerBank = 0.0;
	private seekerSmoothBank = 0.0;
	private seekerGap = 8.0;
	private seekerLateral = 0.0;
	private seekerLookInit = false;

	/* Seeker befriending trail-lengthening cinematic state (horizon-locked pull-out & smooth return) */
	private seekerCineActive = false;
	private seekerCineElapsedSec = 0.0;
	private seekerCineStartPos = new Vector3();
	private seekerCineStartLook = new Vector3();
	private seekerCineStartYaw = 0.0;
	private seekerCineStartPitch = 0.0;
	private seekerCineStartDist = 25.0;
	private seekerCineStartFov = PERSP_FOV;
	private seekerCineStartNear = PERSP_NEAR;
	private seekerCineStartFar = PERSP_FAR;
	private seekerCineTargetPos = new Vector3();
	private seekerCineTargetLook = new Vector3();
	private seekerCineTargetYaw = 0.0;
	private seekerCineTargetPitch = -Math.atan(CHASE_PITCH_TAN);
	private seekerCineTargetDist = 80.0;
	private seekerCineCenterPos = new Vector3();

	/* Smooth bidirectional view-mode transition state (supports all 5 modes + mid-flight interrupts) */
	private viewTransActive = false;
	private viewTransElapsed = 0.0;
	private viewTransDuration = 0.6;
	private viewTransFromPosRel = new Vector3();
	private viewTransFromLookRel = new Vector3();
	private viewTransFromDist = 12.0;
	private viewTransFromYaw = 0.0;
	private viewTransFromPitch = 0.0;
	private viewTransCurYaw = 0.0;
	private viewTransCurPitch = 0.0;
	private viewTransTargetYaw = 0.0;
	private viewTransFromFov = PERSP_FOV;
	private viewTransFromNear = PERSP_NEAR;
	private viewTransFromFar = PERSP_FAR;

	constructor(aspect = 4.0 / 3.0) {
		this.aspect = aspect;
		this.perspCamera = new PerspectiveCamera(PERSP_FOV, aspect, PERSP_NEAR, PERSP_FAR);
		this.overheadCamera = new PerspectiveCamera(this.getOverheadFov(), aspect, OVERHEAD_NEAR, OVERHEAD_FAR);
		this.overheadCamera.up.set(0, 0, -1);
	}

	public setVehicleType(type: string): void {
		this.vehicleType = (type || 'PROTOTYPE').toUpperCase();
	}

	public getVehicleType(): string {
		return this.vehicleType;
	}

	private getOverheadFov(): number {
		// Floor grid spacing is 5.0 units
		// Overhead: 18 grid squares vertically (18 * 5.0 = 90.0 units, halfSpan = 45.0)
		const halfSpan = 45.0;
		return 2.0 * Math.atan(halfSpan / OVERHEAD_CAM_ALTITUDE) * (180.0 / Math.PI);
	}

	private getLookY(): number {
		return VEHICLE_LOOK_Y;
	}

	public getMaterializeCamDest(fraction: number, outLocalPos: Vector3): void {
		const u = Math.max(0.0, Math.min(1.0, fraction));
		const r1 = Math.abs(FAR_FOLLOW_CAM_DEST.z);
		const r = (1.0 - u) * MATERIALIZE_CAM_R0 + u * r1;
		const phi = (1.0 - u) * MATERIALIZE_CAM_PHI0 + u * MATERIALIZE_CAM_PHI1;

		const x = r * Math.sin(phi);
		const z = r * Math.cos(phi);
		const y = (1.0 - u) * 1.8 + u * FAR_FOLLOW_CAM_DEST.y;

		outLocalPos.set(x, y, z);
	}

	private getMaterializeLookY(fraction: number): number {
		const u = Math.max(0.0, Math.min(1.0, fraction));
		return MathUtils.lerp(VEHICLE_LOOK_Y, FAR_FOLLOW_LOOK_Y, u);
	}

	public init(obj: Object3D, resetMode = false, vehicleType?: string): void {
		this.trackObj = obj;
		if (vehicleType !== undefined) {
			this.setVehicleType(vehicleType);
		}
		if (resetMode) {
			this.currCameraMode = CAMERA_MODE.FAR_FOLLOW;
			this.prevCameraMode = CAMERA_MODE.FAR_FOLLOW;
		}
		this.isMaterializing = true;
		this.wasMaterializing = true;
		this.materializeFraction = 0.0;
		this.chaseHorizonBlend = 0.0;
		this.cancelViewTransition(true);

		this.trackObj.updateMatrixWorld(true);
		// Start camera looking at vehicle from front at ground level off to side
		this.getMaterializeCamDest(0.0, _scratchLocal);
		_scratchWorldCamDest.copy(_scratchLocal);
		this.trackObj.localToWorld(_scratchWorldCamDest);
		this.camPos.copy(_scratchWorldCamDest);

		_scratchWorldDragTarget.set(0, this.getLookY(), 0.0);
		this.trackObj.localToWorld(_scratchWorldDragTarget);
		this.lookAtPos.copy(_scratchWorldDragTarget);
		this.dragPos.copy(_scratchWorldDragTarget);
		this.lastRenderedLookAt.copy(this.lookAtPos);

		if (!this.droneActive) {
			this.perspCamera.position.copy(this.camPos);
			this.perspCamera.lookAt(this.lookAtPos);
		}
	}

	public makeViewCamera(): void {
		// Compatible placeholder
	}

	public setTarget(obj: Object3D, vehicleType?: string, snap = true): void {
		this.trackObj = obj;
		if (vehicleType !== undefined) {
			this.setVehicleType(vehicleType);
		}
		if (snap && !this.droneActive) {
			this.snapToTarget();
		}
	}

	public getTarget(): Object3D | null {
		return this.trackObj;
	}

	public getCameraMode(): CAMERA_MODE {
		return this.currCameraMode;
	}

	public setFollowModesOnly(enabled: boolean): void {
		this.closeFollowOnly = Boolean(enabled);
		const isAllowed =
			this.currCameraMode === CAMERA_MODE.FAR_FOLLOW ||
			(this.currCameraMode === CAMERA_MODE.SEEKER_VIEW && this.seekerAvailable);
		if (this.closeFollowOnly && !isAllowed) {
			this.prevCameraMode = CAMERA_MODE.FAR_FOLLOW;
			this.currCameraMode = CAMERA_MODE.FAR_FOLLOW;
			this.cancelViewTransition(true);
			this.setAspect(this.aspect, true);
		}
	}

	public isFollowModesOnly(): boolean {
		return this.closeFollowOnly;
	}

	public setCloseFollowOnly(enabled: boolean): void {
		this.setFollowModesOnly(enabled);
	}

	public isCloseFollowOnly(): boolean {
		return this.closeFollowOnly;
	}

	/**
	 * Updates the live world pose of the Seeker currently following the tracked player (or `null`
	 * when no Seeker is following). Automatically transitions smoothly back to Far Follow if
	 * Seeker View was active and the Seeker detaches or Worm Hunt ends.
	 */
	public setSeekerPose(pose: SeekerCameraPose | null): void {
		if (pose) {
			this.seekerAvailable = true;
			this.seekerPos.copy(pose.position);
			this.seekerVel.copy(pose.velocity);
			this.seekerYaw = pose.yaw;
			this.seekerPitch = pose.pitch;
			this.seekerBank = pose.bank;
			this.seekerGap = pose.gap;
			this.seekerLateral = pose.lateral;
			return;
		}
		this.seekerAvailable = false;
		this.seekerLookInit = false;
		if (this.currCameraMode === CAMERA_MODE.SEEKER_VIEW) {
			const prevMode = this.currCameraMode;
			this.prevCameraMode = prevMode;
			this.currCameraMode = CAMERA_MODE.FAR_FOLLOW;
			this.setAspect(this.aspect, true);
			this.startModeTransition(prevMode, CAMERA_MODE.FAR_FOLLOW);
		}
	}

	public isSeekerViewAvailable(): boolean {
		return this.seekerAvailable;
	}

	/**
	 * Seeker View now rides just above and behind the Seeker's body so the creature stays visible
	 * in the foreground without near-plane clipping.
	 */
	public isInsideSeekerPov(): boolean {
		return false;
	}

	public isSeekerLengthenCinematicActive(): boolean {
		return this.seekerCineActive;
	}

	/**
	 * Pulls the camera away keeping the chase horizon line fixed so the entire growing 100u trail
	 * stays cleanly framed, then smoothly transitions back to the previous camera mode as driving resumes.
	 */
	public startSeekerLengthenCinematic(trailPoints: readonly Vector3[], fallbackYawRad: number): void {
		if (this.droneActive || this.isMaterializing || !this.trackObj || trailPoints.length === 0) {
			return;
		}
		this.trackObj.updateMatrixWorld(true);

		// 1. Capture live starting camera pose (without altering currCameraMode so return restores it)
		const fromOverhead = this.currCameraMode === CAMERA_MODE.OVERHEAD && !this.viewTransActive && !this.seekerCineActive;
		if (fromOverhead) {
			this.seekerCineStartPos.copy(this.overheadCamera.position);
			this.seekerCineStartLook.set(this.trackObj.position.x, 0.0, this.trackObj.position.z);
			this.seekerCineStartYaw = 0.0;
			this.seekerCineStartPitch = -Math.PI * 0.5;
			this.seekerCineStartFov = this.overheadCamera.fov;
			this.seekerCineStartNear = this.overheadCamera.near;
			this.seekerCineStartFar = this.overheadCamera.far;
		} else {
			this.seekerCineStartPos.copy(this.perspCamera.position);
			this.seekerCineStartLook.copy(this.lastRenderedLookAt);
			this.perspCamera.updateMatrixWorld(true);
			this.perspCamera.getWorldDirection(_scratchTransDir);
			const yp = extractYawPitchFromForward(_scratchTransDir, 0.0);
			this.seekerCineStartYaw = yp.yaw;
			this.seekerCineStartPitch = yp.pitch;
			this.seekerCineStartFov = this.perspCamera.fov;
			this.seekerCineStartNear = this.perspCamera.near;
			this.seekerCineStartFar = this.perspCamera.far;
			this.viewTransActive = false;
		}
		this.seekerCineStartDist = Math.max(1.0, this.seekerCineStartPos.distanceTo(this.seekerCineStartLook));

		// 2. Choose horizontal forward direction: preserve current camera yaw when perspective so horizon stays locked
		let fx = Math.sin(fallbackYawRad);
		let fz = Math.cos(fallbackYawRad);
		if (!fromOverhead) {
			const hdx = this.seekerCineStartLook.x - this.seekerCineStartPos.x;
			const hdz = this.seekerCineStartLook.z - this.seekerCineStartPos.z;
			const hLen = Math.hypot(hdx, hdz);
			if (hLen > 0.25) {
				fx = hdx / hLen;
				fz = hdz / hLen;
			}
		}
		const rx = -fz;
		const rz = fx;

		// 3. Solve closed-form horizon-locked framing distance so every point of the full growing trail fits on screen
		const theta = Math.atan(CHASE_PITCH_TAN);
		const cosT = Math.cos(theta);
		const sinT = Math.sin(theta);
		const tanHalfY = Math.tan(MathUtils.degToRad(PERSP_FOV * 0.5));
		const tanHalfX = tanHalfY * Math.max(0.65, this.aspect);

		let minU = Infinity;
		let maxU = -Infinity;
		let minV = Infinity;
		let maxV = -Infinity;
		for (let i = 0; i < trailPoints.length; i++) {
			const p = trailPoints[i];
			const u = p.x * rx + p.z * rz;
			const v = p.x * fx + p.z * fz;
			if (u < minU) minU = u;
			if (u > maxU) maxU = u;
			if (v < minV) minV = v;
			if (v > maxV) maxV = v;
		}
		const uMid = 0.5 * (minU + maxU);
		const vMid = 0.5 * (minV + maxV);
		const yMid = 1.5;

		let reqD = 44.0;
		for (let i = 0; i < trailPoints.length; i++) {
			const p = trailPoints[i];
			const u = p.x * rx + p.z * rz;
			const v = p.x * fx + p.z * fz;
			const du = Math.abs(u - uMid) + 6.5;
			const dv = v - vMid;
			for (let hPass = 0; hPass < 2; hPass++) {
				const py = hPass === 0 ? p.y : p.y + 4.8;
				const dy = py - yMid;
				const a = dv * cosT - dy * sinT;
				const b = dv * sinT + dy * cosT;
				reqD = Math.max(reqD, 18.0 - a);
				reqD = Math.max(reqD, du / (0.76 * tanHalfX) - a);
				if (b < 0.0) {
					reqD = Math.max(reqD, -b / (0.68 * tanHalfY) - a);
				} else if (b > 0.0) {
					reqD = Math.max(reqD, b / (0.19 * tanHalfY) - a);
				}
			}
		}
		reqD = MathUtils.clamp(reqD, 44.0, 240.0);

		this.seekerCineTargetLook.set(uMid * rx + vMid * fx, yMid, uMid * rz + vMid * fz);
		this.seekerCineTargetPos.set(
			this.seekerCineTargetLook.x - reqD * cosT * fx,
			yMid + reqD * sinT,
			this.seekerCineTargetLook.z - reqD * cosT * fz
		);
		this.seekerCineCenterPos.copy(this.seekerCineTargetLook);

		_scratchTransDir.subVectors(this.seekerCineTargetLook, this.seekerCineTargetPos).normalize();
		const targetYp = extractYawPitchFromForward(_scratchTransDir, this.seekerCineStartYaw);
		this.seekerCineTargetYaw = this.seekerCineStartYaw + shortestYawDelta(this.seekerCineStartYaw, targetYp.yaw);
		this.seekerCineTargetPitch = -theta;
		this.seekerCineTargetDist = reqD;
		this.seekerCineElapsedSec = 0.0;
		this.seekerCineActive = true;
	}

	public cancelSeekerLengthenCinematic(smoothReturn = false): void {
		if (!this.seekerCineActive) return;
		this.seekerCineActive = false;
		if (smoothReturn && this.trackObj && !this.droneActive && !this.isMaterializing) {
			this.startTransitionFromCurrentPose(this.currCameraMode, SEEKER_CINEMATIC_RETURN_SEC);
		}
	}

	/** Synchronizes the Seeker cinematic camera clock directly to the viewed vehicle's server-tick-locked elapsed time. */
	public syncSeekerLengthenCinematic(vehicleElapsedSec: number): void {
		if (!this.seekerCineActive) return;
		if (vehicleElapsedSec < 0) {
			this.cancelSeekerLengthenCinematic(true);
		} else {
			this.seekerCineElapsedSec = vehicleElapsedSec;
		}
	}

	public getSeekerCinematicLosCutoutTarget(outPos: Vector3): DroneLosCutoutTarget {
		const res = this.droneLosCutoutResult;
		res.active = false;
		res.innerRadius = undefined;
		res.outerRadius = undefined;
		res.excludeSecondTier = false;
		if (!this.seekerCineActive) return res;
		outPos.copy(this.seekerCineCenterPos);
		res.active = true;
		res.innerRadius = 34.0;
		res.outerRadius = 74.0;
		res.excludeSecondTier = false;
		return res;
	}

	private getMaxSelectableCameraMode(): CAMERA_MODE {
		return this.seekerAvailable ? CAMERA_MODE.SEEKER_VIEW : CAMERA_MODE.OVERHEAD;
	}

	public toggleFollowCameraMode(): CAMERA_MODE {
		const prevMode = this.currCameraMode;
		const targetMode =
			this.seekerAvailable && prevMode === CAMERA_MODE.FAR_FOLLOW
				? CAMERA_MODE.SEEKER_VIEW
				: CAMERA_MODE.FAR_FOLLOW;
		this.prevCameraMode = prevMode;
		this.currCameraMode = targetMode;
		if (this.currCameraMode !== prevMode) {
			if (targetMode === CAMERA_MODE.SEEKER_VIEW) {
				this.seekerLookInit = false;
			}
			this.setAspect(this.aspect, true);
			this.startModeTransition(prevMode, targetMode);
		}
		return this.currCameraMode;
	}

	public cycleNextCameraMode(): CAMERA_MODE {
		if (this.closeFollowOnly) {
			return this.toggleFollowCameraMode();
		}
		const prevMode = this.currCameraMode;
		const maxMode = this.getMaxSelectableCameraMode();
		let nextMode = (prevMode + 1) as CAMERA_MODE;
		if (nextMode > maxMode) {
			nextMode = CAMERA_MODE.FRONT_VIEW;
		}
		this.prevCameraMode = prevMode;
		this.currCameraMode = nextMode;
		if (this.currCameraMode !== prevMode) {
			if (nextMode === CAMERA_MODE.SEEKER_VIEW) {
				this.seekerLookInit = false;
			}
			this.setAspect(this.aspect, true);
			this.startModeTransition(prevMode, nextMode);
		}
		return this.currCameraMode;
	}

	public setCameraMode(mode: CAMERA_MODE): void {
		const requested =
			mode === CAMERA_MODE.SEEKER_VIEW && !this.seekerAvailable ? CAMERA_MODE.FAR_FOLLOW : mode;
		const isAllowedFollow =
			requested === CAMERA_MODE.FAR_FOLLOW ||
			(requested === CAMERA_MODE.SEEKER_VIEW && this.seekerAvailable);
		const targetMode = this.closeFollowOnly && !isAllowedFollow ? CAMERA_MODE.FAR_FOLLOW : requested;
		const prevMode = this.currCameraMode;
		this.prevCameraMode = prevMode;
		this.currCameraMode = targetMode;
		if (this.currCameraMode !== prevMode) {
			if (targetMode === CAMERA_MODE.SEEKER_VIEW) {
				this.seekerLookInit = false;
			}
			this.setAspect(this.aspect, true);
			this.startModeTransition(prevMode, targetMode);
		}
	}

	public getActiveCamera(): Camera {
		if (this.droneActive || this.seekerCineActive) {
			return this.perspCamera;
		}
		if (this.isMaterializing) {
			return this.perspCamera;
		}
		if (this.viewTransActive) {
			return this.perspCamera;
		}
		if (this.isOverhead()) {
			return this.overheadCamera;
		}
		return this.perspCamera;
	}

	public isOverhead(): boolean {
		return (
			!this.droneActive &&
			!this.seekerCineActive &&
			!this.isMaterializing &&
			this.currCameraMode === CAMERA_MODE.OVERHEAD
		);
	}

	private restorePerspProjection(): void {
		this.perspCamera.up.set(0, 1, 0);
		if (
			this.perspCamera.fov !== PERSP_FOV ||
			this.perspCamera.near !== PERSP_NEAR ||
			this.perspCamera.far !== PERSP_FAR
		) {
			this.perspCamera.fov = PERSP_FOV;
			this.perspCamera.near = PERSP_NEAR;
			this.perspCamera.far = PERSP_FAR;
			this.perspCamera.updateProjectionMatrix();
		}
	}

	private cancelViewTransition(restoreProj = false): void {
		this.viewTransActive = false;
		this.viewTransElapsed = 0.0;
		if (restoreProj) {
			this.restorePerspProjection();
		}
	}

	/** Seeds the world-space drone azimuth cleanly when entering Drone View without depending on future vehicle turns. */
	private seedFrontDroneAzimuth(fromMode?: CAMERA_MODE): void {
		if (!this.trackObj) return;
		this.trackObj.updateMatrixWorld(true);
		if (
			fromMode !== undefined &&
			fromMode !== CAMERA_MODE.OVERHEAD &&
			fromMode !== CAMERA_MODE.FRONT_VIEW
		) {
			const dx = this.perspCamera.position.x - this.trackObj.position.x;
			const dz = this.perspCamera.position.z - this.trackObj.position.z;
			if (Math.hypot(dx, dz) > 1.0) {
				this.frontDroneAzimuth = Math.atan2(dx, dz);
				this.frontDroneAzimuthInit = true;
				return;
			}
		}
		_scratchVehFwd.set(0, 0, 1).applyQuaternion(this.trackObj.quaternion);
		const fwdYaw = Math.atan2(_scratchVehFwd.x, _scratchVehFwd.z);
		this.frontDroneAzimuth = this.trackedVehicleSpeed > 0.1 ? fwdYaw + Math.PI + 0.25 : fwdYaw + 0.45;
		this.frontDroneAzimuthInit = true;
	}

	/**
	 * Computes the allowed rear pie-slice half-angle (radians) for Drone View based on vehicle speed:
	 * - Parked (speed <= 0.1): null (unrestricted full 360-degree orbit)
	 * - Moving at non-boosted speed (<= base maxSpeed): 90 deg total (±45 deg)
	 * - Moving at top boosted speed (>= base * playerBoost * speedpadBoost): 30 deg total (±15 deg)
	 * - Speeds in-between: linear interpolation between 90 deg and 30 deg
	 */
	public getFrontDroneRearSliceHalfAngleRad(): number | null {
		if (this.trackedVehicleSpeed <= 0.1) {
			return null;
		}
		const speedCfg = SPEED_TIERS[getVehicleSpeedTier(this.vehicleType)] ?? SPEED_TIERS[DEFAULT_SPEED_TIER];
		const nonBoostedSpeed = speedCfg.maxSpeed;
		const topBoostedSpeed = nonBoostedSpeed * PLAYER_BOOST_MULTIPLIER * SPEEDPAD_BOOST_MULTIPLIER;
		const boostT = MathUtils.clamp(
			(this.trackedVehicleSpeed - nonBoostedSpeed) / Math.max(1e-3, topBoostedSpeed - nonBoostedSpeed),
			0.0,
			1.0
		);
		const sliceDeg = MathUtils.lerp(90.0, 30.0, boostT);
		return MathUtils.degToRad(sliceDeg * 0.5);
	}

	/**
	 * Computes the world-space camera and look-target coordinates for the live 360-degree Drone View:
	 * orbits freely all around the vehicle in world-space azimuth so vehicle 90-degree turns never
	 * whip or reset the camera's world heading, with organic speed variation, stabilization bobbing,
	 * and gentle altitude clearance when passing over the rear light trail.
	 */
	private computeFrontViewWorldPose(timeSec: number, outCamWorld: Vector3, outLookWorld: Vector3): void {
		if (!this.trackObj) return;
		if (!this.frontDroneAzimuthInit) {
			this.seedFrontDroneAzimuth();
		}

		const tx = this.trackObj.position.x;
		const ty = this.trackObj.position.y;
		const tz = this.trackObj.position.z;

		const az = this.frontDroneAzimuth;
		const sinA = Math.sin(az);
		const cosA = Math.cos(az);

		// Use vehicle world forward only for subtle altitude/radius clearance over the 1.75m rear trail;
		// the drone's world heading/azimuth stays completely independent of vehicle orientation!
		_scratchVehFwd.set(0, 0, 1).applyQuaternion(this.trackObj.quaternion);
		const fwdLen = Math.hypot(_scratchVehFwd.x, _scratchVehFwd.z);
		let rearFrac = 0.0;
		let sideFrac = 0.0;
		if (fwdLen > 1e-4) {
			const fx = _scratchVehFwd.x / fwdLen;
			const fz = _scratchVehFwd.z / fwdLen;
			const frontDot = sinA * fx + cosA * fz;
			rearFrac = Math.max(0.0, -frontDot);
			sideFrac = 1.0 - Math.abs(frontDot);
		}

		const rearSq = rearFrac * rearFrac;
		const radius = 6.9 + 0.9 * rearSq;
		const baseY = 2.75 - 0.40 * sideFrac + 0.70 * rearSq;

		outCamWorld.set(tx + sinA * radius, ty + baseY, tz + cosA * radius);
		outLookWorld.set(tx, ty + FRONT_VIEW_LOOK_Y, tz);

		applyDroneStabilizationOffset(outCamWorld, outLookWorld, timeSec, DRONE_STABILIZE_FRONT_VIEW, 1.0);
		const minSafeY = ty + 1.45 + 0.75 * rearSq;
		if (outCamWorld.y < minSafeY) {
			outCamWorld.y = minSafeY;
		}
	}

	/** Applies live cinema-drone gimbal micro-roll + subtle orbit bank to perspCamera.up around the view axis. */
	private applyFrontViewGimbalUp(camPos: Vector3, lookTarget: Vector3, timeSec: number): void {
		const baseOmega = (Math.PI * 2.0) / FRONT_DRONE_ORBIT_PERIOD_SEC;
		const bankRad = MathUtils.clamp(-0.016 * (this.frontDroneOmega / baseOmega), -0.045, 0.045);
		this.perspCamera.up.set(0, 1, 0);
		applyDroneGimbalUp(
			camPos,
			lookTarget,
			this.perspCamera.up,
			timeSec,
			DRONE_STABILIZE_FRONT_VIEW,
			1.0,
			bankRad
		);
	}

	/**
	 * Computes the world-space rider-perch position and gaze target for Seeker View:
	 * sits just above and slightly behind the following Seeker's body so the Seeker's head,
	 * back, and wings stay visible beneath the camera while tracking the rider and road ahead.
	 */
	private computeSeekerViewWorldPose(outCamWorld: Vector3, outLookWorld: Vector3): void {
		if (!this.trackObj) return;
		this.trackObj.updateMatrixWorld(true);

		_scratchVehFwd.set(0, 0, 1).applyQuaternion(this.trackObj.quaternion);
		const fwdLen = Math.hypot(_scratchVehFwd.x, _scratchVehFwd.z);
		let fx = 0.0;
		let fz = 1.0;
		if (fwdLen > 1e-4) {
			fx = _scratchVehFwd.x / fwdLen;
			fz = _scratchVehFwd.z / fwdLen;
		}

		// Lead gaze further ahead when flying right beside the player so the road ahead stays in frame
		const speedFactor = MathUtils.clamp(this.trackedVehicleSpeed / 25.0, 0.0, 1.0);
		const besideFactor = 1.0 - MathUtils.smoothstep(this.seekerGap, 2.0, 16.0);
		const leadDist = speedFactor * MathUtils.lerp(4.5, 11.5, besideFactor);

		outLookWorld.set(
			this.trackObj.position.x + fx * leadDist,
			this.trackObj.position.y + 1.85,
			this.trackObj.position.z + fz * leadDist
		);

		// Horizontal aim direction from Seeker toward look target (fallback to Seeker heading)
		let aimX = outLookWorld.x - this.seekerPos.x;
		let aimZ = outLookWorld.z - this.seekerPos.z;
		const aimLen = Math.hypot(aimX, aimZ);
		if (aimLen > 0.5) {
			aimX /= aimLen;
			aimZ /= aimLen;
		} else {
			aimX = Math.sin(this.seekerYaw);
			aimZ = Math.cos(this.seekerYaw);
		}

		// Perch just above and behind the Seeker's body so it reads like riding on its back
		const rideBack = 3.1;
		const rideUp = 2.35;
		const maxArenaX = GRID_HALF_EXTENT * GRID_SPACING - 4.5;
		outCamWorld.set(
			MathUtils.clamp(this.seekerPos.x - aimX * rideBack, -maxArenaX, maxArenaX),
			Math.max(2.6, this.seekerPos.y + rideUp),
			this.seekerPos.z - aimZ * rideBack
		);
	}

	/** Applies gentle organic wing-bank roll from the Seeker's flight onto perspCamera.up. */
	private applySeekerBankUp(camPos: Vector3, lookTarget: Vector3): void {
		_stabFwd.subVectors(lookTarget, camPos);
		if (_stabFwd.lengthSq() < 1e-6) {
			this.perspCamera.up.set(0, 1, 0);
			return;
		}
		_stabFwd.normalize();
		_stabRight.crossVectors(_stabFwd, _scratchUpY);
		if (_stabRight.lengthSq() < 1e-6) {
			this.perspCamera.up.set(0, 1, 0);
			return;
		}
		_stabRight.normalize();
		_stabUp.crossVectors(_stabRight, _stabFwd).normalize();

		const rollRad = MathUtils.clamp(this.seekerSmoothBank, -0.24, 0.24);
		this.perspCamera.up
			.copy(_stabUp)
			.multiplyScalar(Math.cos(rollRad))
			.addScaledVector(_stabRight, Math.sin(rollRad))
			.normalize();
	}

	private computeModePose(mode: CAMERA_MODE, out: ModePose): void {
		if (!this.trackObj) return;
		this.trackObj.updateMatrixWorld(true);
		const tx = this.trackObj.position.x;
		const tz = this.trackObj.position.z;

		if (mode === CAMERA_MODE.OVERHEAD) {
			out.pos.set(tx, OVERHEAD_CAM_ALTITUDE, tz);
			out.look.set(tx, 0.0, tz);
			out.yaw = 0.0;
			out.pitch = -Math.PI * 0.5;
			out.fov = this.getOverheadFov();
			out.near = OVERHEAD_NEAR;
			out.far = OVERHEAD_FAR;
			return;
		}
		if (mode === CAMERA_MODE.SEEKER_VIEW && this.seekerAvailable) {
			this.computeSeekerViewWorldPose(out.pos, out.look);
		} else if (mode === CAMERA_MODE.FRONT_VIEW) {
			this.computeFrontViewWorldPose(this.frontDroneTime, out.pos, out.look);
		} else {
			const followCfg = FOLLOW_CAM_CONFIG[mode] ?? FOLLOW_CAM_CONFIG[CAMERA_MODE.FAR_FOLLOW]!;
			out.pos.copy(followCfg.dest);
			this.trackObj.localToWorld(out.pos);
			out.look.set(0.0, followCfg.lookY, 0.0);
			this.trackObj.localToWorld(out.look);
		}

		_scratchTransDir.subVectors(out.look, out.pos).normalize();
		const yp = extractYawPitchFromForward(_scratchTransDir, 0.0);
		out.yaw = yp.yaw;
		out.pitch = yp.pitch;
		out.fov = PERSP_FOV;
		out.near = PERSP_NEAR;
		out.far = PERSP_FAR;
	}

	/**
	 * Starts a smooth transition from the current live `perspCamera` pose into `toMode`
	 * (used to glide back to the user's previous camera mode when a Seeker cinematic ends).
	 */
	private startTransitionFromCurrentPose(toMode: CAMERA_MODE, durationSec: number): void {
		if (!this.trackObj || this.isMaterializing || this.droneActive) return;
		this.trackObj.updateMatrixWorld(true);
		const trackPos = this.trackObj.position;

		this.viewTransFromPosRel.subVectors(this.perspCamera.position, trackPos);
		this.viewTransFromLookRel.subVectors(this.lastRenderedLookAt, trackPos);
		this.perspCamera.updateMatrixWorld(true);
		this.perspCamera.getWorldDirection(_scratchTransDir);
		const yp = extractYawPitchFromForward(_scratchTransDir, 0.0);
		this.viewTransFromYaw = yp.yaw;
		this.viewTransFromPitch = yp.pitch;
		this.viewTransFromFov = this.perspCamera.fov;
		this.viewTransFromNear = this.perspCamera.near;
		this.viewTransFromFar = this.perspCamera.far;
		this.viewTransFromDist = Math.max(1.0, this.viewTransFromPosRel.distanceTo(this.viewTransFromLookRel));

		if (toMode === CAMERA_MODE.FRONT_VIEW) {
			this.seedFrontDroneAzimuth(CAMERA_MODE.FAR_FOLLOW);
		}
		this.computeModePose(toMode, _scratchTargetPose);
		const dYaw = shortestYawDelta(this.viewTransFromYaw, _scratchTargetPose.yaw);
		this.viewTransTargetYaw = this.viewTransFromYaw + dYaw;
		this.viewTransCurYaw = this.viewTransFromYaw;
		this.viewTransCurPitch = this.viewTransFromPitch;
		this.viewTransDuration = Math.max(0.2, durationSec);
		this.viewTransElapsed = 0.0;
		this.viewTransActive = true;
	}

	private updateSeekerLengthenCinematic(frameTime: number): boolean {
		if (!this.seekerCineActive || !this.trackObj) return false;
		if (this.seekerCineElapsedSec >= SEEKER_CINEMATIC_DURATION_SEC) {
			this.seekerCineActive = false;
			this.startTransitionFromCurrentPose(this.currCameraMode, SEEKER_CINEMATIC_RETURN_SEC);
			return false;
		}
		void frameTime;

		// Pan the camera smoothly away in exact lockstep as the tail grows (0 -> SEEKER_CINEMATIC_GROW_SEC)
		const rawT =
			SEEKER_CINEMATIC_GROW_SEC > 1e-4
				? Math.min(1.0, this.seekerCineElapsedSec / SEEKER_CINEMATIC_GROW_SEC)
				: 1.0;
		const u = smoothstep01(rawT);

		const curYaw = MathUtils.lerp(this.seekerCineStartYaw, this.seekerCineTargetYaw, u);
		const curPitch = MathUtils.lerp(this.seekerCineStartPitch, this.seekerCineTargetPitch, u);
		const curDist =
			this.seekerCineStartDist > this.seekerCineTargetDist * 2.0
				? logLerp(this.seekerCineStartDist, this.seekerCineTargetDist, u)
				: MathUtils.lerp(this.seekerCineStartDist, this.seekerCineTargetDist, u);

		_scratchTransEuler.set(curPitch, curYaw, 0.0, 'YXZ');
		this.perspCamera.quaternion.setFromEuler(_scratchTransEuler);
		_scratchTransFwd.set(0.0, 0.0, -1.0).applyQuaternion(this.perspCamera.quaternion);

		_scratchBlendLook.lerpVectors(this.seekerCineStartLook, this.seekerCineTargetLook, u);
		_scratchBlendPos.copy(_scratchBlendLook).addScaledVector(_scratchTransFwd, -curDist);

		const fromTanHalf = Math.tan(MathUtils.degToRad(this.seekerCineStartFov * 0.5));
		const toTanHalf = Math.tan(MathUtils.degToRad(PERSP_FOV * 0.5));
		const curFov = 2.0 * MathUtils.radToDeg(Math.atan(logLerp(fromTanHalf, toTanHalf, u)));
		const curNear = logLerp(this.seekerCineStartNear, PERSP_NEAR, u);
		const curFar = logLerp(this.seekerCineStartFar, PERSP_FAR, u);
		if (
			Math.abs(this.perspCamera.fov - curFov) > 0.005 ||
			Math.abs(this.perspCamera.near - curNear) > 0.01 ||
			Math.abs(this.perspCamera.far - curFar) > 0.1
		) {
			this.perspCamera.fov = curFov;
			this.perspCamera.near = curNear;
			this.perspCamera.far = curFar;
			this.perspCamera.updateProjectionMatrix();
		}

		this.perspCamera.up.set(0, 1, 0);
		this.perspCamera.position.copy(_scratchBlendPos);
		this.lastRenderedLookAt.copy(_scratchBlendLook);
		this.camPos.copy(_scratchBlendPos);
		this.lookAtPos.copy(_scratchBlendLook);
		this.dragPos.copy(_scratchBlendLook);
		return true;
	}

	/**
	 * Starts a smooth transition from `fromMode` to `toMode` for any pair of views.
	 */
	private startModeTransition(fromMode: CAMERA_MODE, toMode: CAMERA_MODE): void {
		if (!this.trackObj || this.isMaterializing || this.droneActive || fromMode === toMode) {
			return;
		}

		this.trackObj.updateMatrixWorld(true);
		const trackPos = this.trackObj.position;

		// 1. Capture live starting pose from whatever camera is currently active
		if (this.viewTransActive) {
			// Redirect seamlessly mid-flight from current perspCamera state
			this.viewTransFromPosRel.subVectors(this.perspCamera.position, trackPos);
			this.viewTransFromLookRel.subVectors(this.lastRenderedLookAt, trackPos);
			this.viewTransFromYaw = this.viewTransCurYaw;
			this.viewTransFromPitch = this.viewTransCurPitch;
			this.viewTransFromFov = this.perspCamera.fov;
			this.viewTransFromNear = this.perspCamera.near;
			this.viewTransFromFar = this.perspCamera.far;
		} else if (fromMode === CAMERA_MODE.OVERHEAD) {
			this.viewTransFromPosRel.set(0.0, OVERHEAD_CAM_ALTITUDE - trackPos.y, 0.0);
			this.viewTransFromLookRel.set(0.0, -trackPos.y, 0.0);
			this.viewTransFromYaw = 0.0;
			this.viewTransFromPitch = -Math.PI * 0.5;
			this.viewTransFromFov = this.overheadCamera.fov;
			this.viewTransFromNear = this.overheadCamera.near;
			this.viewTransFromFar = this.overheadCamera.far;
		} else {
			this.viewTransFromPosRel.subVectors(this.perspCamera.position, trackPos);
			this.viewTransFromLookRel.subVectors(this.lastRenderedLookAt, trackPos);
			this.perspCamera.updateMatrixWorld(true);
			this.perspCamera.getWorldDirection(_scratchTransDir);
			const yp = extractYawPitchFromForward(_scratchTransDir, 0.0);
			this.viewTransFromYaw = yp.yaw;
			this.viewTransFromPitch = yp.pitch;
			this.viewTransFromFov = this.perspCamera.fov;
			this.viewTransFromNear = this.perspCamera.near;
			this.viewTransFromFar = this.perspCamera.far;
		}

		this.viewTransFromDist = Math.max(1.0, this.viewTransFromPosRel.distanceTo(this.viewTransFromLookRel));

		// 2. Compute live target pose & unwrap target yaw for shortest smooth rotation
		if (toMode === CAMERA_MODE.FRONT_VIEW && fromMode !== CAMERA_MODE.FRONT_VIEW) {
			this.seedFrontDroneAzimuth(fromMode);
		}
		this.computeModePose(toMode, _scratchTargetPose);
		const dYaw = shortestYawDelta(this.viewTransFromYaw, _scratchTargetPose.yaw);
		this.viewTransTargetYaw = this.viewTransFromYaw + dYaw;
		this.viewTransCurYaw = this.viewTransFromYaw;
		this.viewTransCurPitch = this.viewTransFromPitch;

		// 3. Choose transition duration based on transition geometry
		const involvesOverhead =
			isOverheadMode(fromMode) ||
			isOverheadMode(toMode) ||
			this.viewTransFromPosRel.y > 100.0 ||
			_scratchTargetPose.pos.y - trackPos.y > 100.0;

		if (involvesOverhead) {
			this.viewTransDuration = 0.70;
		} else {
			// Ground-level orbit (e.g. FRONT_VIEW <-> CLOSE_FOLLOW / FAR_FOLLOW)
			this.viewTransDuration = 0.65;
		}

		this.viewTransElapsed = 0.0;
		this.viewTransActive = true;
	}

	private updateViewTransition(frameTime: number): boolean {
		if (!this.viewTransActive || !this.trackObj) return false;

		this.viewTransElapsed += Math.max(0.0, frameTime);
		const rawT = this.viewTransDuration > 1e-4 ? Math.min(1.0, this.viewTransElapsed / this.viewTransDuration) : 1.0;
		const u = smoothstep01(rawT);

		this.computeModePose(this.currCameraMode, _scratchTargetPose);
		const trackPos = this.trackObj.position;

		// Keep target yaw continuously unwrapped even if vehicle makes 90-deg turns mid-transition
		this.viewTransTargetYaw = unwrapAngleNear(_scratchTargetPose.yaw, this.viewTransTargetYaw);
		const curYaw = MathUtils.lerp(this.viewTransFromYaw, this.viewTransTargetYaw, u);
		const curPitch = MathUtils.lerp(this.viewTransFromPitch, _scratchTargetPose.pitch, u);
		this.viewTransCurYaw = curYaw;
		this.viewTransCurPitch = curPitch;

		_scratchTransEuler.set(curPitch, curYaw, 0.0, 'YXZ');
		this.perspCamera.quaternion.setFromEuler(_scratchTransEuler);
		_scratchTransFwd.set(0.0, 0.0, -1.0).applyQuaternion(this.perspCamera.quaternion);

		const toPosRelX = _scratchTargetPose.pos.x - trackPos.x;
		const toPosRelY = _scratchTargetPose.pos.y - trackPos.y;
		const toPosRelZ = _scratchTargetPose.pos.z - trackPos.z;
		const toLookRelX = _scratchTargetPose.look.x - trackPos.x;
		const toLookRelY = _scratchTargetPose.look.y - trackPos.y;
		const toLookRelZ = _scratchTargetPose.look.z - trackPos.z;
		const toDist = Math.max(
			1.0,
			Math.hypot(toPosRelX - toLookRelX, toPosRelY - toLookRelY, toPosRelZ - toLookRelZ)
		);

		const curDist = logLerp(this.viewTransFromDist, toDist, u);
		_scratchTransLookRel.set(
			MathUtils.lerp(this.viewTransFromLookRel.x, toLookRelX, u),
			MathUtils.lerp(this.viewTransFromLookRel.y, toLookRelY, u),
			MathUtils.lerp(this.viewTransFromLookRel.z, toLookRelZ, u)
		);
		_scratchTransPos.set(
			trackPos.x + _scratchTransLookRel.x - _scratchTransFwd.x * curDist,
			trackPos.y + _scratchTransLookRel.y - _scratchTransFwd.y * curDist,
			trackPos.z + _scratchTransLookRel.z - _scratchTransFwd.z * curDist
		);

		// Log-linear FOV (ground-span monotonic), near, and far clip planes
		const fromTanHalf = Math.tan(MathUtils.degToRad(this.viewTransFromFov * 0.5));
		const toTanHalf = Math.tan(MathUtils.degToRad(_scratchTargetPose.fov * 0.5));
		const curTanHalf = logLerp(fromTanHalf, toTanHalf, u);
		const curFov = 2.0 * MathUtils.radToDeg(Math.atan(curTanHalf));
		const curNear = logLerp(this.viewTransFromNear, _scratchTargetPose.near, u);
		const curFar = logLerp(this.viewTransFromFar, _scratchTargetPose.far, u);

		if (
			Math.abs(this.perspCamera.fov - curFov) > 0.005 ||
			Math.abs(this.perspCamera.near - curNear) > 0.01 ||
			Math.abs(this.perspCamera.far - curFar) > 0.1
		) {
			this.perspCamera.fov = curFov;
			this.perspCamera.near = curNear;
			this.perspCamera.far = curFar;
			this.perspCamera.updateProjectionMatrix();
		}

		this.perspCamera.position.copy(_scratchTransPos);
		this.lastRenderedLookAt.copy(_scratchTransPos).addScaledVector(_scratchTransFwd, curDist);

		// Keep follow-state vectors synced for zero-pop handoff at completion or interruption
		this.camPos.copy(_scratchTransPos);
		this.lookAtPos.copy(this.lastRenderedLookAt);
		this.dragPos.copy(this.lastRenderedLookAt);

		if (rawT >= 1.0) {
			// Seamless handoff to target mode camera
			this.viewTransActive = false;
			if (this.currCameraMode === CAMERA_MODE.OVERHEAD) {
				this.overheadCamera.position.set(trackPos.x, OVERHEAD_CAM_ALTITUDE, trackPos.z);
				this.overheadCamera.up.set(0, 0, -1);
				this.overheadCamera.lookAt(trackPos.x, 0, trackPos.z);
				this.restorePerspProjection();
			} else {
				this.restorePerspProjection();
				this.camPos.copy(_scratchTargetPose.pos);
				this.lookAtPos.copy(_scratchTargetPose.look);
				this.dragPos.copy(_scratchTargetPose.look);
				this.lastRenderedLookAt.copy(_scratchTargetPose.look);
				this.chaseHorizonBlend = 1.0;
				if (this.currCameraMode === CAMERA_MODE.FRONT_VIEW) {
					this.applyFrontViewGimbalUp(this.camPos, this.lookAtPos, this.frontDroneTime);
				} else if (this.currCameraMode === CAMERA_MODE.SEEKER_VIEW && this.seekerAvailable) {
					this.seekerLookInit = true;
					this.applySeekerBankUp(this.camPos, this.lookAtPos);
				} else {
					this.perspCamera.up.set(0, 1, 0);
				}
				this.perspCamera.position.copy(this.camPos);
				this.perspCamera.lookAt(this.lookAtPos);
			}
		}

		return true;
	}

	/** Shifts smoothed perspective camera coordinates cleanly across a toroidal ±1000m wrap seam. */
	public applyToroidalWrapOffset(dx: number, dz: number): void {
		this.camPos.x += dx;
		this.camPos.z += dz;
		this.dragPos.x += dx;
		this.dragPos.z += dz;
		this.lookAtPos.x += dx;
		this.lookAtPos.z += dz;
		this.lastRenderedLookAt.x += dx;
		this.lastRenderedLookAt.z += dz;
		this.droneStartPos.x += dx;
		this.droneStartPos.z += dz;
		this.droneStartLook.x += dx;
		this.droneStartLook.z += dz;
		this.seekerCineStartPos.x += dx;
		this.seekerCineStartPos.z += dz;
		this.seekerCineStartLook.x += dx;
		this.seekerCineStartLook.z += dz;
		this.seekerCineTargetPos.x += dx;
		this.seekerCineTargetPos.z += dz;
		this.seekerCineTargetLook.x += dx;
		this.seekerCineTargetLook.z += dz;
		this.seekerCineCenterPos.x += dx;
		this.seekerCineCenterPos.z += dz;
		if (!this.droneActive && !this.seekerCineActive) {
			this.perspCamera.position.x += dx;
			this.perspCamera.position.z += dz;
		}
	}

	private readonly droneLosCutoutResult: DroneLosCutoutTarget = { active: false };

	public isDroneCinematicActive(): boolean {
		return this.droneActive;
	}

	/**
	 * Resolves the line-of-sight GPU cutout target for subject-focused drone cinematics
	 * (spire fly-overs, reactor cinematics, early-finisher spire launches & reactor watch).
	 * Returns `active: false` for skyline/sector-restore showcases where buildings are the subject.
	 */
	public getDroneLosCutoutTarget(outPos: Vector3): DroneLosCutoutTarget {
		const res = this.droneLosCutoutResult;
		res.active = false;
		res.innerRadius = undefined;
		res.outerRadius = undefined;
		res.excludeSecondTier = false;

		if (!this.droneActive) return res;

		const phase = this.dronePhase;
		if (
			phase === REACTOR_PHASE.WORM_ROUND_ACTIVE ||
			phase === REACTOR_PHASE.MINIGAME_OUTRO_POWERUP ||
			phase === REACTOR_PHASE.RESTORING_CITY ||
			phase === REACTOR_PHASE.SESSION_SUMMARY
		) {
			return res;
		}

		if (phase === REACTOR_PHASE.MINIGAME_ACTIVE) {
			// Active while tracking the launching spire / climbing out of street canyons; fade out at high bird's-eye overview
			if (!this.droneArcActive && this.dronePhaseElapsedSec >= 1.5) {
				return res;
			}
			outPos.copy(this.lastRenderedLookAt);
			res.active = true;
			return res;
		}

		if (phase === REACTOR_PHASE.MINIGAME_INTRO_CINEMATIC) {
			outPos.copy(this.lastRenderedLookAt);
			res.active = true;
			return res;
		}

		if (
			phase === REACTOR_PHASE.CINEMATIC_LOWERING ||
			phase === REACTOR_PHASE.CINEMATIC_SHUTDOWN ||
			phase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC ||
			phase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC ||
			phase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE
		) {
			outPos.copy(this.lastRenderedLookAt);
			const targetingReactor = Math.hypot(outPos.x, outPos.z) < 42.0;
			res.active = true;
			if (targetingReactor) {
				res.innerRadius = 18.0;
				res.outerRadius = 40.0;
				res.excludeSecondTier = true;
			}
			return res;
		}

		return res;
	}

	/** Detaches the current active camera into a smooth fly-over drone around the center reactor or mini-game objective, then returns cleanly. */
	public setDroneCinematic(
		active: boolean,
		phase: REACTOR_PHASE = REACTOR_PHASE.ELEVATED,
		progress = 0.0,
		reactorCenterY = 20.0,
		minigameTarget?: MinigameDroneTarget
	): void {
		if (!active) {
			if (this.droneActive) {
				this.droneActive = false;
				this.droneStartedFromDrone = false;
				this.dronePhaseElapsedSec = 0.0;
				this.droneArcActive = false;
				this.droneHadInitialArc = false;
				this.restorePerspProjection();
				this.snapToTarget();
			}
			return;
		}
		if (!this.droneActive || this.dronePhase !== phase) {
			this.seekerCineActive = false;
			const wasDrone = this.droneActive;
			this.droneActive = true;
			this.droneStartedFromDrone = wasDrone;
			this.dronePhaseElapsedSec =
				phase === REACTOR_PHASE.WORM_ROUND_ACTIVE
					? Math.max(0.0, Math.min(1.0, progress)) * WORM_OUTRO_RESTORE_DURATION_SEC
					: 0.0;
			this.droneHadInitialArc = Boolean(minigameTarget?.arcActive);
			if (wasDrone) {
				this.droneStartPos.copy(this.lastDroneBasePos.lengthSq() > 1e-4 ? this.lastDroneBasePos : this.perspCamera.position);
				this.droneStartLook.copy(this.lastRenderedLookAt);
				this.droneStartUp.copy(_scratchUpY);
				this.droneStartFov = this.perspCamera.fov;
				this.droneStartFar = this.perspCamera.far;
			} else if (this.viewTransActive) {
				this.droneStartPos.copy(this.perspCamera.position);
				this.droneStartLook.copy(this.lastRenderedLookAt);
				this.droneStartUp.set(0, 1, 0).applyQuaternion(this.perspCamera.quaternion).normalize();
				this.droneStartFov = this.perspCamera.fov;
				this.droneStartFar = this.perspCamera.far;
				this.viewTransActive = false;
			} else if (this.currCameraMode === CAMERA_MODE.OVERHEAD && !this.isMaterializing) {
				this.droneStartPos.copy(this.overheadCamera.position);
				const tx = this.trackObj ? this.trackObj.position.x : 0;
				const tz = this.trackObj ? this.trackObj.position.z : 0;
				this.droneStartLook.set(tx, 0, tz);
				this.droneStartUp.set(0, 0, -1);
				this.droneStartFov = this.overheadCamera.fov;
				this.droneStartFar = this.overheadCamera.far;
			} else {
				this.droneStartPos.copy(this.perspCamera.position);
				this.droneStartLook.copy(this.lastRenderedLookAt);
				this.droneStartUp.copy(this.perspCamera.up).normalize();
				this.droneStartFov = PERSP_FOV;
				this.droneStartFar = PERSP_FAR;
			}
		}
		this.dronePhase = phase;
		this.droneProgress = Math.max(0.0, Math.min(1.0, progress));
		this.droneReactorWorldY = reactorCenterY;
		if (minigameTarget) {
			if (typeof minigameTarget.spireX === 'number') this.droneMinigameSpireX = minigameTarget.spireX;
			if (typeof minigameTarget.spireZ === 'number') this.droneMinigameSpireZ = minigameTarget.spireZ;
			if (typeof minigameTarget.risingSquareX === 'number') this.droneRisingSqX = minigameTarget.risingSquareX;
			if (typeof minigameTarget.risingSquareZ === 'number') this.droneRisingSqZ = minigameTarget.risingSquareZ;
			if (typeof minigameTarget.risingSpanX === 'number') this.droneRisingSpanX = minigameTarget.risingSpanX;
			if (typeof minigameTarget.risingSpanZ === 'number') this.droneRisingSpanZ = minigameTarget.risingSpanZ;
			if (typeof minigameTarget.watchCenterX === 'number') this.droneWatchCenterX = minigameTarget.watchCenterX;
			if (typeof minigameTarget.watchCenterZ === 'number') this.droneWatchCenterZ = minigameTarget.watchCenterZ;
			if (typeof minigameTarget.watchSpanX === 'number') this.droneWatchSpanX = minigameTarget.watchSpanX;
			if (typeof minigameTarget.watchSpanZ === 'number') this.droneWatchSpanZ = minigameTarget.watchSpanZ;
			if (typeof minigameTarget.collectorX === 'number' && typeof minigameTarget.collectorZ === 'number') {
				this.droneCollectorPos.set(
					minigameTarget.collectorX,
					typeof minigameTarget.collectorY === 'number' ? minigameTarget.collectorY : 18.5,
					minigameTarget.collectorZ
				);
			}
			this.droneArcActive = Boolean(minigameTarget.arcActive);
			if (
				this.droneArcActive &&
				typeof minigameTarget.arcX === 'number' &&
				typeof minigameTarget.arcY === 'number' &&
				typeof minigameTarget.arcZ === 'number'
			) {
				this.droneArcPos.set(minigameTarget.arcX, minigameTarget.arcY, minigameTarget.arcZ);
				if (this.dronePhaseElapsedSec < 0.25) {
					this.droneHadInitialArc = true;
				}
			}
		} else {
			this.droneArcActive = false;
		}
	}

	/**
	 * Computes a steep bird's-eye camera pose looking North (-Z) from the South (+Z) side of a
	 * target footprint `(cx, cz, spanX, spanZ)` so the entire footprint + HUD margins fit cleanly
	 * in view while staying below `FAR_FOG_MAX_CAM_Y` (280m).
	 */
	private computeSouthBirdsEyePose(
		cx: number,
		cz: number,
		spanX: number,
		spanZ: number,
		swaySec: number,
		posOut: Vector3,
		lookOut: Vector3
	): { fov: number; far: number } {
		const aspect = Math.max(0.7, this.aspect);
		const isWideSpan = Math.max(spanX, spanZ) > 300.0;
		const pitchDeg = isWideSpan ? 54.0 : 56.5;
		let fov = isWideSpan ? 66.0 : 62.0;

		const pitchRad = MathUtils.degToRad(pitchDeg);
		const cotPitch = 1.0 / Math.tan(pitchRad);
		const sinP = Math.sin(pitchRad);
		const cosP = Math.cos(pitchRad);

		const calcRequiredH = (testFov: number): number => {
			const halfV = MathUtils.degToRad(testFov * 0.5);
			const tanHalfV = Math.tan(halfV);
			const tanHalfH = tanHalfV * aspect;
			const southBotAngle = Math.min(MathUtils.degToRad(86.5), pitchRad + halfV * 0.88);
			const southReachFactor = Math.max(0.28, cotPitch - 1.0 / Math.tan(southBotAngle));
			const hForZ = (spanZ * 0.5) / southReachFactor;
			const hForX = ((spanX * 0.5) / (tanHalfH * 0.90) + spanZ * 0.5 * cosP) * sinP;
			return Math.max(228.0, hForZ, hForX);
		};

		let h = calcRequiredH(fov);
		if (h > 272.0) {
			fov = Math.min(76.0, fov + 8.0);
			h = Math.min(274.0, calcRequiredH(fov));
		}

		const distSouth = h * cotPitch;
		const swayX = Math.sin(swaySec * 0.38) * 14.0;
		const lookBiasZ = spanZ * 0.04;

		posOut.set(cx + swayX, h, cz + lookBiasZ + distSouth);
		lookOut.set(cx, 10.0, cz + lookBiasZ);
		return { fov, far: PERSP_FAR };
	}

	private computeReturnCameraPose(posOut: Vector3, lookOut: Vector3): { fov: number; far: number; overheadUp: boolean } {
		if (!this.trackObj) {
			posOut.copy(this.droneStartPos);
			lookOut.copy(this.droneStartLook);
			return { fov: 80.0, far: PERSP_FAR, overheadUp: false };
		}
		this.trackObj.updateMatrixWorld(true);
		if (this.isMaterializing) {
			const frac = Math.max(0.0, Math.min(1.0, this.materializeFraction));
			this.getMaterializeCamDest(frac, _scratchLocal);
			posOut.copy(_scratchLocal);
			this.trackObj.localToWorld(posOut);
			lookOut.set(0, this.getMaterializeLookY(frac), 0);
			this.trackObj.localToWorld(lookOut);
			return { fov: PERSP_FOV, far: PERSP_FAR, overheadUp: false };
		}
		if (this.currCameraMode === CAMERA_MODE.OVERHEAD) {
			posOut.set(this.trackObj.position.x, OVERHEAD_CAM_ALTITUDE, this.trackObj.position.z);
			lookOut.set(this.trackObj.position.x, 0, this.trackObj.position.z);
			return { fov: this.overheadCamera.fov, far: this.overheadCamera.far, overheadUp: true };
		} else if (this.currCameraMode === CAMERA_MODE.SEEKER_VIEW && this.seekerAvailable) {
			this.computeSeekerViewWorldPose(posOut, lookOut);
			return { fov: PERSP_FOV, far: PERSP_FAR, overheadUp: false };
		} else if (this.currCameraMode === CAMERA_MODE.FRONT_VIEW) {
			this.computeFrontViewWorldPose(this.frontDroneTime, posOut, lookOut);
			return { fov: PERSP_FOV, far: PERSP_FAR, overheadUp: false };
		} else {
			const followCfg = FOLLOW_CAM_CONFIG[this.currCameraMode] ?? FOLLOW_CAM_CONFIG[CAMERA_MODE.FAR_FOLLOW]!;
			posOut.copy(followCfg.dest);
			this.trackObj.localToWorld(posOut);
			lookOut.set(0, followCfg.lookY, 0);
			this.trackObj.localToWorld(lookOut);
			return { fov: PERSP_FOV, far: PERSP_FAR, overheadUp: false };
		}
	}

	/**
	 * Blends position, look target, up vector, FOV, and far plane for drone fly-in/fly-back.
	 * When transitioning to/from high-altitude telephoto views (City View / Overhead), altitude,
	 * tan(fov/2), and far plane are log-linearly interpolated so the ground span drops/rises
	 * monotonically instead of zooming way out and revealing the ends of the 2 city blocks.
	 */
	private blendDroneTransition(
		fromPos: Vector3,
		fromLook: Vector3,
		fromUp: Vector3,
		fromFov: number,
		fromFar: number,
		toPos: Vector3,
		toLook: Vector3,
		toUp: Vector3,
		toFov: number,
		toFar: number,
		t: number
	): { fov: number; far: number } {
		_scratchBlendPos.lerpVectors(fromPos, toPos, t);
		_scratchBlendLook.lerpVectors(fromLook, toLook, t);
		this.perspCamera.up.lerpVectors(fromUp, toUp, t).normalize();

		const useGeometricDrop =
			Math.min(fromFov, toFov) < 30.0 &&
			Math.max(fromPos.y, toPos.y) > 200.0 &&
			fromPos.y > 1.0 &&
			toPos.y > 1.0 &&
			fromFov > 0.1 &&
			toFov > 0.1 &&
			fromFar > 1.0 &&
			toFar > 1.0;

		if (!useGeometricDrop) {
			return {
				fov: MathUtils.lerp(fromFov, toFov, t),
				far: MathUtils.lerp(fromFar, toFar, t)
			};
		}

		_scratchBlendPos.y = fromPos.y * Math.pow(toPos.y / fromPos.y, t);
		const fromTanHalf = Math.tan(MathUtils.degToRad(fromFov * 0.5));
		const toTanHalf = Math.tan(MathUtils.degToRad(toFov * 0.5));
		const tanHalf = fromTanHalf * Math.pow(toTanHalf / fromTanHalf, t);
		return {
			fov: 2.0 * MathUtils.radToDeg(Math.atan(tanHalf)),
			far: fromFar * Math.pow(toFar / fromFar, t)
		};
	}

	public setAspect(aspect: number, force = false): void {
		if (aspect <= 0) return;
		if (!force && Math.abs(this.aspect - aspect) < 1e-6) return;
		this.aspect = aspect;
		this.perspCamera.aspect = aspect;
		this.perspCamera.updateProjectionMatrix();

		this.overheadCamera.aspect = aspect;
		this.overheadCamera.fov = this.getOverheadFov();
		this.overheadCamera.updateProjectionMatrix();
	}

	public animate(
		prevCamera: boolean,
		nextCamera: boolean,
		frameTime: number,
		isMaterializing = false,
		materializeFraction = 0.0,
		vehicleType?: string,
		vehicleSpeed = 0.0
	): void {
		if (vehicleType !== undefined) {
			this.setVehicleType(vehicleType);
		}
		this.trackedVehicleSpeed = Math.max(0.0, Number.isFinite(vehicleSpeed) ? vehicleSpeed : 0.0);
		if (!this.trackObj) return;

		if (this.closeFollowOnly) {
			const isAllowed =
				this.currCameraMode === CAMERA_MODE.FAR_FOLLOW ||
				(this.currCameraMode === CAMERA_MODE.SEEKER_VIEW && this.seekerAvailable);
			if (!isAllowed) {
				this.currCameraMode = CAMERA_MODE.FAR_FOLLOW;
				this.prevCameraMode = CAMERA_MODE.FAR_FOLLOW;
				this.cancelViewTransition(true);
			}
			if (nextCamera || prevCamera) {
				this.toggleFollowCameraMode();
			}
		} else if (nextCamera || prevCamera) {
			const maxMode = this.getMaxSelectableCameraMode();
			this.prevCameraMode = this.currCameraMode;
			if (nextCamera) {
				this.currCameraMode = (this.currCameraMode + 1) as CAMERA_MODE;
				if (this.currCameraMode > maxMode) {
					this.currCameraMode = CAMERA_MODE.FRONT_VIEW;
				}
			}
			if (prevCamera) {
				this.currCameraMode = (this.currCameraMode - 1) as CAMERA_MODE;
				if (this.currCameraMode < CAMERA_MODE.FRONT_VIEW) {
					this.currCameraMode = maxMode;
				}
			}
			if (this.currCameraMode !== this.prevCameraMode) {
				if (this.currCameraMode === CAMERA_MODE.SEEKER_VIEW) {
					this.seekerLookInit = false;
				}
				this.setAspect(this.aspect, true);
				this.startModeTransition(this.prevCameraMode, this.currCameraMode);
			}
		}

		this.isMaterializing = isMaterializing;
		this.materializeFraction = Math.max(0.0, Math.min(1.0, materializeFraction));

		if (this.droneActive) {
			const dtSafe = Math.max(0.0, frameTime);
			this.dronePhaseElapsedSec += dtSafe;
			this.droneStabilizeTime += dtSafe;
			const p = this.droneProgress;
			const phase = this.dronePhase;
			let targetFov = 74.0;
			let targetFar = PERSP_FAR;
			let droneStabCfg: DroneStabilizationConfig = DRONE_STABILIZE_ORBIT;
			let droneStabWeight = 1.0;
			this.perspCamera.up.set(0, 1, 0);

			if (phase === REACTOR_PHASE.MINIGAME_INTRO_CINEMATIC) {
				// Fly from current camera to player's objective spire in Square X (showing 2s rise),
				// then fly back to the player's spawn location in Square X-1 (or Center Reactor for X=0)
				const sx = this.droneMinigameSpireX;
				const sz = this.droneMinigameSpireZ;
				const tx = this.trackObj ? this.trackObj.position.x : 0.0;
				const tz = this.trackObj ? this.trackObj.position.z : 0.0;
				const baseAz = Math.atan2(tx - sx, tz - sz);
				const flyInEnd = MINIGAME_INTRO_FLY_TO_DURATION / MINIGAME_INTRO_DURATION;
				const flyBackStart = 1.0 - MINIGAME_INTRO_FLY_BACK_DURATION / MINIGAME_INTRO_DURATION;

				const orbitU = MathUtils.clamp((p - flyInEnd) / Math.max(0.05, flyBackStart - flyInEnd), 0.0, 1.0);
				const az = baseAz + MathUtils.lerp(-0.38, 0.38, orbitU);
				const radius = 48.0;
				const orbitY = 26.0 + Math.sin(orbitU * Math.PI) * 5.0;
				_scratchDronePos.set(sx + Math.sin(az) * radius, orbitY, sz + Math.cos(az) * radius);
				_scratchDroneLook.set(sx, 11.5, sz);

				if (p < flyInEnd) {
					const t = smoothstep01(p / flyInEnd);
					droneStabWeight = this.droneStartedFromDrone ? 1.0 : t;
					const blended = this.blendDroneTransition(
						this.droneStartPos,
						this.droneStartLook,
						this.droneStartUp,
						this.droneStartFov,
						this.droneStartFar,
						_scratchDronePos,
						_scratchDroneLook,
						_scratchUpY,
						72.0,
						PERSP_FAR,
						t
					);
					// Add gentle vertical fly-over arc when flying across sectors
					const hop = Math.sin(t * Math.PI) * 32.0;
					_scratchBlendPos.y += hop;
					targetFov = blended.fov;
					targetFar = blended.far;
				} else if (p > flyBackStart) {
					const retInfo = this.computeReturnCameraPose(_scratchReturnPos, _scratchReturnLook);
					const t = smoothstep01((p - flyBackStart) / (1.0 - flyBackStart));
					droneStabWeight = 1.0 - t;
					const blended = this.blendDroneTransition(
						_scratchDronePos,
						_scratchDroneLook,
						_scratchUpY,
						72.0,
						PERSP_FAR,
						_scratchReturnPos,
						_scratchReturnLook,
						retInfo.overheadUp ? _scratchUpNorth : _scratchUpY,
						retInfo.fov,
						retInfo.far,
						t
					);
					const hop = Math.sin(t * Math.PI) * 28.0;
					_scratchBlendPos.y += hop;
					targetFov = blended.fov;
					targetFar = blended.far;
					this.camPos.copy(_scratchBlendPos);
					this.lookAtPos.copy(_scratchBlendLook);
					this.dragPos.copy(_scratchBlendLook);
				} else {
					_scratchBlendPos.copy(_scratchDronePos);
					_scratchBlendLook.copy(_scratchDroneLook);
					targetFov = 72.0;
				}
			} else if (phase === REACTOR_PHASE.MINIGAME_ACTIVE) {
				// Early finisher spire-release drone:
				// 0.0..1.05s: track the launched spire's parabolic arc toward Square X+1's Power Collector while beginning climb
				// 1.05..2.40s: pull up to South-side angled bird's-eye view framing half of X (all spires) + half of X+1 (collector)
				// 2.40s+: gentle South-rim hover patrol watching remaining racers finish and spires impact the collector
				droneStabCfg = DRONE_STABILIZE_AERIAL;
				const elapsed = this.dronePhaseElapsedSec;
				const glideDur = 2.40;
				const swaySec = Math.max(0.0, elapsed - glideDur);
				const perchProj = this.computeSouthBirdsEyePose(
					this.droneWatchCenterX,
					this.droneWatchCenterZ,
					this.droneWatchSpanX,
					this.droneWatchSpanZ,
					swaySec,
					_scratchDronePos,
					_scratchDroneLook
				);

				if (elapsed < glideDur) {
					const posT = smoothstep01(elapsed / glideDur);
					droneStabWeight = this.droneStartedFromDrone ? 1.0 : posT;
					const blended = this.blendDroneTransition(
						this.droneStartPos,
						this.droneStartLook,
						this.droneStartUp,
						this.droneStartFov,
						this.droneStartFar,
						_scratchDronePos,
						_scratchDroneLook,
						_scratchUpY,
						perchProj.fov,
						perchProj.far,
						posT
					);
					targetFov = blended.fov;
					targetFar = blended.far;

					// Smoothly track the soaring spire arc (0..1.05s), then pan onto the split X / X+1 bird's-eye center (1.05..2.40s)
					if (this.droneHadInitialArc || this.droneArcActive) {
						const trackTarget = this.droneArcActive ? this.droneArcPos : this.droneCollectorPos;
						const acquireT = smoothstep01(elapsed / 0.35);
						const releaseT = smoothstep01((elapsed - 1.05) / (glideDur - 1.05));
						_scratchArcLook.lerpVectors(this.droneStartLook, trackTarget, acquireT);
						_scratchBlendLook.lerpVectors(_scratchArcLook, _scratchDroneLook, releaseT);
					}
				} else {
					_scratchBlendPos.copy(_scratchDronePos);
					_scratchBlendLook.copy(_scratchDroneLook);
					targetFov = perchProj.fov;
					targetFar = perchProj.far;
				}
			} else if (phase === REACTOR_PHASE.WORM_ROUND_ACTIVE) {
				// 4s Worm Hunt outro: stop time & fly drone up to mid-building height (~68m, half of ~136m skyscrapers)
				// inside the open sunken inner quadrant, looking diagonally outward across the Spire Collector into
				// all 3 restoring outer perimeter sectors as their buildings rise past eye level.
				droneStabCfg = DRONE_STABILIZE_AERIAL;
				const elapsed = this.dronePhaseElapsedSec;
				const glideDur = 1.45;
				const swaySec = Math.max(0.0, elapsed - glideDur);
				const sx = this.droneCollectorPos.x >= 0.0 ? 1.0 : -1.0;
				const sz = this.droneCollectorPos.z >= 0.0 ? 1.0 : -1.0;
				const dirX = sx * Math.SQRT1_2;
				const dirZ = sz * Math.SQRT1_2;
				const perpX = -dirZ;
				const perpZ = dirX;
				const lateralDrift = Math.sin(swaySec * 0.55) * 14.0;
				const altitudeDrift = Math.sin(swaySec * 0.85) * 2.5;
				const perchFov = MathUtils.clamp(68.0 + Math.max(0.0, 1.35 - this.aspect) * 14.0, 68.0, 76.0);

				_scratchDronePos.set(
					sx * 54.0 + perpX * lateralDrift,
					68.0 + altitudeDrift,
					sz * 54.0 + perpZ * lateralDrift
				);
				_scratchDroneLook.set(
					sx * 285.0 + perpX * (lateralDrift * 0.35),
					46.0,
					sz * 285.0 + perpZ * (lateralDrift * 0.35)
				);

				if (elapsed < glideDur) {
					const posT = smoothstep01(elapsed / glideDur);
					droneStabWeight = this.droneStartedFromDrone ? 1.0 : posT;
					const blended = this.blendDroneTransition(
						this.droneStartPos,
						this.droneStartLook,
						this.droneStartUp,
						this.droneStartFov,
						this.droneStartFar,
						_scratchDronePos,
						_scratchDroneLook,
						_scratchUpY,
						perchFov,
						PERSP_FAR,
						posT
					);
					targetFov = blended.fov;
					targetFar = blended.far;

					// If the viewed/spectated player collected the last white worm spire, briefly track its arc into the collector before framing the rising skyline
					if (this.droneHadInitialArc || this.droneArcActive) {
						const trackTarget = this.droneArcActive ? this.droneArcPos : this.droneCollectorPos;
						const acquireT = smoothstep01(elapsed / 0.28);
						const releaseT = smoothstep01((elapsed - 0.72) / (glideDur - 0.72));
						_scratchArcLook.lerpVectors(this.droneStartLook, trackTarget, acquireT);
						_scratchBlendLook.lerpVectors(_scratchArcLook, _scratchDroneLook, releaseT);
					}
				} else {
					_scratchBlendPos.copy(_scratchDronePos);
					_scratchBlendLook.copy(_scratchDroneLook);
					targetFov = perchFov;
					targetFar = PERSP_FAR;
				}
			} else if (phase === REACTOR_PHASE.MINIGAME_OUTRO_POWERUP) {
				// 6s 3-sector power-up showcase from a South-side angled bird's-eye view framing all 3 target sectors
				droneStabCfg = DRONE_STABILIZE_AERIAL;
				const rx = this.droneRisingSqX;
				const rz = this.droneRisingSqZ;
				const elapsed = p * SQUARE_POWERUP_DURATION;
				const wasAlreadyAerial = this.droneStartPos.y > 140.0;
				const glideDur = wasAlreadyAerial ? 2.0 : 2.7;
				const swaySec = Math.max(0.0, elapsed - glideDur);
				const perchProj = this.computeSouthBirdsEyePose(
					rx,
					rz,
					this.droneRisingSpanX,
					this.droneRisingSpanZ,
					swaySec,
					_scratchDronePos,
					_scratchDroneLook
				);

				if (elapsed < glideDur) {
					const posT = smoothstep01(elapsed / glideDur);
					droneStabWeight = this.droneStartedFromDrone ? 1.0 : posT;
					const blended = this.blendDroneTransition(
						this.droneStartPos,
						this.droneStartLook,
						this.droneStartUp,
						this.droneStartFov,
						this.droneStartFar,
						_scratchDronePos,
						_scratchDroneLook,
						_scratchUpY,
						perchProj.fov,
						perchProj.far,
						posT
					);
					targetFov = blended.fov;
					targetFar = blended.far;

					// For the final finisher starting on the ground, briefly track the final spire's arc into Square X+1's collector before pulling out to the full sector view
					if (!wasAlreadyAerial && (this.droneHadInitialArc || this.droneArcActive)) {
						const trackTarget = this.droneArcActive ? this.droneArcPos : this.droneCollectorPos;
						const acquireT = smoothstep01(elapsed / 0.35);
						const releaseT = smoothstep01((elapsed - 1.05) / (glideDur - 1.05));
						_scratchArcLook.lerpVectors(this.droneStartLook, trackTarget, acquireT);
						_scratchBlendLook.lerpVectors(_scratchArcLook, _scratchDroneLook, releaseT);
					}
				} else {
					_scratchBlendPos.copy(_scratchDronePos);
					_scratchBlendLook.copy(_scratchDroneLook);
					targetFov = perchProj.fov;
					targetFar = perchProj.far;
				}
			} else if (phase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE) {
				// Early finisher drone camera showing the entire Reactor square from a distance while waiting
				droneStabCfg = DRONE_STABILIZE_AERIAL;
				const elapsed = this.dronePhaseElapsedSec;
				const glideDur = 2.2;
				const swaySec = Math.max(0.0, elapsed - glideDur);
				const aspectScale = Math.max(1.0, 1.25 / Math.max(0.7, this.aspect));
				const orbitR = 195.0 * aspectScale;
				const orbitY = 142.0 * Math.min(1.35, aspectScale);
				const az = Math.sin(swaySec * 0.22) * 0.35;
				_scratchDronePos.set(Math.sin(az) * orbitR, orbitY, Math.cos(az) * orbitR);
				_scratchDroneLook.set(0.0, 8.0, 0.0);

				if (elapsed < glideDur) {
					const posT = smoothstep01(elapsed / glideDur);
					droneStabWeight = this.droneStartedFromDrone ? 1.0 : posT;
					const blended = this.blendDroneTransition(
						this.droneStartPos,
						this.droneStartLook,
						this.droneStartUp,
						this.droneStartFov,
						this.droneStartFar,
						_scratchDronePos,
						_scratchDroneLook,
						_scratchUpY,
						66.0,
						PERSP_FAR,
						posT
					);
					targetFov = blended.fov;
					targetFar = blended.far;
				} else {
					_scratchBlendPos.copy(_scratchDronePos);
					_scratchBlendLook.copy(_scratchDroneLook);
					targetFov = 66.0;
					targetFar = PERSP_FAR;
				}
			} else if (phase === REACTOR_PHASE.RESTORING_CITY) {
				// Full 360-degree title-intro orbit around the elevated Fusion Reactor while Center Court buildings rise
				const startAz =
					Math.hypot(this.droneStartPos.x, this.droneStartPos.z) > 2.0
						? Math.atan2(this.droneStartPos.x, this.droneStartPos.z)
						: 0.0;
				const theta = startAz + p * Math.PI * 2.0;
				const radius = 58.0; // Matches INTRO_ORBIT_RADIUS in intro.ts
				const orbitY = Math.max(40.0, this.droneReactorWorldY + 18.0); // Matches INTRO_ORBIT_HEIGHT_OFFSET
				const lookY = Math.max(12.0, this.droneReactorWorldY - 2.0); // Matches INTRO_ORBIT_LOOK_Y_OFFSET
				_scratchDronePos.set(Math.sin(theta) * radius, orbitY, Math.cos(theta) * radius);
				_scratchDroneLook.set(0.0, lookY, 0.0);

				const wasHighOrbit =
					this.droneStartPos.y > 100.0 && Math.hypot(this.droneStartPos.x, this.droneStartPos.z) < 95.0;
				const glideDur = wasHighOrbit ? 0.0 : 1.8;
				if (glideDur > 0.0 && this.dronePhaseElapsedSec < glideDur) {
					const t = smoothstep01(this.dronePhaseElapsedSec / glideDur);
					droneStabWeight = this.droneStartedFromDrone ? 1.0 : t;
					const blended = this.blendDroneTransition(
						this.droneStartPos,
						this.droneStartLook,
						this.droneStartUp,
						this.droneStartFov,
						this.droneStartFar,
						_scratchDronePos,
						_scratchDroneLook,
						_scratchUpY,
						PERSP_FOV,
						PERSP_FAR,
						t
					);
					targetFov = blended.fov;
					targetFar = blended.far;
				} else {
					_scratchBlendPos.copy(_scratchDronePos);
					_scratchBlendLook.copy(_scratchDroneLook);
					targetFov = PERSP_FOV;
					targetFar = PERSP_FAR;
				}
			} else if (phase === REACTOR_PHASE.SESSION_SUMMARY) {
				// High continuous 360-deg orbit spinning around the fully restored Center Reactor (similar to title intro)
				const elapsed = this.dronePhaseElapsedSec;
				const startAz =
					Math.hypot(this.droneStartPos.x, this.droneStartPos.z) > 2.0
						? Math.atan2(this.droneStartPos.x, this.droneStartPos.z)
						: 0.0;
				const wasHighOrbit =
					this.droneStartPos.y > 100.0 && Math.hypot(this.droneStartPos.x, this.droneStartPos.z) < 95.0;

				if (wasHighOrbit) {
					// Already on the high Reactor orbit from RESTORING_CITY: continue spinning seamlessly with zero pause
					const easeT = smoothstep01(elapsed / 2.2);
					const theta = startAz + elapsed * ((Math.PI * 2.0) / 14.0);
					const radius = MathUtils.lerp(58.0, 64.0, easeT);
					const orbitY = Math.max(40.0, this.droneReactorWorldY + MathUtils.lerp(18.0, 20.0, easeT));
					const lookY = Math.max(12.0, this.droneReactorWorldY - 2.0);
					_scratchBlendPos.set(Math.sin(theta) * radius, orbitY, Math.cos(theta) * radius);
					_scratchBlendLook.set(0.0, lookY, 0.0);
					targetFov = MathUtils.lerp(this.droneStartFov, 72.0, easeT);
					targetFar = PERSP_FAR;
				} else {
					const glideDur = 2.8;
					const orbitTime = Math.max(0.0, elapsed - glideDur * 0.45);
					const theta = startAz + orbitTime * ((Math.PI * 2.0) / 16.0);
					const radius = 64.0;
					const orbitY = Math.max(40.0, this.droneReactorWorldY + 20.0);
					const lookY = Math.max(12.0, this.droneReactorWorldY - 2.0);
					_scratchDronePos.set(Math.sin(theta) * radius, orbitY, Math.cos(theta) * radius);
					_scratchDroneLook.set(0.0, lookY, 0.0);

					if (elapsed < glideDur) {
						const t = smoothstep01(elapsed / glideDur);
						droneStabWeight = this.droneStartedFromDrone ? 1.0 : t;
						const blended = this.blendDroneTransition(
							this.droneStartPos,
							this.droneStartLook,
							this.droneStartUp,
							this.droneStartFov,
							this.droneStartFar,
							_scratchDronePos,
							_scratchDroneLook,
							_scratchUpY,
							68.0,
							PERSP_FAR,
							t
						);
						targetFov = blended.fov;
						targetFar = blended.far;
					} else {
						_scratchBlendPos.copy(_scratchDronePos);
						_scratchBlendLook.copy(_scratchDroneLook);
						targetFov = 68.0;
						targetFar = PERSP_FAR;
					}
				}
			} else {
				let radius = 56.0;
				let azStart = -0.55;
				let azEnd = 0.68;
				let orbitYOffset = 14.0;
				let orbitYSweep = 0.0;
				let lookOffset = -2.0;
				let cinematicFov = 72.0;
				let flyInEnd = 0.30;
				let flyBackStart = 0.72;

				if (phase === REACTOR_PHASE.CINEMATIC_LOWERING) {
					radius = 68.0;
					azStart = 0.65;
					azEnd = -0.72;
					orbitYOffset = 18.0;
					orbitYSweep = -8.0;
					lookOffset = -4.0;
					flyInEnd = CINEMATIC_LOWERING_FLY_IN_DURATION / CINEMATIC_LOWERING_DURATION;
					flyBackStart = 1.0 - CINEMATIC_LOWERING_FLY_BACK_DURATION / CINEMATIC_LOWERING_DURATION;
				} else if (phase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC) {
					radius = 122.0;
					azStart = 0.58;
					azEnd = -0.52;
					orbitYOffset = 58.0;
					lookOffset = -6.0;
					flyInEnd = CINEMATIC_RESTORE_CHARGES_FLY_IN / CINEMATIC_RESTORE_CHARGES_DURATION;
					flyBackStart = 1.0 - CINEMATIC_RESTORE_CHARGES_FLY_BACK / CINEMATIC_RESTORE_CHARGES_DURATION;
				} else if (phase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC) {
					// Stay high with the rising Reactor and ease seamlessly into the exact title-intro orbit pose (az=0, r=58, fov=80)
					const towerRiseStart =
						(CINEMATIC_RESTORE_REACTOR_FLY_IN +
							CINEMATIC_RESTORE_POWER_ON_DURATION +
							CINEMATIC_RESTORE_RETRACT_DURATION +
							CINEMATIC_RESTORE_TIER_RISE_DURATION +
							CINEMATIC_RESTORE_ARMS_DURATION) /
						CINEMATIC_RESTORE_REACTOR_DURATION;
					const riseBlend = smoothstep01((p - towerRiseStart) / Math.max(0.05, 1.0 - towerRiseStart));
					radius = MathUtils.lerp(80.0, 58.0, riseBlend);
					azStart = -0.72;
					azEnd = 0.0;
					orbitYOffset = 18.0;
					lookOffset = MathUtils.lerp(-4.0, -2.0, riseBlend);
					cinematicFov = MathUtils.lerp(72.0, PERSP_FOV, riseBlend);
					flyInEnd = CINEMATIC_RESTORE_REACTOR_FLY_IN / CINEMATIC_RESTORE_REACTOR_DURATION;
					flyBackStart = 1.01; // No fly-back: continue directly into the 360-deg RESTORING_CITY orbit
				}

				const azimuth = MathUtils.lerp(azStart, azEnd, p);
				const orbitY = Math.max(20.0, this.droneReactorWorldY + orbitYOffset + orbitYSweep * p);
				_scratchDronePos.set(Math.sin(azimuth) * radius, orbitY, Math.cos(azimuth) * radius);
				_scratchDroneLook.set(0, Math.max(8.0, this.droneReactorWorldY + lookOffset), 0);

				if (p < flyInEnd) {
					const t = smoothstep01(p / flyInEnd);
					droneStabWeight = this.droneStartedFromDrone ? 1.0 : t;
					const blended = this.blendDroneTransition(
						this.droneStartPos,
						this.droneStartLook,
						this.droneStartUp,
						this.droneStartFov,
						this.droneStartFar,
						_scratchDronePos,
						_scratchDroneLook,
						_scratchUpY,
						cinematicFov,
						PERSP_FAR,
						t
					);
					targetFov = blended.fov;
					targetFar = blended.far;
				} else if (p > flyBackStart) {
					const retInfo = this.computeReturnCameraPose(_scratchReturnPos, _scratchReturnLook);
					const t = smoothstep01((p - flyBackStart) / (1.0 - flyBackStart));
					droneStabWeight = 1.0 - t;
					const blended = this.blendDroneTransition(
						_scratchDronePos,
						_scratchDroneLook,
						_scratchUpY,
						cinematicFov,
						PERSP_FAR,
						_scratchReturnPos,
						_scratchReturnLook,
						retInfo.overheadUp ? _scratchUpNorth : _scratchUpY,
						retInfo.fov,
						retInfo.far,
						t
					);
					targetFov = blended.fov;
					targetFar = blended.far;
					this.camPos.copy(_scratchBlendPos);
					this.lookAtPos.copy(_scratchBlendLook);
					this.dragPos.copy(_scratchBlendLook);
				} else {
					_scratchBlendPos.copy(_scratchDronePos);
					_scratchBlendLook.copy(_scratchDroneLook);
					targetFov = cinematicFov;
				}
			}

			// Record pre-stabilization geometric base pose for seamless chained drone handoffs, then apply unified stabilization
			this.lastDroneBasePos.copy(_scratchBlendPos);
			if (droneStabWeight > 1e-4) {
				applyDroneStabilization(
					_scratchBlendPos,
					_scratchBlendLook,
					this.perspCamera.up,
					this.droneStabilizeTime,
					droneStabCfg,
					droneStabWeight
				);
			}

			if (Math.abs(this.perspCamera.fov - targetFov) > 0.01 || Math.abs(this.perspCamera.far - targetFar) > 0.1) {
				this.perspCamera.fov = targetFov;
				this.perspCamera.far = targetFar;
				this.perspCamera.updateProjectionMatrix();
			}
			this.lastRenderedLookAt.copy(_scratchBlendLook);
			this.perspCamera.position.copy(_scratchBlendPos);
			this.perspCamera.lookAt(_scratchBlendLook);
			this.prevCameraMode = this.currCameraMode;
			return;
		}

		if (isMaterializing) {
			this.cancelViewTransition(true);
			const u = Math.max(0.0, Math.min(1.0, materializeFraction));
			this.getMaterializeCamDest(u, _scratchLocal);

			_scratchWorldCamDest.copy(_scratchLocal);
			this.trackObj.localToWorld(_scratchWorldCamDest);

			_scratchWorldDragTarget.set(0, this.getMaterializeLookY(u), 0.0);
			this.trackObj.localToWorld(_scratchWorldDragTarget);

			this.camPos.copy(_scratchWorldCamDest);
			this.lookAtPos.copy(_scratchWorldDragTarget);
			this.dragPos.copy(_scratchWorldDragTarget);
			this.lastRenderedLookAt.copy(this.lookAtPos);
			this.chaseHorizonBlend = u;

			this.perspCamera.up.set(0, 1, 0);
			this.perspCamera.position.copy(this.camPos);
			this.perspCamera.lookAt(this.lookAtPos);

			this.wasMaterializing = true;
			return;
		}

		const justFinishedMaterializing = this.wasMaterializing;
		this.wasMaterializing = false;

		if (justFinishedMaterializing) {
			// Materialization sweep lands directly on FAR_FOLLOW_CAM_DEST & FAR_FOLLOW_LOOK_Y
			this.getMaterializeCamDest(1.0, _scratchLocal);
			_scratchWorldCamDest.copy(_scratchLocal);
			this.trackObj.localToWorld(_scratchWorldCamDest);
			this.camPos.copy(_scratchWorldCamDest);

			_scratchWorldDragTarget.set(0, FAR_FOLLOW_LOOK_Y, 0.0);
			this.trackObj.localToWorld(_scratchWorldDragTarget);
			this.lookAtPos.copy(_scratchWorldDragTarget);
			this.dragPos.copy(_scratchWorldDragTarget);
			this.lastRenderedLookAt.copy(this.lookAtPos);
			this.chaseHorizonBlend = 1.0;
			this.perspCamera.up.set(0, 1, 0);
			this.perspCamera.position.copy(this.camPos);
			this.perspCamera.lookAt(this.lookAtPos);

			// If active mode is non-rear-chase (e.g. FRONT_VIEW/OVERHEAD/SEEKER_VIEW),
			// transition smoothly from the materialize end location (FAR_FOLLOW) to currCameraMode.
			if (this.currCameraMode !== CAMERA_MODE.FAR_FOLLOW) {
				this.startModeTransition(CAMERA_MODE.FAR_FOLLOW, this.currCameraMode);
			}
		}

		if (this.currCameraMode === CAMERA_MODE.FRONT_VIEW) {
			const dtSafe = Math.max(0.0, frameTime);
			this.frontDroneTime += dtSafe;
			if (!this.frontDroneAzimuthInit) {
				this.seedFrontDroneAzimuth();
			}
			const baseOmega = (Math.PI * 2.0) / FRONT_DRONE_ORBIT_PERIOD_SEC;
			const speedMod =
				0.68 +
				0.50 * Math.sin(this.frontDroneTime * 0.42 + 0.6) +
				0.20 * Math.sin(this.frontDroneTime * 0.97 + 2.1);
			const halfSliceRad = this.getFrontDroneRearSliceHalfAngleRad();

			if (halfSliceRad === null) {
				// Parked (0 velocity): unrestricted 360-degree world-space orbit around the vehicle
				const targetOmega = baseOmega * Math.max(0.24, speedMod);
				this.frontDroneOmega += (targetOmega - this.frontDroneOmega) * (1.0 - Math.exp(-5.0 * dtSafe));
				this.frontDroneAzimuth += this.frontDroneOmega * dtSafe;
			} else {
				// Moving: restrict drone to speed-interpolated rear pie slice (90 deg -> 30 deg),
				// smoothly transitioning back into the slice whenever a turn or speed surge puts it outside.
				this.trackObj.updateMatrixWorld(true);
				_scratchVehFwd.set(0, 0, 1).applyQuaternion(this.trackObj.quaternion);
				const fwdYaw = Math.atan2(_scratchVehFwd.x, _scratchVehFwd.z);
				const rearYaw = fwdYaw + Math.PI;
				const relAz = shortestYawDelta(rearYaw, this.frontDroneAzimuth);

				if (Math.abs(relAz) > halfSliceRad) {
					// Smoothly arc back into the nearest side of the rear pie slice
					const boostFrac = MathUtils.clamp(
						(MathUtils.degToRad(45.0) - halfSliceRad) / MathUtils.degToRad(30.0),
						0.0,
						1.0
					);
					const nearestTargetRel = Math.sign(relAz || 1.0) * (halfSliceRad * 0.88);
					const deltaBack = nearestTargetRel - relAz;
					const returnGain = 3.2 + 1.8 * boostFrac;
					const maxReturnOmega = 3.2 + 1.4 * boostFrac;
					const desiredOmega = MathUtils.clamp(deltaBack * returnGain, -maxReturnOmega, maxReturnOmega);
					this.frontDroneOmega += (desiredOmega - this.frontDroneOmega) * (1.0 - Math.exp(-8.5 * dtSafe));
					const nextRel = relAz + this.frontDroneOmega * dtSafe;
					if (Math.abs(nextRel) <= halfSliceRad) {
						this.frontDroneDir = nextRel >= 0.0 ? -1.0 : 1.0;
					}
					this.frontDroneAzimuth = rearYaw + nextRel;
				} else {
					// Roam smoothly back and forth within the allowed rear pie slice
					if (relAz >= halfSliceRad * 0.85 && this.frontDroneDir > 0.0) {
						this.frontDroneDir = -1.0;
					} else if (relAz <= -halfSliceRad * 0.85 && this.frontDroneDir < 0.0) {
						this.frontDroneDir = 1.0;
					}
					const sliceScale = MathUtils.clamp(halfSliceRad / (Math.PI * 0.25), 0.34, 1.0);
					const desiredOmega = baseOmega * Math.max(0.28, speedMod) * sliceScale * this.frontDroneDir;
					this.frontDroneOmega += (desiredOmega - this.frontDroneOmega) * (1.0 - Math.exp(-5.0 * dtSafe));
					const nextRel = MathUtils.clamp(relAz + this.frontDroneOmega * dtSafe, -halfSliceRad, halfSliceRad);
					this.frontDroneAzimuth = rearYaw + nextRel;
				}
			}
		}

		if (this.seekerCineActive) {
			if (this.updateSeekerLengthenCinematic(frameTime)) {
				this.prevCameraMode = this.currCameraMode;
				return;
			}
		}

		if (this.viewTransActive) {
			this.updateViewTransition(frameTime);
			this.prevCameraMode = this.currCameraMode;
			return;
		}

		if (FOLLOW_CAM_CONFIG[this.currCameraMode]) {
			const followCfg = FOLLOW_CAM_CONFIG[this.currCameraMode]!;
			const isFrontView = this.currCameraMode === CAMERA_MODE.FRONT_VIEW;
			let followDistance = followCfg.distance;

			if (isFrontView) {
				this.computeFrontViewWorldPose(this.frontDroneTime, _scratchWorldCamDest, _scratchWorldDragTarget);
				followDistance = Math.max(1.0, _scratchWorldCamDest.distanceTo(_scratchWorldDragTarget));
			} else {
				_scratchWorldCamDest.copy(followCfg.dest);
				this.trackObj.localToWorld(_scratchWorldCamDest);

				_scratchWorldDragTarget.set(0, followCfg.lookY, 0.0);
				this.trackObj.localToWorld(_scratchWorldDragTarget);
			}

			// Snap cleanly when coming from overhead views or crossing between front and rear views
			// so the camera never sweeps straight through the vehicle or trail.
			const switchedSide =
				isFrontView !== (this.prevCameraMode === CAMERA_MODE.FRONT_VIEW);
			const snapOnMaterializeEnd =
				justFinishedMaterializing && isFrontView;
			if (
				snapOnMaterializeEnd ||
				((this.prevCameraMode === CAMERA_MODE.OVERHEAD ||
					switchedSide) &&
					!justFinishedMaterializing)
			) {
				this.camPos.copy(_scratchWorldCamDest);
				this.lookAtPos.copy(_scratchWorldDragTarget);
				this.dragPos.copy(_scratchWorldDragTarget);
				this.chaseHorizonBlend = 1.0;
			} else {
				const halfSpanWorld = GRID_HALF_EXTENT * GRID_SPACING;
				const fullSpanWorld = halfSpanWorld * 2;
				const targetWrapDZ = _scratchWorldDragTarget.z - this.lookAtPos.z;
				if (Math.abs(targetWrapDZ) > halfSpanWorld) {
					const shiftZ = Math.round(targetWrapDZ / fullSpanWorld) * fullSpanWorld;
					if (shiftZ !== 0) {
						this.applyToroidalWrapOffset(0, shiftZ);
					}
				}

				// Smooth dolly/tracking matching original math; for FRONT_VIEW, advect camPos by lookAtPos
				// delta first so forward speed (up to 60 m/s) cannot overtake and pass the front camera,
				// while preserving the smooth turn-swing arc around corners and live drone motion.
				const prevLookX = this.lookAtPos.x;
				const prevLookY = this.lookAtPos.y;
				const prevLookZ = this.lookAtPos.z;
				this.dragPos.lerp(_scratchWorldDragTarget, Math.min(1.0, frameTime * 20));
				this.lookAtPos.lerp(this.dragPos, Math.min(1.0, frameTime * 15));
				if (isFrontView) {
					this.camPos.x += this.lookAtPos.x - prevLookX;
					this.camPos.y += this.lookAtPos.y - prevLookY;
					this.camPos.z += this.lookAtPos.z - prevLookZ;
				}

				_scratchDollyVec.subVectors(this.camPos, this.lookAtPos);
				const dLen = _scratchDollyVec.length();
				if (dLen > 0.001) {
					_scratchDollyVec.multiplyScalar(followDistance / dLen);
					_scratchDesiredPos.addVectors(this.lookAtPos, _scratchDollyVec);
					this.camPos.lerp(_scratchDesiredPos, Math.min(1.0, frameTime * 4.0));
				}
				this.camPos.lerp(_scratchWorldCamDest, Math.min(1.0, frameTime * (isFrontView ? 4.8 : 2.0)));

				// Keep vertical altitude responsive to vehicle elevation changes (jumps) and drone bobbing
				// to prevent the camera from sagging down into the rising trail ribbon
				this.camPos.y = MathUtils.lerp(this.camPos.y, _scratchWorldCamDest.y, Math.min(1.0, frameTime * 8.0));
				if (followCfg.lockChaseHorizon) {
					this.chaseHorizonBlend = Math.min(1.0, this.chaseHorizonBlend + frameTime * 3.0);
				}
			}

			_scratchChaseLook.copy(this.lookAtPos);
			if (followCfg.lockChaseHorizon) {
				const horizDist = Math.hypot(
					this.lookAtPos.x - this.camPos.x,
					this.lookAtPos.z - this.camPos.z
				);
				const horizonAimY = this.camPos.y - horizDist * CHASE_PITCH_TAN;
				_scratchChaseLook.y = MathUtils.lerp(
					this.lookAtPos.y,
					horizonAimY,
					smoothstep01(this.chaseHorizonBlend)
				);
			}
			this.lastRenderedLookAt.copy(_scratchChaseLook);
			if (isFrontView) {
				this.applyFrontViewGimbalUp(this.camPos, _scratchChaseLook, this.frontDroneTime);
			} else {
				this.perspCamera.up.set(0, 1, 0);
			}
			this.perspCamera.position.copy(this.camPos);
			this.perspCamera.lookAt(_scratchChaseLook);
		} else if (this.currCameraMode === CAMERA_MODE.SEEKER_VIEW && this.seekerAvailable) {
			const dtSafe = Math.max(0.0, frameTime);
			this.computeSeekerViewWorldPose(_scratchWorldCamDest, _scratchWorldDragTarget);

			const halfSpanWorld = GRID_HALF_EXTENT * GRID_SPACING;
			const fullSpanWorld = halfSpanWorld * 2;
			if (this.seekerLookInit) {
				const targetWrapDZ = _scratchWorldDragTarget.z - this.lookAtPos.z;
				if (Math.abs(targetWrapDZ) > halfSpanWorld) {
					const shiftZ = Math.round(targetWrapDZ / fullSpanWorld) * fullSpanWorld;
					if (shiftZ !== 0) {
						this.applyToroidalWrapOffset(0, shiftZ);
					}
				}
			}

			this.camPos.copy(_scratchWorldCamDest);
			if (!this.seekerLookInit || this.prevCameraMode !== CAMERA_MODE.SEEKER_VIEW) {
				this.lookAtPos.copy(_scratchWorldDragTarget);
				this.dragPos.copy(_scratchWorldDragTarget);
				this.seekerSmoothBank = MathUtils.clamp(this.seekerBank * 0.35, -0.24, 0.24);
				this.seekerLookInit = true;
			} else {
				const lookAlpha = 1.0 - Math.exp(-10.0 * dtSafe);
				this.lookAtPos.lerp(_scratchWorldDragTarget, lookAlpha);
				this.dragPos.copy(this.lookAtPos);
				const targetBank = MathUtils.clamp(this.seekerBank * 0.35, -0.24, 0.24);
				this.seekerSmoothBank = MathUtils.damp(this.seekerSmoothBank, targetBank, 7.0, dtSafe);
			}

			this.lastRenderedLookAt.copy(this.lookAtPos);
			this.applySeekerBankUp(this.camPos, this.lookAtPos);
			this.perspCamera.position.copy(this.camPos);
			this.perspCamera.lookAt(this.lookAtPos);
		} else if (this.currCameraMode === CAMERA_MODE.OVERHEAD) {
			// Position perspective projection camera high in the sky directly above the vehicle
			this.overheadCamera.position.set(
				this.trackObj.position.x,
				OVERHEAD_CAM_ALTITUDE,
				this.trackObj.position.z
			);

			// Up vector pointing North (-Z) so +Z (South) is downward on screen
			this.overheadCamera.up.set(0, 0, -1);
			this.overheadCamera.lookAt(
				this.trackObj.position.x,
				0,
				this.trackObj.position.z
			);
		}

		this.prevCameraMode = this.currCameraMode;
	}

	public snapToTarget(): void {
		this.droneActive = false;
		this.seekerCineActive = false;
		this.isMaterializing = false;
		this.wasMaterializing = false;
		this.cancelViewTransition(true);
		if (!this.trackObj) return;

		this.trackObj.updateMatrixWorld(true);
		const snapLookY = FOLLOW_CAM_CONFIG[this.currCameraMode]?.lookY ?? this.getLookY();
		_scratchWorldDragTarget.set(0, snapLookY, 0.0);
		this.trackObj.localToWorld(_scratchWorldDragTarget);
		this.dragPos.copy(_scratchWorldDragTarget);
		this.lookAtPos.copy(_scratchWorldDragTarget);
		this.lastRenderedLookAt.copy(this.lookAtPos);
		this.chaseHorizonBlend = 1.0;

		if (this.currCameraMode === CAMERA_MODE.SEEKER_VIEW && this.seekerAvailable) {
			this.computeSeekerViewWorldPose(_scratchWorldCamDest, _scratchWorldDragTarget);
			this.camPos.copy(_scratchWorldCamDest);
			this.dragPos.copy(_scratchWorldDragTarget);
			this.lookAtPos.copy(_scratchWorldDragTarget);
			this.lastRenderedLookAt.copy(_scratchWorldDragTarget);
			this.seekerSmoothBank = MathUtils.clamp(this.seekerBank * 0.35, -0.24, 0.24);
			this.seekerLookInit = true;
			this.applySeekerBankUp(this.camPos, this.lookAtPos);
			this.perspCamera.position.copy(this.camPos);
			this.perspCamera.lookAt(this.lookAtPos);
		} else if (this.currCameraMode === CAMERA_MODE.FRONT_VIEW) {
			this.computeFrontViewWorldPose(this.frontDroneTime, _scratchWorldCamDest, _scratchWorldDragTarget);
			this.camPos.copy(_scratchWorldCamDest);
			this.dragPos.copy(_scratchWorldDragTarget);
			this.lookAtPos.copy(_scratchWorldDragTarget);
			this.lastRenderedLookAt.copy(_scratchWorldDragTarget);
			this.applyFrontViewGimbalUp(this.camPos, this.lookAtPos, this.frontDroneTime);
			this.perspCamera.position.copy(this.camPos);
			this.perspCamera.lookAt(this.lookAtPos);
		} else if (FOLLOW_CAM_CONFIG[this.currCameraMode]) {
			const camDestLocal = FOLLOW_CAM_CONFIG[this.currCameraMode]!.dest;
			_scratchWorldCamDest.copy(camDestLocal);
			this.trackObj.localToWorld(_scratchWorldCamDest);
			this.camPos.copy(_scratchWorldCamDest);
			this.perspCamera.up.set(0, 1, 0);
			this.perspCamera.position.copy(this.camPos);
			this.perspCamera.lookAt(this.lookAtPos);
		} else if (this.currCameraMode === CAMERA_MODE.OVERHEAD) {
			this.overheadCamera.position.set(
				this.trackObj.position.x,
				OVERHEAD_CAM_ALTITUDE,
				this.trackObj.position.z
			);
			this.overheadCamera.up.set(0, 0, -1);
			this.overheadCamera.lookAt(
				this.trackObj.position.x,
				0,
				this.trackObj.position.z
			);
		}
	}
}
