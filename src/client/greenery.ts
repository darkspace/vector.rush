/***********************************************************************************
Description: Neon plants flanking the 3-lane and 6-lane speedpads in all 16 squares. Seven
Blender species, mixed differently in every square, in the colors of their quadrant. They
stand clear of the speedpads and are only for looks: vehicles brush through their leaves. They shrink into the
floor and go dark with their square.

Only plants near and ahead of the camera are drawn, one draw call per species. Further out they are
shrunk to nothing, so they seem to grow as one approaches.
***********************************************************************************/

import {
	type Camera,
	Color,
	DoubleSide,
	DynamicDrawUsage,
	Group,
	InstancedBufferAttribute,
	InstancedBufferGeometry,
	Mesh,
	ShaderMaterial,
	Vector3
} from 'three';
import {
	type BuildingFootprint,
	generateSpeedpadIntersectionTiles,
	GRID_SIZE,
	GRID_SPACING,
	GRID_SQUARES,
	gridToWorld,
	SeededRandom,
	type ShortWallCell,
	type SpeedpadCorridor,
	TOTAL_GRID_SQUARES
} from '../shared/gridDefs.js';
import { cloneGltfScene } from './assetLoader.js';
import type { LosCutoutSharedUniforms } from './cityArchitecture.js';

export const GREENERY_GLTF = 'assets/meshes/greenery.gltf?v=greenery_v1';

const SPECIES = ['Fern', 'Grass', 'Bloom', 'Caps', 'Curl', 'Tree', 'Rosette'] as const;
const FERN = 0, GRASS = 1, BLOOM = 2, CAPS = 3, CURL = 4, TREE = 5, ROSETTE = 6;
/** What grows in a square, most frequent first. Trees are added everywhere. */
const MIXES: readonly (readonly number[])[] = [
	[FERN, BLOOM, ROSETTE],
	[GRASS, CURL, ROSETTE],
	[CAPS, FERN, CURL],
	[BLOOM, GRASS, FERN],
	[CURL, CAPS, ROSETTE]
];
/** Leaf and blossom colors by quadrant (x and z below or above 0), two pairs each. */
const COLORS: readonly (readonly [number, number])[][] = [
	[[0x12c99a, 0xb06cff], [0x2f8dff, 0xff5fd0]],
	[[0x14c4d8, 0xff4cc8], [0x1fd08a, 0x59b8ff]],
	[[0x2fd45f, 0xffb03a], [0x10c8a8, 0xff6a9e]],
	[[0x8a5cff, 0x3affc0], [0x16b8e0, 0xff58b8]]
];

const WORLD_SIZE = (GRID_SIZE - 1) * GRID_SPACING;
const MAX_RADIUS = 1.75; // Of every model at vehicle height, see generate_greenery.py
const SIZE = 2.0; // Of the plants, compared with the models
const DENSITY = 0.5;
const TREE_CLEARANCE = 6.0; // From the trunk to the next building
const VIEW_RADIUS = 260.0;
const GROW_DISTANCE = 60.0;
const REBUILD_DISTANCE = 10.0;
const REBUILD_TURN_COS = 0.97; // About 14 degrees
const BEHIND_MARGIN = 25.0;

export interface Plant {
	species: number;
	square: number;
	x: number;
	z: number;
	scaleXZ: number;
	scaleY: number;
	turn: number;
	leaf: Color;
	blossom: Color;
}

