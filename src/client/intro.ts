/***********************************************************************************
Description: Intro sequence for vector.rush using Three.js scene graph.
Featuring procedural drone camera dynamics and light cycle arrival at Center Power Tower.
***********************************************************************************/

import {
	AmbientLight,
	AnimationAction,
	AnimationMixer,
	BoxGeometry,
	CanvasTexture,
	Color,
	DirectionalLight,
	DoubleSide,
	Group,
	LoopOnce,
	Mesh,
	MeshBasicMaterial,
	MeshStandardMaterial,
	Object3D,
	PerspectiveCamera,
	PlaneGeometry,
	Quaternion,
	Scene,
	SRGBColorSpace,
	Vector3,
	WebGLRenderer
} from 'three';
import {
	cloneGltfScene,
	getGltf,
	loadSkybox
} from './assetLoader.js';
import { getAspect, isReflectionsEnabled, precompileScene, renderScene } from './renderer.js';
import {
	DRONE_STABILIZE_IDLE,
	DRONE_STABILIZE_ORBIT,
	PERSP_FAR,
	applyDroneStabilization
} from './cameras.js';
import { setSceneSkybox } from './farFog.js';
import { NeonCity, type GreeneryWakeSource, type PickupSpireObject } from './neonCity.js';
import { createPrototypeBike } from './prototypeBike.js';
import { createInterceptorCar } from './interceptorCar.js';
import { createHyperDrone } from './hyperDrone.js';
import { createHoloCycle } from './holoCycle.js';
import { createRoverTank } from './roverTank.js';
import { createSpectrumOrb } from './spectrumOrb.js';
import type { VehicleVisualInstance } from './vehicleVisual.js';

// Master origin offset shifting the entire intro diorama away from the Center Power Tower and 35m Second Tier.
// Must remain a multiple of GRID_SPACING (5.0) along X/Z so intro spires stay aligned to grid intersections.
export const INTRO_ORIGIN_OFFSET = new Vector3(0.0, 0.0, 30.0);

// Local vehicle offset inside `introGroup` so light cycle stops cleanly in front of the Billboard
const VEHICLE_INTRO_OFFSET_Z = 18.0;

// Final cinematic drone camera vantage point (world coordinates = local + INTRO_ORIGIN_OFFSET)
// Lower vantage point (Y=3.0) looking up at the billboard and Power Tower / Fusion Reactor with the cycle clearly in frame
const FINAL_DRONE_POS = new Vector3(0.0, 3.0, 40.0).add(INTRO_ORIGIN_OFFSET);
const FINAL_DRONE_TARGET = new Vector3(0.0, 11.0, 10.0).add(INTRO_ORIGIN_OFFSET);

// Multi-stage drone choreography timings (seconds)
const INTRO_CHASE_END_TIME = 9.0;    // glTF track pans down (3.6..6.0s) and follows vehicle until 9.0s
const INTRO_ORBIT_START_TIME = 12.0; // 3.0s smooth ascent from chase view to reactor orbit
const INTRO_ORBIT_END_TIME = 22.0;   // 10.0s full 360-degree circle around the Fusion Reactor
const INTRO_ORBIT_RADIUS = 58.0;
const INTRO_ORBIT_HEIGHT_OFFSET = 18.0;
const INTRO_ORBIT_LOOK_Y_OFFSET = -2.0;

// Local position inside `introGroup` for large vector.rush text marquee
const VECTOR_RUSH_SIGN_POS = new Vector3(0.0, 12.0, 19.0);

export class Intro {
	private scene: Scene;
	private camera: PerspectiveCamera;
	private neonCity: NeonCity;
	private ownsSceneAndCity: boolean;
	private introGroup: Group = new Group();
	private skyboxTexture: any = null;

