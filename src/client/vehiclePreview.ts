/***********************************************************************************
Description: Dedicated embedded 3D vehicle turntable preview for the Options menu.
Maintains a single persistent WebGLRenderer canvas mounted into the Options card
while OPTIONS is visible, reusing the exact VehicleVisualInstance models from gameplay.
***********************************************************************************/

import {
	ACESFilmicToneMapping,
	AdditiveBlending,
	AmbientLight,
	Box3,
	BoxGeometry,
	CanvasTexture,
	CircleGeometry,
	Color,
	DirectionalLight,
	DoubleSide,
	Group,
	HemisphereLight,
	Mesh,
	MeshBasicMaterial,
	MeshStandardMaterial,
	PerspectiveCamera,
	PMREMGenerator,
	PointLight,
	RingGeometry,
	Scene,
	SRGBColorSpace,
	Vector3,
	WebGLRenderer,
	type Texture
} from 'three';
import { createPrototypeBike } from './prototypeBike.js';
import { createInterceptorCar } from './interceptorCar.js';
import { createHyperDrone } from './hyperDrone.js';
import { createHoloCycle } from './holoCycle.js';
import { createRoverTank } from './roverTank.js';
import { createSpectrumOrb } from './spectrumOrb.js';
import type { VehicleVisualInstance } from './vehicleVisual.js';

const DEFAULT_FOV_DEG = 34;
const AUTO_SPIN_SPEED = 0.52; // rad/s gentle showroom rotation
const INITIAL_YAW_RAD = 0.62; // Classic front 3/4 hero angle (+Z is vehicle forward)
const DEFAULT_PITCH_RAD = 0.30; // ~17 deg above horizontal
const MIN_PITCH_RAD = 0.12;
const MAX_PITCH_RAD = 0.62;

export class VehiclePreview {
	private renderer: WebGLRenderer | null = null;
	private canvas: HTMLCanvasElement | null = null;
	private scene: Scene | null = null;
	private camera: PerspectiveCamera | null = null;
	private envTexture: Texture | null = null;
	private resizeObserver: ResizeObserver | null = null;
	private container: HTMLElement | null = null;

	private turntableGroup = new Group();
	private vehicleOffsetGroup = new Group();
	private pedestalGroup = new Group();
	private noneTrailGroup: Group | null = null;
	private noneTrailMats: MeshBasicMaterial[] = [];

	private accentLight: PointLight | null = null;
	private outerRingMat: MeshBasicMaterial | null = null;
	private innerRingMat: MeshBasicMaterial | null = null;
	private gridDiscMat: MeshBasicMaterial | null = null;
	private gridDiscTex: CanvasTexture | null = null;

	private activeVisual: VehicleVisualInstance | null = null;
	private currentVehicleType = '';
	private currentColor = new Color(0xff1a1a);

	private targetCenterY = 1.25;
	private baseRadius = 3.2;
	private yaw = INITIAL_YAW_RAD;
	private pitch = DEFAULT_PITCH_RAD;
	private yawVelocity = 0.0;
	private isDragging = false;
	private activePointerId: number | null = null;
	private lastPointerX = 0;
	private lastPointerY = 0;
	private autoSpinResumeAt = 0;

	private rafId: number | null = null;
	private lastFrameTime = 0;
	private elapsed = 0;
	private width = 320;
	private height = 240;

	private readonly _box = new Box3();
	private readonly _meshBox = new Box3();
	private readonly _size = new Vector3();
	private readonly _center = new Vector3();

	public mount(container: HTMLElement, vehicleType: string, colorHex: number): void {
		if (!this.ensureInitialized()) return;

		this.unmount(false);
		this.container = container;

		if (this.canvas) {
			this.container.appendChild(this.canvas);
		}

		this.setVehicle(vehicleType, colorHex);
		this.syncSizeFromContainer();

		if (typeof ResizeObserver !== 'undefined') {
			this.resizeObserver = new ResizeObserver(() => {
				this.syncSizeFromContainer();
			});
			this.resizeObserver.observe(container);
		}

		this.startLoop();
	}

	public unmount(disposeVisual = true): void {
		this.stopLoop();
		if (this.resizeObserver) {
			this.resizeObserver.disconnect();
			this.resizeObserver = null;
		}
		this.isDragging = false;
		this.activePointerId = null;
		if (this.canvas) {
			this.canvas.classList.remove('is-dragging');
			if (this.canvas.parentElement) {
				this.canvas.parentElement.removeChild(this.canvas);
			}
		}
		this.container = null;
		if (disposeVisual) {
			this.clearVisual();
			this.currentVehicleType = '';
		}
	}

