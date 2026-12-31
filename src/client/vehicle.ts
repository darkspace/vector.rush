/***********************************************************************************
Description: Vehicle physics, trail walls, materialization & derez using Three.js.
***********************************************************************************/

import {
	BufferAttribute,
	BufferGeometry,
	ClampToEdgeWrapping,
	Color,
	DataTexture,
	DoubleSide,
	DynamicDrawUsage,
	Group,
	MathUtils,
	Matrix4,
	Mesh,
	MeshBasicMaterial,
	MeshStandardMaterial,
	Object3D,
	RGBAFormat,
	Vector3
} from 'three';
import { createPrototypeBike } from './prototypeBike.js';
import { createInterceptorCar } from './interceptorCar.js';
import { createHyperDrone } from './hyperDrone.js';
import { createHoloCycle } from './holoCycle.js';
import { createRoverTank } from './roverTank.js';
import { createSpectrumOrb } from './spectrumOrb.js';
import type { VehicleVisualInstance } from './vehicleVisual.js';
import { soundFX } from './soundFX.js';
import { attachFarSkyboxFade } from './farFog.js';
import {
	CARDINAL_DIR,
	type CollisionReason,
	DEFAULT_SPEED_TIER,
	GRID_HALF_EXTENT,
	GRID_SPACING,
	JUMP_LANDING_INTERVAL,
	JUMP_PEAK_HEIGHT,
	MAX_TRAIL_LENGTH,
	MIN_TRAIL_LENGTH,
	FLOOR_TRAIL_LENGTH,
	SEEKER_CINEMATIC_DURATION_SEC,
	SEEKER_CINEMATIC_GROW_SEC,
	SEEKER_CINEMATIC_PULL_OUT_SEC,
	REACTOR_FORCEFIELD_HALF_SIZE,
	SPEEDPAD_BOOST_MULTIPLIER,
	SPEED_TIERS,
	TRAIL_WALL_HEIGHT,
	type VehicleSpeedTier,
	cardinalToDegrees,
	dirDeltaX,
	dirDeltaZ,
	getVehicleSpeedTier,
	jumpArchHeight
} from '../shared/gridDefs.js';
import { RESPAWN_COOLDOWN_TIME, TICK_DT, TICK_RATE_HZ, VEHICLE_STATE } from '../shared/protocol.js';

export { CARDINAL_DIR, GRID_SPACING, JUMP_LANDING_INTERVAL, VEHICLE_STATE };

const TRAIL_HEIGHT = TRAIL_WALL_HEIGHT; // vertical wall height matching vehicle rear profile
const TRAIL_HALF_WIDTH = 0.60;  // half of vehicle width (1.20 units total width)
const VEHICLE_LENGTH = 5.42;      // length of the vehicle for white-to-color fade
const JUMP_SEG_LEN = 1.15;      // trail segment length when archiving in the air (~30% fewer arc segments vs 0.80)
// Pull trail start/end caps 6cm outside the ±REACTOR_FORCEFIELD_HALF_SIZE plane so they never coplanar-Z-fight with the forcefield curtain
const FORCEFIELD_TRAIL_CLIP_HALF_SIZE = REACTOR_FORCEFIELD_HALF_SIZE + 0.06;

/* Authoritative playback tuning */
const JUMP_SPAN = JUMP_LANDING_INTERVAL * GRID_SPACING; // horizontal distance covered by a jump
const MAX_TICK_SAMPLES = Math.round(3.0 * TICK_RATE_HZ); // ~3 s of server samples per vehicle
const DRIFT_TOLERANCE = 0.75;         // max allowed mismatch between rendered path and server position
const EPS = 1e-4;

/** One straight leg of a vehicle's authoritative path (starts at spawn or at a turn). */
interface TrackLeg {
	startDist: number;
	startX: number;
	startZ: number;
	dir: CARDINAL_DIR;
	startTurn: number;
	/** Lateral speedpad strafe direction (1 / -1), 0 for turns and realignments. */
	strafeDir?: number;
	/** True when this leg starts immediately after a toroidal ±500m arena wrap. */
	wrapped?: boolean;
	processed: boolean;
}

/** An authoritative jump, launched at odometer `launchDist`. */
interface TrackJump {
	launchDist: number;
	landDist: number;
	landProcessed: boolean;
}

/** A 30 Hz authoritative odometer/state sample. */
interface TickSample {
	tick: number;
	dist: number;
	state: VEHICLE_STATE;
	matFrac: number;
	trailTarget: number;
}

const INITIAL_TRAIL_SEGMENTS = 256;

export interface TrailWall {
	slotIndex: number;
	mesh: Mesh;
	geom: BufferGeometry;
	startPos: Vector3;
	endPos: Vector3;
	dir: Vector3;
	startDist: number;
	endDist: number;
	maxDist: number;
	startTurn: number;
	endTurn: number;
	startCapped: boolean;
	endCapped: boolean;
	turnIndex: number;
}

export interface DerezShard {
	center: Vector3;
	localVert: [Vector3, Vector3, Vector3];
	velocity: Vector3;
	spinAxis: Vector3;
	spinSpeed: number;
}

const _scratchSplitPos = new Vector3();

export class Vehicle {
	public state: VEHICLE_STATE = VEHICLE_STATE.MATERIALIZING;

	/* Server-assigned vehicle / player id */
	private vehicleId: number;
	/** True for the vehicle controlled by this client (enables crash toasts). */
	public isLocal = false;
	public playerName = '';
	public speed = 0.0;
	public speedpadBoosted = false;
	public braking = false;
	public localBrakingInput = false;
	public onToroidalWrap: ((dx: number, dz: number) => void) | null = null;

	/*
	 * Authoritative playback state. The client never simulates grid mechanics: it renders
	 * the vehicle at `displayDist` along the path built from server turn/jump events,
	 * where `displayDist` follows the interpolated server odometer samples.
	 */
	private legs: TrackLeg[] = [];
	private jumps: TrackJump[] = [];
	/** Fixed-capacity ring buffer of 30 Hz authoritative samples (zero per-tick heap allocations). */
	private sampleTicks = new Uint32Array(MAX_TICK_SAMPLES);
	private sampleDists = new Float64Array(MAX_TICK_SAMPLES);
	private sampleStates = new Uint8Array(MAX_TICK_SAMPLES);
	private sampleMatFracs = new Float32Array(MAX_TICK_SAMPLES);
	private sampleTrailTargets = new Float32Array(MAX_TICK_SAMPLES);
	private sampleHead = 0;
	private sampleCount = 0;
	private interpSample: TickSample = {
		tick: 0,
		dist: 0,
		state: VEHICLE_STATE.MATERIALIZING,
		matFrac: 0,
		trailTarget: FLOOR_TRAIL_LENGTH
	};
	private displayDist = 0.0;
	private airBorn = false;

	/* materializing & mini-game fade-out variables */
	public materializeFraction = 0.0;
	public finishedMinigame = false;
	private fadeAlpha = 1.0;

	/* derez / exploding variables */
	private derezTime = 0.0;
	private derezShards: DerezShard[] = [];
	private derezMesh: Mesh | null = null;
	private derezGeom: BufferGeometry | null = null;
	private derezUniforms = {
		uDerezTime: { value: 0.0 }
	};

	/* Three.js hierarchy */
	public root: Group = new Group();
	public wallGroup: Group = new Group();
	/* Vehicle Type ('PROTOTYPE' | 'INTERCEPTOR' | 'HYPERDRONE' | 'HOLOCYCLE' | 'SPECTRUM' | 'ROVER') */
	private vehicleType = 'PROTOTYPE';

	/* Pluggable vehicle visual models keyed by vehicleType */
	private visuals: Map<string, VehicleVisualInstance> = new Map();

	/* Decaying kinematic impulses fed to articulating vehicle visuals (e.g., hyperDrone thrusters) */
	private turnImpulse = 0.0;
	private strafeImpulse = 0.0;
	private objectiveWorldYaw: number | null = null;
	private speedTier: VehicleSpeedTier = DEFAULT_SPEED_TIER;

	/* trail walls (single dynamic batched BufferGeometry + Mesh per vehicle) */
	private trailTexture: DataTexture;
	private trailMaterial: MeshBasicMaterial;
	private trailUniforms = {
		uTotalTrailDist: { value: 0.0 },
		uTrailStartWhite: { value: 1.0 },
		uVehicleColor: { value: new Color(0xff1a1a) }
	};
	private trailBatchGeom: BufferGeometry;
	private trailBatchMesh: Mesh;
	private trailSegmentCapacity = INITIAL_TRAIL_SEGMENTS;
	private trailPosAttr: BufferAttribute;
	private trailNormAttr: BufferAttribute;
	private trailUvAttr: BufferAttribute;
	private trailDistAttr: BufferAttribute;
	private trailIndexAttr: BufferAttribute;
	private totalTrailDist = 0.0;
	private trailTailDist = 0.0;
	private trailHistoryStartDist = 0.0;
	private trailLengthLimit = MAX_TRAIL_LENGTH;
	private seekerCineElapsedSec = -1.0;
	private seekerCineStartTick = -1.0;
	private seekerCineStartLimit = FLOOR_TRAIL_LENGTH;
	private seekerCineStartTailDist = 0.0;
	private seekerCineTargetTailDist = 0.0;
	private seekerCineStoppedDist = 0.0;
	private currentTurnIndex = 0;
	public trailWalls: TrailWall[] = [];

	/* position and orientation */
	public position: Vector3 = new Vector3(0, 0, 0);
	public ry = 0.0;
	public currentColor: Color = new Color(0xff1a1a);

	private lastCollisionReason: CollisionReason = 'None';

	public setVehicleId(vehicleId: number): void {
		this.vehicleId = Math.max(1, Math.min(15, vehicleId));
	}

	public getVehicleId(): number {
		return this.vehicleId;
	}

	private getActiveVisual(): VehicleVisualInstance | null {
		return this.visuals.get(this.vehicleType) ?? this.visuals.get('PROTOTYPE') ?? null;
	}

	public setVehicleType(type: string): void {
		this.vehicleType = (type || 'PROTOTYPE').toUpperCase();
		this.speedTier = getVehicleSpeedTier(this.vehicleType);
		this.updateModelVisibility();

		const active = this.getActiveVisual();
		if (!active) return;

		if (this.state === VEHICLE_STATE.DRIVING || this.state === VEHICLE_STATE.REWINDING) {
			active.setMaterialize(1.0);
		} else if (this.state === VEHICLE_STATE.MATERIALIZING) {
			this.updateMaterialize(this.materializeFraction);
		}
		this.setVehicleColor(this.currentColor);
	}

	public getVehicleType(): string {
		return this.vehicleType;
	}

	public setSpeedTier(tier: VehicleSpeedTier): void {
		if (SPEED_TIERS[tier]) {
			this.speedTier = tier;
		}
	}

	public getSpeedpadBoostedSpeed(): number {
		const cfg = SPEED_TIERS[this.speedTier] || SPEED_TIERS[DEFAULT_SPEED_TIER];
		return cfg.maxSpeed * SPEEDPAD_BOOST_MULTIPLIER;
	}

	public setObjectiveWorldYaw(yawRad: number | null): void {
		this.objectiveWorldYaw = typeof yawRad === 'number' && Number.isFinite(yawRad) ? yawRad : null;
	}

	public updateModelVisibility(): void {
		const isHidden = this.state === VEHICLE_STATE.SPECTATING || this.fadeAlpha <= 0.01;
		const isDriving = this.state === VEHICLE_STATE.DRIVING || this.state === VEHICLE_STATE.REWINDING;
		const isMat = this.state === VEHICLE_STATE.MATERIALIZING;
		const isFading = this.fadeAlpha > 0.01 && this.fadeAlpha < 0.999;
		const active = isHidden ? null : this.getActiveVisual();

		for (const visual of this.visuals.values()) {
			const isSelected = visual === active;
			visual.solidGroup.visible = isSelected && (isDriving || isMat);
			visual.wireGroup.visible = isSelected && (isMat || (isDriving && isFading));
		}
		if (isHidden && this.derezMesh) {
			this.derezMesh.visible = false;
		}
	}

	/** Smoothly fades out (1 -> 0) or restores (1) both the vehicle body and its trail walls. */
	public setFadeAlpha(alpha: number): void {
		const clamped = Math.max(0.0, Math.min(1.0, alpha));
		if (Math.abs(clamped - this.fadeAlpha) < 1e-4 && clamped > 0.01 && clamped < 0.999) {
			return;
		}
		const prev = this.fadeAlpha;
		this.fadeAlpha = clamped;
		this.setTrailOpacity(clamped);

		if (clamped <= 0.01) {
			this.wallGroup.visible = false;
			this.updateModelVisibility();
			return;
		}

		if (this.state !== VEHICLE_STATE.SPECTATING) {
			this.wallGroup.visible = true;
		}
		const active = this.getActiveVisual();
		if (active && (this.state === VEHICLE_STATE.DRIVING || this.state === VEHICLE_STATE.REWINDING)) {
			active.setMaterialize(clamped);
		} else if (active && this.state === VEHICLE_STATE.MATERIALIZING) {
			active.setMaterialize(this.materializeFraction * clamped);
		}
		if (prev !== clamped) {
			this.updateModelVisibility();
		}
	}

	public getFadeAlpha(): number {
		return this.fadeAlpha;
	}

