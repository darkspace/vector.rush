/***********************************************************************************
Description: Shared building blocks of the creature visuals (Worm Hunt rounds 2-4): model
loading with the common materials, smooth flight, two-bone legs, floor markers and sparks.

Models face +Z with +X to their left and all bones rest axis-aligned, so bones are animated
with plain local rotations.
***********************************************************************************/

import {
	AdditiveBlending,
	BufferAttribute,
	BufferGeometry,
	type CanvasTexture,
	Color,
	DoubleSide,
	DynamicDrawUsage,
	Group,
	type Material,
	MathUtils,
	Mesh,
	MeshBasicMaterial,
	MeshStandardMaterial,
	type Object3D,
	Points,
	PointsMaterial,
	Quaternion,
	RingGeometry,
	Vector2,
	Vector3,
	Vector4,
	type WebGLProgramParametersWithUniforms
} from 'three';
import { CREATURE_ARRIVE_SEC, type CreatureEvent, type CreatureState } from '../../shared/creatureDefs.js';
import { cloneGltfScene } from '../assetLoader.js';
import { type EnergyCirclePool } from '../energyCircles.js';
import { createWingTexture, type PathPoint, type SeekerRiderView } from '../seekerFlock.js';

/** The parts of a `Vehicle` the creatures react to. */
export interface CreatureRiderView extends SeekerRiderView {
	/** Where the rendered light trail ends. */
	sampleTrailTail(out: PathPoint): void;
	/** Current synced light-trail length limit in world units. */
	getTrailLengthLimit(): number;
	/** Active vehicle model key (e.g. PROTOTYPE, INTERCEPTOR, HYPERDRONE, HOLOCYCLE, SPECTRUM, ROVER). */
	getVehicleType(): string;
}

/** What the visuals may look at while they update. */
export interface CreatureContext {
	time: number;
	round: number;
	/** The rider the camera follows, if any. */
	viewer: CreatureRiderView | null;
	viewerId: number;
	getRider(playerId: number): CreatureRiderView | null;
	sparks: SparkPool;
	energyCircles: EnergyCirclePool;
}

/** Something the objective pointer and radar can aim at. Keeps moving with its creature. */
export interface CreatureBlip {
	id: number;
	gx: number;
	gz: number;
	worldX: number;
	worldZ: number;
	isSpire: boolean;
	isPrey: boolean;
	color: number;
	hint: string;
}

export function createBlip(color: number): CreatureBlip {
	return { id: 0, gx: 0, gz: 0, worldX: 0, worldZ: 0, isSpire: true, isPrey: true, color, hint: '' };
}

export const DROP_HEIGHT = 145.0;

// --------------------------------------------------------------------------------
// Materials
// --------------------------------------------------------------------------------

const GLOW_STRENGTH = 1.35; // Just enough to bloom without turning white

/** How icy (x) and how white-hot (y) a creature looks, both 0..1. */
export interface CreatureFx {
	body: Vector2;
	/** Iciness of the parts numbered 1-4 in the models' UVs. */
	parts: Vector4;
}

let sWingTexture: CanvasTexture | null = null;