/** Plans the plants beside every wide speedpad. Same result on every call. */
export function planGreenery(pads: SpeedpadCorridor[], buildings: BuildingFootprint[], walls: ShortWallCell[]): Plant[] {
	// Lines taken by speedpads or by something solid
	const taken = new Uint8Array(GRID_SIZE * GRID_SIZE);
	const take = (gx: number, gz: number): void => {
		if (gx >= 0 && gz >= 0 && gx < GRID_SIZE && gz < GRID_SIZE) taken[gz * GRID_SIZE + gx] = 1;
	};
	for (const p of pads) {
		for (let gz = p.minGZ; gz <= p.maxGZ; gz++) for (let gx = p.minGX; gx <= p.maxGX; gx++) take(gx, gz);
	}
	for (const t of generateSpeedpadIntersectionTiles(pads, true)) take(t.gx, t.gz);
	for (const w of walls) take(w.gx, w.gz);
	const isFree = (gx: number, gz: number): boolean => {
		if (gx < 1 || gz < 0 || gx >= GRID_SIZE - 1 || gz >= GRID_SIZE || taken[gz * GRID_SIZE + gx]) return false;
		const x = gridToWorld(gx), z = gridToWorld(gz);
		return !buildings.some((b) => x >= b.minX - 1 && x <= b.maxX + 1 && z >= b.minZ - 1 && z <= b.maxZ + 1);
	};

	const rnd = new SeededRandom(0x6ea7);
	const plants: Plant[] = [];
	const planted = new Set<number>();
	const addAt = (cx: number, cz: number, alongX: boolean, chance: number, run: { sinceTree: number }): void => {
		run.sinceTree++;
		const key = cz * GRID_SIZE + cx;
		if (planted.has(key) || !isFree(cx, cz) || !isFree(cx + 1, cz) || !isFree(cx, cz + 1) || !isFree(cx + 1, cz + 1)) return;
		if (rnd.next() > chance * DENSITY) return;
		planted.add(key);
		const x = gridToWorld(cx + 0.5), z = gridToWorld(cz + 0.5);
		const square = GRID_SQUARES.findIndex((s) => Math.abs(x - s.centerX) <= 125 && Math.abs(z - s.centerZ) <= 125);
		const mix = MIXES[square % MIXES.length];
		const pick = rnd.next();
		let species = pick < 0.5 ? mix[0] : pick < 0.8 ? mix[1] : mix[2];
		const hasTreeRoom = !buildings.some((b) => x > b.minX - TREE_CLEARANCE && x < b.maxX + TREE_CLEARANCE && z > b.minZ - TREE_CLEARANCE && z < b.maxZ + TREE_CLEARANCE);
		if (hasTreeRoom && run.sinceTree > 6 && rnd.next() < 0.35) {
			species = TREE;
			run.sinceTree = 0;
		}
		const size = 0.72 + 0.28 * rnd.next();
		const room = MAX_RADIUS * (1 - size);
		const along = (rnd.next() * 2 - 1) * room, across = (rnd.next() * 2 - 1) * room;
		const colors = COLORS[(x < 0 ? 0 : 1) + (z < 0 ? 0 : 2)][rnd.next() < 0.7 ? 0 : 1];
		const tone = (hex: number): Color => new Color(hex).offsetHSL((rnd.next() - 0.5) * 0.05, 0, (rnd.next() - 0.5) * 0.06);
		plants.push({
			species,
			square,
			x: x + (alongX ? along : across),
			z: z + (alongX ? across : along),
			scaleXZ: size * SIZE,
			scaleY: size * SIZE * (0.9 + 0.4 * rnd.next()),
			turn: rnd.next() * Math.PI * 2,
			leaf: tone(colors[0]),
			blossom: tone(colors[1])
		});
	};

	// Every lane is a record of its own. A wide speedpad ends where two more lanes lie behind the outermost one.
	const laneAt = (axis: 'x' | 'z', line: number, at: number): boolean =>
		pads.some((p) => p.axis === axis && (axis === 'x'
			? p.minGZ <= line && p.maxGZ >= line && p.minGX <= at && p.maxGX >= at
			: p.minGX <= line && p.maxGX >= line && p.minGZ <= at && p.maxGZ >= at));
	for (const p of pads) {
		const alongX = p.axis === 'x';
		const from = alongX ? p.minGX : p.minGZ, to = alongX ? p.maxGX : p.maxGZ;
		const line = alongX ? p.minGZ : p.minGX;
		const middle = (from + to) >> 1;
		for (const side of [-1, 1]) {
			if (laneAt(p.axis, line + side, middle) || !laneAt(p.axis, line - side, middle) || !laneAt(p.axis, line - 2 * side, middle)) continue;
			// Cells are named after their lower corner. The one touching the speedpad stays empty.
			const near = side < 0 ? line - 2 : line + 1;
			const far = near + side;
			const wave = rnd.next() * 10;
			const run = { sinceTree: 3 };
			for (let i = from - 1; i <= to; i++) {
				// Thick groups with gaps in between, like something that spread by itself
				const lush = 0.5 + 0.5 * Math.sin(i * 0.55 + wave) * Math.cos(i * 0.21 + wave * 1.7);
				addAt(alongX ? i : near, alongX ? near : i, alongX, 0.32 + 0.8 * lush, run);
				addAt(alongX ? i : far, alongX ? far : i, alongX, 0.6 * lush * lush, run);
			}
		}
	}
	return plants;
}

