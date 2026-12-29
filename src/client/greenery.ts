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
	uniform float uTime;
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
		// A light breeze, stronger further up
		float bend = min(p.y * p.y * 0.003, 0.6);
		float t = uTime * 1.3 + aPlace.z * 3.0 + aPlace.x * 0.04;
		p.x += bend * (sin(t) + 0.4 * sin(t * 2.3));
		p.z += bend * cos(t * 0.8);
		vNormal = vec3(c * normal.x + s * normal.z, normal.y, c * normal.z - s * normal.x);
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

export class Greenery {
	public readonly group = new Group();
	private readonly plants: Plant[];
	private readonly bySpecies: Plant[][];
	private readonly beds: { mesh: Mesh; geometry: InstancedBufferGeometry; attributes: InstancedBufferAttribute[] }[] = [];
	private readonly material: ShaderMaterial;
	private readonly builtAt = new Vector3(Infinity, 0, 0);
	private readonly builtHeading = new Vector3();
	private readonly heading = new Vector3();

	constructor(pads: SpeedpadCorridor[], buildings: BuildingFootprint[], walls: ShortWallCell[], los: LosCutoutSharedUniforms) {
		this.group.name = 'Greenery';
		this.plants = planGreenery(pads, buildings, walls);
		this.bySpecies = SPECIES.map((_, i) => this.plants.filter((p) => p.species === i));
		this.material = new ShaderMaterial({
			vertexShader: VERTEX_SHADER,
			fragmentShader: FRAGMENT_SHADER,
			side: DoubleSide,
			uniforms: {
				uTime: { value: 0 },
				uDrop: { value: new Float32Array(TOTAL_GRID_SQUARES) },
				uPowerDown: { value: new Float32Array(TOTAL_GRID_SQUARES) },
				uLosTargetPos: los.uLosTargetPos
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
			const attributes = ['aPlace', 'aLeaf', 'aBlossom'].map((name) => {
				const attribute = new InstancedBufferAttribute(new Float32Array(Math.max(1, this.bySpecies[i].length) * 4), 4);
				attribute.setUsage(DynamicDrawUsage);
				geometry.setAttribute(name, attribute);
				return attribute;
			});
			geometry.instanceCount = 0;
			const mesh = new Mesh(geometry, this.material);
			mesh.name = `Greenery_${SPECIES[i]}`;
			mesh.frustumCulled = false; // The nearby ones are picked by hand
			mesh.renderOrder = 3;
			this.group.add(mesh);
			this.beds.push({ mesh, geometry, attributes });
		}
		return true;
	}

	/** Picks the plants around and ahead of a point, across the north/south seam too. */
	private pickAround(center: Vector3, heading: Vector3): void {
		const reach = (VIEW_RADIUS + REBUILD_DISTANCE) ** 2;
		for (let i = 0; i < this.beds.length; i++) {
			const { mesh, geometry, attributes: [place, leaf, blossom] } = this.beds[i];
			let n = 0;
			for (const p of this.bySpecies[i]) {
				const dx = p.x - center.x;
				let dz = p.z - center.z;
				dz -= WORLD_SIZE * Math.round(dz / WORLD_SIZE);
				if (dx * dx + dz * dz > reach || dx * heading.x + dz * heading.z < -BEHIND_MARGIN) continue;
				place.setXYZW(n, p.x, p.z, p.turn, p.square);
				leaf.setXYZW(n, p.leaf.r, p.leaf.g, p.leaf.b, p.scaleXZ);
				blossom.setXYZW(n, p.blossom.r, p.blossom.g, p.blossom.b, p.scaleY);
				n++;
			}
			geometry.instanceCount = n;
			mesh.visible = n > 0;
			place.needsUpdate = leaf.needsUpdate = blossom.needsUpdate = true;
		}
		this.builtAt.copy(center);
		this.builtHeading.copy(heading);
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
		this.group.removeFromParent();
	}
}