	private vehicleScene: Group | Object3D | null = null;
	private vehicleRoot: Object3D | null = null;
	private vehicleContainer: Group = new Group();
	private currentVehicleType = 'PROTOTYPE';
	private currentVehicleColor: Color = new Color(0xff0000);
	private activeVisual: VehicleVisualInstance | null = null;
	private readonly _prevVehicleWorldPos = new Vector3();
	private readonly _currVehicleWorldPos = new Vector3();
	private readonly _currVehicleWorldQuat = new Quaternion();
	private readonly _vehicleDelta = new Vector3();
	private readonly _vehicleFwd = new Vector3();
	private readonly _introWake: [GreeneryWakeSource] = [{ x: 0, y: 0, z: 0, vx: 0, vz: 0 }];
	private hasPrevVehicleWorldPos = false;
	private droneCameraNode: Object3D | null = null;
	private mixerVehicle: AnimationMixer | null = null;
	private actionVehicle: AnimationAction | null = null;

	private signGroup: Group | null = null;
	private signMaterial: MeshBasicMaterial | null = null;
	private signTexture: CanvasTexture | null = null;

	private introSpireLeft: PickupSpireObject | null = null;
	private introSpireRight: PickupSpireObject | null = null;

	private readonly _gltfCamPos = new Vector3();
	private readonly _gltfCamQuat = new Quaternion();
	private readonly _ascendStartPos = new Vector3();
	private readonly _ascendStartQuat = new Quaternion();
	private readonly _orbitPos = new Vector3();
	private readonly _orbitLook = new Vector3();
	private readonly _orbitQuat = new Quaternion();
	private readonly _idlePos = new Vector3();
	private readonly _idleLook = new Vector3();
	private readonly _idleQuat = new Quaternion();
	private ascendStartCaptured = false;

	private elapsed = 0.0;
	private idleTime = 0.0;
	private droneStabilizeTime = 0.0;
	private readonly DURATION = 26.0;
	private idle = false;
	private disposed = false;

	constructor(sharedScene?: Scene, sharedNeonCity?: NeonCity) {
		if (sharedScene && sharedNeonCity) {
			this.scene = sharedScene;
			this.neonCity = sharedNeonCity;
			this.ownsSceneAndCity = false;
		} else {
			this.scene = new Scene();
			this.neonCity = new NeonCity();
			this.ownsSceneAndCity = true;
		}
		this.camera = new PerspectiveCamera(80.0, getAspect(), 1.0, PERSP_FAR);
	}