const VERTEX_SHADER = `
	attribute vec4 aPlace; // x, z, turn, square
	attribute vec4 aLeaf;  // Color, scale across
	attribute vec4 aBlossom; // Color, scale up
	attribute vec2 aWake;  // World-space vehicle air-displacement bend (x, z)
	uniform float uTime;
	uniform float uTreeMode; // 0.0 for ground greenery, 1.0 for tall trees (sturdy trunk, mostly crown flex)
	uniform float uDrop[${TOTAL_GRID_SQUARES}];
	uniform float uPowerDown[${TOTAL_GRID_SQUARES}];
	varying vec3 vNormal;
	varying vec3 vWorldPos;
	varying vec2 vPart;
	varying vec3 vLeaf;
	varying vec3 vBlossom;
	varying float vPower;

	void main() {
		int square = int(aPlace.w + 0.5);
		float drop = uDrop[square];
		float down = uPowerDown[square];
		float dist = distance(aPlace.xy, cameraPosition.xz);
		float size = smoothstep(${VIEW_RADIUS.toFixed(1)}, ${(VIEW_RADIUS - GROW_DISTANCE).toFixed(1)}, dist) * (1.0 - smoothstep(0.0, 0.9, drop));
		float c = cos(aPlace.z), s = sin(aPlace.z);
		vec3 p = position * vec3(aLeaf.w, aBlossom.w, aLeaf.w) * size;
		p.xz = vec2(c * p.x + s * p.z, c * p.z - s * p.x);
		// A light breeze, stronger further up (and focused on the crown for tall trees)
		float rawH = max(position.y, 0.0);
		float h = max(p.y, 0.0);
		float treeCrownU = smoothstep(3.2, 8.6, rawH);
		float treeFlex = treeCrownU * treeCrownU * sqrt(treeCrownU); // ~u^2.5: sturdy lower trunk, flexible upper canopy
		float bend = uTreeMode > 0.5 ? (treeFlex * 0.34 * size) : min(h * h * 0.003, 0.6);
		float t = uTime * 1.3 + aPlace.z * 3.0 + aPlace.x * 0.04;
		p.x += bend * (sin(t) + 0.4 * sin(t * 2.3));
		p.z += bend * cos(t * 0.8);
		// Vehicle air-displacement wake: arc-preserving cantilever bend anchored at the root
		vec3 nWorld = vec3(c * normal.x + s * normal.z, normal.y, c * normal.z - s * normal.x);
		float wakeMagSq = dot(aWake, aWake);
		if (wakeMagSq > 1e-6 && h > 1e-3) {
			float wakeH = uTreeMode > 0.5
				? (treeFlex * 1.65 * size)
				: (h * smoothstep(0.0, 1.1, h) * (0.34 + 0.22 / (1.0 + h * 0.16)));
			vec2 rawDisp = aWake * wakeH;
			float dispLen = length(rawDisp);
			float maxDisp = uTreeMode > 0.5 ? (h * 0.088) : (h * 0.72);
			vec2 wakeDisp = dispLen > 1e-5 ? rawDisp * (maxDisp / (maxDisp + dispLen)) : vec2(0.0);
			p.xz += wakeDisp;
			float droop = dot(wakeDisp, wakeDisp) / max(2.0 * h, 1.2);
			p.y = max(h * 0.16, h - droop * 0.88);
			nWorld = normalize(nWorld + vec3(wakeDisp.x, 0.0, wakeDisp.y) * (0.38 / max(h, 1.0)));
		}
		vNormal = nWorld;
		vWorldPos = p + vec3(aPlace.x, 0.0, aPlace.y);
		vPart = uv;
		vLeaf = aLeaf.rgb;
		vBlossom = aBlossom.rgb;
		float power = pow(clamp(1.0 - down, 0.0, 1.0), 2.6);
		vPower = power * (0.85 + 0.15 * sin(uTime * 1.1 + aPlace.z * 5.0));
		gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
	}
`;

const FRAGMENT_SHADER = `
	precision highp float;
	uniform vec3 uLosTargetPos;
	varying vec3 vNormal;
	varying vec3 vWorldPos;
	varying vec2 vPart;
	varying vec3 vLeaf;
	varying vec3 vBlossom;
	varying float vPower;

	void main() {
		// Make way when right in front of the camera, or between it and the vehicle
		vec3 toPoint = vWorldPos - cameraPosition;
		vec3 toTarget = uLosTargetPos - cameraPosition;
		toTarget.z -= ${WORLD_SIZE.toFixed(1)} * floor(toTarget.z / ${WORLD_SIZE.toFixed(1)} + 0.5);
		float along = clamp(dot(toPoint, toTarget) / max(dot(toTarget, toTarget), 0.01), 0.0, 1.0);
		float show = smoothstep(3.0, 9.0, length(toPoint));
		if (along < 0.97) show *= smoothstep(1.2, 3.4, length(toPoint - toTarget * along));
		float dither = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
		if (show <= dither) discard;

		float part = vPart.x * 4.0;
		float kind = floor(part);
		float shade = clamp((part - kind - 0.02) / 0.96, 0.0, 1.0);
		vec3 tint = kind < 0.5 ? vLeaf : kind < 1.5 ? vec3(1.0, 0.60, 0.26) : vBlossom;
		vec3 base = tint * (0.10 + 0.55 * shade * shade);

		vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
		vec3 toEye = -normalize(toPoint);
		float key = max(dot(n, normalize(vec3(0.4, 0.8, 0.35))), 0.0);
		float rim = pow(1.0 - abs(dot(n, toEye)), 3.0);
		vec3 col = base * (0.22 + 0.55 * key);
		// Leaves let light through, veins and blossoms glow
		vec3 light = kind > 0.5 && kind < 1.5 ? mix(tint, vLeaf, 0.6) : tint;
		col += vPower * (base * 0.95 + light * (rim * 0.6 + vPart.y * vPart.y * 2.6));

		gl_FragColor = vec4(col, 1.0);
		#include <tonemapping_fragment>
		#include <colorspace_fragment>
	}
`;

