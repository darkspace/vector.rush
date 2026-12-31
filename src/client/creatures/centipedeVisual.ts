/***********************************************************************************
Description: The Centipede of Worm Hunt round 2. Its bodies are drawn as instanced parts
shared by all centipedes; each one lays its segments along the grid cells it covers, and
once cut in two both halves carry on as visuals of their own.
***********************************************************************************/

import {
	BufferAttribute,
	BufferGeometry,
	DynamicDrawUsage,
	Euler,
	Group,
	InstancedBufferAttribute,
	InstancedMesh,
	type Material,
	MathUtils,
	Matrix4,
	Mesh,
	type MeshBasicMaterial,
	Vector3
} from 'three';
import { CREATURE_BEATEN_SEC, type CentipedeState, isOnCentipedeWeakSide } from '../../shared/creatureDefs.js';
import { gridToWorld } from '../../shared/gridDefs.js';
import { getGltf } from '../assetLoader.js';
import {
	type CreatureContext,
	CreatureVisual,
	createBlip,
	createCreatureMaterial,
	createFloorMaterial,
	distanceToRectXZ,
	DROP_HEIGHT,
	ease,
	FloorLoopRect,
	LandingMarker,
	LOOP_HINT_DISTANCE
} from './creatureRig.js';

const MAX_SEGMENTS = 120;
const SEGMENT_SPACING = 1.6;
const RIDE_HEIGHT = 0.95; // Of a segment's middle; its feet reach 0.86 below that
const CELL = 5.0;
const FLANK_INNER = 2.4;
const FLANK_OUTER = 7.6;
const FLANK_START_SEG = 7; // Spans the cuttable middle cells along the rendered body
const FLANK_END_SEG = 17;
const FLANK_SAMPLES = FLANK_END_SEG - FLANK_START_SEG + 1;

const _m = new Matrix4();
const _local = new Matrix4();
const _child = new Matrix4();
const _euler = new Euler();
const _fwd = new Vector3();
const _side = new Vector3();
const _up = new Vector3();
const _spot = new Vector3();
const _p = new Vector3();
const _goal = new Vector3();

/** One body part of the centipede model, drawn once per instance. */
class InstancedPart {
	private count = 0;
	private readonly matrices: InstancedBufferAttribute;
	private readonly looks: InstancedBufferAttribute;
	private readonly meshes: InstancedMesh[] = [];

	constructor(parent: Group, name: string, private readonly capacity: number, materials: Map<string, Material>, mirrored = false) {
		this.matrices = new InstancedBufferAttribute(new Float32Array(capacity * 16), 16);
		this.matrices.setUsage(DynamicDrawUsage);
		this.looks = new InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
		this.looks.setUsage(DynamicDrawUsage);
		getGltf('assets/meshes/centipede.gltf?v=creature_v1').scene.getObjectByName(name)!.traverse((child) => {
			const source = child as Mesh;
			if (!source.isMesh) return;
			const geom = source.geometry.clone();
			if (mirrored) {
				for (const key of ['position', 'normal']) {
					const attr = geom.attributes[key];
					for (let i = 0; i < attr.count; i++) attr.setX(i, -attr.getX(i));
				}
				const index = Array.from(geom.index!.array);
				for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1], index[i]];
				geom.setIndex(new BufferAttribute(new Uint32Array(index), 1));
			}
			geom.setAttribute('aFx', this.looks);
			const from = source.material as Material;
			if (!materials.has(from.name)) materials.set(from.name, createCreatureMaterial(from, null));
			const mesh = new InstancedMesh(geom, materials.get(from.name)!, capacity);
			mesh.instanceMatrix = this.matrices;
			mesh.frustumCulled = false;
			mesh.count = 0;
			parent.add(mesh);
			this.meshes.push(mesh);
		});
	}

	public begin(): void {
		this.count = 0;
	}

	public add(matrix: Matrix4, ice: number, white: number): void {
		if (this.count >= this.capacity) return;
		matrix.toArray(this.matrices.array, this.count * 16);
		this.looks.setXY(this.count, ice, white);
		this.count++;
	}

	public commit(): void {
		for (const mesh of this.meshes) {
			mesh.count = this.count;
			mesh.visible = this.count > 0;
		}
		this.matrices.needsUpdate = true;
		this.looks.needsUpdate = true;
	}
}

/** The instanced parts of every centipede on screen. */
export class CentipedeParts {
	public readonly group = new Group();
	public readonly seg: InstancedPart;
	public readonly leg: InstancedPart;
	public readonly shin: InstancedPart;
	public readonly head: InstancedPart;
	public readonly jaws: InstancedPart[];
	public readonly feelers: InstancedPart[];
	public readonly stump: InstancedPart;
	private readonly all: InstancedPart[];

