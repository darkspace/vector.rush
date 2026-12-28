/***********************************************************************************
Description: "HyperDrone" Anti-Grav Hover Racer glTF visual wrapper with
4-thruster speed/turn/strafe articulation and volumetric GLSL plasma jet plumes.
Shared by Vehicle and Intro via VehicleVisualInstance.
***********************************************************************************/

import {
	AdditiveBlending,
	Color,
	DoubleSide,
	Group,
	Mesh,
	MeshBasicMaterial,
	MeshStandardMaterial,
	Object3D,
	ShaderMaterial
} from 'three';
import { cloneGltfScene } from './assetLoader.js';
import { createRearLightHorizontalBloom } from './rearLightBloom.js';
import type { VehicleVisualInstance, VehicleVisualUpdateParams } from './vehicleVisual.js';

export const HYPERDRONE_GLTF_PATH = 'assets/meshes/hyperdrone.gltf?v=drone_v5';

const DEFAULT_SPEEDPAD_SPEED = 40.0; // Standard speedpad-boosted speed (20 m/s * 2.0)
const VERTICAL_DOWN_PITCH = -Math.PI * 0.5; // -90 deg: nozzle points directly straight down
const VERTICAL_HOVER_LIFT = 0.58; // Anti-grav VTOL lift so vertical downward nozzles clear the floor cleanly

const PLUME_VERTEX_SHADER = `
precision highp float;
varying vec3 vLocalPos;
varying vec3 vNormalView;
varying vec3 vViewPos;

void main() {
	vLocalPos = position;
	vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
	vViewPos = -mvPos.xyz;
	vNormalView = normalize(normalMatrix * normal);
	gl_Position = projectionMatrix * mvPos;
}
`;

const PLUME_FRAGMENT_SHADER = `
precision highp float;
uniform float uTime;
uniform float uIntensity;
uniform float uPlumeLen;
uniform float uIsCore;
uniform float uPhase;

varying vec3 vLocalPos;
varying vec3 vNormalView;
varying vec3 vViewPos;

void main() {
	// Plume extends from z = 0 (nozzle mouth) to z = -uPlumeLen (exhaust tip)
	float along = clamp(-vLocalPos.z / max(0.05, uPlumeLen), 0.0, 1.0);

	vec3 N = length(vNormalView) > 1e-4 ? normalize(vNormalView) : vec3(0.0, 0.0, 1.0);
	vec3 V = length(vViewPos) > 1e-4 ? normalize(vViewPos) : vec3(0.0, 0.0, 1.0);
	float ndotv = abs(dot(N, V));

	// Soft outer rim feathering only — keeps vivid plasma brightness from chase, side, and 3/4 angles
	float edgeSoft = smoothstep(0.0, 0.36, ndotv);

	// Smooth nozzle mouth ramp-in and fiery tapered tail dissipation
	float mouthIn = smoothstep(0.0, 0.04, along);
	float tipOut = pow(1.0 - along, uIsCore > 0.5 ? 1.05 : 1.25);

	// Animated supersonic plasma waves & Mach-diamond shock nodes
	float wave1 = 0.85 + 0.15 * sin(along * 20.0 - uTime * 38.0 + uPhase);
	float wave2 = 0.88 + 0.12 * sin(along * 40.0 - uTime * 64.0 + uPhase * 1.7);
	float machDiamond = 0.88 + 0.30 * pow(max(0.0, sin(along * 15.708 - 0.35)), 3.0) * (1.0 - along * 0.4);

	// Electric white-cyan core -> glowing sapphire blue -> vivid blue-violet plasma tail (matching blueprint)
	vec3 coreColor = mix(vec3(0.96, 0.99, 1.0), vec3(0.28, 0.82, 1.0), smoothstep(0.0, 0.78, along));
	vec3 outerColor = mix(vec3(0.16, 0.54, 1.0), vec3(0.56, 0.22, 1.0), smoothstep(0.10, 0.90, along));
	vec3 col = mix(outerColor, coreColor, uIsCore);

	// NOTE: AdditiveBlending uses SRC_ALPHA * RGB + ONE * DST, so never pre-multiply RGB by alpha!
	float alpha = clamp(edgeSoft * mouthIn * tipOut * wave1 * wave2 * machDiamond * uIntensity, 0.0, 1.0);
	float gain = uIsCore > 0.5 ? 2.4 : 1.75;

	if (alpha < 0.01) discard;
	gl_FragColor = vec4(col * gain, alpha);
}
`;