	constructor(vehicleId = 1) {
		this.vehicleId = Math.max(1, Math.min(15, vehicleId));
		// Initialize trail texture with currentColor
		const texWidth = 256;
		const texData = new Uint8Array(texWidth * 4);
		this.trailTexture = new DataTexture(texData, texWidth, 1, RGBAFormat);
		this.trailTexture.wrapS = ClampToEdgeWrapping;
		this.trailTexture.wrapT = ClampToEdgeWrapping;

		this.trailMaterial = new MeshBasicMaterial({
			map: this.trailTexture,
			color: new Color(1.35, 1.35, 1.35),
			side: DoubleSide,
			transparent: false,
			opacity: 1.0,
			depthWrite: true
		});
		this.trailMaterial.onBeforeCompile = (shader) => {
			shader.uniforms.uTotalTrailDist = this.trailUniforms.uTotalTrailDist;
			shader.uniforms.uTrailStartWhite = this.trailUniforms.uTrailStartWhite;
			shader.uniforms.uVehicleColor = this.trailUniforms.uVehicleColor;

			shader.vertexShader =
				`attribute float aTrailDist;\nuniform float uTotalTrailDist;\nvarying float vIsArchTop;\n` +
				shader.vertexShader.replace(
					'#include <uv_vertex>',
					`#include <uv_vertex>\n#ifdef USE_MAP\n\tvIsArchTop = aTrailDist > 1e8 ? 1.0 : 0.0;\n\tvMapUv = vec2(max(0.0, (uTotalTrailDist - aTrailDist) / ${VEHICLE_LENGTH.toFixed(2)}), uv.y);\n#endif`
				);

			shader.fragmentShader =
				`uniform float uTrailStartWhite;\nuniform vec3 uVehicleColor;\nvarying float vIsArchTop;\n` +
				shader.fragmentShader.replace(
					'#include <map_fragment>',
					`#ifdef USE_MAP\n\tfloat t = clamp(vMapUv.x, 0.0, 1.0);\n\tfloat whiteAmount = vIsArchTop > 0.5 ? 1.0 : (1.0 - t) * uTrailStartWhite;\n\tvec3 trailCol = mix(uVehicleColor, vec3(1.0, 1.0, 1.0), whiteAmount);\n\tdiffuseColor.rgb = trailCol * 1.35;\n#endif`
				);
		};
		attachFarSkyboxFade(this.trailMaterial, false);

		// Pre-allocate single batched trail BufferGeometry for this vehicle (dynamically grows if exceeded)
		this.trailSegmentCapacity = INITIAL_TRAIL_SEGMENTS;
		const maxVerts = this.trailSegmentCapacity * 12;
		const maxIndices = this.trailSegmentCapacity * 36;
		const positions = new Float32Array(maxVerts * 3);
		const normals = new Float32Array(maxVerts * 3);
		const uvs = new Float32Array(maxVerts * 2);
		const trailDists = new Float32Array(maxVerts);
		const indices = new Uint32Array(maxIndices);

		// Pre-populate static V coordinates for every 12-vertex segment slot
		for (let s = 0; s < this.trailSegmentCapacity; s++) {
			const uvBase = s * 24;
			// Left (0..3): v = 0, 1, 1, 0
			uvs[uvBase + 1] = 0.0; uvs[uvBase + 3] = 1.0; uvs[uvBase + 5] = 1.0; uvs[uvBase + 7] = 0.0;
			// Right (4..7): v = 0, 1, 1, 0
			uvs[uvBase + 9] = 0.0; uvs[uvBase + 11] = 1.0; uvs[uvBase + 13] = 1.0; uvs[uvBase + 15] = 0.0;
			// Top (8..11): v = 1, 1, 1, 1
			uvs[uvBase + 17] = 1.0; uvs[uvBase + 19] = 1.0; uvs[uvBase + 21] = 1.0; uvs[uvBase + 23] = 1.0;
		}

		this.trailBatchGeom = new BufferGeometry();
		this.trailPosAttr = new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage);
		this.trailNormAttr = new BufferAttribute(normals, 3).setUsage(DynamicDrawUsage);
		this.trailUvAttr = new BufferAttribute(uvs, 2);
		this.trailDistAttr = new BufferAttribute(trailDists, 1).setUsage(DynamicDrawUsage);
		this.trailIndexAttr = new BufferAttribute(indices, 1).setUsage(DynamicDrawUsage);

		this.trailBatchGeom.setAttribute('position', this.trailPosAttr);
		this.trailBatchGeom.setAttribute('normal', this.trailNormAttr);
		this.trailBatchGeom.setAttribute('uv', this.trailUvAttr);
		this.trailBatchGeom.setAttribute('aTrailDist', this.trailDistAttr);
		this.trailBatchGeom.setIndex(this.trailIndexAttr);
		this.trailBatchGeom.setDrawRange(0, 0);

		this.trailBatchMesh = new Mesh(this.trailBatchGeom, this.trailMaterial);
		this.trailBatchMesh.frustumCulled = false;
		this.trailBatchMesh.renderOrder = 3;
		this.wallGroup.add(this.trailBatchMesh);