	public async init(
		preferredVehicle = 'PROTOTYPE',
		preferredColor?: Color | number | string
	): Promise<void> {
		this.neonCity.setCityPickupsVisible(false);

		if (this.ownsSceneAndCity) {
			const skybox = await loadSkybox('purple-nebula');
			this.skyboxTexture = skybox;
			setSceneSkybox(this.scene, skybox);
			this.scene.environment = isReflectionsEnabled() ? skybox : null;

			// Futuristic Neon City with arena floor, speedpads, elevated highways and 480m Power Tower
			this.neonCity.init(this.scene);
			this.neonCity.setReflections(isReflectionsEnabled());

			// Cinematic lighting
			const dirLight = new DirectionalLight(0xffffff, 1.2);
			dirLight.position.set(3.0, 2.0, 0.3).normalize();
			this.scene.add(dirLight);

			const ambLight = new AmbientLight(0xffffff, 0.5);
			this.scene.add(ambLight);
		}

		// Vehicle & Drone Camera: load animation tracks from introVehicle.gltf and attach chosen vehicle model
		const gltfVehicle = getGltf('assets/meshes/introVehicle.gltf?v=dronecam');
		const vehicleScene = cloneGltfScene('assets/meshes/introVehicle.gltf?v=dronecam');
		const placeholder = vehicleScene.getObjectByName('root')!;
		placeholder.add(this.vehicleContainer);

		// Shift vehicle animation by +5 along X (moved over to the right) and offset along Z
		vehicleScene.position.set(5.0, 0, VEHICLE_INTRO_OFFSET_Z);
		this.vehicleScene = vehicleScene;
		this.vehicleRoot = placeholder;
		this.droneCameraNode = vehicleScene.getObjectByName('droneCamera') ?? null;

		if (preferredColor !== undefined) {
			const col = preferredColor instanceof Color ? preferredColor : new Color(preferredColor);
			this.currentVehicleColor.copy(col);
		}
		this.currentVehicleType = (preferredVehicle || 'PROTOTYPE').toUpperCase();
		this.rebuildVehicle();

		this.introGroup.add(vehicleScene);

		if (gltfVehicle.animations && gltfVehicle.animations.length > 0) {
			this.mixerVehicle = new AnimationMixer(vehicleScene);
			this.actionVehicle = this.mixerVehicle.clipAction(gltfVehicle.animations[0]);
			this.actionVehicle.setLoop(LoopOnce, 1);
			this.actionVehicle.clampWhenFinished = true;
			this.actionVehicle.play();
			this.mixerVehicle.update(0.0);
		}

		// Large glowing vector.rush marquee in front of Center Power Tower and behind the parked cycle
		this.signGroup = this.createVectorRushSign();
		this.introGroup.add(this.signGroup);

		// Create the two tall power point pickups flanking the floating billboard using NeonCity's factory (centered on grid intersections)
		this.introSpireLeft = this.neonCity.createPickupSpire(-20.0, 20.0, 0.0);
		this.introSpireRight = this.neonCity.createPickupSpire(20.0, 20.0, 1.35);

		// Add spires directly to introGroup for unified visibility & lifecycle management
		this.introGroup.add(this.introSpireLeft.group, this.introSpireRight.group);

		// Position entire intro hierarchy relative to `INTRO_ORIGIN_OFFSET` beyond the 35m second tier
		this.introGroup.position.copy(INTRO_ORIGIN_OFFSET);
		this.scene.add(this.introGroup);
		this.introGroup.updateMatrixWorld(true);
		this.vehicleContainer.getWorldPosition(this._prevVehicleWorldPos);
		this.hasPrevVehicleWorldPos = true;

		// Initial drone camera at t = 0
		this.camera = new PerspectiveCamera(80.0, getAspect(), 1.0, PERSP_FAR);

		// Snap to initial drone camera orientation at t = 0 from introVehicle.gltf droneCamera track
		this.updateDroneCamera();

		this.elapsed = 0.0;
		this.idleTime = 0.0;
		this.droneStabilizeTime = 0.0;
		this.idle = false;
	}

	public setVehicleType(type: string, colorVal?: Color | number | string): void {
		if (colorVal !== undefined) {
			const col = colorVal instanceof Color ? colorVal : new Color(colorVal);
			this.currentVehicleColor.copy(col);
		}
		const vehType = (type || 'PROTOTYPE').toUpperCase();
		if (this.currentVehicleType === vehType && this.vehicleContainer.children.length > 0) {
			if (colorVal !== undefined) {
				this.setVehicleColor(this.currentVehicleColor);
			}
			return;
		}
		this.currentVehicleType = vehType;
		this.rebuildVehicle();
	}

	public setVehicleColor(colorVal: Color | number | string): void {
		const col = colorVal instanceof Color ? colorVal : new Color(colorVal);
		this.currentVehicleColor.copy(col);
		this.activeVisual?.setColor(col);
	}

	public getVehicleType(): string {
		return this.currentVehicleType;
	}

	private clearVehicleContainer(): void {
		if (this.activeVisual) {
			this.vehicleContainer.remove(this.activeVisual.solidGroup);
			this.activeVisual.dispose();
			this.activeVisual = null;
		}
		this.vehicleContainer.clear();
	}

	private rebuildVehicle(): void {
		this.clearVehicleContainer();
		if (!this.vehicleRoot) return;

		try {
			let visual: VehicleVisualInstance | null = null;
			if (this.currentVehicleType === 'INTERCEPTOR') {
				visual = createInterceptorCar(this.currentVehicleColor, 3);
			} else if (this.currentVehicleType === 'HYPERDRONE') {
				visual = createHyperDrone(this.currentVehicleColor, 3);
			} else if (this.currentVehicleType === 'HOLOCYCLE') {
				visual = createHoloCycle(this.currentVehicleColor, 3);
			} else if (this.currentVehicleType === 'SPECTRUM') {
				visual = createSpectrumOrb(this.currentVehicleColor, 3);
			} else if (this.currentVehicleType === 'ROVER') {
				visual = createRoverTank(this.currentVehicleColor, 3);
			} else {
				visual = createPrototypeBike(this.currentVehicleColor, 3);
			}
			if (visual) {
				visual.setMaterialize(1.0);
				this.activeVisual = visual;
				this.vehicleContainer.add(visual.solidGroup);
			}
		} catch (err) {
			console.warn('[Intro] Failed to build intro vehicle model:', err);
		}
	}