export interface GreeneryWakeSource {
	x: number;
	y: number;
	z: number;
	vx: number;
	vz: number;
}

interface SpeciesWakePhysics {
	flex: number;
	stiffness: number;
	damping: number;
	/** Model-space height of the plant's main aerodynamic foliage/canopy (scaled by scaleY). */
	canopyRawY: number;
}

// Per-species approximated cantilever spring properties:
// lighter grasses/ferns sit near vehicle height and whip briskly; tall trees have sturdy trunks
// and high canopies far above ground vehicles so only their tops sway gently.
const SPECIES_WAKE: readonly SpeciesWakePhysics[] = [
	{ flex: 1.25, stiffness: 25.0, damping: 3.1, canopyRawY: 1.4 }, // FERN
	{ flex: 1.42, stiffness: 30.0, damping: 2.9, canopyRawY: 1.9 }, // GRASS
	{ flex: 1.15, stiffness: 21.0, damping: 2.8, canopyRawY: 2.1 }, // BLOOM
	{ flex: 0.90, stiffness: 34.0, damping: 4.3, canopyRawY: 1.5 }, // CAPS
	{ flex: 1.18, stiffness: 24.0, damping: 3.1, canopyRawY: 2.0 }, // CURL
	{ flex: 0.28, stiffness: 18.0, damping: 3.1, canopyRawY: 7.2 }, // TREE (sturdy trunk, high canopy ~13-17m up)
	{ flex: 0.95, stiffness: 36.0, damping: 4.6, canopyRawY: 0.8 }  // ROSETTE
];

const WAKE_CELL_SIZE = 20.0;
const WAKE_GRID_DIM = Math.ceil(WORLD_SIZE / WAKE_CELL_SIZE); // 50 x 50 spatial buckets
const WAKE_HALF_WORLD = WORLD_SIZE * 0.5;
const WAKE_MIN_SPEED = 2.0;
const WAKE_MAX_BEND = 3.36;
const WAKE_SETTLE_BEND_SQ = 1e-4;
const WAKE_SETTLE_VEL_SQ = 1e-3;

interface GreeneryBed {
	mesh: Mesh;
	geometry: InstancedBufferGeometry;
	attributes: InstancedBufferAttribute[];
	wakeAttr: InstancedBufferAttribute;
	visibleIndices: Int32Array;
	visibleCount: number;
}

export class Greenery {
	public readonly group = new Group();
	private readonly plants: Plant[];
	private readonly bySpecies: Plant[][];
	private readonly bySpeciesIndices: Int32Array[];
	private readonly beds: GreeneryBed[] = [];
	private readonly material: ShaderMaterial;
	private readonly treeMaterial: ShaderMaterial;
	private readonly builtAt = new Vector3(Infinity, 0, 0);
	private readonly builtHeading = new Vector3();
	private readonly heading = new Vector3();

	// CSR spatial hash over all plants for O(1) nearby-plant lookup around moving vehicles
	private readonly cellOffsets: Int32Array;
	private readonly cellPlants: Int32Array;

	// Sparse active damped-spring wake state (zero allocations per frame)
	private readonly wakeBendX: Float32Array;
	private readonly wakeBendZ: Float32Array;
	private readonly wakeVelX: Float32Array;
	private readonly wakeVelZ: Float32Array;
	private readonly wakeInActive: Uint8Array;
	private readonly wakeActiveList: Int32Array;
	private wakeActiveCount = 0;
	private wakeNeedsClearUpload = false;