interface ThrusterRig {
	name: string;
	isFront: boolean;
	/** +1 for Left (+X), -1 for Right (-X) */
	sideSign: number;
	phase: number;
	plumeLen: number;
	solidNode: Object3D | null;
	wireNode: Object3D | null;
	plumeNode: Object3D | null;
	plumeMaterials: ShaderMaterial[];
	// Smoothed live gimbal state
	pitch: number;
	yaw: number;
	roll: number;
	plumeScaleZ: number;
	plumeScaleR: number;
	plumeIntensity: number;
}

function createPlumeShaderMaterial(isCore: boolean, plumeLen: number, phase: number): ShaderMaterial {
	return new ShaderMaterial({
		vertexShader: PLUME_VERTEX_SHADER,
		fragmentShader: PLUME_FRAGMENT_SHADER,
		uniforms: {
			uTime: { value: 0.0 },
			uIntensity: { value: 0.8 },
			uPlumeLen: { value: plumeLen },
			uIsCore: { value: isCore ? 1.0 : 0.0 },
			uPhase: { value: phase }
		},
		transparent: true,
		blending: AdditiveBlending,
		depthWrite: false,
		side: DoubleSide,
		toneMapped: false
	});
}

function isPlumeDescendant(obj: Object3D): boolean {
	let cur: Object3D | null = obj;
	while (cur) {
		if (cur.name && cur.name.includes('Drone_Plume')) return true;
		cur = cur.parent;
	}
	return false;
}