	/**
	 * Procedural 3D Cyberpunk Marquee Sign: "vector.rush"
	 * Positioned between the parked cycle (Z=58.40) and the Center Power Tower (Z=15.0).
	 */
	private createVectorRushSign(): Group {
		const group = new Group();
		group.position.copy(VECTOR_RUSH_SIGN_POS);

		// Align orientation angled slightly down toward the low-vantage drone camera
		group.rotation.set(-0.06, 0.0, 0.0);

		// 1. Procedural High-Resolution Vector.Rush Canvas (width reduced 3% while keeping 1:1 pixel aspect so text size is unchanged)
		const canvas = document.createElement('canvas');
		canvas.width = 1986;
		canvas.height = 512;
		const W = canvas.width;
		const H = canvas.height;
		const cx = W * 0.5;
		const marginX = 80;
		const rightX = W - marginX;
		const ctx = canvas.getContext('2d')!;

		ctx.clearRect(0, 0, W, H);

		// Subtle dark cyber backing gradient for high-contrast legibility against the radiant tower
		const grad = ctx.createRadialGradient(cx, 256, 120, cx, 256, cx - 64);
		grad.addColorStop(0.0, 'rgba(4, 9, 26, 0.82)');
		grad.addColorStop(0.65, 'rgba(2, 6, 18, 0.58)');
		grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
		ctx.fillStyle = grad;
		ctx.fillRect(0, 0, W, H);

		// CRT/Vector horizontal scanlines
		ctx.fillStyle = 'rgba(0, 240, 255, 0.025)';
		for (let y = 40; y < 480; y += 8) {
			ctx.fillRect(marginX, y, W - marginX * 2, 3);
		}

		// Cyberpunk framing laser rules & corner brackets
		ctx.save();
		ctx.strokeStyle = '#00f0ff';
		ctx.lineWidth = 4;
		ctx.shadowColor = '#00f0ff';
		ctx.shadowBlur = 16;

		// Top horizontal laser rails with center break
		ctx.beginPath();
		ctx.moveTo(marginX, 42);
		ctx.lineTo(cx - 264, 42);
		ctx.moveTo(cx + 264, 42);
		ctx.lineTo(rightX, 42);
		// Center diamond tick
		ctx.moveTo(cx, 30);
		ctx.lineTo(cx + 12, 42);
		ctx.lineTo(cx, 54);
		ctx.lineTo(cx - 12, 42);
		ctx.closePath();
		ctx.stroke();

		// Bottom horizontal laser rails
		ctx.beginPath();
		ctx.moveTo(marginX, 470);
		ctx.lineTo(cx - 264, 470);
		ctx.moveTo(cx + 264, 470);
		ctx.lineTo(rightX, 470);
		// Center diamond tick
		ctx.moveTo(cx, 458);
		ctx.lineTo(cx + 12, 470);
		ctx.lineTo(cx, 482);
		ctx.lineTo(cx - 12, 470);
		ctx.closePath();
		ctx.stroke();

		// Corner brackets [ ]
		const bSize = 48;
		// Top Left
		ctx.beginPath();
		ctx.moveTo(marginX, 42 + bSize);
		ctx.lineTo(marginX, 42);
		ctx.stroke();
		// Top Right
		ctx.beginPath();
		ctx.moveTo(rightX, 42 + bSize);
		ctx.lineTo(rightX, 42);
		ctx.stroke();
		// Bottom Left
		ctx.beginPath();
		ctx.moveTo(marginX, 470 - bSize);
		ctx.lineTo(marginX, 470);
		ctx.stroke();
		// Bottom Right
		ctx.beginPath();
		ctx.moveTo(rightX, 470 - bSize);
		ctx.lineTo(rightX, 470);
		ctx.stroke();

		// Corner glowing nodes
		ctx.fillStyle = '#00f0ff';
		ctx.fillRect(marginX - 4, 38, 8, 8);
		ctx.fillRect(rightX - 4, 38, 8, 8);
		ctx.fillRect(marginX - 4, 466, 8, 8);
		ctx.fillRect(rightX - 4, 466, 8, 8);
		ctx.restore();

		// Large "vector.rush" Title scaled up to boldly fill the billboard
		const textY = 242;
		ctx.save();
		ctx.font = '900 220px "Courier New", Courier, monospace';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';

		// Pass 1: Broad deep cyan bloom aura
		ctx.shadowColor = 'rgba(0, 230, 255, 0.75)';
		ctx.shadowBlur = 48;
		ctx.strokeStyle = '#00d5ff';
		ctx.lineWidth = 18;
		ctx.strokeText('vector.rush', cx, textY);

		// Pass 2: High-intensity electric cyan outline
		ctx.shadowColor = 'rgba(0, 255, 255, 0.95)';
		ctx.shadowBlur = 22;
		ctx.strokeStyle = '#00f0ff';
		ctx.lineWidth = 7;
		ctx.strokeText('vector.rush', cx, textY);

		// Pass 3: Laser white-hot core
		ctx.shadowColor = '#ffffff';
		ctx.shadowBlur = 8;
		ctx.fillStyle = '#ffffff';
		ctx.fillText('vector.rush', cx, textY);
		ctx.restore();

		// Tech Subtitle / Status Line
		ctx.save();
		ctx.font = '700 24px "Courier New", Courier, monospace';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillStyle = 'rgba(0, 240, 255, 0.88)';
		ctx.shadowColor = '#00f0ff';
		ctx.shadowBlur = 10;
		ctx.letterSpacing = '8px';
		ctx.fillText('// ARENA PROTOCOL // HIGH SPEED ENERGY CORE //', cx, 428);
		ctx.restore();

		// 2. Three.js Texture & Emissive Sign Plane
		this.signTexture = new CanvasTexture(canvas);
		this.signTexture.colorSpace = SRGBColorSpace;

		this.signMaterial = new MeshBasicMaterial({
			map: this.signTexture,
			transparent: true,
			side: DoubleSide,
			depthWrite: false,
			toneMapped: false
		});

		const signHeight = 9.0;
		const signWidth = signHeight * (W / H);
		const backplateWidth = signWidth + 0.4;
		const backplateHeight = signHeight + 0.4;
		const railHalfWidth = backplateWidth * 0.5;

		const signMesh = new Mesh(new PlaneGeometry(signWidth, signHeight), this.signMaterial);
		signMesh.position.set(0, 0, 0);
		group.add(signMesh);

		// 3. Dark Hologram Tinted Backplate Panel (slightly larger and offset back)
		const backplateMat = new MeshStandardMaterial({
			color: 0x020816,
			roughness: 0.15,
			metalness: 0.85,
			transparent: true,
			opacity: 0.72,
			side: DoubleSide
		});
		const backplate = new Mesh(new PlaneGeometry(backplateWidth, backplateHeight), backplateMat);
		backplate.position.set(0, 0, -0.06);
		group.add(backplate);

		// 4. Glowing Neon Edge Rails
		const railMat = new MeshBasicMaterial({
			color: new Color(0.15, 1.25, 1.6),
			toneMapped: false
		});
		// Top rail
		const topRail = new Mesh(new BoxGeometry(backplateWidth, 0.12, 0.12), railMat);
		topRail.position.set(0, 4.7, 0);
		group.add(topRail);
		// Bottom rail
		const bottomRail = new Mesh(new BoxGeometry(backplateWidth, 0.12, 0.12), railMat);
		bottomRail.position.set(0, -4.7, 0);
		group.add(bottomRail);
		// Left rail
		const leftRail = new Mesh(new BoxGeometry(0.12, backplateHeight, 0.12), railMat);
		leftRail.position.set(-railHalfWidth, 0, 0);
		group.add(leftRail);
		// Right rail
		const rightRail = new Mesh(new BoxGeometry(0.12, backplateHeight, 0.12), railMat);
		rightRail.position.set(railHalfWidth, 0, 0);
		group.add(rightRail);

		return group;
	}