	constructor(pads: SpeedpadCorridor[], buildings: BuildingFootprint[], walls: ShortWallCell[], los: LosCutoutSharedUniforms) {
		this.group.name = 'Greenery';
		this.plants = planGreenery(pads, buildings, walls);
		const total = this.plants.length;

		this.bySpecies = SPECIES.map(() => []);
		const speciesIdxLists: number[][] = SPECIES.map(() => []);
		for (let idx = 0; idx < total; idx++) {
			const p = this.plants[idx];
			this.bySpecies[p.species].push(p);
			speciesIdxLists[p.species].push(idx);
		}
		this.bySpeciesIndices = speciesIdxLists.map((list) => Int32Array.from(list));

		// Build compact CSR 2D spatial hash for fast vehicle wake queries
		const numCells = WAKE_GRID_DIM * WAKE_GRID_DIM;
		const counts = new Int32Array(numCells);
		const plantCells = new Int32Array(total);
		for (let idx = 0; idx < total; idx++) {
			const p = this.plants[idx];
			const cx = Math.max(0, Math.min(WAKE_GRID_DIM - 1, Math.floor((p.x + WAKE_HALF_WORLD) / WAKE_CELL_SIZE)));
			const cz = ((Math.floor((p.z + WAKE_HALF_WORLD) / WAKE_CELL_SIZE) % WAKE_GRID_DIM) + WAKE_GRID_DIM) % WAKE_GRID_DIM;
			const cell = cz * WAKE_GRID_DIM + cx;
			plantCells[idx] = cell;
			counts[cell]++;
		}
		this.cellOffsets = new Int32Array(numCells + 1);
		for (let c = 0; c < numCells; c++) {
			this.cellOffsets[c + 1] = this.cellOffsets[c] + counts[c];
		}
		this.cellPlants = new Int32Array(total);
		const writePos = this.cellOffsets.slice(0, numCells);
		for (let idx = 0; idx < total; idx++) {
			const cell = plantCells[idx];
			this.cellPlants[writePos[cell]++] = idx;
		}

		this.wakeBendX = new Float32Array(total);
		this.wakeBendZ = new Float32Array(total);
		this.wakeVelX = new Float32Array(total);
		this.wakeVelZ = new Float32Array(total);
		this.wakeInActive = new Uint8Array(total);
		this.wakeActiveList = new Int32Array(total);

		const sharedUniforms = {
			uTime: { value: 0 },
			uDrop: { value: new Float32Array(TOTAL_GRID_SQUARES) },
			uPowerDown: { value: new Float32Array(TOTAL_GRID_SQUARES) },
			uLosTargetPos: los.uLosTargetPos
		};
		this.material = new ShaderMaterial({
			vertexShader: VERTEX_SHADER,
			fragmentShader: FRAGMENT_SHADER,
			side: DoubleSide,
			uniforms: {
				...sharedUniforms,
				uTreeMode: { value: 0.0 }
			}
		});
		this.treeMaterial = new ShaderMaterial({
			vertexShader: VERTEX_SHADER,
			fragmentShader: FRAGMENT_SHADER,
			side: DoubleSide,
			uniforms: {
				...sharedUniforms,
				uTreeMode: { value: 1.0 }
			}
		});
	}

	/** False while the models have not been loaded yet. */
	private build(): boolean {
		if (this.beds.length > 0) return true;
		let models: Group;
		try {
			models = cloneGltfScene(GREENERY_GLTF);
		} catch {
			return false;
		}
		for (let i = 0; i < SPECIES.length; i++) {
			const source = (models.getObjectByName(SPECIES[i]) as Mesh).geometry;
			const geometry = new InstancedBufferGeometry();
			geometry.setIndex(source.index);
			for (const name of ['position', 'normal', 'uv']) geometry.setAttribute(name, source.getAttribute(name));
			const maxInstances = Math.max(1, this.bySpecies[i].length);
			const attributes = ['aPlace', 'aLeaf', 'aBlossom'].map((name) => {
				const attribute = new InstancedBufferAttribute(new Float32Array(maxInstances * 4), 4);
				attribute.setUsage(DynamicDrawUsage);
				geometry.setAttribute(name, attribute);
				return attribute;
			});
			const wakeAttr = new InstancedBufferAttribute(new Float32Array(maxInstances * 2), 2);
			wakeAttr.setUsage(DynamicDrawUsage);
			geometry.setAttribute('aWake', wakeAttr);
			geometry.instanceCount = 0;
			const mesh = new Mesh(geometry, i === TREE ? this.treeMaterial : this.material);
			mesh.name = `Greenery_${SPECIES[i]}`;
			mesh.frustumCulled = false; // The nearby ones are picked by hand
			mesh.renderOrder = 3;
			this.group.add(mesh);
			this.beds.push({
				mesh,
				geometry,
				attributes,
				wakeAttr,
				visibleIndices: new Int32Array(maxInstances),
				visibleCount: 0
			});
		}
		return true;
	}