/** Adds the ice and white-hot looks to a material. `instanced` ones read them from the `aFx` attribute. */
function addFx(mat: Material, fx: CreatureFx | null, rim: boolean): void {
	const instanced = fx === null;
	mat.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
		if (fx) {
			shader.uniforms.uFx = { value: fx.body };
			shader.uniforms.uPartIce = { value: fx.parts };
		}
		const source = instanced
			? 'vFx = aFx;'
			: `int part = int(uv.x + 0.5);
			float partIce = part == 1 ? uPartIce.x : part == 2 ? uPartIce.y : part == 3 ? uPartIce.z : part == 4 ? uPartIce.w : 0.0;
			vFx = vec2(max(uFx.x, partIce), uFx.y);`;
		shader.vertexShader = shader.vertexShader
			.replace(
				'void main() {',
				`${instanced ? 'attribute vec2 aFx;' : 'uniform vec2 uFx;\nuniform vec4 uPartIce;'}
				varying vec2 vFx;
				${rim ? 'varying vec3 vRimNormal;\nvarying vec3 vRimView;' : ''}
				void main() {`
			)
			.replace(
				'#include <fog_vertex>',
				`#include <fog_vertex>
				${rim ? 'vRimNormal = normalize(transformedNormal);\nvRimView = normalize(-mvPosition.xyz);' : ''}
				${source}`
			);
		shader.fragmentShader = shader.fragmentShader
			.replace(
				'void main() {',
				`varying vec2 vFx;
				${rim ? 'varying vec3 vRimNormal;\nvarying vec3 vRimView;' : ''}
				void main() {`
			)
			.replace(
				'#include <opaque_fragment>',
				`${
					rim
						? `float rimLight = pow(1.0 - abs(dot(normalize(vRimNormal), normalize(vRimView))), 2.0);
						outgoingLight *= 0.45 + 1.7 * rimLight;
						diffuseColor.a *= 0.16 + 0.84 * rimLight;`
						: ''
				}
				#ifdef STANDARD
					// The city's neon catches the edges, magenta from one side and cyan from the other
					float neonEdge = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 2.4);
					vec3 neonColor = mix(vec3(0.95, 0.12, 0.85), vec3(0.08, 0.8, 0.95), smoothstep(-0.45, 0.45, normal.x));
					outgoingLight += diffuseColor.rgb * 0.12 + neonColor * neonEdge * 0.4;
				#endif
				float iceLight = dot(outgoingLight, vec3(0.3, 0.55, 0.15));
				vec3 iceColor = mix(vec3(0.05, 0.24, 0.42), vec3(0.72, 1.02, 1.2), clamp(iceLight * 1.7, 0.0, 1.0));
				outgoingLight = mix(outgoingLight, iceColor, vFx.x * 0.92);
				outgoingLight = mix(outgoingLight, vec3(1.35), vFx.y);
				#include <opaque_fragment>`
			);
	};
	mat.customProgramCacheKey = () => `creature${instanced ? 'I' : 'S'}${rim ? 'R' : ''}`;
}

/** The game material for one of the materials exported by scripts/generate_creatures.py. */
export function createCreatureMaterial(source: Material, fx: CreatureFx | null): Material {
	let mat: Material;
	switch (source.name) {
		case 'Mat_Glow':
			mat = new MeshBasicMaterial({ vertexColors: true, color: new Color().setScalar(GLOW_STRENGTH) });
			break;
		case 'Mat_Wing':
			sWingTexture ??= createWingTexture();
			mat = new MeshBasicMaterial({
				vertexColors: true,
				map: sWingTexture,
				color: new Color().setScalar(1.15),
				transparent: true,
				side: DoubleSide,
				depthWrite: false
			});
			break;
		case 'Mat_Ghost':
			mat = new MeshBasicMaterial({
				vertexColors: true,
				color: new Color().setScalar(1.25),
				transparent: true,
				blending: AdditiveBlending,
				side: DoubleSide,
				depthWrite: false
			});
			break;
		default: {
			const std = (source as MeshStandardMaterial).clone();
			std.vertexColors = true;
			std.envMapIntensity = source.name === 'Mat_Metal' ? 1.5 : 1.0;
			mat = std;
		}
	}
	mat.name = source.name;
	addFx(mat, fx, source.name === 'Mat_Ghost');
	return mat;
}

export interface CreatureModel {
	object: Group;
	fx: CreatureFx;
	bone(name: string): Object3D;
	pair(name: string): Object3D[];
	/** By name, such as 'Mat_Glow'. */
	material(name: string): MeshBasicMaterial;
}

