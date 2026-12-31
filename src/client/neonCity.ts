/***********************************************************************************
Description: Futuristic neon-lit city surrounding the arena grid perimeter.
Features:
- Sprawling 360-degree cyberpunk metropolis enclosing the arena outside |X|, |Z| > 85
- Procedural multi-tiered skyscrapers, arcologies, and communication spires
- High-tech dark obsidian facades with glowing neon window matrices (cyan, pink, purple, amber)
- Architectural neon roof trims, edge beacons, and pulsating antennas
- High-altitude skybridge networks connecting towers
- Elevated cyber-traffic streams with animated glowing light pulses
- Ground apron with dark cyber circuitry extending out to distance 500
- Batched InstancedMesh architecture maintaining 60 FPS in WebGL
***********************************************************************************/

import {
	AdditiveBlending,
	BackSide,
	BoxGeometry,
	BufferAttribute,
	BufferGeometry,
	Camera,
	Color,
	CylinderGeometry,
	DoubleSide,
	EdgesGeometry,
	Euler,
	Float32BufferAttribute,
	FrontSide,
	Group,
	HalfFloatType,
	InstancedBufferAttribute,
	InstancedMesh,
	LineBasicMaterial,
	LineSegments,
	MathUtils,
	Matrix4,
	Mesh,
	MeshBasicMaterial,
	MeshStandardMaterial,
	NormalBlending,
	Object3D,
	OctahedronGeometry,
	PerspectiveCamera,
	Plane,
	PlaneGeometry,
	PointLight,
	Quaternion,
	RingGeometry,
	Scene,
	ShaderMaterial,
	SphereGeometry,
	SRGBColorSpace,
	TorusGeometry,
	Vector3,
	Vector4,
	WebGLRenderer,
	WebGLRenderTarget
} from 'three';
import { cloneGltfScene } from './assetLoader.js';
import { distanceToRectXZ, FloorLoopRect, LOOP_HINT_DISTANCE } from './creatures/creatureRig.js';
import {
	FAR_FOG_END,
	FAR_FOG_MAX_CAM_Y,
	FAR_FOG_START,
	FAR_SKYBOX_UNIFORMS_GLSL,
	addFarSkyboxUniforms,
	applyOpaqueFarSkyboxGLSL,
	applyTransparentFarFadeGLSL,
	attachFarSkyboxFade,
	setSceneSkyboxVisible
} from './farFog.js';
import {
	ALL_RESTORE_SPIRES_MASK,
	ALL_SQUARES_POWERED_MASK,
	type BuildingCollapseEntry,
	type BuildingFootprint,
	type CitySkybridgeSpec,
	BUILDING_COLLAPSE_TOTAL_DURATION,
	CENTER_COURT_GRID_MAX,
	CENTER_COURT_GRID_MIN,
	CENTER_COURT_HALF_SIZE,
	CENTER_SQUARE_INDEX,
	CHARGE_PAD_DROP_DEPTH,
	CINEMATIC_LOWERING_ARMS_DURATION,
	CINEMATIC_LOWERING_CHARGES_DURATION,
	CINEMATIC_LOWERING_DURATION,
	CINEMATIC_LOWERING_FLY_IN_DURATION,
	CINEMATIC_LOWERING_TIER_DROP_DURATION,
	CINEMATIC_LOWERING_WAIT_BEFORE_ARMS,
	CINEMATIC_RESTORE_ARMS_DURATION,
	CINEMATIC_RESTORE_CHARGES_APPEAR,
	CINEMATIC_RESTORE_CHARGES_DURATION,
	CINEMATIC_RESTORE_CHARGES_EXTEND,
	CINEMATIC_RESTORE_CHARGES_FLY_IN,
	CINEMATIC_RESTORE_CHARGES_WAIT,
	CINEMATIC_RESTORE_POWER_ON_DURATION,
	CINEMATIC_RESTORE_REACTOR_DURATION,
	CINEMATIC_RESTORE_REACTOR_FLY_IN,
	CINEMATIC_RESTORE_RETRACT_DURATION,
	CINEMATIC_RESTORE_TIER_RISE_DURATION,
	CINEMATIC_RESTORE_TOWER_RISE_DURATION,
	CITY_RESTORE_DURATION,
	DEFAULT_OBSTACLE_COUNT,
	DEFAULT_PICKUP_COUNT,
	DEFAULT_SPEEDPAD_COUNT,
	MAX_RESTORE_SPIRES,
	MAX_ROUND_SPIRES,
	MAX_WORMS_PER_ROUND,
	WORM_FALL_DURATION_SEC,
	WORM_STEP_ANIM_DURATION_SEC,
	WORM_TRANSFORM_DURATION_SEC,
	areChargesSpawnedForState,
	computeChargePadPowerDownMix,
	GRAND_AVENUE_HALF_WIDTH,
	GRID_HALF_EXTENT,
	GRID_SIZE,
	GRID_SPACING,
	GRID_SQUARES,
	INNER_SQUARE_COUNT,
	MAGNETIC_CHARGE_APPEAR_DURATION,
	MAGNETIC_CHARGE_SPAWN_DELAYS,
	MINIGAME_INTRO_DURATION,
	MINIGAME_INTRO_FLY_TO_DURATION,
	MINIGAME_ROUND_COUNT,
	MINIGAME_SPIRE_RISE_DURATION,
	type ObstaclePlacement,
	OUTER_SQUARE_COUNT,
	PERIMETER_MINIGAMES,
	PICKUP_HEIGHT,
	PICKUP_POINTS,
	POWER_COLLECTORS,
	POWER_COLLECTOR_HEIGHT,
	POWER_COLLECTOR_IMPACT_Y,
	POWER_DOWN_DURATION,
	SPIRES_PER_MINIGAME,
	SPEEDPAD_PICKUP_POINTS,
	NON_PLAYER_ADJUSTED_SPEED,
	BASED_POINTS_RATE,
	BASE_POINTS_RATE,
	calculateSpeedPoints,
	type PickupPlacement,
	POWER_TOWER_CENTER_GX,
	POWER_TOWER_CENTER_GZ,
	POWER_TOWER_DIAMETER_GRID,
	POWER_TOWER_HEIGHT,
	POWER_TOWER_RADIUS_GRID,
	POWER_TOWER_RADIUS_WORLD,
	REACTOR_CORE_FLASH_DURATION,
	REACTOR_FORCEFIELD_HALF_SIZE,
	REACTOR_FORCEFIELD_HEIGHT,
	REACTOR_HEIGHT,
	REACTOR_PHASE,
	SECOND_TIER_HEIGHT,
	SECOND_TIER_RADIUS_WORLD,
	SEED_BUILDING_PLACEMENT,
	SEED_OBSTACLE_PLACEMENT,
	SEED_PICKUP_PLACEMENT,
	SEED_SPEEDPAD_PLACEMENT,
	SHORT_WALL_HEIGHT,
	SHORT_WALL_WIDTH,
	type ShortWallCell,
	SPIRE_ARC_DURATION,
	SQUARE_POWERUP_DURATION,
	SWITCH_ARM_EXTENSION_WORLD,
	SWITCH_PLACEMENTS,
	type SwitchKeyState,
	type SwitchPlacement,
	SeededRandom,
	type SpeedpadCorridor,
	type SpeedpadIntersectionTile,
	TOTAL_GRID_SQUARES,
	computeChargePadSinkFrac,
	computeCityPowerDownMix,
	computeTowerHeightForCharges,
	countBits4,
	createEmptySwitchKeys,
	generateBuildingCollapseSchedule,
	generateCityBuildingFootprints,
	generateCitySkybridges,
	generateObstaclePlacements,
	generatePickupPlacements,
	generateShortWallCells,
	generateSpeedpadIntersectionTiles,
	generateSpeedpadPlacements,
	getInnerSquareIndexForRound,
	getSquareIndexForWorld,
	getSwitchPlacementsForPhase,
	gridToWorld,
	isMinigamePhase,
	isRestoreKeyUnlocked,
	isSwitchPhase,
	isWorldInReactorNoTrailZone,
	isWormPhase
} from '../shared/gridDefs.js';
import {
	MINIGAME_FLAG_FADING_OUT,
	MINIGAME_NO_RISING_SQUARE,
	type GridWormState,
	type MinigameSpireState,
	type RestoreSpireState,
	createEmptyMinigameSpires,
	decodeMinigameRisingSquare
} from '../shared/protocol.js';
import {
	buildProceduralCityBuildings,
	buildProceduralSecondTier,
	buildProceduralShortWalls,
	buildProceduralSkybridges,
	createLosCutoutSharedUniforms,
	type LosCutoutSharedUniforms,
	type RegionCityBatch,
	type RegionShortWallBatch
} from './cityArchitecture.js';
import {
	type ChristmasTreeVisual,
	createChristmasTreeVisual,
	disposeSharedChristmasTreeAssets,
	isChristmasTreeEasterEggEnabled
} from './christmasTree.js';
import {
	type BirthdayDecorationsSystem,
	createBirthdayDecorations,
	isBirthdayEasterEggEnabled
} from './birthdayDecor.js';
import { Centerpieces } from './centerpieces.js';
import { Greenery, type GreeneryWakeSource } from './greenery.js';
export type { GreeneryWakeSource };
import type { ActiveKeyCompassInfo } from './hudOverlay.js';
import { PERSP_FAR } from './cameras.js';
import { soundFX } from './soundFX.js';

const _spireAudioPos = { x: 0, y: 0, z: 0 };

// --------------------------------------------------------------------------------
// Fast 3D Line-Segment Intersection Helpers for Camera Occlusion Cutout Broad-Phase
// --------------------------------------------------------------------------------
/** Spires on the floor at once: the final restore phase and the hunt rounds share them. */
const SPIRE_POOL_SIZE = Math.max(MAX_RESTORE_SPIRES, MAX_ROUND_SPIRES);
const LOS_CUTOUT_INNER_R = 12.0;
const LOS_CUTOUT_OUTER_R = 30.0;
const LOS_CUTOUT_MIN_OPACITY = 0.20;
const LOS_CUTOUT_TRIGGER_PAD = 1.8;

function segmentIntersectsAABB(
	ax: number,
	ay: number,
	az: number,
	bx: number,
	by: number,
	bz: number,
	minX: number,
	minY: number,
	minZ: number,
	maxX: number,
	maxY: number,
	maxZ: number,
	pad: number,
	tMin: number,
	tMax: number
): boolean {
	let lo = tMin;
	let hi = tMax;

	const dx = bx - ax;
	if (Math.abs(dx) < 1e-6) {
		if (ax < minX - pad || ax > maxX + pad) return false;
	} else {
		const inv = 1.0 / dx;
		let t1 = (minX - pad - ax) * inv;
		let t2 = (maxX + pad - ax) * inv;
		if (t1 > t2) {
			const tmp = t1;
			t1 = t2;
			t2 = tmp;
		}
		if (t1 > lo) lo = t1;
		if (t2 < hi) hi = t2;
		if (lo > hi) return false;
	}

	const dy = by - ay;
	if (Math.abs(dy) < 1e-6) {
		if (ay < minY - pad || ay > maxY + pad) return false;
	} else {
		const inv = 1.0 / dy;
		let t1 = (minY - pad - ay) * inv;
		let t2 = (maxY + pad - ay) * inv;
		if (t1 > t2) {
			const tmp = t1;
			t1 = t2;
			t2 = tmp;
		}
		if (t1 > lo) lo = t1;
		if (t2 < hi) hi = t2;
		if (lo > hi) return false;
	}

	const dz = bz - az;
	if (Math.abs(dz) < 1e-6) {
		if (az < minZ - pad || az > maxZ + pad) return false;
	} else {
		const inv = 1.0 / dz;
		let t1 = (minZ - pad - az) * inv;
		let t2 = (maxZ + pad - az) * inv;
		if (t1 > t2) {
			const tmp = t1;
			t1 = t2;
			t2 = tmp;
		}
		if (t1 > lo) lo = t1;
		if (t2 < hi) hi = t2;
		if (lo > hi) return false;
	}

	return lo <= hi;
}

function segmentIntersectsCylinderY(
	ax: number,
	ay: number,
	az: number,
	bx: number,
	by: number,
	bz: number,
	cx: number,
	cz: number,
	radius: number,
	minY: number,
	maxY: number,
	pad: number,
	tMin: number,
	tMax: number
): boolean {
	let lo = tMin;
	let hi = tMax;
	const dy = by - ay;
	if (Math.abs(dy) < 1e-6) {
		if (ay < minY - pad || ay > maxY + pad) return false;
	} else {
		const inv = 1.0 / dy;
		let t1 = (minY - pad - ay) * inv;
		let t2 = (maxY + pad - ay) * inv;
		if (t1 > t2) {
			const tmp = t1;
			t1 = t2;
			t2 = tmp;
		}
		if (t1 > lo) lo = t1;
		if (t2 < hi) hi = t2;
		if (lo > hi) return false;
	}
	const dx = bx - ax;
	const dz = bz - az;
	const lenSq = dx * dx + dz * dz;
	let tClosest = lo;
	if (lenSq > 1e-6) {
		tClosest = ((cx - ax) * dx + (cz - az) * dz) / lenSq;
		if (tClosest < lo) tClosest = lo;
		else if (tClosest > hi) tClosest = hi;
	}
	const px = ax + dx * tClosest - cx;
	const pz = az + dz * tClosest - cz;
	const rPad = radius + pad;
	return px * px + pz * pz <= rPad * rPad;
}

function segmentIntersectsBuilding(
	ax: number,
	ay: number,
	az: number,
	bx: number,
	by: number,
	bz: number,
	b: BuildingFootprint,
	pad: number,
	tMin: number,
	tMax: number,
	exactLShape: boolean
): boolean {
	if (b.type === 'cylinder') {
		const cx = b.centerX ?? (b.minX + b.maxX) * 0.5;
		const cz = b.centerZ ?? (b.minZ + b.maxZ) * 0.5;
		const r = b.radius ?? Math.min(b.maxX - b.minX, b.maxZ - b.minZ) * 0.5;
		return segmentIntersectsCylinderY(ax, ay, az, bx, by, bz, cx, cz, r, 0.0, b.height, pad, tMin, tMax);
	}
	if (!segmentIntersectsAABB(ax, ay, az, bx, by, bz, b.minX, 0.0, b.minZ, b.maxX, b.height, b.maxZ, pad, tMin, tMax)) {
		return false;
	}
	if (exactLShape && b.style === 'lshape') {
		const W = b.maxX - b.minX;
		const D = b.maxZ - b.minZ;
		const armW = W >= 40 ? 20.0 : 15.0;
		const armD = D >= 40 ? 20.0 : 15.0;
		const ori = (((b.orientation ?? 0) % 4) + 4) % 4;
		let tMinX: number, tMaxX: number, tMinZ: number, tMaxZ: number;
		if (ori === 0) {
			tMinX = b.minX; tMaxX = b.minX + armW; tMinZ = b.minZ; tMaxZ = b.minZ + armD;
		} else if (ori === 1) {
			tMinX = b.maxX - armW; tMaxX = b.maxX; tMinZ = b.minZ; tMaxZ = b.minZ + armD;
		} else if (ori === 2) {
			tMinX = b.maxX - armW; tMaxX = b.maxX; tMinZ = b.maxZ - armD; tMaxZ = b.maxZ;
		} else {
			tMinX = b.minX; tMaxX = b.minX + armW; tMinZ = b.maxZ - armD; tMaxZ = b.maxZ;
		}
		return (
			segmentIntersectsAABB(ax, ay, az, bx, by, bz, b.minX, 0.0, tMinZ, b.maxX, b.height, tMaxZ, pad, tMin, tMax) ||
			segmentIntersectsAABB(ax, ay, az, bx, by, bz, tMinX, 0.0, b.minZ, tMaxX, b.height, b.maxZ, pad, tMin, tMax)
		);
	}
	return true;
}

function segmentIntersectsSkybridge(
	ax: number,
	ay: number,
	az: number,
	bx: number,
	by: number,
	bz: number,
	br: CitySkybridgeSpec,
	pad: number,
	tMin: number,
	tMax: number
): boolean {
	let minX: number, maxX: number, minZ: number, maxZ: number;
	if (br.axis === 'x') {
		minX = Math.min(br.x1, br.x2) - 1.5;
		maxX = Math.max(br.x1, br.x2) + 1.5;
		const cz = (br.z1 + br.z2) * 0.5;
		minZ = cz - br.width * 0.5 - 1.0;
		maxZ = cz + br.width * 0.5 + 1.0;
	} else {
		const cx = (br.x1 + br.x2) * 0.5;
		minX = cx - br.width * 0.5 - 1.0;
		maxX = cx + br.width * 0.5 + 1.0;
		minZ = Math.min(br.z1, br.z2) - 1.5;
		maxZ = Math.max(br.z1, br.z2) + 1.5;
	}
	const minY = br.y - br.height * 0.5 - 1.0;
	const maxY = br.y + br.height * 0.5 + 1.0;
	return segmentIntersectsAABB(ax, ay, az, bx, by, bz, minX, minY, minZ, maxX, maxY, maxZ, pad, tMin, tMax);
}

export {
	CENTER_COURT_GRID_MAX,
	CENTER_COURT_GRID_MIN,
	CENTER_COURT_HALF_SIZE,
	DEFAULT_OBSTACLE_COUNT,
	DEFAULT_PICKUP_COUNT,
	DEFAULT_SPEEDPAD_COUNT,
	areChargesSpawnedForState,
	computeChargePadPowerDownMix,
	GRAND_AVENUE_HALF_WIDTH,
	GRID_HALF_EXTENT,
	GRID_SIZE,
	GRID_SPACING,
	type ObstaclePlacement,
	PICKUP_HEIGHT,
	PICKUP_POINTS,
	SPEEDPAD_PICKUP_POINTS,
	NON_PLAYER_ADJUSTED_SPEED,
	BASED_POINTS_RATE,
	BASE_POINTS_RATE,
	calculateSpeedPoints,
	type PickupPlacement,
	POWER_TOWER_CENTER_GX,
	POWER_TOWER_CENTER_GZ,
	POWER_TOWER_DIAMETER_GRID,
	POWER_TOWER_HEIGHT,
	POWER_TOWER_RADIUS_GRID,
	POWER_TOWER_RADIUS_WORLD,
	SEED_BUILDING_PLACEMENT,
	SEED_OBSTACLE_PLACEMENT,
	SEED_PICKUP_PLACEMENT,
	SEED_SPEEDPAD_PLACEMENT,
	SeededRandom,
	type SpeedpadCorridor,
	type SpeedpadIntersectionTile,
	generatePickupPlacements,
	generateSpeedpadIntersectionTiles,
	generateSpeedpadPlacements
};
const WALL_SCALE = 1.3;

// Default seeds for procedural city generation:
// SEED_BUILDING_PLACEMENT is used strictly for building lot allocation, footprints, and coordinates.
// SEED_BUILDING_APPEARANCE is used strictly for building heights, setbacks, trims, spires, and skybridges.
export const SEED_BUILDING_APPEARANCE = 20101217;

export type BuildingCollider = BuildingFootprint;

// Pre-allocated scratch transforms for zero-GC instanced pickup animation updates
const _pickupMat = new Matrix4();
const _pickupPos = new Vector3();
const _pickupQuat = new Quaternion();
const _pickupEuler = new Euler();
const _pickupUnitScale = new Vector3(1, 1, 1);
const _pickupScale = new Vector3(1, 1, 1);
const _pickupZeroMat = new Matrix4().makeScale(0, 0, 0);
const _reactorYAxis = new Vector3(0, 1, 0);
const _reactorSpinQuat = new Quaternion();
const _keyWhiteColor = new Color(0xffffff);
const _pickupColor = new Color(0xffffff);

function mergeTransformedGeometries(parts: { geom: BufferGeometry; matrix: Matrix4 }[]): BufferGeometry {
	const nonIndexedParts = parts.map((p) => {
		const g = p.geom.index ? p.geom.toNonIndexed() : p.geom.clone();
		g.applyMatrix4(p.matrix);
		return g;
	});
	let totalVerts = 0;
	for (let i = 0; i < nonIndexedParts.length; i++) {
		totalVerts += nonIndexedParts[i].attributes.position.count;
	}
	const positions = new Float32Array(totalVerts * 3);
	const normals = new Float32Array(totalVerts * 3);
	let offset = 0;
	for (let i = 0; i < nonIndexedParts.length; i++) {
		const g = nonIndexedParts[i];
		const posArr = g.attributes.position.array as Float32Array;
		positions.set(posArr, offset * 3);
		if (g.attributes.normal) {
			const normArr = g.attributes.normal.array as Float32Array;
			normals.set(normArr, offset * 3);
		}
		offset += g.attributes.position.count;
		g.dispose();
	}
	const merged = new BufferGeometry();
	merged.setAttribute('position', new Float32BufferAttribute(positions, 3));
	merged.setAttribute('normal', new Float32BufferAttribute(normals, 3));
	return merged;
}

interface BuildingVisualEntry {
	roofY: number;
	dropDistance: number;
	squareIndex: number;
	batchIdx: number;
	localIdx: number;
	lastDropFrac: number;
}

interface MinigameSpireVisual {
	slot: number;
	ownerId: number;
	wormCollectedBy: number;
	colorHex: number;
	claimed: boolean;
	worldX: number;
	worldZ: number;
	visible: boolean;
	baseOffsetY: number;
	animating: boolean;
	arcElapsed: number;
	arcStartX: number;
	arcStartY: number;
	arcStartZ: number;
	arcTargetX: number;
	arcTargetZ: number;
	targetCollectorSquare: number;
	targetReactorCore: boolean;
	flightSoundId: number;
	ringRotY: number;
	midRaceRising: boolean;
	riseElapsed: number;
}

interface PowerCollectorVisual {
	squareIndex: number;
	worldX: number;
	worldZ: number;
	root: Group;
	modelAttached: boolean;
	ringUpper: Object3D | null;
	emissives: { mat: MeshStandardMaterial; baseColor: Color; baseIntensity: number; isCore: boolean }[];
	christmasTree: ChristmasTreeVisual | null;
	flashTimer: number;
	spinPhase: number;
	dropFrac: number;
}

interface PointPickupInstance {
	placement: PickupPlacement;
	buildingIndex: number;
	roofY: number;
	phaseOffset: number;
	collected: boolean;
	animating: boolean;
	visible: boolean;
	spawned: boolean;
	spawnEndTime: number;
	baseOffsetY: number;
	arcElapsed: number;
	arcStartX: number;
	arcStartY: number;
	arcStartZ: number;
	midCylinderRotY: number;
	upperCrownRotY: number;
	dimFactor: number;
}

export interface PickupSpireObject {
	group: Group;
	update: (dt: number) => void;
	dispose: () => void;
}

export interface ObstaclePickupInstance {
	obstacle: ObstaclePlacement;
	index: number;
	phaseOffset: number;
	spawnDelay: number;
	spawned: boolean;
	appearing: boolean;
	appearTimer: number;
	collected: boolean;
	animating: boolean;
	visible: boolean;
	dissolveTimer: number;
	rotX: number;
	rotY: number;
	rotZ: number;
}

interface GridWormVisual {
	id: number;
	root: Group;
	bones: Object3D[];
	skinMats: MeshStandardMaterial[];
	ringMats: MeshStandardMaterial[];
	targetRing: Mesh;
	targetRingMat: MeshBasicMaterial;
	loopRect: FloorLoopRect;
	lastDirX: number;
	lastDirZ: number;
}

/** Rings of light that sweep up a white spire while it takes shape. */
interface SpireRiseRings {
	rings: Mesh[];
	mat: MeshBasicMaterial;
}

const _wormP0 = new Vector3();
const _wormC0 = new Vector3();
const _wormC1 = new Vector3();
const _wormP1 = new Vector3();
const _wormPos = new Vector3();
const _wormTan = new Vector3();
const _wormSide = new Vector3();
const _wormX = new Vector3();
const _wormZ = new Vector3();
const _wormBasisMat = new Matrix4();
const _wormBaseSkinEmissive = new Color(0.36, 0.29, 0.24);
const _wormBaseRingEmissive = new Color(1.0, 0.44, 0.06);
const _wormWhiteColor = new Color(1.0, 1.0, 1.0);

export class NeonCity {
	public group: Group = new Group();
	private obstacleGroup: Group = new Group();
	private obstaclePadGroup: Group = new Group();
	private spiresGroup: Group = new Group();
	private wormsGroup: Group = new Group();

	public constructor() {
		this.obstacleGroup.name = 'cityObstaclesGroup';
		this.obstaclePadGroup.name = 'cityObstaclePadsGroup';
		this.spiresGroup.name = 'citySpiresGroup';
		this.wormsGroup.name = 'cityGridWormsGroup';
		this.wormsGroup.visible = false;
		this.obstacleGroup.add(this.obstaclePadGroup);
		this.group.add(this.obstacleGroup);
		this.group.add(this.spiresGroup);
		this.group.add(this.wormsGroup);
		this.setCityPickupsVisible(false);
	}

	public setCityPickupsVisible(visible: boolean): void {
		if (this.obstacleGroup) this.obstacleGroup.visible = visible;
	}

	public isCityPickupsVisible(): boolean {
		return Boolean(this.obstacleGroup?.visible);
	}
	private buildingsShaderMat: ShaderMaterial | null = null;
	private cylBuildingShaderMat: ShaderMaterial | null = null;
	private groundSquareMats: ShaderMaterial[] = [];
	private groundSquareMeshes: Mesh[] = [];
	private reactorFloorMat: ShaderMaterial | null = null;
	private fallbackReflRenderFrame = -1;
	private reflectionRenderTarget: WebGLRenderTarget | null = null;
	private reflectionsEnabled = true;
	private isRenderingReflection = false;
	private externalReflectionActive = false;

	// Planar reflection scratch structures (zero GC allocation per frame)
	private readonly reflectNormal = new Vector3(0, 1, 0);
	private readonly cameraWorldPos = new Vector3();
	private readonly rotationMatrix = new Matrix4();
	private readonly lookAtPos = new Vector3();
	private readonly clipPlane = new Vector4();
	private readonly viewVec = new Vector3();
	private readonly targetVec = new Vector3();
	private readonly qVec = new Vector4();
	private readonly textureMatrix = new Matrix4();
	private readonly virtualCamera = new PerspectiveCamera();
	private readonly reflectorPlane = new Plane();

	private trafficShaderMat: ShaderMaterial | null = null;
	private trafficBackShaderMat: ShaderMaterial | null = null;
	private trafficFrontShaderMat: ShaderMaterial | null = null;
	private bridgeShaderMat: ShaderMaterial | null = null;
	private wallShaderMat: ShaderMaterial | null = null;
	private wallSolidShaderMat: ShaderMaterial | null = null;
	private uTime = 0.0;
	private wallAnimTime = 0.0;
	private colliders: BuildingCollider[] = [];
	private halfSize = 500.0;

	// Jumpable hazard obstacles occupying single intersections
	private obstaclePlacements: ObstaclePlacement[] = [];
	private obstacleCoreShaderMat: ShaderMaterial | null = null;
	private obstacleRingShaderMat: ShaderMaterial | null = null;
	private obstacleBaseMat: MeshBasicMaterial | null = null;
	private obstaclePylonMat: MeshBasicMaterial | null = null;
	private obstaclePadMeshes: InstancedMesh[] = [];
	private padSinkFrac = 0.0;

	// Magnetic point-pickups floating above jumpable obstacles
	private obstaclePickupInstances: ObstaclePickupInstance[] = [];
	private magBeamShaderMat: ShaderMaterial | null = null;
	private magCoreShaderMat: ShaderMaterial | null = null;
	private magRingShaderMat: ShaderMaterial | null = null;
	private magBeamMesh: InstancedMesh | null = null;
	private magCoreMesh: InstancedMesh | null = null;
	private magRingMesh: InstancedMesh | null = null;
	private magRingBMesh: InstancedMesh | null = null;

	// Point-pickup spires (~22 units tall, placed on 32 building roofs replacing beacons & lowered cleanly to y=0)
	private pickupPlacements: PickupPlacement[] = [];
	private pickupInstances: PointPickupInstance[] = [];
	private pickupPylonShaderMat: ShaderMaterial | null = null;
	private pickupBeamShaderMat: ShaderMaterial | null = null;
	private pickupCoreShaderMat: ShaderMaterial | null = null;
	private pickupJewelShaderMat: ShaderMaterial | null = null;
	private pickupRingShaderMat: ShaderMaterial | null = null;
	private pickupStaticInstMeshes: InstancedMesh[] = [];
	private pickupDynamicInstMeshes: InstancedMesh[] = [];
	private pickupRingLowerInst: InstancedMesh | null = null;
	private pickupRingUpperInst: InstancedMesh | null = null;
	private spireDimAttributes: Float32BufferAttribute[] = [];
	private pickupGeoms: {
		pylon: BufferGeometry;
		conduit: BufferGeometry;
		beacon: BufferGeometry;
		ringLower: BufferGeometry;
		ringUpper: BufferGeometry;
	} | null = null;
	private pickupYellowMat: MeshBasicMaterial | null = null;
	private pickupGoldMat: MeshBasicMaterial | null = null;
	private pickupCyanMat: MeshBasicMaterial | null = null;

	// Colored mini-game objective spires (4 instances: one per player color)
	private minigameSpireInstances: MinigameSpireVisual[] = [];
	private minigamePylonShaderMat: ShaderMaterial | null = null;
	private minigameBeamShaderMat: ShaderMaterial | null = null;
	private minigameJewelShaderMat: ShaderMaterial | null = null;
	private minigameRingShaderMat: ShaderMaterial | null = null;
	private minigameStaticInstMeshes: InstancedMesh[] = [];
	private minigameDynamicInstMeshes: InstancedMesh[] = [];
	private minigameRingLowerInst: InstancedMesh | null = null;
	private minigameRingUpperInst: InstancedMesh | null = null;
	private minigameColorAttributes: Float32BufferAttribute[] = [];

	// Speedpad corridors & intersection tiles (2 global always-lit opaque meshes: straight + intersections)
	private speedpadPlacements: SpeedpadCorridor[] = [];
	private speedpadIntersections: SpeedpadIntersectionTile[] = [];
	private speedpadMat: ShaderMaterial | null = null;
	private speedpadInterMat: ShaderMaterial | null = null;

	// White neon transparent forcefield wall surrounding the Center Reactor no-trail square (±87.5m, h=6.5m)
	private reactorForcefieldMat: ShaderMaterial | null = null;
	private reactorForcefieldMesh: Mesh | null = null;
	private readonly ffVehicles: Vector4[] = [
		new Vector4(0, -100, 0, 0),
		new Vector4(0, -100, 0, 0),
		new Vector4(0, -100, 0, 0),
		new Vector4(0, -100, 0, 0)
	];
	private readonly ffVehicleColors: Vector3[] = [
		new Vector3(1, 1, 1),
		new Vector3(1, 1, 1),
		new Vector3(1, 1, 1),
		new Vector3(1, 1, 1)
	];
	private readonly ffRipples: Vector4[] = [
		new Vector4(0, 0, 0, -1),
		new Vector4(0, 0, 0, -1),
		new Vector4(0, 0, 0, -1),
		new Vector4(0, 0, 0, -1)
	];
	private readonly ffRippleColors: Vector3[] = [
		new Vector3(1, 1, 1),
		new Vector3(1, 1, 1),
		new Vector3(1, 1, 1),
		new Vector3(1, 1, 1)
	];
	private ffRippleCursor = 0;
	private readonly ffPrevVehicleState = new Map<number, { x: number; z: number; inside: boolean }>();

	// Center Power Tower, Second Tier & Animated Fusion Reactor
	private powerTowerShaderMat: ShaderMaterial | null = null;
	private powerTowerCoreMat: ShaderMaterial | null = null;
	private powerTowerMesh: Group | null = null;
	private towerOuterMesh: Mesh | null = null;
	private towerCoreMesh: Mesh | null = null;
	private towerCollarGroup: Group | null = null;
	private towerRings: { alt: number; ring: Mesh; bezel: Mesh }[] = [];
	private towerBaseMat: MeshBasicMaterial | null = null;
	private towerAccentMat: MeshBasicMaterial | null = null;
	private tierRimMat: MeshBasicMaterial | null = null;
	private secondTierGroup: Group | null = null;
	private secondTierMesh: Mesh | null = null;
	private secondTierRimMesh: Mesh | null = null;
	private reactorGroup: Group | null = null;
	private reactorYGears: Object3D[] = [];
	private reactorZGears: Object3D[] = [];
	private reactorZBaseQuats: Quaternion[] = [];
	private reactorGimbals: Object3D[] = [];
	private reactorArmHinges: Object3D[] = [];
	private reactorArmFoldedRotZ: number[] = [];
	private reactorArmTeleStages: Group[] = [];
	private reactorArmTeleRails: Object3D[] = [];
	private reactorEmissives: { mat: MeshStandardMaterial; baseColor: Color; baseIntensity: number; isCorePlasma: boolean }[] = [];
	private reactorCoreFlashTimer = 0.0;
	private switchEmissives: (MeshStandardMaterial | null)[] = [null, null, null, null];
	private switchKeys: SwitchKeyState[] = createEmptySwitchKeys();
	private vehicleKeysGroup: Group = new Group();
	private vehicleKeyVisuals: {
		armId: number;
		root: Group;
		spinner: Group;
		coneMesh: Mesh;
		spireBeamMesh: Mesh;
		ringAMesh: Mesh;
		ringBMesh: Mesh;
		bodyMat: ShaderMaterial;
		coreMat: ShaderMaterial;
		frameMat: ShaderMaterial;
		edgeMat: LineBasicMaterial;
		coneMat: ShaderMaterial;
		spireMat: ShaderMaterial;
		ringMat: ShaderMaterial;
		keyColor: Color;
		modelAttached: boolean;
		animatingOut: boolean;
		dissolveTimer: number;
		unlockAppearFrac: number;
		rotY: number;
		lastVisible: boolean;
	}[] = [];
	private switchChargeAppearFrac = 0.0;

	// Building / short-wall / power-collector regional tracking (16 building batches, 12 short wall batches, 12 collectors, 1 skybridge mesh)
	private regionBuildingBatches: RegionCityBatch[] = [];
	private regionShortWallBatches: RegionShortWallBatch[] = [];
	private shortWallCells: ShortWallCell[] = [];
	private powerCollectors: PowerCollectorVisual[] = [];
	private birthdayDecor: BirthdayDecorationsSystem | null = null;
	private readonly centerpieces = new Centerpieces();
	private greenery: Greenery | null = null;
	private viewCamera: Camera | null = null;
	private readonly useBirthdayDecor: boolean = isBirthdayEasterEggEnabled();
	private regionDropFrac: Float32Array = new Float32Array(TOTAL_GRID_SQUARES);
	private regionPowerDown: Float32Array = new Float32Array(TOTAL_GRID_SQUARES);
	private buildingFootprints: BuildingFootprint[] = [];
	private buildingVisuals: BuildingVisualEntry[] = [];
	private collapseSchedule: BuildingCollapseEntry[] = [];
	private skybridgeMesh: Mesh | null = null;
	private bridgeDepthPrepassMat: ShaderMaterial | null = null;
	private bridgeTransparentMat: ShaderMaterial | null = null;
	private skybridgeFadeUniforms: Vector4[] = [];
	private skybridgeSpecs: CitySkybridgeSpec[] = [];
	private skybridgeEntries: { b1Idx: number; b2Idx: number; fade: number }[] = [];
	private highwayMeshes: Mesh[] = [];
	private speedpadMeshes: Mesh[] = [];
	private borderWallGroups: Group[] = [];

	// Camera Line-of-Sight GPU Cutout Window (Option C + GPU Aperture + Depth Pre-Pass)
	private readonly losCutoutUniforms: LosCutoutSharedUniforms = createLosCutoutSharedUniforms();
	private buildingSliceGeoms: (BufferGeometry | null)[] = [];
	private skybridgeSliceGeoms: (BufferGeometry | null)[] = [];
	private shortWallsBySquare: ShortWallCell[][] = [];
	private shortWallSquareBounds: ({ minX: number; maxX: number; minZ: number; maxZ: number } | null)[] = [];
	private buildingCutoutPool: { depthMesh: Mesh; colorMesh: Mesh }[] = [];
	private shortWallCutoutPool: { depthMesh: Mesh; colorMesh: Mesh }[] = [];
	private skybridgeCutoutPool: { depthMesh: Mesh; colorMesh: Mesh }[] = [];
	private secondTierCutoutDepthMesh: Mesh | null = null;
	private secondTierCutoutMesh: Mesh | null = null;
	private secondTierDepthPrepassMat: ShaderMaterial | null = null;
	private secondTierTransparentMat: ShaderMaterial | null = null;
	private cutoutDummyGeom: BufferGeometry = new BufferGeometry();
	private losCutoutStrength = 0.0;
	private losCutoutAnyActive = false;
	private losCutoutSavedStrength = 0.0;
	private losCutoutSavedVisibleMeshes: Mesh[] = [];
	private readonly losCutoutShiftsZ: number[] = [];
	private readonly losCamPos = new Vector3();

	// Live Reactor, Perimeter Mini-Game & Collapse Progression State
	private reactorPhase: REACTOR_PHASE = REACTOR_PHASE.ELEVATED;
	private switchMask = 0;
	private cinematicProgress = 0.0;
	private collapseElapsedSec = 0.0;
	private minigameRound = 255;
	private minigameFlags = 0;
	private minigameRisingSquare = MINIGAME_NO_RISING_SQUARE;
	private poweredSquaresMask = ALL_SQUARES_POWERED_MASK;
	private minigameTimerSec = 0.0;
	private minigameSpires: MinigameSpireState[] = createEmptyMinigameSpires();
	private restoreSpires: RestoreSpireState[] = [];
	private worms: GridWormState[] = [];
	private wormVisuals: GridWormVisual[] = [];
	private spireRiseRings: SpireRiseRings[] = [];
	private towerVisualHeight = POWER_TOWER_HEIGHT;
	private secondTierVisualY = SECOND_TIER_HEIGHT;
	private armDeployFrac = 0.0;
	private armExtendFrac = 0.0;
	private reactorSpinPhase = 0.0;
	private reactorPowered = true;
	private reactorGlowLevel = 1.0;
	private powerDownMix = 0.0;

	public getCenterPowerTowerInfo() {
		return {
			centerGX: POWER_TOWER_CENTER_GX,
			centerGZ: POWER_TOWER_CENTER_GZ,
			worldX: 0,
			worldZ: 0,
			radius: POWER_TOWER_RADIUS_WORLD,
			diameter: POWER_TOWER_RADIUS_WORLD * 2.0,
			height: this.towerVisualHeight,
			diameterGrid: POWER_TOWER_DIAMETER_GRID
		};
	}

	public getReactorCenterWorldY(): number {
		const baseY = this.reactorGroup ? this.reactorGroup.position.y : this.towerVisualHeight;
		return Math.max(0.0, baseY) + REACTOR_HEIGHT * 0.5;
	}

	public isReactorVisualPowered(): boolean {
		return this.reactorPowered && this.reactorGlowLevel > 0.02;
	}

	public getReactorGlowIntensity(): number {
		return this.reactorGlowLevel;
	}

	public triggerReactorCoreFlash(): void {
		this.reactorCoreFlashTimer = REACTOR_CORE_FLASH_DURATION;
	}

	public triggerPowerCollectorFlash(squareIndex: number): void {
		const col = this.powerCollectors[squareIndex];
		if (col) {
			col.flashTimer = REACTOR_CORE_FLASH_DURATION;
		}
	}

	public getMinigameRound(): number {
		return this.minigameRound;
	}

	public getMinigameRisingSquareCenter(): { x: number; z: number } | null {
		if (this.minigameRisingSquare < 0 || this.minigameRisingSquare >= TOTAL_GRID_SQUARES) {
			return null;
		}
		const sq = GRID_SQUARES[this.minigameRisingSquare];
		return sq ? { x: sq.centerX, z: sq.centerZ } : null;
	}

	public getMinigameRisingBounds(): {
		centerX: number;
		centerZ: number;
		spanX: number;
		spanZ: number;
		collectorX: number;
		collectorZ: number;
	} | null {
		if (this.minigameRound < MINIGAME_ROUND_COUNT) {
			const spec = PERIMETER_MINIGAMES[this.minigameRound];
			const colSpec = spec ? POWER_COLLECTORS[spec.collectorIndex] : POWER_COLLECTORS[this.minigameRound];
			const innerSqIdx = getInnerSquareIndexForRound(this.minigameRound);
			const innerSq = GRID_SQUARES[innerSqIdx];
			if (innerSq) {
				return {
					centerX: innerSq.centerX,
					centerZ: innerSq.centerZ,
					spanX: 276.0,
					spanZ: 276.0,
					collectorX: colSpec ? colSpec.worldX : innerSq.centerX,
					collectorZ: colSpec ? colSpec.worldZ : innerSq.centerZ
				};
			}
		}
		const fallback = this.getMinigameRisingSquareCenter();
		if (!fallback) return null;
		return {
			centerX: fallback.x,
			centerZ: fallback.z,
			spanX: 276.0,
			spanZ: 276.0,
			collectorX: fallback.x,
			collectorZ: fallback.z
		};
	}

	public getWormOutroRestoreTarget(): {
		quadrantSignX: number;
		quadrantSignZ: number;
		collectorX: number;
		collectorZ: number;
	} | null {
		const roundIdx = Math.max(0, Math.min(MINIGAME_ROUND_COUNT - 1, this.minigameRound));
		const colSpec = POWER_COLLECTORS[roundIdx];
		if (!colSpec) return null;
		return {
			quadrantSignX: colSpec.worldX >= 0 ? 1 : -1,
			quadrantSignZ: colSpec.worldZ >= 0 ? 1 : -1,
			collectorX: colSpec.worldX,
			collectorZ: colSpec.worldZ
		};
	}

	public getShortWallCells(): readonly ShortWallCell[] {
		return this.shortWallCells;
	}

	public getMinigameSpireCountForPlayer(playerId: number): { collected: number; total: number } {
		if (!isMinigamePhase(this.reactorPhase) || playerId <= 0 || this.minigameRound >= MINIGAME_ROUND_COUNT) {
			return { collected: 0, total: SPIRES_PER_MINIGAME };
		}
		for (let i = 0; i < 4; i++) {
			const sp = this.minigameSpires[i];
			if (sp && sp.ownerId === playerId) {
				const collected = sp.claimed ? SPIRES_PER_MINIGAME : Math.max(0, Math.min(SPIRES_PER_MINIGAME, sp.stage ?? 0));
				return { collected, total: SPIRES_PER_MINIGAME };
			}
		}
		return { collected: 0, total: SPIRES_PER_MINIGAME };
	}

	public getActiveMinigameSpireForPlayer(playerId: number): ActiveKeyCompassInfo | null {
		if (!isMinigamePhase(this.reactorPhase) || playerId <= 0 || this.minigameRound >= MINIGAME_ROUND_COUNT) {
			return null;
		}
		const spec = PERIMETER_MINIGAMES[this.minigameRound];
		if (!spec) return null;
		for (let i = 0; i < 4; i++) {
			const sp = this.minigameSpires[i];
			const st = sp?.stage ?? 0;
			if (sp && sp.ownerId === playerId && !sp.claimed && st >= 0 && st < SPIRES_PER_MINIGAME) {
				const pt = spec.spiresByStage[st]?.[i];
				if (!pt) continue;
				return {
					armId: i,
					ownerId: sp.ownerId,
					color: sp.color,
					worldX: (pt.gx - GRID_HALF_EXTENT) * GRID_SPACING,
					worldZ: (pt.gz - GRID_HALF_EXTENT) * GRID_SPACING
				};
			}
		}
		return null;
	}

	/**
	 * Returns the live world position of an actively launching colored mini-game spire
	 * belonging strictly to `ownerId` (the local or spectated player), or `null` if that
	 * player does not have a spire currently in flight.
	 */
	public getFlyingMinigameSpirePos(ownerId: number): {
		x: number;
		y: number;
		z: number;
		progress: number;
		targetX: number;
		targetY: number;
		targetZ: number;
	} | null {
		if (!(ownerId > 0)) return null;
		let chosen: MinigameSpireVisual | null = null;
		for (let i = 0; i < this.minigameSpireInstances.length; i++) {
			const inst = this.minigameSpireInstances[i];
			const matchesOwner =
				inst.ownerId === ownerId ||
				(this.reactorPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE && inst.wormCollectedBy === ownerId);
			if (inst.animating && matchesOwner) {
				chosen = inst;
				break;
			}
		}
		if (!chosen) return null;

		const u = Math.min(1.0, Math.max(0.0, chosen.arcElapsed / SPIRE_ARC_DURATION));
		const targetY = POWER_COLLECTOR_IMPACT_Y;
		const horizU = MathUtils.smoothstep(u, 0.06, 1.0);
		const wx = MathUtils.lerp(chosen.arcStartX, chosen.arcTargetX, horizU);
		const wz = MathUtils.lerp(chosen.arcStartZ, chosen.arcTargetZ, horizU);
		const distXZ = Math.hypot(chosen.arcTargetX - chosen.arcStartX, chosen.arcTargetZ - chosen.arcStartZ);
		const arcApexAdd = Math.min(125.0, 42.0 + distXZ * 0.16);
		const arcScale = 1.0 - 0.82 * MathUtils.smoothstep(u, 0.72, 1.0);
		const baseY =
			MathUtils.lerp(chosen.arcStartY, targetY - PICKUP_HEIGHT * 0.5 * arcScale, MathUtils.smoothstep(u, 0.0, 1.0)) +
			Math.sin(u * Math.PI) * arcApexAdd;
		return {
			x: wx,
			y: baseY + PICKUP_HEIGHT * 0.5 * arcScale,
			z: wz,
			progress: u,
			targetX: chosen.arcTargetX,
			targetY,
			targetZ: chosen.arcTargetZ
		};
	}

	public syncRestoreSpires(spires: readonly RestoreSpireState[]): void {
		this.restoreSpires = spires.map((s) => ({ ...s }));
	}

	public getWormStats(): { collected: number; total: number; activeSpireCount: number; activeWormCount: number } {
		let collected = 0;
		let activeSpireCount = 0;
		let activeWormCount = 0;
		for (let i = 0; i < this.worms.length; i++) {
			const st = this.worms[i].state;
			if (st === 'collected') collected++;
			else if (st === 'spire') activeSpireCount++;
			else activeWormCount++;
		}
		return { collected, total: this.worms.length, activeSpireCount, activeWormCount };
	}

	/** True while any worm still falls or crawls, or any white spire is still inside a creature. */
	public hasUncaughtWorms(): boolean {
		return this.worms.some((w) => w.state === 'falling' || w.state === 'active' || w.state === 'held');
	}

	public syncWorms(
		incomingWorms: readonly GridWormState[],
		reason?: 'spawn' | 'step' | 'land' | 'lasso' | 'spire' | 'collect',
		eventIds?: readonly number[],
		immediate = false
	): void {
		const prevById = new Map<number, GridWormState>();
		for (let i = 0; i < this.worms.length; i++) {
			prevById.set(this.worms[i].id, this.worms[i]);
		}

		const next: GridWormState[] = [];
		for (let i = 0; i < incomingWorms.length; i++) {
			const src = incomingWorms[i];
			const prev = prevById.get(src.id);
			const copy: GridWormState = { ...src };
			// Preserve smooth client animation timers when state & stepCount haven't changed
			if (!immediate && prev && prev.state === copy.state) {
				if (copy.state === 'falling') {
					copy.fallElapsedSec = Math.max(copy.fallElapsedSec, prev.fallElapsedSec);
				} else if (copy.state === 'active' && prev.stepCount === copy.stepCount) {
					copy.stepAnimElapsedSec = Math.max(copy.stepAnimElapsedSec, prev.stepAnimElapsedSec);
				} else if (copy.state === 'transforming') {
					copy.transformElapsedSec = Math.max(copy.transformElapsedSec, prev.transformElapsedSec);
				}
			}
			next.push(copy);
		}
		this.worms = next;

		// Trigger 3D spatialized audio feedback on lasso transform & sky-drop landing
		if (!immediate && eventIds && eventIds.length > 0) {
			for (let k = 0; k < eventIds.length; k++) {
				const wid = eventIds[k];
				const w = this.worms.find((entry) => entry.id === wid);
				if (!w) continue;
				_spireAudioPos.x = gridToWorld(w.gx);
				_spireAudioPos.y = 1.5;
				_spireAudioPos.z = gridToWorld(w.gz);
				if (reason === 'lasso') {
					soundFX.playWormTransform(_spireAudioPos);
				} else if (reason === 'land') {
					soundFX.playWormLand(_spireAudioPos);
				}
			}
		}

		if (this.reactorPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE) {
			this.syncWormSpirePool(immediate);
		}
	}

	private syncWormSpirePool(immediate = false): void {
		let colorAttrDirty = false;
		const byId = new Array<GridWormState | undefined>(MAX_ROUND_SPIRES);
		for (let i = 0; i < this.worms.length; i++) {
			const w = this.worms[i];
			if (w.id >= 0 && w.id < MAX_ROUND_SPIRES) {
				byId[w.id] = w;
			}
		}
		const whiteHex = 0xffffff;
		for (let i = 0; i < this.minigameSpireInstances.length; i++) {
			const vis = this.minigameSpireInstances[i];
			vis.midRaceRising = false;
			vis.riseElapsed = MINIGAME_SPIRE_RISE_DURATION;
			const w = byId[i];
			if (immediate) {
				if (vis.animating) {
					soundFX.cancelSpireFlight(vis.flightSoundId);
				}
				vis.animating = false;
				vis.arcElapsed = 0.0;
				vis.wormCollectedBy = 0;
			}
			// A worm stands up to become its spire; one left by a creature grows out of the floor instead
			const isRising = w !== undefined && w.state === 'transforming' && w.round !== 0;
			if (w && (w.state === 'spire' || w.state === 'collected' || isRising)) {
				if (isRising) {
					vis.midRaceRising = true;
					vis.riseElapsed = (w.transformElapsedSec / WORM_TRANSFORM_DURATION_SEC) * MINIGAME_SPIRE_RISE_DURATION;
				}
				const wx = gridToWorld(w.gx);
				const wz = gridToWorld(w.gz);
				const colSpec = POWER_COLLECTORS[w.round] ?? POWER_COLLECTORS[this.minigameRound];
				const wasUnclaimedSpire = vis.ownerId === 100 + w.id && !vis.claimed && !vis.targetReactorCore;
				const nowCollected = w.state === 'collected';

				vis.worldX = wx;
				vis.worldZ = wz;
				vis.targetReactorCore = false;
				vis.targetCollectorSquare = colSpec ? colSpec.index : 0;
				vis.arcTargetX = colSpec ? colSpec.worldX : 0.0;
				vis.arcTargetZ = colSpec ? colSpec.worldZ : 0.0;

				if (vis.colorHex !== whiteHex || immediate) {
					vis.colorHex = whiteHex;
					_pickupColor.setHex(whiteHex);
					for (let a = 0; a < this.minigameColorAttributes.length; a++) {
						const arr = this.minigameColorAttributes[a].array as Float32Array;
						arr[i * 3 + 0] = _pickupColor.r;
						arr[i * 3 + 1] = _pickupColor.g;
						arr[i * 3 + 2] = _pickupColor.b;
					}
					colorAttrDirty = true;
				}

				if (wasUnclaimedSpire && nowCollected && !immediate && !vis.animating) {
					vis.animating = true;
					vis.wormCollectedBy = w.collectedBy ?? 0;
					vis.arcElapsed = 0.0;
					vis.arcStartX = wx;
					vis.arcStartY = 0.0;
					vis.arcStartZ = wz;
					vis.visible = true;
					vis.flightSoundId = 3000 + this.minigameRound * MAX_ROUND_SPIRES + i;
					_spireAudioPos.x = wx;
					_spireAudioPos.y = PICKUP_HEIGHT * 0.5;
					_spireAudioPos.z = wz;
					soundFX.startSpireFlight(vis.flightSoundId, _spireAudioPos);
				}

				vis.ownerId = 100 + w.id;
				vis.claimed = nowCollected;
			} else if (!vis.animating) {
				vis.ownerId = 0;
				vis.wormCollectedBy = 0;
				vis.claimed = false;
			}
		}
		if (colorAttrDirty) {
			for (let a = 0; a < this.minigameColorAttributes.length; a++) {
				this.minigameColorAttributes[a].needsUpdate = true;
			}
		}
	}

	public getRestoreSpireCountForPlayer(playerId: number): { collected: number; total: number } {
		if (playerId <= 0) return { collected: 0, total: 4 };
		for (let i = 0; i < this.switchKeys.length; i++) {
			const k = this.switchKeys[i];
			if (k.ownerId === playerId) {
				return { collected: countBits4(k.spiresMask), total: 4 };
			}
		}
		return { collected: 0, total: 4 };
	}

	public syncProgressionState(
		phase: REACTOR_PHASE,
		switchMask: number,
		cinematicProgress: number,
		collapseElapsedSec: number,
		immediate = false,
		switchKeys?: readonly SwitchKeyState[],
		minigameRound?: number,
		minigameFlags?: number,
		poweredSquaresMask?: number,
		minigameTimerSec?: number,
		minigameSpires?: readonly MinigameSpireState[],
		restoreSpires?: readonly RestoreSpireState[],
		worms?: readonly GridWormState[]
	): void {
		const prevPhase = this.reactorPhase;
		const prevSwitchMask = this.switchMask;
		const prevMinigameRound = this.minigameRound;
		this.reactorPhase = phase;
		this.switchMask = switchMask & 0x0f;
		this.cinematicProgress = Math.max(0.0, Math.min(1.0, cinematicProgress));
		this.collapseElapsedSec = Math.max(0.0, collapseElapsedSec);

		if (restoreSpires) {
			this.restoreSpires = restoreSpires.map((s) => ({ ...s }));
		} else if (
			phase !== REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC &&
			phase !== REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE &&
			phase !== REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC
		) {
			this.restoreSpires.length = 0;
		}

		if (typeof minigameRound === 'number') {
			this.minigameRound = minigameRound;
		} else if (!isMinigamePhase(phase) && !isWormPhase(phase)) {
			this.minigameRound = 255;
		}

		if (worms) {
			this.syncWorms(worms, undefined, undefined, immediate || prevPhase !== phase);
		} else if (!isWormPhase(phase) && this.worms.length > 0) {
			this.worms.length = 0;
			if (this.wormsGroup) this.wormsGroup.visible = false;
		}
		if (typeof minigameFlags === 'number') {
			this.minigameFlags = minigameFlags;
			this.minigameRisingSquare = decodeMinigameRisingSquare(minigameFlags);
		} else if (phase !== REACTOR_PHASE.MINIGAME_OUTRO_POWERUP && phase !== REACTOR_PHASE.RESTORING_CITY) {
			this.minigameFlags = 0;
			this.minigameRisingSquare = MINIGAME_NO_RISING_SQUARE;
		}
		if (typeof poweredSquaresMask === 'number') {
			this.poweredSquaresMask = poweredSquaresMask & ALL_SQUARES_POWERED_MASK;
		} else if (
			phase === REACTOR_PHASE.ELEVATED ||
			phase === REACTOR_PHASE.RESTORING_CITY ||
			phase === REACTOR_PHASE.SESSION_SUMMARY
		) {
			this.poweredSquaresMask = ALL_SQUARES_POWERED_MASK;
		}
		if (typeof minigameTimerSec === 'number') {
			this.minigameTimerSec = Math.max(0.0, minigameTimerSec);
		}

		// Sync switchKeys FIRST so `spiresMask` is fresh for restore center spires below
		const canAnimateDissolve =
			!immediate &&
			(isSwitchPhase(prevPhase) ||
				phase === REACTOR_PHASE.CINEMATIC_SHUTDOWN ||
				phase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC);

		for (let i = 0; i < 4; i++) {
			const incoming = switchKeys && i < switchKeys.length ? switchKeys[i] : undefined;
			const prev = this.switchKeys[i];
			const prevOwner = prev.ownerId;
			const prevCollected = prev.collected;

			if (incoming) {
				prev.ownerId = incoming.ownerId;
				prev.color = incoming.color;
				prev.collected = incoming.collected;
				prev.spiresMask = typeof incoming.spiresMask === 'number' ? (incoming.spiresMask & ALL_RESTORE_SPIRES_MASK) : 0;
			} else {
				const bit = 1 << i;
				prev.collected = (this.switchMask & bit) !== 0;
				prev.ownerId = prev.ownerId > 0 ? prev.ownerId : 0;
				if (!prev.ownerId && !isSwitchPhase(phase)) {
					prev.collected = (prevSwitchMask & bit) !== 0;
					prev.spiresMask = 0;
				}
			}

			const kv = this.vehicleKeyVisuals[i];
			if (!kv) continue;

			const wasUncollectedActive = prevOwner > 0 && !prevCollected;
			const nowCollectedSameOwner = prev.ownerId === prevOwner && prev.collected;
			if (
				immediate ||
				phase === REACTOR_PHASE.ELEVATED ||
				phase === REACTOR_PHASE.RESTORING_CITY ||
				phase === REACTOR_PHASE.SESSION_SUMMARY ||
				phase === REACTOR_PHASE.CINEMATIC_LOWERING ||
				phase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC ||
				prev.ownerId === 0
			) {
				kv.animatingOut = false;
				kv.dissolveTimer = 0.0;
				kv.unlockAppearFrac =
					immediate && phase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE && isRestoreKeyUnlocked(prev) ? 1.0 : 0.0;
			} else if (wasUncollectedActive && nowCollectedSameOwner && canAnimateDissolve) {
				kv.animatingOut = true;
				kv.dissolveTimer = 0.0;
			}
		}

		// Sync colored spires pool (slots 0..11 = 4 players x 3 stages for perimeter mini-games; slots 0..15 for restore center spires)
		const inRestoreSpireWindow =
			phase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC ||
			phase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE ||
			phase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC;
		const roundChanged = this.minigameRound !== prevMinigameRound;
		const activeSpec = this.minigameRound < MINIGAME_ROUND_COUNT ? PERIMETER_MINIGAMES[this.minigameRound] : null;
		const canAnimateMinigameLaunch =
			!immediate &&
			!roundChanged &&
			(prevPhase === REACTOR_PHASE.MINIGAME_ACTIVE ||
				phase === REACTOR_PHASE.MINIGAME_ACTIVE ||
				phase === REACTOR_PHASE.MINIGAME_OUTRO_POWERUP);
		const canAnimateRestoreLaunch =
			!immediate &&
			(prevPhase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE ||
				phase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE ||
				phase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC);

		let colorAttrDirty = false;
		if (isWormPhase(phase)) {
			for (let i = 0; i < 4; i++) {
				this.minigameSpires[i].ownerId = 0;
				this.minigameSpires[i].color = 0;
				this.minigameSpires[i].claimed = false;
				this.minigameSpires[i].stage = 0;
			}
			this.syncWormSpirePool(immediate || prevPhase !== phase);
		} else if (inRestoreSpireWindow) {
			for (let i = 0; i < 4; i++) {
				this.minigameSpires[i].ownerId = 0;
				this.minigameSpires[i].color = 0;
				this.minigameSpires[i].claimed = false;
				this.minigameSpires[i].stage = 0;
			}
			const bySlot = new Array<RestoreSpireState | undefined>(MAX_RESTORE_SPIRES);
			for (let j = 0; j < this.restoreSpires.length; j++) {
				const rs = this.restoreSpires[j];
				if (rs.id >= 0 && rs.id < MAX_RESTORE_SPIRES) {
					bySlot[rs.id] = rs;
				}
			}
			const enteredRestoreCinematic =
				phase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC && prevPhase !== REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC;
			for (let i = 0; i < this.minigameSpireInstances.length; i++) {
				const vis = this.minigameSpireInstances[i];
				vis.midRaceRising = false;
				vis.riseElapsed = MINIGAME_SPIRE_RISE_DURATION;
				const rs = bySlot[i];
				if (immediate || enteredRestoreCinematic) {
					if (vis.animating) {
						soundFX.cancelSpireFlight(vis.flightSoundId);
					}
					vis.animating = false;
					vis.arcElapsed = 0.0;
				}
				if (rs && rs.ownerId > 0) {
					const sk = this.switchKeys[rs.armId];
					const maskCollected =
						sk && sk.ownerId === rs.ownerId && ((sk.spiresMask & (1 << rs.quadrant)) !== 0);
					const nowClaimed = rs.collected || Boolean(maskCollected);
					rs.collected = nowClaimed;
					const colorHex = (sk && sk.ownerId === rs.ownerId && sk.color > 0 ? sk.color : rs.color) || 0x00ffff;
					rs.color = colorHex;

					const wasUnclaimed = vis.ownerId === rs.ownerId && !vis.claimed && vis.targetReactorCore;
					vis.worldX = rs.worldX;
					vis.worldZ = rs.worldZ;
					vis.targetReactorCore = true;
					vis.targetCollectorSquare = -1;
					vis.arcTargetX = 0.0;
					vis.arcTargetZ = 0.0;

					if (vis.colorHex !== colorHex || immediate || enteredRestoreCinematic) {
						vis.colorHex = colorHex;
						_pickupColor.setHex(colorHex);
						for (let a = 0; a < this.minigameColorAttributes.length; a++) {
							const arr = this.minigameColorAttributes[a].array as Float32Array;
							arr[i * 3 + 0] = _pickupColor.r;
							arr[i * 3 + 1] = _pickupColor.g;
							arr[i * 3 + 2] = _pickupColor.b;
						}
						colorAttrDirty = true;
					}

					if (wasUnclaimed && nowClaimed && canAnimateRestoreLaunch && !vis.animating) {
						vis.animating = true;
						vis.arcElapsed = 0.0;
						vis.arcStartX = vis.worldX;
						vis.arcStartY = Math.max(0.0, vis.baseOffsetY);
						vis.arcStartZ = vis.worldZ;
						vis.visible = true;
						vis.flightSoundId = 2000 + i;
						_spireAudioPos.x = vis.arcStartX;
						_spireAudioPos.y = vis.arcStartY + PICKUP_HEIGHT * 0.5;
						_spireAudioPos.z = vis.arcStartZ;
						soundFX.startSpireFlight(vis.flightSoundId, _spireAudioPos);
					}

					vis.ownerId = rs.ownerId;
					vis.claimed = nowClaimed;
				} else {
					vis.ownerId = 0;
					vis.claimed = false;
				}
			}
		} else {
			const activeMinigamePoolCount = 4 * SPIRES_PER_MINIGAME; // 12 instances (4 slots x 3 stages)
			for (let slot = 0; slot < 4; slot++) {
				const incoming = minigameSpires && slot < minigameSpires.length ? minigameSpires[slot] : undefined;
				const prev = this.minigameSpires[slot];
				const prevOwner = prev.ownerId;
				const prevClaimed = prev.claimed;
				const prevStage = prev.stage ?? 0;

				if (incoming) {
					prev.ownerId = incoming.ownerId;
					prev.color = incoming.color;
					prev.claimed = incoming.claimed;
					prev.stage = typeof incoming.stage === 'number' ? incoming.stage : (incoming.claimed ? SPIRES_PER_MINIGAME : 0);
				} else if (!isMinigamePhase(phase)) {
					prev.ownerId = 0;
					prev.color = 0;
					prev.claimed = false;
					prev.stage = 0;
				}

				const colorHex = prev.color || 0x00ffff;
				for (let st = 0; st < SPIRES_PER_MINIGAME; st++) {
					const instIdx = slot * SPIRES_PER_MINIGAME + st;
					const vis = this.minigameSpireInstances[instIdx];
					if (!vis) continue;

					if (immediate || roundChanged) {
						if (vis.animating) {
							soundFX.cancelSpireFlight(vis.flightSoundId);
						}
						vis.animating = false;
						vis.arcElapsed = 0.0;
						vis.midRaceRising = false;
						vis.riseElapsed = MINIGAME_SPIRE_RISE_DURATION;
					}

					vis.targetReactorCore = false;
					const spPos = activeSpec ? activeSpec.spiresByStage[st]?.[slot] : undefined;
					if (activeSpec && spPos) {
						const colSpec = POWER_COLLECTORS[activeSpec.collectorIndex];
						vis.worldX = (spPos.gx - GRID_HALF_EXTENT) * GRID_SPACING;
						vis.worldZ = (spPos.gz - GRID_HALF_EXTENT) * GRID_SPACING;
						vis.targetCollectorSquare = activeSpec.collectorIndex;
						vis.arcTargetX = colSpec ? colSpec.worldX : 0.0;
						vis.arcTargetZ = colSpec ? colSpec.worldZ : 0.0;
					}

					if (vis.colorHex !== colorHex || immediate || roundChanged) {
						vis.colorHex = colorHex;
						_pickupColor.setHex(colorHex);
						for (let a = 0; a < this.minigameColorAttributes.length; a++) {
							const arr = this.minigameColorAttributes[a].array as Float32Array;
							arr[instIdx * 3 + 0] = _pickupColor.r;
							arr[instIdx * 3 + 1] = _pickupColor.g;
							arr[instIdx * 3 + 2] = _pickupColor.b;
						}
						colorAttrDirty = true;
					}

					const wasActive = prevOwner > 0 && !prevClaimed && prevStage === st;
					const nowCollected = prev.ownerId > 0 && (prev.claimed || prev.stage > st);
					const nowActive = prev.ownerId > 0 && !prev.claimed && prev.stage === st;

					if (wasActive && nowCollected && canAnimateMinigameLaunch && activeSpec && !vis.animating) {
						vis.animating = true;
						vis.arcElapsed = 0.0;
						vis.midRaceRising = false;
						vis.arcStartX = vis.worldX;
						vis.arcStartY = Math.max(0.0, vis.baseOffsetY);
						vis.arcStartZ = vis.worldZ;
						vis.visible = true;
						vis.flightSoundId = 1000 + this.minigameRound * activeMinigamePoolCount + instIdx;
						_spireAudioPos.x = vis.arcStartX;
						_spireAudioPos.y = vis.arcStartY + PICKUP_HEIGHT * 0.5;
						_spireAudioPos.z = vis.arcStartZ;
						soundFX.startSpireFlight(vis.flightSoundId, _spireAudioPos);
					}

					// When advancing to Stage 1 or 2 mid-race, smoothly raise the next spire out of the floor with no cinematic
					if (
						!wasActive &&
						nowActive &&
						st > 0 &&
						!immediate &&
						!roundChanged &&
						phase === REACTOR_PHASE.MINIGAME_ACTIVE
					) {
						vis.midRaceRising = true;
						vis.riseElapsed = 0.0;
						vis.baseOffsetY = -(PICKUP_HEIGHT + 0.5);
					} else if (!nowActive) {
						vis.midRaceRising = false;
					}

					vis.ownerId = nowActive || nowCollected || vis.animating ? prev.ownerId : 0;
					vis.claimed = !nowActive;
				}
			}
			for (let i = activeMinigamePoolCount; i < this.minigameSpireInstances.length; i++) {
				const vis = this.minigameSpireInstances[i];
				if (immediate || roundChanged) {
					if (vis.animating) soundFX.cancelSpireFlight(vis.flightSoundId);
					vis.animating = false;
					vis.arcElapsed = 0.0;
				}
				vis.midRaceRising = false;
				vis.ownerId = 0;
				vis.claimed = false;
			}
		}
		if (colorAttrDirty) {
			for (let a = 0; a < this.minigameColorAttributes.length; a++) {
				this.minigameColorAttributes[a].needsUpdate = true;
			}
		}

		if (immediate) {
			this.reactorCoreFlashTimer = 0.0;
			const magCollected = this.getMagneticStats().pickedUp;
			if (
				phase === REACTOR_PHASE.ELEVATED ||
				phase === REACTOR_PHASE.RESTORING_CITY ||
				phase === REACTOR_PHASE.SESSION_SUMMARY
			) {
				this.towerVisualHeight =
					phase === REACTOR_PHASE.ELEVATED
						? computeTowerHeightForCharges(magCollected, DEFAULT_OBSTACLE_COUNT)
						: POWER_TOWER_HEIGHT;
				this.secondTierVisualY = SECOND_TIER_HEIGHT;
				this.armDeployFrac = 0.0;
				this.armExtendFrac = 0.0;
				this.switchChargeAppearFrac = 0.0;
				this.reactorPowered = true;
				this.reactorGlowLevel = 1.0;
				this.powerDownMix = computeCityPowerDownMix(phase, this.cinematicProgress, this.collapseElapsedSec);
			} else if (phase === REACTOR_PHASE.CINEMATIC_LOWERING) {
				this.towerVisualHeight = computeTowerHeightForCharges(magCollected, DEFAULT_OBSTACLE_COUNT);
				this.armExtendFrac = 0.0;
				this.reactorPowered = true;
				this.reactorGlowLevel = 1.0;
				this.powerDownMix = 0.0;
			} else if (phase === REACTOR_PHASE.SWITCHES_ACTIVE) {
				this.towerVisualHeight = 0.0;
				this.secondTierVisualY = 0.0;
				this.armDeployFrac = 1.0;
				this.armExtendFrac = 0.0;
				this.switchChargeAppearFrac = 1.0;
				this.reactorPowered = true;
				this.reactorGlowLevel = 1.0;
				this.powerDownMix = 0.0;
			} else if (phase === REACTOR_PHASE.CINEMATIC_SHUTDOWN) {
				this.towerVisualHeight = 0.0;
				this.secondTierVisualY = 0.0;
				this.armDeployFrac = 1.0;
				this.armExtendFrac = 0.0;
				this.switchChargeAppearFrac = 0.0;
				this.powerDownMix = computeCityPowerDownMix(phase, this.cinematicProgress, this.collapseElapsedSec);
			} else if (phase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE) {
				this.towerVisualHeight = 0.0;
				this.secondTierVisualY = 0.0;
				this.armDeployFrac = 1.0;
				this.armExtendFrac = 1.0;
				this.switchChargeAppearFrac = 1.0;
				this.reactorPowered = false;
				this.reactorGlowLevel = 0.0;
				this.powerDownMix = 1.0;
			} else {
				this.towerVisualHeight = 0.0;
				this.secondTierVisualY = 0.0;
				this.armDeployFrac = 1.0;
				this.armExtendFrac = phase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC ? 1.0 : 0.0;
				this.switchChargeAppearFrac = 0.0;
				this.reactorPowered = false;
				this.reactorGlowLevel = 0.0;
				this.powerDownMix = computeCityPowerDownMix(phase, this.cinematicProgress, this.collapseElapsedSec);
			}
			this.padSinkFrac = computeChargePadSinkFrac(phase, this.cinematicProgress, this.collapseElapsedSec);
			this.applyReactorAndCollapseVisuals(0.0, true);
			this.updateObstaclePickupMatrices(0.0);
		}
	}

	public getObstaclePlacements(): ObstaclePlacement[] {
		return this.obstaclePlacements;
	}

	public getPickupPlacements(): PickupPlacement[] {
		return this.pickupPlacements;
	}

	private isChargeSpawnedForPhase(phase: REACTOR_PHASE, cinematicProgress: number): boolean {
		return areChargesSpawnedForState(phase, cinematicProgress);
	}

	public getSpawnedMagneticCount(): number {
		let count = 0;
		for (let i = 0; i < this.obstaclePickupInstances.length; i++) {
			if (this.obstaclePickupInstances[i].spawned) count++;
		}
		return count;
	}

	public getSpireStats(): { pickedUp: number; total: number } {
		let total = 0;
		let pickedUp = 0;
		for (let i = 0; i < this.pickupInstances.length; i++) {
			const inst = this.pickupInstances[i];
			if (!inst.spawned) continue;
			total++;
			if (inst.collected) {
				pickedUp++;
			}
		}
		return { pickedUp, total };
	}

	public getMagneticStats(): { pickedUp: number; total: number } {
		const total = this.obstaclePickupInstances.length;
		let pickedUp = 0;
		for (let i = 0; i < this.obstaclePickupInstances.length; i++) {
			if (this.obstaclePickupInstances[i].collected) {
				pickedUp++;
			}
		}
		return { pickedUp, total };
	}

	public getActivePickupPlacements(
		viewPlayerId = 0
	): (PickupPlacement & { isSpire: boolean; color?: number; isPrey?: boolean; hint?: string })[] {
		const active: ReturnType<NeonCity['getActivePickupPlacements']> = [];
		if (this.reactorPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE) {
			for (let i = 0; i < this.worms.length; i++) {
				const w = this.worms[i];
				if (w.state === 'collected' || w.state === 'held') continue;
				// The spire left by a creature is worth heading for as soon as it starts to rise
				const isSpire = w.state === 'spire' || w.round !== 0;
				active.push({
					id: (isSpire ? 60000 : 60100) + w.id,
					gx: w.gx,
					gz: w.gz,
					worldX: gridToWorld(w.gx),
					worldZ: gridToWorld(w.gz),
					isSpire: true,
					color: isSpire ? 0xffffff : 0xff7a18,
					isPrey: !isSpire,
					hint: isSpire ? 'COLLECT WHITE SPIRES' : 'LASSO WORMS WITH CLOSED TRAILS'
				});
			}
		} else if (this.reactorPhase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE && viewPlayerId > 0) {
			for (let i = 0; i < this.restoreSpires.length; i++) {
				const rs = this.restoreSpires[i];
				if (rs.ownerId === viewPlayerId && !rs.collected) {
					active.push({
						id: 50000 + rs.id,
						gx: rs.gx,
						gz: rs.gz,
						worldX: rs.worldX,
						worldZ: rs.worldZ,
						isSpire: true,
						color: rs.color
					});
				}
			}
		}
		for (let i = 0; i < this.obstaclePickupInstances.length; i++) {
			const inst = this.obstaclePickupInstances[i];
			if (inst.spawned && !inst.collected) {
				active.push({
					id: 100000 + inst.index,
					gx: inst.obstacle.gx,
					gz: inst.obstacle.gz,
					worldX: inst.obstacle.worldX,
					worldZ: inst.obstacle.worldZ,
					isSpire: false
				});
			}
		}
		return active;
	}

	public getActiveKeyForPlayer(playerId: number): ActiveKeyCompassInfo | null {
		if (!isSwitchPhase(this.reactorPhase) || playerId <= 0) {
			return null;
		}
		const isRestore = this.reactorPhase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE;
		const placements = getSwitchPlacementsForPhase(this.reactorPhase);
		for (let i = 0; i < this.switchKeys.length; i++) {
			const k = this.switchKeys[i];
			if (k.ownerId === playerId && !k.collected) {
				if (isRestore && !isRestoreKeyUnlocked(k)) continue;
				const sw = placements[i];
				if (!sw) continue;
				return {
					armId: k.armId,
					ownerId: k.ownerId,
					color: k.color,
					worldX: sw.worldX,
					worldZ: sw.worldZ
				};
			}
		}
		return null;
	}

	public getActiveSwitchPlacements(): SwitchPlacement[] {
		if (!isSwitchPhase(this.reactorPhase)) {
			return [];
		}
		const placements = getSwitchPlacementsForPhase(this.reactorPhase);
		const active: SwitchPlacement[] = [];
		for (let i = 0; i < placements.length; i++) {
			const k = this.switchKeys[i];
			if (k && k.ownerId > 0 && !k.collected) {
				active.push(placements[i]);
			}
		}
		return active;
	}

	private setPickupStaticMatrix(idx: number, worldX: number, y: number, worldZ: number, visible: boolean, scale = 1.0): void {
		if (!visible) {
			for (let m = 0; m < this.pickupStaticInstMeshes.length; m++) {
				this.pickupStaticInstMeshes[m].setMatrixAt(idx, _pickupZeroMat);
			}
			for (let m = 0; m < this.pickupDynamicInstMeshes.length; m++) {
				this.pickupDynamicInstMeshes[m].setMatrixAt(idx, _pickupZeroMat);
			}
			return;
		}
		_pickupPos.set(worldX, y, worldZ);
		_pickupQuat.identity();
		_pickupScale.set(scale, scale, scale);
		_pickupMat.compose(_pickupPos, _pickupQuat, _pickupScale);
		for (let m = 0; m < this.pickupStaticInstMeshes.length; m++) {
			this.pickupStaticInstMeshes[m].setMatrixAt(idx, _pickupMat);
		}
	}

	private applyPickupCollectedState(i: number, isNowCollected: boolean, animateNew: boolean): number {
		const inst = this.pickupInstances[i];
		let flags = inst.collected !== isNowCollected ? 1 : 0;

		if (!animateNew) {
			const prevVis = inst.visible;
			const prevArc = inst.arcElapsed;
			if (inst.animating) {
				soundFX.cancelSpireFlight(i);
			}
			inst.collected = isNowCollected;
			inst.animating = false;
			inst.arcElapsed = 0.0;
			inst.visible = false;
			if (prevVis !== inst.visible || prevArc !== 0.0) {
				this.setPickupStaticMatrix(
					i,
					inst.placement.worldX,
					inst.baseOffsetY,
					inst.placement.worldZ,
					inst.visible
				);
				flags |= 2;
				if (!inst.visible) flags |= 4;
			}
		} else {
			if (!inst.collected && isNowCollected) {
				inst.collected = true;
				if (inst.spawned) {
					inst.animating = true;
					inst.arcElapsed = 0.0;
					inst.arcStartX = inst.placement.worldX;
					inst.arcStartY = Math.max(0.0, inst.baseOffsetY);
					inst.arcStartZ = inst.placement.worldZ;
					inst.visible = true;
					_spireAudioPos.x = inst.arcStartX;
					_spireAudioPos.y = inst.arcStartY + PICKUP_HEIGHT * 0.5;
					_spireAudioPos.z = inst.arcStartZ;
					soundFX.startSpireFlight(i, _spireAudioPos);
				} else {
					inst.animating = false;
					inst.visible = false;
					this.setPickupStaticMatrix(i, inst.placement.worldX, inst.baseOffsetY, inst.placement.worldZ, false);
					flags |= 2 | 4;
				}
			} else if (inst.collected && !isNowCollected) {
				if (inst.animating) {
					soundFX.cancelSpireFlight(i);
				}
				inst.collected = false;
				inst.animating = false;
				inst.arcElapsed = 0.0;
				inst.visible = false;
				this.setPickupStaticMatrix(
					i,
					inst.placement.worldX,
					inst.baseOffsetY,
					inst.placement.worldZ,
					inst.visible
				);
				flags |= 2 | 4;
			}
		}
		return flags;
	}

	private flushPickupMatrixUpdates(flags: number): void {
		if ((flags & 2) !== 0) {
			for (let m = 0; m < this.pickupStaticInstMeshes.length; m++) {
				this.pickupStaticInstMeshes[m].instanceMatrix.needsUpdate = true;
			}
		}
		if ((flags & 4) !== 0) {
			for (let m = 0; m < this.pickupDynamicInstMeshes.length; m++) {
				this.pickupDynamicInstMeshes[m].instanceMatrix.needsUpdate = true;
			}
		}
	}

	public syncCollectedPickups(collectedIds: number[], animateNew = false): void {
		const collectedSet = new Set<number>(collectedIds);
		let flags = 0;

		for (let i = 0; i < this.pickupInstances.length; i++) {
			const inst = this.pickupInstances[i];
			flags |= this.applyPickupCollectedState(i, collectedSet.has(inst.placement.id), animateNew);
		}

		this.flushPickupMatrixUpdates(flags);
	}

	public syncCollectedPickupsFromBitmask(view: DataView, byteOffset: number, byteLength: number, animateNew = false): boolean {
		let flags = 0;
		for (let i = 0; i < this.pickupInstances.length; i++) {
			const id = this.pickupInstances[i].placement.id;
			const byteIdx = id >> 3;
			const isNowCollected = byteIdx < byteLength && ((view.getUint8(byteOffset + byteIdx) & (1 << (id & 7))) !== 0);
			flags |= this.applyPickupCollectedState(i, isNowCollected, animateNew);
		}
		this.flushPickupMatrixUpdates(flags);
		return (flags & 1) !== 0;
	}

	/**
	 * Creates an independent Segmented Cyber-Antenna Spire Group (~22 units tall) with HDR top beacon
	 * for direct scene-graph attachment (e.g. inside Intro's introGroup).
	 */
	public createPickupSpire(worldX: number, worldZ: number, phaseOffset = 0.0): PickupSpireObject {
		const group = new Group();
		group.position.set(worldX, 0.0, worldZ);

		if (
			!this.pickupGeoms ||
			!this.pickupPylonShaderMat ||
			!this.pickupBeamShaderMat ||
			!this.pickupJewelShaderMat ||
			!this.pickupRingShaderMat
		) {
			return {
				group,
				update: () => {},
				dispose: () => {
					group.removeFromParent();
					group.clear();
				}
			};
		}

		const g = this.pickupGeoms;
		const pylonMesh = new Mesh(g.pylon, this.pickupPylonShaderMat);
		pylonMesh.renderOrder = 4;
		group.add(pylonMesh);

		const conduitMesh = new Mesh(g.conduit, this.pickupBeamShaderMat);
		conduitMesh.renderOrder = 4;
		group.add(conduitMesh);

		const beaconMesh = new Mesh(g.beacon, this.pickupJewelShaderMat);
		beaconMesh.renderOrder = 4;
		group.add(beaconMesh);

		const ringLowerMesh = new Mesh(g.ringLower, this.pickupRingShaderMat);
		ringLowerMesh.renderOrder = 4;
		group.add(ringLowerMesh);

		const ringUpperMesh = new Mesh(g.ringUpper, this.pickupRingShaderMat);
		ringUpperMesh.renderOrder = 4;
		group.add(ringUpperMesh);

		let ringRotY = 0.0;

		const update = (dt: number): void => {
			ringRotY += dt * 2.2;
			ringLowerMesh.position.set(0, 9.12, 0);
			ringLowerMesh.rotation.set(0, ringRotY, 0);
			ringUpperMesh.position.set(0, 12.48, 0);
			ringUpperMesh.rotation.set(0, ringRotY, 0);
		};

		const dispose = (): void => {
			group.removeFromParent();
			group.clear();
		};

		return { group, update, dispose };
	}

	private applyObstaclePickupCollectedState(i: number, isNowCollected: boolean, animateNew: boolean): number {
		const inst = this.obstaclePickupInstances[i];
		let flags = 0;

		if (isNowCollected) {
			if (!inst.collected) {
				inst.collected = true;
				flags |= 1;
				if (animateNew && inst.spawned) {
					inst.animating = true;
					inst.appearing = false;
					inst.dissolveTimer = 0.0;
					inst.visible = true;
					// Collapse magnetic beam immediately
					this.magBeamMesh?.setMatrixAt(i, _pickupZeroMat);
					if (this.magBeamMesh) this.magBeamMesh.instanceMatrix.needsUpdate = true;
				} else {
					// On join, respawn, or rewind: silently hide without animation
					inst.animating = false;
					inst.appearing = false;
					inst.visible = false;
					this.magBeamMesh?.setMatrixAt(i, _pickupZeroMat);
					this.magCoreMesh?.setMatrixAt(i, _pickupZeroMat);
					this.magRingMesh?.setMatrixAt(i, _pickupZeroMat);
					this.magRingBMesh?.setMatrixAt(i, _pickupZeroMat);
					flags |= 2;
				}
			}
		} else {
			const shouldSpawn = this.isChargeSpawnedForPhase(this.reactorPhase, this.cinematicProgress);
			if (inst.collected) {
				inst.collected = false;
				flags |= 1;
				inst.animating = false;
				inst.dissolveTimer = 0.0;
				if (shouldSpawn) {
					if (animateNew && (this.reactorPhase === REACTOR_PHASE.RESTORING_CITY || this.reactorPhase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC)) {
						inst.spawned = true;
						inst.appearing = true;
						inst.appearTimer = 0.0;
						inst.visible = true;
					} else {
						inst.spawned = true;
						inst.appearing = false;
						inst.visible = true;
						_pickupPos.set(inst.obstacle.worldX, 1.15, inst.obstacle.worldZ);
						_pickupQuat.identity();
						_pickupMat.compose(_pickupPos, _pickupQuat, _pickupUnitScale);
						this.magBeamMesh?.setMatrixAt(i, _pickupMat);
						_pickupPos.set(inst.obstacle.worldX, 6.85, inst.obstacle.worldZ);
						_pickupMat.compose(_pickupPos, _pickupQuat, _pickupUnitScale);
						this.magCoreMesh?.setMatrixAt(i, _pickupMat);
						this.magRingMesh?.setMatrixAt(i, _pickupMat);
						this.magRingBMesh?.setMatrixAt(i, _pickupMat);
						flags |= 2;
					}
				} else {
					inst.spawned = false;
					inst.appearing = false;
					inst.visible = false;
					this.hideMagneticCollectable(i);
					flags |= 2;
				}
			} else if (!shouldSpawn && inst.visible) {
				inst.spawned = false;
				inst.appearing = false;
				inst.visible = false;
				this.hideMagneticCollectable(i);
				flags |= 2;
			}
		}
		return flags;
	}

	private flushObstaclePickupMatrixUpdates(flags: number): void {
		if ((flags & 2) !== 0) {
			if (this.magBeamMesh) this.magBeamMesh.instanceMatrix.needsUpdate = true;
			if (this.magCoreMesh) this.magCoreMesh.instanceMatrix.needsUpdate = true;
			if (this.magRingMesh) this.magRingMesh.instanceMatrix.needsUpdate = true;
			if (this.magRingBMesh) this.magRingBMesh.instanceMatrix.needsUpdate = true;
		}
	}

	/**
	 * Synchronizes which obstacle point-pickups have been collected.
	 */
	public syncCollectedObstaclePickups(collectedIds: number[], animateNew = false): void {
		const collectedSet = new Set<number>(collectedIds);
		let flags = 0;

		for (let i = 0; i < this.obstaclePickupInstances.length; i++) {
			flags |= this.applyObstaclePickupCollectedState(i, collectedSet.has(i), animateNew);
		}

		this.flushObstaclePickupMatrixUpdates(flags);
	}

	/**
	 * Zero-allocation variant of `syncCollectedObstaclePickups` that reads collected bits
	 * directly from the binary `state_tick` DataView bitmask. Returns true if any state changed.
	 */
	public syncCollectedObstaclePickupsFromBitmask(view: DataView, byteOffset: number, byteLength: number, animateNew = false): boolean {
		let flags = 0;
		for (let i = 0; i < this.obstaclePickupInstances.length; i++) {
			const byteIdx = i >> 3;
			const isNowCollected = byteIdx < byteLength && ((view.getUint8(byteOffset + byteIdx) & (1 << (i & 7))) !== 0);
			flags |= this.applyObstaclePickupCollectedState(i, isNowCollected, animateNew);
		}
		this.flushObstaclePickupMatrixUpdates(flags);
		return (flags & 1) !== 0;
	}

	public getSpeedpadPlacements(): SpeedpadCorridor[] {
		return this.speedpadPlacements;
	}

	public getColliders(): BuildingCollider[] {
		return this.colliders;
	}

	public getHalfSize(): number {
		return this.halfSize;
	}

	public getBuildingFootprints(): readonly BuildingFootprint[] {
		return this.buildingFootprints;
	}

	public getSkybridgeSpecs(): readonly CitySkybridgeSpec[] {
		return this.skybridgeSpecs;
	}

	public init(
		scene: Scene,
		halfSize = 500.0,
		placementSeed = SEED_BUILDING_PLACEMENT,
		appearanceSeed = SEED_BUILDING_APPEARANCE
	): void {
		this.halfSize = halfSize;

		// 1. Foundational Cyber Ground Apron (Radius matching halfSize, Y = 0.0)
		this.createGroundApron();

		// 2. Outer Boundary Walls Surrounding the Metropolis
		this.createBoundaryWalls();

		// --------------------------------------------------------------------------------
		// Phase 0: Architectural Speedpad Corridors (placed FIRST, before city buildings)
		// --------------------------------------------------------------------------------
		this.createSpeedpads();
		this.createReactorForcefieldWall();

		// --------------------------------------------------------------------------------
		// Phase 1 & 2: Cohesive 96-Building Masterplan (shared verbatim with server!)
		// --------------------------------------------------------------------------------
		const footprints = generateCityBuildingFootprints(
			placementSeed,
			appearanceSeed,
			this.speedpadPlacements
		);
		this.buildingFootprints = footprints;

		// Save colliders for collision detection
		this.colliders = footprints.map((b) => ({ ...b }));

		// 3. Procedurally Generate High-Tech Architectural Buildings (Border-Wall Inspired)
		//    Batched into 16 regional meshes (12 outer 250x250 squares + 4 inner 250x250 Center Court quadrants)
		const builtBuildings = buildProceduralCityBuildings(footprints, appearanceSeed, this.losCutoutUniforms);
		this.regionBuildingBatches = builtBuildings.batches;
		this.buildingSliceGeoms = builtBuildings.buildingSliceGeoms;
		this.buildingsShaderMat = builtBuildings.batches[0]?.material ?? null;

		for (let r = 0; r < builtBuildings.batches.length; r++) {
			this.group.add(builtBuildings.batches[r].mesh);
		}
		this.buildingCutoutPool = [];
		const defaultBldgBatch = builtBuildings.batches[0];
		if (defaultBldgBatch) {
			for (let p = 0; p < 10; p++) {
				const depthMesh = new Mesh(this.cutoutDummyGeom, defaultBldgBatch.depthPrepassMaterial);
				depthMesh.name = `CityBuildingCutoutDepth_${p}`;
				depthMesh.renderOrder = 9;
				depthMesh.frustumCulled = false;
				depthMesh.visible = false;
				const colorMesh = new Mesh(this.cutoutDummyGeom, defaultBldgBatch.transparentMaterial);
				colorMesh.name = `CityBuildingCutoutOverlay_${p}`;
				colorMesh.renderOrder = 10;
				colorMesh.frustumCulled = false;
				colorMesh.visible = false;
				this.group.add(depthMesh, colorMesh);
				this.buildingCutoutPool.push({ depthMesh, colorMesh });
			}
		}

		// Link each building to its regional batch slot for collapse/skybridge visibility
		this.buildingVisuals = footprints.map((b, i) => {
			const loc = builtBuildings.bldgLookup[i];
			const roofY = b.dropDistance ?? b.height;
			const bx = b.centerX ?? (b.minX + b.maxX) * 0.5;
			const bz = b.centerZ ?? (b.minZ + b.maxZ) * 0.5;
			const sqIdx = b.squareIndex ?? getSquareIndexForWorld(bx, bz);
			return {
				roofY,
				dropDistance: roofY,
				squareIndex: sqIdx,
				batchIdx: loc ? loc.batchIdx : sqIdx,
				localIdx: loc ? loc.localIdx : 0,
				lastDropFrac: 0.0
			};
		});

		// 3b. Procedurally Generate 5m-Wide Non-Jumpable Mitered Short Walls (12 outer-square regional meshes)
		this.shortWallCells = generateShortWallCells(footprints);
		this.shortWallsBySquare = [];
		this.shortWallSquareBounds = [];
		for (let s = 0; s < OUTER_SQUARE_COUNT; s++) {
			this.shortWallsBySquare.push([]);
			this.shortWallSquareBounds.push(null);
		}
		const swHalfW = SHORT_WALL_WIDTH * 0.5;
		for (let i = 0; i < this.shortWallCells.length; i++) {
			const cell = this.shortWallCells[i];
			const s = cell.squareIndex;
			if (s < 0 || s >= OUTER_SQUARE_COUNT) continue;
			this.shortWallsBySquare[s].push(cell);
			const bnd = this.shortWallSquareBounds[s];
			const cMinX = cell.worldX - swHalfW;
			const cMaxX = cell.worldX + swHalfW;
			const cMinZ = cell.worldZ - swHalfW;
			const cMaxZ = cell.worldZ + swHalfW;
			if (!bnd) {
				this.shortWallSquareBounds[s] = { minX: cMinX, maxX: cMaxX, minZ: cMinZ, maxZ: cMaxZ };
			} else {
				if (cMinX < bnd.minX) bnd.minX = cMinX;
				if (cMaxX > bnd.maxX) bnd.maxX = cMaxX;
				if (cMinZ < bnd.minZ) bnd.minZ = cMinZ;
				if (cMaxZ > bnd.maxZ) bnd.maxZ = cMaxZ;
			}
		}
		const builtShortWalls = buildProceduralShortWalls(this.shortWallCells, footprints, this.losCutoutUniforms);
		this.regionShortWallBatches = builtShortWalls.batches;
		for (let s = 0; s < builtShortWalls.batches.length; s++) {
			this.group.add(builtShortWalls.batches[s].mesh);
		}
		this.shortWallCutoutPool = [];
		const defaultSwBatch = builtShortWalls.batches[0];
		if (defaultSwBatch) {
			for (let p = 0; p < 4; p++) {
				const depthMesh = new Mesh(this.cutoutDummyGeom, defaultSwBatch.depthPrepassMaterial);
				depthMesh.name = `CityShortWallCutoutDepth_${p}`;
				depthMesh.renderOrder = 9;
				depthMesh.frustumCulled = false;
				depthMesh.visible = false;
				const colorMesh = new Mesh(this.cutoutDummyGeom, defaultSwBatch.transparentMaterial);
				colorMesh.name = `CityShortWallCutoutOverlay_${p}`;
				colorMesh.renderOrder = 10;
				colorMesh.frustumCulled = false;
				colorMesh.visible = false;
				this.group.add(depthMesh, colorMesh);
				this.shortWallCutoutPool.push({ depthMesh, colorMesh });
			}
		}

		// 3c. 12 Outer Center Power Collectors (one per perimeter square, Blender glTF)
		this.createPowerCollectors();
		this.group.add(this.centerpieces.group);
		this.greenery = new Greenery(this.speedpadPlacements, footprints, this.shortWallCells, this.losCutoutUniforms);
		this.group.add(this.greenery.group);

		// 3d. Birthday Easter Egg (?bday=1): 4 "Happy Birthday to You" banners + 48 roof corner balloon bunches
		if (this.useBirthdayDecor) {
			this.birthdayDecor = createBirthdayDecorations(footprints);
			this.group.add(this.birthdayDecor.group);
		}

		// Compute collapse timing schedule using final dropDistance so client and server stay in exact lockstep
		this.collapseSchedule = generateBuildingCollapseSchedule(footprints, DEFAULT_PICKUP_COUNT);

		// 4. Clean Orthogonal Architectural Skybridges Over 2-Lane and 3-Lane Speedpads (1 draw call!)
		const bridgeSpecs = generateCitySkybridges(footprints, appearanceSeed);
		const builtBridges = buildProceduralSkybridges(bridgeSpecs, this.losCutoutUniforms);
		this.skybridgeCutoutPool = [];
		if (builtBridges) {
			this.skybridgeMesh = builtBridges.mesh;
			this.bridgeShaderMat = builtBridges.material;
			this.bridgeDepthPrepassMat = builtBridges.depthPrepassMaterial;
			this.bridgeTransparentMat = builtBridges.transparentMaterial;
			this.skybridgeSliceGeoms = builtBridges.sliceGeoms;
			this.skybridgeFadeUniforms = builtBridges.fadeUniforms;
			this.skybridgeSpecs = builtBridges.specs;
			this.skybridgeEntries = builtBridges.specs.map((br) => ({
				b1Idx: br.b1Idx,
				b2Idx: br.b2Idx,
				fade: 1.0
			}));
			this.group.add(builtBridges.mesh);
			for (let p = 0; p < 4; p++) {
				const depthMesh = new Mesh(this.cutoutDummyGeom, builtBridges.depthPrepassMaterial);
				depthMesh.name = `CitySkybridgeCutoutDepth_${p}`;
				depthMesh.renderOrder = 9;
				depthMesh.frustumCulled = false;
				depthMesh.visible = false;
				const colorMesh = new Mesh(this.cutoutDummyGeom, builtBridges.transparentMaterial);
				colorMesh.name = `CitySkybridgeCutoutOverlay_${p}`;
				colorMesh.renderOrder = 10;
				colorMesh.frustumCulled = false;
				colorMesh.visible = false;
				this.group.add(depthMesh, colorMesh);
				this.skybridgeCutoutPool.push({ depthMesh, colorMesh });
			}
		} else {
			this.skybridgeMesh = null;
			this.bridgeShaderMat = null;
			this.bridgeDepthPrepassMat = null;
			this.bridgeTransparentMat = null;
			this.skybridgeSliceGeoms = [];
			this.skybridgeFadeUniforms = [];
			this.skybridgeSpecs = [];
			this.skybridgeEntries = [];
		}

		// H. Jumpable Hazard Obstacles (centered on single intersections)
		this.createJumpableObstacles(footprints);

		// H2. Point-Pickup Spires (4 Center Court white spires + 4 colored mini-game objective spires)
		this.createPointPickups(footprints);

		// H3. Biological Slinky Grid Worms (16 pooled Blender SkinnedMesh instances)
		this.createGridWorms();

		// I. Elevated Cyber Highways with Animated Traffic
		this.createCyberHighways();

		// K. Center Power Tower (radiating energy from sky to floor)
		this.createCenterPowerTower();

		this.colliders.push({
			type: 'cylinder',
			minX: -POWER_TOWER_RADIUS_WORLD,
			maxX: POWER_TOWER_RADIUS_WORLD,
			minZ: -POWER_TOWER_RADIUS_WORLD,
			maxZ: POWER_TOWER_RADIUS_WORLD,
			centerX: 0,
			centerZ: 0,
			radius: POWER_TOWER_RADIUS_WORLD,
			height: POWER_TOWER_HEIGHT
		});

		scene.add(this.group);
	}

	// --------------------------------------------------------------------------------
	// Outer Boundary Walls Surrounding the Metropolis
	// East & West Sloped Modular Cyberpunk Containment Megawalls (150m tall)
	// Built from a single repeating 125m x 150m instanced section (8 instances per 1000m side):
	// - Strictly vertical base plinth (y: 0..12) and vertical crown bar (y: 138..150)
	// - 2 tall panoramic stacked window bays & framing tilted back at the tall pyramid facade angle (~6.37 deg)
	// - Major vertical columns aligned to 125m / 250m multiples (-500, -375, -250, -125, 0, +125, +250, +375, +500)
	// --------------------------------------------------------------------------------
	private createBoundaryWalls(): void {
		const totalSize = this.halfSize * 2.0; // 1000.0
		const wallHeight = 150.0;
		const wallDepth = 15.0;
		const sectionWidth = 125.0;
		const sectionCount = Math.round(totalSize / sectionWidth); // 8 repeating sections per side (columns on every 125m & 250m multiple)

		// Match the tall outer pyramid building facade slope (side=40 -> botHalf=18.0, topHalf=4.6, dy~120 -> ~6.37 deg)
		const plinthTopY = 12.0;
		const crownBotY = 138.0;
		const slopedSpanY = crownBotY - plinthTopY; // 126.0
		const tiltSlope = 13.4 / 120.0; // tan(tiltAngle) ~= 0.11167
		const tiltAngle = Math.atan(tiltSlope); // ~6.37 deg backward tilt (leaning outward in -Z)
		const cosTilt = Math.cos(tiltAngle);
		const sinTilt = Math.sin(tiltAngle);
		const slopedFullLen = slopedSpanY / cosTilt;

		// Local helper to merge boxes/planes with position, normal, uv, and per-part material tag
		interface WallGeomPart {
			geom: BufferGeometry;
			matrix: Matrix4;
			partType: number;
		}
		const mergeWallParts = (parts: WallGeomPart[]): BufferGeometry => {
			const built = parts.map((p) => {
				const g = p.geom.index ? p.geom.toNonIndexed() : p.geom.clone();
				g.applyMatrix4(p.matrix);
				p.geom.dispose();
				return { g, partType: p.partType };
			});
			let totalVerts = 0;
			for (let i = 0; i < built.length; i++) {
				totalVerts += built[i].g.attributes.position.count;
			}
			const positions = new Float32Array(totalVerts * 3);
			const normals = new Float32Array(totalVerts * 3);
			const uvs = new Float32Array(totalVerts * 2);
			const partAttr = new Float32Array(totalVerts);
			let offset = 0;
			for (let i = 0; i < built.length; i++) {
				const { g, partType } = built[i];
				const count = g.attributes.position.count;
				positions.set(g.attributes.position.array as Float32Array, offset * 3);
				if (g.attributes.normal) {
					normals.set(g.attributes.normal.array as Float32Array, offset * 3);
				}
				if (g.attributes.uv) {
					uvs.set(g.attributes.uv.array as Float32Array, offset * 2);
				}
				partAttr.fill(partType, offset, offset + count);
				offset += count;
				g.dispose();
			}
			const merged = new BufferGeometry();
			merged.setAttribute('position', new Float32BufferAttribute(positions, 3));
			merged.setAttribute('normal', new Float32BufferAttribute(normals, 3));
			merged.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
			merged.setAttribute('aWallPart', new Float32BufferAttribute(partAttr, 1));
			return merged;
		};

		const solidParts: WallGeomPart[] = [];
		const addVerticalBox = (
			cx: number,
			cy: number,
			cz: number,
			w: number,
			h: number,
			d: number,
			partType: number
		): void => {
			const geom = new BoxGeometry(w, h, d);
			const m = new Matrix4().makeTranslation(cx, cy, cz);
			solidParts.push({ geom, matrix: m, partType });
		};

		// Section occupies local X in [-62.5, +62.5], Y in [0, 150]
		// Base plinth center sits at Z = -7.5 (inner face flush at arena edge x = ±497.5);
		// everything between plinthTopY (12) and crownBotY (138) tilts back outward in -Z along zAtY(y).
		const centerZ = -wallDepth * 0.5; // -7.5
		const zAtY = (y: number): number => centerZ - (y - plinthTopY) * tiltSlope;
		const crownCenterZ = zAtY(crownBotY); // -21.57

		const addTiltedBox = (
			cx: number,
			cy: number,
			w: number,
			h: number,
			d: number,
			partType: number,
			localZOffset = 0.0,
			localYOffset = 0.0
		): void => {
			const baseZ = zAtY(cy);
			const px = cx;
			const py = cy + localYOffset * cosTilt + localZOffset * sinTilt;
			const pz = baseZ - localYOffset * sinTilt + localZOffset * cosTilt;
			const geom = new BoxGeometry(w, h, d);
			const m = new Matrix4().makeRotationX(-tiltAngle);
			m.setPosition(px, py, pz);
			solidParts.push({ geom, matrix: m, partType });
		};

		const halfSecW = sectionWidth * 0.5; // 62.5
		const halfColW = 4.5;                // 9.0m full major column formed cleanly where adjacent 125m sections meet
		const buttressW = 1.6;
		const bayHalfW = halfSecW - halfColW - buttressW; // 56.4 -> 112.8m wide panoramic window span
		const bayW = bayHalfW * 2.0; // 112.8
		const midY = (plinthTopY + crownBotY) * 0.5; // 75.0
		const midGirderH = 7.0;
		const winH = (slopedSpanY - midGirderH) * 0.5; // 59.5m vertical height per major window
		const winSlopedH = winH / cosTilt;
		const lowerWinCy = plinthTopY + winH * 0.5; // 41.75
		const upperWinCy = crownBotY - winH * 0.5;  // 108.25

		// --- 1. Solid Obsidian Armored Megastructure (partType = 0.0) ---
		// Major base impact plinth — STRICTLY VERTICAL (y: -0.05..12, full 125m width)
		addVerticalBox(0, 5.975, centerZ, sectionWidth, 12.05, 14.4, 0.0);
		// Major top crown parapet — STRICTLY VERTICAL (y: 138..150, full 125m width, shifted back to cap tilted facade)
		addVerticalBox(0, 144.0, crownCenterZ, sectionWidth, 12.0, 14.4, 0.0);

		// Monumental major columns split cleanly across section boundaries (x = ±62.5 -> exact 125m & 250m multiples),
		// tilted back by -tiltAngle and tucked 0.8m into the vertical plinth & crown for an airtight seam
		const colDepth = 14.0;
		const colTuckedLen = slopedFullLen + 1.6;
		const buttressDepth = 11.6;
		for (const sx of [-1, 1]) {
			addTiltedBox(sx * (halfSecW - halfColW * 0.5), midY, halfColW, colTuckedLen, colDepth, 0.0);
			addTiltedBox(sx * (halfSecW - halfColW - buttressW * 0.5), midY, buttressW, colTuckedLen, buttressDepth, 0.0);
		}
		// Single mid-deck structural girder separating the 2 stacked major windows (tilted back)
		const midGirderDepth = 12.6;
		addTiltedBox(0, midY, bayW, midGirderH, midGirderDepth, 0.0);

		// --- 2. Minimalist Recessed Brushed-Titanium Framing (partType = 0.5, tilted back) ---
		// Only 2 slender full-height mullions spaced 37.6m apart (passing cleanly through the deeper mid-deck girder)
		for (const mx of [-bayW / 6.0, bayW / 6.0]) {
			addTiltedBox(mx, midY, 1.5, slopedFullLen + 0.6, 7.6, 0.5);
		}
		// 2 slender horizontal mid-window transom bars (one per major window bay)
		addTiltedBox(0, lowerWinCy, bayW, 1.4, 6.4, 0.5);
		addTiltedBox(0, upperWinCy, bayW, 1.4, 6.4, 0.5);

		// --- 3. Physical 3D Neon Light Bars on Inner & Outer Faces ---
		// partType: 1.0 = Cyber Cyan, 2.0 = Cyber Green, 3.0 = Hot Magenta
		// Base plinth dual cyber-green speed rails (STRICTLY VERTICAL faces)
		for (const faceZ of [centerZ + 7.35, centerZ - 7.35]) {
			addVerticalBox(0, 2.6, faceZ, sectionWidth, 0.65, 0.30, 2.0);
			addVerticalBox(0, 9.6, faceZ, sectionWidth, 0.65, 0.30, 2.0);
		}
		// Crown overhang dual neon halo rails (STRICTLY VERTICAL faces at crownCenterZ)
		for (const faceZ of [crownCenterZ + 7.35, crownCenterZ - 7.35]) {
			addVerticalBox(0, 139.2, faceZ, sectionWidth, 0.85, 0.30, 1.0);
			addVerticalBox(0, 149.1, faceZ, sectionWidth, 0.90, 0.30, 3.0);
		}
		// Top roof crest cyan neon runway bar (sits 0.30m proud above y = wallHeight to avoid coplanar Z-fighting with crown roof)
		addVerticalBox(0, wallHeight + 0.15, crownCenterZ, sectionWidth, 0.30, 2.0, 1.0);

		// Major tilted column vertical cyan neon channels & center magenta energy beacons
		for (const faceSign of [1, -1]) {
			const colFaceOff = faceSign * (colDepth * 0.5 + 0.15);
			for (const sx of [-1, 1]) {
				// Twin vertical cyan channels flanking each major column center
				addTiltedBox(sx * (halfSecW - 2.8), midY, 0.72, slopedFullLen - 1.2, 0.30, 1.0, colFaceOff);
				// 3 segmented magenta beacons at lower-window, mid-deck, and upper-window elevations (meeting at seam)
				for (const by of [lowerWinCy, midY, upperWinCy]) {
					addTiltedBox(sx * (halfSecW - 0.4), by, 0.80, 9.5, 0.30, 3.0, colFaceOff);
				}
			}
		}
		// Mid-deck girder recessed neon edge strips (tilted flush with girder top & bottom edges)
		for (const faceSign of [1, -1]) {
			const deckFaceOff = faceSign * (midGirderDepth * 0.5 + 0.15);
			addTiltedBox(0, midY, bayW - 0.4, 0.60, 0.30, 2.0, deckFaceOff, -midGirderH * 0.5 + 0.45);
			addTiltedBox(0, midY, bayW - 0.4, 0.60, 0.30, 1.0, deckFaceOff, midGirderH * 0.5 - 0.45);
		}

		const solidSectionGeom = mergeWallParts(solidParts);

		// --- 4. 2 Massive Tilted Transparent Cyber-Glass Window Bays per 125m Section ---
		const glassParts: WallGeomPart[] = [];
		const addTiltedGlassPane = (cx: number, cy: number, w: number, h: number): void => {
			const geom = new PlaneGeometry(w, h);
			const m = new Matrix4().makeRotationX(-tiltAngle);
			m.setPosition(cx, cy, zAtY(cy));
			glassParts.push({ geom, matrix: m, partType: 0.0 });
		};
		// Lower panoramic window (y: 12.0..71.5) & Upper panoramic window (y: 78.5..138.0)
		addTiltedGlassPane(0, lowerWinCy, bayW, winSlopedH);
		addTiltedGlassPane(0, upperWinCy, bayW, winSlopedH);
		const glassSectionGeom = mergeWallParts(glassParts);

		// --- 5. Opaque Solid Megastructure + 3D Neon Lights Shader ---
		this.wallSolidShaderMat = new ShaderMaterial({
			uniforms: addFarSkyboxUniforms({
				uTime: { value: 0.0 },
				uPowerDown: { value: 0.0 }
			}),
			side: FrontSide,
			transparent: false,
			depthWrite: true,
			vertexShader: `
				precision highp float;
				attribute float aWallPart;
				varying vec3 vWorldPosition;
				varying vec3 vWorldNormal;
				varying vec3 vSectionPos;
				varying float vPartType;
				void main() {
					vSectionPos = position;
					vPartType = aWallPart;
					vec4 instPos = instanceMatrix * vec4(position, 1.0);
					vec4 worldPos = modelMatrix * instPos;
					vWorldPosition = worldPos.xyz;
					vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;

				uniform float uTime;
				uniform float uPowerDown;
				${FAR_SKYBOX_UNIFORMS_GLSL}
				varying vec3 vWorldPosition;
				varying vec3 vWorldNormal;
				varying vec3 vSectionPos;
				varying float vPartType;

				void main() {
					float lightOn = 1.0 - clamp(uPowerDown, 0.0, 1.0);
					vec3 n = normalize(vWorldNormal);
					vec3 viewDir = normalize(cameraPosition - vWorldPosition);
					float ndotv = clamp(abs(dot(n, viewDir)), 0.0, 1.0);
					float fresnel = pow(1.0 - ndotv, 2.4);

					vec3 finalColor;

					if (vPartType > 0.75) {
						// Physical 3D Neon Light Bars (HDR bloom when powered, dark unlit tubes when dimmed)
						float alongWave = 0.78 + 0.28 * sin(vWorldPosition.z * 0.065 - uTime * 3.8 + vWorldPosition.y * 0.04);
						float vertPulse = 0.80 + 0.35 * sin(vWorldPosition.y * 0.14 - uTime * 4.5);

						vec3 litCol;
						vec3 dimCol;
						if (vPartType < 1.5) {
							// Primary Cyber Cyan neon strips
							litCol = vec3(0.06, 1.50, 2.05) * alongWave;
							dimCol = vec3(0.014, 0.035, 0.045);
						} else if (vPartType < 2.5) {
							// Cyber Green containment rails
							litCol = vec3(0.10, 1.75, 0.42) * alongWave;
							dimCol = vec3(0.012, 0.040, 0.016);
						} else {
							// Hot Magenta crown & pylon accent beacons
							litCol = vec3(1.85, 0.14, 1.25) * vertPulse;
							dimCol = vec3(0.038, 0.014, 0.030);
						}
						finalColor = mix(dimCol, litCol, lightOn);
					} else {
						// Solid Architectural Obsidian Armor (0.0) & Brushed Titanium Framing (0.5)
						bool isFrame = vPartType > 0.25;

						// Subtle directional studio lighting + cyber horizon rim
						vec3 keyDir = normalize(vec3(0.35, 0.78, 0.52));
						float keyLit = max(dot(n, keyDir), 0.0);
						float fillLit = max(dot(n, vec3(-0.6, 0.3, -0.5)), 0.0);
						float heightGrad = clamp(vWorldPosition.y / ${wallHeight.toFixed(1)}, 0.0, 1.0);

						// Procedural machined armor panel seams (aligned to 5m/10m architectural grid)
						float seamX = abs(fract(vSectionPos.x * 0.1) - 0.5);
						float seamY = abs(fract(vWorldPosition.y * 0.1) - 0.5);
						float seamZ = abs(fract(vSectionPos.z * 0.2) - 0.5);
						float seam = 1.0 - max(max(smoothstep(0.47, 0.495, seamX), smoothstep(0.47, 0.495, seamY)), smoothstep(0.47, 0.495, seamZ)) * 0.45;

						vec3 baseArmor = isFrame ? vec3(0.055, 0.075, 0.115) : vec3(0.022, 0.032, 0.058);
						vec3 dimArmor  = isFrame ? vec3(0.018, 0.030, 0.024) : vec3(0.008, 0.022, 0.014);
						vec3 albedo = mix(dimArmor, baseArmor, lightOn);

						// Cool cyber rim & ambient bounce from neon strips
						vec3 rimTint = mix(vec3(0.015, 0.045, 0.025), vec3(0.04, 0.38, 0.62), lightOn);
						vec3 topGlow = mix(vec3(0.008, 0.020, 0.012), vec3(0.05, 0.12, 0.26), lightOn) * heightGrad;

						finalColor = albedo * (0.48 + 0.55 * keyLit + 0.22 * fillLit) * seam
						           + rimTint * (fresnel * 0.62)
						           + topGlow * 0.45;

						// Subtle recessed micro-vents along lower plinth & upper crown
						float ventBand = smoothstep(0.42, 0.48, abs(fract(vWorldPosition.y * 0.5) - 0.5));
						float inPlinthOrCrown = step(vWorldPosition.y, 11.5) + step(138.5, vWorldPosition.y);
						finalColor += vec3(0.02, 0.26, 0.35) * (ventBand * clamp(inPlinthOrCrown, 0.0, 1.0) * 0.28 * lightOn);
					}

					// Atmospheric depth haze matching city buildings
					float dist = length(vWorldPosition.xz - cameraPosition.xz);
					float depthHaze = smoothstep(140.0, 760.0, dist) * 0.42;
					vec3 hazeCol = mix(vec3(0.006, 0.018, 0.010), vec3(0.025, 0.022, 0.068), lightOn);
					finalColor = mix(finalColor, hazeCol, depthHaze);

					${applyOpaqueFarSkyboxGLSL('vWorldPosition', 'finalColor')}
					gl_FragColor = vec4(finalColor, 1.0);
					#include <colorspace_fragment>
				}
			`
		});

		// --- 6. Transparent Recessed Cyber-Glass / Energy Field Bay Shader ---
		this.wallShaderMat = new ShaderMaterial({
			uniforms: addFarSkyboxUniforms({
				uTime: { value: 0.0 },
				uPowerDown: { value: 0.0 }
			}),
			side: DoubleSide,
			transparent: true,
			depthWrite: false,
			vertexShader: `
				precision highp float;
				varying vec2 vUv;
				varying vec3 vWorldPosition;
				varying vec3 vWorldNormal;
				void main() {
					vUv = uv;
					vec4 instPos = instanceMatrix * vec4(position, 1.0);
					vec4 worldPos = modelMatrix * instPos;
					vWorldPosition = worldPos.xyz;
					vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;

				uniform float uTime;
				uniform float uPowerDown;
				${FAR_SKYBOX_UNIFORMS_GLSL}
				varying vec2 vUv;
				varying vec3 vWorldPosition;
				varying vec3 vWorldNormal;

				void main() {
					float lightOn = 1.0 - clamp(uPowerDown, 0.0, 1.0);
					float dist = length(vWorldPosition.xz - cameraPosition.xz);
					vec3 viewDir = normalize(cameraPosition - vWorldPosition);
					float ndotv = clamp(abs(dot(normalize(vWorldNormal), viewDir)), 0.0, 1.0);
					float fresnel = pow(1.0 - ndotv, 2.2);

					// Metric world-aligned coordinates so grid & pulses flow continuously across all 20 bays
					vec2 p = vec2(vWorldPosition.z, vWorldPosition.y);
					float px = max(max(fwidth(p.x), fwidth(p.y)), 0.02);

					// 5m x 5m cyber forcefield lattice
					vec2 g5 = abs(fract(p / 5.0 - 0.5) - 0.5) * 5.0;
					float line5 = 1.0 - smoothstep(0.08, 0.08 + px * 1.4, min(g5.x, g5.y));

					// Subtle secondary 2.5m micro-grid
					vec2 g25 = abs(fract(p / 2.5 - 0.5) - 0.5) * 2.5;
					float line25 = 1.0 - smoothstep(0.04, 0.04 + px * 1.3, min(g25.x, g25.y));

					// Animated horizontal & vertical neon photon scan pulses
					float hWave = fract(p.x * 0.02 - uTime * 0.32 + floor(p.y / 25.0) * 0.27);
					float hPulse = smoothstep(0.10, 0.015, abs(hWave - 0.5)) * line5;
					float vScan = smoothstep(0.14, 0.0, abs(fract(p.y * 0.018 - uTime * 0.22) - 0.5));

					// Window edge vignette scaled cleanly for wide 112.8m x 59.5m panoramic bays
					float edgeX = smoothstep(0.47, 0.50, abs(vUv.x - 0.5));
					float edgeY = smoothstep(0.44, 0.50, abs(vUv.y - 0.5));
					float edgeFrame = max(edgeX, edgeY);

					// Powered: clear futuristic cyan-tinted cyber glass with vivid green/cyan energy lattice
					// Dimmed: dark unpowered smoked emerald glass (still clearly transparent)
					vec3 glassTint = mix(vec3(0.008, 0.024, 0.014), vec3(0.025, 0.16, 0.28), lightOn);
					vec3 gridCol   = mix(vec3(0.015, 0.055, 0.025), vec3(0.06, 0.95, 1.25), lightOn);
					vec3 pulseCol  = vec3(0.25, 1.85, 0.65) * lightOn;
					vec3 rimCol    = mix(vec3(0.018, 0.048, 0.024), vec3(0.10, 0.85, 1.35), lightOn);

					vec3 finalColor = glassTint * (0.75 + 0.45 * vScan * lightOn)
					                + gridCol * (line5 * 0.65 + line25 * 0.18)
					                + pulseCol * (hPulse * 1.65)
					                + rimCol * (fresnel * 0.55 + edgeFrame * 0.42);

					float baseAlpha = mix(0.24, 0.15, lightOn);
					float finalAlpha = baseAlpha
					                 + line5 * mix(0.20, 0.45, lightOn)
					                 + line25 * 0.07
					                 + hPulse * 0.35
					                 + fresnel * 0.22
					                 + edgeFrame * 0.18;
					finalAlpha = clamp(finalAlpha, 0.0, 0.88);

					// Far-horizon transparent fade before PERSP_FAR
					${applyTransparentFarFadeGLSL('vWorldPosition', 'finalColor', 'finalAlpha')}

					gl_FragColor = vec4(finalColor, finalAlpha);
					#include <colorspace_fragment>
				}
			`
		});

		// East (i=3, +X) and West (i=1, -X) perimeter walls only (North & South remain open for cylindrical wrap)
		this.borderWallGroups = [];
		const instDummy = new Matrix4();
		for (const i of [1, 3]) {
			const wallGroup = new Group();

			const solidInstMesh = new InstancedMesh(solidSectionGeom, this.wallSolidShaderMat, sectionCount);
			solidInstMesh.frustumCulled = false;
			solidInstMesh.renderOrder = 2;

			const glassInstMesh = new InstancedMesh(glassSectionGeom, this.wallShaderMat, sectionCount);
			glassInstMesh.frustumCulled = false;
			glassInstMesh.renderOrder = 3;

			for (let s = 0; s < sectionCount; s++) {
				const sx = -this.halfSize + (s + 0.5) * sectionWidth;
				instDummy.makeTranslation(sx, 0, 0);
				solidInstMesh.setMatrixAt(s, instDummy);
				glassInstMesh.setMatrixAt(s, instDummy);
			}
			solidInstMesh.instanceMatrix.needsUpdate = true;
			glassInstMesh.instanceMatrix.needsUpdate = true;

			wallGroup.add(solidInstMesh);
			wallGroup.add(glassInstMesh);

			// Position so the solid base plinth inner face (local z = -0.3) sits flush at the outer edge (x = ±497.5) of the gx=1 / gx=199 wall speedpad lanes
			wallGroup.rotation.y = (Math.PI / 2) * i;
			wallGroup.translateZ(-(this.halfSize - GRID_SPACING * 0.5 - 0.3));

			this.borderWallGroups.push(wallGroup);
			this.group.add(wallGroup);
		}
	}

	// --------------------------------------------------------------------------------
	// Foundational 16-Region City Grid Floor with Real-Time Planar Reflections
	// (12 outer 250x250 perimeter squares + 1 inner 500x500 Center Court; no vertical aprons)
	// --------------------------------------------------------------------------------
	private createFloorGridMaterial(reflectionsEnabled: boolean): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: addFarSkyboxUniforms({
				uTime: { value: 0.0 },
				uTimeRing: { value: 0.0 },
				uTimeWave: { value: 0.0 },
				uTimeWave18: { value: 0.0 },
				uTimeWave05: { value: 0.0 },
				uTimeBus: { value: 0.0 },
				uGridSpacing: { value: 5.0 },
				uLineWidth: { value: 0.18 },
				uLineColor: { value: new Color(1.1, 1.15, 1.35) },
				uFloorColor: { value: new Color(0.003, 0.008, 0.030) },
				tReflection: { value: this.reflectionRenderTarget ? this.reflectionRenderTarget.texture : null },
				uTextureMatrix: { value: new Matrix4() },
				uReflectionsEnabled: { value: reflectionsEnabled ? 1.0 : 0.0 },
				uPowerDown: { value: 0.0 }
			}),
			side: FrontSide,
			vertexShader: `
				precision highp float;
				uniform mat4 uTextureMatrix;
				varying vec3 vWorldPosition;
				varying vec4 vReflectCoord;

				void main() {
					vec4 worldPos = modelMatrix * vec4(position, 1.0);
					vWorldPosition = worldPos.xyz;
					vReflectCoord = uTextureMatrix * vec4(vWorldPosition, 1.0);
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;
				uniform float uTime;
				uniform float uTimeRing;
				uniform float uTimeWave;
				uniform float uTimeWave18;
				uniform float uTimeWave05;
				uniform float uTimeBus;
				uniform float uGridSpacing;
				uniform float uLineWidth;
				uniform vec3 uLineColor;
				uniform vec3 uFloorColor;
				uniform sampler2D tReflection;
				uniform float uReflectionsEnabled;
				uniform float uPowerDown;
				${FAR_SKYBOX_UNIFORMS_GLSL}

				varying vec3 vWorldPosition;
				varying vec4 vReflectCoord;

				void main() {
					vec2 gridXZ = vWorldPosition.xz;

					// 1. Unified analytic box-filtered anti-aliased bright glowing grid lines
					vec2 coord = gridXZ / uGridSpacing;
					vec2 fw = max(fwidth(coord), vec2(1e-5));
					vec2 c = fract(coord + 0.5) - 0.5;
					float hw = (uLineWidth * 0.5) / uGridSpacing;

					vec2 p1 = c - fw * 0.5;
					vec2 p2 = c + fw * 0.5;
					vec2 lineAxis = clamp((min(p2, hw) - max(p1, -hw)) / max(fw, 1e-5), 0.0, 1.0);

					float avgCoverage = 2.0 * hw;
					vec2 blendWeight = smoothstep(vec2(0.5), vec2(1.0), fw);
					lineAxis = mix(lineAxis, vec2(avgCoverage), blendWeight);

					float lineFactor = 1.0 - (1.0 - lineAxis.x) * (1.0 - lineAxis.y);

					// 2. Sample Planar Reflection of the Entire Neon City
					vec3 reflectCol = vec3(0.0);
					if (uReflectionsEnabled > 0.5) {
						vec2 reflectUv = vReflectCoord.xy / max(vReflectCoord.w, 1e-5);
						reflectCol = texture2D(tReflection, reflectUv).rgb;
					}

					// 3. Center Power Tower Radiating Energy Shockwaves Outward Across the Floor
					float r = length(gridXZ);
					float angle = (abs(gridXZ.x) > 0.0001 || abs(gridXZ.y) > 0.0001) ? atan(gridXZ.y, gridXZ.x) : 0.0;

					// A. Grounding corona shock ring at the tower base footprint (r ≈ 15.0)
					float baseShockRing = smoothstep(2.5, 0.0, abs(r - 15.0)) * (1.1 + 0.3 * sin(uTimeRing));
					vec3 baseShockColor = vec3(0.95, 0.75, 0.18) * (baseShockRing * 0.55); // Solar Gold Accent

					// B. Outward propagating electromagnetic shockwaves (radiating from tower base r >= 15.0)
					float distFromTower = max(0.0, r - 15.0);
					float primaryShock = pow(0.5 + 0.5 * sin(distFromTower * 0.16 - uTimeWave), 3.2);
					float subWave = pow(0.5 + 0.5 * sin(distFromTower * 0.288 + 1.4 - uTimeWave18), 2.2) * 0.45;
					float plazaIntensity = 1.0 + 0.4 * exp(-distFromTower * 0.025);
					float radiatedEnergy = (primaryShock + subWave) * plazaIntensity;

					vec3 cyanEnergy = vec3(0.0, 0.65, 0.95);
					vec3 magentaEnergy = vec3(0.75, 0.08, 0.60);
					float colorMix = 0.5 + 0.5 * sin(distFromTower * 0.08 - uTimeWave05);
					vec3 waveColor = mix(cyanEnergy, magentaEnergy, colorMix) * (radiatedEnergy * 0.45);

					// C. 16 High-tension radial power busbars shooting outward from tower across the plaza
					float radialLines = pow(abs(cos(angle * 8.0)), 28.0) * smoothstep(14.0, 22.0, r);
					float busbarPulse = (0.75 + 0.25 * sin(distFromTower * 0.25 - uTimeBus));
					vec3 busColor = vec3(0.0, 0.75, 1.1) * (radialLines * busbarPulse * exp(-distFromTower * 0.015) * 0.45);

					vec3 floorEnergy = (baseShockColor + waveColor + busColor) * (1.0 - uPowerDown);

					// 4. Reflective Floor Balancing: uniform 8% reflection across the floor
					float reflFactor = 0.08 * uReflectionsEnabled;

					vec3 activeFloorBase = mix(uFloorColor, vec3(0.001, 0.002, 0.006), uPowerDown);
					vec3 floorSurface = activeFloorBase + floorEnergy * 0.65;
					vec3 floorWithWaves = mix(floorSurface, reflectCol, reflFactor);

					// Layer glowing neon grid lines overtop (dims strongly when square is unpowered)
					vec3 activeLineCol = mix(uLineColor * 1.35, vec3(0.14, 0.17, 0.25), uPowerDown);
					vec3 floorTotal = mix(floorWithWaves, activeLineCol, lineFactor);

					// 5. Atmospheric distance haze blending ground smoothly into the horizon
					float dist = length(vWorldPosition.xz - cameraPosition.xz);
					float groundHaze = smoothstep(70.0, 560.0, dist) * 0.65;
					vec3 hazeCol = mix(vec3(0.035, 0.022, 0.068), vec3(0.005, 0.004, 0.012), uPowerDown);
					vec3 finalCol = mix(floorTotal, hazeCol, groundHaze);
					${applyOpaqueFarSkyboxGLSL('vWorldPosition', 'finalCol')}

					gl_FragColor = vec4(finalCol, 1.0);
					#include <colorspace_fragment>
				}
			`
		});
	}

	private setFloorVisible(visible: boolean): void {
		for (let i = 0; i < this.groundSquareMeshes.length; i++) {
			this.groundSquareMeshes[i].visible = visible;
		}
	}

	private createGroundApron(): void {
		this.reflectionRenderTarget = new WebGLRenderTarget(1024, 1024, {
			type: HalfFloatType,
			depthBuffer: true,
			stencilBuffer: false
		});
		this.reflectionRenderTarget.texture.colorSpace = SRGBColorSpace;

		this.groundSquareMats = [];
		this.groundSquareMeshes = [];
		this.reactorFloorMat = null;

		const buildMergedFloorQuadsGeometry = (rects: readonly (readonly [number, number, number, number])[]): BufferGeometry => {
			const positions = new Float32Array(rects.length * 4 * 3);
			const normals = new Float32Array(rects.length * 4 * 3);
			const indices: number[] = [];
			for (let r = 0; r < rects.length; r++) {
				const [x0, x1, z0, z1] = rects[r];
				const vBase = r * 4;
				const pOff = vBase * 3;
				positions[pOff + 0] = x0; positions[pOff + 1] = 0.0; positions[pOff + 2] = z0;
				positions[pOff + 3] = x1; positions[pOff + 4] = 0.0; positions[pOff + 5] = z0;
				positions[pOff + 6] = x1; positions[pOff + 7] = 0.0; positions[pOff + 8] = z1;
				positions[pOff + 9] = x0; positions[pOff + 10] = 0.0; positions[pOff + 11] = z1;
				for (let k = 0; k < 4; k++) {
					normals[pOff + k * 3 + 1] = 1.0;
				}
				indices.push(vBase, vBase + 3, vBase + 2, vBase, vBase + 2, vBase + 1);
			}
			const g = new BufferGeometry();
			g.setAttribute('position', new Float32BufferAttribute(positions, 3));
			g.setAttribute('normal', new Float32BufferAttribute(normals, 3));
			g.setIndex(indices);
			return g;
		};

		const attachFloorReflectionHook = (mesh: Mesh, mat: ShaderMaterial): void => {
			mesh.renderOrder = 1;
			mesh.onBeforeRender = (renderer, scene, camera) => {
				if (!this.reflectionsEnabled || this.isRenderingReflection || !this.reflectionRenderTarget) return;

				if (this.externalReflectionActive) {
					if (!this.updateVirtualReflectionCamera(camera)) return;
					mat.uniforms.uTextureMatrix.value.copy(this.textureMatrix);
					mat.uniforms.tReflection.value = this.reflectionRenderTarget.texture;
					mat.uniforms.uReflectionsEnabled.value = 1.0;
					return;
				}

				const frameId = renderer.info.render.frame;
				if (this.fallbackReflRenderFrame === frameId) {
					mat.uniforms.uTextureMatrix.value.copy(this.textureMatrix);
					mat.uniforms.tReflection.value = this.reflectionRenderTarget.texture;
					mat.uniforms.uReflectionsEnabled.value = 1.0;
					return;
				}

				if (!this.updateVirtualReflectionCamera(camera)) return;
				this.fallbackReflRenderFrame = frameId;

				this.isRenderingReflection = true;
				this.setFloorVisible(false);
				this.setCutoutSuppressedForReflection(true);

				for (let k = 0; k < this.groundSquareMats.length; k++) {
					const m = this.groundSquareMats[k];
					m.uniforms.uTextureMatrix.value.copy(this.textureMatrix);
					m.uniforms.tReflection.value = this.reflectionRenderTarget.texture;
					m.uniforms.uReflectionsEnabled.value = 1.0;
				}

				const currentRenderTarget = renderer.getRenderTarget();
				const currentXrEnabled = renderer.xr.enabled;
				const currentShadowAutoUpdate = renderer.shadowMap.autoUpdate;

				try {
					renderer.xr.enabled = false;
					renderer.shadowMap.autoUpdate = false;

					renderer.setRenderTarget(this.reflectionRenderTarget);
					renderer.state.buffers.depth.setMask(true);
					if (!renderer.autoClear) renderer.clear();
					renderer.render(scene, this.virtualCamera);
				} finally {
					renderer.xr.enabled = currentXrEnabled;
					renderer.shadowMap.autoUpdate = currentShadowAutoUpdate;

					renderer.setRenderTarget(currentRenderTarget);

					const viewport = (camera as any).viewport;
					if (viewport !== undefined) {
						renderer.state.viewport(viewport);
					}

					this.setCutoutSuppressedForReflection(false);
					this.setFloorVisible(true);
					this.isRenderingReflection = false;
				}
			};
		};

		// Exact inside lane edges of the bounding speedpad corridors (minimizes overdraw & prevents floor grid bleeding outside speedpad bounds):
		//   X corridors: West outer [-497.5,-482.5], West div [-247.5,-237.5], Grand Ave [-7.5,+7.5], East div [+237.5,+247.5], East outer [+482.5,+497.5]
		//   Z corridors: North seam [-500,-487.5], North div [-247.5,-237.5], Grand Ave [-7.5,+7.5], South div [+237.5,+247.5], South seam [+487.5,+500]
		const outerColInnerX: readonly [number, number][] = [
			[-482.5, -247.5],
			[-237.5, -7.5],
			[7.5, 237.5],
			[247.5, 482.5]
		];
		const outerRowInnerZ: readonly [number, number][] = [
			[-487.5, -247.5],
			[-237.5, -7.5],
			[7.5, 237.5],
			[247.5, 487.5]
		];
		// Tiny lip tucked strictly beneath the opaque y=0.035 speedpad border so low oblique chase-cam angles never peek underneath
		const speedpadLipTuck = 0.45;
		const reactorRingOuter = 97.5; // Outer edge of the 2-lane Reactor speedpad ring (±95 ± 2.5)
		const grandInner = 7.5; // Outer edge of the 3-lane Grand Avenues (±5 ± 2.5)
		const innerOuterDiv = 237.5; // Inner edge of the 3-lane sub-quadrant dividers (±240 ± 2.5)

		for (let s = 0; s < GRID_SQUARES.length; s++) {
			const sq = GRID_SQUARES[s];
			let geom: BufferGeometry;
			let posX = 0.0;
			let posZ = 0.0;
			if (sq.isOuter) {
				const innerX = outerColInnerX[sq.col];
				const innerZ = outerRowInnerZ[sq.row];
				const minX = innerX[0] - speedpadLipTuck;
				const maxX = innerX[1] + speedpadLipTuck;
				const minZ = innerZ[0] - speedpadLipTuck;
				const maxZ = innerZ[1] + speedpadLipTuck;
				geom = new PlaneGeometry(maxX - minX, maxZ - minZ);
				geom.rotateX(-Math.PI / 2);
				posX = (minX + maxX) * 0.5;
				posZ = (minZ + maxZ) * 0.5;
			} else {
				// 4 inner squares (12=NE, 13=SE, 14=SW, 15=NW): L-shaped floor strictly OUTSIDE the Center Reactor
				// forcefield & 2-lane speedpad ring (±97.5), built from 3 seamless non-overlapping quads.
				const posSideX = sq.col === 2;
				const posSideZ = sq.row === 2;
				const xOuter0 = posSideX ? reactorRingOuter : -innerOuterDiv - speedpadLipTuck;
				const xOuter1 = posSideX ? innerOuterDiv + speedpadLipTuck : -reactorRingOuter;
				const xOuterTuck0 = posSideX ? reactorRingOuter - speedpadLipTuck : -innerOuterDiv - speedpadLipTuck;
				const xOuterTuck1 = posSideX ? innerOuterDiv + speedpadLipTuck : -reactorRingOuter + speedpadLipTuck;
				const xInner0 = posSideX ? grandInner - speedpadLipTuck : -reactorRingOuter;
				const xInner1 = posSideX ? reactorRingOuter : -grandInner + speedpadLipTuck;

				const zOuter0 = posSideZ ? reactorRingOuter : -innerOuterDiv - speedpadLipTuck;
				const zOuter1 = posSideZ ? innerOuterDiv + speedpadLipTuck : -reactorRingOuter;
				const zOuterTuck0 = posSideZ ? reactorRingOuter - speedpadLipTuck : -innerOuterDiv - speedpadLipTuck;
				const zOuterTuck1 = posSideZ ? innerOuterDiv + speedpadLipTuck : -reactorRingOuter + speedpadLipTuck;
				const zInner0 = posSideZ ? grandInner - speedpadLipTuck : -reactorRingOuter;
				const zInner1 = posSideZ ? reactorRingOuter : -grandInner + speedpadLipTuck;

				geom = buildMergedFloorQuadsGeometry([
					[xOuter0, xOuter1, zOuter0, zOuter1], // Outer corner block
					[xInner0, xInner1, zOuterTuck0, zOuterTuck1], // N/S wing above/below Reactor speedpad ring
					[xOuterTuck0, xOuterTuck1, zInner0, zInner1] // E/W wing beside Reactor speedpad ring
				]);
			}

			const mat = this.createFloorGridMaterial(this.reflectionsEnabled);
			const mesh = new Mesh(geom, mat);
			mesh.name = `GridFloorSquare_${sq.index}`;
			mesh.position.set(posX, 0.0, posZ);
			attachFloorReflectionHook(mesh, mat);

			this.groundSquareMats.push(mat);
			this.groundSquareMeshes.push(mesh);
			this.group.add(mesh);
		}

		// Dedicated floor square strictly inside the Center Reactor forcefield (±87.5m + tuck under 2-lane speedpad ring).
		// Stays dark throughout all 4 spire & worm mini-games and restore spire collection, lighting up only when the Reactor rises & city restores.
		const ffHalf = REACTOR_FORCEFIELD_HALF_SIZE + speedpadLipTuck;
		const reactorFloorGeom = new PlaneGeometry(ffHalf * 2.0, ffHalf * 2.0);
		reactorFloorGeom.rotateX(-Math.PI / 2);
		const reactorFloorMat = this.createFloorGridMaterial(this.reflectionsEnabled);
		const reactorFloorMesh = new Mesh(reactorFloorGeom, reactorFloorMat);
		reactorFloorMesh.name = 'GridFloorReactorForcefield';
		reactorFloorMesh.position.set(0.0, 0.0, 0.0);
		attachFloorReflectionHook(reactorFloorMesh, reactorFloorMat);
		this.reactorFloorMat = reactorFloorMat;
		this.groundSquareMats.push(reactorFloorMat);
		this.groundSquareMeshes.push(reactorFloorMesh);
		this.group.add(reactorFloorMesh);
	}

	private updateVirtualReflectionCamera(camera: Camera): boolean {
		this.cameraWorldPos.setFromMatrixPosition(camera.matrixWorld);
		// Do not render reflection if camera is on or below the ground plane
		if (this.cameraWorldPos.y <= 0.05) return false;

		// 1. Reflected camera position across Y = 0
		this.viewVec.copy(this.cameraWorldPos);
		this.viewVec.y = -this.viewVec.y;

		// 2. Reflected camera look target across Y = 0
		this.rotationMatrix.extractRotation(camera.matrixWorld);
		this.lookAtPos.set(0, 0, -1).applyMatrix4(this.rotationMatrix).add(this.cameraWorldPos);
		this.targetVec.copy(this.lookAtPos);
		this.targetVec.y = -this.targetVec.y;

		// 3. Reflected camera up vector across Y = 0
		const upVec = this.virtualCamera.up;
		upVec.set(0, 1, 0).applyMatrix4(this.rotationMatrix).reflect(this.reflectNormal);

		this.virtualCamera.position.copy(this.viewVec);
		this.virtualCamera.lookAt(this.targetVec);

		const persCam = camera as PerspectiveCamera;
		this.virtualCamera.near = persCam.near || 1.0;
		this.virtualCamera.far = persCam.far || PERSP_FAR;
		this.virtualCamera.updateMatrixWorld();
		this.virtualCamera.projectionMatrix.copy(persCam.projectionMatrix);

		// 4. Texture Matrix: transforms world coordinates into [0, 1] clip UV space
		this.textureMatrix.set(
			0.5, 0.0, 0.0, 0.5,
			0.0, 0.5, 0.0, 0.5,
			0.0, 0.0, 0.5, 0.5,
			0.0, 0.0, 0.0, 1.0
		);
		this.textureMatrix.multiply(this.virtualCamera.projectionMatrix);
		this.textureMatrix.multiply(this.virtualCamera.matrixWorldInverse);

		// 5. Oblique near plane clipping
		this.reflectorPlane.set(this.reflectNormal, 0.0);
		this.reflectorPlane.applyMatrix4(this.virtualCamera.matrixWorldInverse);
		this.clipPlane.set(
			this.reflectorPlane.normal.x,
			this.reflectorPlane.normal.y,
			this.reflectorPlane.normal.z,
			this.reflectorPlane.constant
		);

		const proj = this.virtualCamera.projectionMatrix;
		this.qVec.x = (Math.sign(this.clipPlane.x) + proj.elements[8]) / proj.elements[0];
		this.qVec.y = (Math.sign(this.clipPlane.y) + proj.elements[9]) / proj.elements[5];
		this.qVec.z = -1.0;
		this.qVec.w = (1.0 + proj.elements[10]) / proj.elements[14];

		this.clipPlane.multiplyScalar(2.0 / this.clipPlane.dot(this.qVec));
		proj.elements[2] = this.clipPlane.x;
		proj.elements[6] = this.clipPlane.y;
		proj.elements[10] = this.clipPlane.z + 1.0;
		proj.elements[14] = this.clipPlane.w;
		return true;
	}

	/**
	 * Pre-renders the planar reflection buffer across Z-shifted ghost copies and the primary city
	 * so reflected buildings seamlessly cross the N/S cylindrical wrap boundary without per-pass clears.
	 */
	public renderCylindricalReflection(
		renderer: WebGLRenderer,
		scene: Scene,
		camera: Camera,
		ghostShiftsZ: number[]
	): void {
		if (!this.reflectionsEnabled || this.isRenderingReflection || !this.reflectionRenderTarget || this.groundSquareMeshes.length === 0) {
			return;
		}
		if (!this.updateVirtualReflectionCamera(camera)) return;

		this.externalReflectionActive = true;
		this.isRenderingReflection = true;
		this.setFloorVisible(false);
		this.setCutoutSuppressedForReflection(true);

		const currentRenderTarget = renderer.getRenderTarget();
		const currentXrEnabled = renderer.xr.enabled;
		const currentShadowAutoUpdate = renderer.shadowMap.autoUpdate;
		const prevAutoClear = renderer.autoClear;
		const savedBg = scene.background;
		const origVirtZ = this.virtualCamera.position.z;

		try {
			renderer.xr.enabled = false;
			renderer.shadowMap.autoUpdate = false;
			renderer.autoClear = false;
			renderer.setRenderTarget(this.reflectionRenderTarget);
			renderer.state.buffers.depth.setMask(true);
			renderer.clear(true, true, true);

			for (let i = 0; i < ghostShiftsZ.length; i++) {
				scene.background = i === 0 ? savedBg : null;
				setSceneSkyboxVisible(scene, i === 0);
				this.virtualCamera.position.z = origVirtZ + ghostShiftsZ[i];
				this.virtualCamera.updateMatrixWorld();
				renderer.render(scene, this.virtualCamera);
			}

			scene.background = ghostShiftsZ.length === 0 ? savedBg : null;
			setSceneSkyboxVisible(scene, ghostShiftsZ.length === 0);
			this.virtualCamera.position.z = origVirtZ;
			this.virtualCamera.updateMatrixWorld();
			renderer.render(scene, this.virtualCamera);
		} finally {
			scene.background = savedBg;
			setSceneSkyboxVisible(scene, true);
			renderer.autoClear = prevAutoClear;
			renderer.xr.enabled = currentXrEnabled;
			renderer.shadowMap.autoUpdate = currentShadowAutoUpdate;
			renderer.setRenderTarget(currentRenderTarget);

			const viewport = (camera as any).viewport;
			if (viewport !== undefined) {
				renderer.state.viewport(viewport);
			}

			this.setCutoutSuppressedForReflection(false);
			this.setFloorVisible(true);
			this.isRenderingReflection = false;
		}
	}

	public endCylindricalReflection(): void {
		this.externalReflectionActive = false;
	}

	// --------------------------------------------------------------------------------
	// Elevated Cyber Highways with Animated Traffic Streams
	// --------------------------------------------------------------------------------
	private createCyberHighways(): void {
		// Create 4 concentric elevated highway ring segments around the arena perimeter
		const highwayRings = [
			{ radius: 105, height: 16, width: 2.5, speed: 0.18, color: new Color(0x00f0ff) },
			{ radius: 165, height: 26, width: 3.0, speed: -0.14, color: new Color(0xff007f) },
			{ radius: 245, height: 38, width: 3.5, speed: 0.10, color: new Color(0x9900ff) },
			{ radius: 340, height: 52, width: 4.0, speed: -0.07, color: new Color(0x00f0ff) }
		];

		const ringGeom = new CylinderGeometry(1, 1, 1, 64, 1, true); // Open tube / ring

		const highwayVertexShader = `
			precision highp float;
			varying vec2 vUv;
			varying vec3 vWorldPosition;

			void main() {
				vUv = uv;
				vec4 worldPos = modelMatrix * vec4(position, 1.0);
				vWorldPosition = worldPos.xyz;
				gl_Position = projectionMatrix * viewMatrix * worldPos;
			}
		`;

		const highwayFragmentShader = `
			precision highp float;
			uniform float uTime;
			uniform float uPowerDown;
			varying vec2 vUv;
			varying vec3 vWorldPosition;

			void main() {
				float angle = (abs(vWorldPosition.x) > 0.0001 || abs(vWorldPosition.z) > 0.0001) ? atan(vWorldPosition.z, vWorldPosition.x) : 0.0;
				float r = length(vWorldPosition.xz);

				// Determine highway ring index based on radius
				float speed = (r < 130.0) ? 0.35 : ((r < 200.0) ? -0.28 : 0.20);
				vec3 baseCol = (r < 130.0 || r > 300.0) ? vec3(0.0, 0.95, 1.0) : vec3(1.0, 0.06, 0.65);

				// Pulse streaks (cyber vehicle traffic streaming along the ring)
				float trafficCoord = angle * 8.0 + mod(uTime * speed * 6.283, 6.2831853);
				float pulses = pow(0.5 + 0.5 * sin(trafficCoord), 8.0);

				// Highway guide rails
				float edge = smoothstep(0.4, 0.5, abs(vUv.y - 0.5));

				vec3 col = baseCol * (pulses * 2.0 + edge * 1.0 + 0.25);
				float dist = length(vWorldPosition.xz - cameraPosition.xz);
				float distHaze = smoothstep(45.0, 500.0, dist) * 0.75;
				vec3 hazeCol = vec3(0.045, 0.028, 0.085);
				vec3 activeCol = mix(col, hazeCol, distHaze);
				float bright = 1.0 - clamp(uPowerDown, 0.0, 1.0);
				vec3 darkCol = vec3(0.015, 0.022, 0.040) * (0.25 + edge * 0.75);
				vec3 finalCol = mix(darkCol, activeCol, bright);
				float alpha = mix(0.14 + edge * 0.14, pulses * 0.85 + edge * 0.65 + 0.15, bright);

				gl_FragColor = vec4(finalCol, alpha);
				${applyTransparentFarFadeGLSL('vWorldPosition', 'gl_FragColor.rgb', 'gl_FragColor.a')}
				#include <colorspace_fragment>
			}
		`;

		const sharedUniforms = {
			uTime: { value: 0.0 },
			uPowerDown: { value: 0.0 }
		};

		this.trafficBackShaderMat = new ShaderMaterial({
			uniforms: sharedUniforms,
			side: BackSide,
			transparent: true,
			depthWrite: false,
			vertexShader: highwayVertexShader,
			fragmentShader: highwayFragmentShader
		});

		this.trafficFrontShaderMat = new ShaderMaterial({
			uniforms: sharedUniforms,
			side: FrontSide,
			transparent: true,
			depthWrite: false,
			vertexShader: highwayVertexShader,
			fragmentShader: highwayFragmentShader
		});
		this.trafficShaderMat = this.trafficBackShaderMat;

		// 1. Pass 1: BackSide faces (far side of rings located behind Power Tower)
		// Added outermost to innermost with renderOrder 3 (before Power Tower core at 4 and conduit at 5)
		this.highwayMeshes = [];
		for (let i = highwayRings.length - 1; i >= 0; i--) {
			const h = highwayRings[i];
			const meshBack = new Mesh(ringGeom, this.trafficBackShaderMat);
			meshBack.scale.set(h.radius, h.width, h.radius);
			meshBack.position.set(0, h.height, 0);
			meshBack.renderOrder = 3;
			this.highwayMeshes.push(meshBack);
			this.group.add(meshBack);
		}

		// 2. Pass 2: FrontSide faces (near side of rings located in front of Power Tower)
		// Added innermost to outermost with renderOrder 8 (after Power Tower conduit at 5 and rings at 6)
		for (let i = 0; i < highwayRings.length; i++) {
			const h = highwayRings[i];
			const meshFront = new Mesh(ringGeom, this.trafficFrontShaderMat);
			meshFront.scale.set(h.radius, h.width, h.radius);
			meshFront.position.set(0, h.height, 0);
			meshFront.renderOrder = 8;
			this.highwayMeshes.push(meshFront);
			this.group.add(meshFront);
		}
	}

	// --------------------------------------------------------------------------------
	// Procedural Jumpable Hazard Obstacles (Occupying Single Intersections)
	// --------------------------------------------------------------------------------
	private createObstacleCoreShader(): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: {
				uTime: { value: 0.0 },
				uPowerDown: { value: 0.0 }
			},
			transparent: true,
			depthWrite: true,
			vertexShader: `
				precision highp float;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec2 vUv;

				void main() {
					vUv = uv;
					#ifdef USE_INSTANCING
						vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
						mat3 normalMat = mat3(modelMatrix * instanceMatrix);
					#else
						vec4 worldPos = modelMatrix * vec4(position, 1.0);
						mat3 normalMat = mat3(modelMatrix);
					#endif
					vWorldPosition = worldPos.xyz;
					vNormal = normalize(normalMat * normal);
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;

				uniform float uTime;
				uniform float uPowerDown;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec2 vUv;

				void main() {
					float activeBright = 1.0 - clamp(uPowerDown, 0.0, 1.0);

					// High-voltage throbbing oscillation and micro-shimmer
					float pulse = 0.78 + 0.22 * sin(mod(uTime * 6.5, 6.2831853) + vWorldPosition.x * 0.15 + vWorldPosition.z * 0.15);
					float shimmer = 0.88 + 0.12 * sin(mod(uTime * 24.0, 6.2831853) + vWorldPosition.y * 16.0);

					// Danger Laser Red-Orange & High-Voltage Plasma Amber
					vec3 laserRed = vec3(4.2, 0.40, 0.05);   // Warning Laser Red
					vec3 plasmaAmber = vec3(4.5, 2.2, 0.18); // Electric Plasma Amber

					// Hot plasma Fresnel edge glow
					vec3 camDir = normalize(cameraPosition - vWorldPosition);
					float fresnel = pow(1.0 - max(0.0, abs(dot(vNormal, camDir))), 2.2);

					// Multi-frequency vertical energy wave
					float wave = 0.5 + 0.5 * sin(vWorldPosition.y * 8.0 - mod(uTime * 8.0, 6.2831853));
					vec3 coreColor = mix(laserRed, plasmaAmber, wave * 0.5 + pulse * 0.5);

					// High emissive energy with white-hot laser core (> 3.5 peak luminance for intense bloom)
					vec3 finalGlow = (coreColor * (2.8 * shimmer * pulse) + vec3(1.4) * (fresnel * 1.8 + 0.4));
					vec3 dormantGlow = vec3(0.11, 0.07, 0.09);

					gl_FragColor = vec4(mix(dormantGlow, finalGlow, activeBright), 1.0);
					${applyTransparentFarFadeGLSL('vWorldPosition', 'gl_FragColor.rgb', 'gl_FragColor.a')}
					#include <colorspace_fragment>
				}
			`,
			side: DoubleSide
		});
	}

	private createObstacleRingShader(): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: {
				uTime: { value: 0.0 },
				uPowerDown: { value: 0.0 }
			},
			vertexShader: `
				precision highp float;
				varying vec2 vUv;
				varying vec3 vWorldPosition;

				void main() {
					vUv = uv;
					#ifdef USE_INSTANCING
						vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
					#else
						vec4 worldPos = modelMatrix * vec4(position, 1.0);
					#endif
					vWorldPosition = worldPos.xyz;
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;

				uniform float uTime;
				uniform float uPowerDown;
				varying vec2 vUv;
				varying vec3 vWorldPosition;

				void main() {
					float activeBright = 1.0 - clamp(uPowerDown, 0.0, 1.0);

					// Concentric expanding shockwave hazard ring
					float r = length(vUv - 0.5) * 2.0;
					float ringWave = fract(r * 2.2 - mod(uTime * 1.6, 1.0));
					float ringAlpha = smoothstep(0.0, 0.25, ringWave) * smoothstep(1.0, 0.6, ringWave);
					float pulse = 0.8 + 0.2 * sin(mod(uTime * 5.0, 6.2831853));
					vec3 ringCol = vec3(3.8, 1.0, 0.12) * pulse;
					vec3 dormantRing = vec3(0.14, 0.08, 0.08);

					gl_FragColor = vec4(mix(dormantRing, ringCol, activeBright), ringAlpha * mix(0.24, 0.85, activeBright));
					${applyTransparentFarFadeGLSL('vWorldPosition', 'gl_FragColor.rgb', 'gl_FragColor.a')}
					#include <colorspace_fragment>
				}
			`,
			side: DoubleSide,
			transparent: true,
			depthWrite: false
		});
	}

	private createJumpableObstacles(bldgs: BuildingFootprint[]): void {
		this.obstaclePlacements = generateObstaclePlacements(
			bldgs,
			this.speedpadPlacements,
			DEFAULT_OBSTACLE_COUNT,
			SEED_OBSTACLE_PLACEMENT
		);

		const count = this.obstaclePlacements.length;
		if (count === 0) return;

		// 1. Shaders & Materials
		this.obstacleCoreShaderMat = this.createObstacleCoreShader();
		this.obstacleRingShaderMat = this.createObstacleRingShader();

		const baseMat = attachFarSkyboxFade(new MeshBasicMaterial({
			color: new Color(0x0f1522),
			transparent: true,
			opacity: 1.0,
			depthWrite: true
		}), true);
		this.obstacleBaseMat = baseMat;

		const pylonMat = attachFarSkyboxFade(new MeshBasicMaterial({
			color: new Color(0x242d3e),
			transparent: true,
			opacity: 1.0,
			depthWrite: true
		}), true);
		this.obstaclePylonMat = pylonMat;

		// 2. Geometries
		const baseGeom = new CylinderGeometry(1.85, 2.15, 0.22, 8);
		const pylonGeom = new BoxGeometry(0.36, 1.25, 0.36);
		const pylonTipGeom = new BoxGeometry(0.24, 0.12, 0.24);
		const bladeGeom = new BoxGeometry(2.7, 0.65, 0.08);
		const diamondGeom = new OctahedronGeometry(0.55, 0);
		const ringGeom = new RingGeometry(1.6, 2.25, 32);

		// 3. Instanced Meshes (charge pads remain lit at all times while powered)
		const baseMesh = new InstancedMesh(baseGeom, baseMat, count);
		const pylonMesh = new InstancedMesh(pylonGeom, pylonMat, count * 4);
		const pylonTipMesh = new InstancedMesh(pylonTipGeom, this.obstacleCoreShaderMat, count * 4);
		const bladeMesh = new InstancedMesh(bladeGeom, this.obstacleCoreShaderMat, count * 2);
		const diamondMesh = new InstancedMesh(diamondGeom, this.obstacleCoreShaderMat, count);
		const ringMesh = new InstancedMesh(ringGeom, this.obstacleRingShaderMat, count);

		const dummy = new Matrix4();
		const posVec = new Vector3();
		const quat = new Quaternion();
		const euler = new Euler();
		const scaleVec = new Vector3(1, 1, 1);

		let pylonIdx = 0;
		let bladeIdx = 0;

		const pylonOffsets = [
			[-1.2, -1.2],
			[1.2, -1.2],
			[-1.2, 1.2],
			[1.2, 1.2]
		];

		for (let i = 0; i < count; i++) {
			const obs = this.obstaclePlacements[i];

			// Base plate: Y = 0.11
			posVec.set(obs.worldX, 0.11, obs.worldZ);
			euler.set(0, Math.PI / 8, 0);
			quat.setFromEuler(euler);
			dummy.compose(posVec, quat, scaleVec);
			baseMesh.setMatrixAt(i, dummy);

			// Ground hazard ring: Y = 0.03, flat on ground
			posVec.set(obs.worldX, 0.03, obs.worldZ);
			euler.set(-Math.PI / 2, 0, 0);
			quat.setFromEuler(euler);
			dummy.compose(posVec, quat, scaleVec);
			ringMesh.setMatrixAt(i, dummy);

			// 4 Emitter Pylons and glowing tips
			for (let p = 0; p < 4; p++) {
				const [ox, oz] = pylonOffsets[p];
				// Tower body
				posVec.set(obs.worldX + ox, 0.625, obs.worldZ + oz);
				quat.identity();
				dummy.compose(posVec, quat, scaleVec);
				pylonMesh.setMatrixAt(pylonIdx, dummy);

				// Glowing emitter tip on pylon apex (Y = 1.26)
				posVec.set(obs.worldX + ox, 1.26, obs.worldZ + oz);
				dummy.compose(posVec, quat, scaleVec);
				pylonTipMesh.setMatrixAt(pylonIdx, dummy);
				pylonIdx++;
			}

			// Crossed Laser Blades forming X: Y = 0.72, rotated at +45 deg and -45 deg
			posVec.set(obs.worldX, 0.72, obs.worldZ);
			euler.set(0, Math.PI / 4, 0);
			quat.setFromEuler(euler);
			dummy.compose(posVec, quat, scaleVec);
			bladeMesh.setMatrixAt(bladeIdx++, dummy);

			euler.set(0, -Math.PI / 4, 0);
			quat.setFromEuler(euler);
			dummy.compose(posVec, quat, scaleVec);
			bladeMesh.setMatrixAt(bladeIdx++, dummy);

			// Floating Central Plasma Diamond: Y = 0.85
			posVec.set(obs.worldX, 0.85, obs.worldZ);
			quat.identity();
			dummy.compose(posVec, quat, scaleVec);
			diamondMesh.setMatrixAt(i, dummy);
		}

		baseMesh.instanceMatrix.needsUpdate = true;
		pylonMesh.instanceMatrix.needsUpdate = true;
		pylonTipMesh.instanceMatrix.needsUpdate = true;
		bladeMesh.instanceMatrix.needsUpdate = true;
		diamondMesh.instanceMatrix.needsUpdate = true;
		ringMesh.instanceMatrix.needsUpdate = true;

		baseMesh.renderOrder = 3;
		ringMesh.renderOrder = 3;

		this.obstaclePadMeshes = [baseMesh, pylonMesh, pylonTipMesh, bladeMesh, diamondMesh, ringMesh];

		this.obstaclePadGroup.add(baseMesh);
		this.obstaclePadGroup.add(pylonMesh);
		this.obstaclePadGroup.add(pylonTipMesh);
		this.obstaclePadGroup.add(bladeMesh);
		this.obstaclePadGroup.add(diamondMesh);
		this.obstaclePadGroup.add(ringMesh);

		// Initialize floating magnetic point pickups above obstacles
		this.magBeamShaderMat = this.createMagBeamShader();
		this.magCoreShaderMat = this.createMagCoreShader();
		this.magRingShaderMat = this.createMagRingShader();

		const magBeamGeom = new CylinderGeometry(1.20, 1.20, 5.70, 14, 8, true);
		magBeamGeom.translate(0, 2.85, 0); // Spans from 0.0 to 5.70 in local Y

		const magCoreGeom = new SphereGeometry(2.08, 16, 12);
		magCoreGeom.computeVertexNormals();

		const magRingGeom = new TorusGeometry(2.70, 0.15, 6, 22);
		magRingGeom.computeVertexNormals();

		const magRingBGeom = new TorusGeometry(3.00, 0.14, 6, 22);
		magRingBGeom.computeVertexNormals();

		this.magBeamMesh = new InstancedMesh(magBeamGeom, this.magBeamShaderMat, count);
		this.magCoreMesh = new InstancedMesh(magCoreGeom, this.magCoreShaderMat, count);
		this.magRingMesh = new InstancedMesh(magRingGeom, this.magRingShaderMat, count);
		this.magRingBMesh = new InstancedMesh(magRingBGeom, this.magRingShaderMat, count);

		this.magBeamMesh.frustumCulled = false;
		this.magCoreMesh.frustumCulled = false;
		this.magRingMesh.frustumCulled = false;
		this.magRingBMesh.frustumCulled = false;
		this.magBeamMesh.renderOrder = 4;
		this.magCoreMesh.renderOrder = 4;
		this.magRingMesh.renderOrder = 4;
		this.magRingBMesh.renderOrder = 4;

		this.obstaclePickupInstances = [];
		for (let i = 0; i < count; i++) {
			const obs = this.obstaclePlacements[i];
			const phaseOffset = (i * 1.6180339887) % (Math.PI * 2);
			const spawnDelay = i < MAGNETIC_CHARGE_SPAWN_DELAYS.length ? MAGNETIC_CHARGE_SPAWN_DELAYS[i] : 0.0;
			this.obstaclePickupInstances.push({
				obstacle: obs,
				index: i,
				phaseOffset,
				spawnDelay,
				spawned: true,
				appearing: false,
				appearTimer: 0.0,
				collected: false,
				animating: false,
				visible: true,
				dissolveTimer: 0.0,
				rotX: 0.0,
				rotY: 0.0,
				rotZ: 0.0
			});

			posVec.set(obs.worldX, 1.15, obs.worldZ);
			quat.identity();
			dummy.compose(posVec, quat, scaleVec);
			this.magBeamMesh.setMatrixAt(i, dummy);

			posVec.set(obs.worldX, 6.85, obs.worldZ);
			dummy.compose(posVec, quat, scaleVec);
			this.magCoreMesh.setMatrixAt(i, dummy);
			this.magRingMesh.setMatrixAt(i, dummy);
			this.magRingBMesh.setMatrixAt(i, dummy);
		}

		this.magBeamMesh.instanceMatrix.needsUpdate = true;
		this.magCoreMesh.instanceMatrix.needsUpdate = true;
		this.magRingMesh.instanceMatrix.needsUpdate = true;
		this.magRingBMesh.instanceMatrix.needsUpdate = true;

		this.obstacleGroup.add(this.magBeamMesh);
		this.obstacleGroup.add(this.magCoreMesh);
		this.obstacleGroup.add(this.magRingMesh);
		this.obstacleGroup.add(this.magRingBMesh);

		this.initVehicleKeyVisuals();
	}

	// --------------------------------------------------------------------------------
	// Shaders for Powerful Magnetic Force Field & Levitating Point Relic
	// --------------------------------------------------------------------------------
	private createMagBeamShader(): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: {
				uTime: { value: 0.0 }
			},
			vertexShader: `
				precision highp float;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec2 vUv;
				uniform float uTime;

				void main() {
					vUv = uv;
					// Hyperboloid magnetic waist pinch: pinched at center waist, flaring at ends
					float waist = 1.0 - 0.44 * sin(uv.y * 3.14159265);
					// High-speed electromagnetic induction flutter
					float ripple = sin(position.y * 12.0 - mod(uTime * 14.0, 6.2831853)) * 0.035;
					vec3 deformedPos = vec3(position.x * waist + normal.x * ripple, position.y, position.z * waist + normal.z * ripple);

					#ifdef USE_INSTANCING
						vec4 worldPos = modelMatrix * instanceMatrix * vec4(deformedPos, 1.0);
						mat3 normalMat = mat3(modelMatrix * instanceMatrix);
					#else
						vec4 worldPos = modelMatrix * vec4(deformedPos, 1.0);
						mat3 normalMat = mat3(modelMatrix);
					#endif
					vWorldPosition = worldPos.xyz;
					vec3 rawNorm = normalMat * normal;
					vNormal = length(rawNorm) > 1e-5 ? normalize(rawNorm) : vec3(0.0, 1.0, 0.0);
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;

				uniform float uTime;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec2 vUv;

				void main() {
					float angle = (vUv.x - 0.5) * 6.2831853;
					float t16 = mod(uTime * 16.0, 6.2831853);
					float t22 = mod(uTime * 22.0, 6.2831853);
					// Counter-spiraling magnetic flux lines
					float fluxA = pow(0.5 + 0.5 * sin(angle * 4.0 + vUv.y * 14.0 - t16), 6.0);
					float fluxB = pow(0.5 + 0.5 * sin(-angle * 4.0 + vUv.y * 14.0 - t16), 6.0);
					float fluxLines = max(fluxA, fluxB);

					// Upward magnetic induction pulses
					float pulse = pow(0.5 + 0.5 * sin(vUv.y * 18.0 - t22), 4.0);

					// Crackling electric arcs along field lines
					float arcNoise = fract(sin(dot(floor(vec2(vUv.x * 24.0, vUv.y * 10.0 + mod(uTime * 18.0, 100.0))), vec2(12.9898, 78.233))) * 43758.5453);
					float arc = step(0.92, arcNoise) * 0.8;

					// Fresnel rim glow
					vec3 camDir = normalize(cameraPosition - vWorldPosition);
					float fresnel = pow(1.0 - max(0.0, abs(dot(vNormal, camDir))), 2.4);

					// Gradient from neon cyan at obstacle base to electric magenta at point relic
					vec3 fluxColor = mix(vec3(0.05, 0.75, 1.10), vec3(0.95, 0.25, 0.90), vUv.y);
					vec3 col = fluxColor * (0.35 + fluxLines * 0.50 + pulse * 0.30) + vec3(0.70, 0.90, 1.20) * (arc * 0.45 + fresnel * 0.30);

					// More transparent magnetic force field: delicate ambient veil with glowing flux lines and arcs
					float alpha = clamp(0.06 + fresnel * 0.28 + fluxLines * 0.24 + pulse * 0.16 + arc * 0.28, 0.0, 0.42);

					col = min(col, vec3(1.45));

					gl_FragColor = vec4(col, alpha);
					${applyTransparentFarFadeGLSL('vWorldPosition', 'gl_FragColor.rgb', 'gl_FragColor.a')}
				}
			`,
			transparent: true,
			depthWrite: false,
			side: DoubleSide
		});
	}

	private createMagCoreShader(): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: addFarSkyboxUniforms({
				uTime: { value: 0.0 }
			}),
			vertexShader: `
				precision highp float;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec3 vLocalPosition;
				uniform float uTime;

				void main() {
					vLocalPosition = position;
					// High-frequency magnetic Lorentz surface flutter
					float disp = sin(position.y * 14.0 + mod(uTime * 10.0, 6.2831853)) * cos(position.x * 14.0 + mod(uTime * 8.0, 6.2831853)) * 0.035;
					vec3 deformedPos = position + normal * disp;

					#ifdef USE_INSTANCING
						vec4 worldPos = modelMatrix * instanceMatrix * vec4(deformedPos, 1.0);
						mat3 normalMat = mat3(modelMatrix * instanceMatrix);
					#else
						vec4 worldPos = modelMatrix * vec4(deformedPos, 1.0);
						mat3 normalMat = mat3(modelMatrix);
					#endif
					vWorldPosition = worldPos.xyz;
					vec3 rawNorm = normalMat * normal;
					vNormal = length(rawNorm) > 1e-5 ? normalize(rawNorm) : vec3(0.0, 1.0, 0.0);
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;

				uniform float uTime;
				${FAR_SKYBOX_UNIFORMS_GLSL}
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec3 vLocalPosition;

				void main() {
					// Directional lighting vector for 3D round spherical depth and form
					vec3 lightDir = normalize(vec3(0.4, 0.8, 0.5));
					float diff = 0.40 + 0.60 * max(0.0, dot(vNormal, lightDir));

					// Deep, highly saturated yellow core (radiant electric gold and warm solar amber)
					vec3 radiantGold = vec3(1.45, 1.05, 0.08);
					vec3 warmAmber   = vec3(1.35, 0.78, 0.04);
					float t = 0.5 + 0.5 * sin(mod(uTime * 2.8, 6.2831853) + vWorldPosition.y * 0.6);
					vec3 coreCol = mix(radiantGold, warmAmber, t);

					// Pulsing magnetic latitude energy seams (high-voltage yellow / solar flare)
					float lat = sin(vLocalPosition.y * 22.0 + mod(uTime * 6.0, 6.2831853));
					float band = smoothstep(0.45, 0.88, lat);
					vec3 seamCol = vec3(1.65, 1.25, 0.12);

					// Saturated yellow chromatic rim highlight (no white wash-out)
					vec3 camDir = normalize(cameraPosition - vWorldPosition);
					float fresnel = pow(1.0 - max(0.0, abs(dot(vNormal, camDir))), 2.4);
					vec3 rimCol = vec3(1.50, 1.15, 0.10);

					vec3 col = (coreCol * diff * 0.85) + (seamCol * band * 0.45) + (rimCol * fresnel * 0.40);

					// Controlled peak bounded to preserve rich yellow saturation without clipping into white
					col = min(col, vec3(1.75, 1.40, 0.20));
					${applyOpaqueFarSkyboxGLSL('vWorldPosition', 'col')}

					gl_FragColor = vec4(col, 1.0);
				}
			`
		});
	}

	private createMagRingShader(): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: {
				uTime: { value: 0.0 }
			},
			vertexShader: `
				precision highp float;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec2 vUv;
				uniform float uTime;

				void main() {
					vUv = uv;
					#ifdef USE_INSTANCING
						vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
						mat3 normalMat = mat3(modelMatrix * instanceMatrix);
					#else
						vec4 worldPos = modelMatrix * vec4(position, 1.0);
						mat3 normalMat = mat3(modelMatrix);
					#endif
					vWorldPosition = worldPos.xyz;
					vec3 rawNorm = normalMat * normal;
					vNormal = length(rawNorm) > 1e-5 ? normalize(rawNorm) : vec3(0.0, 1.0, 0.0);
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;

				uniform float uTime;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec2 vUv;

				void main() {
					// Rapidly orbiting magnetic induction waves
					float wave = pow(0.5 + 0.5 * sin(vUv.x * 12.56637 - mod(uTime * 16.0, 6.2831853)), 3.5);
					vec3 camDir = normalize(cameraPosition - vWorldPosition);
					float fresnel = pow(1.0 - max(0.0, abs(dot(vNormal, camDir))), 1.6);

					// Highly saturated neon cyan into radiant electric solar gold
					vec3 cyanRing = vec3(0.15, 1.15, 2.40);
					vec3 goldRing = vec3(2.40, 1.30, 0.15);
					vec3 ringCol = mix(cyanRing, goldRing, wave);

					vec3 col = ringCol * (1.15 + wave * 0.95) + vec3(0.90, 1.35, 2.30) * (fresnel * 0.80);

					// Elevated peak luminance for radiant neon bloom corona
					col = min(col, vec3(3.5));

					gl_FragColor = vec4(col, 0.95);
					${applyTransparentFarFadeGLSL('vWorldPosition', 'gl_FragColor.rgb', 'gl_FragColor.a')}
				}
			`,
			transparent: true,
			depthWrite: false
		});
	}

	// --------------------------------------------------------------------------------
	// Redesigned ~22m Segmented Cyber-Antenna Spires with Pulsing HDR Beacon Light on Top
	// --------------------------------------------------------------------------------
	private createSpirePylonShader(): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: addFarSkyboxUniforms({
				uTime: { value: 0.0 }
			}),
			vertexShader: `
				precision highp float;
				#ifdef USE_INSTANCING
					attribute float aSpireDim;
				#endif
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying float vLocalY;
				varying float vSpireDim;

				void main() {
					vLocalY = position.y;
					#ifdef USE_INSTANCING
						vSpireDim = aSpireDim;
						vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
						mat3 normalMat = mat3(modelMatrix * instanceMatrix);
					#else
						vSpireDim = 0.0;
						vec4 worldPos = modelMatrix * vec4(position, 1.0);
						mat3 normalMat = mat3(modelMatrix);
					#endif
					vWorldPosition = worldPos.xyz;
					vec3 rawNorm = normalMat * normal;
					vNormal = length(rawNorm) > 1e-5 ? normalize(rawNorm) : vec3(0.0, 1.0, 0.0);
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;

				uniform float uTime;
				${FAR_SKYBOX_UNIFORMS_GLSL}
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying float vLocalY;
				varying float vSpireDim;

				void main() {
					if (vWorldPosition.y < -0.02) discard;
					float bright = 1.0 - clamp(vSpireDim, 0.0, 1.0) * 0.85;
					vec3 camDir = normalize(cameraPosition - vWorldPosition);
					float fresnel = pow(1.0 - max(0.0, abs(dot(vNormal, camDir))), 2.2);
					float diffuse = 0.45 + 0.55 * abs(dot(vNormal, normalize(vec3(0.5, 0.7, 0.4))));

					// Segmented metallic titanium chassis with glowing cyan seam collars
					float segBand = smoothstep(0.92, 0.995, cos(vLocalY * 1.95));
					float upPulse = 0.72 + 0.28 * sin(vLocalY * 0.8 - mod(uTime * 4.5, 6.2831853));

					vec3 gunmetal = vec3(0.11, 0.16, 0.26) * diffuse;
					vec3 cyanSeam = vec3(0.20, 1.35, 1.75) * (segBand * upPulse + fresnel * 0.55);
					vec3 col = mix(gunmetal * 0.45, gunmetal + cyanSeam, bright);

					${applyOpaqueFarSkyboxGLSL('vWorldPosition', 'col')}
					gl_FragColor = vec4(col, 1.0);
					#include <colorspace_fragment>
				}
			`,
			side: FrontSide
		});
	}

	private createPickupBeamShader(): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: {
				uTime: { value: 0.0 }
			},
			vertexShader: `
				precision highp float;
				#ifdef USE_INSTANCING
					attribute float aSpireDim;
				#endif
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec2 vUv;
				varying float vSpireDim;

				void main() {
					vUv = uv;
					#ifdef USE_INSTANCING
						vSpireDim = aSpireDim;
						vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
						mat3 normalMat = mat3(modelMatrix * instanceMatrix);
					#else
						vSpireDim = 0.0;
						vec4 worldPos = modelMatrix * vec4(position, 1.0);
						mat3 normalMat = mat3(modelMatrix);
					#endif
					vWorldPosition = worldPos.xyz;
					vec3 rawNorm = normalMat * normal;
					vNormal = length(rawNorm) > 1e-5 ? normalize(rawNorm) : vec3(0.0, 1.0, 0.0);
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;

				uniform float uTime;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec2 vUv;
				varying float vSpireDim;

				void main() {
					if (vWorldPosition.y < -0.02) discard;
					float dim = clamp(vSpireDim, 0.0, 1.0);
					float bright = 1.0 - dim * 0.88;
					float h = vUv.y * 20.5;
					float angle = (vUv.x - 0.5) * 6.2831853;

					// 4 crisp vertical energy conduit rails ascending into the top beacon
					float railMask = pow(0.5 + 0.5 * cos(angle * 4.0), 8.0);
					float upWave = pow(0.5 + 0.5 * sin(h * 0.85 - mod(uTime * 6.0, 6.2831853)), 3.0);
					float helixTime = mod(uTime * 4.2, 6.2831853);
					float helix = pow(0.5 + 0.5 * sin(angle * 2.0 + h * 0.65 - helixTime), 5.0);

					vec3 camDir = normalize(cameraPosition - vWorldPosition);
					float fresnel = pow(1.0 - max(0.0, abs(dot(vNormal, camDir))), 2.2);

					vec3 solarGold = vec3(1.85, 1.35, 0.22);
					vec3 diamondCyan = vec3(0.22, 1.55, 1.75);
					vec3 baseCol = mix(diamondCyan, solarGold, railMask * 0.72 + upWave * 0.28);
					vec3 col = baseCol * (0.35 + railMask * (0.95 + upWave * 0.85) + helix * 0.45 + fresnel * 0.45) * bright;

					float alpha = clamp((0.18 + railMask * 0.62 + upWave * 0.22 + helix * 0.25 + fresnel * 0.25) * mix(1.0, 0.28, dim), 0.0, 0.94);
					gl_FragColor = vec4(col, alpha);
					${applyTransparentFarFadeGLSL('vWorldPosition', 'gl_FragColor.rgb', 'gl_FragColor.a')}
					#include <colorspace_fragment>
				}
			`,
			side: DoubleSide,
			transparent: true,
			depthWrite: false
		});
	}

	private createSpireBeaconShader(): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: addFarSkyboxUniforms({
				uTime: { value: 0.0 }
			}),
			vertexShader: `
				precision highp float;
				#ifdef USE_INSTANCING
					attribute float aSpireDim;
				#endif
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying float vSpireDim;

				void main() {
					#ifdef USE_INSTANCING
						vSpireDim = aSpireDim;
						vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
						mat3 normalMat = mat3(modelMatrix * instanceMatrix);
					#else
						vSpireDim = 0.0;
						vec4 worldPos = modelMatrix * vec4(position, 1.0);
						mat3 normalMat = mat3(modelMatrix);
					#endif
					vWorldPosition = worldPos.xyz;
					vec3 rawNorm = normalMat * normal;
					vNormal = length(rawNorm) > 1e-5 ? normalize(rawNorm) : vec3(0.0, 1.0, 0.0);
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;

				uniform float uTime;
				${FAR_SKYBOX_UNIFORMS_GLSL}
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying float vSpireDim;

				void main() {
					if (vWorldPosition.y < -0.02) discard;
					float dim = clamp(vSpireDim, 0.0, 1.0);
					vec3 camDir = normalize(cameraPosition - vWorldPosition);
					float centerHot = max(0.2, abs(dot(vNormal, camDir)));
					float pulse = pow(0.5 + 0.5 * sin(mod(uTime * 4.5, 6.2831853) + vWorldPosition.x * 0.13 + vWorldPosition.z * 0.17), 2.2);

					vec3 activeCol = mix(vec3(1.85, 1.42, 0.24), vec3(2.8, 2.7, 2.4), centerHot * 0.65) * (1.25 + 1.85 * pulse);
					vec3 roofStrobeCol = vec3(1.35, 0.28, 0.45) * (0.28 + 0.72 * pulse);
					vec3 col = mix(activeCol, roofStrobeCol, dim);

					${applyOpaqueFarSkyboxGLSL('vWorldPosition', 'col')}
					gl_FragColor = vec4(col, 1.0);
					#include <colorspace_fragment>
				}
			`,
			side: FrontSide
		});
	}

	private createSpireRingShader(): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: {
				uTime: { value: 0.0 }
			},
			vertexShader: `
				precision highp float;
				#ifdef USE_INSTANCING
					attribute float aSpireDim;
				#endif
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec2 vUv;
				varying float vSpireDim;

				void main() {
					vUv = uv;
					#ifdef USE_INSTANCING
						vSpireDim = aSpireDim;
						vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
						mat3 normalMat = mat3(modelMatrix * instanceMatrix);
					#else
						vSpireDim = 0.0;
						vec4 worldPos = modelMatrix * vec4(position, 1.0);
						mat3 normalMat = mat3(modelMatrix);
					#endif
					vWorldPosition = worldPos.xyz;
					vec3 rawNorm = normalMat * normal;
					vNormal = length(rawNorm) > 1e-5 ? normalize(rawNorm) : vec3(0.0, 1.0, 0.0);
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;

				uniform float uTime;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec2 vUv;
				varying float vSpireDim;

				void main() {
					if (vWorldPosition.y < -0.02) discard;
					float dim = clamp(vSpireDim, 0.0, 1.0);
					float bright = 1.0 - dim * 0.85;
					float wave = pow(0.5 + 0.5 * sin(vUv.x * 12.56637 - mod(uTime * 10.0, 6.2831853)), 3.0);
					vec3 camDir = normalize(cameraPosition - vWorldPosition);
					float fresnel = pow(1.0 - max(0.0, abs(dot(vNormal, camDir))), 1.8);

					vec3 cyanCol = vec3(0.20, 1.35, 1.95);
					vec3 goldCol = vec3(2.15, 1.45, 0.20);
					vec3 col = (mix(cyanCol, goldCol, wave) * (0.95 + wave * 0.85) + vec3(0.9, 1.4, 1.8) * (fresnel * 0.55)) * bright;

					float alpha = mix(0.92, 0.25, dim);
					gl_FragColor = vec4(col, alpha);
					${applyTransparentFarFadeGLSL('vWorldPosition', 'gl_FragColor.rgb', 'gl_FragColor.a')}
					#include <colorspace_fragment>
				}
			`,
			transparent: true,
			depthWrite: false
		});
	}

	// Colored Mini-Game Spire Shaders (per-instance RGB vehicle color via aSpireColor)
	private createMinigameSpirePylonShader(): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: addFarSkyboxUniforms({
				uTime: { value: 0.0 }
			}),
			vertexShader: `
				precision highp float;
				attribute vec3 aSpireColor;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying float vLocalY;
				varying vec3 vSpireColor;

				void main() {
					vLocalY = position.y;
					vSpireColor = aSpireColor;
					vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
					mat3 normalMat = mat3(modelMatrix * instanceMatrix);
					vWorldPosition = worldPos.xyz;
					vec3 rawNorm = normalMat * normal;
					vNormal = length(rawNorm) > 1e-5 ? normalize(rawNorm) : vec3(0.0, 1.0, 0.0);
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;
				uniform float uTime;
				${FAR_SKYBOX_UNIFORMS_GLSL}
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying float vLocalY;
				varying vec3 vSpireColor;

				void main() {
					if (vWorldPosition.y < -0.02) discard;
					vec3 camDir = normalize(cameraPosition - vWorldPosition);
					float fresnel = pow(1.0 - max(0.0, abs(dot(vNormal, camDir))), 2.0);
					float diffuse = 0.45 + 0.55 * abs(dot(vNormal, normalize(vec3(0.5, 0.7, 0.4))));
					float segBand = smoothstep(0.90, 0.995, cos(vLocalY * 1.95));
					float upPulse = 0.78 + 0.28 * sin(vLocalY * 0.8 - mod(uTime * 5.0, 6.2831853));

					vec3 gunmetal = vec3(0.08, 0.11, 0.17) * diffuse + vSpireColor * (0.22 * diffuse);
					vec3 neonSeam = vSpireColor * 2.35 * (segBand * upPulse + fresnel * 0.72);
					vec3 col = gunmetal + neonSeam;
					${applyOpaqueFarSkyboxGLSL('vWorldPosition', 'col')}
					gl_FragColor = vec4(col, 1.0);
					#include <colorspace_fragment>
				}
			`,
			side: FrontSide
		});
	}

	private createMinigameSpireBeamShader(): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: {
				uTime: { value: 0.0 }
			},
			vertexShader: `
				precision highp float;
				attribute vec3 aSpireColor;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec2 vUv;
				varying vec3 vSpireColor;

				void main() {
					vUv = uv;
					vSpireColor = aSpireColor;
					vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
					mat3 normalMat = mat3(modelMatrix * instanceMatrix);
					vWorldPosition = worldPos.xyz;
					vec3 rawNorm = normalMat * normal;
					vNormal = length(rawNorm) > 1e-5 ? normalize(rawNorm) : vec3(0.0, 1.0, 0.0);
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;
				uniform float uTime;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec2 vUv;
				varying vec3 vSpireColor;

				void main() {
					if (vWorldPosition.y < -0.02) discard;
					float h = vUv.y * 20.5;
					float angle = (vUv.x - 0.5) * 6.2831853;
					float railMask = pow(0.5 + 0.5 * cos(angle * 4.0), 8.0);
					float upWave = pow(0.5 + 0.5 * sin(h * 0.85 - mod(uTime * 6.5, 6.2831853)), 3.0);
					float helix = pow(0.5 + 0.5 * sin(angle * 2.0 + h * 0.65 - mod(uTime * 4.5, 6.2831853)), 5.0);
					vec3 camDir = normalize(cameraPosition - vWorldPosition);
					float fresnel = pow(1.0 - max(0.0, abs(dot(vNormal, camDir))), 2.0);

					vec3 coreTint = mix(vSpireColor * 2.1, vec3(2.2), railMask * 0.25 + upWave * 0.2);
					vec3 col = coreTint * (0.42 + railMask * (1.05 + upWave * 0.90) + helix * 0.55 + fresnel * 0.55);
					float alpha = clamp(0.24 + railMask * 0.64 + upWave * 0.24 + helix * 0.26 + fresnel * 0.26, 0.0, 0.96);
					gl_FragColor = vec4(col, alpha);
					${applyTransparentFarFadeGLSL('vWorldPosition', 'gl_FragColor.rgb', 'gl_FragColor.a')}
					#include <colorspace_fragment>
				}
			`,
			side: DoubleSide,
			transparent: true,
			depthWrite: false
		});
	}

	private createMinigameSpireBeaconShader(): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: addFarSkyboxUniforms({
				uTime: { value: 0.0 }
			}),
			vertexShader: `
				precision highp float;
				attribute vec3 aSpireColor;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec3 vSpireColor;

				void main() {
					vSpireColor = aSpireColor;
					vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
					mat3 normalMat = mat3(modelMatrix * instanceMatrix);
					vWorldPosition = worldPos.xyz;
					vec3 rawNorm = normalMat * normal;
					vNormal = length(rawNorm) > 1e-5 ? normalize(rawNorm) : vec3(0.0, 1.0, 0.0);
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;
				uniform float uTime;
				${FAR_SKYBOX_UNIFORMS_GLSL}
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec3 vSpireColor;

				void main() {
					if (vWorldPosition.y < -0.02) discard;
					vec3 camDir = normalize(cameraPosition - vWorldPosition);
					float centerHot = max(0.2, abs(dot(vNormal, camDir)));
					float pulse = pow(0.5 + 0.5 * sin(mod(uTime * 5.2, 6.2831853) + vWorldPosition.x * 0.13 + vWorldPosition.z * 0.17), 2.0);
					vec3 col = mix(vSpireColor * 2.5, vec3(2.9), centerHot * 0.42) * (1.35 + 1.85 * pulse);
					${applyOpaqueFarSkyboxGLSL('vWorldPosition', 'col')}
					gl_FragColor = vec4(col, 1.0);
					#include <colorspace_fragment>
				}
			`,
			side: FrontSide
		});
	}

	private createMinigameSpireRingShader(): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: {
				uTime: { value: 0.0 }
			},
			vertexShader: `
				precision highp float;
				attribute vec3 aSpireColor;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec2 vUv;
				varying vec3 vSpireColor;

				void main() {
					vUv = uv;
					vSpireColor = aSpireColor;
					vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
					mat3 normalMat = mat3(modelMatrix * instanceMatrix);
					vWorldPosition = worldPos.xyz;
					vec3 rawNorm = normalMat * normal;
					vNormal = length(rawNorm) > 1e-5 ? normalize(rawNorm) : vec3(0.0, 1.0, 0.0);
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;
				uniform float uTime;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec2 vUv;
				varying vec3 vSpireColor;

				void main() {
					if (vWorldPosition.y < -0.02) discard;
					float wave = pow(0.5 + 0.5 * sin(vUv.x * 12.56637 - mod(uTime * 10.5, 6.2831853)), 3.0);
					vec3 camDir = normalize(cameraPosition - vWorldPosition);
					float fresnel = pow(1.0 - max(0.0, abs(dot(vNormal, camDir))), 1.8);
					vec3 col = vSpireColor * (1.55 + wave * 1.45) + vec3(0.95) * (fresnel * 0.55 + wave * 0.35);
					gl_FragColor = vec4(col, 0.94);
					${applyTransparentFarFadeGLSL('vWorldPosition', 'gl_FragColor.rgb', 'gl_FragColor.a')}
					#include <colorspace_fragment>
				}
			`,
			transparent: true,
			depthWrite: false
		});
	}

	private setMinigameSpireStaticMatrix(idx: number, worldX: number, y: number, worldZ: number, visible: boolean, scale = 1.0): void {
		if (!visible) {
			for (let m = 0; m < this.minigameStaticInstMeshes.length; m++) {
				this.minigameStaticInstMeshes[m].setMatrixAt(idx, _pickupZeroMat);
			}
			for (let m = 0; m < this.minigameDynamicInstMeshes.length; m++) {
				this.minigameDynamicInstMeshes[m].setMatrixAt(idx, _pickupZeroMat);
			}
			return;
		}
		_pickupPos.set(worldX, y, worldZ);
		_pickupQuat.identity();
		_pickupScale.set(scale, scale, scale);
		_pickupMat.compose(_pickupPos, _pickupQuat, _pickupScale);
		for (let m = 0; m < this.minigameStaticInstMeshes.length; m++) {
			this.minigameStaticInstMeshes[m].setMatrixAt(idx, _pickupMat);
		}
	}

	private createPointPickups(_bldgs: BuildingFootprint[]): void {
		// White spires removed; colored spire pool (up to 16) powers both perimeter mini-games and final center restore spires
		this.pickupPlacements = [];
		this.pickupInstances = [];
		this.spireDimAttributes = [];

		this.pickupPylonShaderMat = this.createSpirePylonShader();
		this.pickupBeamShaderMat = this.createPickupBeamShader();
		this.pickupJewelShaderMat = this.createSpireBeaconShader();
		this.pickupRingShaderMat = this.createSpireRingShader();
		this.pickupCoreShaderMat = this.pickupPylonShaderMat;

		// Build merged ~22m segmented tapered cyber-antenna pylon
		const segParts: { geom: BufferGeometry; matrix: Matrix4 }[] = [];
		const pushSeg = (geom: BufferGeometry, centerY: number): void => {
			segParts.push({ geom, matrix: new Matrix4().makeTranslation(0, centerY, 0) });
		};
		pushSeg(new CylinderGeometry(1.15, 1.48, 2.2, 8), 1.1);
		pushSeg(new CylinderGeometry(0.62, 1.02, 7.2, 8), 5.8);
		pushSeg(new CylinderGeometry(0.32, 0.56, 7.2, 8), 13.0);
		pushSeg(new CylinderGeometry(0.14, 0.28, 3.8, 8), 18.5);
		pushSeg(new CylinderGeometry(0.68, 0.28, 0.55, 12), 20.55);
		const pylonGeom = mergeTransformedGeometries(segParts);
		for (const sp of segParts) sp.geom.dispose();

		const conduitGeom = new CylinderGeometry(0.36, 1.22, 20.2, 12, 1, true);
		conduitGeom.translate(0, 10.3, 0);

		const beaconGeom = new SphereGeometry(0.76, 16, 12);
		beaconGeom.translate(0, 21.35, 0);

		const ringLowerGeom = new TorusGeometry(2.15, 0.22, 10, 24);
		ringLowerGeom.rotateX(Math.PI / 4);

		const ringUpperGeom = new TorusGeometry(2.15, 0.22, 10, 24);
		ringUpperGeom.rotateX(-Math.PI / 4);

		this.pickupGeoms = {
			pylon: pylonGeom,
			conduit: conduitGeom,
			beacon: beaconGeom,
			ringLower: ringLowerGeom,
			ringUpper: ringUpperGeom
		};

		// Objective Spires Pool: 4 in perimeter mini-games, the white ones of the hunt rounds, and the final restore phase
		this.minigamePylonShaderMat = this.createMinigameSpirePylonShader();
		this.minigameBeamShaderMat = this.createMinigameSpireBeamShader();
		this.minigameJewelShaderMat = this.createMinigameSpireBeaconShader();
		this.minigameRingShaderMat = this.createMinigameSpireRingShader();
		this.minigameColorAttributes = [];

		const makeColoredInst = (geom: BufferGeometry, mat: ShaderMaterial, order: number): InstancedMesh => {
			const gClone = geom.clone();
			const colorAttr = new InstancedBufferAttribute(new Float32Array(SPIRE_POOL_SIZE * 3), 3);
			gClone.setAttribute('aSpireColor', colorAttr);
			this.minigameColorAttributes.push(colorAttr);
			const im = new InstancedMesh(gClone, mat, SPIRE_POOL_SIZE);
			im.renderOrder = order;
			im.frustumCulled = false;
			this.spiresGroup.add(im);
			return im;
		};

		const mgPylonInst = makeColoredInst(pylonGeom, this.minigamePylonShaderMat, 4);
		const mgConduitInst = makeColoredInst(conduitGeom, this.minigameBeamShaderMat, 4);
		const mgBeaconInst = makeColoredInst(beaconGeom, this.minigameJewelShaderMat, 4);
		this.minigameStaticInstMeshes = [mgPylonInst, mgConduitInst, mgBeaconInst];

		this.minigameRingLowerInst = makeColoredInst(ringLowerGeom, this.minigameRingShaderMat, 4);
		this.minigameRingUpperInst = makeColoredInst(ringUpperGeom, this.minigameRingShaderMat, 4);
		this.minigameDynamicInstMeshes = [this.minigameRingLowerInst, this.minigameRingUpperInst];

		this.minigameSpireInstances = [];
		for (let i = 0; i < SPIRE_POOL_SIZE; i++) {
			this.minigameSpireInstances.push({
				slot: i,
				ownerId: 0,
				wormCollectedBy: 0,
				colorHex: 0x00ffff,
				claimed: false,
				worldX: 0,
				worldZ: 0,
				visible: false,
				baseOffsetY: -(PICKUP_HEIGHT + 0.5),
				animating: false,
				arcElapsed: 0.0,
				arcStartX: 0,
				arcStartY: 0,
				arcStartZ: 0,
				arcTargetX: 0,
				arcTargetZ: 0,
				targetCollectorSquare: 0,
				targetReactorCore: false,
				flightSoundId: 1000 + i,
				ringRotY: i * 0.7,
				midRaceRising: false,
				riseElapsed: MINIGAME_SPIRE_RISE_DURATION
			});
			this.setMinigameSpireStaticMatrix(i, 0, -(PICKUP_HEIGHT + 0.5), 0, false);
		}
		for (let m = 0; m < this.minigameStaticInstMeshes.length; m++) {
			this.minigameStaticInstMeshes[m].instanceMatrix.needsUpdate = true;
		}
		for (let m = 0; m < this.minigameDynamicInstMeshes.length; m++) {
			this.minigameDynamicInstMeshes[m].instanceMatrix.needsUpdate = true;
		}
	}

	// --------------------------------------------------------------------------------
	// Biological Slinky Grid Worms (pooled Blender SkinnedMesh instances)
	// --------------------------------------------------------------------------------
	private createGridWorms(): void {
		this.wormVisuals = [];
		const targetRingGeom = new RingGeometry(0.62, 1.48, 32);
		targetRingGeom.rotateX(-Math.PI * 0.5);
		const energyRingGeom = new TorusGeometry(1.18, 0.085, 10, 32);
		energyRingGeom.rotateX(Math.PI * 0.5);

		this.spireRiseRings = [];
		for (let i = 0; i < MAX_ROUND_SPIRES; i++) {
			const mat = new MeshBasicMaterial({
				color: 0xffffff,
				transparent: true,
				opacity: 0.9,
				blending: AdditiveBlending,
				depthWrite: false
			});
			const rings: Mesh[] = [];
			for (let r = 0; r < 3; r++) {
				const ring = new Mesh(energyRingGeom, mat);
				ring.visible = false;
				ring.renderOrder = 5;
				this.wormsGroup.add(ring);
				rings.push(ring);
			}
			this.spireRiseRings.push({ rings, mat });
		}

		for (let i = 0; i < MAX_WORMS_PER_ROUND; i++) {
			const root = cloneGltfScene('assets/meshes/gridWorm.gltf?v=worm_v1');
			root.name = `GridWorm_${i}`;
			root.visible = false;

			const boneEntries: { idx: number; obj: Object3D }[] = [];
			const skinMats: MeshStandardMaterial[] = [];
			const ringMats: MeshStandardMaterial[] = [];

			root.traverse((child) => {
				if (child.name.startsWith('WormBone_')) {
					const idx = parseInt(child.name.slice('WormBone_'.length), 10);
					if (Number.isFinite(idx)) {
						boneEntries.push({ idx, obj: child });
					}
				}
				const mesh = child as Mesh;
				if ((mesh as any).isMesh || (mesh as any).isSkinnedMesh) {
					mesh.frustumCulled = false;
					const cloneMat = (m: any): any => {
						if (!m || typeof m.clone !== 'function') return m;
						const cloned = m.clone();
						if (cloned instanceof MeshStandardMaterial) {
							if (cloned.name === 'Mat_WormSkin') {
								cloned.vertexColors = true;
								skinMats.push(cloned);
							} else {
								ringMats.push(cloned);
							}
						}
						return cloned;
					};
					if (Array.isArray(mesh.material)) {
						mesh.material = mesh.material.map(cloneMat);
					} else {
						mesh.material = cloneMat(mesh.material);
					}
				}
			});

			boneEntries.sort((a, b) => a.idx - b.idx);
			const bones = boneEntries.map((e) => e.obj);

			const targetRingMat = new MeshBasicMaterial({
				color: 0xff7a18,
				transparent: true,
				opacity: 0.85,
				side: DoubleSide,
				blending: AdditiveBlending,
				depthWrite: false
			});
			const targetRing = new Mesh(targetRingGeom, targetRingMat);
			targetRing.visible = false;
			targetRing.renderOrder = 3;

			const loopRect = new FloorLoopRect(0xff6a2a);

			this.wormsGroup.add(root);
			this.wormsGroup.add(targetRing);
			this.wormsGroup.add(loopRect.mesh);

			this.wormVisuals.push({
				id: i,
				root,
				bones,
				skinMats,
				ringMats,
				targetRing,
				targetRingMat,
				loopRect,
				lastDirX: 1.0,
				lastDirZ: 0.0
			});
		}
	}

	private poseWormOnBezier(
		vis: GridWormVisual,
		p0: Vector3,
		c0: Vector3,
		c1: Vector3,
		p1: Vector3,
		planeX: number,
		planeZ: number
	): void {
		const bones = vis.bones;
		const count = bones.length;
		if (count < 2) return;

		// Twist-free side axis perpendicular to the arch plane in XZ
		_wormSide.set(-planeZ, 0.0, planeX);
		if (_wormSide.lengthSq() < 1e-6) {
			_wormSide.set(0.0, 0.0, 1.0);
		} else {
			_wormSide.normalize();
		}

		for (let bi = 0; bi < count; bi++) {
			const u = bi / (count - 1);
			const mt = 1.0 - u;
			const mt2 = mt * mt;
			const mt3 = mt2 * mt;
			const u2 = u * u;
			const u3 = u2 * u;

			// Cubic Bezier position
			_wormPos.set(
				mt3 * p0.x + 3.0 * mt2 * u * c0.x + 3.0 * mt * u2 * c1.x + u3 * p1.x,
				mt3 * p0.y + 3.0 * mt2 * u * c0.y + 3.0 * mt * u2 * c1.y + u3 * p1.y,
				mt3 * p0.z + 3.0 * mt2 * u * c0.z + 3.0 * mt * u2 * c1.z + u3 * p1.z
			);

			// Cubic Bezier derivative (spine tangent)
			_wormTan.set(
				3.0 * mt2 * (c0.x - p0.x) + 6.0 * mt * u * (c1.x - c0.x) + 3.0 * u2 * (p1.x - c1.x),
				3.0 * mt2 * (c0.y - p0.y) + 6.0 * mt * u * (c1.y - c0.y) + 3.0 * u2 * (p1.y - c1.y),
				3.0 * mt2 * (c0.z - p0.z) + 6.0 * mt * u * (c1.z - c0.z) + 3.0 * u2 * (p1.z - c1.z)
			);
			if (_wormTan.lengthSq() < 1e-6) {
				_wormTan.set(0.0, 1.0, 0.0);
			} else {
				_wormTan.normalize();
			}

			// Orthonormal right-handed frame with Y = tangent, X ~= sideAxis
			_wormZ.crossVectors(_wormSide, _wormTan);
			if (_wormZ.lengthSq() < 1e-6) {
				_wormZ.set(planeX, 0.0, planeZ).normalize();
			} else {
				_wormZ.normalize();
			}
			_wormX.crossVectors(_wormTan, _wormZ).normalize();
			_wormBasisMat.makeBasis(_wormX, _wormTan, _wormZ);

			const bone = bones[bi];
			bone.position.copy(_wormPos);
			bone.quaternion.setFromRotationMatrix(_wormBasisMat);
		}
	}

	private setWormMaterialGlow(vis: GridWormVisual, glowU: number): void {
		const g = Math.max(0.0, Math.min(1.0, glowU));
		for (let i = 0; i < vis.skinMats.length; i++) {
			const m = vis.skinMats[i];
			m.emissive.lerpColors(_wormBaseSkinEmissive, _wormWhiteColor, g);
			m.emissiveIntensity = MathUtils.lerp(0.28, 4.8, g);
		}
		for (let i = 0; i < vis.ringMats.length; i++) {
			const m = vis.ringMats[i];
			m.emissive.lerpColors(_wormBaseRingEmissive, _wormWhiteColor, g);
			m.emissiveIntensity = MathUtils.lerp(4.2, 6.2, g);
		}
	}

	private updateGridWorms(frameTime: number, viewerPos?: Vector3): void {
		if (!this.wormsGroup || this.wormVisuals.length === 0) return;

		const inWormPhase = this.reactorPhase === REACTOR_PHASE.WORM_ROUND_ACTIVE && this.worms.length > 0;
		this.wormsGroup.visible = inWormPhase;
		if (!inWormPhase) {
			for (let i = 0; i < this.wormVisuals.length; i++) {
				this.wormVisuals[i].loopRect.reset();
			}
			return;
		}

		const byId = new Array<GridWormState | undefined>(MAX_ROUND_SPIRES);
		for (let i = 0; i < this.worms.length; i++) {
			const w = this.worms[i];
			if (w.id >= 0 && w.id < MAX_ROUND_SPIRES) {
				byId[w.id] = w;
				if (w.state === 'transforming') {
					w.transformElapsedSec = Math.min(WORM_TRANSFORM_DURATION_SEC, w.transformElapsedSec + frameTime);
				}
			}
		}
		for (let i = 0; i < this.spireRiseRings.length; i++) {
			this.updateSpireRiseRings(this.spireRiseRings[i], byId[i]);
		}

		for (let i = 0; i < this.wormVisuals.length; i++) {
			const vis = this.wormVisuals[i];
			const w = byId[i];
			if (!w || w.round !== 0 || w.state === 'spire' || w.state === 'collected') {
				vis.root.visible = false;
				vis.targetRing.visible = false;
				vis.loopRect.reset();
				continue;
			}

			const gxX = gridToWorld(w.gx);
			const gxZ = gridToWorld(w.gz);
			const prevX = gridToWorld(w.prevGX);
			const prevZ = gridToWorld(w.prevGZ);

			if (w.state === 'falling') {
				vis.loopRect.reset();
				w.fallElapsedSec += frameTime;
				const dropSec = w.fallElapsedSec - w.fallDelaySec;
				const pulse = 0.55 + 0.45 * Math.sin(this.uTime * 8.5 + w.id * 1.1);

				// Always show pulsing orange landing target ring while worm is scheduled/falling
				vis.targetRing.visible = true;
				vis.targetRing.position.set((gxX + prevX) * 0.5, 0.08, (gxZ + prevZ) * 0.5);

				if (dropSec < 0.0) {
					vis.root.visible = false;
					const preScale = 1.25 + 0.30 * pulse;
					vis.targetRing.scale.set(preScale, 1.0, preScale);
					vis.targetRingMat.opacity = 0.25 + 0.35 * pulse;
					continue;
				}

				const fallU = MathUtils.clamp(dropSec / WORM_FALL_DURATION_SEC, 0.0, 1.0);
				const dropY = 145.0 * (1.0 - fallU);
				const ringScale = MathUtils.lerp(2.1, 0.95, fallU);
				vis.targetRing.scale.set(ringScale, 1.0, ringScale);
				vis.targetRingMat.opacity = MathUtils.lerp(0.35, 0.95, fallU);

				vis.root.visible = true;
				vis.root.position.set(prevX, 0.0, prevZ);
				const relX = gxX - prevX;
				const relZ = gxZ - prevZ;
				const len = Math.hypot(relX, relZ);
				if (len > 0.05) {
					vis.lastDirX = relX / len;
					vis.lastDirZ = relZ / len;
				}
				const handleH = 3.7 + 1.5 * (1.0 - fallU);
				_wormP0.set(0.0, dropY, 0.0);
				_wormC0.set(0.0, dropY + handleH, 0.0);
				_wormC1.set(relX, dropY + handleH, relZ);
				_wormP1.set(relX, dropY, relZ);
				this.poseWormOnBezier(vis, _wormP0, _wormC0, _wormC1, _wormP1, vis.lastDirX, vis.lastDirZ);
				this.setWormMaterialGlow(vis, 0.0);
			} else if (w.state === 'active') {
				vis.targetRing.visible = false;
				vis.root.visible = true;

				if (w.stepAnimElapsedSec < WORM_STEP_ANIM_DURATION_SEC) {
					w.stepAnimElapsedSec = Math.min(WORM_STEP_ANIM_DURATION_SEC, w.stepAnimElapsedSec + frameTime);
				}

				const fromX = gridToWorld(w.fromGX);
				const fromZ = gridToWorld(w.fromGZ);
				const stepRaw = MathUtils.clamp(w.stepAnimElapsedSec / WORM_STEP_ANIM_DURATION_SEC, 0.0, 1.0);
				const u = stepRaw * stepRaw * (3.0 - 2.0 * stepRaw);
				const sinU = Math.sin(Math.PI * u);

				// Anchor sits at local origin (prevX, 0, prevZ); moving end flips smoothly from (from) -> (gx)
				vis.root.position.set(prevX, 0.0, prevZ);
				const fRelX = fromX - prevX;
				const fRelZ = fromZ - prevZ;
				const tRelX = gxX - prevX;
				const tRelZ = gxZ - prevZ;

				const mX = MathUtils.lerp(fRelX, tRelX, u);
				const mZ = MathUtils.lerp(fRelZ, tRelZ, u);
				const mY = 5.2 * sinU;
				const breathe = stepRaw >= 0.999 ? 0.14 * Math.sin(this.uTime * 3.6 + w.id * 1.7) : 0.0;

				const anchorHandleY = 3.62 + 1.45 * sinU + breathe;
				const moveHandleY = 3.62 * (1.0 - 0.80 * sinU) + breathe;
				const flipLeadX = (tRelX - fRelX) * 0.16 * sinU;
				const flipLeadZ = (tRelZ - fRelZ) * 0.16 * sinU;

				// Compute stable arch plane direction even at the exact midpoint (u=0.5) of a 180-degree flip
				const planeVecX = stepRaw < 0.999 ? tRelX - fRelX : tRelX;
				const planeVecZ = stepRaw < 0.999 ? tRelZ - fRelZ : tRelZ;
				const pLen = Math.hypot(planeVecX, planeVecZ);
				if (pLen > 0.05) {
					vis.lastDirX = planeVecX / pLen;
					vis.lastDirZ = planeVecZ / pLen;
				} else {
					const altLen = Math.hypot(tRelX, tRelZ);
					if (altLen > 0.05) {
						vis.lastDirX = tRelX / altLen;
						vis.lastDirZ = tRelZ / altLen;
					}
				}

				if ((w.stepCount & 1) === 1) {
					// Odd steps: RingB (End1) anchored at origin, RingA (End0) flips over
					_wormP0.set(mX, mY, mZ);
					_wormC0.set(mX + flipLeadX, mY + moveHandleY, mZ + flipLeadZ);
					_wormC1.set(0.0, anchorHandleY, 0.0);
					_wormP1.set(0.0, 0.0, 0.0);
				} else {
					// Even steps: RingA (End0) anchored at origin, RingB (End1) flips over
					_wormP0.set(0.0, 0.0, 0.0);
					_wormC0.set(0.0, anchorHandleY, 0.0);
					_wormC1.set(mX + flipLeadX, mY + moveHandleY, mZ + flipLeadZ);
					_wormP1.set(mX, mY, mZ);
				}

				this.poseWormOnBezier(vis, _wormP0, _wormC0, _wormC1, _wormP1, vis.lastDirX, vis.lastDirZ);
				this.setWormMaterialGlow(vis, 0.0);

				const minX = gridToWorld(Math.min(w.gx, w.prevGX) - 1);
				const maxX = gridToWorld(Math.max(w.gx, w.prevGX) + 1);
				const minZ = gridToWorld(Math.min(w.gz, w.prevGZ) - 1);
				const maxZ = gridToWorld(Math.max(w.gz, w.prevGZ) + 1);
				let loopOpacity = 0;
				if (viewerPos) {
					const d = distanceToRectXZ(viewerPos.x, viewerPos.z, minX, maxX, minZ, maxZ);
					loopOpacity =
						(0.34 + 0.16 * Math.sin(this.uTime * 4 + w.id)) *
						(1 - MathUtils.smoothstep(d, LOOP_HINT_DISTANCE * 0.6, LOOP_HINT_DISTANCE));
				}
				vis.loopRect.update(minX, maxX, minZ, maxZ, loopOpacity, frameTime);
			} else if (w.state === 'transforming') {
				vis.targetRing.visible = false;
				vis.loopRect.fadeOut(frameTime);
				vis.root.visible = true;
				const tu = MathUtils.clamp(w.transformElapsedSec / WORM_TRANSFORM_DURATION_SEC, 0.0, 1.0);
				const standU = MathUtils.clamp(tu / 0.56, 0.0, 1.0);
				const standSmooth = standU * standU * (3.0 - 2.0 * standU);
				const glowU = MathUtils.smoothstep(tu, 0.16, 0.94);

				// Stand straight up vertically atop the spire intersection (gxX, 0, gxZ)
				vis.root.position.set(gxX, 0.0, gxZ);
				const startTipX = prevX - gxX;
				const startTipZ = prevZ - gxZ;
				const sLen = Math.hypot(startTipX, startTipZ);
				if (sLen > 0.05) {
					vis.lastDirX = startTipX / sLen;
					vis.lastDirZ = startTipZ / sLen;
				}
				const targetHeight = MathUtils.lerp(7.8, PICKUP_HEIGHT * 0.94, tu * tu);
				const tipX = MathUtils.lerp(startTipX, 0.0, standSmooth);
				const tipZ = MathUtils.lerp(startTipZ, 0.0, standSmooth);
				const tipY = targetHeight * standSmooth;
				const unfurlAngle = standSmooth * Math.PI;
				const handleLen = 3.6;

				_wormP0.set(0.0, 0.0, 0.0);
				_wormC0.set(0.0, MathUtils.lerp(3.6, targetHeight * 0.34, standSmooth), 0.0);
				_wormC1.set(
					tipX - vis.lastDirX * Math.sin(unfurlAngle) * handleLen * 0.85,
					tipY + Math.cos(unfurlAngle) * handleLen,
					tipZ - vis.lastDirZ * Math.sin(unfurlAngle) * handleLen * 0.85
				);
				_wormP1.set(tipX, tipY, tipZ);
				this.poseWormOnBezier(vis, _wormP0, _wormC0, _wormC1, _wormP1, vis.lastDirX, vis.lastDirZ);
				this.setWormMaterialGlow(vis, glowU);
			}
		}
	}

	/** White rings sweeping upward along the straightening worm or the spire growing out of the floor. */
	private updateSpireRiseRings(vis: SpireRiseRings, w: GridWormState | undefined): void {
		const show = w !== undefined && w.state === 'transforming';
		for (let r = 0; r < vis.rings.length; r++) vis.rings[r].visible = show;
		if (!show) return;
		const tu = MathUtils.clamp(w.transformElapsedSec / WORM_TRANSFORM_DURATION_SEC, 0.0, 1.0);
		vis.mat.opacity = Math.sin(tu * Math.PI) * 0.92;
		for (let r = 0; r < vis.rings.length; r++) {
			const ring = vis.rings[r];
			const phaseU = (tu * 1.65 + r * 0.33) % 1.0;
			ring.position.set(gridToWorld(w.gx), 0.35 + phaseU * (PICKUP_HEIGHT * 0.95), gridToWorld(w.gz));
			const sc = MathUtils.lerp(1.55, 0.45, phaseU) * (1.0 - 0.25 * tu);
			ring.scale.set(sc, 1.0, sc);
			ring.rotation.y = this.uTime * 5.0 + r * 2.1;
		}
	}

	// --------------------------------------------------------------------------------
	// 4 Inner-Square Center Power Collectors (Blender glTF, or ?xmas=1 White Trees)
	// --------------------------------------------------------------------------------
	private readonly useChristmasTrees: boolean = isChristmasTreeEasterEggEnabled();

	private createPowerCollectors(): void {
		this.powerCollectors = [];
		for (let c = 0; c < POWER_COLLECTORS.length; c++) {
			const colSpec = POWER_COLLECTORS[c];
			const root = new Group();
			root.name = `PowerCollector_${colSpec.quadrant}`;
			root.position.set(colSpec.worldX, 0.0, colSpec.worldZ);
			this.group.add(root);
			this.powerCollectors.push({
				squareIndex: c,
				worldX: colSpec.worldX,
				worldZ: colSpec.worldZ,
				root,
				modelAttached: false,
				ringUpper: null,
				emissives: [],
				christmasTree: null,
				flashTimer: 0.0,
				spinPhase: c * 0.85,
				dropFrac: 0.0
			});
		}
		this.tryAttachPowerCollectorModels();
	}

	private tryAttachPowerCollectorModels(): void {
		for (let s = 0; s < this.powerCollectors.length; s++) {
			const col = this.powerCollectors[s];
			if (col.modelAttached) continue;
			if (this.useChristmasTrees) {
				const tree = createChristmasTreeVisual(s);
				col.christmasTree = tree;
				col.root.add(tree.root);
				col.modelAttached = true;
				continue;
			}
			try {
				const model = cloneGltfScene('assets/meshes/powerCollector.gltf?v=collector_v2');
				const clonedMatCache = new Map<MeshStandardMaterial, MeshStandardMaterial>();
				col.emissives = [];
				col.ringUpper = null;

				model.traverse((obj) => {
					if (obj.name === 'Collector_RingUpper') {
						col.ringUpper = obj;
					}
					if ((obj as Mesh).isMesh) {
						const mesh = obj as Mesh;
						mesh.renderOrder = 3;
						const origMat = mesh.material;
						if (origMat instanceof MeshStandardMaterial) {
							let mat = clonedMatCache.get(origMat);
							if (!mat) {
								mat = origMat.clone();
								attachFarSkyboxFade(mat, false);
								clonedMatCache.set(origMat, mat);
								if (mat.emissive && mat.emissiveIntensity > 0.05) {
									col.emissives.push({
										mat,
										baseColor: mat.emissive.clone(),
										baseIntensity: mat.emissiveIntensity,
										isCore: obj.name === 'Collector_Core' || obj.name === 'Collector_RingUpper'
									});
								}
							}
							mesh.material = mat;
						}
					}
				});

				col.root.add(model);
				col.modelAttached = true;
			} catch {
				// Asset not preloaded yet — will retry automatically on next update frame
				return;
			}
		}
	}

	// --------------------------------------------------------------------------------
	// Procedural 16-Region Speedpad Corridors & 4-Way / 3-Way Intersection Speedpad Hubs
	// --------------------------------------------------------------------------------
	private createSpeedpadShader(): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: addFarSkyboxUniforms({
				uTime: { value: 0.0 }
			}),
			vertexShader: `
				precision highp float;
				attribute float aAxis;
				attribute float aPadWidth;
				attribute float aMinG;
				attribute float aMaxG;
				attribute float aSeamlessStart;
				attribute float aSeamlessEnd;
				attribute float aJoinStart;
				attribute float aJoinEnd;

				varying vec3 vWorldPosition;
				varying float vPadAxis;
				varying float vPadWidth;
				varying float vMinG;
				varying float vMaxG;
				varying float vSeamlessStart;
				varying float vSeamlessEnd;
				varying float vJoinStart;
				varying float vJoinEnd;

				void main() {
					vPadAxis = aAxis;
					vPadWidth = aPadWidth;
					vMinG = aMinG;
					vMaxG = aMaxG;
					vSeamlessStart = aSeamlessStart;
					vSeamlessEnd = aSeamlessEnd;
					vJoinStart = aJoinStart;
					vJoinEnd = aJoinEnd;
					vec4 worldPos = modelMatrix * vec4(position, 1.0);
					vWorldPosition = worldPos.xyz;
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;
				uniform float uTime;
				${FAR_SKYBOX_UNIFORMS_GLSL}

				varying vec3 vWorldPosition;
				varying float vPadAxis;
				varying float vPadWidth;
				varying float vMinG;
				varying float vMaxG;
				varying float vSeamlessStart;
				varying float vSeamlessEnd;
				varying float vJoinStart;
				varying float vJoinEnd;

				void main() {
					// Grid coordinates in exact 5.0m intersection units (integer = exact intersection center)
					float coordAlong = (vPadAxis < 0.5) ? (vWorldPosition.x / 5.0) : (vWorldPosition.z / 5.0);
					float coordAcross = (vPadAxis < 0.5) ? (vWorldPosition.z / 5.0) : (vWorldPosition.x / 5.0);

					float distCam = length(vWorldPosition - cameraPosition);
					float distFactor = smoothstep(25.0, 260.0, distCam);

					// 1. Exact Grid Intersection Alignment Across (Lanes)
					float laneIndex = floor(coordAcross + 0.5);
					float laneOffset = coordAcross - laneIndex;
					float signedAcross = laneOffset * 2.0;
					float normAcross = abs(signedAcross);

					// 2. Precise corridor boundary & seamless intersection / wrap joins
					float corridorStartBound = vMinG - 0.5;
					float corridorEndBound = vMaxG + 0.5;
					float openStart = (vSeamlessStart > 0.5 || vJoinStart > 0.5) ? 1.0 : 0.0;
					float openEnd = (vSeamlessEnd > 0.5 || vJoinEnd > 0.5) ? 1.0 : 0.0;
					float distFromStart = (openStart > 0.5) ? 1.0 : (coordAlong - corridorStartBound);
					float distFromEnd = (openEnd > 0.5) ? 1.0 : (corridorEndBound - coordAlong);
					float distFromBoundary = min(distFromStart, distFromEnd);

					float corridorFadeAlong = smoothstep(0.0, 0.05, distFromBoundary);

					float joinDistStart = (vJoinStart > 0.5) ? (coordAlong - corridorStartBound) : 10.0;
					float joinDistEnd = (vJoinEnd > 0.5) ? (corridorEndBound - coordAlong) : 10.0;
					float joinChevronFade = smoothstep(0.02, 0.30, min(joinDistStart, joinDistEnd));

					// 3. Solid Blue Base Bed across 5m width (always lit — speedpads are always functional)
					float padBase = corridorFadeAlong;
					vec3 colSolidBlue = vec3(0.05, 0.45, 0.96);
					vec3 baseLayer = colSolidBlue * padBase;

					// 4. Center Grid Line
					float centerWidth = 0.20 + distFactor * 0.10;
					float centerCore = smoothstep(centerWidth, 0.035, normAcross);
					float centerGlow = exp(-normAcross * 4.0) * 0.35;

					const float PI = 3.14159265359;
					float pulseFwd = pow(0.5 + 0.5 * sin(coordAlong * PI - uTime * 10.0), 3.0);
					float pulseBwd = pow(0.5 + 0.5 * sin(coordAlong * PI + uTime * 10.0), 3.0);
					float centerPulse = max(pulseFwd, pulseBwd);

					// 5. Large Bi-directional Chevrons
					float vChevron = normAcross / 0.68;
					float edgeFilter = 0.012 + distFactor * 0.008;
					float chevronMask = smoothstep(1.0 + edgeFilter * 2.0, 1.0 - edgeFilter * 2.0, vChevron);

					float strokeThick = 0.14;
					float chevronSlant = 0.48;
					float xOffset = 0.17;
					float sineMove = sin(uTime * 4.0) * 0.66;

					float chevronOrigin = (openStart > 0.5 || openEnd > 0.5) ? 0.0 : vMinG;

					float duFwd = mod((coordAlong - chevronOrigin - xOffset) + 2.0, 4.0) - 2.0;
					float fwdDist = (duFwd - sineMove) + vChevron * chevronSlant;
					float fwdBody = smoothstep(-edgeFilter, edgeFilter, fwdDist) * smoothstep(strokeThick + edgeFilter, strokeThick - edgeFilter, fwdDist);
					float fwdRim = smoothstep(edgeFilter * 2.5, 0.0, abs(fwdDist)) + smoothstep(edgeFilter * 2.5, 0.0, abs(fwdDist - strokeThick));
					float fwdCell = smoothstep(1.95, 1.85, abs(duFwd));
					float fwdArrow = (fwdBody + fwdRim * 0.4) * chevronMask * fwdCell;

					float duBwd = mod((coordAlong - chevronOrigin + xOffset), 4.0) - 2.0;
					float bwdDist = -(duBwd + sineMove) + vChevron * chevronSlant;
					float bwdBody = smoothstep(-edgeFilter, edgeFilter, bwdDist) * smoothstep(strokeThick + edgeFilter, strokeThick - edgeFilter, bwdDist);
					float bwdRim = smoothstep(edgeFilter * 2.5, 0.0, abs(bwdDist)) + smoothstep(edgeFilter * 2.5, 0.0, abs(bwdDist - strokeThick));
					float bwdCell = smoothstep(1.95, 1.85, abs(duBwd));
					float bwdArrow = (bwdBody + bwdRim * 0.4) * chevronMask * bwdCell;

					float largeArrows = max(fwdArrow, bwdArrow) * joinChevronFade;

					float startRung = (openStart > 0.5) ? 0.0 : smoothstep(0.08, 0.01, abs(coordAlong - vMinG));
					float endRung = (openEnd > 0.5) ? 0.0 : smoothstep(0.08, 0.01, abs(coordAlong - vMaxG));
					float entryExitRung = (startRung + endRung) * smoothstep(0.10, 0.85, normAcross) * 0.60;

					// 6. Cyberpunk Color Composition (always full-bright, opaque over dark bed so boundary lanes never bleed skybox)
					vec3 colCyanBase = vec3(0.10, 0.72, 1.0);
					vec3 colCyanCore = vec3(0.65, 0.98, 1.25);
					vec3 colGoldBase = vec3(1.15, 0.75, 0.18);
					vec3 colGoldHot  = vec3(1.35, 1.08, 0.48);

					vec3 chevronCol = mix(colGoldBase, colGoldHot, largeArrows * 0.6);
					vec3 surfaceCol = mix(baseLayer, chevronCol * 1.15, largeArrows);

					vec3 lineCol = mix(colCyanBase, colCyanCore, centerPulse * 0.65 + centerCore * 0.35);
					vec3 lineLayer = lineCol * (centerCore * (0.80 + 0.50 * centerPulse) + centerGlow * 0.35);
					vec3 rungLayer = colCyanCore * entryExitRung;

					vec3 litPadCol = surfaceCol + lineLayer + rungLayer;
					float padCoverage = clamp(
						padBase * 0.82 +
						centerCore * 0.90 +
						centerGlow * 0.30 +
						largeArrows * 0.95 +
						entryExitRung * 0.70,
						0.0, 1.0
					) * corridorFadeAlong;

					vec3 finalCol = mix(vec3(0.004, 0.010, 0.032), litPadCol, padCoverage);
					${applyOpaqueFarSkyboxGLSL('vWorldPosition', 'finalCol')}
					gl_FragColor = vec4(finalCol, 1.0);
					#include <colorspace_fragment>
				}
			`,
			side: FrontSide,
			transparent: false,
			depthWrite: true,
			polygonOffset: true,
			polygonOffsetFactor: -1,
			polygonOffsetUnits: -1
		});
	}

	private createSpeedpadIntersectionShader(): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: addFarSkyboxUniforms({
				uTime: { value: 0.0 }
			}),
			vertexShader: `
				precision highp float;
				attribute vec2 aTileCenter;
				attribute vec4 aBoostArms; // (N, E, S, W)

				varying vec3 vWorldPosition;
				varying vec2 vTileCenter;
				varying vec4 vBoostArms;

				void main() {
					vTileCenter = aTileCenter;
					vBoostArms = aBoostArms;
					vec4 worldPos = modelMatrix * vec4(position, 1.0);
					vWorldPosition = worldPos.xyz;
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;
				uniform float uTime;
				${FAR_SKYBOX_UNIFORMS_GLSL}

				varying vec3 vWorldPosition;
				varying vec2 vTileCenter;
				varying vec4 vBoostArms;

				void main() {
					float u = clamp((vWorldPosition.x - vTileCenter.x) / 5.0, -0.5, 0.5);
					float v = clamp((vWorldPosition.z - vTileCenter.y) / 5.0, -0.5, 0.5);

					float boostN = vBoostArms.x;
					float boostE = vBoostArms.y;
					float boostS = vBoostArms.z;
					float boostW = vBoostArms.w;

					float distCam = length(vWorldPosition - cameraPosition);
					float distFactor = smoothstep(25.0, 260.0, distCam);

					vec3 colSolidBlue = vec3(0.05, 0.45, 0.96);
					vec3 baseLayer = colSolidBlue;

					float dN = length(vec2(u, max(v, 0.0))) * 2.0;
					float dE = length(vec2(min(u, 0.0), v)) * 2.0;
					float dS = length(vec2(u, min(v, 0.0))) * 2.0;
					float dW = length(vec2(max(u, 0.0), v)) * 2.0;

					float armDist = 10.0;
					if (boostN > 0.5) armDist = min(armDist, dN);
					if (boostE > 0.5) armDist = min(armDist, dE);
					if (boostS > 0.5) armDist = min(armDist, dS);
					if (boostW > 0.5) armDist = min(armDist, dW);

					float centerWidth = 0.20 + distFactor * 0.10;
					float centerCore = smoothstep(centerWidth, 0.035, armDist);
					float centerGlow = exp(-armDist * 4.0) * 0.35;

					const float PI = 3.14159265359;
					float radialGrid = (abs(u) + abs(v)) * PI;
					float pulseFwd = pow(0.5 + 0.5 * sin(radialGrid - uTime * 10.0), 3.0);
					float pulseBwd = pow(0.5 + 0.5 * sin(radialGrid + uTime * 10.0), 3.0);
					float centerPulse = max(pulseFwd, pulseBwd);

					vec3 colCyanBase = vec3(0.10, 0.72, 1.0);
					vec3 colCyanCore = vec3(0.65, 0.98, 1.25);

					vec3 lineCol = mix(colCyanBase, colCyanCore, centerPulse * 0.65 + centerCore * 0.35);
					vec3 lineLayer = lineCol * (centerCore * (0.80 + 0.50 * centerPulse) + centerGlow * 0.35);

					vec3 litPadCol = baseLayer + lineLayer;
					float padCoverage = clamp(
						0.82 +
						centerCore * 0.90 +
						centerGlow * 0.30,
						0.0, 1.0
					);

					vec3 finalCol = mix(vec3(0.004, 0.010, 0.032), litPadCol, padCoverage);
					${applyOpaqueFarSkyboxGLSL('vWorldPosition', 'finalCol')}
					gl_FragColor = vec4(finalCol, 1.0);
					#include <colorspace_fragment>
				}
			`,
			side: FrontSide,
			transparent: false,
			depthWrite: true,
			polygonOffset: true,
			polygonOffsetFactor: -1,
			polygonOffsetUnits: -1
		});
	}

	private createSpeedpads(): void {
		this.speedpadPlacements = generateSpeedpadPlacements(
			undefined,
			DEFAULT_SPEEDPAD_COUNT,
			SEED_SPEEDPAD_PLACEMENT
		);
		this.speedpadIntersections = generateSpeedpadIntersectionTiles(this.speedpadPlacements, true);

		this.speedpadMat = this.createSpeedpadShader();
		this.speedpadInterMat = this.createSpeedpadIntersectionShader();
		this.speedpadMeshes = [];

		// 1. Batch all straight speedpad segments into 1 always-lit opaque mesh
		const pos: number[] = [];
		const norm: number[] = [];
		const axis: number[] = [];
		const width: number[] = [];
		const minG: number[] = [];
		const maxG: number[] = [];
		const sStart: number[] = [];
		const sEnd: number[] = [];
		const jStart: number[] = [];
		const jEnd: number[] = [];
		const idx: number[] = [];

		for (let i = 0; i < this.speedpadPlacements.length; i++) {
			const pad = this.speedpadPlacements[i];
			const wrapsNorth = pad.axis === 'z' && pad.minGZ === 0;
			const wrapsSouth = pad.axis === 'z' && pad.maxGZ === GRID_SIZE - 1;
			const clampsNorthX = pad.axis === 'x' && pad.minGZ === 0;
			const clampsSouthX = pad.axis === 'x' && pad.maxGZ === GRID_SIZE - 1;

			const x0 = Math.max(-this.halfSize, (pad.minGX - GRID_HALF_EXTENT - 0.5) * GRID_SPACING);
			const x1 = Math.min(this.halfSize, (pad.maxGX - GRID_HALF_EXTENT + 0.5) * GRID_SPACING);
			const z0 = (wrapsNorth || clampsNorthX) ? -this.halfSize : (pad.minGZ - GRID_HALF_EXTENT - 0.5) * GRID_SPACING;
			const z1 = (wrapsSouth || clampsSouthX) ? this.halfSize : (pad.maxGZ - GRID_HALF_EXTENT + 0.5) * GRID_SPACING;
			if (x1 - x0 <= 0.01 || z1 - z0 <= 0.01) continue;

			const axisVal = pad.axis === 'x' ? 0.0 : 1.0;
			const minGVal = pad.axis === 'x' ? (pad.minGX - 100.0) : (pad.minGZ - 100.0);
			const maxGVal = pad.axis === 'x' ? (pad.maxGX - 100.0) : (pad.maxGZ - 100.0);
			const sStartVal = wrapsNorth ? 1.0 : 0.0;
			const sEndVal = wrapsSouth ? 1.0 : 0.0;
			const jStartVal = pad.joinStart ? 1.0 : 0.0;
			const jEndVal = pad.joinEnd ? 1.0 : 0.0;

			const vBase = pos.length / 3;
			// 4 corners in CCW facing +Y: NW, SW, SE, NE
			pos.push(
				x0, 0.035, z0,
				x0, 0.035, z1,
				x1, 0.035, z1,
				x1, 0.035, z0
			);
			for (let k = 0; k < 4; k++) {
				norm.push(0, 1, 0);
				axis.push(axisVal);
				width.push(pad.width);
				minG.push(minGVal);
				maxG.push(maxGVal);
				sStart.push(sStartVal);
				sEnd.push(sEndVal);
				jStart.push(jStartVal);
				jEnd.push(jEndVal);
			}
			idx.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
		}

		if (idx.length > 0) {
			const geom = new BufferGeometry();
			geom.setAttribute('position', new Float32BufferAttribute(pos, 3));
			geom.setAttribute('normal', new Float32BufferAttribute(norm, 3));
			geom.setAttribute('aAxis', new Float32BufferAttribute(axis, 1));
			geom.setAttribute('aPadWidth', new Float32BufferAttribute(width, 1));
			geom.setAttribute('aMinG', new Float32BufferAttribute(minG, 1));
			geom.setAttribute('aMaxG', new Float32BufferAttribute(maxG, 1));
			geom.setAttribute('aSeamlessStart', new Float32BufferAttribute(sStart, 1));
			geom.setAttribute('aSeamlessEnd', new Float32BufferAttribute(sEnd, 1));
			geom.setAttribute('aJoinStart', new Float32BufferAttribute(jStart, 1));
			geom.setAttribute('aJoinEnd', new Float32BufferAttribute(jEnd, 1));
			geom.setIndex(idx);
			geom.computeBoundingBox();
			geom.computeBoundingSphere();

			const mesh = new Mesh(geom, this.speedpadMat);
			mesh.name = 'SpeedpadCorridors';
			mesh.renderOrder = 2;
			this.speedpadMeshes.push(mesh);
			this.group.add(mesh);
		}

		// 2. Batch all intersection tiles into 1 always-lit opaque mesh
		const iPos: number[] = [];
		const iNorm: number[] = [];
		const iCenters: number[] = [];
		const iArms: number[] = [];
		const iIdx: number[] = [];

		const halfCell = GRID_SPACING * 0.5;
		for (let t = 0; t < this.speedpadIntersections.length; t++) {
			const tile = this.speedpadIntersections[t];
			const cx = tile.worldX;
			const cz = tile.worldZ;
			const bn = tile.boostN ? 1.0 : 0.0;
			const be = tile.boostE ? 1.0 : 0.0;
			const bs = tile.boostS ? 1.0 : 0.0;
			const bw = tile.boostW ? 1.0 : 0.0;

			const x0 = Math.max(-this.halfSize, cx - halfCell);
			const x1 = Math.min(this.halfSize, cx + halfCell);
			const z0 = Math.max(-this.halfSize, cz - halfCell);
			const z1 = Math.min(this.halfSize, cz + halfCell);
			if (x1 - x0 <= 0.01 || z1 - z0 <= 0.01) continue;

			const vBase = iPos.length / 3;
			iPos.push(
				x0, 0.035, z0,
				x0, 0.035, z1,
				x1, 0.035, z1,
				x1, 0.035, z0
			);
			for (let k = 0; k < 4; k++) {
				iNorm.push(0, 1, 0);
				iCenters.push(cx, cz);
				iArms.push(bn, be, bs, bw);
			}
			iIdx.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
		}

		if (iIdx.length > 0) {
			const geom = new BufferGeometry();
			geom.setAttribute('position', new Float32BufferAttribute(iPos, 3));
			geom.setAttribute('normal', new Float32BufferAttribute(iNorm, 3));
			geom.setAttribute('aTileCenter', new Float32BufferAttribute(iCenters, 2));
			geom.setAttribute('aBoostArms', new Float32BufferAttribute(iArms, 4));
			geom.setIndex(iIdx);
			geom.computeBoundingBox();
			geom.computeBoundingSphere();

			const mesh = new Mesh(geom, this.speedpadInterMat);
			mesh.name = 'SpeedpadIntersections';
			mesh.renderOrder = 2;
			this.speedpadMeshes.push(mesh);
			this.group.add(mesh);
		}
	}

	/**
	 * Builds the white neon transparent forcefield wall tracing the exact inner perimeter
	 * (±REACTOR_FORCEFIELD_HALF_SIZE = ±87.5m, height = REACTOR_FORCEFIELD_HEIGHT = 6.5m)
	 * of the 2-lane square speedpad surrounding the Center Reactor.
	 * Vehicles pass freely through this barrier while their trails stop/start flush at ±87.5m.
	 */
	private createReactorForcefieldWall(): void {
		const H = REACTOR_FORCEFIELD_HALF_SIZE;
		const WALL_H = REACTOR_FORCEFIELD_HEIGHT;
		const Y0 = 0.02;

		const pos: number[] = [];
		const norm: number[] = [];
		const uvs: number[] = [];
		const parts: number[] = [];
		const idx: number[] = [];

		const pushQuad = (
			p0: [number, number, number],
			p1: [number, number, number],
			p2: [number, number, number],
			p3: [number, number, number],
			n: [number, number, number],
			uv0: [number, number],
			uv1: [number, number],
			uv2: [number, number],
			uv3: [number, number],
			part: number
		): void => {
			const base = pos.length / 3;
			pos.push(
				p0[0], p0[1], p0[2],
				p1[0], p1[1], p1[2],
				p2[0], p2[1], p2[2],
				p3[0], p3[1], p3[2]
			);
			for (let k = 0; k < 4; k++) {
				norm.push(n[0], n[1], n[2]);
				parts.push(part);
			}
			uvs.push(
				uv0[0], uv0[1],
				uv1[0], uv1[1],
				uv2[0], uv2[1],
				uv3[0], uv3[1]
			);
			idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
		};

		// 1. Four vertical transparent forcefield curtains (part = 0.0)
		// North wall (z = -H), South wall (z = +H), West wall (x = -H), East wall (x = +H)
		pushQuad([-H, Y0, -H], [H, Y0, -H], [H, WALL_H, -H], [-H, WALL_H, -H], [0, 0, -1], [-H, 0], [H, 0], [H, 1], [-H, 1], 0.0);
		pushQuad([H, Y0, H], [-H, Y0, H], [-H, WALL_H, H], [H, WALL_H, H], [0, 0, 1], [H, 0], [-H, 0], [-H, 1], [H, 1], 0.0);
		pushQuad([-H, Y0, H], [-H, Y0, -H], [-H, WALL_H, -H], [-H, WALL_H, H], [-1, 0, 0], [H, 0], [-H, 0], [-H, 1], [H, 1], 0.0);
		pushQuad([H, Y0, -H], [H, Y0, H], [H, WALL_H, H], [H, WALL_H, -H], [1, 0, 0], [-H, 0], [H, 0], [H, 1], [-H, 1], 0.0);

		// 2. Horizontal mitered energy strips along the exact ±H perimeter:
		//    - Upper crown lip (part = 1.0, y = WALL_H, width 0.44m)
		//    - Floor emitter strip (part = 2.0, y = 0.055m, width 0.62m)
		const addPerimeterStrip = (y: number, halfW: number, part: number): void => {
			const outer = H + halfW;
			const inner = H - halfW;
			// North
			pushQuad([-outer, y, -outer], [outer, y, -outer], [inner, y, -inner], [-inner, y, -inner], [0, 1, 0], [-H, 0], [H, 0], [H, 1], [-H, 1], part);
			// South
			pushQuad([outer, y, outer], [-outer, y, outer], [-inner, y, inner], [inner, y, inner], [0, 1, 0], [H, 0], [-H, 0], [-H, 1], [H, 1], part);
			// West
			pushQuad([-outer, y, outer], [-outer, y, -outer], [-inner, y, -inner], [-inner, y, inner], [0, 1, 0], [H, 0], [-H, 0], [-H, 1], [H, 1], part);
			// East
			pushQuad([outer, y, -outer], [outer, y, outer], [inner, y, inner], [inner, y, -inner], [0, 1, 0], [-H, 0], [H, 0], [H, 1], [-H, 1], part);
		};
		addPerimeterStrip(WALL_H, 0.22, 1.0);
		addPerimeterStrip(0.055, 0.31, 2.0);

		const geom = new BufferGeometry();
		geom.setAttribute('position', new Float32BufferAttribute(pos, 3));
		geom.setAttribute('normal', new Float32BufferAttribute(norm, 3));
		geom.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
		geom.setAttribute('aPart', new Float32BufferAttribute(parts, 1));
		geom.setIndex(idx);
		geom.computeBoundingBox();
		geom.computeBoundingSphere();

		this.reactorForcefieldMat = new ShaderMaterial({
			uniforms: addFarSkyboxUniforms({
				uTime: { value: 0.0 },
				uHalfSize: { value: H },
				uWallHeight: { value: WALL_H },
				uVehicles: { value: this.ffVehicles },
				uVehicleColors: { value: this.ffVehicleColors },
				uRipples: { value: this.ffRipples },
				uRippleColors: { value: this.ffRippleColors }
			}),
			side: DoubleSide,
			transparent: true,
			depthWrite: false,
			blending: NormalBlending,
			vertexShader: /* glsl */ `
				precision highp float;
				attribute float aPart;
				varying vec2 vUv;
				varying vec3 vWorldPos;
				varying vec3 vWorldNormal;
				varying float vPart;
				void main() {
					vUv = uv;
					vPart = aPart;
					vec4 wp = modelMatrix * vec4(position, 1.0);
					vWorldPos = wp.xyz;
					vWorldNormal = normalize(mat3(modelMatrix) * normal);
					gl_Position = projectionMatrix * viewMatrix * wp;
				}
			`,
			fragmentShader: /* glsl */ `
				precision highp float;
				uniform float uTime;
				uniform float uHalfSize;
				uniform float uWallHeight;
				uniform vec4 uVehicles[4];
				uniform vec3 uVehicleColors[4];
				uniform vec4 uRipples[4];
				uniform vec3 uRippleColors[4];
				${FAR_SKYBOX_UNIFORMS_GLSL}

				varying vec2 vUv;
				varying vec3 vWorldPos;
				varying vec3 vWorldNormal;
				varying float vPart;

				float hexBorderDist(vec2 p) {
					vec2 r = vec2(1.0, 1.7320508);
					vec2 h = r * 0.5;
					vec2 a = mod(p, r) - h;
					vec2 b = mod(p - h, r) - h;
					vec2 gv = dot(a, a) < dot(b, b) ? a : b;
					vec2 q = abs(gv);
					float c = max(dot(q, vec2(0.5, 0.8660254)), q.x);
					return 0.5 - c;
				}

				void main() {
					vec3 n = normalize(vWorldNormal);
					vec3 viewDir = normalize(cameraPosition - vWorldPos);
					float ndotv = clamp(abs(dot(n, viewDir)), 0.0, 1.0);
					float fresnel = pow(1.0 - ndotv, 2.0);
					float along = vUv.x;

					// Live vehicle proximity aura + plasma pass-through shockwave ripples
					float vehProx = 0.0;
					float vehBreach = 0.0;
					vec3 vehTint = vec3(1.0);
					for (int i = 0; i < 4; i++) {
						vec4 vInfo = uVehicles[i];
						if (vInfo.w > 0.5) {
							vec3 d = vWorldPos - vInfo.xyz;
							float perp = vPart < 0.5 ? abs(dot(d, n)) : min(abs(d.x), abs(d.z));
							float radial = vPart < 0.5 ? length(d - n * dot(d, n)) : length(d.xz);
							float pAura = exp(-perp * 0.24) * exp(-radial * 0.20);
							float breachRing = exp(-perp * 0.55) * exp(-pow((radial - 1.45) / 1.05, 2.0));
							float contrib = pAura + breachRing * 1.4;
							if (contrib > vehProx) {
								vehTint = mix(vec3(1.0), uVehicleColors[i], 0.28);
							}
							vehProx = max(vehProx, pAura);
							vehBreach = max(vehBreach, breachRing);
						}
					}

					float rippleBoost = 0.0;
					vec3 rippleTint = vec3(1.0);
					for (int k = 0; k < 4; k++) {
						vec4 rp = uRipples[k];
						if (rp.w >= 0.0 && rp.w < 0.78) {
							float age = rp.w;
							float fade = 1.0 - age / 0.78;
							fade *= fade;
							float surfDist = length(vWorldPos - rp.xyz);
							float ringR = 0.9 + age * 18.0;
							float bandW = 0.85 + age * 1.65;
							float ring = exp(-pow((surfDist - ringR) / bandW, 2.0)) * fade;
							float coreFlash = exp(-surfDist * 0.45) * max(0.0, 1.0 - age / 0.28);
							float rTotal = ring * 1.35 + coreFlash * 0.95;
							if (rTotal > rippleBoost) {
								rippleTint = mix(vec3(1.0), uRippleColors[k], 0.24);
							}
							rippleBoost = max(rippleBoost, rTotal);
						}
					}

					vec3 pureWhiteNeon = vec3(1.0, 1.04, 1.12);
					vec3 finalColor;
					float finalAlpha;

					if (vPart > 0.5) {
						// Top horizontal crown lip (part=1) & floor emitter rail (part=2)
						float across = abs(vUv.y - 0.5) * 2.0;
						float spine = exp(-across * across * 7.5);
						float edgeSoft = 1.0 - smoothstep(0.65, 1.0, across);
						float pulse = 0.86 + 0.14 * sin(along * 0.22 - uTime * 3.0);
						float cornerBoost = smoothstep(uHalfSize - 1.5, uHalfSize, abs(along));
						float hdrGain = vPart > 1.5 ? 1.48 : 1.65;
						finalColor = pureWhiteNeon * (hdrGain * pulse * (0.65 + 0.55 * spine) + cornerBoost * 0.45);
						finalColor += vehTint * pureWhiteNeon * (vehProx * 0.95 + vehBreach * 1.15);
						finalColor += rippleTint * pureWhiteNeon * (rippleBoost * 1.25);
						finalAlpha = edgeSoft * (0.42 + 0.46 * spine + cornerBoost * 0.18 + min(0.35, vehProx * 0.35 + rippleBoost * 0.4));
					} else {
						// Vertical white neon transparent forcefield curtain
						float hNorm = clamp(vUv.y, 0.0, 1.0);
						float y = vWorldPos.y;

						// Hexagonal energy lattice (antialiased via fwidth)
						vec2 hexCoord = vec2(along, y) * 0.62;
						float dHex = hexBorderDist(hexCoord);
						float hexFw = max(fwidth(dHex), 0.008);
						float hexLine = 1.0 - smoothstep(0.028, 0.028 + hexFw * 1.45, dHex);

						// Subtle 5m grid-aligned vertical field ribs
						float gx = abs(fract(along / 5.0 - 0.5) - 0.5) * 5.0;
						float ribFw = max(fwidth(along), 0.02);
						float vRib = (1.0 - smoothstep(0.035, 0.035 + ribFw * 1.3, gx)) * 0.36;

						// Animated upward energy scan wave & traveling perimeter shimmer
						float upWave = smoothstep(0.22, 0.0, abs(fract(hNorm * 1.25 - uTime * 0.42) - 0.5));
						float hShimmer = 0.78 + 0.22 * sin(along * 0.16 - uTime * 2.6 + y * 0.55);
						float fineScan = 0.92 + 0.08 * sin(y * 14.0 - uTime * 5.0);

						// Top & bottom HDR white neon containment rails + 4 vertical corner emitter seams
						float bottomRail = smoothstep(0.32, 0.0, y);
						float topRail = smoothstep(uWallHeight - 0.32, uWallHeight, y);
						float cornerPost = smoothstep(uHalfSize - 0.48, uHalfSize - 0.02, abs(along));

						// Frosted translucent energy veil + glowing white neon lattice & rails
						float latticePower = hexLine * (0.42 + 0.38 * upWave + 0.72 * vehProx + 0.95 * rippleBoost) + vRib;
						vec3 baseVeil = vec3(0.76, 0.88, 1.0) * (0.28 + 0.20 * upWave + 0.42 * fresnel) * fineScan;
						vec3 railCol = pureWhiteNeon * ((bottomRail * 1.55 + topRail * 1.75) * hShimmer + cornerPost * 1.45);
						vec3 latticeCol = pureWhiteNeon * latticePower * 1.22;
						vec3 passCol = vehTint * pureWhiteNeon * (vehProx * 0.85 + vehBreach * 1.75)
						             + rippleTint * pureWhiteNeon * (rippleBoost * 1.85);

						finalColor = baseVeil + latticeCol + railCol + passCol;

						// Keep center glass crisp and transparent while rails, corners, hex lattice & breaches pop
						float veilAlpha = 0.075 + fresnel * 0.17 + upWave * 0.04;
						finalAlpha = veilAlpha
						           + hexLine * (0.22 + 0.18 * upWave + 0.28 * vehProx + 0.36 * rippleBoost)
						           + vRib * 0.22
						           + bottomRail * 0.68
						           + topRail * 0.74
						           + cornerPost * 0.58
						           + vehProx * 0.22
						           + vehBreach * 0.48
						           + rippleBoost * 0.45;
					}

					finalAlpha = clamp(finalAlpha, 0.0, 0.92);
					${applyTransparentFarFadeGLSL('vWorldPos', 'finalColor', 'finalAlpha')}

					gl_FragColor = vec4(finalColor, finalAlpha);
					#include <colorspace_fragment>
				}
			`
		});

		this.reactorForcefieldMesh = new Mesh(geom, this.reactorForcefieldMat);
		this.reactorForcefieldMesh.name = 'ReactorForcefieldWall';
		this.reactorForcefieldMesh.frustumCulled = false;
		this.reactorForcefieldMesh.renderOrder = 6;
		this.group.add(this.reactorForcefieldMesh);
	}

	/**
	 * Feeds live active vehicle positions into the Reactor forcefield shader so approaching
	 * vehicles illuminate the energy lattice and crossing ±REACTOR_FORCEFIELD_HALF_SIZE spawns
	 * expanding white-neon pass-through ripples (plus invokes `onViewedCross` for post-FX).
	 */
	public updateReactorForcefieldVehicles(
		vehicles: readonly { id: number; x: number; y: number; z: number; r: number; g: number; b: number; isViewed: boolean }[],
		dt: number,
		onViewedCross?: (crossX: number, crossY: number, crossZ: number) => void
	): void {
		// Advance active ripple ages
		for (let k = 0; k < this.ffRipples.length; k++) {
			const rp = this.ffRipples[k];
			if (rp.w >= 0.0) {
				rp.w += Math.max(0.0, dt);
				if (rp.w >= 0.80) {
					rp.w = -1.0;
				}
			}
		}

		const H = REACTOR_FORCEFIELD_HALF_SIZE;
		const seenIds = new Set<number>();
		const count = Math.min(4, vehicles.length);
		for (let i = 0; i < 4; i++) {
			if (i < count) {
				const v = vehicles[i];
				seenIds.add(v.id);
				this.ffVehicles[i].set(v.x, v.y + 0.95, v.z, 1.0);
				this.ffVehicleColors[i].set(v.r, v.g, v.b);

				const curInside = isWorldInReactorNoTrailZone(v.x, v.z);
				const prev = this.ffPrevVehicleState.get(v.id);
				if (prev) {
					if (prev.inside !== curInside) {
						const stepDist = Math.hypot(v.x - prev.x, v.z - prev.z);
						if (stepDist > 1e-4 && stepDist < 35.0) {
							// Snap crossing point precisely onto the crossed forcefield plane (±H)
							let cx = v.x;
							let cz = v.z;
							const crossNegX = (prev.x < -H && v.x >= -H) || (prev.x >= -H && v.x < -H);
							const crossPosX = (prev.x > H && v.x <= H) || (prev.x <= H && v.x > H);
							const crossNegZ = (prev.z < -H && v.z >= -H) || (prev.z >= -H && v.z < -H);
							const crossPosZ = (prev.z > H && v.z <= H) || (prev.z <= H && v.z > H);
							if (crossNegX) cx = -H;
							else if (crossPosX) cx = H;
							if (crossNegZ) cz = -H;
							else if (crossPosZ) cz = H;
							cx = Math.max(-H, Math.min(H, cx));
							cz = Math.max(-H, Math.min(H, cz));
							const cy = Math.max(0.4, Math.min(REACTOR_FORCEFIELD_HEIGHT - 0.3, v.y + 1.05));

							const slot = this.ffRippleCursor % this.ffRipples.length;
							this.ffRippleCursor++;
							this.ffRipples[slot].set(cx, cy, cz, 0.0);
							this.ffRippleColors[slot].set(v.r, v.g, v.b);

							if (v.isViewed && onViewedCross) {
								onViewedCross(cx, cy, cz);
							}
						}
					}
					prev.x = v.x;
					prev.z = v.z;
					prev.inside = curInside;
				} else {
					this.ffPrevVehicleState.set(v.id, { x: v.x, z: v.z, inside: curInside });
				}
			} else {
				this.ffVehicles[i].set(0, -100, 0, 0);
			}
		}

		// Prune departed / spectating vehicle tracking state
		for (const trackedId of this.ffPrevVehicleState.keys()) {
			if (!seenIds.has(trackedId)) {
				this.ffPrevVehicleState.delete(trackedId);
			}
		}
	}

	public setVehicleSpeedScale(_scale: number): void {
		// Speedpads animate at a constant speed regardless of vehicle driving or boost state
	}

	// --------------------------------------------------------------------------------
	// Frame Animation Update
	// --------------------------------------------------------------------------------
	/** `viewCamera` decides which plants are drawn. */
	public update(frameTime: number, viewCamera?: Camera, viewerPos?: Vector3): void {
		this.uTime += frameTime;
		if (viewCamera) this.viewCamera = viewCamera;

		const TAU = Math.PI * 2;

		for (let r = 0; r < this.regionBuildingBatches.length; r++) {
			this.regionBuildingBatches[r].material.uniforms.uTime.value = this.uTime;
		}
		for (let s = 0; s < this.regionShortWallBatches.length; s++) {
			this.regionShortWallBatches[s].material.uniforms.uTime.value = this.uTime;
		}
		if (this.cylBuildingShaderMat) {
			this.cylBuildingShaderMat.uniforms.uTime.value = this.uTime;
		}
		if (this.wallShaderMat || this.wallSolidShaderMat) {
			const wallAnimScale = 1.0 - MathUtils.smoothstep(this.powerDownMix, 0.0, 0.92);
			this.wallAnimTime += frameTime * wallAnimScale;
			if (this.wallShaderMat) {
				this.wallShaderMat.uniforms.uTime.value = this.wallAnimTime;
			}
			if (this.wallSolidShaderMat) {
				this.wallSolidShaderMat.uniforms.uTime.value = this.wallAnimTime;
			}
		}
		const timeRing = (this.uTime * 3.5) % TAU;
		const timeWave = (this.uTime * 1.35) % TAU;
		const timeWave18 = (this.uTime * 2.43) % TAU;
		const timeWave05 = (this.uTime * 0.675) % TAU;
		const timeBus = (this.uTime * 2.2) % TAU;
		for (let s = 0; s < this.groundSquareMats.length; s++) {
			const mat = this.groundSquareMats[s];
			mat.uniforms.uTime.value = this.uTime;
			mat.uniforms.uTimeRing.value = timeRing;
			mat.uniforms.uTimeWave.value = timeWave;
			mat.uniforms.uTimeWave18.value = timeWave18;
			mat.uniforms.uTimeWave05.value = timeWave05;
			mat.uniforms.uTimeBus.value = timeBus;
		}
		if (this.trafficShaderMat) {
			this.trafficShaderMat.uniforms.uTime.value = this.uTime;
		}
		if (this.trafficBackShaderMat) {
			this.trafficBackShaderMat.uniforms.uTime.value = this.uTime;
		}
		if (this.trafficFrontShaderMat) {
			this.trafficFrontShaderMat.uniforms.uTime.value = this.uTime;
		}
		if (this.bridgeShaderMat) {
			this.bridgeShaderMat.uniforms.uTime.value = this.uTime;
		}
		if (this.obstacleCoreShaderMat) {
			this.obstacleCoreShaderMat.uniforms.uTime.value = this.uTime;
		}
		if (this.obstacleRingShaderMat) {
			this.obstacleRingShaderMat.uniforms.uTime.value = this.uTime;
		}
		if (this.speedpadMat) {
			this.speedpadMat.uniforms.uTime.value = this.uTime;
		}
		if (this.speedpadInterMat) {
			this.speedpadInterMat.uniforms.uTime.value = this.uTime;
		}
		if (this.reactorForcefieldMat) {
			this.reactorForcefieldMat.uniforms.uTime.value = this.uTime;
		}
		if (this.powerTowerShaderMat) {
			this.powerTowerShaderMat.uniforms.uTime.value = this.uTime;
		}
		if (this.powerTowerCoreMat) {
			this.powerTowerCoreMat.uniforms.uTime.value = this.uTime;
		}
		if (this.pickupPylonShaderMat) {
			this.pickupPylonShaderMat.uniforms.uTime.value = this.uTime;
		}
		if (this.pickupBeamShaderMat) {
			this.pickupBeamShaderMat.uniforms.uTime.value = this.uTime;
		}
		if (this.pickupCoreShaderMat) {
			this.pickupCoreShaderMat.uniforms.uTime.value = this.uTime;
		}
		if (this.pickupJewelShaderMat) {
			this.pickupJewelShaderMat.uniforms.uTime.value = this.uTime;
		}
		if (this.pickupRingShaderMat) {
			this.pickupRingShaderMat.uniforms.uTime.value = this.uTime;
		}
		if (this.minigamePylonShaderMat) {
			this.minigamePylonShaderMat.uniforms.uTime.value = this.uTime;
		}
		if (this.minigameBeamShaderMat) {
			this.minigameBeamShaderMat.uniforms.uTime.value = this.uTime;
		}
		if (this.minigameJewelShaderMat) {
			this.minigameJewelShaderMat.uniforms.uTime.value = this.uTime;
		}
		if (this.minigameRingShaderMat) {
			this.minigameRingShaderMat.uniforms.uTime.value = this.uTime;
		}
		if (this.magBeamShaderMat) {
			this.magBeamShaderMat.uniforms.uTime.value = this.uTime;
		}
		if (this.magCoreShaderMat) {
			this.magCoreShaderMat.uniforms.uTime.value = this.uTime;
		}
		if (this.magRingShaderMat) {
			this.magRingShaderMat.uniforms.uTime.value = this.uTime;
		}

		// Update Center Power Tower, Second Tier, Fusion Reactor, 16-Region City & Power Collectors
		this.applyReactorAndCollapseVisuals(frameTime, false);

		// Animate 4 Center Court white spires + 4 colored mini-game objective spires + Grid Worms
		this.updatePickupDynamicMatrices(frameTime);
		this.updateMinigameSpireMatrices(frameTime);
		this.updateGridWorms(frameTime, viewerPos ?? this.viewCamera?.position);

		// Animate magnetic obstacle pickups (hover bobbing, gimbal rings, skyward launch)
		this.updateObstaclePickupMatrices(frameTime);

		// Animate 15-unit holographic Vehicle Keys above assigned switch pads
		this.updateVehicleKeys(frameTime);
	}

	private updatePickupDynamicMatrices(frameTime: number): void {
		if (!this.spiresGroup.visible || this.pickupInstances.length === 0 || this.pickupDynamicInstMeshes.length === 0) return;

		let staticDirty = false;
		let anyVisible = false;

		for (let i = 0; i < this.pickupInstances.length; i++) {
			const inst = this.pickupInstances[i];
			if (!inst.visible) continue;

			let wx = inst.placement.worldX;
			let wz = inst.placement.worldZ;
			let baseY = inst.baseOffsetY;
			let arcScale = 1.0;

			let spinBoost = inst.dimFactor > 0.5 ? 0.4 : 1.0;
			if (inst.animating) {
				inst.arcElapsed += frameTime;
				const u = Math.min(1.0, inst.arcElapsed / SPIRE_ARC_DURATION);
				const targetCoreY = this.getReactorCenterWorldY();
				spinBoost = 5.5;
				if (u >= 1.0) {
					inst.animating = false;
					inst.visible = false;
					this.setPickupStaticMatrix(i, wx, 0.0, wz, false);
					_spireAudioPos.x = 0.0;
					_spireAudioPos.y = targetCoreY;
					_spireAudioPos.z = 0.0;
					soundFX.impactSpireFlight(i, _spireAudioPos);
					this.triggerReactorCoreFlash();
					staticDirty = true;
					anyVisible = true;
					continue;
				}
				const horizU = MathUtils.smoothstep(u, 0.08, 1.0);
				wx = MathUtils.lerp(inst.arcStartX, 0.0, horizU);
				wz = MathUtils.lerp(inst.arcStartZ, 0.0, horizU);
				const distXZ = Math.hypot(inst.arcStartX, inst.arcStartZ);
				const arcApexAdd = Math.min(130.0, 38.0 + distXZ * 0.14);
				arcScale = 1.0 - 0.82 * MathUtils.smoothstep(u, 0.72, 1.0);
				baseY =
					MathUtils.lerp(inst.arcStartY, targetCoreY - PICKUP_HEIGHT * 0.5 * arcScale, MathUtils.smoothstep(u, 0.0, 1.0)) +
					Math.sin(u * Math.PI) * arcApexAdd;
				this.setPickupStaticMatrix(i, wx, baseY, wz, true, arcScale);
				_spireAudioPos.x = wx;
				_spireAudioPos.y = baseY + PICKUP_HEIGHT * 0.5 * arcScale;
				_spireAudioPos.z = wz;
				soundFX.updateSpireFlight(i, _spireAudioPos, u, frameTime);
				staticDirty = true;
			}

			anyVisible = true;
			inst.midCylinderRotY += frameTime * 2.2 * spinBoost;
			inst.upperCrownRotY = inst.midCylinderRotY;
			_pickupEuler.set(0, inst.midCylinderRotY, 0);
			_pickupQuat.setFromEuler(_pickupEuler);
			_pickupScale.set(arcScale, arcScale, arcScale);

			_pickupPos.set(wx, baseY + 9.12 * arcScale, wz);
			_pickupMat.compose(_pickupPos, _pickupQuat, _pickupScale);
			this.pickupRingLowerInst!.setMatrixAt(i, _pickupMat);

			_pickupPos.set(wx, baseY + 12.48 * arcScale, wz);
			_pickupMat.compose(_pickupPos, _pickupQuat, _pickupScale);
			this.pickupRingUpperInst!.setMatrixAt(i, _pickupMat);
		}

		if (staticDirty) {
			for (let m = 0; m < this.pickupStaticInstMeshes.length; m++) {
				this.pickupStaticInstMeshes[m].instanceMatrix.needsUpdate = true;
			}
		}
		if (anyVisible) {
			for (let m = 0; m < this.pickupDynamicInstMeshes.length; m++) {
				this.pickupDynamicInstMeshes[m].instanceMatrix.needsUpdate = true;
			}
		}
	}

	private updateMinigameSpireMatrices(frameTime: number): void {
		if (!this.spiresGroup.visible || this.minigameSpireInstances.length === 0 || this.minigameDynamicInstMeshes.length === 0) return;

		const phase = this.reactorPhase;
		const inIntro = phase === REACTOR_PHASE.MINIGAME_INTRO_CINEMATIC;
		const inActive = phase === REACTOR_PHASE.MINIGAME_ACTIVE;
		const inOutro = phase === REACTOR_PHASE.MINIGAME_OUTRO_POWERUP;
		const inRestoreCine = phase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC;
		const inRestoreActive = phase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE;
		const inRestoreReactorCine = phase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC;
		const inWormActive = phase === REACTOR_PHASE.WORM_ROUND_ACTIVE;
		const introElapsed = this.cinematicProgress * MINIGAME_INTRO_DURATION;
		const riseStartSec = Math.max(0.0, MINIGAME_INTRO_FLY_TO_DURATION - 0.2);
		const restoreCineElapsed = this.cinematicProgress * CINEMATIC_RESTORE_CHARGES_DURATION;
		const restoreRiseStartSec =
			CINEMATIC_RESTORE_CHARGES_FLY_IN + CINEMATIC_RESTORE_CHARGES_EXTEND + CINEMATIC_RESTORE_CHARGES_WAIT;
		const restoreRiseDur = Math.max(0.4, CINEMATIC_RESTORE_CHARGES_APPEAR + 0.4);

		let staticDirty = false;
		let dynDirty = false;

		for (let i = 0; i < this.minigameSpireInstances.length; i++) {
			const inst = this.minigameSpireInstances[i];

			if (inst.animating) {
				inst.arcElapsed += frameTime;
				const u = Math.min(1.0, inst.arcElapsed / SPIRE_ARC_DURATION);
				const targetY = inst.targetReactorCore ? this.getReactorCenterWorldY() : POWER_COLLECTOR_IMPACT_Y;
				if (u >= 1.0) {
					inst.animating = false;
					inst.visible = false;
					this.setMinigameSpireStaticMatrix(i, inst.arcTargetX, 0.0, inst.arcTargetZ, false);
					_spireAudioPos.x = inst.arcTargetX;
					_spireAudioPos.y = targetY;
					_spireAudioPos.z = inst.arcTargetZ;
					soundFX.impactSpireFlight(inst.flightSoundId, _spireAudioPos);
					if (inst.targetReactorCore) {
						this.triggerReactorCoreFlash();
					} else {
						this.triggerPowerCollectorFlash(inst.targetCollectorSquare);
					}
					staticDirty = true;
					dynDirty = true;
					continue;
				}
				const horizU = MathUtils.smoothstep(u, 0.06, 1.0);
				const wx = MathUtils.lerp(inst.arcStartX, inst.arcTargetX, horizU);
				const wz = MathUtils.lerp(inst.arcStartZ, inst.arcTargetZ, horizU);
				const distXZ = Math.hypot(inst.arcTargetX - inst.arcStartX, inst.arcTargetZ - inst.arcStartZ);
				const arcApexAdd = inst.targetReactorCore
					? Math.min(100.0, 34.0 + distXZ * 0.22)
					: Math.min(125.0, 42.0 + distXZ * 0.16);
				const arcScale = 1.0 - 0.82 * MathUtils.smoothstep(u, 0.72, 1.0);
				const baseY =
					MathUtils.lerp(inst.arcStartY, targetY - PICKUP_HEIGHT * 0.5 * arcScale, MathUtils.smoothstep(u, 0.0, 1.0)) +
					Math.sin(u * Math.PI) * arcApexAdd;

				this.setMinigameSpireStaticMatrix(i, wx, baseY, wz, true, arcScale);
				_spireAudioPos.x = wx;
				_spireAudioPos.y = baseY + PICKUP_HEIGHT * 0.5 * arcScale;
				_spireAudioPos.z = wz;
				soundFX.updateSpireFlight(inst.flightSoundId, _spireAudioPos, u, frameTime);

				inst.ringRotY += frameTime * 12.0;
				_pickupEuler.set(0, inst.ringRotY, 0);
				_pickupQuat.setFromEuler(_pickupEuler);
				_pickupScale.set(arcScale, arcScale, arcScale);
				_pickupPos.set(wx, baseY + 9.12 * arcScale, wz);
				_pickupMat.compose(_pickupPos, _pickupQuat, _pickupScale);
				this.minigameRingLowerInst!.setMatrixAt(i, _pickupMat);
				_pickupPos.set(wx, baseY + 12.48 * arcScale, wz);
				_pickupMat.compose(_pickupPos, _pickupQuat, _pickupScale);
				this.minigameRingUpperInst!.setMatrixAt(i, _pickupMat);
				staticDirty = true;
				dynDirty = true;
				continue;
			}

			// Non-flying colored spire visibility & floor rise / outro retract
			const assignedUnclaimed = inst.ownerId > 0 && !inst.claimed;
			let shouldShow = false;
			let targetY = -(PICKUP_HEIGHT + 0.5);

			if (assignedUnclaimed && !inst.targetReactorCore) {
				if (inIntro) {
					const riseU = MathUtils.clamp((introElapsed - riseStartSec) / MINIGAME_SPIRE_RISE_DURATION, 0.0, 1.0);
					const smoothRise = riseU * riseU * (3.0 - 2.0 * riseU);
					shouldShow = riseU > 0.001;
					targetY = -(1.0 - smoothRise) * (PICKUP_HEIGHT + 0.5);
				} else if (inActive) {
					if (inst.midRaceRising) {
						inst.riseElapsed = Math.min(MINIGAME_SPIRE_RISE_DURATION, inst.riseElapsed + frameTime);
						const riseU = MathUtils.clamp(inst.riseElapsed / MINIGAME_SPIRE_RISE_DURATION, 0.0, 1.0);
						const smoothRise = riseU * riseU * (3.0 - 2.0 * riseU);
						shouldShow = riseU > 0.001;
						targetY = -(1.0 - smoothRise) * (PICKUP_HEIGHT + 0.5);
						if (riseU >= 1.0) {
							inst.midRaceRising = false;
						}
					} else {
						shouldShow = true;
						targetY = 0.0;
					}
				} else if (inOutro) {
					const dropU = MathUtils.clamp(this.collapseElapsedSec / 1.0, 0.0, 1.0);
					const smoothDrop = dropU * dropU * (3.0 - 2.0 * dropU);
					shouldShow = dropU < 0.999;
					targetY = -smoothDrop * (PICKUP_HEIGHT + 0.5);
				} else if (inWormActive) {
					shouldShow = true;
					targetY = 0.0;
					if (inst.midRaceRising) {
						inst.riseElapsed = Math.min(MINIGAME_SPIRE_RISE_DURATION, inst.riseElapsed + frameTime * (MINIGAME_SPIRE_RISE_DURATION / WORM_TRANSFORM_DURATION_SEC));
						const riseU = inst.riseElapsed / MINIGAME_SPIRE_RISE_DURATION;
						targetY = -(1.0 - riseU * riseU * (3.0 - 2.0 * riseU)) * (PICKUP_HEIGHT + 0.5);
						if (riseU >= 1.0) inst.midRaceRising = false;
					}
				}
			} else if (assignedUnclaimed && inst.targetReactorCore) {
				if (inRestoreCine) {
					const riseU = MathUtils.clamp((restoreCineElapsed - restoreRiseStartSec) / restoreRiseDur, 0.0, 1.0);
					const smoothRise = riseU * riseU * (3.0 - 2.0 * riseU);
					shouldShow = riseU > 0.001;
					targetY = -(1.0 - smoothRise) * (PICKUP_HEIGHT + 0.5);
				} else if (inRestoreActive) {
					shouldShow = true;
					targetY = 0.0;
				} else if (inRestoreReactorCine) {
					const dropU = MathUtils.clamp(
						(this.cinematicProgress * CINEMATIC_RESTORE_REACTOR_DURATION) / 1.0,
						0.0,
						1.0
					);
					const smoothDrop = dropU * dropU * (3.0 - 2.0 * dropU);
					shouldShow = dropU < 0.999;
					targetY = -smoothDrop * (PICKUP_HEIGHT + 0.5);
				}
			}

			const visChanged = inst.visible !== shouldShow;
			const yChanged = shouldShow && Math.abs(targetY - inst.baseOffsetY) > 1e-3;
			if (visChanged || yChanged) {
				inst.visible = shouldShow;
				inst.baseOffsetY = targetY;
				this.setMinigameSpireStaticMatrix(i, inst.worldX, targetY, inst.worldZ, shouldShow, 1.0);
				staticDirty = true;
				if (!shouldShow || visChanged) dynDirty = true;
			}

			if (shouldShow) {
				inst.ringRotY += frameTime * 2.6;
				_pickupEuler.set(0, inst.ringRotY, 0);
				_pickupQuat.setFromEuler(_pickupEuler);
				_pickupScale.set(1.0, 1.0, 1.0);
				_pickupPos.set(inst.worldX, inst.baseOffsetY + 9.12, inst.worldZ);
				_pickupMat.compose(_pickupPos, _pickupQuat, _pickupScale);
				this.minigameRingLowerInst!.setMatrixAt(i, _pickupMat);
				_pickupPos.set(inst.worldX, inst.baseOffsetY + 12.48, inst.worldZ);
				_pickupMat.compose(_pickupPos, _pickupQuat, _pickupScale);
				this.minigameRingUpperInst!.setMatrixAt(i, _pickupMat);
				dynDirty = true;
			}
		}

		if (staticDirty) {
			for (let m = 0; m < this.minigameStaticInstMeshes.length; m++) {
				this.minigameStaticInstMeshes[m].instanceMatrix.needsUpdate = true;
			}
		}
		if (dynDirty) {
			for (let m = 0; m < this.minigameDynamicInstMeshes.length; m++) {
				this.minigameDynamicInstMeshes[m].instanceMatrix.needsUpdate = true;
			}
		}
	}

	private hideMagneticCollectable(instIdx: number): void {
		this.magBeamMesh?.setMatrixAt(instIdx, _pickupZeroMat);
		this.magCoreMesh?.setMatrixAt(instIdx, _pickupZeroMat);
		this.magRingMesh?.setMatrixAt(instIdx, _pickupZeroMat);
		this.magRingBMesh?.setMatrixAt(instIdx, _pickupZeroMat);
	}

	private writeMagneticCollectableMatrices(
		instIdx: number,
		wx: number,
		wz: number,
		beamAnchorY: number,
		currentY: number,
		beamFrac: number,
		scale: number,
		rotX: number,
		rotY: number,
		rotZ: number,
		ringAX: number,
		ringAY: number,
		ringAZ: number,
		ringBX: number,
		ringBY: number,
		ringBZ: number
	): void {
		if (beamFrac > 0.001) {
			const span = Math.max(0.1, currentY - beamAnchorY);
			const beamScaleY = (span / 5.70) * beamFrac;
			_pickupPos.set(wx, beamAnchorY, wz);
			_pickupQuat.identity();
			_pickupScale.set(1, beamScaleY, 1);
			_pickupMat.compose(_pickupPos, _pickupQuat, _pickupScale);
			this.magBeamMesh?.setMatrixAt(instIdx, _pickupMat);
		} else {
			this.magBeamMesh?.setMatrixAt(instIdx, _pickupZeroMat);
		}

		_pickupPos.set(wx, currentY, wz);
		_pickupScale.set(scale, scale, scale);

		_pickupEuler.set(rotX, rotY, rotZ);
		_pickupQuat.setFromEuler(_pickupEuler);
		_pickupMat.compose(_pickupPos, _pickupQuat, _pickupScale);
		this.magCoreMesh?.setMatrixAt(instIdx, _pickupMat);

		_pickupEuler.set(ringAX, ringAY, ringAZ);
		_pickupQuat.setFromEuler(_pickupEuler);
		_pickupMat.compose(_pickupPos, _pickupQuat, _pickupScale);
		this.magRingMesh?.setMatrixAt(instIdx, _pickupMat);

		_pickupEuler.set(ringBX, ringBY, ringBZ);
		_pickupQuat.setFromEuler(_pickupEuler);
		_pickupMat.compose(_pickupPos, _pickupQuat, _pickupScale);
		this.magRingBMesh?.setMatrixAt(instIdx, _pickupMat);
	}

	private updateObstaclePickupMatrices(frameTime: number): void {
		if (!this.obstacleGroup.visible || !this.magCoreMesh) return;

		const t = this.uTime;
		const DISSOLVE_DURATION = MAGNETIC_CHARGE_APPEAR_DURATION;
		let beamDirty = false;
		let coreDirty = false;
		let ringDirty = false;

		for (let i = 0; i < this.obstaclePickupInstances.length; i++) {
			const inst = this.obstaclePickupInstances[i];
			const shouldSpawn = this.isChargeSpawnedForPhase(this.reactorPhase, this.cinematicProgress);

			if (!shouldSpawn) {
				if (inst.spawned || inst.visible || inst.appearing) {
					inst.spawned = false;
					inst.appearing = false;
					inst.visible = false;
					this.hideMagneticCollectable(i);
					beamDirty = true;
					coreDirty = true;
					ringDirty = true;
				}
				continue;
			}

			if (!inst.collected && !inst.spawned) {
				inst.spawned = true;
				inst.appearing = frameTime > 0.0;
				inst.appearTimer = 0.0;
				inst.visible = true;
			}

			if (!inst.visible) continue;

			const wx = inst.obstacle.worldX;
			const wz = inst.obstacle.worldZ;

			if (inst.animating) {
				inst.dissolveTimer += frameTime;
				const progress = Math.min(1.0, inst.dissolveTimer / DISSOLVE_DURATION);

				if (progress >= 1.0) {
					inst.animating = false;
					inst.visible = false;
					this.hideMagneticCollectable(i);
					beamDirty = true;
					coreDirty = true;
					ringDirty = true;
					continue;
				}

				const shrink = 1.0 - progress;
				const scale = Math.max(0.0, shrink * (1.0 + 0.35 * Math.sin(progress * Math.PI)));
				inst.rotY += frameTime * 18.0;
				inst.rotX += frameTime * 12.0;
				inst.rotZ += frameTime * 9.0;
				const currentY = 6.85 + Math.sin(progress * Math.PI) * 0.35;

				this.writeMagneticCollectableMatrices(
					i, wx, wz, 1.15, currentY, 0.0, scale,
					inst.rotX, inst.rotY, inst.rotZ,
					inst.rotX * 1.5, inst.rotY * 1.2, 0.0,
					0.0, -inst.rotY * 1.3, inst.rotZ * 1.6
				);
				beamDirty = true;
				coreDirty = true;
				ringDirty = true;
			} else if (!inst.collected && inst.appearing) {
				inst.appearTimer += frameTime;
				const ap = Math.min(1.0, inst.appearTimer / DISSOLVE_DURATION);
				if (ap >= 1.0) {
					inst.appearing = false;
					inst.rotZ = 0.0;
				} else {
					const reverseP = 1.0 - ap;
					const scale = Math.max(0.0, ap * (1.0 + 0.35 * Math.sin(reverseP * Math.PI)));
					const spinRate = 1.0 - ap;
					inst.rotY -= frameTime * (2.2 + 15.8 * spinRate);
					inst.rotX -= frameTime * (1.4 + 10.6 * spinRate);
					inst.rotZ = reverseP * 2.8;
					const currentY = 6.85 + Math.sin(reverseP * Math.PI) * 0.35;
					const beamFrac = MathUtils.smoothstep(ap, 0.0, 0.75);

					this.writeMagneticCollectableMatrices(
						i, wx, wz, 1.15, currentY, beamFrac, scale,
						inst.rotX, inst.rotY, inst.rotZ,
						inst.rotX * 1.5, inst.rotY * 1.2, 0.0,
						0.0, -inst.rotY * 1.3, inst.rotZ * 1.6
					);
					beamDirty = true;
					coreDirty = true;
					ringDirty = true;
					continue;
				}
			}

			if (!inst.collected && !inst.appearing) {
				const phase = t + inst.phaseOffset;
				const hoverY = 6.85 + Math.sin(phase * 3.2) * 0.12;
				inst.rotY += frameTime * 2.2;
				inst.rotX += frameTime * 1.4;

				this.writeMagneticCollectableMatrices(
					i, wx, wz, 1.15, hoverY, 1.0, 1.0,
					inst.rotX, inst.rotY, 0.0,
					phase * 2.4, phase * 3.1, 0.0,
					-phase * 1.9, 0.0, phase * 2.8
				);
				beamDirty = true;
				coreDirty = true;
				ringDirty = true;
			}
		}

		if (beamDirty && this.magBeamMesh) {
			this.magBeamMesh.instanceMatrix.needsUpdate = true;
		}
		if (coreDirty && this.magCoreMesh) {
			this.magCoreMesh.instanceMatrix.needsUpdate = true;
		}
		if (ringDirty) {
			if (this.magRingMesh) this.magRingMesh.instanceMatrix.needsUpdate = true;
			if (this.magRingBMesh) this.magRingBMesh.instanceMatrix.needsUpdate = true;
		}
	}

	// --------------------------------------------------------------------------------
	// 15-Unit Holographic Vehicle Keys (Blender glTF + Custom Hologram Shaders)
	// --------------------------------------------------------------------------------
	private createKeyHoloBodyShader(keyColor: Color): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: addFarSkyboxUniforms({
				uTime: { value: 0.0 },
				uColor: { value: keyColor },
				uFade: { value: 1.0 },
				uGlitch: { value: 0.0 }
			}),
			vertexShader: `
				precision highp float;
				uniform float uTime;
				uniform float uGlitch;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec3 vLocalPos;

				void main() {
					vLocalPos = position;
					vec3 p = position;
					// Subtle high-tech holographic horizontal scanline micro-jitter
					float scanBand = sin(p.y * 16.0 - mod(uTime * 11.0, 6.2831853));
					float slice = smoothstep(0.92, 1.0, sin(p.y * 4.5 + mod(uTime * 5.0, 6.2831853)));
					p.x += slice * (0.04 + uGlitch * 0.14) * sin(uTime * 42.0);
					p += normal * (0.012 * scanBand);

					vec4 worldPos = modelMatrix * vec4(p, 1.0);
					vWorldPosition = worldPos.xyz;
					mat3 normalMat = mat3(modelMatrix);
					vec3 rawNorm = normalMat * normal;
					vNormal = length(rawNorm) > 1e-5 ? normalize(rawNorm) : vec3(0.0, 1.0, 0.0);
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;
				uniform float uTime;
				uniform vec3 uColor;
				uniform float uFade;
				uniform float uGlitch;
				${FAR_SKYBOX_UNIFORMS_GLSL}
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec3 vLocalPos;

				void main() {
					vec3 camDir = normalize(cameraPosition - vWorldPosition);
					float ndv = abs(dot(vNormal, camDir));
					float fresnel = pow(1.0 - max(0.0, ndv), 1.9);

					// Crisp volumetric hologram scanlines & upward projection refresh sweep
					float fineScan = 0.5 + 0.5 * sin(vWorldPosition.y * 18.0 - mod(uTime * 16.0, 6.2831853));
					float coarseGrid = pow(0.5 + 0.5 * sin(vLocalPos.x * 5.0 + mod(uTime * 3.0, 6.2831853)), 3.0);
					float refreshWave = pow(0.5 + 0.5 * sin(vWorldPosition.y * 1.15 - mod(uTime * 4.2, 6.2831853)), 6.0);

					// Holographic scanline modulation with deep saturated contrast (prevents white washout on bright cyan grid)
					float shimmer = 0.90 + 0.10 * sin(uTime * 19.0 + vWorldPosition.y * 0.8);
					float baseIntensity = (0.36 + 0.34 * fineScan + 0.28 * coarseGrid + 0.68 * refreshWave + 1.05 * fresnel) * shimmer;

					vec3 holoRgb = uColor * (baseIntensity * 1.15);
					holoRgb *= (1.0 + uGlitch * 0.65);

					float alpha = clamp((0.68 + 0.18 * fineScan + 0.32 * fresnel + 0.12 * refreshWave) * uFade, 0.0, 0.94);
					gl_FragColor = vec4(holoRgb, alpha);
					${applyTransparentFarFadeGLSL('vWorldPosition', 'gl_FragColor.rgb', 'gl_FragColor.a')}
				}
			`,
			transparent: true,
			depthWrite: true,
			blending: NormalBlending,
			side: DoubleSide
		});
	}

	private createKeyHoloCoreShader(keyColor: Color): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: {
				uTime: { value: 0.0 },
				uColor: { value: keyColor },
				uFade: { value: 1.0 }
			},
			vertexShader: `
				precision highp float;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;

				void main() {
					vec4 worldPos = modelMatrix * vec4(position, 1.0);
					vWorldPosition = worldPos.xyz;
					vec3 rawNorm = mat3(modelMatrix) * normal;
					vNormal = length(rawNorm) > 1e-5 ? normalize(rawNorm) : vec3(0.0, 1.0, 0.0);
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;
				uniform float uTime;
				uniform vec3 uColor;
				uniform float uFade;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;

				void main() {
					vec3 camDir = normalize(cameraPosition - vWorldPosition);
					float ndv = max(0.0, abs(dot(vNormal, camDir)));
					float pulse = 0.88 + 0.22 * sin(uTime * 7.2);
					// Pure chromatic HDR luminance triggers UnrealBloomPass neon halo without bleaching hues to white
					vec3 core = uColor * (1.85 * pulse + 0.38 * ndv);
					gl_FragColor = vec4(core * uFade, clamp(0.90 * uFade, 0.0, 1.0));
					${applyTransparentFarFadeGLSL('vWorldPosition', 'gl_FragColor.rgb', 'gl_FragColor.a')}
				}
			`,
			transparent: true,
			depthWrite: false,
			blending: AdditiveBlending,
			side: DoubleSide
		});
	}

	private createKeyHoloConeShader(keyColor: Color, isSpire = false): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: {
				uTime: { value: 0.0 },
				uColor: { value: keyColor },
				uFade: { value: 1.0 },
				uIsSpire: { value: isSpire ? 1.0 : 0.0 }
			},
			vertexShader: `
				precision highp float;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec2 vUv;

				void main() {
					vUv = uv;
					vec4 worldPos = modelMatrix * vec4(position, 1.0);
					vWorldPosition = worldPos.xyz;
					vec3 rawNorm = mat3(modelMatrix) * normal;
					vNormal = length(rawNorm) > 1e-5 ? normalize(rawNorm) : vec3(0.0, 1.0, 0.0);
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;
				uniform float uTime;
				uniform vec3 uColor;
				uniform float uFade;
				uniform float uIsSpire;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec2 vUv;

				void main() {
					vec3 camDir = normalize(cameraPosition - vWorldPosition);
					float fresnel = pow(1.0 - max(0.0, abs(dot(vNormal, camDir))), 1.7);
					float angle = (vUv.x - 0.5) * 6.2831853;
					float rays = 0.5 + 0.5 * sin(angle * 10.0 + mod(uTime * 2.4, 6.2831853));
					float riseScan = pow(0.5 + 0.5 * sin(vUv.y * 28.0 - mod(uTime * 11.0, 6.2831853)), 3.0);

					float edgeFade = uIsSpire > 0.5
						? smoothstep(0.0, 0.14, vUv.y) * (1.0 - smoothstep(0.32, 1.0, vUv.y))
						: smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.84, 1.0, vUv.y));

					float strength = uIsSpire > 0.5
						? (0.24 + 0.36 * rays + 0.30 * fresnel) * edgeFade
						: (0.24 + 0.34 * rays + 0.45 * riseScan + 0.55 * fresnel) * edgeFade;

					vec3 col = uColor * (1.28 + 0.65 * riseScan) * strength;
					float alpha = clamp(strength * (uIsSpire > 0.5 ? 0.22 : 0.38) * uFade, 0.0, 0.60);
					gl_FragColor = vec4(col * uFade, alpha);
					${applyTransparentFarFadeGLSL('vWorldPosition', 'gl_FragColor.rgb', 'gl_FragColor.a')}
				}
			`,
			transparent: true,
			depthWrite: false,
			blending: AdditiveBlending,
			side: DoubleSide
		});
	}

	private initVehicleKeyVisuals(): void {
		this.vehicleKeysGroup = new Group();
		this.vehicleKeysGroup.name = 'VehicleKeysGroup';
		this.obstacleGroup.add(this.vehicleKeysGroup);
		this.vehicleKeyVisuals = [];

		const coneGeom = new CylinderGeometry(4.4, 1.35, 1.0, 28, 1, true);
		const spireGeom = new CylinderGeometry(0.9, 2.8, 24.0, 20, 1, true);
		const ringAGeom = new TorusGeometry(2.75, 0.14, 8, 36);
		ringAGeom.rotateX(Math.PI * 0.5);
		const ringBGeom = new TorusGeometry(3.45, 0.10, 8, 36);
		ringBGeom.rotateX(Math.PI * 0.5);

		for (let i = 0; i < 4; i++) {
			const root = new Group();
			root.name = `VehicleKeySlot_${i}`;
			root.visible = false;

			const keyColor = new Color(0xffea00);
			const bodyMat = this.createKeyHoloBodyShader(keyColor);
			const coreMat = this.createKeyHoloCoreShader(keyColor);
			const frameMat = this.createKeyHoloCoreShader(keyColor);
			const edgeMat = new LineBasicMaterial({
				color: keyColor,
				transparent: true,
				opacity: 0.92,
				blending: AdditiveBlending,
				depthWrite: false
			});
			const coneMat = this.createKeyHoloConeShader(keyColor, false);
			const spireMat = this.createKeyHoloConeShader(keyColor, true);
			const ringMat = this.createKeyHoloCoreShader(keyColor);

			const coneMesh = new Mesh(coneGeom, coneMat);
			coneMesh.frustumCulled = false;
			coneMesh.renderOrder = 5;
			root.add(coneMesh);

			const spireBeamMesh = new Mesh(spireGeom, spireMat);
			spireBeamMesh.frustumCulled = false;
			spireBeamMesh.renderOrder = 5;
			root.add(spireBeamMesh);

			const ringAMesh = new Mesh(ringAGeom, ringMat);
			ringAMesh.frustumCulled = false;
			ringAMesh.renderOrder = 5;
			root.add(ringAMesh);

			const ringBMesh = new Mesh(ringBGeom, ringMat);
			ringBMesh.frustumCulled = false;
			ringBMesh.renderOrder = 5;
			root.add(ringBMesh);

			const spinner = new Group();
			spinner.name = `VehicleKeySpinner_${i}`;
			spinner.renderOrder = 6;
			root.add(spinner);

			this.vehicleKeysGroup.add(root);

			const entry = {
				armId: i,
				root,
				spinner,
				coneMesh,
				spireBeamMesh,
				ringAMesh,
				ringBMesh,
				bodyMat,
				coreMat,
				frameMat,
				edgeMat,
				coneMat,
				spireMat,
				ringMat,
				keyColor,
				modelAttached: false,
				animatingOut: false,
				dissolveTimer: 0.0,
				unlockAppearFrac: 0.0,
				rotY: i * 1.57,
				lastVisible: false
			};
			this.vehicleKeyVisuals.push(entry);
			this.tryAttachVehicleKeyModel(entry);
		}
	}

	private tryAttachVehicleKeyModel(entry: (typeof this.vehicleKeyVisuals)[number]): void {
		if (entry.modelAttached) return;
		try {
			const model = cloneGltfScene('assets/meshes/vehicleKey.gltf?v=key_v1');
			// Pitch steep ~68 deg upright so bow crystal, split optical blade & cyber teeth face approaching vehicles
			model.rotation.set(1.18, 0.0, 0.16);

			model.traverse((obj) => {
				if (!(obj as Mesh).isMesh) return;
				const mesh = obj as Mesh;
				mesh.frustumCulled = false;
				if (obj.name === 'Key_HoloCore') {
					mesh.material = entry.coreMat;
					mesh.renderOrder = 6;
				} else if (obj.name === 'Key_HoloFrame') {
					mesh.material = entry.frameMat;
					mesh.renderOrder = 6;
				} else {
					mesh.material = entry.bodyMat;
					mesh.renderOrder = 5;
					const edges = new EdgesGeometry(mesh.geometry, 24);
					const wire = new LineSegments(edges, entry.edgeMat);
					wire.frustumCulled = false;
					wire.renderOrder = 6;
					mesh.add(wire);
				}
			});

			entry.spinner.add(model);
			entry.modelAttached = true;
		} catch {
			// Will attach cleanly once asset preload finishes
		}
	}

	private updateVehicleKeys(frameTime: number): void {
		if (this.vehicleKeyVisuals.length === 0) return;
		if (!this.obstacleGroup.visible) {
			for (let i = 0; i < this.vehicleKeyVisuals.length; i++) {
				this.vehicleKeyVisuals[i].root.visible = false;
			}
			return;
		}

		const t = this.uTime;
		const DISSOLVE_DURATION = 0.42;
		const roofY = Math.max(0.0, this.secondTierVisualY);
		const beamAnchorY = roofY + 0.95;
		const appearFrac = this.switchChargeAppearFrac;
		const switchList = getSwitchPlacementsForPhase(this.reactorPhase);
		const isRestoreKeyPhase =
			this.reactorPhase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC ||
			this.reactorPhase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE;
		const phaseAllowsKeys =
			this.reactorPhase === REACTOR_PHASE.CINEMATIC_LOWERING ||
			isSwitchPhase(this.reactorPhase);

		for (let s = 0; s < 4; s++) {
			const kv = this.vehicleKeyVisuals[s];
			this.tryAttachVehicleKeyModel(kv);

			const k = this.switchKeys[s];
			const sw = switchList[s];

			// Sync color uniform & wireframe edge color (brightened subtly on edge lines for crisp halo)
			if (k && k.color > 0) {
				kv.keyColor.setHex(k.color);
				kv.edgeMat.color.setHex(k.color).lerp(_keyWhiteColor, 0.12);
			}

			kv.bodyMat.uniforms.uTime.value = t;
			kv.coreMat.uniforms.uTime.value = t;
			kv.frameMat.uniforms.uTime.value = t;
			kv.coneMat.uniforms.uTime.value = t;
			kv.spireMat.uniforms.uTime.value = t;
			kv.ringMat.uniforms.uTime.value = t;

			if (kv.animatingOut) {
				kv.dissolveTimer += frameTime;
				const progress = Math.min(1.0, kv.dissolveTimer / DISSOLVE_DURATION);
				if (progress >= 1.0) {
					kv.animatingOut = false;
					kv.lastVisible = false;
					kv.root.visible = false;
					continue;
				}
				const shrink = 1.0 - progress;
				const scale = Math.max(0.0, shrink * (1.0 + 0.30 * Math.sin(progress * Math.PI)));
				kv.rotY += frameTime * 11.0;
				const keyY = roofY + 8.6 + Math.sin(progress * Math.PI) * 2.2;
				kv.root.visible = true;
				kv.lastVisible = true;
				kv.root.position.set(sw.worldX, 0.0, sw.worldZ);
				kv.spinner.position.set(0.0, keyY, 0.0);
				kv.spinner.rotation.set(0.0, kv.rotY, 0.0);
				kv.spinner.scale.setScalar(scale);

				kv.coneMesh.visible = false;
				kv.spireBeamMesh.visible = false;
				kv.ringAMesh.visible = true;
				kv.ringBMesh.visible = false;
				kv.ringAMesh.position.set(0.0, beamAnchorY, 0.0);
				kv.ringAMesh.scale.setScalar(1.0 + progress * 0.8);

				kv.bodyMat.uniforms.uFade.value = shrink;
				kv.bodyMat.uniforms.uGlitch.value = progress;
				kv.coreMat.uniforms.uFade.value = shrink;
				kv.frameMat.uniforms.uFade.value = shrink;
				kv.ringMat.uniforms.uFade.value = shrink;
				kv.edgeMat.opacity = 0.92 * shrink;
				continue;
			}

			const hasActiveKey = Boolean(k && k.ownerId > 0 && !k.collected);
			let keyAppearFrac = appearFrac;
			if (isRestoreKeyPhase) {
				if (this.reactorPhase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE && isRestoreKeyUnlocked(k)) {
					kv.unlockAppearFrac = Math.min(1.0, kv.unlockAppearFrac + frameTime / 0.55);
				} else {
					kv.unlockAppearFrac = 0.0;
				}
				keyAppearFrac = kv.unlockAppearFrac;
			} else {
				kv.unlockAppearFrac = 0.0;
			}
			const shouldShow = hasActiveKey && keyAppearFrac > 0.001 && phaseAllowsKeys;

			if (!shouldShow) {
				if (kv.lastVisible) {
					kv.lastVisible = false;
					kv.root.visible = false;
				}
				continue;
			}

			kv.lastVisible = true;
			kv.root.visible = true;
			kv.root.position.set(sw.worldX, 0.0, sw.worldZ);

			const keyPhase = t + s * 1.57;
			let scale = 1.0;
			let fade = 1.0;
			let glitch = 0.0;
			if (keyAppearFrac < 0.999) {
				const revP = 1.0 - keyAppearFrac;
				scale = Math.max(0.01, keyAppearFrac * (1.0 + 0.18 * Math.sin(revP * Math.PI)));
				fade = keyAppearFrac;
				glitch = revP;
				kv.rotY += frameTime * (1.35 + 4.5 * revP);
			} else {
				kv.rotY += frameTime * 1.35;
			}

			const hoverY = roofY + 9.2 + Math.sin(keyPhase * 2.3) * 0.36;
			kv.spinner.position.set(0.0, hoverY, 0.0);
			kv.spinner.rotation.set(0.0, kv.rotY, 0.0);
			kv.spinner.scale.setScalar(scale);

			// Hologram projector cone stretching cleanly from switch pad to hovering key
			const coneSpan = Math.max(0.5, hoverY - beamAnchorY);
			kv.coneMesh.visible = true;
			kv.coneMesh.position.set(0.0, beamAnchorY + coneSpan * 0.5, 0.0);
			kv.coneMesh.scale.set(1.0, coneSpan, 1.0);

			// Tall beacon projection shaft above the key for crisp color legibility across the arena
			kv.spireBeamMesh.visible = true;
			kv.spireBeamMesh.position.set(0.0, hoverY + 13.5, 0.0);
			kv.spireBeamMesh.scale.set(1.0, 1.0, 1.0);

			kv.ringAMesh.visible = true;
			kv.ringAMesh.position.set(0.0, beamAnchorY + 0.06, 0.0);
			kv.ringAMesh.rotation.y = keyPhase * 1.2;
			kv.ringAMesh.scale.setScalar(1.0);

			kv.ringBMesh.visible = true;
			kv.ringBMesh.position.set(0.0, beamAnchorY + 0.22, 0.0);
			kv.ringBMesh.rotation.y = -keyPhase * 0.9;
			kv.ringBMesh.scale.setScalar(0.95 + 0.06 * Math.sin(keyPhase * 3.0));

			kv.bodyMat.uniforms.uFade.value = fade;
			kv.bodyMat.uniforms.uGlitch.value = glitch;
			kv.coreMat.uniforms.uFade.value = fade;
			kv.frameMat.uniforms.uFade.value = fade;
			kv.coneMat.uniforms.uFade.value = fade;
			kv.spireMat.uniforms.uFade.value = fade;
			kv.ringMat.uniforms.uFade.value = fade;
			kv.edgeMat.opacity = 0.92 * fade;
		}
	}

	// --------------------------------------------------------------------------------
	// Center Power Tower (Radiating Energy from Sky Downward to Floor)
	// --------------------------------------------------------------------------------
	private createPowerTowerShader(): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: {
				uTime: { value: 0.0 },
				uTowerHeight: { value: POWER_TOWER_HEIGHT },
				uPowerDown: { value: 0.0 }
			},
			vertexShader: `
				precision highp float;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec2 vUv;

				void main() {
					vUv = uv;
					vec4 worldPos = modelMatrix * vec4(position, 1.0);
					vWorldPosition = worldPos.xyz;
					vNormal = normalize(mat3(modelMatrix) * normal);
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;

				uniform float uTime;
				uniform float uTowerHeight;
				uniform float uPowerDown;
				varying vec3 vWorldPosition;
				varying vec3 vNormal;
				varying vec2 vUv;

				void main() {
					float y = vWorldPosition.y;
					float angle = (abs(vWorldPosition.x) > 0.0001 || abs(vWorldPosition.z) > 0.0001) ? atan(vWorldPosition.z, vWorldPosition.x) : 0.0;

					// 1. Cascading energy waves radiating from the fusion reactor downward to the floor
					float downSpeed = 4.2;
					float downPhase1 = y * 0.14 + mod(uTime * downSpeed, 6.2831853);
					float downWave1 = pow(0.5 + 0.5 * sin(downPhase1), 3.0);

					float downPhase2 = y * 0.07 + mod(uTime * (downSpeed * 0.65), 6.2831853);
					float downWave2 = pow(0.5 + 0.5 * sin(downPhase2), 2.0);

					// 2. Counter-rotating double-helix plasma ribbons cascading downward
					float helixTime = mod(uTime * 3.2, 6.2831853);
					float helix1 = pow(0.5 + 0.5 * sin(angle * 6.0 + y * 0.16 + helixTime), 8.0);
					float helix2 = pow(0.5 + 0.5 * sin(-angle * 6.0 + y * 0.16 + helixTime), 8.0);
					float helicalEnergy = max(helix1, helix2);

					// 3. Vertical power conduit busbars with downward plasma pulses
					float verticalConduits = pow(abs(cos(angle * 8.0)), 28.0) * (0.8 + 0.2 * sin(y * 0.35 - mod(uTime * 6.0, 6.2831853)));

					// 4. Quantum micro-shimmer
					float shimmer = 0.92 + 0.08 * sin(mod(uTime * 14.0, 6.2831853) + y * 3.0 + angle * 8.0);

					// 5. Hot plasma Fresnel edge glow on cylinder silhouette
					vec3 camDiff = cameraPosition - vWorldPosition;
					vec3 camDir = length(camDiff) > 1e-4 ? normalize(camDiff) : vec3(0.0, 1.0, 0.0);
					float fresnel = pow(1.0 - max(0.0, abs(dot(vNormal, camDir))), 2.2);

					// 6. Upper discharge emission near reactor base (y -> uTowerHeight)
					float skyCollector = smoothstep(uTowerHeight - 20.0, uTowerHeight, y);

					// 7. Ground impact discharge at the base where energy radiates into the floor (y -> 0)
					float groundDischarge = exp(-y * 0.12) * (0.85 + 0.25 * sin(mod(uTime * 4.0, 6.2831853)));

					// Color Composition with Crisp, Balanced Bloom
					vec3 cyanLaser = vec3(0.0, 1.15, 1.45);
					vec3 plasmaViolet = vec3(0.95, 0.15, 1.25);
					vec3 solarCore = vec3(1.35, 1.05, 0.25);
					vec3 whiteHot = vec3(1.4, 1.4, 1.4);

					vec3 basePlasma = mix(cyanLaser, plasmaViolet, 0.5 + 0.5 * sin(y * 0.04 + mod(uTime * 1.5, 6.2831853)));
					vec3 color = basePlasma * (downWave1 * 0.55 + downWave2 * 0.35 + helicalEnergy * 0.70 + fresnel * 0.45);
					color += cyanLaser * (verticalConduits * 0.60);
					color += solarCore * (groundDischarge * 0.75);
					color += mix(cyanLaser, whiteHot, 0.5) * (skyCollector * 0.65);
					color *= shimmer;

					float powerMul = 1.0 - uPowerDown;
					float alpha = clamp(downWave1 * 0.5 + helicalEnergy * 0.65 + fresnel * 0.6 + groundDischarge * 0.75 + verticalConduits * 0.65 + skyCollector * 0.7 + 0.22, 0.0, 1.0) * powerMul;

					gl_FragColor = vec4(color * powerMul, alpha);
					${applyTransparentFarFadeGLSL('vWorldPosition', 'gl_FragColor.rgb', 'gl_FragColor.a')}
					#include <colorspace_fragment>
				}
			`,
			side: DoubleSide,
			transparent: true,
			depthWrite: false
		});
	}

	private createPowerTowerCoreShader(): ShaderMaterial {
		return new ShaderMaterial({
			uniforms: {
				uTime: { value: 0.0 },
				uPowerDown: { value: 0.0 }
			},
			vertexShader: `
				precision highp float;
				varying vec3 vWorldPosition;
				void main() {
					vec4 worldPos = modelMatrix * vec4(position, 1.0);
					vWorldPosition = worldPos.xyz;
					gl_Position = projectionMatrix * viewMatrix * worldPos;
				}
			`,
			fragmentShader: `
				precision highp float;

				uniform float uTime;
				uniform float uPowerDown;
				varying vec3 vWorldPosition;

				void main() {
					float y = vWorldPosition.y;
					float corePhase = y * 0.14 + mod(uTime * 4.8, 6.2831853);
					float corePulse = pow(0.5 + 0.5 * sin(corePhase), 2.5);
					float microFlicker = 0.94 + 0.06 * sin(mod(uTime * 16.0, 6.2831853) + y * 5.0);

					vec3 laserCore = mix(vec3(0.0, 0.95, 1.35), vec3(1.35, 1.25, 1.1), corePulse * 0.5);
					float powerMul = 1.0 - uPowerDown;
					vec3 col = laserCore * (0.85 + corePulse * 0.45) * microFlicker * powerMul;

					float alpha = clamp(0.40 + corePulse * 0.25, 0.0, 0.75) * powerMul;
					gl_FragColor = vec4(col, alpha);
					${applyTransparentFarFadeGLSL('vWorldPosition', 'gl_FragColor.rgb', 'gl_FragColor.a')}
					#include <colorspace_fragment>
				}
			`,
			side: DoubleSide,
			transparent: true,
			depthWrite: false
		});
	}

	private createCenterPowerTower(): void {
		const radius = POWER_TOWER_RADIUS_WORLD; // 15.0 (diameter = 30.0 = 6 grid blocks)
		const initialHeight = POWER_TOWER_HEIGHT;

		this.powerTowerShaderMat = this.createPowerTowerShader();
		this.powerTowerCoreMat = this.createPowerTowerCoreShader();

		const towerGroup = new Group();

		// 1. Unit-height Outer Cascading Energy Conduit Cylinder (scaled smoothly downward as charges are collected)
		const outerGeom = new CylinderGeometry(radius - 0.15, radius, 1.0, 64, 64, true);
		outerGeom.translate(0, 0.5, 0);
		this.towerOuterMesh = new Mesh(outerGeom, this.powerTowerShaderMat);
		this.towerOuterMesh.scale.set(1, initialHeight, 1);
		this.towerOuterMesh.renderOrder = 5;
		towerGroup.add(this.towerOuterMesh);

		// 2. Unit-height Inner Supercharged Plasma Beam Core
		const coreGeom = new CylinderGeometry(radius * 0.48, radius * 0.50, 1.0, 32, 32, true);
		coreGeom.translate(0, 0.5, 0);
		this.towerCoreMesh = new Mesh(coreGeom, this.powerTowerCoreMat);
		this.towerCoreMesh.scale.set(1, initialHeight, 1);
		this.towerCoreMesh.renderOrder = 4;
		towerGroup.add(this.towerCoreMesh);

		// 3. Grounding Pedestal & Containment Collar Base at Y = 0.0
		const baseMat = attachFarSkyboxFade(new MeshBasicMaterial({ color: new Color(0x0a101d) }), false);
		const accentMat = attachFarSkyboxFade(new MeshBasicMaterial({ color: new Color(0x00f0ff) }), false);
		this.towerBaseMat = baseMat;
		this.towerAccentMat = accentMat;

		const pedestalGeom = new CylinderGeometry(radius + 0.6, radius + 1.8, 1.8, 48);
		pedestalGeom.translate(0, 0.9, 0);
		const pedestalMesh = new Mesh(pedestalGeom, baseMat);
		pedestalMesh.renderOrder = 3;
		towerGroup.add(pedestalMesh);

		const groundRingGeom = new RingGeometry(radius + 0.4, radius + 1.6, 48);
		groundRingGeom.rotateX(-Math.PI / 2);
		const groundRingMesh = new Mesh(groundRingGeom, accentMat);
		groundRingMesh.position.y = 1.81;
		groundRingMesh.renderOrder = 4;
		towerGroup.add(groundRingMesh);

		// 4. Magnetic Containment Rings along Tower Height (clipped dynamically as tower lowers)
		const ringGeom = new TorusGeometry(radius + 0.15, 0.35, 12, 48);
		ringGeom.rotateX(Math.PI / 2);
		const bezelGeom = new TorusGeometry(radius + 0.28, 0.12, 8, 48);
		bezelGeom.rotateX(Math.PI / 2);
		this.towerRings = [];

		for (let alt = 28.0; alt < initialHeight - 8.0; alt += 28.0) {
			const ringMesh = new Mesh(ringGeom, baseMat);
			ringMesh.position.y = alt;
			ringMesh.renderOrder = 6;
			towerGroup.add(ringMesh);

			const bezelMesh = new Mesh(bezelGeom, accentMat);
			bezelMesh.position.y = alt;
			bezelMesh.renderOrder = 6;
			towerGroup.add(bezelMesh);

			this.towerRings.push({ alt, ring: ringMesh, bezel: bezelMesh });
		}

		// 5. Redesigned Reactor Seating Collar at Tower Apex (seats the Blender Fusion Reactor flush)
		this.towerCollarGroup = new Group();
		const collarDiskGeom = new CylinderGeometry(radius + 0.9, radius + 0.15, 1.8, 48);
		collarDiskGeom.translate(0, -0.9, 0);
		const collarDiskMesh = new Mesh(collarDiskGeom, baseMat);
		collarDiskMesh.renderOrder = 6;
		this.towerCollarGroup.add(collarDiskMesh);

		const collarLipGeom = new TorusGeometry(radius + 0.55, 0.28, 10, 48);
		collarLipGeom.rotateX(Math.PI / 2);
		const collarLipMesh = new Mesh(collarLipGeom, accentMat);
		collarLipMesh.position.y = -0.1;
		collarLipMesh.renderOrder = 6;
		this.towerCollarGroup.add(collarLipMesh);

		this.towerCollarGroup.position.y = initialHeight;
		towerGroup.add(this.towerCollarGroup);

		// 6. Short Second Tier Surrounding Tower (Height ≈ Spire Height, Diameter = 6 + 8 = 14 intersections)
		this.secondTierGroup = new Group();
		const secondTierBuilt = buildProceduralSecondTier(
			SECOND_TIER_RADIUS_WORLD,
			SECOND_TIER_HEIGHT,
			this.losCutoutUniforms
		);
		this.cylBuildingShaderMat = secondTierBuilt.material;
		this.secondTierDepthPrepassMat = secondTierBuilt.depthPrepassMaterial;
		this.secondTierTransparentMat = secondTierBuilt.transparentMaterial;
		this.secondTierMesh = secondTierBuilt.mesh;
		this.secondTierMesh.renderOrder = 2;
		this.secondTierGroup.add(this.secondTierMesh);
		this.secondTierCutoutDepthMesh = new Mesh(secondTierBuilt.mesh.geometry, secondTierBuilt.depthPrepassMaterial);
		this.secondTierCutoutDepthMesh.name = 'CenterSecondTierCutoutDepth';
		this.secondTierCutoutDepthMesh.renderOrder = 9;
		this.secondTierCutoutDepthMesh.frustumCulled = false;
		this.secondTierCutoutDepthMesh.visible = false;
		this.secondTierCutoutMesh = new Mesh(secondTierBuilt.mesh.geometry, secondTierBuilt.transparentMaterial);
		this.secondTierCutoutMesh.name = 'CenterSecondTierCutoutOverlay';
		this.secondTierCutoutMesh.renderOrder = 10;
		this.secondTierCutoutMesh.frustumCulled = false;
		this.secondTierCutoutMesh.visible = false;
		this.secondTierGroup.add(this.secondTierCutoutDepthMesh, this.secondTierCutoutMesh);
		const tierRimGeom = new TorusGeometry(SECOND_TIER_RADIUS_WORLD + 0.12, 0.30, 10, 64);
		tierRimGeom.rotateX(Math.PI / 2);
		this.tierRimMat = attachFarSkyboxFade(new MeshBasicMaterial({ color: new Color(0x00f0ff) }), false);
		this.secondTierRimMesh = new Mesh(tierRimGeom, this.tierRimMat);
		this.secondTierRimMesh.position.y = SECOND_TIER_HEIGHT - 0.1;
		this.secondTierRimMesh.renderOrder = 5;
		this.secondTierGroup.add(this.secondTierRimMesh);
		towerGroup.add(this.secondTierGroup);

		// 7. Fusion Reactor Root (loaded from Blender GLTF atop tower)
		this.reactorGroup = new Group();
		this.reactorGroup.position.y = initialHeight;
		this.reactorLight = new PointLight(0x44eeff, 1200, 110, 2.0);
		this.reactorLight.position.set(0, REACTOR_HEIGHT * 0.45, 0);
		this.reactorGroup.add(this.reactorLight);
		towerGroup.add(this.reactorGroup);
		this.tryAttachReactorModel();

		this.powerTowerMesh = towerGroup;
		this.group.add(towerGroup);
	}

	private reactorLight: PointLight | null = null;

	private tryAttachReactorModel(): void {
		if (!this.reactorGroup || this.reactorEmissives.length > 0 || this.reactorYGears.length > 0) {
			return;
		}
		try {
			const model = cloneGltfScene('assets/meshes/reactor.gltf?v=reactor_v2');
			const clonedMatCache = new Map<MeshStandardMaterial, MeshStandardMaterial>();

			this.reactorYGears = [];
			this.reactorZGears = [];
			this.reactorZBaseQuats = [];
			this.reactorGimbals = [];
			this.reactorArmHinges = [];
			this.reactorArmFoldedRotZ = [];
			this.reactorArmTeleStages = [];
			this.reactorArmTeleRails = [];
			this.reactorEmissives = [];
			this.switchEmissives = [null, null, null, null];

			model.traverse((obj) => {
				const name = obj.name;
				if (name === 'Gear_LowerBull' || name === 'Gear_MidRing' || name === 'Gear_UpperCrown') {
					this.reactorYGears.push(obj);
				} else if (name.startsWith('Gear_Vertical_') || name.startsWith('Gear_UpperVert_')) {
					this.reactorZGears.push(obj);
					this.reactorZBaseQuats.push(obj.quaternion.clone());
				} else if (name.startsWith('CoreGimbal_')) {
					this.reactorGimbals.push(obj);
				}

				if ((obj as Mesh).isMesh) {
					const mesh = obj as Mesh;
					if (mesh.material instanceof MeshStandardMaterial) {
						let cloned = clonedMatCache.get(mesh.material);
						if (!cloned) {
							cloned = attachFarSkyboxFade(mesh.material.clone(), mesh.material.transparent);
							clonedMatCache.set(mesh.material, cloned);
							const mName = cloned.name;
							if (mName === 'Mat_SwitchGlow_North') {
								this.switchEmissives[0] = cloned;
							} else if (mName === 'Mat_SwitchGlow_East') {
								this.switchEmissives[1] = cloned;
							} else if (mName === 'Mat_SwitchGlow_South') {
								this.switchEmissives[2] = cloned;
							} else if (mName === 'Mat_SwitchGlow_West') {
								this.switchEmissives[3] = cloned;
							} else if (cloned.emissiveIntensity > 0) {
								this.reactorEmissives.push({
									mat: cloned,
									baseColor: cloned.emissive.clone(),
									baseIntensity: Math.max(1.2, cloned.emissiveIntensity),
									isCorePlasma: cloned.name === 'Mat_ReactorCorePlasma'
								});
							}
						}
						mesh.material = cloned;
					}
				}
			});

			const armDirs = ['North', 'East', 'South', 'West'] as const;
			const innerRailGeom = new BoxGeometry(16.6, 0.36, 0.26);
			const innerConduitGeom = new CylinderGeometry(0.105, 0.105, 16.6, 12);
			innerConduitGeom.rotateZ(Math.PI / 2);
			const cuffGeom = new BoxGeometry(0.55, 0.68, 0.58);

			for (let i = 0; i < armDirs.length; i++) {
				const dirName = armDirs[i];
				const hinge = model.getObjectByName(`ArmHinge_${dirName}`);
				if (!hinge) continue;

				this.reactorArmHinges.push(hinge);
				this.reactorArmFoldedRotZ.push(hinge.rotation.z);

				const strutMesh = model.getObjectByName(`ArmStrutL_${dirName}`) as Mesh | undefined;
				const conduitMesh = model.getObjectByName(`ArmConduit_${dirName}`) as Mesh | undefined;
				const pad = model.getObjectByName(`SwitchPad_${dirName}`);
				const strutMat = strutMesh?.material;
				const conduitMat = conduitMesh?.material;

				const teleStage = new Group();
				teleStage.name = `ArmTeleStage_${dirName}`;
				hinge.add(teleStage);
				if (pad) {
					teleStage.add(pad);
				}

				if (strutMat) {
					for (const sideZ of [-0.72, 0.72]) {
						const rail = new Mesh(innerRailGeom, strutMat);
						rail.position.set(8.8, 0.0, sideZ);
						rail.visible = false;
						teleStage.add(rail);
						this.reactorArmTeleRails.push(rail);

						const cuff = new Mesh(cuffGeom, strutMat);
						cuff.position.set(16.9, 0.0, sideZ);
						hinge.add(cuff);
					}
				}
				if (conduitMat) {
					const innerConduit = new Mesh(innerConduitGeom, conduitMat);
					innerConduit.position.set(8.8, 0.05, 0.0);
					innerConduit.visible = false;
					teleStage.add(innerConduit);
					this.reactorArmTeleRails.push(innerConduit);
				}

				this.reactorArmTeleStages.push(teleStage);
			}

			this.reactorGroup.add(model);
		} catch {
			// Model will attach cleanly once asset preload finishes
		}
	}

	private applyReactorAndCollapseVisuals(frameTime: number, immediate: boolean): void {
		this.tryAttachReactorModel();
		this.tryAttachPowerCollectorModels();

		const phase = this.reactorPhase;
		const p = this.cinematicProgress;
		const magStats = this.getMagneticStats();
		const smoothRate = Math.min(1.0, frameTime * 5.0);

		let targetTowerH = this.towerVisualHeight;
		let targetTierY = this.secondTierVisualY;
		let targetArmFrac = this.armDeployFrac;
		let targetArmExtend = 0.0;
		let targetChargeAppear = this.switchChargeAppearFrac;
		let targetGlow = 1.0;
		let targetSpinRate = 1.0;
		let targetPowered = true;

		if (
			(phase === REACTOR_PHASE.POWER_DOWN ||
				phase === REACTOR_PHASE.MINIGAME_OUTRO_POWERUP ||
				(phase === REACTOR_PHASE.WORM_ROUND_ACTIVE && (this.minigameFlags & MINIGAME_FLAG_FADING_OUT) !== 0) ||
				phase === REACTOR_PHASE.RESTORING_CITY ||
				phase === REACTOR_PHASE.SESSION_SUMMARY) &&
			!immediate
		) {
			this.collapseElapsedSec += frameTime;
		}

		const targetPowerDown = computeCityPowerDownMix(phase, p, this.collapseElapsedSec);
		const targetPadSink = computeChargePadSinkFrac(phase, p, this.collapseElapsedSec);

		if (phase === REACTOR_PHASE.ELEVATED) {
			targetTowerH = computeTowerHeightForCharges(magStats.pickedUp, DEFAULT_OBSTACLE_COUNT);
			targetTierY = SECOND_TIER_HEIGHT;
			targetArmFrac = 0.0;
			targetChargeAppear = 0.0;
			targetGlow = 1.0;
			targetSpinRate = 1.0 + (magStats.pickedUp / DEFAULT_OBSTACLE_COUNT) * 0.65;
			targetPowered = true;
		} else if (phase === REACTOR_PHASE.CINEMATIC_LOWERING) {
			const tSec = p * CINEMATIC_LOWERING_DURATION;
			const tWaitEnd = CINEMATIC_LOWERING_FLY_IN_DURATION + CINEMATIC_LOWERING_WAIT_BEFORE_ARMS;
			const tArmsEnd = tWaitEnd + CINEMATIC_LOWERING_ARMS_DURATION;
			const tChargesEnd = tArmsEnd + CINEMATIC_LOWERING_CHARGES_DURATION;
			const tDropEnd = tChargesEnd + CINEMATIC_LOWERING_TIER_DROP_DURATION;

			const settleU = MathUtils.smoothstep(tSec, 0.0, CINEMATIC_LOWERING_FLY_IN_DURATION * 0.85);
			const deployU = MathUtils.smoothstep(tSec, tWaitEnd, tArmsEnd);
			const chargeAppearU = MathUtils.clamp((tSec - tArmsEnd) / CINEMATIC_LOWERING_CHARGES_DURATION, 0.0, 1.0);
			const dropU = MathUtils.smoothstep(tSec, tChargesEnd, tDropEnd);

			const tierTop = SECOND_TIER_HEIGHT * (1.0 - dropU);
			targetTowerH = MathUtils.lerp(Math.max(SECOND_TIER_HEIGHT, this.towerVisualHeight), SECOND_TIER_HEIGHT, settleU);
			if (tSec > tChargesEnd) {
				targetTowerH = tierTop;
			}
			targetTierY = tierTop;
			targetArmFrac = deployU;
			targetChargeAppear = chargeAppearU;
			targetGlow = 1.0;
			targetSpinRate = 1.65;
			targetPowered = true;
		} else if (phase === REACTOR_PHASE.SWITCHES_ACTIVE) {
			targetTowerH = 0.0;
			targetTierY = 0.0;
			targetArmFrac = 1.0;
			targetChargeAppear = 1.0;
			targetGlow = 1.0;
			targetSpinRate = 1.4;
			targetPowered = true;
		} else if (phase === REACTOR_PHASE.CINEMATIC_SHUTDOWN) {
			const shutU = MathUtils.smoothstep(p, 0.30, 0.72);
			targetTowerH = 0.0;
			targetTierY = 0.0;
			targetArmFrac = 1.0;
			targetChargeAppear = 0.0;
			targetGlow = Math.max(0.0, 1.0 - shutU);
			targetSpinRate = Math.max(0.0, 1.4 * (1.0 - shutU));
			targetPowered = shutU < 0.92;
		} else if (
			phase === REACTOR_PHASE.POWER_DOWN ||
			isMinigamePhase(phase) ||
			isWormPhase(phase)
		) {
			targetTowerH = 0.0;
			targetTierY = 0.0;
			targetArmFrac = 1.0;
			targetChargeAppear = 0.0;
			targetGlow = 0.0;
			targetSpinRate = 0.0;
			targetPowered = false;
		} else if (phase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC) {
			const tSec = p * CINEMATIC_RESTORE_CHARGES_DURATION;
			const tExtendStart = CINEMATIC_RESTORE_CHARGES_FLY_IN;
			const tExtendEnd = tExtendStart + CINEMATIC_RESTORE_CHARGES_EXTEND;
			const tWaitEnd = tExtendEnd + CINEMATIC_RESTORE_CHARGES_WAIT;
			const extendU = MathUtils.smoothstep(tSec, tExtendStart, tExtendEnd);
			const appearU = MathUtils.clamp((tSec - tWaitEnd) / CINEMATIC_RESTORE_CHARGES_APPEAR, 0.0, 1.0);
			targetTowerH = 0.0;
			targetTierY = 0.0;
			targetArmFrac = 1.0;
			targetArmExtend = extendU;
			targetChargeAppear = appearU;
			targetGlow = 0.0;
			targetSpinRate = 0.0;
			targetPowered = false;
		} else if (phase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE) {
			targetTowerH = 0.0;
			targetTierY = 0.0;
			targetArmFrac = 1.0;
			targetArmExtend = 1.0;
			targetChargeAppear = 1.0;
			targetGlow = 0.0;
			targetSpinRate = 0.0;
			targetPowered = false;
		} else if (phase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC) {
			const tSec = p * CINEMATIC_RESTORE_REACTOR_DURATION;
			const tPowerStart = CINEMATIC_RESTORE_REACTOR_FLY_IN;
			const tPowerEnd = tPowerStart + CINEMATIC_RESTORE_POWER_ON_DURATION;
			const tRetractEnd = tPowerEnd + CINEMATIC_RESTORE_RETRACT_DURATION;
			const tTierEnd = tRetractEnd + CINEMATIC_RESTORE_TIER_RISE_DURATION;
			const tArmsEnd = tTierEnd + CINEMATIC_RESTORE_ARMS_DURATION;
			const tTowerEnd = tArmsEnd + CINEMATIC_RESTORE_TOWER_RISE_DURATION;

			const powerU = MathUtils.smoothstep(tSec, tPowerStart, tPowerEnd);
			const retractU = MathUtils.smoothstep(tSec, tPowerEnd, tRetractEnd);
			const tierU = MathUtils.smoothstep(tSec, tRetractEnd, tTierEnd);
			const armsU = MathUtils.smoothstep(tSec, tTierEnd, tArmsEnd);
			const towerU = MathUtils.smoothstep(tSec, tArmsEnd, tTowerEnd);

			const tierY = SECOND_TIER_HEIGHT * tierU;
			targetTowerH = tSec > tArmsEnd ? MathUtils.lerp(SECOND_TIER_HEIGHT, POWER_TOWER_HEIGHT, towerU) : tierY;
			targetTierY = tierY;
			targetArmFrac = 1.0 - armsU;
			targetArmExtend = 1.0 - retractU;
			targetChargeAppear = 0.0;
			targetGlow = powerU;
			targetSpinRate = 1.4 * powerU;
			targetPowered = powerU > 0.08;
		} else {
			// REACTOR_PHASE.RESTORING_CITY & REACTOR_PHASE.SESSION_SUMMARY (charges stay unrestored until next cycle)
			targetTowerH = POWER_TOWER_HEIGHT;
			targetTierY = SECOND_TIER_HEIGHT;
			targetArmFrac = 0.0;
			targetChargeAppear = 0.0;
			targetGlow = 1.0;
			targetSpinRate = 1.0;
			targetPowered = true;
		}

		const exactCinematic =
			phase === REACTOR_PHASE.CINEMATIC_LOWERING ||
			phase === REACTOR_PHASE.CINEMATIC_SHUTDOWN ||
			phase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC ||
			phase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC;
		if (immediate || exactCinematic) {
			this.towerVisualHeight = targetTowerH;
			this.secondTierVisualY = targetTierY;
			this.armDeployFrac = targetArmFrac;
			this.armExtendFrac = targetArmExtend;
			this.switchChargeAppearFrac = targetChargeAppear;
			this.reactorGlowLevel = targetGlow;
			this.reactorPowered = targetPowered;
		} else {
			this.towerVisualHeight = MathUtils.lerp(this.towerVisualHeight, targetTowerH, smoothRate);
			this.secondTierVisualY = MathUtils.lerp(this.secondTierVisualY, targetTierY, smoothRate);
			this.armDeployFrac = MathUtils.lerp(this.armDeployFrac, targetArmFrac, smoothRate);
			this.armExtendFrac = MathUtils.lerp(this.armExtendFrac, targetArmExtend, smoothRate);
			this.switchChargeAppearFrac = targetChargeAppear;
			this.reactorGlowLevel = targetGlow;
			this.reactorPowered = targetPowered;
		}
		this.powerDownMix = targetPowerDown;
		this.padSinkFrac = targetPadSink;
		if (!immediate && this.reactorCoreFlashTimer > 0.0) {
			this.reactorCoreFlashTimer = Math.max(0.0, this.reactorCoreFlashTimer - frameTime);
		}
		const flashU = this.reactorCoreFlashTimer > 0.0 ? this.reactorCoreFlashTimer / REACTOR_CORE_FLASH_DURATION : 0.0;
		const flashElapsed = REACTOR_CORE_FLASH_DURATION - this.reactorCoreFlashTimer;
		const flashGlow =
			flashU > 0.0 ? Math.min(1.0, flashElapsed / 0.12) * Math.pow(flashU, 0.75) : 0.0;

		const reactorBaseY = Math.max(0.0, this.towerVisualHeight);

		// 1. Inner Power Tower Column & Collar
		const shaftVisible =
			reactorBaseY > 0.25 &&
			phase !== REACTOR_PHASE.POWER_DOWN &&
			!isMinigamePhase(phase) &&
			!isWormPhase(phase) &&
			phase !== REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC &&
			phase !== REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE;
		if (this.towerOuterMesh) {
			this.towerOuterMesh.visible = shaftVisible;
			if (shaftVisible) this.towerOuterMesh.scale.set(1, reactorBaseY, 1);
		}
		if (this.towerCoreMesh) {
			this.towerCoreMesh.visible = shaftVisible;
			if (shaftVisible) this.towerCoreMesh.scale.set(1, Math.max(0.2, reactorBaseY - 0.5), 1);
		}
		if (this.towerCollarGroup) {
			this.towerCollarGroup.visible = reactorBaseY > 0.25;
			this.towerCollarGroup.position.y = reactorBaseY;
		}
		for (let i = 0; i < this.towerRings.length; i++) {
			const entry = this.towerRings[i];
			const show = shaftVisible && entry.alt <= reactorBaseY - 3.5;
			entry.ring.visible = show;
			entry.bezel.visible = show;
		}

		// 2. Cylindrical Second Tier
		if (this.secondTierGroup) {
			const restFrac = 1.0 - Math.max(0.0, Math.min(1.0, this.secondTierVisualY / SECOND_TIER_HEIGHT));
			this.secondTierGroup.visible = true;
			this.secondTierGroup.position.y = this.secondTierVisualY - SECOND_TIER_HEIGHT + 0.03 * restFrac;
		}

		// 3. Reactor Positioning, Gears, Arms, Emissives & Switch Glows
		if (this.reactorGroup) {
			this.reactorGroup.position.y = reactorBaseY;
			if (targetSpinRate > 0.001 && frameTime > 0) {
				this.reactorSpinPhase += frameTime * targetSpinRate;
			}
			const sp = this.reactorSpinPhase;
			for (let i = 0; i < this.reactorYGears.length; i++) {
				const dir = i % 2 === 0 ? 1 : -1;
				this.reactorYGears[i].rotation.y = sp * dir * (0.9 + i * 0.45);
			}
			for (let i = 0; i < this.reactorZGears.length; i++) {
				const dir = i % 2 === 0 ? 1 : -1;
				const baseQ = this.reactorZBaseQuats[i];
				if (baseQ) {
					_reactorSpinQuat.setFromAxisAngle(_reactorYAxis, sp * dir * 2.1);
					this.reactorZGears[i].quaternion.copy(baseQ).multiply(_reactorSpinQuat);
				} else {
					this.reactorZGears[i].rotation.y = sp * dir * 2.1;
				}
			}
			for (let i = 0; i < this.reactorGimbals.length; i++) {
				const g = this.reactorGimbals[i];
				if (i === 0) g.rotation.x = sp * 1.3;
				else if (i === 1) g.rotation.y = -sp * 1.7;
				else g.rotation.z = sp * 2.0;
			}

			const deployedPitchRot = MathUtils.lerp(-0.0297, -0.0161, this.armExtendFrac);
			for (let i = 0; i < this.reactorArmHinges.length; i++) {
				const foldedRot = this.reactorArmFoldedRotZ[i] ?? 1.501;
				this.reactorArmHinges[i].rotation.z = MathUtils.lerp(foldedRot, deployedPitchRot, this.armDeployFrac);
			}
			const teleOffsetX = this.armExtendFrac * SWITCH_ARM_EXTENSION_WORLD;
			for (let i = 0; i < this.reactorArmTeleStages.length; i++) {
				this.reactorArmTeleStages[i].position.x = teleOffsetX;
			}
			const showTeleRails = this.armExtendFrac > 0.001;
			for (let i = 0; i < this.reactorArmTeleRails.length; i++) {
				this.reactorArmTeleRails[i].visible = showTeleRails;
			}

			const pulse = 0.85 + 0.15 * Math.sin(this.uTime * 3.8);
			for (let i = 0; i < this.reactorEmissives.length; i++) {
				const item = this.reactorEmissives[i];
				if (!this.reactorPowered || this.reactorGlowLevel <= 0.01) {
					if (item.isCorePlasma && flashGlow > 0.01) {
						item.mat.emissive.copy(item.baseColor);
						item.mat.emissiveIntensity = item.baseIntensity * 2.4 * flashGlow;
					} else {
						item.mat.emissive.setRGB(0, 0, 0);
						item.mat.emissiveIntensity = 0.0;
					}
				} else {
					item.mat.emissive.copy(item.baseColor);
					const boost = item.isCorePlasma && flashGlow > 0.01 ? 1.0 + 1.4 * flashGlow : 1.0;
					item.mat.emissiveIntensity = item.baseIntensity * pulse * this.reactorGlowLevel * boost;
				}
			}

			const swPulse = 2.4 + 1.0 * Math.sin(this.uTime * 6.0);
			const switchGlowActive =
				(phase === REACTOR_PHASE.CINEMATIC_LOWERING && this.switchChargeAppearFrac > 0.01) ||
				isSwitchPhase(phase) ||
				phase === REACTOR_PHASE.CINEMATIC_SHUTDOWN ||
				phase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC ||
				phase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC;
			for (let i = 0; i < 4; i++) {
				const sMat = this.switchEmissives[i];
				if (!sMat) continue;
				const k = this.switchKeys[i];
				if (switchGlowActive) {
					const isRestorePhase =
						phase === REACTOR_PHASE.RESTORE_CHARGES_CINEMATIC || phase === REACTOR_PHASE.RESTORE_SWITCHES_ACTIVE;
					const padLevel = isRestorePhase ? 1.0 : this.reactorGlowLevel;
					if (!k || k.ownerId <= 0) {
						sMat.emissive.setHex(0x004455);
						sMat.emissiveIntensity = 0.25 * padLevel;
					} else if (k.collected) {
						sMat.emissive.setHex(0x00ffaa);
						sMat.emissiveIntensity = 1.9 * padLevel;
					} else if (isRestorePhase && !isRestoreKeyUnlocked(k)) {
						sMat.emissive.setHex(k.color || 0xff9900);
						sMat.emissiveIntensity = 0.45 * padLevel;
					} else {
						sMat.emissive.setHex(k.color || 0xff9900);
						sMat.emissiveIntensity = swPulse * padLevel;
					}
				} else if (!this.reactorPowered || this.reactorGlowLevel <= 0.01) {
					sMat.emissive.setRGB(0, 0, 0);
					sMat.emissiveIntensity = 0.0;
				} else {
					sMat.emissive.setHex(0x0088aa);
					sMat.emissiveIntensity = 0.65 * this.reactorGlowLevel;
				}
			}

			if (this.reactorLight) {
				const baseLight = this.reactorPowered ? 1200 * this.reactorGlowLevel * pulse : 0.0;
				this.reactorLight.intensity = Math.max(baseLight, 1800 * flashGlow);
			}
		}

		// 4. Independent 16-Region Drop & Lighting State (12 outer 250x250 squares + 4 inner 250x250 Center Court quadrants)
		const gammaLightDown = (rawDown: number): number => {
			const bright = Math.pow(Math.max(0.0, Math.min(1.0, 1.0 - rawDown)), 2.6);
			return 1.0 - bright;
		};

		let outerPowerDownSum = 0.0;
		for (let sq = 0; sq < TOTAL_GRID_SQUARES; sq++) {
			let dFrac = 0.0;
			let rawDown = 0.0;
			if (
				phase === REACTOR_PHASE.ELEVATED ||
				phase === REACTOR_PHASE.SESSION_SUMMARY ||
				phase === REACTOR_PHASE.CINEMATIC_LOWERING ||
				phase === REACTOR_PHASE.SWITCHES_ACTIVE ||
				phase === REACTOR_PHASE.CINEMATIC_SHUTDOWN
			) {
				dFrac = 0.0;
				rawDown = 0.0;
			} else if (phase === REACTOR_PHASE.POWER_DOWN) {
				const u = MathUtils.clamp(this.collapseElapsedSec / POWER_DOWN_DURATION, 0.0, 1.0);
				dFrac = u;
				rawDown = u;
			} else if (phase === REACTOR_PHASE.MINIGAME_OUTRO_POWERUP && sq === this.minigameRisingSquare) {
				const riseU = MathUtils.clamp(this.collapseElapsedSec / SQUARE_POWERUP_DURATION, 0.0, 1.0);
				dFrac = 1.0 - riseU;
				rawDown = 1.0 - riseU;
			} else if (phase === REACTOR_PHASE.RESTORING_CITY && sq >= OUTER_SQUARE_COUNT) {
				const riseTarget = 1.0 - MathUtils.clamp(this.collapseElapsedSec / CITY_RESTORE_DURATION, 0.0, 1.0);
				dFrac = immediate ? 0.0 : Math.min(this.regionDropFrac[sq], riseTarget);
				rawDown = immediate ? 0.0 : Math.min(this.regionPowerDown[sq], riseTarget);
			} else {
				const isPowered = (this.poweredSquaresMask & (1 << sq)) !== 0;
				if (
					phase === REACTOR_PHASE.WORM_ROUND_ACTIVE &&
					(this.minigameFlags & MINIGAME_FLAG_FADING_OUT) !== 0 &&
					isPowered &&
					sq < OUTER_SQUARE_COUNT
				) {
					// Synchronize the 3 restoring outer perimeter squares over 3.0s (leaving a 1.0s restored skyline hold)
					const riseTarget = 1.0 - MathUtils.clamp(this.collapseElapsedSec / 3.0, 0.0, 1.0);
					dFrac = immediate ? 0.0 : Math.min(this.regionDropFrac[sq], riseTarget);
					rawDown = immediate ? 0.0 : Math.min(this.regionPowerDown[sq], riseTarget);
				} else if (isPowered && !immediate && (this.regionDropFrac[sq] > 0.001 || this.regionPowerDown[sq] > 0.001)) {
					// Smoothly rise & power up sectors when powered on (e.g. 3 outer perimeter squares when Worm Hunt finishes)
					const step = Math.max(0.0, frameTime) / 3.0;
					dFrac = Math.max(0.0, this.regionDropFrac[sq] - step);
					rawDown = Math.max(0.0, this.regionPowerDown[sq] - step);
				} else {
					dFrac = isPowered ? 0.0 : 1.0;
					rawDown = isPowered ? 0.0 : 1.0;
				}
			}

			const lDown = gammaLightDown(rawDown);
			this.regionDropFrac[sq] = dFrac;
			this.regionPowerDown[sq] = rawDown;
			if (sq < OUTER_SQUARE_COUNT) {
				outerPowerDownSum += rawDown;
			}

			// Floor square (speedpads stay permanently lit since they are always functional)
			const floorMat = this.groundSquareMats[sq];
			if (floorMat) {
				floorMat.uniforms.uPowerDown.value = lDown;
			}

			// Regional buildings batch (skip draw entirely when fully sunken!)
			const bBatch = this.regionBuildingBatches[sq];
			if (bBatch) {
				bBatch.material.uniforms.uDropFrac.value = dFrac;
				bBatch.material.uniforms.uPowerDown.value = lDown;
				bBatch.mesh.visible = dFrac < 0.999 && bBatch.buildingIndices.length > 0;
			}

			// Regional mitered short walls (outer squares 0..11)
			if (sq < this.regionShortWallBatches.length) {
				const wBatch = this.regionShortWallBatches[sq];
				wBatch.material.uniforms.uDropFrac.value = dFrac;
				wBatch.material.uniforms.uPowerDown.value = lDown;
				wBatch.mesh.visible = wBatch.cellCount > 0 && dFrac < 0.999;
			}
		}

		// Dedicated Center Reactor Forcefield Square floor grid lighting:
		// Stays dark throughout all spire & worm mini-games and center spire collection,
		// then lights up cleanly as the Reactor rises and the city restores.
		if (this.reactorFloorMat) {
			let ffRawDown = 0.0;
			if (
				phase === REACTOR_PHASE.ELEVATED ||
				phase === REACTOR_PHASE.SESSION_SUMMARY ||
				phase === REACTOR_PHASE.CINEMATIC_LOWERING ||
				phase === REACTOR_PHASE.SWITCHES_ACTIVE ||
				phase === REACTOR_PHASE.CINEMATIC_SHUTDOWN
			) {
				ffRawDown = 0.0;
			} else if (phase === REACTOR_PHASE.POWER_DOWN) {
				ffRawDown = MathUtils.clamp(this.collapseElapsedSec / POWER_DOWN_DURATION, 0.0, 1.0);
			} else if (phase === REACTOR_PHASE.RESTORE_REACTOR_CINEMATIC) {
				const tSec = p * CINEMATIC_RESTORE_REACTOR_DURATION;
				ffRawDown = 1.0 - MathUtils.smoothstep(tSec, CINEMATIC_RESTORE_REACTOR_FLY_IN, CINEMATIC_RESTORE_REACTOR_DURATION);
			} else if (phase === REACTOR_PHASE.RESTORING_CITY) {
				ffRawDown = 0.0;
			} else {
				ffRawDown = 1.0;
			}
			this.reactorFloorMat.uniforms.uPowerDown.value = gammaLightDown(ffRawDown);
		}

		// Sync per-building lastDropFrac for skybridge visibility checks
		for (let i = 0; i < this.buildingVisuals.length; i++) {
			const bv = this.buildingVisuals[i];
			bv.lastDropFrac = this.regionDropFrac[bv.squareIndex] ?? 0.0;
		}

		// 4b. 4 Inner-Square Power Collectors (NE, SE, SW, NW — one per quadrant worm + spire round!)
		const activeMinigameSpec =
			(phase === REACTOR_PHASE.WORM_ROUND_ACTIVE ||
				phase === REACTOR_PHASE.MINIGAME_INTRO_CINEMATIC ||
				phase === REACTOR_PHASE.MINIGAME_ACTIVE ||
				phase === REACTOR_PHASE.MINIGAME_OUTRO_POWERUP) &&
			this.minigameRound < MINIGAME_ROUND_COUNT
				? PERIMETER_MINIGAMES[this.minigameRound]
				: null;
		const isStandbyPhase =
			phase === REACTOR_PHASE.WORM_ROUND_ACTIVE ||
			phase === REACTOR_PHASE.MINIGAME_INTRO_CINEMATIC ||
			phase === REACTOR_PHASE.MINIGAME_ACTIVE;
		const isFullPowerPhase =
			phase === REACTOR_PHASE.ELEVATED ||
			phase === REACTOR_PHASE.SESSION_SUMMARY ||
			phase === REACTOR_PHASE.CINEMATIC_LOWERING ||
			phase === REACTOR_PHASE.SWITCHES_ACTIVE ||
			phase === REACTOR_PHASE.CINEMATIC_SHUTDOWN;
		const collectorPulse = 0.85 + 0.15 * Math.sin(this.uTime * 3.8);

		for (let c = 0; c < this.powerCollectors.length; c++) {
			const col = this.powerCollectors[c];
			const colSpec = POWER_COLLECTORS[c];
			if (!immediate && col.flashTimer > 0.0) {
				col.flashTimer = Math.max(0.0, col.flashTimer - frameTime);
			}
			const cFlashU = col.flashTimer > 0.0 ? col.flashTimer / REACTOR_CORE_FLASH_DURATION : 0.0;
			const cFlashElapsed = REACTOR_CORE_FLASH_DURATION - col.flashTimer;
			const cFlashGlow = cFlashU > 0.0 ? Math.min(1.0, cFlashElapsed / 0.12) * Math.pow(cFlashU, 0.75) : 0.0;

			const isTargetCollector = activeMinigameSpec ? activeMinigameSpec.collectorIndex === c : false;
			let quadrantPowerDown = 0.0;
			let quadrantPowered = false;
			if (colSpec) {
				const adj = colSpec.adjacentOuterSquares;
				const innerSq = getInnerSquareIndexForRound(c);
				let pdSum = this.regionPowerDown[innerSq] ?? 0.0;
				let allOuterPowered = true;
				for (let k = 0; k < adj.length; k++) {
					pdSum += this.regionPowerDown[adj[k]] ?? 0.0;
					if ((this.poweredSquaresMask & (1 << adj[k])) === 0) {
						allOuterPowered = false;
					}
				}
				const innerPowered = (this.poweredSquaresMask & (1 << innerSq)) !== 0;
				quadrantPowered = allOuterPowered || innerPowered;
				quadrantPowerDown = pdSum / (adj.length + 1);
			}

			let targetColDrop = 0.0;
			let colRawDown = 0.0;
			if (isFullPowerPhase) {
				targetColDrop = 0.0;
				colRawDown = 0.0;
			} else if (phase === REACTOR_PHASE.POWER_DOWN) {
				const u = MathUtils.clamp(this.collapseElapsedSec / POWER_DOWN_DURATION, 0.0, 1.0);
				targetColDrop = u;
				colRawDown = u;
			} else {
				// Active quadrant collector stands ready to receive spires & stays raised through outro;
				// completed quadrants stay raised & lit; future quadrants stay sunken.
				targetColDrop = isTargetCollector || quadrantPowered ? 0.0 : 1.0;
				colRawDown = quadrantPowerDown;
			}

			col.dropFrac = immediate
				? targetColDrop
				: MathUtils.lerp(col.dropFrac, targetColDrop, Math.min(1.0, frameTime * 4.5));
			if (Math.abs(col.dropFrac - targetColDrop) < 0.002) {
				col.dropFrac = targetColDrop;
			}

			const smoothColDrop = col.dropFrac * col.dropFrac * (3.0 - 2.0 * col.dropFrac);
			col.root.position.y = -smoothColDrop * (POWER_COLLECTOR_HEIGHT + 1.2);
			col.root.visible = col.dropFrac < 0.998;

			const sqBright = Math.pow(Math.max(0.0, Math.min(1.0, 1.0 - colRawDown)), 2.6);
			const spinRate = sqBright > 0.05 ? 0.55 + 1.15 * sqBright : cFlashGlow * 2.8;
			if (col.root.visible && frameTime > 0 && spinRate > 0.001) {
				col.spinPhase += frameTime * spinRate;
			}
			if (col.christmasTree) {
				const standbyBase = isStandbyPhase && isTargetCollector ? 0.12 : 0.0;
				col.christmasTree.update(
					this.uTime,
					sqBright,
					standbyBase,
					cFlashGlow,
					cFlashElapsed,
					col.spinPhase
				);
			} else {
				if (col.ringUpper) col.ringUpper.rotation.y = -col.spinPhase * 1.65;

				for (let e = 0; e < col.emissives.length; e++) {
					const em = col.emissives[e];
					const standbyBase = isStandbyPhase && isTargetCollector ? 0.12 : 0.0;
					const activeLevel = Math.max(sqBright * collectorPulse, standbyBase);
					const flashAdd = em.isCore ? cFlashGlow * 2.6 : cFlashGlow * 1.2;
					const intensity = em.baseIntensity * (activeLevel + flashAdd);
					if (intensity <= 0.01) {
						em.mat.emissive.setRGB(0, 0, 0);
						em.mat.emissiveIntensity = 0.0;
					} else {
						em.mat.emissive.copy(em.baseColor);
						em.mat.emissiveIntensity = intensity;
					}
				}
			}
		}

		this.centerpieces.update(this.uTime, this.regionDropFrac, this.regionPowerDown);
		if (this.viewCamera) this.greenery?.update(this.uTime, this.regionDropFrac, this.regionPowerDown, this.viewCamera);
		if (this.birthdayDecor) {
			this.birthdayDecor.update(this.uTime, this.regionDropFrac, this.regionPowerDown, immediate ? 0.0 : frameTime);
		}

		// 4c. Center Court Tower, Highways & Containment Border Walls Lighting
		let innerPowerDownSum = 0.0;
		for (let sq = OUTER_SQUARE_COUNT; sq < TOTAL_GRID_SQUARES; sq++) {
			innerPowerDownSum += this.regionPowerDown[sq];
		}
		const centerRawDown = innerPowerDownSum / INNER_SQUARE_COUNT;
		const centerLightDown = gammaLightDown(centerRawDown);
		const outerAvgDown = outerPowerDownSum / OUTER_SQUARE_COUNT;
		const outerLightDown = gammaLightDown(outerAvgDown);
		const reactorOffMix = 1.0 - this.reactorGlowLevel;

		if (this.powerTowerShaderMat) {
			this.powerTowerShaderMat.uniforms.uTowerHeight.value = Math.max(8.0, reactorBaseY);
			this.powerTowerShaderMat.uniforms.uPowerDown.value = reactorOffMix;
		}
		if (this.powerTowerCoreMat) {
			this.powerTowerCoreMat.uniforms.uPowerDown.value = reactorOffMix;
		}
		if (this.towerAccentMat) {
			const glowCol = !this.reactorPowered ? 0.05 : this.reactorGlowLevel;
			this.towerAccentMat.color.setRGB(0.0, 0.94 * glowCol, 1.0 * glowCol);
		}
		if (this.tierRimMat) {
			const rimBright = Math.max(0.03, 1.0 - centerLightDown);
			this.tierRimMat.color.setRGB(0.0, 0.94 * rimBright, 1.0 * rimBright);
		}
		if (this.cylBuildingShaderMat) {
			this.cylBuildingShaderMat.uniforms.uPowerDown.value = centerLightDown;
		}

		// 5. Charge Pads, Highways, Speedpads, Border Walls, White Spires & Skybridges
		this.obstaclePadGroup.position.y = -this.padSinkFrac * CHARGE_PAD_DROP_DEPTH;
		const padsAboveFloor = this.padSinkFrac < 0.999;
		this.obstaclePadGroup.visible = padsAboveFloor;
		const padPowerDown = computeChargePadPowerDownMix(phase, p, this.collapseElapsedSec);
		const padLightDown = gammaLightDown(padPowerDown);
		if (this.obstacleCoreShaderMat) {
			this.obstacleCoreShaderMat.uniforms.uPowerDown.value = padLightDown;
		}
		if (this.obstacleRingShaderMat) {
			this.obstacleRingShaderMat.uniforms.uPowerDown.value = padLightDown;
		}
		if (this.obstacleBaseMat) {
			const padTint = 1.0 - padLightDown * 0.85;
			this.obstacleBaseMat.color.setHex(0x0f1522).multiplyScalar(padTint);
		}
		if (this.obstaclePylonMat) {
			const padTint = 1.0 - padLightDown * 0.85;
			this.obstaclePylonMat.color.setHex(0x242d3e).multiplyScalar(padTint);
		}
		for (let i = 0; i < this.obstaclePadMeshes.length; i++) {
			this.obstaclePadMeshes[i].visible = padsAboveFloor;
		}

		if (this.trafficBackShaderMat) {
			this.trafficBackShaderMat.uniforms.uPowerDown.value = centerLightDown;
		}
		if (this.trafficFrontShaderMat) {
			this.trafficFrontShaderMat.uniforms.uPowerDown.value = centerLightDown;
		}
		for (let i = 0; i < this.highwayMeshes.length; i++) {
			this.highwayMeshes[i].visible = true;
		}

		for (let i = 0; i < this.speedpadMeshes.length; i++) {
			this.speedpadMeshes[i].visible = true;
		}

		if (this.wallShaderMat) {
			this.wallShaderMat.uniforms.uPowerDown.value = outerLightDown;
			this.wallShaderMat.depthWrite = false;
		}
		if (this.wallSolidShaderMat) {
			this.wallSolidShaderMat.uniforms.uPowerDown.value = outerLightDown;
		}
		for (let i = 0; i < this.borderWallGroups.length; i++) {
			const wg = this.borderWallGroups[i];
			wg.visible = true;
			wg.position.y = 0.0;
		}

		this.updateBuildingCollapseAndSpires(phase, frameTime, immediate);
		const bridgePowerDown = phase === REACTOR_PHASE.POWER_DOWN ? centerLightDown : 0.0;
		const bridgeDissolve = phase === REACTOR_PHASE.POWER_DOWN ? centerRawDown : 0.0;
		const bridgesGone = phase === REACTOR_PHASE.POWER_DOWN && (1.0 - MathUtils.smoothstep(centerRawDown, 0.0, 0.92)) <= 0.002;
		this.updateSkybridgesVisibility(phase, frameTime, immediate, bridgeDissolve, bridgePowerDown, bridgesGone);
	}

	/** Fades each skybridge in smoothly over 1.5s only after both attached buildings' squares reach full height & power. */
	private updateSkybridgesVisibility(
		_phase: REACTOR_PHASE,
		frameTime: number,
		immediate: boolean,
		pDown: number,
		lightDown: number,
		dissolvedGone: boolean
	): void {
		const fadeInStep = immediate ? 1.0 : Math.max(0.0, frameTime) / 1.5;
		const fadeOutStep = immediate ? 1.0 : Math.max(0.0, frameTime) / 0.5;

		let anyBridgeVisible = false;
		let anyBridgePartial = false;

		for (let i = 0; i < this.skybridgeEntries.length; i++) {
			const entry = this.skybridgeEntries[i];
			const bv1 = this.buildingVisuals[entry.b1Idx];
			const bv2 = this.buildingVisuals[entry.b2Idx];
			const sq1 = bv1 ? bv1.squareIndex : CENTER_SQUARE_INDEX;
			const sq2 = bv2 ? bv2.squareIndex : CENTER_SQUARE_INDEX;
			const bothRaised =
				(this.regionDropFrac[sq1] ?? 0.0) <= 1e-4 &&
				(this.regionDropFrac[sq2] ?? 0.0) <= 1e-4 &&
				(this.regionPowerDown[sq1] ?? 0.0) <= 0.05 &&
				(this.regionPowerDown[sq2] ?? 0.0) <= 0.05;

			const rawNextFade = bothRaised
				? immediate
					? 1.0
					: Math.min(1.0, entry.fade + fadeInStep)
				: immediate
					? 0.0
					: Math.max(0.0, entry.fade - fadeOutStep);
			const nextFade = rawNextFade >= 1.0 - 1e-5 ? 1.0 : rawNextFade <= 1e-5 ? 0.0 : rawNextFade;

			if (immediate || Math.abs(nextFade - entry.fade) > 1e-5) {
				entry.fade = nextFade;
				const vecIdx = Math.floor(i / 4);
				const comp = i - vecIdx * 4;
				const pack = this.skybridgeFadeUniforms[vecIdx];
				if (pack) {
					if (comp === 0) pack.x = nextFade;
					else if (comp === 1) pack.y = nextFade;
					else if (comp === 2) pack.z = nextFade;
					else pack.w = nextFade;
				}
			}

			if (nextFade > 0.002) {
				anyBridgeVisible = true;
				if (nextFade < 0.998) {
					anyBridgePartial = true;
				}
			}
		}

		if (this.bridgeShaderMat) {
			this.bridgeShaderMat.uniforms.uPowerDown.value = lightDown;
			this.bridgeShaderMat.depthWrite = pDown < 0.01 && !anyBridgePartial;
		}
		if (this.skybridgeMesh) {
			this.skybridgeMesh.visible = !dissolvedGone && anyBridgeVisible;
		}
	}

	/** Legacy white spire hook (white spires removed; colored restore spires animate in updateMinigameSpireMatrices). */
	private updateBuildingCollapseAndSpires(_phase: REACTOR_PHASE, _frameTime: number, _immediate: boolean): void {
		// No white pickupInstances remain; colored restore spires are animated via updateMinigameSpireMatrices.
	}

	private setCutoutSuppressedForReflection(suppressed: boolean): void {
		if (suppressed) {
			this.losCutoutSavedStrength = this.losCutoutUniforms.uLosCutoutParams.value.w;
			this.losCutoutUniforms.uLosCutoutParams.value.w = 0.0;
			this.losCutoutSavedVisibleMeshes.length = 0;
			const hideSlot = (slot: { depthMesh: Mesh; colorMesh: Mesh }): void => {
				if (slot.depthMesh.visible) {
					slot.depthMesh.visible = false;
					this.losCutoutSavedVisibleMeshes.push(slot.depthMesh);
				}
				if (slot.colorMesh.visible) {
					slot.colorMesh.visible = false;
					this.losCutoutSavedVisibleMeshes.push(slot.colorMesh);
				}
			};
			for (let i = 0; i < this.buildingCutoutPool.length; i++) hideSlot(this.buildingCutoutPool[i]);
			for (let i = 0; i < this.shortWallCutoutPool.length; i++) hideSlot(this.shortWallCutoutPool[i]);
			for (let i = 0; i < this.skybridgeCutoutPool.length; i++) hideSlot(this.skybridgeCutoutPool[i]);
			if (this.secondTierCutoutDepthMesh && this.secondTierCutoutDepthMesh.visible) {
				this.secondTierCutoutDepthMesh.visible = false;
				this.losCutoutSavedVisibleMeshes.push(this.secondTierCutoutDepthMesh);
			}
			if (this.secondTierCutoutMesh && this.secondTierCutoutMesh.visible) {
				this.secondTierCutoutMesh.visible = false;
				this.losCutoutSavedVisibleMeshes.push(this.secondTierCutoutMesh);
			}
		} else {
			this.losCutoutUniforms.uLosCutoutParams.value.w = this.losCutoutSavedStrength;
			for (let i = 0; i < this.losCutoutSavedVisibleMeshes.length; i++) {
				this.losCutoutSavedVisibleMeshes[i].visible = true;
			}
			this.losCutoutSavedVisibleMeshes.length = 0;
		}
	}

	/** Immediately resets all camera occlusion cutouts and hides all transparent overlay slices. */
	public clearCameraOcclusionCutout(): void {
		this.losCutoutStrength = 0.0;
		this.losCutoutUniforms.uLosCutoutParams.value.set(
			LOS_CUTOUT_INNER_R,
			LOS_CUTOUT_OUTER_R,
			LOS_CUTOUT_MIN_OPACITY,
			0.0
		);
		this.deactivateAllCutoutOverlays();
	}

	private deactivateAllCutoutOverlays(): void {
		for (let r = 0; r < this.regionBuildingBatches.length; r++) {
			this.regionBuildingBatches[r].material.uniforms.uLosCutoutActive.value = 0.0;
		}
		for (let s = 0; s < this.regionShortWallBatches.length; s++) {
			this.regionShortWallBatches[s].material.uniforms.uLosCutoutActive.value = 0.0;
		}
		if (this.bridgeShaderMat) {
			this.bridgeShaderMat.uniforms.uLosCutoutActive.value = 0.0;
		}
		if (this.cylBuildingShaderMat) {
			this.cylBuildingShaderMat.uniforms.uLosCutoutActive.value = 0.0;
		}
		for (let i = 0; i < this.buildingCutoutPool.length; i++) {
			this.buildingCutoutPool[i].depthMesh.visible = false;
			this.buildingCutoutPool[i].colorMesh.visible = false;
		}
		for (let i = 0; i < this.shortWallCutoutPool.length; i++) {
			this.shortWallCutoutPool[i].depthMesh.visible = false;
			this.shortWallCutoutPool[i].colorMesh.visible = false;
		}
		for (let i = 0; i < this.skybridgeCutoutPool.length; i++) {
			this.skybridgeCutoutPool[i].depthMesh.visible = false;
			this.skybridgeCutoutPool[i].colorMesh.visible = false;
		}
		if (this.secondTierCutoutDepthMesh) {
			this.secondTierCutoutDepthMesh.visible = false;
		}
		if (this.secondTierCutoutMesh) {
			this.secondTierCutoutMesh.visible = false;
		}
		this.losCutoutAnyActive = false;
	}

	/**
	 * Updates the per-frame GPU line-of-sight cutout window (Option C + GPU Aperture).
	 * Only structures blocking the camera-to-vehicle ray activate cutout mode, keeping
	 * all other regional batches 100% solid opaque with zero extra draw calls when clear.
	 */
	public updateCameraOcclusionCutout(
		camera: Camera,
		targetX: number,
		targetY: number,
		targetZ: number,
		enabled: boolean,
		dt: number,
		options?: {
			innerRadius?: number;
			outerRadius?: number;
			excludeSecondTier?: boolean;
		}
	): void {
		this.losCamPos.copy(camera.position);
		const camX = this.losCamPos.x;
		const camY = this.losCamPos.y;
		const camZ = this.losCamPos.z;
		const innerR = options?.innerRadius ?? LOS_CUTOUT_INNER_R;
		const outerR = options?.outerRadius ?? LOS_CUTOUT_OUTER_R;
		const overlayPad = outerR + 1.0;
		const includeSecondTier = !options?.excludeSecondTier;

		// Unwrap target Z to the nearest +/-1000m cylindrical image relative to camera Z
		const unwrappedTargetZ = targetZ - 1000.0 * Math.floor((targetZ - camZ) / 1000.0 + 0.5);
		const segLen = Math.hypot(targetX - camX, targetY - camY, unwrappedTargetZ - camZ);
		const canEvaluate = enabled && camY < 1200.0 && segLen >= 1.5;

		// Build canonical Z-wrap shifts needed when camera-to-target crosses the +/-500m N/S seam
		const shiftsZ = this.losCutoutShiftsZ;
		shiftsZ.length = 0;
		if (canEvaluate) {
			shiftsZ.push(0.0);
			const minSegZ = Math.min(camZ, unwrappedTargetZ);
			const maxSegZ = Math.max(camZ, unwrappedTargetZ);
			if (minSegZ - overlayPad < -500.0) shiftsZ.push(1000.0);
			if (maxSegZ + overlayPad > 500.0) shiftsZ.push(-1000.0);
		}

		// 1. Tight occlusion trigger check: only open cutout when a structure actually blocks sightline
		let isBlockedNow = false;
		if (canEvaluate) {
			const tMaxTrigger = Math.max(0.05, (segLen - 1.5) / segLen);
			const swHalfW = SHORT_WALL_WIDTH * 0.5;
			for (let si = 0; si < shiftsZ.length && !isBlockedNow; si++) {
				const zShift = shiftsZ[si];
				const az = camZ + zShift;
				const bz = unwrappedTargetZ + zShift;

				// 1a. Center Second Tier cylinder (skipped when framing Center Reactor itself)
				if (includeSecondTier && this.secondTierVisualY > 0.15) {
					if (
						segmentIntersectsCylinderY(
							camX, camY, az,
							targetX, targetY, bz,
							0.0, 0.0, SECOND_TIER_RADIUS_WORLD,
							0.0, this.secondTierVisualY,
							LOS_CUTOUT_TRIGGER_PAD, 0.0, tMaxTrigger
						)
					) {
						isBlockedNow = true;
						break;
					}
				}

				// 1b. Buildings (skip sunken regions)
				for (let i = 0; i < this.buildingFootprints.length; i++) {
					const vis = this.buildingVisuals[i];
					if (vis && this.regionDropFrac[vis.squareIndex] > 0.99) continue;
					if (
						segmentIntersectsBuilding(
							camX, camY, az,
							targetX, targetY, bz,
							this.buildingFootprints[i],
							LOS_CUTOUT_TRIGGER_PAD, 0.0, tMaxTrigger, true
						)
					) {
						isBlockedNow = true;
						break;
					}
				}
				if (isBlockedNow) break;

				// 1c. Short walls (skip sunken outer squares & broad-phase by square AABB)
				for (let s = 0; s < OUTER_SQUARE_COUNT && !isBlockedNow; s++) {
					if (this.regionDropFrac[s] > 0.99) continue;
					const bnd = this.shortWallSquareBounds[s];
					if (!bnd) continue;
					if (
						!segmentIntersectsAABB(
							camX, camY, az,
							targetX, targetY, bz,
							bnd.minX, 0.0, bnd.minZ,
							bnd.maxX, SHORT_WALL_HEIGHT, bnd.maxZ,
							LOS_CUTOUT_TRIGGER_PAD, 0.0, tMaxTrigger
						)
					) {
						continue;
					}
					const cells = this.shortWallsBySquare[s];
					for (let c = 0; c < cells.length; c++) {
						const cell = cells[c];
						if (
							segmentIntersectsAABB(
								camX, camY, az,
								targetX, targetY, bz,
								cell.worldX - swHalfW, 0.0, cell.worldZ - swHalfW,
								cell.worldX + swHalfW, SHORT_WALL_HEIGHT, cell.worldZ + swHalfW,
								LOS_CUTOUT_TRIGGER_PAD, 0.0, tMaxTrigger
							)
						) {
							isBlockedNow = true;
							break;
						}
					}
				}
				if (isBlockedNow) break;

				// 1d. Visible skybridges
				for (let i = 0; i < this.skybridgeSpecs.length; i++) {
					const entry = this.skybridgeEntries[i];
					if (!entry || entry.fade <= 0.01) continue;
					if (
						segmentIntersectsSkybridge(
							camX, camY, az,
							targetX, targetY, bz,
							this.skybridgeSpecs[i],
							LOS_CUTOUT_TRIGGER_PAD, 0.0, tMaxTrigger
						)
					) {
						isBlockedNow = true;
						break;
					}
				}
			}
		}

		// 2. Smoothly ramp cutout strength (fast open ~90ms, smooth close ~150ms)
		const safeDt = Math.min(Math.max(dt, 0.0), 0.1);
		if (isBlockedNow) {
			this.losCutoutStrength = Math.min(1.0, this.losCutoutStrength + safeDt * 11.0);
		} else {
			this.losCutoutStrength = Math.max(0.0, this.losCutoutStrength - safeDt * 6.5);
		}

		this.losCutoutUniforms.uLosTargetPos.value.set(targetX, targetY, targetZ);
		this.losCutoutUniforms.uLosCutoutParams.value.set(
			innerR,
			outerR,
			LOS_CUTOUT_MIN_OPACITY,
			this.losCutoutStrength
		);

		// 3. Fast path: when clear and faded out, keep 0 extra draw calls
		if (this.losCutoutStrength <= 0.001 || !canEvaluate) {
			if (this.losCutoutAnyActive) {
				this.deactivateAllCutoutOverlays();
			}
			return;
		}

		// 4. Conservative overlay slice collection (padded by full outerRadius + margin so
		//    every opaque fragment discarded inside the cutout window has its overlay rendered)
		for (let i = 0; i < this.buildingCutoutPool.length; i++) {
			this.buildingCutoutPool[i].depthMesh.visible = false;
			this.buildingCutoutPool[i].colorMesh.visible = false;
		}
		for (let i = 0; i < this.shortWallCutoutPool.length; i++) {
			this.shortWallCutoutPool[i].depthMesh.visible = false;
			this.shortWallCutoutPool[i].colorMesh.visible = false;
		}
		for (let i = 0; i < this.skybridgeCutoutPool.length; i++) {
			this.skybridgeCutoutPool[i].depthMesh.visible = false;
			this.skybridgeCutoutPool[i].colorMesh.visible = false;
		}
		if (this.secondTierCutoutDepthMesh) {
			this.secondTierCutoutDepthMesh.visible = false;
		}
		if (this.secondTierCutoutMesh) {
			this.secondTierCutoutMesh.visible = false;
		}

		let activeRegionMask = 0;
		let bldgPoolUsed = 0;
		let bldgOverflowRegionMask = 0;

		for (let i = 0; i < this.buildingFootprints.length; i++) {
			const vis = this.buildingVisuals[i];
			const rIdx = vis ? vis.batchIdx : 0;
			if (this.regionDropFrac[rIdx] > 0.99) continue;
			const b = this.buildingFootprints[i];
			let hits = false;
			for (let si = 0; si < shiftsZ.length; si++) {
				const zShift = shiftsZ[si];
				if (
					segmentIntersectsBuilding(
						camX, camY, camZ + zShift,
						targetX, targetY, unwrappedTargetZ + zShift,
						b, overlayPad, 0.0, 1.0, false
					)
				) {
					hits = true;
					break;
				}
			}
			if (!hits) continue;
			activeRegionMask |= 1 << rIdx;
			const sliceGeom = this.buildingSliceGeoms[i];
			const batch = this.regionBuildingBatches[rIdx];
			if (!sliceGeom || !batch) continue;
			if (bldgPoolUsed < this.buildingCutoutPool.length) {
				const slot = this.buildingCutoutPool[bldgPoolUsed++];
				slot.depthMesh.geometry = sliceGeom;
				slot.depthMesh.material = batch.depthPrepassMaterial;
				slot.depthMesh.visible = true;
				slot.colorMesh.geometry = sliceGeom;
				slot.colorMesh.material = batch.transparentMaterial;
				slot.colorMesh.visible = true;
			} else {
				bldgOverflowRegionMask |= 1 << rIdx;
			}
		}

		// Rare overflow safety fallback: render entire affected region in overlay slot
		if (bldgOverflowRegionMask !== 0 && this.buildingCutoutPool.length > 0) {
			let slotIdx = this.buildingCutoutPool.length - 1;
			for (let r = 0; r < this.regionBuildingBatches.length && slotIdx >= 0; r++) {
				if ((bldgOverflowRegionMask & (1 << r)) === 0) continue;
				const batch = this.regionBuildingBatches[r];
				const slot = this.buildingCutoutPool[slotIdx--];
				slot.depthMesh.geometry = batch.mesh.geometry;
				slot.depthMesh.material = batch.depthPrepassMaterial;
				slot.depthMesh.visible = true;
				slot.colorMesh.geometry = batch.mesh.geometry;
				slot.colorMesh.material = batch.transparentMaterial;
				slot.colorMesh.visible = true;
			}
		}

		for (let r = 0; r < this.regionBuildingBatches.length; r++) {
			this.regionBuildingBatches[r].material.uniforms.uLosCutoutActive.value =
				(activeRegionMask & (1 << r)) !== 0 ? 1.0 : 0.0;
		}

		// Short walls (12 outer squares)
		let activeShortWallMask = 0;
		let swPoolUsed = 0;
		const swHalfW = SHORT_WALL_WIDTH * 0.5;
		for (let s = 0; s < this.regionShortWallBatches.length; s++) {
			const batch = this.regionShortWallBatches[s];
			if (batch.cellCount === 0 || this.regionDropFrac[s] > 0.99) continue;
			const bnd = this.shortWallSquareBounds[s];
			if (!bnd) continue;
			let hits = false;
			for (let si = 0; si < shiftsZ.length && !hits; si++) {
				const zShift = shiftsZ[si];
				const az = camZ + zShift;
				const bz = unwrappedTargetZ + zShift;
				if (
					!segmentIntersectsAABB(
						camX, camY, az,
						targetX, targetY, bz,
						bnd.minX, 0.0, bnd.minZ,
						bnd.maxX, SHORT_WALL_HEIGHT, bnd.maxZ,
						overlayPad, 0.0, 1.0
					)
				) {
					continue;
				}
				const cells = this.shortWallsBySquare[s];
				for (let c = 0; c < cells.length; c++) {
					const cell = cells[c];
					if (
						segmentIntersectsAABB(
							camX, camY, az,
							targetX, targetY, bz,
							cell.worldX - swHalfW, 0.0, cell.worldZ - swHalfW,
							cell.worldX + swHalfW, SHORT_WALL_HEIGHT, cell.worldZ + swHalfW,
							overlayPad, 0.0, 1.0
						)
					) {
						hits = true;
						break;
					}
				}
			}
			if (hits && swPoolUsed < this.shortWallCutoutPool.length) {
				activeShortWallMask |= 1 << s;
				const slot = this.shortWallCutoutPool[swPoolUsed++];
				slot.depthMesh.geometry = batch.mesh.geometry;
				slot.depthMesh.material = batch.depthPrepassMaterial;
				slot.depthMesh.visible = true;
				slot.colorMesh.geometry = batch.mesh.geometry;
				slot.colorMesh.material = batch.transparentMaterial;
				slot.colorMesh.visible = true;
			}
		}
		for (let s = 0; s < this.regionShortWallBatches.length; s++) {
			this.regionShortWallBatches[s].material.uniforms.uLosCutoutActive.value =
				(activeShortWallMask & (1 << s)) !== 0 ? 1.0 : 0.0;
		}

		// Skybridges (per-bridge slice overlay pool)
		let skybridgeActive = false;
		if (this.skybridgeMesh && this.bridgeShaderMat && this.bridgeDepthPrepassMat && this.bridgeTransparentMat) {
			let brPoolUsed = 0;
			let brOverflow = false;
			for (let i = 0; i < this.skybridgeSpecs.length; i++) {
				const entry = this.skybridgeEntries[i];
				if (!entry || entry.fade <= 0.01) continue;
				const br = this.skybridgeSpecs[i];
				let hits = false;
				for (let si = 0; si < shiftsZ.length; si++) {
					const zShift = shiftsZ[si];
					if (
						segmentIntersectsSkybridge(
							camX, camY, camZ + zShift,
							targetX, targetY, unwrappedTargetZ + zShift,
							br, overlayPad, 0.0, 1.0
						)
					) {
						hits = true;
						break;
					}
				}
				if (!hits) continue;
				skybridgeActive = true;
				const sliceGeom = this.skybridgeSliceGeoms[i];
				if (!sliceGeom) continue;
				if (brPoolUsed < this.skybridgeCutoutPool.length) {
					const slot = this.skybridgeCutoutPool[brPoolUsed++];
					slot.depthMesh.geometry = sliceGeom;
					slot.depthMesh.material = this.bridgeDepthPrepassMat;
					slot.depthMesh.visible = true;
					slot.colorMesh.geometry = sliceGeom;
					slot.colorMesh.material = this.bridgeTransparentMat;
					slot.colorMesh.visible = true;
				} else {
					brOverflow = true;
				}
			}
			if (brOverflow && this.skybridgeCutoutPool.length > 0) {
				for (let p = 0; p < this.skybridgeCutoutPool.length; p++) {
					this.skybridgeCutoutPool[p].depthMesh.visible = false;
					this.skybridgeCutoutPool[p].colorMesh.visible = false;
				}
				const slot = this.skybridgeCutoutPool[0];
				slot.depthMesh.geometry = this.skybridgeMesh.geometry;
				slot.depthMesh.material = this.bridgeDepthPrepassMat;
				slot.depthMesh.visible = true;
				slot.colorMesh.geometry = this.skybridgeMesh.geometry;
				slot.colorMesh.material = this.bridgeTransparentMat;
				slot.colorMesh.visible = true;
			}
			this.bridgeShaderMat.uniforms.uLosCutoutActive.value = skybridgeActive ? 1.0 : 0.0;
		}

		// Center Second Tier cylindrical structure
		let secondTierActive = false;
		if (
			includeSecondTier &&
			this.secondTierVisualY > 0.1 &&
			this.cylBuildingShaderMat &&
			this.secondTierCutoutDepthMesh &&
			this.secondTierCutoutMesh
		) {
			for (let si = 0; si < shiftsZ.length; si++) {
				const zShift = shiftsZ[si];
				if (
					segmentIntersectsCylinderY(
						camX, camY, camZ + zShift,
						targetX, targetY, unwrappedTargetZ + zShift,
						0.0, 0.0, SECOND_TIER_RADIUS_WORLD,
						0.0, this.secondTierVisualY,
						overlayPad, 0.0, 1.0
					)
				) {
					secondTierActive = true;
					break;
				}
			}
			this.cylBuildingShaderMat.uniforms.uLosCutoutActive.value = secondTierActive ? 1.0 : 0.0;
			this.secondTierCutoutDepthMesh.visible = secondTierActive;
			this.secondTierCutoutMesh.visible = secondTierActive;
		} else if (this.cylBuildingShaderMat) {
			this.cylBuildingShaderMat.uniforms.uLosCutoutActive.value = 0.0;
		}

		this.losCutoutAnyActive = true;
	}

	public resetVisualState(): void {
		this.clearCameraOcclusionCutout();
		soundFX.clearSpireFlights();
		this.wallAnimTime = 0.0;
		this.reactorCoreFlashTimer = 0.0;
		this.reactorPhase = REACTOR_PHASE.ELEVATED;
		this.cinematicProgress = 0.0;
		this.collapseElapsedSec = 0.0;
		this.minigameRound = 255;
		this.minigameFlags = 0;
		this.minigameRisingSquare = MINIGAME_NO_RISING_SQUARE;
		this.poweredSquaresMask = ALL_SQUARES_POWERED_MASK;
		this.minigameTimerSec = 0.0;
		this.minigameSpires = createEmptyMinigameSpires();
		this.restoreSpires.length = 0;
		this.worms.length = 0;
		if (this.wormsGroup) {
			this.wormsGroup.visible = false;
			for (let i = 0; i < this.wormVisuals.length; i++) {
				this.wormVisuals[i].root.visible = false;
				this.wormVisuals[i].targetRing.visible = false;
				this.wormVisuals[i].loopRect.reset();
			}
			for (let i = 0; i < this.spireRiseRings.length; i++) {
				this.updateSpireRiseRings(this.spireRiseRings[i], undefined);
			}
		}
		for (let i = 0; i < this.vehicleKeyVisuals.length; i++) {
			this.vehicleKeyVisuals[i].unlockAppearFrac = 0.0;
			this.vehicleKeyVisuals[i].animatingOut = false;
			this.vehicleKeyVisuals[i].dissolveTimer = 0.0;
		}
		for (let s = 0; s < this.powerCollectors.length; s++) {
			this.powerCollectors[s].flashTimer = 0.0;
			this.powerCollectors[s].dropFrac = 0.0;
		}
		this.syncCollectedObstaclePickups([], false);
		for (let i = 0; i < this.pickupInstances.length; i++) {
			const inst = this.pickupInstances[i];
			inst.collected = false;
			inst.animating = false;
			inst.arcElapsed = 0.0;
			inst.arcStartX = inst.placement.worldX;
			inst.arcStartY = 0.0;
			inst.arcStartZ = inst.placement.worldZ;
			inst.spawned = false;
			inst.visible = false;
			inst.baseOffsetY = -(PICKUP_HEIGHT + 0.5);
			inst.dimFactor = 0.0;
			for (let a = 0; a < this.spireDimAttributes.length; a++) {
				(this.spireDimAttributes[a].array as Float32Array)[i] = 0.0;
			}
			this.setPickupStaticMatrix(i, inst.placement.worldX, inst.baseOffsetY, inst.placement.worldZ, false);
		}
		for (let i = 0; i < this.minigameSpireInstances.length; i++) {
			const vis = this.minigameSpireInstances[i];
			vis.ownerId = 0;
			vis.claimed = false;
			vis.visible = false;
			vis.animating = false;
			vis.arcElapsed = 0.0;
			vis.midRaceRising = false;
			vis.riseElapsed = MINIGAME_SPIRE_RISE_DURATION;
			vis.baseOffsetY = -(PICKUP_HEIGHT + 0.5);
			this.setMinigameSpireStaticMatrix(i, 0, vis.baseOffsetY, 0, false);
		}
		for (let a = 0; a < this.spireDimAttributes.length; a++) {
			this.spireDimAttributes[a].needsUpdate = true;
		}
		for (let m = 0; m < this.pickupStaticInstMeshes.length; m++) {
			this.pickupStaticInstMeshes[m].instanceMatrix.needsUpdate = true;
		}
		for (let m = 0; m < this.pickupDynamicInstMeshes.length; m++) {
			this.pickupDynamicInstMeshes[m].instanceMatrix.needsUpdate = true;
		}
		for (let m = 0; m < this.minigameStaticInstMeshes.length; m++) {
			this.minigameStaticInstMeshes[m].instanceMatrix.needsUpdate = true;
		}
		for (let m = 0; m < this.minigameDynamicInstMeshes.length; m++) {
			this.minigameDynamicInstMeshes[m].instanceMatrix.needsUpdate = true;
		}
		this.updatePickupDynamicMatrices(0.0);
		this.updateMinigameSpireMatrices(0.0);
		this.syncProgressionState(
			REACTOR_PHASE.ELEVATED,
			0,
			0.0,
			0.0,
			true,
			createEmptySwitchKeys(),
			255,
			0,
			ALL_SQUARES_POWERED_MASK,
			0.0,
			createEmptyMinigameSpires()
		);
	}

	public setReflections(enabled: boolean): void {
		this.reflectionsEnabled = enabled;
		const val = enabled ? 1.0 : 0.0;
		for (let s = 0; s < this.groundSquareMats.length; s++) {
			const mat = this.groundSquareMats[s];
			if (mat.uniforms?.uReflectionsEnabled) {
				mat.uniforms.uReflectionsEnabled.value = val;
			}
		}
		for (let r = 0; r < this.regionBuildingBatches.length; r++) {
			const mat = this.regionBuildingBatches[r].material;
			if (mat.uniforms?.uReflectionsEnabled) {
				mat.uniforms.uReflectionsEnabled.value = val;
			}
		}
		for (let s = 0; s < this.regionShortWallBatches.length; s++) {
			const mat = this.regionShortWallBatches[s].material;
			if (mat.uniforms?.uReflectionsEnabled) {
				mat.uniforms.uReflectionsEnabled.value = val;
			}
		}
		if (this.cylBuildingShaderMat?.uniforms?.uReflectionsEnabled) {
			this.cylBuildingShaderMat.uniforms.uReflectionsEnabled.value = val;
		}
	}

	/** Applies moving vehicles' air-displacement wake to nearby greenery. */
	public updateGreeneryWake(dt: number, sources: readonly GreeneryWakeSource[], count = sources.length): void {
		this.greenery?.updateWake(dt, sources, count);
	}

	/** Diagnostic helper for inspecting greenery wake activity. */
	public getGreeneryWakeStats(): { totalPlants: number; activeCount: number; maxBend: number } | null {
		return this.greenery ? this.greenery.getWakeDebugStats() : null;
	}

	/** Diagnostic helper returning the nearest greenery plant's bend to (x, z). */
	public getGreeneryPlantBendNear(x: number, z: number): { dist: number; bendX: number; bendZ: number; bend: number; species: string } | null {
		return this.greenery ? this.greenery.getPlantBendNear(x, z) : null;
	}

	// --------------------------------------------------------------------------------
	// Memory Disposal & Cleanup
	// --------------------------------------------------------------------------------
	public dispose(): void {
		soundFX.clearSpireFlights();
		if (this.reflectionRenderTarget) {
			this.reflectionRenderTarget.dispose();
			this.reflectionRenderTarget = null;
		}
		for (let s = 0; s < this.groundSquareMats.length; s++) {
			this.groundSquareMats[s].dispose();
		}
		this.groundSquareMats = [];
		this.groundSquareMeshes = [];
		this.reactorFloorMat = null;
		if (this.trafficBackShaderMat) {
			this.trafficBackShaderMat.dispose();
			this.trafficBackShaderMat = null;
		}
		if (this.trafficFrontShaderMat) {
			this.trafficFrontShaderMat.dispose();
			this.trafficFrontShaderMat = null;
		}
		if (this.obstacleCoreShaderMat) {
			this.obstacleCoreShaderMat.dispose();
			this.obstacleCoreShaderMat = null;
		}
		if (this.obstacleRingShaderMat) {
			this.obstacleRingShaderMat.dispose();
			this.obstacleRingShaderMat = null;
		}
		this.obstaclePadMeshes = [];
		this.obstacleBaseMat = null;
		this.obstaclePylonMat = null;
		if (this.magBeamShaderMat) {
			this.magBeamShaderMat.dispose();
			this.magBeamShaderMat = null;
		}
		if (this.magCoreShaderMat) {
			this.magCoreShaderMat.dispose();
			this.magCoreShaderMat = null;
		}
		if (this.magRingShaderMat) {
			this.magRingShaderMat.dispose();
			this.magRingShaderMat = null;
		}
		if (this.pickupPylonShaderMat) {
			this.pickupPylonShaderMat.dispose();
			this.pickupPylonShaderMat = null;
		}
		if (this.pickupBeamShaderMat) {
			this.pickupBeamShaderMat.dispose();
			this.pickupBeamShaderMat = null;
		}
		if (this.pickupJewelShaderMat) {
			this.pickupJewelShaderMat.dispose();
			this.pickupJewelShaderMat = null;
		}
		if (this.pickupRingShaderMat) {
			this.pickupRingShaderMat.dispose();
			this.pickupRingShaderMat = null;
		}
		if (this.minigamePylonShaderMat) {
			this.minigamePylonShaderMat.dispose();
			this.minigamePylonShaderMat = null;
		}
		if (this.minigameBeamShaderMat) {
			this.minigameBeamShaderMat.dispose();
			this.minigameBeamShaderMat = null;
		}
		if (this.minigameJewelShaderMat) {
			this.minigameJewelShaderMat.dispose();
			this.minigameJewelShaderMat = null;
		}
		if (this.minigameRingShaderMat) {
			this.minigameRingShaderMat.dispose();
			this.minigameRingShaderMat = null;
		}
		this.minigameStaticInstMeshes = [];
		this.minigameDynamicInstMeshes = [];
		this.minigameRingLowerInst = null;
		this.minigameRingUpperInst = null;
		this.minigameColorAttributes = [];
		this.minigameSpireInstances = [];
		this.pickupCoreShaderMat = null;
		this.spireDimAttributes = [];
		if (this.pickupGeoms) {
			this.pickupGeoms = null;
		}
		if (this.pickupYellowMat) {
			this.pickupYellowMat.dispose();
			this.pickupYellowMat = null;
		}
		if (this.pickupGoldMat) {
			this.pickupGoldMat.dispose();
			this.pickupGoldMat = null;
		}
		if (this.pickupCyanMat) {
			this.pickupCyanMat.dispose();
			this.pickupCyanMat = null;
		}
		if (this.speedpadMat) {
			this.speedpadMat.dispose();
			this.speedpadMat = null;
		}
		if (this.speedpadInterMat) {
			this.speedpadInterMat.dispose();
			this.speedpadInterMat = null;
		}
		if (this.reactorForcefieldMat) {
			this.reactorForcefieldMat.dispose();
			this.reactorForcefieldMat = null;
		}
		this.reactorForcefieldMesh = null;
		this.ffPrevVehicleState.clear();
		this.tierRimMat = null;
		this.buildingsShaderMat = null;
		for (let i = 0; i < this.buildingCutoutPool.length; i++) {
			this.buildingCutoutPool[i].depthMesh.geometry = this.cutoutDummyGeom;
			this.buildingCutoutPool[i].colorMesh.geometry = this.cutoutDummyGeom;
		}
		for (let i = 0; i < this.shortWallCutoutPool.length; i++) {
			this.shortWallCutoutPool[i].depthMesh.geometry = this.cutoutDummyGeom;
			this.shortWallCutoutPool[i].colorMesh.geometry = this.cutoutDummyGeom;
		}
		for (let i = 0; i < this.skybridgeCutoutPool.length; i++) {
			this.skybridgeCutoutPool[i].depthMesh.geometry = this.cutoutDummyGeom;
			this.skybridgeCutoutPool[i].colorMesh.geometry = this.cutoutDummyGeom;
		}
		if (this.secondTierCutoutDepthMesh) {
			this.secondTierCutoutDepthMesh.geometry = this.cutoutDummyGeom;
			this.secondTierCutoutDepthMesh = null;
		}
		if (this.secondTierCutoutMesh) {
			this.secondTierCutoutMesh.geometry = this.cutoutDummyGeom;
			this.secondTierCutoutMesh = null;
		}
		for (let r = 0; r < this.regionBuildingBatches.length; r++) {
			this.regionBuildingBatches[r].depthPrepassMaterial.dispose();
			this.regionBuildingBatches[r].transparentMaterial.dispose();
		}
		for (let s = 0; s < this.regionShortWallBatches.length; s++) {
			this.regionShortWallBatches[s].depthPrepassMaterial.dispose();
			this.regionShortWallBatches[s].transparentMaterial.dispose();
		}
		if (this.bridgeDepthPrepassMat) {
			this.bridgeDepthPrepassMat.dispose();
			this.bridgeDepthPrepassMat = null;
		}
		if (this.bridgeTransparentMat) {
			this.bridgeTransparentMat.dispose();
			this.bridgeTransparentMat = null;
		}
		if (this.secondTierDepthPrepassMat) {
			this.secondTierDepthPrepassMat.dispose();
			this.secondTierDepthPrepassMat = null;
		}
		if (this.secondTierTransparentMat) {
			this.secondTierTransparentMat.dispose();
			this.secondTierTransparentMat = null;
		}
		for (let i = 0; i < this.buildingSliceGeoms.length; i++) {
			this.buildingSliceGeoms[i]?.dispose();
		}
		this.buildingSliceGeoms = [];
		for (let i = 0; i < this.skybridgeSliceGeoms.length; i++) {
			this.skybridgeSliceGeoms[i]?.dispose();
		}
		this.skybridgeSliceGeoms = [];
		this.buildingCutoutPool = [];
		this.shortWallCutoutPool = [];
		this.skybridgeCutoutPool = [];
		this.shortWallsBySquare = [];
		this.shortWallSquareBounds = [];
		this.losCutoutSavedVisibleMeshes.length = 0;
		this.cutoutDummyGeom.dispose();
		this.regionBuildingBatches = [];
		this.regionShortWallBatches = [];
		this.shortWallCells = [];
		for (let c = 0; c < this.powerCollectors.length; c++) {
			this.powerCollectors[c].christmasTree?.dispose();
		}
		disposeSharedChristmasTreeAssets();
		this.centerpieces.dispose();
		this.greenery?.dispose();
		this.powerCollectors = [];
		if (this.birthdayDecor) {
			this.birthdayDecor.dispose();
			this.birthdayDecor = null;
		}
		this.buildingFootprints = [];
		if (this.wallShaderMat) {
			this.wallShaderMat.dispose();
			this.wallShaderMat = null;
		}
		if (this.wallSolidShaderMat) {
			this.wallSolidShaderMat.dispose();
			this.wallSolidShaderMat = null;
		}
		this.reactorGroup = null;
		this.reactorLight = null;
		this.reactorYGears = [];
		this.reactorZGears = [];
		this.reactorZBaseQuats = [];
		this.reactorGimbals = [];
		this.reactorArmHinges = [];
		this.reactorArmTeleStages = [];
		this.reactorArmTeleRails = [];
		this.reactorEmissives = [];
		this.switchEmissives = [null, null, null, null];
		for (const kv of this.vehicleKeyVisuals) {
			kv.root.traverse((obj) => {
				if ((obj as any).geometry) {
					(obj as any).geometry.dispose();
				}
			});
			kv.bodyMat.dispose();
			kv.coreMat.dispose();
			kv.frameMat.dispose();
			kv.edgeMat.dispose();
			kv.coneMat.dispose();
			kv.spireMat.dispose();
			kv.ringMat.dispose();
		}
		this.vehicleKeyVisuals = [];
		this.vehicleKeysGroup.clear();
		this.buildingVisuals = [];
		this.skybridgeEntries = [];
		this.skybridgeFadeUniforms = [];
		this.skybridgeSpecs = [];
		this.skybridgeMesh = null;
		this.bridgeShaderMat = null;
		this.highwayMeshes = [];
		this.speedpadMeshes = [];
		this.borderWallGroups = [];
		this.group.traverse((child) => {
			if (child instanceof Mesh || child instanceof InstancedMesh) {
				child.geometry?.dispose();
				if (Array.isArray(child.material)) {
					child.material.forEach((m) => m.dispose());
				} else {
					child.material?.dispose();
				}
			}
		});
		this.obstaclePadGroup.clear();
		this.obstacleGroup.clear();
		this.spiresGroup.clear();
		this.wormsGroup.clear();
		this.wormVisuals = [];
		this.spireRiseRings = [];
		this.worms = [];
		this.group.clear();
	}
}