	/** Picks the plants around and ahead of a point, across the north/south seam too. */
	private pickAround(center: Vector3, heading: Vector3): void {
		const reach = (VIEW_RADIUS + REBUILD_DISTANCE) ** 2;
		for (let i = 0; i < this.beds.length; i++) {
			const bed = this.beds[i];
			const { mesh, geometry, attributes: [place, leaf, blossom], wakeAttr, visibleIndices } = bed;
			const list = this.bySpecies[i];
			const globalIndices = this.bySpeciesIndices[i];
			let n = 0;
			for (let j = 0; j < list.length; j++) {
				const p = list[j];
				const dx = p.x - center.x;
				let dz = p.z - center.z;
				dz -= WORLD_SIZE * Math.round(dz / WORLD_SIZE);
				if (dx * dx + dz * dz > reach || dx * heading.x + dz * heading.z < -BEHIND_MARGIN) continue;
				const gIdx = globalIndices[j];
				place.setXYZW(n, p.x, p.z, p.turn, p.square);
				leaf.setXYZW(n, p.leaf.r, p.leaf.g, p.leaf.b, p.scaleXZ);
				blossom.setXYZW(n, p.blossom.r, p.blossom.g, p.blossom.b, p.scaleY);
				wakeAttr.setXY(n, this.wakeBendX[gIdx], this.wakeBendZ[gIdx]);
				visibleIndices[n] = gIdx;
				n++;
			}
			bed.visibleCount = n;
			geometry.instanceCount = n;
			mesh.visible = n > 0;
			place.needsUpdate = leaf.needsUpdate = blossom.needsUpdate = wakeAttr.needsUpdate = true;
		}
		this.builtAt.copy(center);
		this.builtHeading.copy(heading);
	}