	constructor() {
		const mats = new Map<string, Material>();
		const part = (name: string, capacity: number, mirrored = false): InstancedPart =>
			new InstancedPart(this.group, name, capacity, mats, mirrored);
		this.seg = part('Seg', MAX_SEGMENTS);
		this.leg = part('Leg', MAX_SEGMENTS * 2);
		this.shin = part('Shin', MAX_SEGMENTS * 2);
		this.head = part('Head', 8);
		this.jaws = [part('Jaw', 8), part('Jaw', 8, true)];
		this.feelers = [part('Feeler', 8), part('Feeler', 8, true)];
		this.stump = part('Stump', 24);
		this.all = [this.seg, this.leg, this.shin, this.head, ...this.jaws, ...this.feelers, this.stump];
	}

	public begin(): void {
		for (const p of this.all) p.begin();
	}

	public commit(): void {
		for (const p of this.all) p.commit();
	}
}

export class CentipedeVisual extends CreatureVisual<CentipedeState> {
	public readonly kind = 'centipede';
	private readonly marker = new LandingMarker(0xff8a1e);
	private readonly loopRect = new FloorLoopRect(0xff6a2a);
	private readonly flankMesh: Mesh;
	private readonly flankMat: MeshBasicMaterial;
	private readonly flankPositions = new Float32Array(2 * FLANK_SAMPLES * 2 * 3);
	private readonly flankSideX = new Float32Array(FLANK_SAMPLES);
	private readonly flankSideZ = new Float32Array(FLANK_SAMPLES);
	private readonly flankBend = new Float32Array(FLANK_SAMPLES);
	private readonly points: Vector3[] = [];
	private travel = 0; // Distance crawled, drives the legs
	private pace = 0;
	private ice = 0;
	private reel = 0; // Fresh from being cut: 1..0
	private exposed = 0;

	constructor(private readonly parts: CentipedeParts) {
		super();
		this.flankMat = createFloorMaterial(0xff6a2a);
		const indices: number[] = [];
		for (let side = 0; side < 2; side++) {
			for (let k = 0; k < FLANK_SAMPLES - 1; k++) {
				const base = (side * FLANK_SAMPLES + k) * 2;
				indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
			}
		}
		const geom = new BufferGeometry();
		const posAttr = new BufferAttribute(this.flankPositions, 3);
		posAttr.setUsage(DynamicDrawUsage);
		geom.setAttribute('position', posAttr);
		geom.setIndex(indices);
		this.flankMesh = new Mesh(geom, this.flankMat);
		this.flankMesh.position.y = 0.1;
		this.flankMesh.renderOrder = 3;
		this.flankMesh.frustumCulled = false;
		this.flankMesh.visible = false;
		this.object.add(this.marker.mesh, this.flankMesh, this.loopRect.mesh);
		this.blips.push(createBlip(0xff8a1e));
	}

	public override begin(state: CentipedeState): void {
		super.begin(state);
		this.points.length = 0;
		this.travel = state.id * 1.3;
		this.pace = 0;
		this.ice = 0;
		this.reel = state.part === 'rear' ? 1 : 0;
		this.exposed = 0;
		this.flankMat.opacity = 0;
		this.flankMesh.visible = false;
		this.loopRect.reset();
	}

	public override sync(state: CentipedeState): void {
		if (this.state!.part === 'whole' && state.part !== 'whole') this.reel = 1;
		super.sync(state);
	}

	/** Floor point `dist` behind the head's cell along the cells it covers, with rounded corners. */
	private sampleBody(dist: number, out: Vector3): void {
		out.set(0, 0, 0);
		for (let k = -1; k <= 1; k++) {
			this.samplePath(dist + k * 1.7, _p);
			out.addScaledVector(_p, 1 / 3);
		}
	}

	private samplePath(dist: number, out: Vector3): void {
		const { cells, tailGX, tailGZ } = this.state!;
		const n = cells.length / 2;
		const i = MathUtils.clamp(Math.floor(dist / CELL), 0, n - 1);
		const ax = cells[i * 2];
		const az = cells[i * 2 + 1];
		let bx = i + 1 < n ? cells[i * 2 + 2] : tailGX;
		let bz = i + 1 < n ? cells[i * 2 + 3] : tailGZ;
		if (bx === ax && bz === az && i > 0) {
			// Not moving: carry on straight past the tail
			bx = 2 * ax - cells[i * 2 - 2];
			bz = 2 * az - cells[i * 2 - 1];
		}
		const f = dist / CELL - i;
		out.set(gridToWorld(ax + (bx - ax) * f), 0, gridToWorld(az + (bz - az) * f));
	}