	/**
	 * Reads the animated drone camera pose from the `droneCamera` node in `introVehicle.gltf`
	 * and smoothly transitions to the low-angle vantage point framing the billboard and cycle.
	 */
	private computeOrbitPose(theta: number, orbitY: number, orbitLookY: number, stabWeight = 1.0): void {
		this._orbitPos.set(
			Math.sin(theta) * INTRO_ORBIT_RADIUS,
			orbitY,
			Math.cos(theta) * INTRO_ORBIT_RADIUS
		);
		this._orbitLook.set(0.0, orbitLookY, 0.0);
		this.camera.up.set(0, 1, 0);
		if (stabWeight > 1e-4) {
			applyDroneStabilization(
				this._orbitPos,
				this._orbitLook,
				this.camera.up,
				this.droneStabilizeTime,
				DRONE_STABILIZE_ORBIT,
				stabWeight
			);
		}
		this.camera.position.copy(this._orbitPos);
		this.camera.lookAt(this._orbitLook);
		this._orbitQuat.copy(this.camera.quaternion);
	}

	private computeStabilizedIdlePose(): void {
		this._idlePos.copy(FINAL_DRONE_POS);
		this._idleLook.copy(FINAL_DRONE_TARGET);
		this.camera.up.set(0, 1, 0);
		applyDroneStabilization(
			this._idlePos,
			this._idleLook,
			this.camera.up,
			this.droneStabilizeTime,
			DRONE_STABILIZE_IDLE,
			1.0
		);
		this.camera.position.copy(this._idlePos);
		this.camera.lookAt(this._idleLook);
		this._idleQuat.copy(this.camera.quaternion);
	}