		this.generateTrailTexture();
		this.initModels();
		this.reset();
	}

	public setVehicleColor(colorVal: Color | number | string): void {
		const col = colorVal instanceof Color ? colorVal : new Color(colorVal);
		this.currentColor.copy(col);

		// 1. Update derez shards material if present
		if (this.derezMesh && this.derezMesh.material) {
			(this.derezMesh.material as MeshStandardMaterial).color.copy(col);
			(this.derezMesh.material as MeshStandardMaterial).emissive.copy(col).multiplyScalar(1.2);
			(this.derezMesh.material as MeshStandardMaterial).emissiveIntensity = 1.2;
		}

		// 2. Update all registered vehicle visuals
		for (const visual of this.visuals.values()) {
			visual.setColor(col);
		}

		// 3. Update trail uniform vehicle color
		this.trailUniforms.uVehicleColor.value.copy(col);

		// 4. Update trail texture (fade from white to vehicle color)
		this.generateTrailTexture();
	}

	public setPreviewRotation(angleRad: number): void {
		this.updateModelVisibility();
		const active = this.getActiveVisual();
		if (!active) return;
		for (const visual of this.visuals.values()) {
			visual.setPreviewRotation(angleRad);
		}
		active.solidGroup.visible = true;
		active.wireGroup.visible = false;
	}

	public resetPreviewRotation(): void {
		for (const visual of this.visuals.values()) {
			visual.resetPose();
		}
		this.updateModelVisibility();
		if (this.state === VEHICLE_STATE.MATERIALIZING) {
			this.updateMaterialize(this.materializeFraction);
		} else if (this.state === VEHICLE_STATE.DRIVING || this.state === VEHICLE_STATE.REWINDING) {
			for (const visual of this.visuals.values()) {
				visual.setMaterialize(1.0);
			}
		}
	}

	private generateTrailTexture(): void {
		const texWidth = 256;
		const texData = new Uint8Array(texWidth * 4);
		const cr = Math.round(this.currentColor.r * 255.0);
		const cg = Math.round(this.currentColor.g * 255.0);
		const cb = Math.round(this.currentColor.b * 255.0);

		for (let x = 0; x < texWidth; x++) {
			const t = x / (texWidth - 1);
			texData[x * 4 + 0] = Math.round(255.0 + t * (cr - 255.0));
			texData[x * 4 + 1] = Math.round(255.0 + t * (cg - 255.0));
			texData[x * 4 + 2] = Math.round(255.0 + t * (cb - 255.0));
			texData[x * 4 + 3] = 255;
		}

		this.trailTexture.dispose();
		this.trailTexture = new DataTexture(texData, texWidth, 1, RGBAFormat);
		this.trailTexture.wrapS = ClampToEdgeWrapping;
		this.trailTexture.wrapT = ClampToEdgeWrapping;
		this.trailTexture.needsUpdate = true;
		this.trailMaterial.map = this.trailTexture;
		this.trailMaterial.needsUpdate = true;
	}

	private registerVisual(typeKey: string, visual: VehicleVisualInstance | null): void {
		if (!visual) return;
		this.visuals.set(typeKey, visual);
		this.root.add(visual.solidGroup);
		this.root.add(visual.wireGroup);
	}

	private initModels(): void {
		this.registerVisual('PROTOTYPE', createPrototypeBike(this.currentColor));
		this.registerVisual('INTERCEPTOR', createInterceptorCar(this.currentColor));
		this.registerVisual('HYPERDRONE', createHyperDrone(this.currentColor));
		this.registerVisual('HOLOCYCLE', createHoloCycle(this.currentColor));
		this.registerVisual('SPECTRUM', createSpectrumOrb(this.currentColor));
		this.registerVisual('ROVER', createRoverTank(this.currentColor));
		this.updateModelVisibility();
	}

	public dispose(): void {
		soundFX.removeVehicle(this);
		this.trailWalls = [];
		this.trailBatchGeom.dispose();
		this.wallGroup.clear();
		for (const visual of this.visuals.values()) {
			visual.dispose();
		}
		this.visuals.clear();
		if (this.derezMesh) {
			(this.derezMesh.material as MeshStandardMaterial).dispose();
		}
		this.derezGeom?.dispose();
		this.trailTexture.dispose();
		this.trailMaterial.dispose();
		this.root.clear();
	}

	private growTrailBufferCapacity(): void {
		const oldCapacity = this.trailSegmentCapacity;
		const newCapacity = oldCapacity * 2;
		this.trailSegmentCapacity = newCapacity;

		const maxVerts = newCapacity * 12;
		const maxIndices = newCapacity * 36;
		const positions = new Float32Array(maxVerts * 3);
		const normals = new Float32Array(maxVerts * 3);
		const uvs = new Float32Array(maxVerts * 2);
		const trailDists = new Float32Array(maxVerts);
		const indices = new Uint32Array(maxIndices);

		positions.set(this.trailPosAttr.array as Float32Array);
		normals.set(this.trailNormAttr.array as Float32Array);
		uvs.set(this.trailUvAttr.array as Float32Array);
		trailDists.set(this.trailDistAttr.array as Float32Array);
		indices.set(this.trailIndexAttr.array as Uint32Array);

		for (let s = oldCapacity; s < newCapacity; s++) {
			const uvBase = s * 24;
			uvs[uvBase + 1] = 0.0; uvs[uvBase + 3] = 1.0; uvs[uvBase + 5] = 1.0; uvs[uvBase + 7] = 0.0;
			uvs[uvBase + 9] = 0.0; uvs[uvBase + 11] = 1.0; uvs[uvBase + 13] = 1.0; uvs[uvBase + 15] = 0.0;
			uvs[uvBase + 17] = 1.0; uvs[uvBase + 19] = 1.0; uvs[uvBase + 21] = 1.0; uvs[uvBase + 23] = 1.0;
		}

		const oldGeom = this.trailBatchGeom;
		this.trailBatchGeom = new BufferGeometry();
		this.trailPosAttr = new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage);
		this.trailNormAttr = new BufferAttribute(normals, 3).setUsage(DynamicDrawUsage);
		this.trailUvAttr = new BufferAttribute(uvs, 2);
		this.trailDistAttr = new BufferAttribute(trailDists, 1).setUsage(DynamicDrawUsage);
		this.trailIndexAttr = new BufferAttribute(indices, 1).setUsage(DynamicDrawUsage);

		this.trailBatchGeom.setAttribute('position', this.trailPosAttr);
		this.trailBatchGeom.setAttribute('normal', this.trailNormAttr);
		this.trailBatchGeom.setAttribute('uv', this.trailUvAttr);
		this.trailBatchGeom.setAttribute('aTrailDist', this.trailDistAttr);
		this.trailBatchGeom.setIndex(this.trailIndexAttr);
		this.trailBatchGeom.setDrawRange(0, this.trailWalls.length * 36);

		this.trailBatchMesh.geometry = this.trailBatchGeom;
		oldGeom.dispose();
	}

	private startNewWall(
		startPos: Vector3,
		endPos: Vector3,
		dir: Vector3,
		startDist: number,
		endDist: number,
		startTurn = 0,
		startCapped = true
	): void {
		if (this.trailWalls.length >= this.trailSegmentCapacity) {
			this.growTrailBufferCapacity();
		}
		const slotIndex = this.trailWalls.length;

		const wall: TrailWall = {
			slotIndex,
			mesh: this.trailBatchMesh,
			geom: this.trailBatchGeom,
			startPos: startPos.clone(),
			endPos: endPos.clone(),
			dir: dir.clone(),
			startDist,
			endDist,
			maxDist: endDist,
			startTurn,
			endTurn: 0,
			startCapped: startCapped && startTurn === 0,
			endCapped: true,
			turnIndex: this.currentTurnIndex
		};

		this.trailWalls.push(wall);
		this.updateWallGeometry(wall);
	}

	private updateWallGeometry(wall: TrailWall): void {
		const f = wall.dir;
		const nx = f.z;
		const nz = -f.x; // left-side outward normal (f.z, 0, -f.x)
		const segLen = wall.endDist - wall.startDist;
		const slot = wall.slotIndex;
		const vBase = slot * 12;
		const pBase = vBase * 3;
		const iBase = slot * 36;
		const idxArr = this.trailIndexAttr.array as Uint32Array;

		// Clip trailing end at this.trailTailDist (enforcing MAX_TRAIL_LENGTH = 60 units)
		// and clip against the open Reactor no-trail square (-H, +H) x (-H, +H) so zero trail geometry
		// ever appears inside the white neon forcefield wall boundaries (±REACTOR_FORCEFIELD_HALF_SIZE).
		let visStart = 0.0;
		let visEnd = segLen;
		let clippedStart = false;
		let clippedEnd = false;
		if (segLen <= 1e-5) {
			idxArr.fill(0, iBase, iBase + 36);
			this.trailIndexAttr.addUpdateRange(iBase, 36);
			this.trailIndexAttr.needsUpdate = true;
			this.trailBatchGeom.setDrawRange(0, this.trailWalls.length * 36);
			return;
		}
		if (this.trailTailDist > wall.startDist + 1e-4) {
			visStart = Math.max(visStart, this.trailTailDist - wall.startDist);
			clippedStart = true;
		}
		const H = FORCEFIELD_TRAIL_CLIP_HALF_SIZE;
		const movingX = Math.abs(f.x) > 0.5;
		const perpCoord = movingX ? wall.startPos.z : wall.startPos.x;
		if (Math.abs(perpCoord) < H - 1e-4) {
			const a0 = movingX ? wall.startPos.x : wall.startPos.z;
			const dirSign = movingX ? f.x : f.z;
			const sA = (-H - a0) * dirSign;
			const sB = (+H - a0) * dirSign;
			const inMin = Math.min(sA, sB);
			const inMax = Math.max(sA, sB);
			if (inMin <= 1e-4 && inMax >= segLen - 1e-4) {
				idxArr.fill(0, iBase, iBase + 36);
				this.trailIndexAttr.addUpdateRange(iBase, 36);
				this.trailIndexAttr.needsUpdate = true;
				this.trailBatchGeom.setDrawRange(0, this.trailWalls.length * 36);
				return;
			}
			if (inMin > 1e-4 && inMin < segLen - 1e-4) {
				if (inMin < visEnd) {
					visEnd = inMin;
					clippedEnd = true;
				}
			} else if (inMax > 1e-4 && inMax < segLen - 1e-4) {
				if (inMax > visStart) {
					visStart = inMax;
					clippedStart = true;
				}
			}
		}
		if (visEnd - visStart <= 1e-5) {
			idxArr.fill(0, iBase, iBase + 36);
			this.trailIndexAttr.addUpdateRange(iBase, 36);
			this.trailIndexAttr.needsUpdate = true;
			this.trailBatchGeom.setDrawRange(0, this.trailWalls.length * 36);
			return;
		}

		const w = TRAIL_HALF_WIDTH;
		const effStartTurn = clippedStart ? 0 : wall.startTurn;
		const effEndTurn = clippedEnd ? 0 : wall.endTurn;
		const effStartCapped = clippedStart ? true : wall.startCapped;
		const effEndCapped = clippedEnd ? true : wall.endCapped;
		const ms = effStartTurn !== 0 ? w : 0.0;
		const me = effEndTurn !== 0 ? w : 0.0;

		const startLeftF = visStart + (effStartTurn === 1 ? +ms : effStartTurn === -1 ? -ms : 0.0);
		const startRightF = visStart - (effStartTurn === 1 ? +ms : effStartTurn === -1 ? -ms : 0.0);

		let endLeftF = visEnd + (effEndTurn === 1 ? -me : effEndTurn === -1 ? +me : 0.0);
		let endRightF = visEnd - (effEndTurn === 1 ? -me : effEndTurn === -1 ? +me : 0.0);
		if (endLeftF < startLeftF && effStartTurn !== 0) endLeftF = startLeftF;
		if (endRightF < startRightF && effStartTurn !== 0) endRightF = startRightF;

		const slx = wall.startPos.x + f.x * startLeftF + nx * w;
		const slz = wall.startPos.z + f.z * startLeftF + nz * w;
		const elx = wall.startPos.x + f.x * endLeftF + nx * w;
		const elz = wall.startPos.z + f.z * endLeftF + nz * w;

		const srx = wall.startPos.x + f.x * startRightF - nx * w;
		const srz = wall.startPos.z + f.z * startRightF - nz * w;
		const erx = wall.startPos.x + f.x * endRightF - nx * w;
		const erz = wall.startPos.z + f.z * endRightF - nz * w;

		const t0 = visStart / segLen;
		const t1 = visEnd / segLen;
		const startY = wall.startPos.y + (wall.endPos.y - wall.startPos.y) * t0;
		const endY = wall.startPos.y + (wall.endPos.y - wall.startPos.y) * t1;
		const effStartDist = wall.startDist + visStart;
		const effEndDist = wall.startDist + visEnd;

		const posArr = this.trailPosAttr.array as Float32Array;
		const normArr = this.trailNormAttr.array as Float32Array;
		const distArr = this.trailDistAttr.array as Float32Array;

		// Left side vertices (0, 1, 2, 3)
		posArr[pBase + 0] = slx; posArr[pBase + 1] = startY;                posArr[pBase + 2] = slz;
		posArr[pBase + 3] = slx; posArr[pBase + 4] = startY + TRAIL_HEIGHT; posArr[pBase + 5] = slz;
		posArr[pBase + 6] = elx; posArr[pBase + 7] = endY + TRAIL_HEIGHT;   posArr[pBase + 8] = elz;
		posArr[pBase + 9] = elx; posArr[pBase + 10] = endY;                 posArr[pBase + 11] = elz;

		// Right side vertices (4, 5, 6, 7)
		posArr[pBase + 12] = srx; posArr[pBase + 13] = startY;                posArr[pBase + 14] = srz;
		posArr[pBase + 15] = srx; posArr[pBase + 16] = startY + TRAIL_HEIGHT; posArr[pBase + 17] = srz;
		posArr[pBase + 18] = erx; posArr[pBase + 19] = endY + TRAIL_HEIGHT;   posArr[pBase + 20] = erz;
		posArr[pBase + 21] = erx; posArr[pBase + 22] = endY;                 posArr[pBase + 23] = erz;

		// Top (+Y) vertices (8, 9, 10, 11)
		posArr[pBase + 24] = slx; posArr[pBase + 25] = startY + TRAIL_HEIGHT; posArr[pBase + 26] = slz;
		posArr[pBase + 27] = srx; posArr[pBase + 28] = startY + TRAIL_HEIGHT; posArr[pBase + 29] = srz;
		posArr[pBase + 30] = erx; posArr[pBase + 31] = endY + TRAIL_HEIGHT;   posArr[pBase + 32] = erz;
		posArr[pBase + 33] = elx; posArr[pBase + 34] = endY + TRAIL_HEIGHT;   posArr[pBase + 35] = elz;

		// Analytical vertex normals
		for (let k = 0; k < 4; k++) {
			const lOff = pBase + k * 3;
			normArr[lOff] = nx; normArr[lOff + 1] = 0.0; normArr[lOff + 2] = nz;
			const rOff = pBase + (4 + k) * 3;
			normArr[rOff] = -nx; normArr[rOff + 1] = 0.0; normArr[rOff + 2] = -nz;
			const tOff = pBase + (8 + k) * 3;
			normArr[tOff] = 0.0; normArr[tOff + 1] = 1.0; normArr[tOff + 2] = 0.0;
		}

		// Per-vertex odometer distance for GPU tail-fade shader
		// Top (+Y) vertices use 1e9 when airborne so u clamps to 0.0 (full white) across jump arches
		const isArch = startY > 0.0 || endY > 0.0;
		const topStartDist = isArch ? 1e9 : effStartDist;
		const topEndDist = isArch ? 1e9 : effEndDist;

		distArr[vBase + 0] = effStartDist;
		distArr[vBase + 1] = effStartDist;
		distArr[vBase + 2] = effEndDist;
		distArr[vBase + 3] = effEndDist;

		distArr[vBase + 4] = effStartDist;
		distArr[vBase + 5] = effStartDist;
		distArr[vBase + 6] = effEndDist;
		distArr[vBase + 7] = effEndDist;

		distArr[vBase + 8] = topStartDist;
		distArr[vBase + 9] = topStartDist;
		distArr[vBase + 10] = topEndDist;
		distArr[vBase + 11] = topEndDist;

		// Left side (+normal)
		idxArr[iBase + 0] = vBase + 0; idxArr[iBase + 1] = vBase + 1; idxArr[iBase + 2] = vBase + 2;
		idxArr[iBase + 3] = vBase + 0; idxArr[iBase + 4] = vBase + 2; idxArr[iBase + 5] = vBase + 3;
		// Right side (-normal)
		idxArr[iBase + 6] = vBase + 4; idxArr[iBase + 7] = vBase + 7; idxArr[iBase + 8] = vBase + 6;
		idxArr[iBase + 9] = vBase + 4; idxArr[iBase + 10] = vBase + 6; idxArr[iBase + 11] = vBase + 5;
		// Top (+Y)
		idxArr[iBase + 12] = vBase + 8; idxArr[iBase + 13] = vBase + 9; idxArr[iBase + 14] = vBase + 10;
		idxArr[iBase + 15] = vBase + 8; idxArr[iBase + 16] = vBase + 10; idxArr[iBase + 17] = vBase + 11;

		let idxCount = 18;

		// Bottom (-Y, underside of jump) — only when airborne so ground walls never z-fight with the floor
		if (isArch) {
			idxArr[iBase + idxCount++] = vBase + 0; idxArr[iBase + idxCount++] = vBase + 4; idxArr[iBase + idxCount++] = vBase + 7;
			idxArr[iBase + idxCount++] = vBase + 0; idxArr[iBase + idxCount++] = vBase + 7; idxArr[iBase + idxCount++] = vBase + 3;
		}

		// Vertical Start Cap (0, 1, 5, 4) when flat and uncapped by a previous segment
		if (effStartCapped && effStartTurn === 0) {
			idxArr[iBase + idxCount++] = vBase + 0; idxArr[iBase + idxCount++] = vBase + 4; idxArr[iBase + idxCount++] = vBase + 5;
			idxArr[iBase + idxCount++] = vBase + 0; idxArr[iBase + idxCount++] = vBase + 5; idxArr[iBase + idxCount++] = vBase + 1;
		}

		// Vertical End Cap (3, 2, 6, 7) when flat and uncapped by a subsequent segment
		if (effEndCapped && effEndTurn === 0) {
			idxArr[iBase + idxCount++] = vBase + 3; idxArr[iBase + idxCount++] = vBase + 2; idxArr[iBase + idxCount++] = vBase + 6;
			idxArr[iBase + idxCount++] = vBase + 3; idxArr[iBase + idxCount++] = vBase + 6; idxArr[iBase + idxCount++] = vBase + 7;
		}

		// Zero out remaining unused indices in this 36-index slot (degenerate triangles)
		while (idxCount < 36) {
			idxArr[iBase + idxCount++] = 0;
		}

		this.trailPosAttr.addUpdateRange(pBase, 36);
		this.trailPosAttr.needsUpdate = true;
		this.trailNormAttr.addUpdateRange(pBase, 36);
		this.trailNormAttr.needsUpdate = true;
		this.trailDistAttr.addUpdateRange(vBase, 12);
		this.trailDistAttr.needsUpdate = true;
		this.trailIndexAttr.addUpdateRange(iBase, 36);
		this.trailIndexAttr.needsUpdate = true;

		this.trailBatchGeom.setDrawRange(0, this.trailWalls.length * 36);
	}

	private updateTrailIntersectionWhite(): void {
		// Calculate horizontal distance from vehicle position (trail start) to the nearest intersection
		// Intersections are on a regular grid spaced every GRID_SPACING (5 units) in X and Z
		const dx = this.position.x - Math.round(this.position.x / GRID_SPACING) * GRID_SPACING;
		const dz = this.position.z - Math.round(this.position.z / GRID_SPACING) * GRID_SPACING;
		const distToIntersection = Math.hypot(dx, dz);

		// 50% between two intersections is half of GRID_SPACING (2.5 units)
		const halfGrid = GRID_SPACING * 0.5; // 2.5
		// Full white (1.0) at intersection (dist = 0), vehicle color (0.0) at 50% between intersections (dist >= 2.5)
		const whiteFactor = Math.max(0.0, Math.min(1.0, 1.0 - distToIntersection / halfGrid));
		this.trailUniforms.uTrailStartWhite.value = whiteFactor;
	}

	private updateTrailUVs(): void {
		this.trailUniforms.uTotalTrailDist.value = this.totalTrailDist;
		this.updateTrailIntersectionWhite();
	}

	private initDerez(): void {
		this.derezTime = 0.0;
		this.derezUniforms.uDerezTime.value = 0.0;
		this.derezShards = [];
		if (this.derezMesh) {
			this.root.remove(this.derezMesh);
			(this.derezMesh.material as MeshStandardMaterial).dispose();
			this.derezGeom?.dispose();
			this.derezMesh = null;
		}

		const activeVisual = this.getActiveVisual();
		if (!activeVisual) return;

		// Merge all solid meshes of the active vehicle in solidGroup-local space for a complete shatter
		activeVisual.solidGroup.updateMatrixWorld(true);
		const invRoot = new Matrix4().copy(activeVisual.solidGroup.matrixWorld).invert();
		const relMat = new Matrix4();
		const chunks: Float32Array[] = [];
		let totalVerts = 0;
		const tmpV = new Vector3();
		for (const child of activeVisual.solidMeshes) {
			if (!child.geometry) continue;
			const ni = child.geometry.index ? child.geometry.toNonIndexed() : child.geometry;
			const pos = ni.getAttribute('position') as BufferAttribute;
			if (!pos) {
				if (ni !== child.geometry) ni.dispose();
				continue;
			}
			relMat.multiplyMatrices(invRoot, child.matrixWorld);
			const arr = new Float32Array(pos.count * 3);
			for (let v = 0; v < pos.count; v++) {
				tmpV.set(pos.getX(v), pos.getY(v), pos.getZ(v)).applyMatrix4(relMat);
				arr[v * 3] = tmpV.x;
				arr[v * 3 + 1] = tmpV.y;
				arr[v * 3 + 2] = tmpV.z;
			}
			chunks.push(arr);
			totalVerts += pos.count;
			if (ni !== child.geometry) ni.dispose();
		}
		if (totalVerts <= 0) return;

		const mergedPos = new Float32Array(totalVerts * 3);
		let off = 0;
		for (const c of chunks) {
			mergedPos.set(c, off);
			off += c.length;
		}
		const nonIndexed = new BufferGeometry();
		nonIndexed.setAttribute('position', new BufferAttribute(mergedPos, 3));
		nonIndexed.computeVertexNormals();
		const posAttr = nonIndexed.getAttribute('position') as BufferAttribute;
		const vertCount = posAttr.count;
		const triCount = Math.floor(vertCount / 3);

		const centers = new Float32Array(vertCount * 3);
		const velocities = new Float32Array(vertCount * 3);
		const spins = new Float32Array(vertCount * 4);

		for (let i = 0; i < triCount; i++) {
			const idx = i * 3;
			const p0x = posAttr.getX(idx), p0y = posAttr.getY(idx), p0z = posAttr.getZ(idx);
			const p1x = posAttr.getX(idx + 1), p1y = posAttr.getY(idx + 1), p1z = posAttr.getZ(idx + 1);
			const p2x = posAttr.getX(idx + 2), p2y = posAttr.getY(idx + 2), p2z = posAttr.getZ(idx + 2);

			const cx = (p0x + p1x + p2x) / 3.0;
			const cy = (p0y + p1y + p2y) / 3.0;
			const cz = (p0z + p1z + p2z) / 3.0;

			let ox = cx + (Math.random() - 0.5) * 0.8;
			let oy = Math.max(0.1, cy + Math.random() * 0.6);
			let oz = cz + (Math.random() - 0.5) * 0.8;
			const oLen = Math.hypot(ox, oy, oz) || 1.0;
			const speed = (10.0 + Math.random() * 18.0) / oLen;
			const vx = ox * speed;
			const vy = oy * speed;
			const vz = oz * speed;

			let sx = Math.random() - 0.5;
			let sy = Math.random() - 0.5;
			let sz = Math.random() - 0.5;
			const sLen = Math.hypot(sx, sy, sz) || 1.0;
			sx /= sLen;
			sy /= sLen;
			sz /= sLen;
			const spinSpeed = 4.0 + Math.random() * 10.0;

			for (let k = 0; k < 3; k++) {
				const v3 = (idx + k) * 3;
				const v4 = (idx + k) * 4;
				centers[v3] = cx;
				centers[v3 + 1] = cy;
				centers[v3 + 2] = cz;
				velocities[v3] = vx;
				velocities[v3 + 1] = vy;
				velocities[v3 + 2] = vz;
				spins[v4] = sx;
				spins[v4 + 1] = sy;
				spins[v4 + 2] = sz;
				spins[v4 + 3] = spinSpeed;
			}
		}

		nonIndexed.setAttribute('aCenter', new BufferAttribute(centers, 3));
		nonIndexed.setAttribute('aVelocity', new BufferAttribute(velocities, 3));
		nonIndexed.setAttribute('aSpin', new BufferAttribute(spins, 4));

		const derezMat = new MeshStandardMaterial({
			color: this.currentColor,
			emissive: this.currentColor.clone().multiplyScalar(2.0),
			emissiveIntensity: 2.0,
			side: DoubleSide
		});
		derezMat.onBeforeCompile = (shader) => {
			shader.uniforms.uDerezTime = this.derezUniforms.uDerezTime;
			shader.vertexShader =
				`attribute vec3 aCenter;\nattribute vec3 aVelocity;\nattribute vec4 aSpin;\nuniform float uDerezTime;\n` +
				`vec3 rotateAxisAngle(vec3 v, vec3 axis, float angle) {\n` +
				`\tfloat s = sin(angle);\n\tfloat c = cos(angle);\n` +
				`\treturn v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);\n}\n` +
				shader.vertexShader
					.replace(
						'#include <beginnormal_vertex>',
						`#include <beginnormal_vertex>\n\tobjectNormal = rotateAxisAngle(objectNormal, aSpin.xyz, aSpin.w * uDerezTime);`
					)
					.replace(
						'#include <begin_vertex>',
						`#include <begin_vertex>\n\ttransformed = aCenter + aVelocity * uDerezTime + rotateAxisAngle(transformed - aCenter, aSpin.xyz, aSpin.w * uDerezTime);`
					);
		};

		this.derezGeom = nonIndexed;
		this.derezMesh = new Mesh(this.derezGeom, derezMat);
		this.derezMesh.frustumCulled = false;
		this.derezMesh.position.set(0, 0, 0);
		this.root.add(this.derezMesh);
	}

	private updateDerez(): void {
		this.derezUniforms.uDerezTime.value = this.derezTime;
	}

	public reset(): void {
		this.resetAt(0.0, 0.0, CARDINAL_DIR.DOWN);
	}

	public resetAt(
		startWorldX = 0.0,
		startWorldZ = 0.0,
		startDir: CARDINAL_DIR = CARDINAL_DIR.DOWN
	): void {
		this.state = VEHICLE_STATE.MATERIALIZING;

		/* authoritative path playback */
		this.legs = [
			{
				startDist: 0.0,
				startX: startWorldX,
				startZ: startWorldZ,
				dir: startDir,
				startTurn: 0,
				processed: false
			}
		];
		this.jumps = [];
		this.sampleHead = 0;
		this.sampleCount = 0;
		this.displayDist = 0.0;
		this.speed = 0.0;
		this.speedpadBoosted = false;
		this.braking = false;
		this.localBrakingInput = false;
		this.airBorn = false;
		this.turnImpulse = 0.0;
		this.strafeImpulse = 0.0;
		this.lastCollisionReason = 'None';

		/* materializing & fade */
		this.materializeFraction = 0.0;
		this.finishedMinigame = false;
		this.fadeAlpha = 1.0;
		this.updateMaterialize(0.0);

		/* derez */
		this.derezTime = 0.0;
		this.derezUniforms.uDerezTime.value = 0.0;
		this.derezShards = [];
		if (this.derezMesh) {
			this.root.remove(this.derezMesh);
			(this.derezMesh.material as MeshStandardMaterial).dispose();
			this.derezGeom?.dispose();
			this.derezMesh = null;
		}

		this.position.set(startWorldX, 0, startWorldZ);
		this.ry = cardinalToDegrees(startDir);

		for (const visual of this.visuals.values()) {
			visual.resetPose();
		}
		this.updateModelVisibility();

		this.clearTrailWalls();
		this.trailMaterial.transparent = false;
		this.trailMaterial.opacity = 1.0;
		this.trailMaterial.depthWrite = true;
		this.trailMaterial.needsUpdate = true;
		this.wallGroup.visible = true;
		this.totalTrailDist = 0.0;
		this.trailTailDist = 0.0;
		this.trailHistoryStartDist = 0.0;
		this.trailLengthLimit = FLOOR_TRAIL_LENGTH;
		this.seekerCineElapsedSec = -1.0;
		this.seekerCineStartTick = -1.0;
		this.trailUniforms.uTotalTrailDist.value = 0.0;
		this.currentTurnIndex = 0;

		this.setVehicleColor(this.currentColor);
		this.updateTransform();
	}

	public setTrailOpacity(opacity: number): void {
		const clamped = Math.max(0.0, Math.min(1.0, opacity));
		const nextTransparent = clamped < 0.999;
		const modeChanged =
			this.trailMaterial.transparent !== nextTransparent ||
			this.trailMaterial.depthWrite !== !nextTransparent;
		this.trailMaterial.opacity = clamped;
		this.trailMaterial.transparent = nextTransparent;
		this.trailMaterial.depthWrite = !nextTransparent;
		if (modeChanged) {
			this.trailMaterial.needsUpdate = true;
		}
	}

	public getTrailOpacity(): number {
		return this.trailMaterial.opacity;
	}

	private clearTrailWalls(): void {
		this.trailWalls = [];
		this.trailBatchGeom.setDrawRange(0, 0);
	}

	/**
	 * Clears all rendered trail walls while keeping the vehicle's current world pose,
	 * odometer, heading, and any active in-flight jump arc.
	 */
	public clearTrailKeepPose(): void {
		this.clearTrailWalls();
		this.setTrailOpacity(1.0);
		this.currentTurnIndex = 0;
		if (this.state !== VEHICLE_STATE.DRIVING && this.state !== VEHICLE_STATE.MATERIALIZING) {
			return;
		}
		const dir = this.getCardinalDir();
		const px = this.position.x;
		const pz = this.position.z;
		this.legs = [
			{
				startDist: this.displayDist,
				startX: px,
				startZ: pz,
				dir,
				startTurn: 0,
				wrapped: false,
				processed: true
			}
		];
		this.jumps = this.jumps.filter((j) => j.landDist > this.displayDist && !j.landProcessed);
		if (this.state === VEHICLE_STATE.DRIVING) {
			const curPos = new Vector3(px, this.position.y, pz);
			const moveDir = new Vector3(dirDeltaX(dir), 0.0, dirDeltaZ(dir));
			this.startNewWall(curPos, curPos, moveDir, this.displayDist, this.displayDist, 0);
		}
		this.totalTrailDist = this.displayDist;
		this.trailTailDist = this.displayDist;
		this.trailHistoryStartDist = this.displayDist;
		this.seekerCineElapsedSec = -1.0;
		this.seekerCineStartTick = -1.0;
		this.updateTrailUVs();
	}

	private transitionToDrivingVisuals(): void {
		if (this.derezMesh) {
			this.root.remove(this.derezMesh);
			(this.derezMesh.material as MeshStandardMaterial).dispose();
			this.derezGeom?.dispose();
			this.derezMesh = null;
		}
		this.derezShards = [];
		this.derezTime = 0.0;
		this.state = VEHICLE_STATE.DRIVING;
		this.materializeFraction = 1.0;
		for (const visual of this.visuals.values()) {
			visual.setMaterialize(1.0);
		}
		this.updateModelVisibility();

		const leg0 = this.legs[0];
		leg0.processed = true;
		this.displayDist = leg0.startDist;
		this.position.set(leg0.startX, this.heightAt(leg0.startDist), leg0.startZ);
		this.ry = cardinalToDegrees(leg0.dir);

		const dir = new Vector3(dirDeltaX(leg0.dir), 0.0, dirDeltaZ(leg0.dir));
		const initialStart = this.position.clone();
		this.clearTrailWalls();
		this.totalTrailDist = leg0.startDist;
		this.trailTailDist = Math.max(this.trailTailDist, leg0.startDist);
		this.trailHistoryStartDist = leg0.startDist;
		this.seekerCineElapsedSec = -1.0;
		this.seekerCineStartTick = -1.0;
		this.currentTurnIndex = 0;
		this.startNewWall(initialStart, initialStart, dir, leg0.startDist, leg0.startDist, 0);
		this.updateTrailUVs();
		this.updateTransform();
	}

	public triggerDerez(): void {
		if (this.state === VEHICLE_STATE.DEREZ || this.state === VEHICLE_STATE.EXPLODING) return;
		this.state = VEHICLE_STATE.DEREZ;
		this.updateModelVisibility();
		this.initDerez();
	}

	public exitDerezVisuals(targetState: VEHICLE_STATE = VEHICLE_STATE.DRIVING): void {
		if (this.derezMesh) {
			this.root.remove(this.derezMesh);
			(this.derezMesh.material as MeshStandardMaterial).dispose();
			this.derezGeom?.dispose();
			this.derezMesh = null;
		}
		this.derezShards = [];
		this.derezTime = 0.0;
		this.trailMaterial.transparent = false;
		this.trailMaterial.opacity = 1.0;
		this.trailMaterial.depthWrite = true;
		this.trailMaterial.needsUpdate = true;
		this.wallGroup.visible = true;

		this.state = targetState;
		this.materializeFraction = 1.0;

		for (const visual of this.visuals.values()) {
			visual.setMaterialize(1.0);
		}

		this.updateModelVisibility();
	}

	public updateMaterialize(fraction: number): void {
		this.materializeFraction = Math.max(0.0, Math.min(1.0, fraction));
		const active = this.getActiveVisual();
		if (active) {
			active.setMaterialize(this.materializeFraction);
		}
		this.updateModelVisibility();
	}

	public updateTransform(): void {
		this.root.position.copy(this.position);
		this.root.rotation.set(0, MathUtils.degToRad(this.ry), 0, 'YXZ');
		this.root.updateMatrix();
		this.root.updateMatrixWorld(true);
		this.updateTrailIntersectionWhite();
	}

	public getWallGroup(): Group {
		return this.wallGroup;
	}

	public getObject(): Object3D {
		return this.root;
	}

	public getGeometry(): Object3D {
		return this.root;
	}

	public getCardinalDir(): CARDINAL_DIR {
		return this.legAt(this.displayDist).dir;
	}

	public isAirBorn(): boolean {
		return this.airBorn;
	}

	/** True once the post-crash spawn-input cooldown has elapsed, or if vehicle velocity is 0 m/s. */
	public canRequestRespawn(): boolean {
		if (this.state === VEHICLE_STATE.DEREZ) {
			return this.derezTime >= RESPAWN_COOLDOWN_TIME;
		}
		if (this.state === VEHICLE_STATE.DRIVING && this.speed <= 0.001) {
			return true;
		}
		return false;
	}

	/* ------------------------------------------------------------------ */
	/* Authoritative path geometry                                         */
	/* ------------------------------------------------------------------ */

	private legAt(dist: number, requireProcessed = false): TrackLeg {
		let leg = this.legs[0];
		for (let i = 1; i < this.legs.length; i++) {
			const cand = this.legs[i];
			if (requireProcessed && !cand.processed) {
				if (cand.startDist < dist - EPS) {
					leg = cand;
				} else {
					break;
				}
			} else if (cand.startDist <= dist + EPS) {
				leg = cand;
			} else {
				break;
			}
		}
		return leg;
	}

	private positionXAt(leg: TrackLeg, dist: number): number {
		return leg.startX + dirDeltaX(leg.dir) * (dist - leg.startDist);
	}

	private positionZAt(leg: TrackLeg, dist: number): number {
		return leg.startZ + dirDeltaZ(leg.dir) * (dist - leg.startDist);
	}

	/** Rendered distance along the path (the vehicle's own position). */
	public getPathDist(): number {
		return this.displayDist;
	}

	/** Ground point and direction of travel at `dist` along the path (up to 200 units back). */
	public samplePath(dist: number, out: { x: number; z: number; dirX: number; dirZ: number }): void {
		const leg = this.legAt(dist, true);
		out.x = this.positionXAt(leg, dist);
		out.z = this.positionZAt(leg, dist);
		out.dirX = dirDeltaX(leg.dir);
		out.dirZ = dirDeltaZ(leg.dir);
	}

	/** Like `samplePath`, at the end of the visible light trail. */
	public sampleTrailTail(out: { x: number; z: number; dirX: number; dirZ: number }): void {
		this.samplePath(Math.min(this.displayDist, this.trailTailDist), out);
	}

	/** Odometer distance at the visible trailing end of the light trail. */
	public getTrailTailDist(): number {
		return Math.min(this.displayDist, this.trailTailDist);
	}

	/** World Y height of the vehicle / light trail at `dist` along its path history. */
	public getHeightAtDist(dist: number): number {
		return this.heightAt(dist);
	}

	/** Elapsed seconds in the Seeker trail-lengthening cinematic, or -1 when inactive. */
	public getSeekerCinematicElapsedSec(): number {
		return this.seekerCineElapsedSec;
	}

	/** Current synced light-trail length limit in world units (20u default, up to 100u with a Seeker). */
	public getTrailLengthLimit(): number {
		return this.trailLengthLimit;
	}

	/** Starts the visual trail-history unfurling animation when this vehicle befriends a Seeker. */
	public startSeekerLengthenCinematic(): void {
		if (this.state !== VEHICLE_STATE.DRIVING) return;
		this.seekerCineElapsedSec = 0.0;
		this.seekerCineStartTick = -1.0;
		this.seekerCineStartLimit = this.trailLengthLimit;
		this.seekerCineStartTailDist = Math.min(this.displayDist, this.trailTailDist);
		this.seekerCineStoppedDist = this.displayDist;
		const historyMin = Math.max(
			this.trailHistoryStartDist,
			this.trailWalls.length > 0 ? this.trailWalls[0].startDist : this.displayDist
		);
		this.seekerCineTargetTailDist = Math.min(
			this.seekerCineStartTailDist,
			Math.max(historyMin, this.displayDist - MAX_TRAIL_LENGTH)
		);
	}

	public cancelSeekerLengthenCinematic(): void {
		this.seekerCineElapsedSec = -1.0;
		this.seekerCineStartTick = -1.0;
	}

	/**
	 * Samples 3D points along the continuous driven trail history that will be visible once grown
	 * up to `MAX_TRAIL_LENGTH` (100u), stopping cleanly before any toroidal wrap jump.
	 */
	public sampleTrailHistoryPoints(out: Vector3[]): void {
		out.length = 0;
		const endDist = this.displayDist;
		const historyMin = Math.max(
			this.trailHistoryStartDist,
			this.trailWalls.length > 0 ? this.trailWalls[0].startDist : endDist
		);
		const startDist = Math.max(historyMin, endDist - MAX_TRAIL_LENGTH);
		const samplePt = { x: 0, z: 0, dirX: 0, dirZ: 1 };
		const dists: number[] = [endDist];
		for (let d = endDist - GRID_SPACING; d > startDist + 0.5; d -= GRID_SPACING) {
			dists.push(d);
		}
		for (let i = this.legs.length - 1; i >= 0; i--) {
			const ld = this.legs[i].startDist;
			if (ld > startDist + 0.1 && ld < endDist - 0.1) {
				dists.push(ld);
			}
		}
		if (startDist < endDist - 0.1) {
			dists.push(startDist);
		}
		dists.sort((a, b) => b - a);
		let prevX = this.position.x;
		let prevZ = this.position.z;
		for (let i = 0; i < dists.length; i++) {
			const d = dists[i];
			if (i > 0 && Math.abs(d - dists[i - 1]) < 0.25) continue;
			this.samplePath(d, samplePt);
			if (out.length > 0 && Math.hypot(samplePt.x - prevX, samplePt.z - prevZ) > 50.0) {
				break;
			}
			out.push(new Vector3(samplePt.x, this.heightAt(d), samplePt.z));
			prevX = samplePt.x;
			prevZ = samplePt.z;
		}
		if (out.length === 0) {
			out.push(this.position.clone());
		}
	}

	/** Launch distance of the first jump landing past `minLandDist` and launched by `maxLaunchDist` or already begun, or -1. */
	public findJumpLaunch(minLandDist: number, maxLaunchDist: number): number {
		const latest = Math.min(maxLaunchDist, this.displayDist);
		for (let i = 0; i < this.jumps.length; i++) {
			const j = this.jumps[i];
			if (j.landDist > minLandDist && j.launchDist <= latest) return j.launchDist;
		}
		return -1;
	}

	private activeJumpAt(dist: number): TrackJump | null {
		for (let i = 0; i < this.jumps.length; i++) {
			const j = this.jumps[i];
			if (dist >= j.launchDist - EPS && dist < j.landDist - EPS) {
				return j;
			}
		}
		return null;
	}

	private heightAt(dist: number): number {
		for (let i = 0; i < this.jumps.length; i++) {
			const j = this.jumps[i];
			if (dist > j.launchDist && dist < j.landDist) {
				return jumpArchHeight((dist - j.launchDist) / JUMP_SPAN);
			}
		}
		return 0.0;
	}

	/* ------------------------------------------------------------------ */
	/* Server messages                                                     */
	/* ------------------------------------------------------------------ */

	/**
	 * Applies a full server player snapshot (on match join, player join or respawn).
	 */
	public applySnapshot(snap: any, serverTick: number): void {
		this.setVehicleId(snap.playerId);
		if (typeof snap.vehicle === 'string' && snap.vehicle.trim().length > 0) {
			this.setVehicleType(snap.vehicle);
		}
		this.setVehicleColor(snap.color);
		if (typeof snap.name === 'string' && snap.name.trim().length > 0) {
			this.playerName = snap.name.trim();
		}

		const segments: any[] = Array.isArray(snap.trailSegments) ? snap.trailSegments : [];
		const dist = typeof snap.dist === 'number' ? snap.dist : 0.0;

		if (segments.length > 0) {
			const first = segments[0];
			this.resetAt(first.startX, first.startZ, first.dir as CARDINAL_DIR);
			// Compute total length of trimmed snapshot segments so legs align cleanly with `dist`
			let totalSegLen = 0.0;
			for (let i = 0; i < segments.length; i++) {
				const seg = segments[i];
				totalSegLen += Math.hypot(seg.endX - seg.startX, seg.endZ - seg.startZ);
			}
			const baseDist = Math.max(0.0, dist - totalSegLen);
			this.legs[0].startDist = baseDist;
			this.displayDist = baseDist;
			this.totalTrailDist = baseDist;
			this.trailTailDist = baseDist;
			this.trailHistoryStartDist = baseDist;

			// Rebuild the authoritative path from the server's trimmed trail segments
			let cum = baseDist;
			const halfSpanWorld = GRID_HALF_EXTENT * GRID_SPACING;
			for (let i = 0; i < segments.length; i++) {
				const seg = segments[i];
				if (i > 0) {
					const prevSeg = segments[i - 1];
					const isWrappedSeg =
						Math.abs(seg.startZ - prevSeg.endZ) > halfSpanWorld ||
						Math.abs(seg.startX - prevSeg.endX) > halfSpanWorld;
					this.legs.push({
						startDist: cum,
						startX: seg.startX,
						startZ: seg.startZ,
						dir: seg.dir as CARDINAL_DIR,
						startTurn: seg.startTurn || 0,
						wrapped: isWrappedSeg,
						processed: false
					});
				}
				cum += Math.hypot(seg.endX - seg.startX, seg.endZ - seg.startZ);
			}
		} else {
			this.resetAt(snap.worldX, snap.worldZ, snap.cardinalDir as CARDINAL_DIR);
			// Anchor the single leg so that the snapshot odometer maps onto the snapshot position
			this.legs[0].startDist = dist;
			this.displayDist = dist;
			this.totalTrailDist = dist;
			this.trailTailDist = dist;
			this.trailHistoryStartDist = dist;
		}

		if (Array.isArray(snap.jumps)) {
			for (let i = 0; i < snap.jumps.length; i++) {
				const launchDist = snap.jumps[i];
				if (typeof launchDist === 'number' && launchDist >= 0.0) {
					this.insertJump(launchDist);
				}
			}
		}
		if (typeof snap.jumpLaunchDist === 'number' && snap.jumpLaunchDist >= 0.0) {
			this.insertJump(snap.jumpLaunchDist);
		}

		this.sampleHead = 0;
		this.sampleCount = 1;
		this.sampleTicks[0] = serverTick >>> 0;
		this.sampleDists[0] = dist;
		this.sampleStates[0] = snap.state;
		this.sampleMatFracs[0] = (snap.state === VEHICLE_STATE.DRIVING || snap.state === VEHICLE_STATE.REWINDING) ? 1.0 : (snap.materializeFraction || 0.0);
		this.sampleTrailTargets[0] = typeof snap.trailTarget === 'number' ? snap.trailTarget : FLOOR_TRAIL_LENGTH;
		this.speedpadBoosted = Boolean(snap.speedpadBoosted);
		this.trailLengthLimit = MAX_TRAIL_LENGTH;
		const snapTrailLimit =
			typeof snap.trailLengthLimit === 'number'
				? Math.max(MIN_TRAIL_LENGTH, Math.min(MAX_TRAIL_LENGTH, snap.trailLengthLimit))
				: this.sampleTrailTargets[0];

		if (snap.state === VEHICLE_STATE.MATERIALIZING) {
			this.materializeFraction = snap.materializeFraction || 0.0;
			this.updateMaterialize(this.materializeFraction);
		} else if (snap.state === VEHICLE_STATE.DRIVING || snap.state === VEHICLE_STATE.REWINDING) {
			this.transitionToDrivingVisuals();
			this.state = snap.state;
			this.updateModelVisibility();
			this.advanceDisplay(dist);
			this.ry = cardinalToDegrees(this.getCardinalDir());
			this.updateTransform();
		} else if (snap.state === VEHICLE_STATE.DEREZ) {
			if (segments.length > 0) {
				this.advanceDisplay(dist);
				this.ry = cardinalToDegrees(this.getCardinalDir());
				this.updateTransform();
			}
			this.triggerDerez();
		} else if (snap.state === VEHICLE_STATE.SPECTATING) {
			this.state = VEHICLE_STATE.SPECTATING;
			this.clearTrailWalls();
			this.wallGroup.visible = false;
			this.updateModelVisibility();
		}
		this.trailLengthLimit = snapTrailLimit;
	}

	/**
	 * Applies an authoritative intersection event directly from unpacked numeric values
	 * (turn, jump, landing, or collision) without allocating an event object.
	 */
	public applyServerEventValues(
		turnDir: number,
		strafeDir: number,
		dist: number,
		worldX: number,
		worldZ: number,
		newCardinalDir: CARDINAL_DIR,
		jumped: boolean,
		collided: boolean,
		collisionReason: CollisionReason,
		wrapped = false
	): void {
		// Opening turn / rotation applied right at the parked launch intersection (dist === 0)
		if (
			dist <= 1e-3 &&
			this.displayDist <= 1e-3 &&
			this.legs.length === 1 &&
			Math.abs(this.legs[0].startDist) <= 1e-3 &&
			(wrapped || turnDir === 1 || turnDir === -1)
		) {
			this.legs[0].startX = worldX;
			this.legs[0].startZ = worldZ;
			this.legs[0].dir = newCardinalDir;
			this.ry = cardinalToDegrees(newCardinalDir);
			if (turnDir !== 0) {
				this.turnImpulse = Math.max(-1.0, Math.min(1.0, turnDir));
				soundFX.vehicleTurn(this, turnDir);
			}
			this.clearTrailWalls();
			const startPos = new Vector3(worldX, 0.0, worldZ);
			const moveDir = new Vector3(dirDeltaX(newCardinalDir), 0.0, dirDeltaZ(newCardinalDir));
			this.startNewWall(startPos, startPos, moveDir, 0.0, 0.0, 0);
			this.updateTransform();
			return;
		}
		if (wrapped || turnDir === 1 || turnDir === -1 || strafeDir === 1 || strafeDir === -1) {
			this.insertLeg({
				startDist: dist,
				startX: worldX,
				startZ: worldZ,
				dir: newCardinalDir,
				startTurn: turnDir,
				strafeDir,
				wrapped,
				processed: false
			});
		}
		if (jumped) {
			this.insertJump(dist);
		}
		if (collided) {
			this.lastCollisionReason = collisionReason || 'Trail';
		}
	}

	/**
	 * Applies an authoritative intersection event (turn, jump, landing, or collision).
	 * Turns and jumps are inserted into the path at their odometer distance and rendered
	 * when the display reaches them.
	 */
	public applyServerEvent(ev: any): void {
		this.applyServerEventValues(
			ev.turnDir || 0,
			ev.strafeDir || 0,
			ev.dist,
			ev.worldX,
			ev.worldZ,
			ev.newCardinalDir as CARDINAL_DIR,
			Boolean(ev.jumped),
			Boolean(ev.collided),
			(ev.collisionReason || 'Trail') as CollisionReason,
			Boolean(ev.wrapped)
		);
	}

	/**
	 * Records the per-player state of a 30 Hz `state_tick` directly from numeric values
	 * into the pre-allocated sample ring buffer with zero object allocations.
	 */
	public pushTickStateValues(
		serverTick: number,
		state: VEHICLE_STATE,
		materializeFraction: number,
		dist: number,
		speed: number,
		worldX: number,
		worldZ: number,
		cardinalDir: CARDINAL_DIR,
		speedpadBoosted: boolean,
		braking = false,
		trailTarget = FLOOR_TRAIL_LENGTH
	): void {
		const tickU32 = serverTick >>> 0;
		const lastIdx = this.sampleCount > 0 ? (this.sampleHead + this.sampleCount - 1) % MAX_TICK_SAMPLES : -1;
		if (lastIdx >= 0 && tickU32 < this.sampleTicks[lastIdx]) {
			return;
		}

		// Safety net: realign the path if it ever disagrees with the server position
		if ((state === VEHICLE_STATE.DRIVING || state === VEHICLE_STATE.REWINDING) && !Number.isNaN(worldX) && !Number.isNaN(worldZ)) {
			const leg = this.legAt(dist);
			const errX = worldX - this.positionXAt(leg, dist);
			const errZ = worldZ - this.positionZAt(leg, dist);
			const err = Math.hypot(errX, errZ);
			if (err > DRIFT_TOLERANCE) {
				const halfSpanWorld = GRID_HALF_EXTENT * GRID_SPACING;
				const isWrappedDrift = Math.abs(errX) > halfSpanWorld || Math.abs(errZ) > halfSpanWorld;
				console.warn(`Vehicle ${this.vehicleId}: path drift ${err.toFixed(2)}, realigning to server`);
				this.insertLeg({
					startDist: dist,
					startX: worldX,
					startZ: worldZ,
					dir: cardinalDir,
					startTurn: 0,
					wrapped: isWrappedDrift,
					processed: false
				});
			}
		}

		if (!Number.isNaN(speed)) {
			this.speed = speed;
		}
		this.speedpadBoosted = speedpadBoosted;
		this.braking = braking;

		const matFrac =
			state === VEHICLE_STATE.DRIVING || state === VEHICLE_STATE.REWINDING
				? 1.0
				: materializeFraction;

		let writeIdx: number;
		if (lastIdx >= 0 && tickU32 === this.sampleTicks[lastIdx]) {
			writeIdx = lastIdx;
		} else if (this.sampleCount < MAX_TICK_SAMPLES) {
			writeIdx = (this.sampleHead + this.sampleCount) % MAX_TICK_SAMPLES;
			this.sampleCount++;
		} else {
			writeIdx = this.sampleHead;
			this.sampleHead = (this.sampleHead + 1) % MAX_TICK_SAMPLES;
		}

		this.sampleTicks[writeIdx] = tickU32;
		this.sampleDists[writeIdx] = dist;
		this.sampleStates[writeIdx] = state;
		this.sampleMatFracs[writeIdx] = matFrac;
		this.sampleTrailTargets[writeIdx] = trailTarget;
	}

	/** Records the per-player state of a 30 Hz `state_tick`. */
	public pushTickState(ps: any, serverTick: number): void {
		this.pushTickStateValues(
			serverTick,
			ps.state,
			ps.materializeFraction ?? 1.0,
			ps.dist,
			typeof ps.speed === 'number' ? ps.speed : NaN,
			typeof ps.worldX === 'number' ? ps.worldX : NaN,
			typeof ps.worldZ === 'number' ? ps.worldZ : NaN,
			ps.cardinalDir as CARDINAL_DIR,
			typeof ps.speedpadBoosted === 'boolean' ? ps.speedpadBoosted : this.speedpadBoosted,
			typeof ps.braking === 'boolean' ? ps.braking : this.braking,
			typeof ps.trailTarget === 'number' ? ps.trailTarget : FLOOR_TRAIL_LENGTH
		);
	}

	private insertLeg(leg: TrackLeg): void {
		for (let i = 0; i < this.legs.length; i++) {
			if (Math.abs(this.legs[i].startDist - leg.startDist) < 1e-3 && i > 0) {
				return; // duplicate
			}
		}
		let idx = this.legs.length;
		while (idx > 1 && this.legs[idx - 1].startDist > leg.startDist) {
			idx--;
		}
		this.legs.splice(idx, 0, leg);
	}

	private insertJump(launchDist: number): void {
		for (let i = 0; i < this.jumps.length; i++) {
			if (Math.abs(this.jumps[i].launchDist - launchDist) < 1e-3) {
				return; // duplicate
			}
		}
		this.jumps.push({ launchDist, landDist: launchDist + JUMP_SPAN, landProcessed: false });
		this.jumps.sort((a, b) => a.launchDist - b.launchDist);
	}

	/* ------------------------------------------------------------------ */
	/* Playback                                                            */
	/* ------------------------------------------------------------------ */

	private interpolateSample(renderTick: number): TickSample | null {
		const n = this.sampleCount;
		if (n === 0) return null;
		const firstIdx = this.sampleHead;
		const out = this.interpSample;
		if (renderTick <= this.sampleTicks[firstIdx]) {
			out.tick = this.sampleTicks[firstIdx];
			out.dist = this.sampleDists[firstIdx];
			out.state = this.sampleStates[firstIdx] as VEHICLE_STATE;
			out.matFrac = this.sampleMatFracs[firstIdx];
			out.trailTarget = this.sampleTrailTargets[firstIdx];
			return out;
		}
		const lastIdx = (this.sampleHead + n - 1) % MAX_TICK_SAMPLES;
		if (renderTick >= this.sampleTicks[lastIdx]) {
			out.tick = this.sampleTicks[lastIdx];
			out.dist = this.sampleDists[lastIdx];
			out.state = this.sampleStates[lastIdx] as VEHICLE_STATE;
			out.matFrac = this.sampleMatFracs[lastIdx];
			out.trailTarget = this.sampleTrailTargets[lastIdx];
			return out;
		}
		for (let i = n - 1; i > 0; i--) {
			const i0 = (this.sampleHead + i - 1) % MAX_TICK_SAMPLES;
			const t0 = this.sampleTicks[i0];
			if (t0 <= renderTick) {
				const i1 = (this.sampleHead + i) % MAX_TICK_SAMPLES;
				const t1 = this.sampleTicks[i1];
				const t = (renderTick - t0) / Math.max(1, t1 - t0);
				const s0State = this.sampleStates[i0] as VEHICLE_STATE;
				const s1State = this.sampleStates[i1] as VEHICLE_STATE;
				const s0Frac = this.sampleMatFracs[i0];
				const s1Frac =
					s1State === VEHICLE_STATE.DRIVING || s1State === VEHICLE_STATE.REWINDING
						? 1.0
						: this.sampleMatFracs[i1];
				out.tick = renderTick;
				out.dist = this.sampleDists[i0] + (this.sampleDists[i1] - this.sampleDists[i0]) * t;
				out.state =
					s1State === VEHICLE_STATE.REWINDING || s0State === VEHICLE_STATE.REWINDING
						? VEHICLE_STATE.REWINDING
						: s0State;
				out.matFrac = Math.min(1.0, Math.max(s0Frac, s0Frac + (s1Frac - s0Frac) * t));
				out.trailTarget =
					this.sampleTrailTargets[i0] + (this.sampleTrailTargets[i1] - this.sampleTrailTargets[i0]) * t;
				return out;
			}
		}
		out.tick = this.sampleTicks[firstIdx];
		out.dist = this.sampleDists[firstIdx];
		out.state = this.sampleStates[firstIdx] as VEHICLE_STATE;
		out.matFrac = this.sampleMatFracs[firstIdx];
		out.trailTarget = this.sampleTrailTargets[firstIdx];
		return out;
	}

	/**
	 * Advances visuals to the authoritative timeline at `renderTick` (a fractional server tick
	 * slightly behind the newest received tick). Used for the local and all remote vehicles.
	 */
	public update(renderTick: number, frameTime: number): void {
		const prevDist = this.displayDist;
		const s = this.interpolateSample(renderTick);
		if (s) {
			if (s.state === VEHICLE_STATE.MATERIALIZING) {
				if (this.state === VEHICLE_STATE.SPECTATING) {
					this.state = VEHICLE_STATE.MATERIALIZING;
					this.wallGroup.visible = true;
				}
				if (this.state === VEHICLE_STATE.MATERIALIZING) {
					this.materializeFraction = s.matFrac;
					this.updateMaterialize(this.materializeFraction);
				}
			} else if (s.state === VEHICLE_STATE.DRIVING || s.state === VEHICLE_STATE.REWINDING) {
				if (this.state === VEHICLE_STATE.MATERIALIZING || this.state === VEHICLE_STATE.SPECTATING) {
					this.transitionToDrivingVisuals();
					this.wallGroup.visible = true;
				}
				if (this.state === VEHICLE_STATE.DEREZ || this.state === VEHICLE_STATE.EXPLODING || this.derezMesh !== null) {
					this.exitDerezVisuals(s.state);
				}
				this.state = s.state;
				this.updateModelVisibility();
				if (s.state === VEHICLE_STATE.DRIVING && this.seekerCineElapsedSec < 0) {
					const fwdDelta = Math.max(0.0, s.dist - this.displayDist);
					const prevLimit = this.trailLengthLimit;
					this.trailLengthLimit = Math.max(MIN_TRAIL_LENGTH, Math.min(MAX_TRAIL_LENGTH, s.trailTarget));
					if (fwdDelta <= EPS && this.trailLengthLimit < prevLimit) {
						this.trimTrailTail();
						this.updateTrailUVs();
					}
				}
				this.driveTo(s.dist);
				if (this.seekerCineElapsedSec >= 0) {
					if (this.state !== VEHICLE_STATE.DRIVING) {
						this.seekerCineElapsedSec = -1.0;
						this.seekerCineStartTick = -1.0;
					} else {
						// Lock cinematic progression directly to authoritative server `renderTick` so low FPS never desyncs from server resume
						if (this.seekerCineStartTick < 0) {
							this.seekerCineStartTick = renderTick;
							this.seekerCineStoppedDist = this.displayDist;
						}
						this.seekerCineElapsedSec = Math.max(0.0, (renderTick - this.seekerCineStartTick) * TICK_DT);
						const serverResumed =
							this.seekerCineElapsedSec >= 0.45 && this.displayDist > this.seekerCineStoppedDist + 0.35;
						// Re-anchor during the initial 2-tick interpolation settle before the vehicle fully halts
						if (this.seekerCineElapsedSec < 0.12 && !serverResumed && this.displayDist > this.seekerCineStoppedDist + 1e-4) {
							this.seekerCineStoppedDist = this.displayDist;
							this.seekerCineStartTailDist = Math.min(this.displayDist, this.displayDist - this.seekerCineStartLimit);
							const historyMin = Math.max(
								this.trailHistoryStartDist,
								this.trailWalls.length > 0 ? this.trailWalls[0].startDist : this.displayDist
							);
							this.seekerCineTargetTailDist = Math.min(
								this.seekerCineStartTailDist,
								Math.max(historyMin, this.displayDist - MAX_TRAIL_LENGTH)
							);
						}
						const growElapsed = Math.max(0.0, this.seekerCineElapsedSec - SEEKER_CINEMATIC_PULL_OUT_SEC);
						const u = serverResumed ? 1.0 : Math.min(1.0, growElapsed / SEEKER_CINEMATIC_GROW_SEC);
						const e = u * u * (3.0 - 2.0 * u);
						const prevTail = this.trailTailDist;
						this.trailLengthLimit =
							this.seekerCineStartLimit + (MAX_TRAIL_LENGTH - this.seekerCineStartLimit) * e;
						this.trailTailDist =
							this.seekerCineStartTailDist + (this.seekerCineTargetTailDist - this.seekerCineStartTailDist) * e;
						this.refreshTrailWallsInRange(prevTail, this.trailTailDist);
						this.updateTrailUVs();
						if (serverResumed || this.seekerCineElapsedSec >= SEEKER_CINEMATIC_DURATION_SEC) {
							const prevTailEnd = this.trailTailDist;
							this.trailLengthLimit = MAX_TRAIL_LENGTH;
							this.trailTailDist = this.seekerCineTargetTailDist;
							this.refreshTrailWallsInRange(prevTailEnd, this.trailTailDist);
							this.updateTrailUVs();
							this.seekerCineElapsedSec = -1.0;
							this.seekerCineStartTick = -1.0;
						}
					}
				}
			} else if (s.state === VEHICLE_STATE.DEREZ || s.state === VEHICLE_STATE.EXPLODING) {
				if (this.state === VEHICLE_STATE.DRIVING || this.state === VEHICLE_STATE.REWINDING) {
					this.driveTo(s.dist);
				}
				if (this.state !== VEHICLE_STATE.DEREZ && this.state !== VEHICLE_STATE.EXPLODING) {
					this.beginDerez();
				}
			} else if (s.state === VEHICLE_STATE.SPECTATING) {
				if (this.state !== VEHICLE_STATE.SPECTATING) {
					if (this.derezMesh) {
						this.root.remove(this.derezMesh);
						(this.derezMesh.material as MeshStandardMaterial).dispose();
						this.derezGeom?.dispose();
						this.derezMesh = null;
					}
					this.derezShards = [];
					this.derezTime = 0.0;
					this.clearTrailWalls();
					this.state = VEHICLE_STATE.SPECTATING;
					this.wallGroup.visible = false;
					this.updateModelVisibility();
				}
			}
		}

		// Update active vehicle visual (floor-synchronized wheel spin, audio uniforms, core rotor, thruster glow)
		const activeVisual = this.getActiveVisual();
		if (activeVisual) {
			const isDrivingOrRewinding =
				this.state === VEHICLE_STATE.DRIVING || this.state === VEHICLE_STATE.REWINDING;
			let signedDelta = 0.0;
			if (isDrivingOrRewinding) {
				const deltaDist = Math.abs(this.displayDist - prevDist);
				if (deltaDist > 0.0) {
					signedDelta = (this.state === VEHICLE_STATE.REWINDING ? -1.0 : 1.0) * deltaDist;
				}
			}
			activeVisual.update({
				dt: frameTime,
				forwardDistDelta: signedDelta,
				speed: isDrivingOrRewinding ? this.speed : 0.0,
				maxBoostedSpeed: this.getSpeedpadBoostedSpeed(),
				boosted: this.speedpadBoosted,
				isMaterializing: this.state === VEHICLE_STATE.MATERIALIZING || this.fadeAlpha < 0.999,
				materializeFraction:
					this.fadeAlpha < 0.999
						? this.state === VEHICLE_STATE.MATERIALIZING
							? this.materializeFraction * this.fadeAlpha
							: this.fadeAlpha
						: this.materializeFraction,
				turnImpulse: this.turnImpulse,
				strafeImpulse: this.strafeImpulse,
				isAirBorn: this.airBorn,
				isRewinding: this.state === VEHICLE_STATE.REWINDING,
				braking: this.state === VEHICLE_STATE.DRIVING && (this.braking || this.localBrakingInput),
				objectiveLocalYaw:
					this.objectiveWorldYaw !== null
						? this.objectiveWorldYaw - MathUtils.degToRad(this.ry)
						: null
			});
		}

		if (this.turnImpulse !== 0.0) {
			this.turnImpulse *= Math.exp(-frameTime * 3.0);
			if (Math.abs(this.turnImpulse) < 1e-3) this.turnImpulse = 0.0;
		}
		if (this.strafeImpulse !== 0.0) {
			this.strafeImpulse *= Math.exp(-frameTime * 3.2);
			if (Math.abs(this.strafeImpulse) < 1e-3) this.strafeImpulse = 0.0;
		}

		if (this.state === VEHICLE_STATE.DEREZ) {
			this.animateDerez(frameTime);
		}
	}

	/**
	 * Advances or rewinds the display directly to the interpolated server odometer (constant velocity).
	 */
	private driveTo(targetDist: number): void {
		if (targetDist > this.displayDist + EPS) {
			this.advanceDisplay(targetDist);
		} else if (targetDist < this.displayDist - EPS) {
			this.rewindDisplayTo(targetDist);
		}

		this.ry = cardinalToDegrees(this.getCardinalDir());
		this.updateTransform();
	}

	/**
	 * Smoothly moves the vehicle backward along its path and retracts trail walls into the tail.
	 */
	private rewindDisplayTo(target: number): void {
		const prevX = this.position.x;
		const prevZ = this.position.z;
		this.displayDist = target;
		const leg = this.legAt(target, false);
		this.position.set(this.positionXAt(leg, target), this.heightAt(target), this.positionZAt(leg, target));
		const halfSpanWorld = GRID_HALF_EXTENT * GRID_SPACING;
		const fullSpanWorld = halfSpanWorld * 2;
		const wrapDX = this.position.x - prevX;
		const wrapDZ = this.position.z - prevZ;
		const shiftX = Math.abs(wrapDX) > halfSpanWorld ? Math.round(wrapDX / fullSpanWorld) * fullSpanWorld : 0;
		const shiftZ = Math.abs(wrapDZ) > halfSpanWorld ? Math.round(wrapDZ / fullSpanWorld) * fullSpanWorld : 0;
		if ((shiftX !== 0 || shiftZ !== 0) && this.onToroidalWrap) {
			this.onToroidalWrap(shiftX, shiftZ);
		}
		const wasAirBorn = this.airBorn;
		this.airBorn = this.activeJumpAt(target) !== null && this.position.y > 0.0;
		if (this.airBorn && !wasAirBorn) {
			soundFX.vehicleJump(this);
		} else if (!this.airBorn && wasAirBorn) {
			soundFX.vehicleLand(this);
		}

		// Retract trail walls that start at or beyond target (or whose visible tail is at/past target)
		while (this.trailWalls.length > 0) {
			const topWall = this.trailWalls[this.trailWalls.length - 1];
			if (topWall.startDist >= target - 1e-4 || target <= this.trailTailDist + 1e-4) {
				this.trailWalls.pop();
			} else {
				break;
			}
		}

		if (target < this.trailTailDist) {
			this.trailTailDist = target;
			if (this.trailWalls.length === 0) {
				this.trailHistoryStartDist = target;
			}
		}

		if (this.trailWalls.length > 0) {
			const currWall = this.trailWalls[this.trailWalls.length - 1];
			currWall.endDist = target;
			currWall.maxDist = target;
			currWall.endPos.copy(this.position);
			currWall.endTurn = 0;
			currWall.endCapped = true;
			this.updateWallGeometry(currWall);
			this.currentTurnIndex = currWall.turnIndex;
		} else {
			const moveDir = new Vector3(dirDeltaX(leg.dir), 0.0, dirDeltaZ(leg.dir));
			this.startNewWall(this.position, this.position, moveDir, target, target, 0);
			this.currentTurnIndex = 0;
		}
		this.totalTrailDist = target;
		this.trailBatchGeom.setDrawRange(0, this.trailWalls.length * 36);
		this.updateTrailUVs();

		// Pop any forward legs and jumps that are ahead of current rewind target
		while (this.legs.length > 1 && this.legs[this.legs.length - 1].startDist > target) {
			this.legs.pop();
		}
		while (this.jumps.length > 0 && this.jumps[this.jumps.length - 1].launchDist > target) {
			this.jumps.pop();
		}
		for (let i = 0; i < this.jumps.length; i++) {
			if (this.jumps[i].landDist > target) {
				this.jumps[i].landProcessed = false;
			}
		}
	}

	/**
	 * Moves the display forward to `target`, rendering every turn corner and jump landing
	 * between the current display distance and `target` in odometer order.
	 */
	private advanceDisplay(target: number): void {
		const maxGuards = Math.max(256, (this.legs.length + this.jumps.length) * 2 + 64);
		for (let guard = 0; guard < maxGuards; guard++) {
			let nextDist = Infinity;
			let nextJump: TrackJump | null = null;
			let nextLeg: TrackLeg | null = null;

			for (let i = 0; i < this.jumps.length; i++) {
				const j = this.jumps[i];
				if (!j.landProcessed && j.landDist <= target + EPS && j.landDist < nextDist) {
					nextDist = j.landDist;
					nextJump = j;
				}
			}
			for (let i = 1; i < this.legs.length; i++) {
				const l = this.legs[i];
				// Strictly earlier than a landing at the same distance: landings render first
				if (!l.processed && l.startDist <= target + EPS && l.startDist < nextDist - EPS) {
					nextDist = l.startDist;
					nextLeg = l;
					nextJump = null;
				}
			}

			if (!nextJump && !nextLeg) {
				break;
			}

			this.stepDisplayTo(nextDist);
			if (nextLeg) {
				this.processLegVisual(nextLeg);
				nextLeg.processed = true;
			} else if (nextJump) {
				this.processIntersectionVisualEvent({
					landed: true,
					turnDir: 0,
					worldX: this.position.x,
					worldZ: this.position.z,
					newCardinalDir: this.getCardinalDir()
				});
				nextJump.landProcessed = true;
			}
		}
		this.stepDisplayTo(target);
	}

	/** Moves the display to `dist` (never backwards), splitting cleanly at Reactor forcefield walls and jump arches. */
	private stepDisplayTo(dist: number): void {
		const from = this.displayDist;
		if (dist <= from + EPS) {
			this.setDisplayDist(Math.max(from, dist));
			return;
		}

		// Detect exact odometer distances where this straight leg crosses ±FORCEFIELD_TRAIL_CLIP_HALF_SIZE
		const leg = this.legAt(dist, true);
		const dx = dirDeltaX(leg.dir);
		const dz = dirDeltaZ(leg.dir);
		const H = FORCEFIELD_TRAIL_CLIP_HALF_SIZE;
		let c1 = Infinity;
		let c2 = Infinity;
		if (dx !== 0 && Math.abs(leg.startZ) < H - 1e-4) {
			const dA = leg.startDist + (-H - leg.startX) * dx;
			const dB = leg.startDist + (+H - leg.startX) * dx;
			const lo = Math.min(dA, dB);
			const hi = Math.max(dA, dB);
			if (lo > from + EPS && lo <= dist + EPS) c1 = lo;
			if (hi > from + EPS && hi <= dist + EPS) {
				if (c1 === Infinity) c1 = hi;
				else c2 = hi;
			}
		} else if (dz !== 0 && Math.abs(leg.startX) < H - 1e-4) {
			const dA = leg.startDist + (-H - leg.startZ) * dz;
			const dB = leg.startDist + (+H - leg.startZ) * dz;
			const lo = Math.min(dA, dB);
			const hi = Math.max(dA, dB);
			if (lo > from + EPS && lo <= dist + EPS) c1 = lo;
			if (hi > from + EPS && hi <= dist + EPS) {
				if (c1 === Infinity) c1 = hi;
				else c2 = hi;
			}
		}

		if (c1 < Infinity) {
			this.stepStraightWithJumpsTo(Math.min(dist, c1));
			this.splitWallAtForcefieldBoundary();
		}
		if (c2 < Infinity) {
			this.stepStraightWithJumpsTo(Math.min(dist, c2));
			this.splitWallAtForcefieldBoundary();
		}
		if (dist > this.displayDist + EPS) {
			this.stepStraightWithJumpsTo(dist);
		}
	}

	private stepStraightWithJumpsTo(dist: number): void {
		const from = this.displayDist;
		if (dist > from + EPS) {
			for (let i = 0; i < this.jumps.length; i++) {
				const j = this.jumps[i];
				if (j.launchDist < dist && j.landDist > this.displayDist) {
					if (j.launchDist > this.displayDist + EPS) {
						this.setDisplayDist(j.launchDist);
						this.splitGroundWallAtJumpLaunch();
					}
					const sub = JUMP_SEG_LEN * 0.5;
					const endAir = Math.min(dist, j.landDist);
					for (let d = this.displayDist + sub; d < endAir - EPS; d += sub) {
						this.setDisplayDist(d);
					}
				}
			}
		}
		this.setDisplayDist(Math.max(from, dist));
	}

	private splitWallAtForcefieldBoundary(): void {
		if (this.trailWalls.length === 0) return;
		const currWall = this.trailWalls[this.trailWalls.length - 1];
		if (currWall.endDist - currWall.startDist <= 1e-3) return;

		const splitDir = currWall.dir;
		_scratchSplitPos.copy(this.position);
		currWall.endPos.copy(_scratchSplitPos);
		currWall.endTurn = 0;
		currWall.endCapped = true;
		this.updateWallGeometry(currWall);

		this.startNewWall(
			_scratchSplitPos,
			_scratchSplitPos,
			splitDir,
			this.totalTrailDist,
			this.totalTrailDist,
			0,
			true
		);
	}

	private splitGroundWallAtJumpLaunch(): void {
		if (this.trailWalls.length === 0) return;
		const currWall = this.trailWalls[this.trailWalls.length - 1];
		if (currWall.endDist - currWall.startDist <= 1e-3) return;

		const splitDir = currWall.dir;
		_scratchSplitPos.set(this.position.x, 0.0, this.position.z);
		currWall.endPos.copy(_scratchSplitPos);
		currWall.endTurn = 0;
		currWall.endCapped = false;
		this.updateWallGeometry(currWall);

		this.startNewWall(
			_scratchSplitPos,
			_scratchSplitPos,
			splitDir,
			this.totalTrailDist,
			this.totalTrailDist,
			0,
			false
		);
	}

	private setDisplayDist(dist: number): void {
		this.displayDist = dist;
		const leg = this.legAt(dist, true);
		this.position.set(this.positionXAt(leg, dist), this.heightAt(dist), this.positionZAt(leg, dist));
		const wasAirBorn = this.airBorn;
		this.airBorn = this.activeJumpAt(dist) !== null && this.position.y > 0.0;
		if (this.airBorn && !wasAirBorn) {
			soundFX.vehicleJump(this);
		} else if (!this.airBorn && wasAirBorn) {
			soundFX.vehicleLand(this);
		}
		this.extendCurrentWallToPosition();
	}

	/** Renders the start of a new path leg: a 90-degree turn, a speedpad strafe, a cylindrical seam wrap, or a server realignment. */
	private processLegVisual(leg: TrackLeg): void {
		const prevX = this.position.x;
		const prevZ = this.position.z;
		const halfSpanWorld = GRID_HALF_EXTENT * GRID_SPACING;
		const fullSpanWorld = halfSpanWorld * 2;
		const dx = leg.startX - prevX;
		const dz = leg.startZ - prevZ;
		const shiftX = Math.abs(dx) > halfSpanWorld ? Math.round(dx / fullSpanWorld) * fullSpanWorld : 0;
		const shiftZ = Math.abs(dz) > halfSpanWorld ? Math.round(dz / fullSpanWorld) * fullSpanWorld : 0;
		const isWrapped = Boolean(leg.wrapped) || shiftX !== 0 || shiftZ !== 0;

		if (!isWrapped && leg.startTurn !== 0) {
			this.turnImpulse = Math.max(-1.0, Math.min(1.0, leg.startTurn));
			soundFX.vehicleTurn(this, leg.startTurn);
			this.processIntersectionVisualEvent({
				landed: false,
				turnDir: leg.startTurn,
				worldX: leg.startX,
				worldZ: leg.startZ,
				newCardinalDir: leg.dir,
				dist: leg.startDist
			});
			return;
		}

		const hasStrafe = leg.strafeDir === 1 || leg.strafeDir === -1;
		const hasLateralDisplacement = Math.abs(dx - shiftX) > 0.5 || Math.abs(dz - shiftZ) > 0.5;
		if (leg.startTurn !== 0) {
			this.turnImpulse = Math.max(-1.0, Math.min(1.0, leg.startTurn));
			soundFX.vehicleTurn(this, leg.startTurn);
		} else if (hasStrafe) {
			this.strafeImpulse = Math.max(-1.0, Math.min(1.0, leg.strafeDir!));
			soundFX.vehicleStrafe(this, leg.strafeDir!);
		}

		while (this.trailWalls.length > 1) {
			const topWall = this.trailWalls[this.trailWalls.length - 1];
			if (topWall.endDist - topWall.startDist < 1e-3) {
				this.trailWalls.pop();
			} else {
				break;
			}
		}

		const shouldCap = !isWrapped || hasStrafe || hasLateralDisplacement;
		if (this.trailWalls.length > 0) {
			const prevWall = this.trailWalls[this.trailWalls.length - 1];
			prevWall.endTurn = isWrapped && leg.startTurn !== 0 ? leg.startTurn : 0;
			prevWall.endCapped = shouldCap;
			this.updateWallGeometry(prevWall);
		}
		if (leg.startTurn !== 0) {
			this.currentTurnIndex++;
			this.ry = cardinalToDegrees(leg.dir);
		}

		const startPos = new Vector3(leg.startX, this.heightAt(leg.startDist), leg.startZ);
		const moveDir = new Vector3(dirDeltaX(leg.dir), 0.0, dirDeltaZ(leg.dir));
		this.position.copy(startPos);
		this.totalTrailDist = leg.startDist;
		this.startNewWall(startPos, startPos, moveDir, leg.startDist, leg.startDist, isWrapped ? leg.startTurn : 0, shouldCap);
		if ((shiftX !== 0 || shiftZ !== 0) && this.onToroidalWrap) {
			this.onToroidalWrap(shiftX, shiftZ);
		}
	}

	private processIntersectionVisualEvent(ev: any): void {
		// If the vehicle landed from a jump at this intersection, finalize arch height to 0
		if (ev.landed && this.trailWalls.length > 0) {
			const currWall = this.trailWalls[this.trailWalls.length - 1];
			const landLen = Math.hypot(
				ev.worldX - currWall.startPos.x,
				ev.worldZ - currWall.startPos.z
			);
			const landDist = currWall.startDist + landLen;

			if (currWall.startPos.y > 0.0 && landDist > currWall.startDist) {
				const segSpan = landDist - currWall.startDist;
				const splitDir = currWall.dir;
				_scratchSplitPos.set(
					currWall.startPos.x + splitDir.x * segSpan,
					0.0,
					currWall.startPos.z + splitDir.z * segSpan
				);
				// Only start a straight ground wall if no turn, wrap, or strafe leg is executing at this landing
				const legAtLanding = this.legs.find(
					(l) => !l.processed && Math.abs(l.startDist - landDist) < 1e-3
				);
				currWall.maxDist = landDist;
				currWall.endDist = landDist;
				currWall.endPos.copy(_scratchSplitPos);
				currWall.endTurn = 0;
				currWall.endCapped = Boolean(legAtLanding && (!legAtLanding.wrapped || legAtLanding.strafeDir));
				this.updateWallGeometry(currWall);

				if (!legAtLanding && ev.turnDir === 0) {
					this.startNewWall(
						_scratchSplitPos,
						_scratchSplitPos,
						splitDir,
						landDist,
						landDist,
						0,
						false
					);
				}
			}
		}

		// If a 90-degree turn executed at this intersection, cap current wall & start new wall
		if (ev.turnDir !== 0) {
			const turnY = typeof ev.dist === 'number' ? this.heightAt(ev.dist) : this.heightAt(this.displayDist);
			const turnPos = new Vector3(ev.worldX, turnY, ev.worldZ);

			// If the top wall is a zero-length dummy wall or tiny residual sliver (e.g. from jump touchdown or realignment),
			// remove it so the actual incoming wall gets the corner miter!
			while (this.trailWalls.length > 1) {
				const topWall = this.trailWalls[this.trailWalls.length - 1];
				if (topWall.endDist - topWall.startDist < 0.05) {
					this.trailWalls.pop();
				} else {
					break;
				}
			}

			if (this.trailWalls.length > 0) {
				const lastWall = this.trailWalls[this.trailWalls.length - 1];
				const lastWallLen = Math.hypot(
					turnPos.x - lastWall.startPos.x,
					turnPos.z - lastWall.startPos.z
				);
				lastWall.maxDist = lastWall.startDist + lastWallLen;
				lastWall.endDist = lastWall.maxDist;
				lastWall.endPos.copy(turnPos);
				lastWall.endTurn = ev.turnDir;
				lastWall.endCapped = false;
				this.totalTrailDist = lastWall.maxDist;
				this.updateWallGeometry(lastWall);
			}

			this.currentTurnIndex++;
			this.ry = cardinalToDegrees(ev.newCardinalDir);

			const moveDir = new Vector3(
				dirDeltaX(ev.newCardinalDir),
				0.0,
				dirDeltaZ(ev.newCardinalDir)
			);
			this.startNewWall(
				turnPos,
				turnPos,
				moveDir,
				this.totalTrailDist,
				this.totalTrailDist,
				ev.turnDir,
				false
			);
		}
	}

	private extendCurrentWallToPosition(): void {
		if (this.trailWalls.length === 0) return;

		let currWall = this.trailWalls[this.trailWalls.length - 1];
		const currLen = Math.hypot(
			this.position.x - currWall.startPos.x,
			this.position.z - currWall.startPos.z
		);
		currWall.maxDist = currWall.startDist + currLen;
		currWall.endDist = currWall.maxDist;
		currWall.endPos.copy(this.position);
		this.totalTrailDist = currWall.maxDist;

		/* Subdivide trail wall into arch segments while airborne */
		if (currWall.startPos.y > 0.0 || this.position.y > 0.0 || this.airBorn) {
			const segSpan = currWall.endDist - currWall.startDist;
			const activeJump = this.activeJumpAt(this.displayDist);
			const distToLand = activeJump ? activeJump.landDist - this.displayDist : Infinity;
			let distToTurn = Infinity;
			for (let i = 1; i < this.legs.length; i++) {
				const leg = this.legs[i];
				if (!leg.processed && leg.startTurn !== 0 && leg.startDist > this.displayDist - EPS) {
					distToTurn = leg.startDist - this.displayDist;
					break;
				}
			}
			if (segSpan >= JUMP_SEG_LEN && distToLand >= JUMP_SEG_LEN * 1.5 && distToTurn >= JUMP_SEG_LEN * 1.5) {
				const splitDir = currWall.dir;
				_scratchSplitPos.set(
					this.position.x,
					this.position.y,
					this.position.z
				);
				currWall.endPos.copy(_scratchSplitPos);
				currWall.endTurn = 0;
				currWall.endCapped = false;
				this.updateWallGeometry(currWall);

				this.startNewWall(
					_scratchSplitPos,
					_scratchSplitPos,
					splitDir,
					this.totalTrailDist,
					this.totalTrailDist,
					0,
					false
				);
				currWall = this.trailWalls[this.trailWalls.length - 1];
			}
		}

		this.updateWallGeometry(currWall);
		this.trimTrailTail();
		this.updateTrailUVs();
	}

	/** Refreshes geometry for every retained wall segment whose range overlaps `[min(a,b), max(a,b)]`. */
	private refreshTrailWallsInRange(distA: number, distB: number): void {
		if (this.trailWalls.length === 0) return;
		const lo = Math.min(distA, distB) - 1e-3;
		const hi = Math.max(distA, distB) + 1e-3;
		for (let i = 0; i < this.trailWalls.length; i++) {
			const w = this.trailWalls[i];
			if (w.endDist >= lo && w.startDist <= hi) {
				this.updateWallGeometry(w);
			}
		}
	}

	private trimTrailTail(): void {
		const prevTail = this.trailTailDist;
		if (this.seekerCineElapsedSec < 0) {
			const targetTail = this.displayDist - this.trailLengthLimit;
			if (targetTail > this.trailTailDist) {
				this.trailTailDist = targetTail;
			}
		}
		if (this.trailWalls.length === 0) return;

		// Retain driven trail geometry up to MAX_TRAIL_LENGTH + 15u behind the vehicle so befriending a Seeker
		// can smoothly unfurl the full 100u trail backward along exact driven history (corners + jump arches).
		const retainFloor = this.displayDist - (MAX_TRAIL_LENGTH + 15.0);
		let dropCount = 0;
		while (
			dropCount < this.trailWalls.length - 1 &&
			this.trailWalls[dropCount].endDist <= retainFloor + 1e-4
		) {
			dropCount++;
		}
		if (dropCount > 0) {
			this.trailWalls.splice(0, dropCount);
			this.compactTrailWalls();
		} else if (Math.abs(this.trailTailDist - prevTail) > 1e-5) {
			this.refreshTrailWallsInRange(prevTail, this.trailTailDist);
		}

		// Prune old path legs & jumps strictly past the maximum rewind window (200 units > 160-unit rewind)
		const historyFloor = this.displayDist - 200.0;
		if (historyFloor > 0.0) {
			let dropLegs = 0;
			while (dropLegs < this.legs.length - 1 && this.legs[dropLegs + 1].startDist < historyFloor) {
				dropLegs++;
			}
			if (dropLegs > 0) {
				this.legs.splice(0, dropLegs);
			}
			let dropJumps = 0;
			while (dropJumps < this.jumps.length && this.jumps[dropJumps].landDist < historyFloor) {
				dropJumps++;
			}
			if (dropJumps > 0) {
				this.jumps.splice(0, dropJumps);
			}
		}
	}

	private compactTrailWalls(): void {
		const count = this.trailWalls.length;
		for (let i = 0; i < count; i++) {
			const w = this.trailWalls[i];
			w.slotIndex = i;
			this.updateWallGeometry(w);
		}
		if (count > 0) {
			this.trailPosAttr.clearUpdateRanges();
			this.trailNormAttr.clearUpdateRanges();
			this.trailDistAttr.clearUpdateRanges();
			this.trailIndexAttr.clearUpdateRanges();
			this.trailPosAttr.addUpdateRange(0, count * 36);
			this.trailNormAttr.addUpdateRange(0, count * 36);
			this.trailDistAttr.addUpdateRange(0, count * 12);
			this.trailIndexAttr.addUpdateRange(0, count * 36);
		}
		this.trailBatchGeom.setDrawRange(0, count * 36);
	}

	/* ------------------------------------------------------------------ */
	/* Derez                                                               */
	/* ------------------------------------------------------------------ */

	private beginDerez(): void {
		this.triggerDerez();
		soundFX.vehicleCrash(this);
	}

	private animateDerez(frameTime: number): void {
		this.derezTime += frameTime;
		this.updateDerez();
	}

	public render(): void {
		// Three.js renders via Scene
	}
}