	public update(dt: number, ctx: CreatureContext): void {
		const s = this.state!;
		const n = s.cells.length / 2;
		const mid = Math.floor(n / 2) * 2;
		const midX = gridToWorld(s.cells[mid]);
		const midZ = gridToWorld(s.cells[mid + 1]);
		const arrival = this.getArrival();
		this.marker.update(midX, midZ, s.beatenSec >= 0 ? 1 : arrival, 3.2, ctx.time);
		this.pos.set(midX, 1, midZ);
		this.setBlip(
			this.blips[0],
			0,
			midX,
			midZ,
			s.part === 'whole'
				? 'HIT THE CENTIPEDE FROM THE SIDE TO CUT IT'
				: s.frozenSec > 0
					? 'LOOP THE FROZEN HALF AGAIN'
					: 'LOOP A CENTIPEDE HALF TO FREEZE IT'
		);
		if (s.ageSec < s.delaySec) {
			this.flankMesh.visible = false;
			this.loopRect.reset();
			return;
		}

		const frozen = s.frozenSec > 0;
		if (frozen) s.frozenSec = Math.max(0.01, s.frozenSec - dt);
		else s.stepElapsedSec = Math.min(s.stepDurationSec, s.stepElapsedSec + dt);
		const t = s.stepElapsedSec / s.stepDurationSec;
		const crawling = !frozen && t < 1 && s.beatenSec < 0;
		this.pace = MathUtils.damp(this.pace, crawling ? 1 : 0, 9, dt);
		this.travel += (this.pace * CELL * dt) / s.stepDurationSec;
		this.ice = MathUtils.damp(this.ice, frozen ? 1 : 0, 10, dt);
		this.reel = Math.max(0, this.reel - dt / 0.9);
		// Shaking itself loose
		const thaw = frozen && s.frozenSec < 2.2 ? 1 - s.frozenSec / 2.2 : 0;
		const ice = this.ice * (1 - thaw * (0.35 + 0.35 * Math.sin(ctx.time * 21)));
		const beaten = s.beatenSec >= 0 ? s.beatenSec / CREATURE_BEATEN_SEC : -1;
		const white = beaten >= 0 ? ease(beaten / 0.35) : 0;
		_spot.set(midX, 5, midZ);

		const length = (n - 1) * CELL;
		const count = Math.round(length / SEGMENT_SPACING) + 1;
		const headAt = (1 - t) * CELL;
		const isNew = this.points.length === 0;
		while (this.points.length < count) this.points.push(new Vector3());
		const drop = arrival < 1 ? DROP_HEIGHT * (1 - arrival) : 0;
		const smooth = isNew ? 1 : 1 - Math.exp(-13 * dt);
		for (let i = 0; i < count; i++) {
			this.sampleBody(headAt + i * SEGMENT_SPACING, _goal);
			this.points[i].lerp(_goal, smooth);
		}

		const hasHead = s.part !== 'rear';
		const openFront = s.part === 'rear';
		const openRear = s.part === 'front';
		for (let i = 0; i < count; i++) {
			const at = this.points[i];
			const ahead = this.points[Math.max(0, i - 1)];
			const behind = this.points[Math.min(count - 1, i + 1)];
			_fwd.copy(ahead).sub(behind);
			if (_fwd.lengthSq() < 1e-6) _fwd.set(0, 0, 1);
			_fwd.normalize();

			let y = RIDE_HEIGHT + 0.13 * Math.sin(i * 0.9 - this.travel * 1.1) * (0.3 + 0.7 * this.pace) + drop;
			if (drop > 0) y += Math.sin(i * 0.6 + ctx.time * 9) * 1.2 * Math.min(1, drop / 20);
			// The cut ends rear up in pain
			const fromCut = openFront ? i : openRear ? count - 1 - i : 99;
			y += this.reel * this.reel * 1.9 * Math.exp(-fromCut * 0.45) * (1 + 0.3 * Math.sin(ctx.time * 26));
			let scale = 1;
			if (s.part !== 'front') scale = Math.min(1, 0.5 + 0.17 * (count - 1 - i)); // Tapered tail
			let x = at.x;
			let z = at.z;
			if (thaw > 0) {
				x += Math.sin(ctx.time * 47 + i) * 0.09 * thaw;
				z += Math.cos(ctx.time * 53 + i) * 0.09 * thaw;
			}
			if (beaten >= 0) {
				// The middle goes first, and the rest is drawn in after it
				const order = Math.abs(i / (count - 1) - 0.5) * 2;
				const u = ease((beaten - 0.12 - 0.35 * order) / 0.5);
				x = MathUtils.lerp(x, _spot.x, u);
				y = MathUtils.lerp(y, _spot.y, u);
				z = MathUtils.lerp(z, _spot.z, u);
				scale *= Math.max(0.001, 1 - u);
			}

			_up.set(0, 1, 0);
			_side.crossVectors(_up, _fwd).normalize();
			_m.makeBasis(_side, _up, _fwd);
			_m.scale(_p.setScalar(scale));
			_m.setPosition(x, y, z);

			const headHere = hasHead && i === 0;
			if (!headHere) {
				this.parts.seg.add(_m, ice, white);
				for (let k = 0; k < 2; k++) {
					const phase = this.travel * 1.9 - i * 0.85 + k * Math.PI;
					const swing = Math.cos(phase) * (0.12 + 0.4 * this.pace) * (1 - this.ice);
					const lift = Math.max(0, Math.sin(phase)) * 0.42 * this.pace + (drop > 0 ? 0.3 * Math.sin(ctx.time * 18 + i + k) : 0);
					_local.makeRotationFromEuler(_euler.set(0, k === 0 ? -swing : Math.PI + swing, lift, 'YXZ'));
					_local.setPosition(k === 0 ? 0.92 : -0.92, -0.18, 0);
					_child.multiplyMatrices(_m, _local);
					this.parts.leg.add(_child, ice, white);
					_local.makeRotationFromEuler(_euler.set(0, 0, -lift * 0.8, 'YXZ'));
					_local.setPosition(1.05, 0.62, 0);
					_child.multiply(_local);
					this.parts.shin.add(_child, ice, white);
				}
			}
			if ((openFront && i === 0) || (openRear && i === count - 1)) {
				_local.makeRotationY(openFront ? 0 : Math.PI);
				_local.setPosition(0, 0, openFront ? 0.95 : -0.95);
				_child.multiplyMatrices(_m, _local);
				this.parts.stump.add(_child, ice, white);
			}
			if (headHere) this.addHead(ctx, ice, white);
		}

		const flank =
			s.part === 'whole' &&
			arrival >= 1 &&
			s.beatenSec < 0 &&
			ctx.viewer !== null &&
			isOnCentipedeWeakSide(s, ctx.viewer.position.x, ctx.viewer.position.z);
		this.exposed = MathUtils.damp(this.exposed, flank ? 1 : 0, 10, dt);
		let hint = 0;
		if (s.part === 'whole' && arrival >= 1 && s.beatenSec < 0 && ctx.viewer) {
			const d = Math.hypot(ctx.viewer.position.x - midX, ctx.viewer.position.z - midZ);
			hint = (0.13 + 0.05 * Math.sin(ctx.time * 5) + 0.25 * this.exposed) * (1 - MathUtils.smoothstep(d, 45, 75));
		}
		this.flankMat.opacity = MathUtils.damp(this.flankMat.opacity, hint, 8, dt);
		this.flankMesh.visible = s.part === 'whole' && this.flankMat.opacity > 0.01 && count > FLANK_END_SEG + 1;
		if (this.flankMesh.visible) this.updateFlankMesh();

		if (s.part !== 'whole' && arrival >= 1 && s.cells.length >= 2) {
			if (s.beatenSec >= 0) {
				this.loopRect.fadeOut(dt);
			} else {
				let minGX = s.cells[0];
				let maxGX = minGX;
				let minGZ = s.cells[1];
				let maxGZ = minGZ;
				for (let i = 2; i < s.cells.length; i += 2) {
					const gx = s.cells[i];
					const gz = s.cells[i + 1];
					if (gx < minGX) minGX = gx;
					if (gx > maxGX) maxGX = gx;
					if (gz < minGZ) minGZ = gz;
					if (gz > maxGZ) maxGZ = gz;
				}
				const minX = gridToWorld(minGX - 1);
				const maxX = gridToWorld(maxGX + 1);
				const minZ = gridToWorld(minGZ - 1);
				const maxZ = gridToWorld(maxGZ + 1);
				let loopOpacity = 0;
				if (ctx.viewer) {
					const d = distanceToRectXZ(ctx.viewer.position.x, ctx.viewer.position.z, minX, maxX, minZ, maxZ);
					loopOpacity = frozen
						? (0.48 + 0.22 * Math.sin(ctx.time * 5.2 + s.id)) * (1 - MathUtils.smoothstep(d, 60, 105))
						: (0.34 + 0.16 * Math.sin(ctx.time * 4 + s.id)) *
							(1 - MathUtils.smoothstep(d, LOOP_HINT_DISTANCE * 0.6, LOOP_HINT_DISTANCE));
				}
				this.loopRect.update(minX, maxX, minZ, maxZ, loopOpacity, dt);
			}
		} else {
			this.loopRect.reset();
		}
	}

