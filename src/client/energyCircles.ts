/***********************************************************************************
Description: Shared glowing round energy-circle stream effect used in opposite directions by:
  - Seekers: emitting round energy circles from the Seeker's tail tip into the growing trail end.
  - Light Moths: siphoning round energy circles from the shrinking trail end into the moth's head.

Uses a single billboarded InstancedMesh with a crisp radial circular-ring CanvasTexture so every
energy circle stays perfectly round from any camera angle and scales smoothly along its travel.
***********************************************************************************/

import {
	AdditiveBlending,
	CanvasTexture,
	Color,
	DynamicDrawUsage,
	InstancedMesh,
	Matrix4,
	MeshBasicMaterial,
	PlaneGeometry,
	SRGBColorSpace,
	type Vector3,
	type WebGLProgramParametersWithUniforms
} from 'three';

const WHITE = new Color(0xffffff);
const ZERO_COLOR = new Color(0x000000);
const _mat = new Matrix4();
const _col = new Color();

let sCircleTexture: CanvasTexture | null = null;

/** Procedural 128x128 radial energy-circle texture: crisp luminous ring with soft inner & outer neon glow. */
export function getEnergyCircleTexture(): CanvasTexture {
	if (sCircleTexture) return sCircleTexture;
	const size = 128;
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	const ctx = canvas.getContext('2d')!;
	const half = size * 0.5;
	ctx.clearRect(0, 0, size, size);

	// Soft outer halo + bright hollow energy ring + subtle glowing interior
	const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
	grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.22)');
	grad.addColorStop(0.38, 'rgba(255, 255, 255, 0.28)');
	grad.addColorStop(0.56, 'rgba(255, 255, 255, 0.96)');
	grad.addColorStop(0.66, 'rgba(255, 255, 255, 1.0)');
	grad.addColorStop(0.75, 'rgba(255, 255, 255, 0.65)');
	grad.addColorStop(0.88, 'rgba(255, 255, 255, 0.16)');
	grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');

	ctx.fillStyle = grad;
	ctx.beginPath();
	ctx.arc(half, half, half, 0, Math.PI * 2);
	ctx.fill();

	// Crisp inner highlight ring so the circular silhouette pops even at wide cinematic distance
	ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
	ctx.lineWidth = 5.5;
	ctx.beginPath();
	ctx.arc(half, half, half * 0.63, 0, Math.PI * 2);
	ctx.stroke();

	sCircleTexture = new CanvasTexture(canvas);
	sCircleTexture.colorSpace = SRGBColorSpace;
	sCircleTexture.needsUpdate = true;
	return sCircleTexture;
}

export interface EnergyCircleEndpoints {
	active: boolean;
	from: Vector3;
	to: Vector3;
}

/**
 * Pooled billboarded round energy circles that travel smoothly from `endpoints[owner].from`
 * (`u = 0`) to `endpoints[owner].to` (`u = 1`).
 */
export class EnergyCirclePool {
	public readonly mesh: InstancedMesh;
	private readonly capacity: number;
	private readonly ownerId: Int16Array;
	private readonly progress: Float32Array;
	private readonly span: Float32Array;
	private readonly startRadius: Float32Array;
	private readonly peakRadius: Float32Array;
	private readonly endRadius: Float32Array;
	private readonly offsets: Float32Array;
	private readonly tints: Float32Array;
	private readonly reverseEase: Uint8Array;
	private next = 0;
	private alive = 0;

	constructor(capacity = 140) {
		this.capacity = capacity;
		this.ownerId = new Int16Array(capacity).fill(-1);
		this.progress = new Float32Array(capacity);
		this.span = new Float32Array(capacity).fill(1);
		this.startRadius = new Float32Array(capacity);
		this.peakRadius = new Float32Array(capacity);
		this.endRadius = new Float32Array(capacity);
		this.offsets = new Float32Array(capacity * 3);
		this.tints = new Float32Array(capacity * 3);
		this.reverseEase = new Uint8Array(capacity);

		const geom = new PlaneGeometry(1, 1);
		const mat = new MeshBasicMaterial({
			map: getEnergyCircleTexture(),
			color: 0xffffff,
			transparent: true,
			blending: AdditiveBlending,
			depthWrite: false
		});
		// Billboard each instanced circle cleanly toward whatever camera is rendering
		mat.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
			shader.vertexShader = shader.vertexShader.replace(
				'#include <project_vertex>',
				`
				vec4 mvPosition = vec4( 0.0, 0.0, 0.0, 1.0 );
				#ifdef USE_INSTANCING
					vec3 instPos = instanceMatrix[3].xyz;
					float instScale = length(instanceMatrix[0].xyz);
					mvPosition = modelViewMatrix * vec4(instPos, 1.0);
					mvPosition.xy += transformed.xy * instScale;
				#else
					mvPosition = modelViewMatrix * vec4(transformed, 1.0);
				#endif
				gl_Position = projectionMatrix * mvPosition;
				`
			);
		};
		mat.customProgramCacheKey = () => 'energyCircleBillboardV1';

		this.mesh = new InstancedMesh(geom, mat, capacity);
		this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
		this.mesh.frustumCulled = false;
		this.mesh.visible = false;
		this.mesh.renderOrder = 6;