/** A new copy of a skinned creature with materials of its own. */
export function createCreatureModel(kind: string): CreatureModel {
	const object = cloneGltfScene(`assets/meshes/${kind}.gltf?v=creature_v1`);
	const fx: CreatureFx = { body: new Vector2(), parts: new Vector4() };
	const mats = new Map<string, Material>();
	object.traverse((child) => {
		const mesh = child as Mesh;
		if (!mesh.isMesh) return;
		mesh.frustumCulled = false; // Skinned bounds do not follow the bones
		const source = mesh.material as Material;
		let mat = mats.get(source.name);
		if (!mat) {
			mat = createCreatureMaterial(source, fx);
			mats.set(source.name, mat);
		}
		mesh.material = mat;
		if (mat.transparent) mesh.renderOrder = 4;
	});
	const bone = (name: string): Object3D => {
		const found = object.getObjectByName(name);
		if (!found) throw new Error(`Creature ${kind} has no bone ${name}`);
		return found;
	};
	return {
		object,
		fx,
		bone,
		pair: (name) => [bone(`${name}L`), bone(`${name}R`)],
		material: (name) => mats.get(name) as MeshBasicMaterial
	};
}

// --------------------------------------------------------------------------------
// Motion
// --------------------------------------------------------------------------------

export function wrapAngle(a: number): number {
	return Math.atan2(Math.sin(a), Math.cos(a));
}

/** Eased 0..1. */
export function ease(u: number): number {
	const t = MathUtils.clamp(u, 0, 1);
	return t * t * (3 - 2 * t);
}

/** Follows a target like a critically damped spring and turns to where it is going. */
export class Flyer {
	public readonly pos = new Vector3();
	public readonly vel = new Vector3();
	public yaw = 0;
	public pitch = 0;
	public bank = 0;
	public yawRate = 0;
	private placed = false;

	public reset(): void {
		this.placed = false;
	}

	public follow(target: Vector3, stiffness: number, dt: number): void {
		if (!this.placed) {
			this.placed = true;
			this.pos.copy(target);
			this.vel.set(0, 0, 0);
			return;
		}
		const w = stiffness;
		const f = 1 / (1 + 2 * w * dt + w * w * dt * dt);
		this.vel.x = (this.vel.x + w * w * dt * (target.x - this.pos.x)) * f;
		this.vel.y = (this.vel.y + w * w * dt * (target.y - this.pos.y)) * f;
		this.vel.z = (this.vel.z + w * w * dt * (target.z - this.pos.z)) * f;
		this.pos.addScaledVector(this.vel, dt);
	}

	/** Turns toward `wantYaw`, or along the flight when it is not given. */
	public turn(dt: number, rate: number, wantYaw?: number): void {
		const flat = Math.hypot(this.vel.x, this.vel.z);
		let yaw = wantYaw ?? this.yaw;
		if (wantYaw === undefined && flat > 0.6) yaw = Math.atan2(this.vel.x, this.vel.z);
		const step = wrapAngle(yaw - this.yaw) * (1 - Math.exp(-rate * dt));
		this.yaw = wrapAngle(this.yaw + step);
		this.yawRate = MathUtils.damp(this.yawRate, step / Math.max(dt, 1e-4), 8, dt);
		this.pitch = MathUtils.damp(this.pitch, -Math.atan2(this.vel.y, Math.max(6, flat)) * 0.8, 6, dt);
		this.bank = MathUtils.damp(this.bank, MathUtils.clamp(-this.yawRate * 0.25, -0.8, 0.8), 6, dt);
	}

	public applyTo(object: Object3D): void {
		object.position.copy(this.pos);
		object.rotation.order = 'YXZ';
		object.rotation.set(this.pitch, this.yaw, this.bank);
	}
}

const _dir = new Vector3();
const _bend = new Vector3();
const _knee = new Vector3();

/**
 * A leg of two bones (both children of the model's root, resting anywhere) whose end is put
 * exactly where it is wanted.
 */
export class TwoBoneLeg {
	private readonly restUpper = new Vector3();
	private readonly restLower = new Vector3();
	private readonly upperLen: number;
	private readonly lowerLen: number;

	constructor(
		private readonly hip: Object3D,
		private readonly knee: Object3D,
		restEnd: Vector3
	) {
		this.restUpper.copy(knee.position).sub(hip.position);
		this.restLower.copy(restEnd).sub(knee.position);
		this.upperLen = this.restUpper.length();
		this.lowerLen = this.restLower.length();
		this.restUpper.normalize();
		this.restLower.normalize();
	}