	private updateDroneCamera(): void {
		if (this.vehicleScene && this.droneCameraNode) {
			this.introGroup.updateMatrixWorld(true);
			this.droneCameraNode.getWorldPosition(this._gltfCamPos);
			this.droneCameraNode.getWorldQuaternion(this._gltfCamQuat);
		}

		const reactorCenterY = this.neonCity.getReactorCenterWorldY();
		const orbitY = reactorCenterY + INTRO_ORBIT_HEIGHT_OFFSET;
		const orbitLookY = reactorCenterY + INTRO_ORBIT_LOOK_Y_OFFSET;

		if (this.elapsed <= INTRO_CHASE_END_TIME) {
			this.camera.position.copy(this._gltfCamPos);
			this.camera.quaternion.copy(this._gltfCamQuat);
			this._ascendStartPos.copy(this._gltfCamPos);
			this._ascendStartQuat.copy(this._gltfCamQuat);
			this.ascendStartCaptured = true;
		} else if (this.elapsed <= INTRO_ORBIT_START_TIME) {
			if (!this.ascendStartCaptured) {
				this._ascendStartPos.copy(this._gltfCamPos);
				this._ascendStartQuat.copy(this._gltfCamQuat);
				this.ascendStartCaptured = true;
			}
			const u = Math.max(0.0, Math.min(1.0, (this.elapsed - INTRO_CHASE_END_TIME) / (INTRO_ORBIT_START_TIME - INTRO_CHASE_END_TIME)));
			const s = u * u * (3.0 - 2.0 * u);
			this.computeOrbitPose(0.0, orbitY, orbitLookY, 1.0);
			this.camera.position.lerpVectors(this._ascendStartPos, this._orbitPos, s);
			this.camera.quaternion.slerpQuaternions(this._ascendStartQuat, this._orbitQuat, s);
		} else if (this.elapsed <= INTRO_ORBIT_END_TIME) {
			const u = Math.max(0.0, Math.min(1.0, (this.elapsed - INTRO_ORBIT_START_TIME) / (INTRO_ORBIT_END_TIME - INTRO_ORBIT_START_TIME)));
			const theta = u * Math.PI * 2.0;
			this.computeOrbitPose(theta, orbitY, orbitLookY, 1.0);
		} else if (this.elapsed < this.DURATION) {
			const u = Math.max(0.0, Math.min(1.0, (this.elapsed - INTRO_ORBIT_END_TIME) / (this.DURATION - INTRO_ORBIT_END_TIME)));
			const s = u * u * (3.0 - 2.0 * u);
			this.computeOrbitPose(0.0, orbitY, orbitLookY, 1.0);
			this.computeStabilizedIdlePose();
			this.camera.position.lerpVectors(this._orbitPos, this._idlePos, s);
			this.camera.quaternion.slerpQuaternions(this._orbitQuat, this._idleQuat, s);
		} else {
			this.computeStabilizedIdlePose();
		}

		const aspect = getAspect();
		if (Math.abs(this.camera.aspect - aspect) > 1e-6) {
			this.camera.aspect = aspect;
			this.camera.updateProjectionMatrix();
		}
	}

