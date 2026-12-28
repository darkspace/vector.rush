/***********************************************************************************
Description: Electrified Urban "Prototype" superbike glTF visual wrapper.
Shared by Vehicle and Intro via VehicleVisualInstance.
***********************************************************************************/

import {
	Color,
	DoubleSide,
	Group,
	Mesh,
	MeshBasicMaterial,
	MeshStandardMaterial,
	Object3D
} from 'three';
import { cloneGltfScene, getGltf } from './assetLoader.js';
import { createRearLightHorizontalBloom } from './rearLightBloom.js';
import type { VehicleVisualInstance, VehicleVisualUpdateParams } from './vehicleVisual.js';

const PROTOTYPE_GLTF_PATH = 'assets/meshes/prototype.gltf?v=proto_v7';

export function createPrototypeBike(
	initialColor: Color,
	renderOrder = 0
): VehicleVisualInstance | null {
	let protoGltf: any;
	let solidGroup: Group;
	let wireGroup: Group;

	try {
		protoGltf = getGltf(PROTOTYPE_GLTF_PATH);
		solidGroup = cloneGltfScene(PROTOTYPE_GLTF_PATH);
		wireGroup = cloneGltfScene(PROTOTYPE_GLTF_PATH);
	} catch (err) {
		console.warn('Prototype model not preloaded yet during vehicle visual creation:', err);
		return null;
	}

	let frontWheelR = 1.24;
	let rearWheelR = 1.22;
	const extras = protoGltf?.asset?.extras || protoGltf?.parser?.json?.extras;
	if (extras) {
		if (typeof extras.frontWheelRadius === 'number' && extras.frontWheelRadius > 0.2) {
			frontWheelR = extras.frontWheelRadius;
		}
		if (typeof extras.rearWheelRadius === 'number' && extras.rearWheelRadius > 0.2) {
			rearWheelR = extras.rearWheelRadius;
		}
	}

	const solidMeshes: Mesh[] = [];
	const wireMeshes: Mesh[] = [];
	const neonMats: MeshStandardMaterial[] = [];
	const tailLightMats: MeshStandardMaterial[] = [];
	const brakeLightMats: MeshStandardMaterial[] = [];
	const currentColor = initialColor.clone();

	const styleProtoMat = (m: any) => {
		const cloned = m.clone();
		cloned.side = DoubleSide;
		if (cloned.isMeshStandardMaterial) {
			const stdMat = cloned as MeshStandardMaterial;
			const name = stdMat.name || '';
			if (name === 'Mat_ProtoNeon') {
				stdMat.userData.isProtoNeon = true;
				stdMat.color.copy(currentColor);
				stdMat.emissive.copy(currentColor);
				stdMat.emissiveIntensity = 1.65;
				neonMats.push(stdMat);
			} else if (name === 'Mat_ProtoHeadlight') {
				stdMat.color.setRGB(0.90, 0.98, 1.0);
				stdMat.emissive.setRGB(0.65, 0.94, 1.0);
				stdMat.emissiveIntensity = 5.2;
				stdMat.toneMapped = false;
			} else if (name === 'Mat_ProtoTailLight') {
				stdMat.color.setRGB(0.95, 0.01, 0.03);
				stdMat.emissive.setRGB(1.0, 0.004, 0.018);
				stdMat.emissiveIntensity = 3.5;
				stdMat.roughness = 0.16;
				stdMat.metalness = 0.05;
				stdMat.toneMapped = false;
				tailLightMats.push(stdMat);
			} else if (name === 'Mat_ProtoBrakeLight') {
				stdMat.color.setRGB(0.24, 0.008, 0.014);
				stdMat.emissive.setRGB(1.0, 0.005, 0.016);
				stdMat.emissiveIntensity = 0.12;
				stdMat.roughness = 0.15;
				stdMat.metalness = 0.18;
				stdMat.toneMapped = false;
				brakeLightMats.push(stdMat);
			} else if (name === 'Mat_ProtoCoreCyan') {
				stdMat.emissive.setRGB(0.06, 0.86, 1.0);
				stdMat.emissiveIntensity = 1.65;
			} else if (name === 'Mat_ProtoCoreCenter') {
				stdMat.emissive.setRGB(0.80, 0.98, 1.0);
				stdMat.emissiveIntensity = 2.3;
			} else if (name === 'Mat_ProtoShell') {
				stdMat.color.setRGB(0.97, 0.98, 1.0);
				stdMat.emissive.setRGB(0.36, 0.37, 0.40);
				stdMat.emissiveIntensity = 0.42;
			} else if (name === 'Mat_ProtoTire') {
				stdMat.emissive.setRGB(0.07, 0.075, 0.085);
				stdMat.emissiveIntensity = 0.35;
			}
		}
		return cloned;
	};

	solidGroup.traverse((child) => {
		if (child instanceof Mesh) {
			child.geometry = child.geometry.clone();
			child.geometry.setDrawRange(0, Infinity);
			if (renderOrder !== 0) {
				child.renderOrder = renderOrder;
			}
			if (child.material) {
				if (Array.isArray(child.material)) {
					child.material = child.material.map(styleProtoMat);
				} else {
					child.material = styleProtoMat(child.material);
				}
			}
			solidMeshes.push(child);
		}
	});

	const frontWheel: Object3D | null = solidGroup.getObjectByName('Proto_WheelFront') ?? null;
	const rearWheel: Object3D | null = solidGroup.getObjectByName('Proto_WheelRear') ?? null;
	const coreRotor: Object3D | null = solidGroup.getObjectByName('Proto_CoreRotor') ?? null;

	const rearLightBloom = createRearLightHorizontalBloom(
		[
			// Always-on red Panigale tail light blades
			{ pos: [-0.35, 2.54, -2.42], width: 1.75, height: 0.34, kind: 'tail' },
			{ pos: [ 0.35, 2.54, -2.42], width: 1.75, height: 0.34, kind: 'tail' },
			// Center ducktail brake bar + flanking outer brake pods
			{ pos: [ 0.00, 2.59, -2.53], width: 3.30, height: 0.50, kind: 'brake' },
			{ pos: [-0.36, 2.49, -2.41], width: 2.25, height: 0.38, kind: 'brake' },
			{ pos: [ 0.36, 2.49, -2.41], width: 2.25, height: 0.38, kind: 'brake' }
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

	const showFullSolid = (): void => {
		for (const sm of solidMeshes) {
			sm.geometry.setDrawRange(0, sm.geometry.index ? sm.geometry.index.count : Infinity);
		}
		for (const wm of wireMeshes) {
			wm.geometry.setDrawRange(0, 0);
			wm.visible = false;
		}
		rearLightBloom.setState(brakeSmooth, 1.0);
	};

	let brakeSmooth = 0.0;
	const resetRearLights = (): void => {
		brakeSmooth = 0.0;
		for (const bm of brakeLightMats) {
			bm.color.setRGB(0.24, 0.008, 0.014);
			bm.emissiveIntensity = 0.12;
		}
		for (const tm of tailLightMats) {
			tm.emissiveIntensity = 3.5;
		}
		rearLightBloom.setState(0.0);
	};

	return {
		solidGroup,
		wireGroup,
		solidMeshes,
		setColor(color: Color): void {
			currentColor.copy(color);
			for (const mat of neonMats) {
				mat.color.copy(color);
				mat.emissive.copy(color);
				mat.emissiveIntensity = 1.65;
			}
		},
		setMaterialize(fraction: number): void {
			const clamped = Math.max(0.0, Math.min(1.0, fraction));
			if (clamped >= 0.9999) {
				showFullSolid();
				return;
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
			if (coreRotor) {
				coreRotor.rotation.x += dt * (params.isIdle ? 1.2 : 2.2);
			}
			if (Math.abs(params.forwardDistDelta) > 1e-6) {
				if (frontWheel) {
					frontWheel.rotation.x += params.forwardDistDelta / frontWheelR;
				}
				if (rearWheel) {
					rearWheel.rotation.x += params.forwardDistDelta / rearWheelR;
				}
			}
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
		},
		setPreviewRotation(angleRad: number): void {
			solidGroup.rotation.y = angleRad;
			solidGroup.position.set(0, 0, 0);
			wireGroup.visible = false;
			if (coreRotor) {
				coreRotor.rotation.x += 1.0 / 30.0;
			}
			resetRearLights();
			showFullSolid();
		},
		resetPose(): void {
			solidGroup.rotation.set(0, 0, 0);
			solidGroup.position.set(0, 0, 0);
			wireGroup.rotation.set(0, 0, 0);
			wireGroup.position.set(0, 0, 0);
			resetRearLights();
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
			for (const wm of wireMeshes) {
				wm.geometry.dispose();
			}
			wireMat.dispose();
			rearLightBloom.dispose();
		}
	};
}
