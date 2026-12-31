/***********************************************************************************
Description: "Rover" armored sci-fi tracked recon tank glTF visual wrapper.
Features:
  - Top sensor/radar turret (`Rover_Turret`) that smoothly rotates to point toward
    the current objective.
  - 6 glowing road wheels + 72 instanced 3D articulated tread cleats rolling around
    both stadium track loops in exact 1:1 sync with vehicle travel distance/speed
    (including reverse motion during rewind).
  - Multi-tier functional red rear brake lights + center tail bar + anamorphic red
    bloom streaks that ignite smoothly when braking.
Shared by Vehicle, VehiclePreview, and Intro via VehicleVisualInstance.
***********************************************************************************/

import {
	Color,
	DoubleSide,
	Euler,
	Group,
	InstancedMesh,
	Matrix4,
	Mesh,
	MeshBasicMaterial,
	MeshStandardMaterial,
	Object3D,
	Quaternion,
	Vector3
} from 'three';
import { cloneGltfScene, getGltf } from './assetLoader.js';
import { createRearLightHorizontalBloom } from './rearLightBloom.js';
import type { VehicleVisualInstance, VehicleVisualUpdateParams } from './vehicleVisual.js';

export const ROVER_GLTF_PATH = 'assets/meshes/rover.gltf?v=rover_v2';

const CLEATS_PER_SIDE = 36;
const TOTAL_CLEATS = CLEATS_PER_SIDE * 2;

const _pos = new Vector3();
const _quat = new Quaternion();
const _scale = new Vector3(1, 1, 1);
const _euler = new Euler(0, 0, 0, 'XYZ');
const _mat = new Matrix4();

function wrapAngle(a: number): number {
	return Math.atan2(Math.sin(a), Math.cos(a));
}