	public update(dt: number): void {
		if (this.disposed) return;

		if (this.idle) {
			this.updateIdle(dt);
			return;
		}

		this.elapsed += dt;
		this.droneStabilizeTime += Math.max(0.0, dt);
		if (this.elapsed >= this.DURATION) {
			this.skipToIdle();
			return;
		}

		this.mixerVehicle?.update(dt);
		this.neonCity.update(dt, this.camera);
		this.introSpireLeft?.update(dt);
		this.introSpireRight?.update(dt);

		// Compute floor-synchronized forward travel distance for animated wheel spin
		let forwardDelta = 0.0;
		let introWakeCount = 0;
		if (this.vehicleRoot) {
			this.vehicleRoot.updateMatrixWorld(true);
			this.vehicleContainer.getWorldPosition(this._currVehicleWorldPos);
			if (this.hasPrevVehicleWorldPos) {
				this._vehicleDelta.subVectors(this._currVehicleWorldPos, this._prevVehicleWorldPos);
				this._vehicleDelta.y = 0.0;
				const planarDist = this._vehicleDelta.length();
				if (planarDist > 1e-5) {
					this.vehicleContainer.getWorldQuaternion(this._currVehicleWorldQuat);
					this._vehicleFwd.set(0, 0, 1).applyQuaternion(this._currVehicleWorldQuat);
					this._vehicleFwd.y = 0.0;
					const sign = this._vehicleDelta.dot(this._vehicleFwd) >= 0.0 ? 1.0 : -1.0;
					forwardDelta = sign * planarDist;
					if (dt > 1e-4) {
						const w = this._introWake[0];
						w.x = this._currVehicleWorldPos.x;
						w.y = this._currVehicleWorldPos.y;
						w.z = this._currVehicleWorldPos.z;
						w.vx = this._vehicleDelta.x / dt;
						w.vz = this._vehicleDelta.z / dt;
						introWakeCount = 1;
					}
				}
			}
			this._prevVehicleWorldPos.copy(this._currVehicleWorldPos);
			this.hasPrevVehicleWorldPos = true;
		}
		this.neonCity.updateGreeneryWake(dt, this._introWake, introWakeCount);

		if (this.activeVisual) {
			const approxSpeed = dt > 1e-4 ? Math.abs(forwardDelta) / dt : 0.0;
			this.activeVisual.update({
				dt,
				forwardDistDelta: forwardDelta,
				speed: this.currentVehicleType === 'SPECTRUM' ? 20.0 : approxSpeed,
				boosted: approxSpeed > 32.0,
				isIdle: false
			});
		}

		// Subtle atmospheric hover for the vector.rush marquee
		if (this.signGroup) {
			this.signGroup.position.y = VECTOR_RUSH_SIGN_POS.y + Math.sin(this.elapsed * 1.5) * 0.12;
		}

		this.updateDroneCamera();
	}