	/**
	 * Applies approximated aerodynamic air-displacement wake (bow-wave lateral push + trailing
	 * slipstream draft) from moving vehicles and integrates sparse damped-spring rebound physics.
	 */
	public updateWake(dt: number, sources: readonly GreeneryWakeSource[], count = sources.length): void {
		const totalDt = Math.min(0.15, Math.max(0.0, dt));
		if (totalDt <= 1e-5) return;

		const wakeBendX = this.wakeBendX;
		const wakeBendZ = this.wakeBendZ;
		const wakeVelX = this.wakeVelX;
		const wakeVelZ = this.wakeVelZ;
		const wakeInActive = this.wakeInActive;
		const wakeActiveList = this.wakeActiveList;
		const cellOffsets = this.cellOffsets;
		const cellPlants = this.cellPlants;
		const plants = this.plants;

		// Substep only on low-FPS frames (> 33ms) so spring physics stay unconditionally stable & framerate-independent
		const substeps = totalDt > 0.034 ? Math.min(4, Math.ceil(totalDt / 0.033)) : 1;
		const stepDt = totalDt / substeps;
		let anyActive = this.wakeActiveCount > 0;

		for (let step = 0; step < substeps; step++) {
			// 1. Inject aerodynamic displacement impulses into plants inside each moving vehicle's wake
			for (let si = 0; si < count; si++) {
				const src = sources[si];
				const speed = Math.hypot(src.vx, src.vz);
				if (speed < WAKE_MIN_SPEED) continue;

				const invSpeed = 1.0 / speed;
				const fx = src.vx * invSpeed;
				const fz = src.vz * invSpeed;
				const rx = -fz;
				const rz = fx;

				// Backtrack vehicle position across substeps so swept impulse stays smooth on low-FPS frames
				const backT = (substeps - 1 - step) * stepDt;
				const sx = src.x - src.vx * backT;
				let sz = src.z - src.vz * backT;
				sz -= WORLD_SIZE * Math.round(sz / WORLD_SIZE);

				// Super-linear speed scaling (~v^1.75) so faster vehicles overcome shorter dwell time and bend foliage much more
				const vNorm = Math.min(2.4, speed / 40.0);
				const speedStrength = vNorm * (0.45 + 0.85 * vNorm);
				const altFactor = src.y <= 0.1 ? 1.0 : Math.exp(-src.y * 0.22);
				const baseForce = 67.2 * speedStrength * altFactor;

				const lateralRadius = 20.0 + 9.0 * Math.min(1.6, vNorm);
				const tailLength = 14.0 + 11.0 * Math.min(1.8, vNorm);
				const bowFront = 8.0;
				const searchRadius = Math.max(lateralRadius, tailLength) + 1.0;
				const cellSpan = Math.min(2, Math.ceil(searchRadius / WAKE_CELL_SIZE));

				const centerCX = Math.max(0, Math.min(WAKE_GRID_DIM - 1, Math.floor((sx + WAKE_HALF_WORLD) / WAKE_CELL_SIZE)));
				const centerCZ = ((Math.floor((sz + WAKE_HALF_WORLD) / WAKE_CELL_SIZE) % WAKE_GRID_DIM) + WAKE_GRID_DIM) % WAKE_GRID_DIM;
				const minCX = Math.max(0, centerCX - cellSpan);
				const maxCX = Math.min(WAKE_GRID_DIM - 1, centerCX + cellSpan);

				for (let dzCell = -cellSpan; dzCell <= cellSpan; dzCell++) {
					const cz = ((centerCZ + dzCell) % WAKE_GRID_DIM + WAKE_GRID_DIM) % WAKE_GRID_DIM;
					const rowBase = cz * WAKE_GRID_DIM;
					for (let cx = minCX; cx <= maxCX; cx++) {
						const cell = rowBase + cx;
						const start = cellOffsets[cell];
						const end = cellOffsets[cell + 1];
						for (let k = start; k < end; k++) {
							const pIdx = cellPlants[k];
							const p = plants[pIdx];
							const dx = p.x - sx;
							let dz = p.z - sz;
							dz -= WORLD_SIZE * Math.round(dz / WORLD_SIZE);

							const along = dx * fx + dz * fz;
							if (along > bowFront || along < -tailLength) continue;

							const side = dx * rx + dz * rz;
							const absSide = Math.abs(side);
							if (absSide >= lateralRadius) continue;

							// Include vertical height to the plant's canopy: a tall tree's top fronds sit far
							// above ground vehicles, so ground-level air displacement weakens substantially with height.
							const phys = SPECIES_WAKE[p.species];
							const canopyY = phys.canopyRawY * p.scaleY;
							const dy = Math.max(0.0, canopyY - (src.y + 1.3));
							const effSideDist = Math.hypot(absSide, dy);
							if (effSideDist >= lateralRadius) continue;

							// Quadratic 3D distance falloff: closer plants receive dramatically stronger displacement
							const latU = 1.0 - effSideDist / lateralRadius;
							const latFalloff = latU * latU;
							const sideSign = absSide > 0.35 ? (side > 0 ? 1.0 : -1.0) : (pIdx & 1) === 0 ? 1.0 : -1.0;

							// Bow-wave push: outward away from passing hull + slight forward shove
							const bowDist = (along - 0.6) / 5.4;
							const bowEnv = Math.exp(-bowDist * bowDist) * latFalloff;

							// Trailing slipstream draft: drags foliage forward along travel axis & slightly inward toward wake core
							let slipEnv = 0.0;
							const back = -along;
							if (back > -1.0 && back < tailLength) {
								const slipLatU = Math.max(0.0, 1.0 - effSideDist / (lateralRadius * 0.88));
								const rampIn = Math.min(1.0, (back + 1.0) / 3.2);
								const tailDecay = 1.0 - Math.max(0.0, back) / tailLength;
								slipEnv = rampIn * tailDecay * tailDecay * slipLatU * slipLatU;
							}

							if (bowEnv + slipEnv < 1e-4) continue;

							const pushOut = bowEnv * 1.15 - slipEnv * 0.22;
							const pushFwd = bowEnv * 0.38 + slipEnv * 0.92;
							const impulseScale = baseForce * phys.flex * stepDt;

							wakeVelX[pIdx] += (rx * sideSign * pushOut + fx * pushFwd) * impulseScale;
							wakeVelZ[pIdx] += (rz * sideSign * pushOut + fz * pushFwd) * impulseScale;

							if (wakeInActive[pIdx] === 0) {
								wakeInActive[pIdx] = 1;
								wakeActiveList[this.wakeActiveCount++] = pIdx;
							}
						}
					}
				}
			}

			// 2. Step damped harmonic spring only on currently disturbed plants
			if (this.wakeActiveCount > 0) anyActive = true;
			let i = 0;
			while (i < this.wakeActiveCount) {
				const pIdx = wakeActiveList[i];
				const phys = SPECIES_WAKE[plants[pIdx].species];
				let bx = wakeBendX[pIdx];
				let bz = wakeBendZ[pIdx];
				let vx = wakeVelX[pIdx];
				let vz = wakeVelZ[pIdx];

				// Semi-implicit Euler spring integration with damping
				vx += (-phys.stiffness * bx - phys.damping * vx) * stepDt;
				vz += (-phys.stiffness * bz - phys.damping * vz) * stepDt;
				bx += vx * stepDt;
				bz += vz * stepDt;

				// Soft cap prevents runaway displacement when multiple vehicles overlap
				const magSq = bx * bx + bz * bz;
				if (magSq > WAKE_MAX_BEND * WAKE_MAX_BEND) {
					const scale = WAKE_MAX_BEND / Math.sqrt(magSq);
					bx *= scale;
					bz *= scale;
					vx *= 0.65;
					vz *= 0.65;
				}

				if (bx * bx + bz * bz < WAKE_SETTLE_BEND_SQ && vx * vx + vz * vz < WAKE_SETTLE_VEL_SQ) {
					wakeBendX[pIdx] = 0;
					wakeBendZ[pIdx] = 0;
					wakeVelX[pIdx] = 0;
					wakeVelZ[pIdx] = 0;
					wakeInActive[pIdx] = 0;
					this.wakeActiveCount--;
					wakeActiveList[i] = wakeActiveList[this.wakeActiveCount];
					this.wakeNeedsClearUpload = true;
				} else {
					wakeBendX[pIdx] = bx;
					wakeBendZ[pIdx] = bz;
					wakeVelX[pIdx] = vx;
					wakeVelZ[pIdx] = vz;
					i++;
				}
			}
		}

		// 3. Upload updated bend vectors only when plants are actively swaying (or just settled)
		if ((anyActive || this.wakeNeedsClearUpload) && this.beds.length > 0) {
			for (let b = 0; b < this.beds.length; b++) {
				const bed = this.beds[b];
				const countVis = bed.visibleCount;
				if (countVis <= 0) continue;
				const arr = bed.wakeAttr.array as Float32Array;
				const vis = bed.visibleIndices;
				for (let j = 0; j < countVis; j++) {
					const gIdx = vis[j];
					arr[j * 2] = wakeBendX[gIdx];
					arr[j * 2 + 1] = wakeBendZ[gIdx];
				}
				bed.wakeAttr.needsUpdate = true;
			}
			if (this.wakeActiveCount === 0) {
				this.wakeNeedsClearUpload = false;
			}
		}
	}