export function createRoverTank(
	initialColor: Color,
	renderOrder = 0
): VehicleVisualInstance | null {
	let roverGltf: any;
	let solidGroup: Group;
	let wireGroup: Group;

	try {
		roverGltf = getGltf(ROVER_GLTF_PATH);
		solidGroup = cloneGltfScene(ROVER_GLTF_PATH);
		wireGroup = cloneGltfScene(ROVER_GLTF_PATH);
	} catch (err) {
		console.warn('Rover model not preloaded yet during vehicle visual creation:', err);
		return null;
	}

	let trackX = 1.76;
	let wheelFrontZ = 2.22;
	let wheelRearZ = -2.22;
	let wheelY = 0.92;
	let wheelRadius = 0.81;
	let cleatOrbitR = 0.875;

	const extras = roverGltf?.asset?.extras || roverGltf?.parser?.json?.extras;
	if (extras) {
		if (typeof extras.trackX === 'number') trackX = extras.trackX;
		if (typeof extras.wheelFrontZ === 'number') wheelFrontZ = extras.wheelFrontZ;
		if (typeof extras.wheelRearZ === 'number') wheelRearZ = extras.wheelRearZ;
		if (typeof extras.wheelY === 'number') wheelY = extras.wheelY;
		if (typeof extras.wheelRadius === 'number' && extras.wheelRadius > 0.1) wheelRadius = extras.wheelRadius;
		if (typeof extras.cleatOrbitRadius === 'number' && extras.cleatOrbitRadius > 0.1) cleatOrbitR = extras.cleatOrbitRadius;
	}

	const straightLen = Math.max(0.1, wheelFrontZ - wheelRearZ);
	const arcLen = Math.PI * cleatOrbitR;
	const perimeter = 2.0 * straightLen + 2.0 * arcLen;

	const solidMeshes: Mesh[] = [];
	const wireMeshes: Mesh[] = [];
	const neonMats: MeshStandardMaterial[] = [];
	const tailLightMats: MeshStandardMaterial[] = [];
	const brakeLightMats: MeshStandardMaterial[] = [];
	const currentColor = initialColor.clone();

	const styleRoverMat = (m: any): any => {
		const cloned = m.clone();
		cloned.side = DoubleSide;
		if (cloned.isMeshStandardMaterial) {
			const stdMat = cloned as MeshStandardMaterial;
			const name = stdMat.name || '';
			if (name === 'Mat_RoverNeon' || name === 'Mat_RoverNeonSecondary') {
				stdMat.color.copy(currentColor);
				stdMat.emissive.copy(currentColor);
				stdMat.emissiveIntensity = 1.95;
				stdMat.toneMapped = false;
				neonMats.push(stdMat);
			} else if (name === 'Mat_RoverHeadlight') {
				stdMat.color.setRGB(0.92, 0.98, 1.0);
				stdMat.emissive.setRGB(0.72, 0.95, 1.0);
				stdMat.emissiveIntensity = 4.6;
				stdMat.toneMapped = false;
			} else if (name === 'Mat_RoverTailLight') {
				stdMat.color.setRGB(0.96, 0.015, 0.03);
				stdMat.emissive.setRGB(1.0, 0.008, 0.02);
				stdMat.emissiveIntensity = 3.2;
				stdMat.roughness = 0.16;
				stdMat.metalness = 0.05;
				stdMat.toneMapped = false;
				tailLightMats.push(stdMat);
			} else if (name === 'Mat_RoverBrakeLight') {
				stdMat.color.setRGB(0.28, 0.012, 0.016);
				stdMat.emissive.setRGB(1.0, 0.008, 0.018);
				stdMat.emissiveIntensity = 0.16;
				stdMat.roughness = 0.15;
				stdMat.metalness = 0.18;
				stdMat.toneMapped = false;
				brakeLightMats.push(stdMat);
			} else if (name === 'Mat_RoverTurretOptic') {
				stdMat.color.setRGB(1.0, 0.16, 0.06);
				stdMat.emissive.setRGB(1.0, 0.14, 0.05);
				stdMat.emissiveIntensity = 3.8;
				stdMat.toneMapped = false;
			} else if (name === 'Mat_RoverArmor') {
				stdMat.color.setRGB(0.76, 0.66, 0.49);
				stdMat.emissive.setRGB(0.22, 0.19, 0.13);
				stdMat.emissiveIntensity = 0.42;
				stdMat.roughness = 0.44;
				stdMat.metalness = 0.14;
			} else if (name === 'Mat_RoverArmorDark') {
				stdMat.color.setRGB(0.45, 0.37, 0.26);
				stdMat.emissive.setRGB(0.10, 0.08, 0.055);
				stdMat.emissiveIntensity = 0.30;
				stdMat.roughness = 0.52;
				stdMat.metalness = 0.22;
			} else if (name === 'Mat_RoverRubber') {
				stdMat.color.setRGB(0.19, 0.20, 0.22);
				stdMat.emissive.setRGB(0.05, 0.055, 0.062);
				stdMat.emissiveIntensity = 0.32;
				stdMat.roughness = 0.78;
				stdMat.metalness = 0.06;
			} else if (name === 'Mat_RoverGlass') {
				stdMat.color.setRGB(0.04, 0.07, 0.11);
				stdMat.emissive.setRGB(0.03, 0.06, 0.10);
				stdMat.emissiveIntensity = 0.35;
				stdMat.roughness = 0.08;
				stdMat.metalness = 0.35;
			}
		}
		return cloned;
	};

	// Extract the single tread cleat template from solid & wire scenes and replace with 72-instance InstancedMeshes
	const cleatInstancedMeshes: InstancedMesh[] = [];
	const solidCleatNode = solidGroup.getObjectByName('Rover_TreadCleat') ?? null;
	if (solidCleatNode) {
		const cleatPrimitives: Mesh[] = [];
		solidCleatNode.traverse((child) => {
			if (child instanceof Mesh) {
				cleatPrimitives.push(child);
			}
		});
		solidCleatNode.parent?.remove(solidCleatNode);

		for (const prim of cleatPrimitives) {
			const geom = prim.geometry.clone();
			const mat = Array.isArray(prim.material)
				? prim.material.map(styleRoverMat)
				: styleRoverMat(prim.material);
			const inst = new InstancedMesh(geom, mat, TOTAL_CLEATS);
			inst.name = `Rover_TreadCleats_${cleatInstancedMeshes.length}`;
			inst.frustumCulled = false;
			if (renderOrder !== 0) {
				inst.renderOrder = renderOrder;
			}
			solidGroup.add(inst);
			cleatInstancedMeshes.push(inst);
		}
	}

	const wireCleatNode = wireGroup.getObjectByName('Rover_TreadCleat') ?? null;
	if (wireCleatNode) {
		wireCleatNode.parent?.remove(wireCleatNode);
	}

	// Collect and style remaining solid meshes (chassis, belts, wheels, turret)
	solidGroup.traverse((child) => {
		if (child instanceof Mesh && !(child instanceof InstancedMesh)) {
			child.geometry = child.geometry.clone();
			child.geometry.setDrawRange(0, Infinity);
			if (renderOrder !== 0) {
				child.renderOrder = renderOrder;
			}
			if (child.material) {
				if (Array.isArray(child.material)) {
					child.material = child.material.map(styleRoverMat);
				} else {
					child.material = styleRoverMat(child.material);
				}
			}
			solidMeshes.push(child);
		}
	});

	const wheelNames = [
		'Rover_WheelFL',
		'Rover_WheelML',
		'Rover_WheelRL',
		'Rover_WheelFR',
		'Rover_WheelMR',
		'Rover_WheelRR'
	];
	const wheels: Object3D[] = [];
	const wireWheels: Object3D[] = [];
	for (const wName of wheelNames) {
		const sw = solidGroup.getObjectByName(wName);
		if (sw) wheels.push(sw);
		const ww = wireGroup.getObjectByName(wName);
		if (ww) wireWheels.push(ww);
	}

	const solidTurret: Object3D | null = solidGroup.getObjectByName('Rover_Turret') ?? null;
	const wireTurret: Object3D | null = wireGroup.getObjectByName('Rover_Turret') ?? null;

	// Rear horizontal red bloom emitters matching the center tail bar, flanking pods, and upper shoulder pods
	const rearLightBloom = createRearLightHorizontalBloom(
		[
			// Center always-on crimson LED tail light bar
			{ pos: [ 0.00, 2.48, -3.53], width: 3.10, height: 0.42, kind: 'tail' },
			// Left & right main flanking trapezoid red brake light pods
			{ pos: [-1.08, 2.48, -3.44], width: 2.80, height: 0.48, kind: 'brake' },
			{ pos: [ 1.08, 2.48, -3.44], width: 2.80, height: 0.48, kind: 'brake' },
			// Left & right upper rear fender wedge brake light pods
			{ pos: [-1.07, 2.92, -3.12], width: 2.25, height: 0.40, kind: 'brake' },
			{ pos: [ 1.07, 2.92, -3.12], width: 2.25, height: 0.40, kind: 'brake' }
		],
		renderOrder
	);
	solidGroup.add(rearLightBloom.mesh);

	const wireMat = new MeshBasicMaterial({
		color: new Color(0.1, 1.1, 1.4),
		wireframe: true,
		transparent: true,
		opacity: 0.95,
		side: DoubleSide
	});
	wireGroup.traverse((child) => {
		if (child instanceof Mesh) {
			child.geometry = child.geometry.clone();
			child.material = wireMat;
			wireMeshes.push(child);
		}
	});

	const totalIndices = solidMeshes.reduce(
		(sum, m) => sum + (m.geometry.index ? m.geometry.index.count : 0),
		0
	);

	// State variables for animations
	let treadOffset = 0.0;
	let turretYaw = 0.0;
	let idleTime = 0.0;
	let brakeSmooth = 0.0;
	let matFraction = 1.0;

	/** Places all 72 articulated 3D tread cleats along both stadium loops at exact `treadOffset`. */
	const updateTreadCleats = (): void => {
		if (cleatInstancedMeshes.length === 0) return;
		const visibleCount = Math.max(0, Math.min(TOTAL_CLEATS, Math.round(matFraction * TOTAL_CLEATS)));
		const step = perimeter / CLEATS_PER_SIDE;

		let idx = 0;
		for (let side = 0; side < 2; side++) {
			const cx = side === 0 ? trackX : -trackX;
			for (let ci = 0; ci < CLEATS_PER_SIDE; ci++) {
				let s = (ci * step + treadOffset) % perimeter;
				if (s < 0) s += perimeter;

				let py: number;
				let pz: number;
				let rotX: number;

				if (s < straightLen) {
					// Top run: moves rear (-Z) -> front (+Z), outward normal = +Y
					pz = wheelRearZ + s;
					py = wheelY + cleatOrbitR;
					rotX = 0.0;
				} else if (s < straightLen + arcLen) {
					// Front semicircle: wraps top (+Y) -> front (+Z) -> bottom (-Y)
					const a = (s - straightLen) / cleatOrbitR;
					pz = wheelFrontZ + Math.sin(a) * cleatOrbitR;
					py = wheelY + Math.cos(a) * cleatOrbitR;
					rotX = a;
				} else if (s < 2.0 * straightLen + arcLen) {
					// Bottom run (planted on floor): moves front (+Z) -> rear (-Z), outward normal = -Y
					pz = wheelFrontZ - (s - straightLen - arcLen);
					py = wheelY - cleatOrbitR;
					rotX = Math.PI;
				} else {
					// Rear semicircle: wraps bottom (-Y) -> rear (-Z) -> top (+Y)
					const a = (s - 2.0 * straightLen - arcLen) / cleatOrbitR;
					pz = wheelRearZ - Math.sin(a) * cleatOrbitR;
					py = wheelY - Math.cos(a) * cleatOrbitR;
					rotX = Math.PI + a;
				}

				_pos.set(cx, py, pz);
				_euler.set(rotX, 0.0, 0.0);
				_quat.setFromEuler(_euler);
				_mat.compose(_pos, _quat, _scale);

				for (let m = 0; m < cleatInstancedMeshes.length; m++) {
					cleatInstancedMeshes[m].setMatrixAt(idx, _mat);
				}
				idx++;
			}
		}

		for (let m = 0; m < cleatInstancedMeshes.length; m++) {
			cleatInstancedMeshes[m].count = visibleCount;
			cleatInstancedMeshes[m].visible = visibleCount > 0;
			cleatInstancedMeshes[m].instanceMatrix.needsUpdate = true;
		}
	};

	const showFullSolid = (): void => {
		matFraction = 1.0;
		for (const sm of solidMeshes) {
			sm.geometry.setDrawRange(0, sm.geometry.index ? sm.geometry.index.count : Infinity);
		}
		for (const wm of wireMeshes) {
			wm.geometry.setDrawRange(0, 0);
			wm.visible = false;
		}
		for (const inst of cleatInstancedMeshes) {
			inst.count = TOTAL_CLEATS;
			inst.visible = true;
		}
		rearLightBloom.setState(brakeSmooth, 1.0);
	};

	const resetRearLights = (): void => {
		brakeSmooth = 0.0;
		for (const bm of brakeLightMats) {
			bm.color.setRGB(0.28, 0.012, 0.016);
			bm.emissiveIntensity = 0.16;
		}
		for (const tm of tailLightMats) {
			tm.emissiveIntensity = 3.2;
		}
		rearLightBloom.setState(0.0);
	};

	// Place initial cleats at rest
	updateTreadCleats();

	return {
		solidGroup,
		wireGroup,
		solidMeshes,
		setColor(color: Color): void {
			currentColor.copy(color);
			for (const mat of neonMats) {
				mat.color.copy(currentColor);
				mat.emissive.copy(currentColor);
				mat.emissiveIntensity = 1.95;
			}
		},
		setMaterialize(fraction: number): void {
			const clamped = Math.max(0.0, Math.min(1.0, fraction));
			matFraction = clamped;
			if (clamped >= 0.9999) {
				showFullSolid();
				return;
			}
			const visibleCleats = Math.round(clamped * TOTAL_CLEATS);
			for (const inst of cleatInstancedMeshes) {
				inst.count = visibleCleats;
				inst.visible = visibleCleats > 0;
			}
			rearLightBloom.setState(brakeSmooth, Math.max(0.0, (clamped - 0.85) / 0.15));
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

			// 1. Sync treads & all 6 road wheels 1:1 with vehicle travel distance (forward & rewind!)
			if (Math.abs(params.forwardDistDelta) > 1e-6) {
				const wheelAngleDelta = params.forwardDistDelta / wheelRadius;
				for (const w of wheels) w.rotation.x += wheelAngleDelta;
				for (const ww of wireWheels) ww.rotation.x += wheelAngleDelta;
				treadOffset = (treadOffset + params.forwardDistDelta) % perimeter;
				if (treadOffset < 0) treadOffset += perimeter;
				updateTreadCleats();
			}

			// 2. Rotate top turret smoothly toward the current objective (or gentle recon sweep when idle)
			let desiredYaw: number;
			let slewRate: number;
			if (typeof params.objectiveLocalYaw === 'number' && Number.isFinite(params.objectiveLocalYaw)) {
				desiredYaw = params.objectiveLocalYaw;
				slewRate = 10.0;
			} else if (params.isIdle) {
				idleTime += dt;
				desiredYaw = Math.sin(idleTime * 0.72) * 0.65;
				slewRate = 4.5;
			} else {
				desiredYaw = 0.0;
				slewRate = 5.0;
			}
			turretYaw = wrapAngle(turretYaw + wrapAngle(desiredYaw - turretYaw) * (1.0 - Math.exp(-slewRate * dt)));
			if (solidTurret) solidTurret.rotation.y = turretYaw;
			if (wireTurret) wireTurret.rotation.y = turretYaw;

			// 3. Functional multi-tier red brake lights + center tail bar + anamorphic bloom
			const targetBrake = params.braking ? 1.0 : 0.0;
			const brakeRate = targetBrake > brakeSmooth ? 18.0 : 10.0;
			brakeSmooth += (targetBrake - brakeSmooth) * Math.min(1.0, dt * brakeRate);
			if (brakeSmooth < 0.002 && targetBrake === 0.0) brakeSmooth = 0.0;

			for (const bm of brakeLightMats) {
				bm.color.setRGB(
					0.28 + 0.72 * brakeSmooth,
					0.012 + 0.038 * brakeSmooth,
					0.016 + 0.024 * brakeSmooth
				);
				bm.emissiveIntensity = 0.16 + 6.0 * brakeSmooth;
			}
			for (const tm of tailLightMats) {
				tm.emissiveIntensity = 3.2 + 2.4 * brakeSmooth;
			}
			const visAlpha = params.isMaterializing
				? Math.max(0.0, ((params.materializeFraction ?? 0.0) - 0.85) / 0.15)
				: 1.0;
			rearLightBloom.setState(brakeSmooth, visAlpha);
		},
		setPreviewRotation(angleRad: number): void {
			solidGroup.rotation.y = angleRad;
			wireGroup.rotation.y = angleRad;
			showFullSolid();
		},
		resetPose(): void {
			solidGroup.rotation.set(0, 0, 0);
			wireGroup.rotation.set(0, 0, 0);
			for (const w of wheels) w.rotation.x = 0;
			for (const ww of wireWheels) ww.rotation.x = 0;
			treadOffset = 0.0;
			turretYaw = 0.0;
			idleTime = 0.0;
			if (solidTurret) solidTurret.rotation.y = 0.0;
			if (wireTurret) wireTurret.rotation.y = 0.0;
			updateTreadCleats();
			resetRearLights();
		},
		dispose(): void {
			rearLightBloom.dispose();
			wireMat.dispose();
			for (const inst of cleatInstancedMeshes) {
				inst.geometry.dispose();
				if (Array.isArray(inst.material)) {
					inst.material.forEach((m) => m.dispose());
				} else {
					inst.material.dispose();
				}
			}
			for (const sm of solidMeshes) {
				sm.geometry.dispose();
				if (Array.isArray(sm.material)) {
					sm.material.forEach((m) => m.dispose());
				} else {
					sm.material.dispose();
				}
			}
			for (const wm of wireMeshes) {
				wm.geometry.dispose();
			}
		}
	};
}