	public setVehicle(vehicleType: string, colorHex?: number): void {
		if (colorHex !== undefined) {
			this.currentColor.setHex(colorHex);
		}
		const normalized = (vehicleType || 'PROTOTYPE').trim().toUpperCase();
		if (normalized === this.currentVehicleType && this.activeVisual) {
			if (colorHex !== undefined) {
				this.applyColorToScene();
			}
			return;
		}
		this.currentVehicleType = normalized;
		this.rebuildVehicle();
	}

	public setColor(colorHex: number): void {
		this.currentColor.setHex(colorHex);
		this.applyColorToScene();
	}

	public isMounted(): boolean {
		return this.container !== null && this.rafId !== null;
	}

	public dispose(): void {
		this.unmount(true);
		if (this.canvas) {
			this.canvas.removeEventListener('pointerdown', this.onPointerDown);
			this.canvas.removeEventListener('pointermove', this.onPointerMove);
			this.canvas.removeEventListener('pointerup', this.onPointerUp);
			this.canvas.removeEventListener('pointercancel', this.onPointerUp);
		}
		this.clearNoneTrail();
		this.pedestalGroup.traverse((obj) => {
			if (obj instanceof Mesh) {
				obj.geometry?.dispose();
				if (Array.isArray(obj.material)) {
					obj.material.forEach((m) => m.dispose());
				} else {
					obj.material?.dispose();
				}
			}
		});
		this.gridDiscTex?.dispose();
		this.gridDiscTex = null;
		this.envTexture?.dispose();
		this.envTexture = null;
		this.scene?.clear();
		this.scene = null;
		this.renderer?.dispose();
		this.renderer = null;
		this.canvas = null;
		this.camera = null;
	}

	private ensureInitialized(): boolean {
		if (this.renderer && this.scene && this.camera && this.canvas) {
			return true;
		}
		if (typeof document === 'undefined') return false;

		const canvas = document.createElement('canvas');
		canvas.id = 'options-vehicle-canvas';
		canvas.className = 'options-vehicle-canvas';
		canvas.setAttribute('aria-label', '3D Vehicle Preview');

		let renderer: WebGLRenderer;
		try {
			renderer = new WebGLRenderer({
				canvas,
				alpha: true,
				antialias: true,
				powerPreference: 'high-performance'
			});
		} catch (err) {
			console.warn('[VehiclePreview] WebGLRenderer initialization failed:', err);
			return false;
		}

		renderer.setClearColor(0x000000, 0);
		renderer.outputColorSpace = SRGBColorSpace;
		renderer.toneMapping = ACESFilmicToneMapping;
		renderer.toneMappingExposure = 0.95;
		renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

		const scene = new Scene();
		const camera = new PerspectiveCamera(DEFAULT_FOV_DEG, 4 / 3, 0.2, 120);

		// Procedural dark cyberpunk studio environment map so metallic chassis & windshields gleam
		this.envTexture = this.buildStudioEnvironment(renderer);
		scene.environment = this.envTexture;

		// Balanced showroom three-point lighting + dynamic team-colored under/accent bounce
		const hemi = new HemisphereLight(0xb8e0ff, 0x0b1530, 0.72);
		scene.add(hemi);

		const amb = new AmbientLight(0xffffff, 0.22);
		scene.add(amb);

		const keyLight = new DirectionalLight(0xffffff, 1.45);
		keyLight.position.set(5.5, 8.5, 6.5);
		scene.add(keyLight);

		const rimLight = new DirectionalLight(0x55d8ff, 1.25);
		rimLight.position.set(-6.5, 5.0, -5.5);
		scene.add(rimLight);

		const fillLight = new DirectionalLight(0xc8dcff, 0.65);
		fillLight.position.set(-4.5, 2.5, 5.5);
		scene.add(fillLight);

		this.accentLight = new PointLight(this.currentColor, 1.9, 20, 1.35);
		this.accentLight.position.set(0.0, 2.2, 4.2);
		scene.add(this.accentLight);

		this.buildPedestal();
		this.turntableGroup.add(this.pedestalGroup);
		this.turntableGroup.add(this.vehicleOffsetGroup);
		scene.add(this.turntableGroup);

		canvas.addEventListener('pointerdown', this.onPointerDown);
		canvas.addEventListener('pointermove', this.onPointerMove);
		canvas.addEventListener('pointerup', this.onPointerUp);
		canvas.addEventListener('pointercancel', this.onPointerUp);

		this.renderer = renderer;
		this.canvas = canvas;
		this.scene = scene;
		this.camera = camera;
		return true;
	}