	/** Diagnostic snapshot for automated verification of wake physics. */
	public getWakeDebugStats(): { totalPlants: number; activeCount: number; maxBend: number } {
		let maxBendSq = 0;
		for (let i = 0; i < this.wakeActiveCount; i++) {
			const pIdx = this.wakeActiveList[i];
			const m2 = this.wakeBendX[pIdx] * this.wakeBendX[pIdx] + this.wakeBendZ[pIdx] * this.wakeBendZ[pIdx];
			if (m2 > maxBendSq) maxBendSq = m2;
		}
		return {
			totalPlants: this.plants.length,
			activeCount: this.wakeActiveCount,
			maxBend: Math.sqrt(maxBendSq)
		};
	}

	/** Returns the nearest plant to (x, z) and its current bend magnitude (for verification). */
	public getPlantBendNear(x: number, z: number): { dist: number; bendX: number; bendZ: number; bend: number; species: string } | null {
		let bestIdx = -1;
		let bestD2 = Infinity;
		for (let i = 0; i < this.plants.length; i++) {
			const p = this.plants[i];
			const dx = p.x - x;
			let dz = p.z - z;
			dz -= WORLD_SIZE * Math.round(dz / WORLD_SIZE);
			const d2 = dx * dx + dz * dz;
			if (d2 < bestD2) {
				bestD2 = d2;
				bestIdx = i;
			}
		}
		if (bestIdx < 0) return null;
		const bx = this.wakeBendX[bestIdx];
		const bz = this.wakeBendZ[bestIdx];
		return {
			dist: Math.sqrt(bestD2),
			bendX: bx,
			bendZ: bz,
			bend: Math.hypot(bx, bz),
			species: SPECIES[this.plants[bestIdx].species]
		};
	}

	public update(time: number, dropFrac: Float32Array, powerDown: Float32Array, camera: Camera): void {
		if (!this.build()) return;
		const u = this.material.uniforms;
		u.uTime.value = time;
		(u.uDrop.value as Float32Array).set(dropFrac);
		(u.uPowerDown.value as Float32Array).set(powerDown);
		const { heading, builtAt } = this;
		camera.getWorldDirection(heading);
		// Looking steeply down, there is no "behind"
		if (Math.abs(heading.y) > 0.6) heading.set(0, 0, 0);
		else heading.setY(0).normalize();
		const moved = Math.hypot(camera.position.x - builtAt.x, camera.position.z - builtAt.z);
		if (moved > REBUILD_DISTANCE * 0.8 || (heading.dot(this.builtHeading) < REBUILD_TURN_COS && heading.lengthSq() + this.builtHeading.lengthSq() > 0)) {
			this.pickAround(camera.position, heading);
		}
	}

	public dispose(): void {
		for (const { geometry } of this.beds) geometry.dispose();
		this.beds.length = 0;
		this.material.dispose();
		this.treeMaterial.dispose();
		this.group.removeFromParent();
	}
}