	/** Positions in the root's space; `pole` is the direction the knee sticks out to. */
	public solve(hipPos: Vector3, end: Vector3, pole: Vector3): void {
		_dir.copy(end).sub(hipPos);
		const reach = this.upperLen + this.lowerLen;
		const d = MathUtils.clamp(_dir.length(), Math.abs(this.upperLen - this.lowerLen) + 1e-3, reach - 1e-3);
		_dir.normalize();
		const along = (this.upperLen * this.upperLen - this.lowerLen * this.lowerLen + d * d) / (2 * d);
		const out = Math.sqrt(Math.max(0, this.upperLen * this.upperLen - along * along));
		_bend.copy(pole).addScaledVector(_dir, -pole.dot(_dir)).normalize();
		_knee.copy(hipPos).addScaledVector(_dir, along).addScaledVector(_bend, out);
		this.hip.position.copy(hipPos);
		_bend.copy(_knee).sub(hipPos).normalize();
		this.hip.quaternion.setFromUnitVectors(this.restUpper, _bend);
		this.knee.position.copy(_knee);
		_bend.copy(end).sub(_knee).normalize();
		this.knee.quaternion.setFromUnitVectors(this.restLower, _bend);
	}
}

const _axis = new Vector3();
const _turn = new Quaternion();

/** Swings a hanging bone outward from the model's middle; (outX, outZ) is the unit direction out. */
export function swingOut(bone: Object3D, outX: number, outZ: number, angle: number, sideways = 0): void {
	bone.quaternion.setFromAxisAngle(_axis.set(-outZ, 0, outX), angle);
	if (sideways !== 0) bone.quaternion.multiply(_turn.setFromAxisAngle(_axis.set(outX, 0, outZ), sideways));
}

// --------------------------------------------------------------------------------
// One creature on screen
// --------------------------------------------------------------------------------

export abstract class CreatureVisual<S extends CreatureState = CreatureState> {
	public abstract readonly kind: S['kind'];
	public state: S | null = null;
	public readonly object = new Group();
	/** Its middle, for sounds and effects. */
	public readonly pos = new Vector3();
	public readonly blips: CreatureBlip[] = [];

	/** First state after coming out of the pool. */
	public begin(state: S): void {
		this.state = state;
		this.object.visible = true;
	}

	/** A newer state of the same creature. */
	public sync(state: S): void {
		this.state = state;
	}

	public end(): void {
		this.state = null;
		this.object.visible = false;
	}

	public abstract update(dt: number, ctx: CreatureContext): void;

	/** Something happened to it (besides the state change that came along). */
	public react(_event: CreatureEvent, _ctx: CreatureContext): void {
		// Most creatures show everything through their state
	}

	/** What this creature gives the viewer to aim for, in blips that keep moving. */
	public getObjectives(_viewerId: number): readonly CreatureBlip[] {
		return this.state && this.state.beatenSec < 0 ? this.blips : [];
	}

	/** 0 while it is still up in the sky, 1 once it is down. */
	protected getArrival(): number {
		const s = this.state!;
		return MathUtils.clamp((s.ageSec - s.delaySec) / CREATURE_ARRIVE_SEC, 0, 1);
	}

	protected setBlip(blip: CreatureBlip, index: number, x: number, z: number, hint: string): void {
		blip.id = 71000 + this.state!.id * 10 + index;
		blip.worldX = x;
		blip.worldZ = z;
		blip.hint = hint;
	}
}

// --------------------------------------------------------------------------------
// Floor markers and sparks
// --------------------------------------------------------------------------------

const sMarkerGeom = new RingGeometry(0.72, 1.0, 40).rotateX(-Math.PI * 0.5);

export function createFloorMaterial(color: number): MeshBasicMaterial {
	return new MeshBasicMaterial({
		color,
		transparent: true,
		opacity: 0,
		side: DoubleSide,
		blending: AdditiveBlending,
		depthWrite: false
	});
}

/** The ring on the floor under a creature that is about to land. */
export class LandingMarker {
	public readonly mesh: Mesh;
	private readonly mat: MeshBasicMaterial;