export function createHyperDrone(
	initialColor: Color,
	renderOrder = 0
): VehicleVisualInstance | null {
	let solidGroup: Group;
	let wireGroup: Group;

	try {
		solidGroup = cloneGltfScene(HYPERDRONE_GLTF_PATH);
		wireGroup = cloneGltfScene(HYPERDRONE_GLTF_PATH);
	} catch (err) {
		console.warn('HyperDrone model not preloaded yet during vehicle visual creation:', err);
		return null;
	}

	const solidMeshes: Mesh[] = [];
	const wireMeshes: Mesh[] = [];
	const neonMats: MeshStandardMaterial[] = [];
	const nozzleGlowMats: MeshStandardMaterial[] = [];
	const tailLightMats: MeshStandardMaterial[] = [];
	const brakeLightMats: MeshStandardMaterial[] = [];
	const allPlumeMaterials: ShaderMaterial[] = [];
	const plumeMeshes: Mesh[] = [];
	const currentColor = initialColor.clone();

	// Configure thruster rig lookup metadata
	const rigSpecs: Array<{
		name: string;
		plumeName: string;
		isFront: boolean;
		sideSign: number;
		phase: number;
		plumeLen: number;
	}> = [
		{ name: 'Drone_ThrusterFL', plumeName: 'Drone_PlumeFL', isFront: true,  sideSign:  1.0, phase: 0.0, plumeLen: 1.38 },
		{ name: 'Drone_ThrusterFR', plumeName: 'Drone_PlumeFR', isFront: true,  sideSign: -1.0, phase: 1.6, plumeLen: 1.38 },
		{ name: 'Drone_ThrusterRL', plumeName: 'Drone_PlumeRL', isFront: false, sideSign:  1.0, phase: 3.1, plumeLen: 1.75 },
		{ name: 'Drone_ThrusterRR', plumeName: 'Drone_PlumeRR', isFront: false, sideSign: -1.0, phase: 4.7, plumeLen: 1.75 }
	];

	const solidChassis: Object3D | null = solidGroup.getObjectByName('HyperDrone_Chassis') ?? null;
	const wireChassis: Object3D | null = wireGroup.getObjectByName('HyperDrone_Chassis') ?? null;

	const thrusters: ThrusterRig[] = rigSpecs.map((spec) => ({
		name: spec.name,
		isFront: spec.isFront,
		sideSign: spec.sideSign,
		phase: spec.phase,
		plumeLen: spec.plumeLen,
		solidNode: solidGroup.getObjectByName(spec.name) ?? null,
		wireNode: wireGroup.getObjectByName(spec.name) ?? null,
		plumeNode: solidGroup.getObjectByName(spec.plumeName) ?? null,
		plumeMaterials: [],
		pitch: VERTICAL_DOWN_PITCH,
		yaw: 0.0,
		roll: 0.0,
		plumeScaleZ: spec.isFront ? 0.32 : 0.52,
		plumeScaleR: 1.25,
		plumeIntensity: 0.85
	}));

	const findRigForPlume = (obj: Object3D): ThrusterRig | null => {
		let cur: Object3D | null = obj;
		while (cur) {
			for (const rig of thrusters) {
				if (cur === rig.plumeNode) return rig;
			}
			cur = cur.parent;
		}
		return null;
	};

	const styleDroneMat = (m: any, ownerRig: ThrusterRig | null) => {
		const matName: string = m?.name || '';
		if (matName === 'Mat_DronePlumeCore' || matName === 'Mat_DronePlumeOuter') {
			const isCore = matName === 'Mat_DronePlumeCore';
			const baseLen = ownerRig ? ownerRig.plumeLen : 1.6;
			const plumeLen = isCore ? baseLen * 0.66 : baseLen;
			const phase = ownerRig ? ownerRig.phase : 0.0;
			const shaderMat = createPlumeShaderMaterial(isCore, plumeLen, phase);
			allPlumeMaterials.push(shaderMat);
			if (ownerRig) {
				ownerRig.plumeMaterials.push(shaderMat);
			}
			return shaderMat;
		}

		const cloned = m.clone();
		cloned.side = DoubleSide;
		if (cloned.isMeshStandardMaterial) {
			const stdMat = cloned as MeshStandardMaterial;
			if (matName === 'Mat_DroneNeon') {
				stdMat.userData.isDroneNeon = true;
				stdMat.color.copy(currentColor);
				stdMat.emissive.copy(currentColor);
				stdMat.emissiveIntensity = 1.48;
				stdMat.roughness = 0.18;
				stdMat.metalness = 0.04;
				neonMats.push(stdMat);
			} else if (matName === 'Mat_DroneHeadlight') {
				stdMat.color.setRGB(0.95, 0.99, 1.0);
				stdMat.emissive.setRGB(0.75, 0.96, 1.0);
				stdMat.emissiveIntensity = 5.5;
				stdMat.toneMapped = false;
			} else if (matName === 'Mat_DroneTailLight') {
				stdMat.color.setRGB(0.95, 0.01, 0.03);
				stdMat.emissive.setRGB(1.0, 0.004, 0.018);
				stdMat.emissiveIntensity = 3.5;
				stdMat.roughness = 0.16;
				stdMat.metalness = 0.05;
				stdMat.toneMapped = false;
				tailLightMats.push(stdMat);
			} else if (matName === 'Mat_DroneBrakeLight') {
				stdMat.color.setRGB(0.24, 0.008, 0.014);
				stdMat.emissive.setRGB(1.0, 0.005, 0.016);
				stdMat.emissiveIntensity = 0.12;
				stdMat.roughness = 0.15;
				stdMat.metalness = 0.18;
				stdMat.toneMapped = false;
				brakeLightMats.push(stdMat);
			} else if (matName === 'Mat_DroneNozzleGlow') {
				stdMat.color.setRGB(0.80, 0.95, 1.0);
				stdMat.emissive.setRGB(0.32, 0.62, 1.0);
				stdMat.emissiveIntensity = 4.6;
				stdMat.toneMapped = false;
				nozzleGlowMats.push(stdMat);
			} else if (matName === 'Mat_DroneShell') {
				stdMat.color.setRGB(0.94, 0.96, 0.99);
				stdMat.metalness = 0.26;
				stdMat.roughness = 0.24;
				stdMat.emissive.setRGB(0.28, 0.30, 0.34);
				stdMat.emissiveIntensity = 0.36;
			} else if (matName === 'Mat_DroneShellSec') {
				stdMat.color.setRGB(0.36, 0.40, 0.46);
				stdMat.metalness = 0.65;
				stdMat.roughness = 0.34;
				stdMat.emissive.setRGB(0.08, 0.09, 0.11);
				stdMat.emissiveIntensity = 0.28;
			} else if (matName === 'Mat_DroneDarkFrame') {
				stdMat.color.setRGB(0.09, 0.105, 0.135);
				stdMat.metalness = 0.52;
				stdMat.roughness = 0.44;
				stdMat.emissive.setRGB(0.03, 0.036, 0.048);
				stdMat.emissiveIntensity = 0.24;
			} else if (matName === 'Mat_DroneMetal') {
				stdMat.color.setRGB(0.64, 0.69, 0.77);
				stdMat.metalness = 0.88;
				stdMat.roughness = 0.20;
				stdMat.emissive.setRGB(0.14, 0.16, 0.20);
				stdMat.emissiveIntensity = 0.26;
			} else if (matName === 'Mat_DroneCanopy') {
				stdMat.color.setRGB(0.13, 0.23, 0.34);
				stdMat.metalness = 0.82;
				stdMat.roughness = 0.08;
				stdMat.emissive.setRGB(0.08, 0.22, 0.36);
				stdMat.emissiveIntensity = 0.38;
			}
		}
		return cloned;
	};

	solidGroup.traverse((child) => {
		if (child instanceof Mesh) {
			const isPlume = isPlumeDescendant(child);
			const ownerRig = isPlume ? findRigForPlume(child) : null;
			child.geometry = child.geometry.clone();
			child.geometry.setDrawRange(0, Infinity);
			if (isPlume) {
				child.renderOrder = Math.max(5, renderOrder + 2);
			} else if (renderOrder !== 0) {
				child.renderOrder = renderOrder;
			}
			if (child.material) {
				if (Array.isArray(child.material)) {
					child.material = child.material.map((m) => styleDroneMat(m, ownerRig));
				} else {
					child.material = styleDroneMat(child.material, ownerRig);
				}
			}
			if (isPlume) {
				child.frustumCulled = false;
				plumeMeshes.push(child);
			} else {
				solidMeshes.push(child);
			}
		}
	});

	const wireMat = new MeshBasicMaterial({
		color: new Color(0.1, 1.1, 1.4),
		wireframe: true,
		transparent: true,
		opacity: 0.95,
		side: DoubleSide
	});
	wireGroup.traverse((child) => {
		if (child instanceof Mesh) {
			if (isPlumeDescendant(child)) {
				// Hide plasma plumes in holographic wireframe pass
				child.visible = false;
				return;
			}
			child.geometry = child.geometry.clone();
			child.material = wireMat;
			wireMeshes.push(child);
		}
	});

	const totalIndices = solidMeshes.reduce(
		(sum, m) => sum + (m.geometry.index ? m.geometry.index.count : 0),
		0
	);

	// Smoothed dynamic kinematics state
	let elapsedTime = 0.0;
	let chassisHoverY = VERTICAL_HOVER_LIFT;
	let chassisPitch = 0.0;
	let chassisRoll = 0.0;
	let smoothTurn = 0.0;
	let smoothStrafe = 0.0;
	let brakeSmooth = 0.0;
	let isMaterializingActive = false;

	const setPlumesVisible = (vis: boolean): void => {
		for (const rig of thrusters) {
			if (rig.plumeNode) {
				rig.plumeNode.visible = vis;
			}
		}
	};

	const rearLightBloom = createRearLightHorizontalBloom(
		[
			// Twin always-on red rear shoulder projector tail lights
			{ pos: [-0.68, 1.50, -3.82], width: 2.10, height: 0.36, kind: 'tail' },
			{ pos: [ 0.68, 1.50, -3.82], width: 2.10, height: 0.36, kind: 'tail' },
			// High-mount arched center aero brake lightbar + outer shoulder brake pods
			{ pos: [ 0.00, 1.94, -4.13], width: 3.60, height: 0.50, kind: 'brake' },
			{ pos: [-0.94, 1.57, -3.60], width: 2.50, height: 0.38, kind: 'brake' },
			{ pos: [ 0.94, 1.57, -3.60], width: 2.50, height: 0.38, kind: 'brake' }
		],
		renderOrder
	);
	(solidChassis ?? solidGroup).add(rearLightBloom.mesh);

	const showFullSolid = (): void => {
		isMaterializingActive = false;
		for (const sm of solidMeshes) {
			sm.geometry.setDrawRange(0, sm.geometry.index ? sm.geometry.index.count : Infinity);
		}
		for (const wm of wireMeshes) {
			wm.geometry.setDrawRange(0, 0);
			wm.visible = false;
		}
		setPlumesVisible(true);
		rearLightBloom.setState(brakeSmooth, 1.0);
	};

	const applyCurrentPose = (): void => {
		if (solidChassis) {
			solidChassis.position.y = chassisHoverY;
			solidChassis.rotation.set(chassisPitch, 0.0, chassisRoll, 'YXZ');
		}
		if (wireChassis) {
			wireChassis.position.y = chassisHoverY;
			wireChassis.rotation.set(chassisPitch, 0.0, chassisRoll, 'YXZ');
		}
		for (const rig of thrusters) {
			if (rig.solidNode) {
				rig.solidNode.rotation.set(rig.pitch, rig.yaw, rig.roll, 'YXZ');
			}
			if (rig.wireNode) {
				rig.wireNode.rotation.set(rig.pitch, rig.yaw, rig.roll, 'YXZ');
			}
			if (rig.plumeNode) {
				rig.plumeNode.scale.set(rig.plumeScaleR, rig.plumeScaleR, rig.plumeScaleZ);
			}
			for (const pmat of rig.plumeMaterials) {
				pmat.uniforms.uTime.value = elapsedTime;
				pmat.uniforms.uIntensity.value = rig.plumeIntensity;
			}
		}
	};

	applyCurrentPose();

	return {
		solidGroup,
		wireGroup,
		solidMeshes,
		setColor(color: Color): void {
			currentColor.copy(color);
			for (const mat of neonMats) {
				mat.color.copy(color);
				mat.emissive.copy(color);
				mat.emissiveIntensity = 1.48;
			}
		},
		setMaterialize(fraction: number): void {
			const clamped = Math.max(0.0, Math.min(1.0, fraction));
			if (clamped >= 0.9999) {
				showFullSolid();
				return;
			}
			rearLightBloom.setState(brakeSmooth, Math.max(0.0, (clamped - 0.85) / 0.15));
			isMaterializingActive = true;
			setPlumesVisible(false);
			if (totalIndices === 0 || solidMeshes.length === 0) return;

			const globalFill = Math.floor((clamped * totalIndices) / 3) * 3;
			let processed = 0;

			for (let i = 0; i < solidMeshes.length; i++) {
				const sm = solidMeshes[i];
				const wm = wireMeshes[i];
				if (!sm.geometry.index || (wm && !wm.geometry.index)) continue;

				const count = sm.geometry.index.count;
				const meshStart = processed;
				const meshEnd = processed + count;

				if (globalFill <= meshStart) {
					sm.geometry.setDrawRange(0, 0);
					if (wm) wm.geometry.setDrawRange(0, count);
				} else if (globalFill >= meshEnd) {
					sm.geometry.setDrawRange(0, count);
					if (wm) wm.geometry.setDrawRange(0, 0);
				} else {
					const fillInMesh = globalFill - meshStart;
					sm.geometry.setDrawRange(0, fillInMesh);
					if (wm) wm.geometry.setDrawRange(fillInMesh, count - fillInMesh);
				}

				if (wm) wm.visible = true;
				processed += count;
			}
		},
		update(params: VehicleVisualUpdateParams): void {
			const dt = Math.min(0.1, Math.max(0.0, params.dt));
			elapsedTime += dt;

			const isIdle = Boolean(params.isIdle);
			const isRewinding = Boolean(params.isRewinding) || params.forwardDistDelta < -1e-4;
			const isAirBorn = Boolean(params.isAirBorn);
			const boosted = Boolean(params.boosted);
			const speed = Math.max(0.0, params.speed || 0.0);

			// Exact linear speed interpolation:
			//   0.0 at 0 speed (thrusters point directly straight down: -90 deg)
			//   1.0 at speedpad boosted speed (thrusters point horizontally straight back: 0 deg)
			//   linearly interpolated in between!
			const refMaxSpeed = Math.max(1.0, params.maxBoostedSpeed ?? DEFAULT_SPEEDPAD_SPEED);
			const speedFrac = isIdle
				? 0.0
				: boosted
					? 1.0
					: Math.max(0.0, Math.min(1.0, speed / refMaxSpeed));
			const verticalFrac = 1.0 - speedFrac;
			const baseSpeedPitch = VERTICAL_DOWN_PITCH * verticalFrac;

			// Smooth incoming turn (+1 left, -1 right) & strafe (+1 left, -1 right) impulses
			const rawTurn = Math.max(-1.0, Math.min(1.0, params.turnImpulse ?? 0.0));
			const rawStrafe = Math.max(-1.0, Math.min(1.0, params.strafeImpulse ?? 0.0));
			const signalLerp = 1.0 - Math.exp(-dt * 18.0);
			smoothTurn += (rawTurn - smoothTurn) * signalLerp;
			smoothStrafe += (rawStrafe - smoothStrafe) * signalLerp;

			// 1. Chassis anti-grav VTOL hover altitude, acceleration dive pitch, and pronounced turn/strafe bank roll
			// Rises smoothly when thrusters point downward at low/zero speed so nozzles stay cleanly above ground,
			// and tucks into sleek low-slung ground-effect crouch at speedpad boost!
			const hoverAmp = isIdle ? 0.075 : 0.045 * (0.45 + 0.55 * verticalFrac);
			const hoverFreq = isIdle ? 2.4 : 4.2;
			const targetHoverY =
				VERTICAL_HOVER_LIFT * verticalFrac +
				Math.sin(elapsedTime * hoverFreq) * hoverAmp;

			// In Three.js (+Z front, +Y up, +X left):
			// +pitch tilts nose (+Z) down; -roll tilts top (+Y) toward left (+X)
			let targetChassisPitch = speedFrac * 0.075 + (boosted ? 0.035 : 0.0);
			if (isAirBorn) {
				targetChassisPitch = -0.16;
			} else if (isRewinding) {
				targetChassisPitch = -0.12;
			} else if (isIdle) {
				targetChassisPitch = Math.sin(elapsedTime * 1.7) * 0.022;
			}
			const targetChassisRoll =
				-smoothTurn * 0.32 +
				smoothStrafe * 0.38 +
				(isIdle ? Math.sin(elapsedTime * 1.3 + 0.8) * 0.02 : 0.0);

			const bodyLerp = 1.0 - Math.exp(-dt * 11.5);
			chassisHoverY += (targetHoverY - chassisHoverY) * bodyLerp;
			chassisPitch += (targetChassisPitch - chassisPitch) * bodyLerp;
			chassisRoll += (targetChassisRoll - chassisRoll) * bodyLerp;

			// 2. Pronounced articulation across all 4 independent gimbal thruster pods
			const servoLerp = 1.0 - Math.exp(-dt * 14.5);
			const plumeLerp = 1.0 - Math.exp(-dt * 16.0);

			for (const rig of thrusters) {
				// Base pitch: linear from -90 deg (straight down at 0 speed) to 0 deg (horizontal straight back at speedpad boost)
				let targetPitch = baseSpeedPitch;

				if (isRewinding) {
					// Swing forward past vertical (-112 deg) for unmistakable retro-braking reverse thrust!
					targetPitch = -1.95;
				} else if (isAirBorn) {
					targetPitch -= rig.isFront ? 0.36 : 0.22;
				}

				// Subtle hover micro-stabilization breathing while stationary
				if (isIdle) {
					targetPitch += Math.sin(elapsedTime * 2.8 + rig.phase) * 0.025;
				}

				// Pronounced turn differential pitch: outside pods pitch strongly downward to bank/lift, inside pods sweep up
				// On Left turn (smoothTurn > 0): Right pods (sideSign = -1) pitch down, Left pods (sideSign = +1) sweep up
				targetPitch += rig.sideSign * smoothTurn * 0.48;

				// Pronounced strafe differential pitch: raised-side braking pods pitch down to arrest the lateral hop
				targetPitch -= rig.sideSign * smoothStrafe * 0.44;

				// Clamp gimbal pitch within safe mechanical range
				targetPitch = Math.max(-2.05, Math.min(0.45, targetPitch));

				// Pronounced yaw thrust-vectoring (+yaw swings rear nozzle toward Right -X, pushing that end Left +X):
				// - Turns: Rear pods kick strongly outward (+0.72 * turn) & Front pods counter-vector (-0.50 * turn)
				// - Strafes: ALL 4 pods swivel in parallel (-0.82 * strafe) matching the counter-bank to arrest lateral motion
				const turnYaw = (rig.isFront ? -0.50 : 0.72) * smoothTurn;
				const strafeYaw = -0.82 * smoothStrafe;
				let targetYaw = turnYaw + strafeYaw;
				if (isIdle) {
					targetYaw += Math.cos(elapsedTime * 2.1 + rig.phase) * 0.025;
				}
				targetYaw = Math.max(-0.92, Math.min(0.92, targetYaw));

				// Roll cant: cleanly vertical at 0 speed, muscular slight inward-top cant at speed, pronounced roll tilt on turns/strafes
				const baseRoll = rig.sideSign * (rig.isFront ? 0.10 : 0.05) * speedFrac;
				const targetRoll = baseRoll + smoothStrafe * 0.34 - smoothTurn * 0.22;

				rig.pitch += (targetPitch - rig.pitch) * servoLerp;
				rig.yaw += (targetYaw - rig.yaw) * servoLerp;
				rig.roll += (targetRoll - rig.roll) * servoLerp;

				// Dynamic plasma jet plume length & intensity per thruster pod!
				// Compact glowing VTOL downwash at 0 speed (kisses just above floor cleanly),
				// stretching dramatically into huge horizontal afterburners as pods swing back toward speedpad boost!
				const lateralSurge = Math.max(0.0, -rig.sideSign * smoothTurn * 0.85 + rig.sideSign * smoothStrafe * 1.10);
				const vtolBaseLen = rig.isFront ? 0.30 : 0.52;
				const boostBaseLen = rig.isFront ? 1.85 : 2.35;
				const speedBaseLen = vtolBaseLen + (boostBaseLen - vtolBaseLen) * speedFrac;
				const extraLen = (isAirBorn ? 0.45 : 0.0) + (isRewinding ? 0.35 : 0.0);
				const flicker = 1.0 + 0.08 * Math.sin(elapsedTime * 44.0 + rig.phase * 2.3);
				const targetPlumeZ = Math.max(0.24, (speedBaseLen + extraLen + lateralSurge * (0.45 + 0.55 * speedFrac)) * flicker);
				const targetPlumeR = 1.18 + verticalFrac * 0.16 + (boosted ? 0.26 : 0.0) + lateralSurge * 0.28;
				const targetIntensity = Math.min(
					1.65,
					(0.84 + speedFrac * 0.52 + (isAirBorn ? 0.22 : 0.0)) + lateralSurge * 0.40
				);

				rig.plumeScaleZ += (targetPlumeZ - rig.plumeScaleZ) * plumeLerp;
				rig.plumeScaleR += (targetPlumeR - rig.plumeScaleR) * plumeLerp;
				rig.plumeIntensity += (targetIntensity - rig.plumeIntensity) * plumeLerp;
			}

			// Pulse inner nozzle throat glow linearly with speed & boost
			const nozzleIntensity = 3.0 + speedFrac * 2.8 + (boosted ? 1.2 : 0.0);
			for (const nm of nozzleGlowMats) {
				nm.emissiveIntensity = nozzleIntensity;
			}

			// Smooth LED tail & brake light illumination response
			const targetBrake = params.braking ? 1.0 : 0.0;
			const brakeRate = targetBrake > brakeSmooth ? 26.0 : 14.0;
			brakeSmooth += (targetBrake - brakeSmooth) * Math.min(1.0, dt * brakeRate);
			for (const bm of brakeLightMats) {
				bm.color.setRGB(0.24 + 0.72 * brakeSmooth, 0.008 + 0.012 * brakeSmooth, 0.014 + 0.02 * brakeSmooth);
				bm.emissiveIntensity = 0.12 + 6.4 * brakeSmooth;
			}
			for (const tm of tailLightMats) {
				tm.emissiveIntensity = 3.5 + 1.5 * brakeSmooth;
			}
			rearLightBloom.setState(brakeSmooth);

			if (params.isMaterializing !== undefined) {
				setPlumesVisible(!params.isMaterializing && !isMaterializingActive);
			}

			applyCurrentPose();
		},
		setPreviewRotation(angleRad: number): void {
			solidGroup.rotation.y = angleRad;
			solidGroup.position.set(0, 0, 0);
			wireGroup.visible = false;
			brakeSmooth = 0.0;
			for (const bm of brakeLightMats) {
				bm.color.setRGB(0.24, 0.008, 0.014);
				bm.emissiveIntensity = 0.12;
			}
			for (const tm of tailLightMats) {
				tm.emissiveIntensity = 3.5;
			}
			rearLightBloom.setState(0.0, 1.0);
			showFullSolid();
			applyCurrentPose();
		},
		resetPose(): void {
			solidGroup.rotation.set(0, 0, 0);
			solidGroup.position.set(0, 0, 0);
			wireGroup.rotation.set(0, 0, 0);
			wireGroup.position.set(0, 0, 0);
			chassisHoverY = VERTICAL_HOVER_LIFT;
			chassisPitch = 0.0;
			chassisRoll = 0.0;
			smoothTurn = 0.0;
			smoothStrafe = 0.0;
			brakeSmooth = 0.0;
			for (const bm of brakeLightMats) {
				bm.color.setRGB(0.24, 0.008, 0.014);
				bm.emissiveIntensity = 0.12;
			}
			for (const tm of tailLightMats) {
				tm.emissiveIntensity = 3.5;
			}
			rearLightBloom.setState(0.0);
			for (const rig of thrusters) {
				rig.pitch = VERTICAL_DOWN_PITCH;
				rig.yaw = 0.0;
				rig.roll = 0.0;
				rig.plumeScaleZ = rig.isFront ? 0.32 : 0.52;
				rig.plumeScaleR = 1.25;
				rig.plumeIntensity = 0.85;
			}
			applyCurrentPose();
		},
		dispose(): void {
			for (const sm of solidMeshes) {
				sm.geometry.dispose();
				if (Array.isArray(sm.material)) {
					sm.material.forEach((m) => m.dispose());
				} else {
					sm.material?.dispose();
				}
			}
			for (const pm of plumeMeshes) {
				pm.geometry.dispose();
			}
			for (const pmat of allPlumeMaterials) {
				pmat.dispose();
			}
			for (const wm of wireMeshes) {
				wm.geometry.dispose();
			}
			wireMat.dispose();
			rearLightBloom.dispose();
		}
	};
}