	public skipToIdle(): void {
		if (this.disposed) return;
		this.idle = true;
		this.elapsed = this.DURATION;

		// Fast-forward vehicle glTF mixer to its end frame (reset first so already-finished LoopOnce actions don't rewind to t=0)
		if (this.mixerVehicle) {
			if (this.actionVehicle) {
				this.actionVehicle.reset();
				this.actionVehicle.play();
				this.mixerVehicle.setTime(this.actionVehicle.getClip().duration);
			} else {
				this.mixerVehicle.setTime(this.DURATION);
			}
		}

		// Explicitly snap camera to stabilized final framing from low vantage point
		this.computeStabilizedIdlePose();
		const aspect = getAspect();
		if (Math.abs(this.camera.aspect - aspect) > 1e-6) {
			this.camera.aspect = aspect;
			this.camera.updateProjectionMatrix();
		}
	}

	public updateIdle(dt: number): void {
		if (this.disposed) return;
		this.idleTime += dt;
		this.droneStabilizeTime += Math.max(0.0, dt);

		// Keep environmental city effects (circuit ring floor ripple, power tower, speedpads, pickup spires) alive
		this.neonCity.update(dt, this.camera);
		this.neonCity.updateGreeneryWake(dt, this._introWake, 0);
		this.introSpireLeft?.update(dt);
		this.introSpireRight?.update(dt);

		if (this.activeVisual) {
			this.activeVisual.update({
				dt,
				forwardDistDelta: 0.0,
				speed: 0.0,
				boosted: false,
				isIdle: true
			});
		}

		// Subtle hover and cyber neon pulsing for vector.rush marquee in idle framing
		if (this.signGroup) {
			this.signGroup.position.y = VECTOR_RUSH_SIGN_POS.y + Math.sin(this.idleTime * 1.5) * 0.12;
		}
		if (this.signMaterial) {
			this.signMaterial.opacity = 0.94 + 0.06 * Math.sin(this.idleTime * 3.5);
		}

		// Unified cinema-drone hover stabilization in idle state
		this.computeStabilizedIdlePose();
		const aspect = getAspect();
		if (Math.abs(this.camera.aspect - aspect) > 1e-6) {
			this.camera.aspect = aspect;
			this.camera.updateProjectionMatrix();
		}
	}

	public render(_renderer?: WebGLRenderer): void {
		if (this.disposed) return;
		renderScene(this.scene, this.camera);
	}

	public async precompile(): Promise<void> {
		if (this.disposed) return;
		await precompileScene(this.scene, this.camera);
	}

	public handleResize(aspect: number): void {
		if (Math.abs(this.camera.aspect - aspect) > 1e-6) {
			this.camera.aspect = aspect;
			this.camera.updateProjectionMatrix();
		}
	}

	public isIdle(): boolean {
		return this.idle;
	}

	public getCamera(): PerspectiveCamera {
		return this.camera;
	}

	public setReflections(enabled: boolean): void {
		if (this.scene) {
			this.scene.environment = enabled && this.skyboxTexture ? this.skyboxTexture : null;
		}
		this.neonCity.setReflections(enabled);
	}

	public getScene(): Scene {
		return this.scene;
	}

	public dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.clearVehicleContainer();
		this.mixerVehicle?.stopAllAction();
		if (this.signTexture) {
			this.signTexture.dispose();
			this.signTexture = null;
		}
		// Detach & dispose the intro spires from introGroup before traversing
		this.introSpireLeft?.dispose();
		this.introSpireRight?.dispose();
		this.introSpireLeft = null;
		this.introSpireRight = null;

		this.introGroup.traverse((child) => {
			if (child instanceof Mesh) {
				child.geometry?.dispose();
				if (Array.isArray(child.material)) {
					child.material.forEach((m) => m.dispose());
				} else {
					child.material?.dispose();
				}
			}
		});
		this.scene.remove(this.introGroup);
		this.introGroup.clear();
		this.signGroup = null;
		this.vehicleScene = null;
		this.vehicleRoot = null;
		this.droneCameraNode = null;

		if (this.ownsSceneAndCity) {
			this.neonCity.dispose();
			this.scene.clear();
		}
	}
}