	constructor(color: number) {
		this.mat = createFloorMaterial(color);
		this.mesh = new Mesh(sMarkerGeom, this.mat);
		this.mesh.position.y = 0.09;
		this.mesh.renderOrder = 3;
		this.mesh.visible = false;
	}

	/** `arrival` as from `CreatureVisual.getArrival`; hides itself at 1. */
	public update(x: number, z: number, arrival: number, radius: number, time: number): void {
		this.mesh.visible = arrival < 1;
		if (arrival >= 1) return;
		const pulse = 0.5 + 0.5 * Math.sin(time * 8.5);
		const scale = radius * (arrival > 0 ? MathUtils.lerp(1.7, 1.0, arrival) : 1.1 + 0.25 * pulse);
		this.mesh.position.x = x;
		this.mesh.position.z = z;
		this.mesh.scale.set(scale, 1, scale);
		this.mat.opacity = arrival > 0 ? MathUtils.lerp(0.35, 0.95, arrival) : 0.2 + 0.35 * pulse;
	}

	public hide(): void {
		this.mesh.visible = false;
	}
}

export const LOOP_HINT_DISTANCE = 75;
export const LOOP_RECT_BORDER = 0.45;

/** XZ distance from `(x, z)` to the rectangle `[minX, maxX] x [minZ, maxZ]` (0 inside). */
export function distanceToRectXZ(x: number, z: number, minX: number, maxX: number, minZ: number, maxZ: number): number {
	const dx = x < minX ? minX - x : x > maxX ? x - maxX : 0;
	const dz = z < minZ ? minZ - z : z > maxZ ? z - maxZ : 0;
	return Math.hypot(dx, dz);
}

/** Glowing hollow floor rectangle outlining the smallest trail loop that catches a creature. */
export class FloorLoopRect {
	public readonly mesh: Mesh;
	public readonly mat: MeshBasicMaterial;
	private readonly positions = new Float32Array(8 * 3);
	private readonly posAttr: BufferAttribute;
	private placed = false;
	private minX = 0;
	private maxX = 0;
	private minZ = 0;
	private maxZ = 0;

	constructor(color: number, private readonly border = LOOP_RECT_BORDER) {
		this.mat = createFloorMaterial(color);
		const geom = new BufferGeometry();
		this.posAttr = new BufferAttribute(this.positions, 3);
		this.posAttr.setUsage(DynamicDrawUsage);
		geom.setAttribute('position', this.posAttr);
		geom.setIndex([
			0, 1, 5, 0, 5, 4,
			1, 2, 6, 1, 6, 5,
			2, 3, 7, 2, 7, 6,
			3, 0, 4, 3, 4, 7
		]);
		this.mesh = new Mesh(geom, this.mat);
		this.mesh.position.y = 0.1;
		this.mesh.renderOrder = 3;
		this.mesh.frustumCulled = false;
		this.mesh.visible = false;
	}

	/** Updates the outer bounds (smoothly damped once placed unless `snapBounds` is true) and opacity. */
	public update(
		minX: number,
		maxX: number,
		minZ: number,
		maxZ: number,
		targetOpacity: number,
		dt: number,
		snapBounds = false
	): void {
		if (!this.placed || snapBounds || dt <= 0) {
			this.minX = minX;
			this.maxX = maxX;
			this.minZ = minZ;
			this.maxZ = maxZ;
			this.placed = true;
		} else {
			this.minX = MathUtils.damp(this.minX, minX, 12, dt);
			this.maxX = MathUtils.damp(this.maxX, maxX, 12, dt);
			this.minZ = MathUtils.damp(this.minZ, minZ, 12, dt);
			this.maxZ = MathUtils.damp(this.maxZ, maxZ, 12, dt);
		}
		this.mat.opacity = MathUtils.damp(this.mat.opacity, targetOpacity, 8, dt);
		this.mesh.visible = this.mat.opacity > 0.01;
		if (!this.mesh.visible) return;

		const t = Math.min(this.border, (this.maxX - this.minX) * 0.49, (this.maxZ - this.minZ) * 0.49);
		const x0 = this.minX;
		const x1 = this.maxX;
		const z0 = this.minZ;
		const z1 = this.maxZ;
		const ix0 = x0 + t;
		const ix1 = x1 - t;
		const iz0 = z0 + t;
		const iz1 = z1 - t;
		const p = this.positions;
		p[0] = x0; p[2] = z0;
		p[3] = x1; p[5] = z0;
		p[6] = x1; p[8] = z1;
		p[9] = x0; p[11] = z1;
		p[12] = ix0; p[14] = iz0;
		p[15] = ix1; p[17] = iz0;
		p[18] = ix1; p[20] = iz1;
		p[21] = ix0; p[23] = iz1;
		this.posAttr.needsUpdate = true;
	}