		// Initialize instance color buffer & zero-scale all slots
		for (let i = 0; i < capacity; i++) {
			_mat.makeScale(0, 0, 0);
			this.mesh.setMatrixAt(i, _mat);
			this.mesh.setColorAt(i, ZERO_COLOR);
		}
		this.mesh.instanceMatrix.needsUpdate = true;
		if (this.mesh.instanceColor) {
			this.mesh.instanceColor.setUsage(DynamicDrawUsage);
			this.mesh.instanceColor.needsUpdate = true;
		}
	}

	public clear(): void {
		this.ownerId.fill(-1);
		this.alive = 0;
		this.mesh.visible = false;
		for (let i = 0; i < this.capacity; i++) {
			_mat.makeScale(0, 0, 0);
			this.mesh.setMatrixAt(i, _mat);
			this.mesh.setColorAt(i, ZERO_COLOR);
		}
		this.mesh.instanceMatrix.needsUpdate = true;
		if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
	}

	/**
	 * Spawns one or more round energy circles belonging to `owner`.
	 * When `initialU > 0`, pre-seeds the circle partway along the live `from -> to` segment.
	 */
	public spawn(
		owner: number,
		color: Color | number,
		count: number,
		options?: {
			spread?: number;
			lifeSec?: number;
			startRadius?: number;
			peakRadius?: number;
			endRadius?: number;
			initialU?: number;
			reverseEase?: boolean;
		}
	): void {
		if (typeof color === 'number') _col.setHex(color);
		else _col.copy(color);
		_col.lerp(WHITE, 0.28).multiplyScalar(1.65);

		const spread = options?.spread ?? 0.35;
		const lifeSec = options?.lifeSec ?? 0.44;
		const r0 = options?.startRadius ?? 0.65;
		const rPeak = options?.peakRadius ?? 1.45;
		const r1 = options?.endRadius ?? 0.70;
		const initialU = options?.initialU ?? 0.0;
		const rev = options?.reverseEase ? 1 : 0;

		for (let n = 0; n < count; n++) {
			const i = this.next;
			this.next = (this.next + 1) % this.capacity;
			const a = Math.random() * Math.PI * 2;
			const rad = spread * (0.2 + Math.random() * 0.8);
			const vy = (Math.random() * 2 - 1) * spread * 0.5;
			this.ownerId[i] = owner;
			this.progress[i] = initialU;
			this.span[i] = lifeSec * (0.85 + Math.random() * 0.30);
			this.startRadius[i] = r0 * (0.88 + Math.random() * 0.24);
			this.peakRadius[i] = rPeak * (0.88 + Math.random() * 0.24);
			this.endRadius[i] = r1 * (0.88 + Math.random() * 0.24);
			this.offsets.set([Math.cos(a) * rad, vy, Math.sin(a) * rad], i * 3);
			this.tints.set([_col.r, _col.g, _col.b], i * 3);
			this.reverseEase[i] = rev;
		}
		this.alive = 1;
	}

	/** Advances every active circle along its owner's live `from -> to` segment. */
	public update(dt: number, getEndpoints: (owner: number) => EnergyCircleEndpoints | null): void {
		if (this.alive === 0) {
			this.mesh.visible = false;
			return;
		}
		let activeCount = 0;
		for (let i = 0; i < this.capacity; i++) {
			const owner = this.ownerId[i];
			if (owner < 0) {
				_mat.makeScale(0, 0, 0);
				this.mesh.setMatrixAt(i, _mat);
				this.mesh.setColorAt(i, ZERO_COLOR);
				continue;
			}
			const ep = getEndpoints(owner);
			if (!ep || !ep.active) {
				this.ownerId[i] = -1;
				_mat.makeScale(0, 0, 0);
				this.mesh.setMatrixAt(i, _mat);
				this.mesh.setColorAt(i, ZERO_COLOR);
				continue;
			}
			this.progress[i] += dt / this.span[i];
			const u = this.progress[i];
			if (u >= 1.0) {
				this.ownerId[i] = -1;
				_mat.makeScale(0, 0, 0);
				this.mesh.setMatrixAt(i, _mat);
				this.mesh.setColorAt(i, ZERO_COLOR);
				continue;
			}

			const k = i * 3;
			const arch = Math.sin(u * Math.PI);
			// Forward (Seeker -> trail): gently accelerates into the growing tail end
			// Reverse (trail -> Light Moth): smoothly pulls out of trail and accelerates into the moth
			const easeU = this.reverseEase[i] ? u * (0.55 + 0.45 * u) : u * (0.65 + 0.35 * u);
			const px = ep.from.x + (ep.to.x - ep.from.x) * easeU + this.offsets[k] * arch;
			const py = Math.max(0.25, ep.from.y + (ep.to.y - ep.from.y) * easeU + this.offsets[k + 1] * arch);
			const pz = ep.from.z + (ep.to.z - ep.from.z) * easeU + this.offsets[k + 2] * arch;

			// Smoothly expand from startRadius -> peakRadius -> endRadius so circles pulse cleanly
			const baseR = this.startRadius[i] + (this.endRadius[i] - this.startRadius[i]) * u;
			const diameter = baseR + (this.peakRadius[i] - baseR) * arch;

			_mat.makeScale(diameter, diameter, diameter);
			_mat.setPosition(px, py, pz);
			this.mesh.setMatrixAt(i, _mat);

			const fadeIn = Math.min(1.0, u / 0.14);
			const fadeOut = u > 0.80 ? Math.max(0.0, (1.0 - u) / 0.20) : 1.0;
			const intensity = fadeIn * fadeOut;
			_col.setRGB(this.tints[k] * intensity, this.tints[k + 1] * intensity, this.tints[k + 2] * intensity);
			this.mesh.setColorAt(i, _col);
			activeCount++;
		}
		this.alive = activeCount;
		this.mesh.visible = activeCount > 0;
		this.mesh.instanceMatrix.needsUpdate = true;
		if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
	}
}