	private buildStudioEnvironment(renderer: WebGLRenderer): Texture {
		const pmrem = new PMREMGenerator(renderer);
		pmrem.compileEquirectangularShader();

		const envScene = new Scene();
		envScene.background = new Color(0x060c1e);

		const stripGeom = new BoxGeometry(1, 1, 1);
		const strips: Array<{
			pos: [number, number, number];
			scale: [number, number, number];
			color: number;
		}> = [
			// Overhead crisp white softbox
			{ pos: [0, 8, 0], scale: [10, 0.2, 6], color: 0xdff4ff },
			// Front-right cool cyan light panel
			{ pos: [7, 3.5, 6], scale: [0.3, 4.5, 7], color: 0x7ae8ff },
			// Rear-left electric blue rim strip
			{ pos: [-7, 4, -5], scale: [0.3, 4.5, 7], color: 0x3b9eff },
			// Low horizon subtle glow bands
			{ pos: [0, 1.2, -9], scale: [12, 1.2, 0.3], color: 0x2266cc },
			{ pos: [0, 1.2, 9], scale: [10, 1.0, 0.3], color: 0x55a8ff }
		];

		const tempMats: MeshBasicMaterial[] = [];
		for (const s of strips) {
			const mat = new MeshBasicMaterial({ color: s.color });
			tempMats.push(mat);
			const mesh = new Mesh(stripGeom, mat);
			mesh.position.set(s.pos[0], s.pos[1], s.pos[2]);
			mesh.scale.set(s.scale[0], s.scale[1], s.scale[2]);
			envScene.add(mesh);
		}

		const rt = pmrem.fromScene(envScene, 0.04);
		stripGeom.dispose();
		for (const m of tempMats) m.dispose();
		pmrem.dispose();
		return rt.texture;
	}

	private buildPedestal(): void {
		this.pedestalGroup.clear();

		// Procedural radial holo-grid texture for the turntable disc
		const size = 256;
		const texCanvas = document.createElement('canvas');
		texCanvas.width = size;
		texCanvas.height = size;
		const ctx = texCanvas.getContext('2d');
		if (ctx) {
			const cx = size * 0.5;
			const cy = size * 0.5;
			ctx.clearRect(0, 0, size, size);

			const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, size * 0.48);
			grad.addColorStop(0, 'rgba(0, 220, 255, 0.24)');
			grad.addColorStop(0.62, 'rgba(0, 140, 255, 0.10)');
			grad.addColorStop(1, 'rgba(0, 110, 255, 0.0)');
			ctx.fillStyle = grad;
			ctx.beginPath();
			ctx.arc(cx, cy, size * 0.48, 0, Math.PI * 2);
			ctx.fill();

			ctx.strokeStyle = 'rgba(130, 235, 255, 0.26)';
			ctx.lineWidth = 1.25;
			for (const frac of [0.22, 0.44, 0.68, 0.90]) {
				ctx.beginPath();
				ctx.arc(cx, cy, size * 0.5 * frac, 0, Math.PI * 2);
				ctx.stroke();
			}

			// Radial spokes
			ctx.strokeStyle = 'rgba(110, 220, 255, 0.16)';
			ctx.lineWidth = 1;
			for (let i = 0; i < 12; i++) {
				const a = (i / 12) * Math.PI * 2;
				ctx.beginPath();
				ctx.moveTo(cx + Math.cos(a) * 18, cy + Math.sin(a) * 18);
				ctx.lineTo(cx + Math.cos(a) * (size * 0.46), cy + Math.sin(a) * (size * 0.46));
				ctx.stroke();
			}
		}

		this.gridDiscTex = new CanvasTexture(texCanvas);
		this.gridDiscTex.colorSpace = SRGBColorSpace;