	/** Places the two floor weak-spot bands along both sides of the cuttable middle segments. */
	private updateFlankMesh(): void {
		for (let k = 0; k < FLANK_SAMPLES; k++) {
			const seg = FLANK_START_SEG + k;
			const at = this.points[seg];
			const ahead = this.points[seg - 1];
			const behind = this.points[seg + 1];
			let fx = ahead.x - behind.x;
			let fz = ahead.z - behind.z;
			const fLen = Math.hypot(fx, fz);
			if (fLen < 1e-6) {
				fx = 0;
				fz = 1;
			} else {
				fx /= fLen;
				fz /= fLen;
			}
			// +side is (0, 1, 0) x fwd = (fz, 0, -fx)
			const sx = fz;
			const sz = -fx;
			this.flankSideX[k] = sx;
			this.flankSideZ[k] = sz;
			let d1x = ahead.x - at.x;
			let d1z = ahead.z - at.z;
			const l1 = Math.hypot(d1x, d1z);
			if (l1 > 1e-6) {
				d1x /= l1;
				d1z /= l1;
			}
			let d2x = at.x - behind.x;
			let d2z = at.z - behind.z;
			const l2 = Math.hypot(d2x, d2z);
			if (l2 > 1e-6) {
				d2x /= l2;
				d2z /= l2;
			}
			// Positive when +side lies on the concave inside of a bend
			this.flankBend[k] = (d1x - d2x) * sx + (d1z - d2z) * sz;
		}
		for (let side = 0; side < 2; side++) {
			const sgn = side === 0 ? 1 : -1;
			for (let k = 0; k < FLANK_SAMPLES; k++) {
				const at = this.points[FLANK_START_SEG + k];
				const sx = this.flankSideX[k] * sgn;
				const sz = this.flankSideZ[k] * sgn;
				let inward = 0;
				for (let j = Math.max(0, k - 1); j <= Math.min(FLANK_SAMPLES - 1, k + 1); j++) {
					const b = this.flankBend[j] * sgn;
					if (b > inward) inward = b;
				}
				const outer = inward > 1e-3 ? Math.min(FLANK_OUTER, Math.max(FLANK_INNER + 0.6, (SEGMENT_SPACING / inward) * 0.8)) : FLANK_OUTER;
				const off = (side * FLANK_SAMPLES + k) * 6;
				this.flankPositions[off] = at.x + sx * FLANK_INNER;
				this.flankPositions[off + 1] = 0;
				this.flankPositions[off + 2] = at.z + sz * FLANK_INNER;
				this.flankPositions[off + 3] = at.x + sx * outer;
				this.flankPositions[off + 4] = 0;
				this.flankPositions[off + 5] = at.z + sz * outer;
			}
		}
		this.flankMesh.geometry.attributes.position.needsUpdate = true;
	}