	/** Fades out smoothly while keeping the current footprint until hidden. */
	public fadeOut(dt: number): void {
		if (!this.mesh.visible && this.mat.opacity <= 0.01) {
			this.placed = false;
			return;
		}
		this.mat.opacity = MathUtils.damp(this.mat.opacity, 0, 8, dt);
		if (this.mat.opacity <= 0.01) {
			this.mat.opacity = 0;
			this.mesh.visible = false;
			this.placed = false;
		}
	}

	/** Immediately hides and clears prior bounds. */
	public reset(): void {
		this.placed = false;
		this.mat.opacity = 0;
		this.mesh.visible = false;
	}
}

const MAX_SPARKS = 420;

/** One cloud of glowing particles shared by all creatures. */
export class SparkPool {
	public readonly points: Points;
	private readonly positions = new Float32Array(MAX_SPARKS * 3);
	private readonly colors = new Float32Array(MAX_SPARKS * 3);
	private readonly velocities = new Float32Array(MAX_SPARKS * 3);
	private readonly tints = new Float32Array(MAX_SPARKS * 3);
	private readonly life = new Float32Array(MAX_SPARKS);
	private readonly span = new Float32Array(MAX_SPARKS).fill(1);
	private next = 0;
	private alive = 0;
	private readonly color = new Color();

	constructor() {
		const geom = new BufferGeometry();
		geom.setAttribute('position', new BufferAttribute(this.positions, 3));
		geom.setAttribute('color', new BufferAttribute(this.colors, 3));
		this.points = new Points(
			geom,
			new PointsMaterial({ size: 0.55, vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false })
		);
		this.points.frustumCulled = false;
		this.points.visible = false;
		this.points.renderOrder = 6;
	}

	public burst(at: Vector3, colorHex: number, count: number, speed: number, lifeSec = 0.8): void {
		this.color.setHex(colorHex).multiplyScalar(1.6);
		for (let n = 0; n < count; n++) {
			const i = this.next;
			this.next = (this.next + 1) % MAX_SPARKS;
			const a = Math.random() * Math.PI * 2;
			const up = Math.random() * 1.4 - 0.3;
			const v = speed * (0.4 + Math.random() * 0.8);
			this.positions.set([at.x, at.y, at.z], i * 3);
			this.velocities.set([Math.cos(a) * v, up * v, Math.sin(a) * v], i * 3);
			this.tints.set([this.color.r, this.color.g, this.color.b], i * 3);
			this.life[i] = this.span[i] = lifeSec * (0.6 + Math.random() * 0.6);
		}
		this.alive = 1;
	}

	public update(dt: number): void {
		this.points.visible = this.alive > 0;
		if (this.alive === 0) return;
		this.alive = 0;
		for (let i = 0; i < MAX_SPARKS; i++) {
			const k = i * 3;
			this.life[i] = Math.max(0, this.life[i] - dt);
			if (this.life[i] > 0) {
				this.alive++;
				this.velocities[k + 1] -= 16 * dt;
				for (let c = 0; c < 3; c++) this.positions[k + c] += this.velocities[k + c] * dt;
				if (this.positions[k + 1] < 0.1) {
					this.positions[k + 1] = 0.1;
					this.velocities[k + 1] *= -0.4;
				}
			}
			const fade = this.life[i] / this.span[i];
			for (let c = 0; c < 3; c++) this.colors[k + c] = this.tints[k + c] * fade;
		}
		this.points.geometry.attributes.position.needsUpdate = true;
		this.points.geometry.attributes.color.needsUpdate = true;
	}
}