		this.gridDiscMat = new MeshBasicMaterial({
			map: this.gridDiscTex,
			color: this.currentColor.clone().lerp(new Color(0x88e8ff), 0.45),
			transparent: true,
			opacity: 0.72,
			depthWrite: false,
			blending: AdditiveBlending,
			side: DoubleSide
		});
		const discMesh = new Mesh(new CircleGeometry(1.0, 64), this.gridDiscMat);
		discMesh.rotation.x = -Math.PI * 0.5;
		discMesh.position.y = -0.04;
		this.pedestalGroup.add(discMesh);

		this.outerRingMat = new MeshBasicMaterial({
			color: this.currentColor.clone(),
			transparent: true,
			opacity: 0.85,
			depthWrite: false,
			blending: AdditiveBlending,
			side: DoubleSide
		});
		const outerRing = new Mesh(new RingGeometry(0.965, 1.0, 72), this.outerRingMat);
		outerRing.rotation.x = -Math.PI * 0.5;
		outerRing.position.y = -0.02;
		this.pedestalGroup.add(outerRing);

		this.innerRingMat = new MeshBasicMaterial({
			color: this.currentColor.clone().lerp(new Color(0xffffff), 0.35),
			transparent: true,
			opacity: 0.45,
			depthWrite: false,
			blending: AdditiveBlending,
			side: DoubleSide
		});
		const innerRing = new Mesh(new RingGeometry(0.71, 0.728, 64), this.innerRingMat);
		innerRing.rotation.x = -Math.PI * 0.5;
		innerRing.position.y = -0.025;
		this.pedestalGroup.add(innerRing);
	}

	private clearNoneTrail(): void {
		if (!this.noneTrailGroup) return;
		this.vehicleOffsetGroup.remove(this.noneTrailGroup);
		this.noneTrailGroup.traverse((obj) => {
			if (obj instanceof Mesh) {
				obj.geometry?.dispose();
			}
		});
		for (const m of this.noneTrailMats) {
			m.dispose();
		}
		this.noneTrailMats = [];
		this.noneTrailGroup = null;
	}

	private buildNoneTrailPreview(): void {
		this.clearNoneTrail();
		const group = new Group();

		// Stylized glowing light-ribbon representing pure trail mode (no vehicle chassis)
		const coreMat = new MeshBasicMaterial({
			color: this.currentColor.clone().lerp(new Color(0xffffff), 0.25),
			transparent: true,
			opacity: 0.92,
			side: DoubleSide
		});
		const wallMat = new MeshBasicMaterial({
			color: this.currentColor.clone(),
			transparent: true,
			opacity: 0.48,
			depthWrite: false,
			blending: AdditiveBlending,
			side: DoubleSide
		});
		const topEdgeMat = new MeshBasicMaterial({
			color: this.currentColor.clone().lerp(new Color(0xffffff), 0.55),
			transparent: true,
			opacity: 0.95
		});
		this.noneTrailMats = [coreMat, wallMat, topEdgeMat];

		// Main glowing wall ribbon (matches in-game light trail silhouette)
		const wallMesh = new Mesh(new BoxGeometry(0.14, 1.55, 5.2), wallMat);
		wallMesh.position.set(0, 0.80, -0.3);
		group.add(wallMesh);

		// Bright top energy rail
		const topRail = new Mesh(new BoxGeometry(0.20, 0.14, 5.25), topEdgeMat);
		topRail.position.set(0, 1.56, -0.3);
		group.add(topRail);

		// Bright bottom ground rail
		const botRail = new Mesh(new BoxGeometry(0.20, 0.10, 5.25), coreMat);
		botRail.position.set(0, 0.06, -0.3);
		group.add(botRail);

		// Leading neon beacon nose
		const noseMesh = new Mesh(new BoxGeometry(0.32, 1.62, 0.34), topEdgeMat);
		noseMesh.position.set(0, 0.82, 2.3);
		group.add(noseMesh);

		this.noneTrailGroup = group;
		this.vehicleOffsetGroup.add(group);
		this.vehicleOffsetGroup.position.set(0, 0, 0);
		this.pedestalGroup.scale.setScalar(3.5);
		this.targetCenterY = 0.85;
		this.baseRadius = 3.15;
	}

	private clearVisual(): void {
		if (this.activeVisual) {
			this.vehicleOffsetGroup.remove(this.activeVisual.solidGroup);
			this.activeVisual.dispose();
			this.activeVisual = null;
		}
		this.clearNoneTrail();
		this.vehicleOffsetGroup.clear();
		this.vehicleOffsetGroup.position.set(0, 0, 0);
	}

	private rebuildVehicle(): void {
		if (!this.scene) return;
		this.clearVisual();

		let visual: VehicleVisualInstance | null = null;
		try {
			if (this.currentVehicleType === 'INTERCEPTOR') {
				visual = createInterceptorCar(this.currentColor, 2);
			} else if (this.currentVehicleType === 'HYPERDRONE') {
				visual = createHyperDrone(this.currentColor, 2);
			} else if (this.currentVehicleType === 'HOLOCYCLE') {
				visual = createHoloCycle(this.currentColor, 2);
			} else if (this.currentVehicleType === 'SPECTRUM') {
				visual = createSpectrumOrb(this.currentColor, 2);
			} else if (this.currentVehicleType === 'ROVER') {
				visual = createRoverTank(this.currentColor, 2);
			} else {
				visual = createPrototypeBike(this.currentColor, 2);
			}
		} catch (err) {
			console.warn('[VehiclePreview] Failed to create vehicle visual:', err);
			visual = null;
		}

		if (!visual) return;

		visual.resetPose();
		visual.setMaterialize(1.0);
		visual.update({
			dt: 0.016,
			forwardDistDelta: 0,
			speed: 0,
			boosted: false,
			isIdle: true
		});

		this.activeVisual = visual;
		this.vehicleOffsetGroup.add(visual.solidGroup);
		this.vehicleOffsetGroup.position.set(0, 0, 0);

		// Compute tight physical bounds over solidMeshes so every vehicle centers and frames cleanly
		this.turntableGroup.updateMatrixWorld(true);
		this._box.makeEmpty();
		if (visual.solidMeshes.length > 0) {
			for (const sm of visual.solidMeshes) {
				this._meshBox.setFromObject(sm);
				if (!this._meshBox.isEmpty()) {
					this._box.union(this._meshBox);
				}
			}
		}
		if (this._box.isEmpty()) {
			this._box.setFromObject(visual.solidGroup);
		}

		if (!this._box.isEmpty()) {
			this._box.getSize(this._size);
			this._box.getCenter(this._center);

			// Center horizontally on turntable while keeping wheels/hover resting cleanly on y = 0
			this.vehicleOffsetGroup.position.set(-this._center.x, 0, -this._center.z);

			const horizSpan = Math.hypot(this._size.x, this._size.z) * 0.5;
			const overallRadius = Math.max(
				1.8,
				Math.hypot(this._size.x * 0.5, this._size.y * 0.5, this._size.z * 0.5)
			);
			this.baseRadius = overallRadius;
			this.targetCenterY = Math.max(0.7, this._center.y * 0.94);

			const pedestalRadius = Math.max(2.9, horizSpan * 1.18);
			this.pedestalGroup.scale.setScalar(pedestalRadius);
		} else {
			this.targetCenterY = 1.25;
			this.baseRadius = 3.2;
			this.pedestalGroup.scale.setScalar(3.6);
		}

		this.applyColorToScene();
		this.updateCameraTransform();
	}

	private applyColorToScene(): void {
		this.activeVisual?.setColor(this.currentColor);

		if (this.accentLight) {
			this.accentLight.color.copy(this.currentColor);
		}
		if (this.outerRingMat) {
			this.outerRingMat.color.copy(this.currentColor);
		}
		if (this.innerRingMat) {
			this.innerRingMat.color.copy(this.currentColor).lerp(new Color(0xffffff), 0.35);
		}
		if (this.gridDiscMat) {
			this.gridDiscMat.color.copy(this.currentColor).lerp(new Color(0x88e8ff), 0.45);
		}
		if (this.noneTrailMats.length === 3) {
			this.noneTrailMats[0].color.copy(this.currentColor).lerp(new Color(0xffffff), 0.25);
			this.noneTrailMats[1].color.copy(this.currentColor);
			this.noneTrailMats[2].color.copy(this.currentColor).lerp(new Color(0xffffff), 0.55);
		}
	}

	private syncSizeFromContainer(): void {
		if (!this.container || !this.renderer || !this.camera) return;
		const rect = this.container.getBoundingClientRect();
		const nextW = Math.max(120, Math.round(rect.width));
		const nextH = Math.max(100, Math.round(rect.height));
		if (nextW !== this.width || nextH !== this.height) {
			this.width = nextW;
			this.height = nextH;
			this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
			this.renderer.setSize(nextW, nextH, false);
			this.camera.aspect = nextW / nextH;
			this.camera.updateProjectionMatrix();
			this.updateCameraTransform();
		}
	}

	private updateCameraTransform(): void {
		if (!this.camera) return;
		const vFovRad = (this.camera.fov * Math.PI) / 180;
		const aspect = Math.max(0.4, this.camera.aspect);
		const hFovRad = 2 * Math.atan(Math.tan(vFovRad * 0.5) * aspect);
		const minHalfFov = Math.min(vFovRad * 0.5, hFovRad * 0.5);

		// Frame vehicle comfortably with breathing room for pedestal & glow
		const fitMultiplier = this.currentVehicleType === 'SPECTRUM' ? 1.30 : 1.18;
		const dist = (this.baseRadius * fitMultiplier) / Math.sin(minHalfFov);

		const camY = this.targetCenterY + Math.sin(this.pitch) * dist;
		const camZ = Math.cos(this.pitch) * dist;

		this.camera.position.set(0, camY, camZ);
		this.camera.lookAt(0, this.targetCenterY, 0);
	}

	private startLoop(): void {
		if (this.rafId !== null) return;
		this.lastFrameTime = performance.now();
		this.rafId = requestAnimationFrame(this.tick);
	}

	private stopLoop(): void {
		if (this.rafId !== null) {
			cancelAnimationFrame(this.rafId);
			this.rafId = null;
		}
	}

	private readonly tick = (now: number): void => {
		this.rafId = null;
		if (!this.container || !this.renderer || !this.scene || !this.camera) return;

		const rawDt = (now - this.lastFrameTime) * 0.001;
		this.lastFrameTime = now;
		const dt = Math.min(0.05, Math.max(0.001, rawDt));
		this.elapsed += dt;

		// Keep canvas dimensions in sync if layout changed before ResizeObserver fired
		this.syncSizeFromContainer();

		if (!this.isDragging) {
			if (Math.abs(this.yawVelocity) > 0.002) {
				this.yaw += this.yawVelocity * dt;
				this.yawVelocity *= Math.exp(-5.0 * dt);
			} else if (now >= this.autoSpinResumeAt) {
				this.yaw += AUTO_SPIN_SPEED * dt;
			}
		}

		this.turntableGroup.rotation.y = this.yaw;

		// Subtle breathing pulse on pedestal ring
		if (this.outerRingMat) {
			this.outerRingMat.opacity = 0.72 + 0.18 * Math.sin(this.elapsed * 2.6);
		}
		if (this.noneTrailGroup) {
			this.noneTrailGroup.position.y = Math.sin(this.elapsed * 2.2) * 0.08;
		}

		if (this.activeVisual) {
			this.activeVisual.update({
				dt,
				forwardDistDelta: 0.0,
				speed: 0.0,
				boosted: false,
				isIdle: true
			});
		}

		this.updateCameraTransform();
		this.renderer.render(this.scene, this.camera);

		this.rafId = requestAnimationFrame(this.tick);
	};

	private readonly onPointerDown = (e: PointerEvent): void => {
		if (!this.canvas || e.button !== 0) return;
		this.isDragging = true;
		this.activePointerId = e.pointerId;
		this.lastPointerX = e.clientX;
		this.lastPointerY = e.clientY;
		this.yawVelocity = 0;
		this.canvas.classList.add('is-dragging');
		try {
			this.canvas.setPointerCapture(e.pointerId);
		} catch {
			// Ignore capture errors
		}
	};

	private readonly onPointerMove = (e: PointerEvent): void => {
		if (!this.isDragging || e.pointerId !== this.activePointerId) return;
		const dx = e.clientX - this.lastPointerX;
		const dy = e.clientY - this.lastPointerY;
		this.lastPointerX = e.clientX;
		this.lastPointerY = e.clientY;

		const dYaw = dx * 0.011;
		this.yaw += dYaw;
		this.yawVelocity = dYaw * 48;
		this.pitch = Math.max(MIN_PITCH_RAD, Math.min(MAX_PITCH_RAD, this.pitch + dy * 0.006));
	};

	private readonly onPointerUp = (e: PointerEvent): void => {
		if (!this.isDragging || e.pointerId !== this.activePointerId) return;
		this.isDragging = false;
		this.activePointerId = null;
		this.autoSpinResumeAt = performance.now() + 900;
		this.canvas?.classList.remove('is-dragging');
		try {
			this.canvas?.releasePointerCapture(e.pointerId);
		} catch {
			// Ignore release errors
		}
	};
}