	private addHead(ctx: CreatureContext, ice: number, white: number): void {
		const live = 1 - this.ice;
		const look = Math.sin(ctx.time * 1.3 + this.state!.id) * 0.16 * live;
		_local.makeRotationFromEuler(_euler.set(-0.04 + Math.sin(ctx.time * 2.1) * 0.05 * live, look, 0, 'YXZ'));
		_m.multiply(_local);
		this.parts.head.add(_m, ice, white);
		const bite = (0.5 + 0.5 * Math.sin(ctx.time * 5.2)) ** 2 * live;
		for (let k = 0; k < 2; k++) {
			const sgn = k === 0 ? 1 : -1;
			_local.makeRotationY(sgn * (0.05 + 0.38 * bite));
			_local.setPosition(sgn * 0.62, -0.12, 1.35);
			_child.multiplyMatrices(_m, _local);
			this.parts.jaws[k].add(_child, ice, white);
			const wave = Math.sin(ctx.time * 2.7 + k * 1.9) * live;
			_local.makeRotationFromEuler(_euler.set(-0.1 + 0.12 * wave, sgn * (0.1 + 0.18 * Math.sin(ctx.time * 1.9 + k) * live), 0, 'YXZ'));
			_local.setPosition(sgn * 0.35, 0.62, 1.4);
			_child.multiplyMatrices(_m, _local);
			this.parts.feelers[k].add(_child, ice, white);
		}
	}
}
