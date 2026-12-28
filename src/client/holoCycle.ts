/***********************************************************************************
Description: Pure neon holographic hubless superbike ("Holo Cycle") visual wrapper
using custom GLSL additive Fresnel X-ray + analytic hexagonal honeycomb tire shaders.
Shared by Vehicle and Intro via VehicleVisualInstance.
***********************************************************************************/

import {
	AdditiveBlending,
	Color,
	DoubleSide,
	Group,
	Mesh,
	MeshBasicMaterial,
	Object3D,
	ShaderMaterial
} from 'three';
import { cloneGltfScene, getGltf } from './assetLoader.js';
import { createRearLightHorizontalBloom } from './rearLightBloom.js';
import type { VehicleVisualInstance, VehicleVisualUpdateParams } from './vehicleVisual.js';

export const HOLOCYCLE_GLTF_PATH = 'assets/meshes/holocycle.gltf?v=holo_v1';

/**
 * Computes luminous holographic core & grazing-edge colors from the player's selected
 * vehicle color. Preserves team hue while giving BLUE the iconic electric cyan-blue
 * hologram look from the reference artwork.
 */
function computeHoloPalette(playerColor: Color, outCore: Color, outEdge: Color): void {
	const r = playerColor.r;
	const g = playerColor.g;
	const b = playerColor.b;

	// If player selected BLUE (dominant B, low R), lift into rich electric cyan-blue matching reference
	if (b > 0.55 && r < 0.25 && g < 0.65) {
		outCore.setRGB(0.02, 0.64, 1.0);
		outEdge.setRGB(0.45, 0.93, 1.0);
		return;
	}

	// Normalize max channel to vivid neon brightness and keep grazing edge richly tinted
	const maxC = Math.max(0.001, r, g, b);
	const nr = Math.min(1.0, (r / maxC) * 0.98 + 0.02);
	const ng = Math.min(1.0, (g / maxC) * 0.98 + 0.02);
	const nb = Math.min(1.0, (b / maxC) * 0.98 + 0.02);
	outCore.setRGB(nr, ng, nb);
	outEdge.setRGB(
		0.55 * nr + 0.45,
		0.55 * ng + 0.45,
		0.55 * nb + 0.45
	);
}

const holoVertexShader = /* glsl */ `
precision highp float;

varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec2 vUv;

void main() {
	vUv = uv;
	vLocalPos = position;
	vec4 worldPos = modelMatrix * vec4(position, 1.0);
	vWorldPos = worldPos.xyz;
	vWorldNormal = normalize(mat3(modelMatrix) * normal);
	gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const holoBodyFragmentShader = /* glsl */ `
precision highp float;

uniform vec3 uCoreColor;
uniform vec3 uEdgeColor;
uniform float uTime;
uniform float uBaseFill;
uniform float uRimStrength;
uniform float uFresnelPow;
uniform float uGridStrength;
uniform float uMaterialize;
uniform float uPulseAmp;

varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec2 vUv;

void main() {
	// Materialization scan sweep along vehicle length (-4.2..+4.2)
	float sweepZ = mix(-4.35, 4.35, uMaterialize);
	if (uMaterialize < 0.999 && vLocalPos.z > sweepZ) {
		discard;
	}

	vec3 N = length(vWorldNormal) > 1e-4 ? normalize(vWorldNormal) : vec3(0.0, 1.0, 0.0);
	vec3 camDiff = cameraPosition - vWorldPos;
	vec3 V = length(camDiff) > 1e-4 ? normalize(camDiff) : vec3(0.0, 0.0, 1.0);

	// Double-sided Fresnel: grazing edges glow razor-bright, facing centers stay ghostly translucent
	float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
	float fresnel = pow(1.0 - ndv, uFresnelPow);
	float sharpEdge = pow(1.0 - ndv, uFresnelPow + 1.8);

	// Subtle animated holographic micro-scanline & energy flow
	float scan = 0.92 + 0.08 * sin(vLocalPos.y * 42.0 - uTime * 3.2 + vLocalPos.z * 5.0);
	float pulse = 1.0 + uPulseAmp * sin(uTime * 2.4 - vLocalPos.z * 0.7);

	// Optional fine holographic contour lattice for gossamer membranes & fairing depth
	float fineGrid = 0.0;
	if (uGridStrength > 0.001) {
		float gU = smoothstep(0.45, 0.50, abs(fract(vUv.x * 26.0) - 0.5));
		float gV = smoothstep(0.45, 0.50, abs(fract(vUv.y * 14.0) - 0.5));
		fineGrid = max(gU, gV) * uGridStrength;
	}

	float intensity = (uBaseFill + fresnel * uRimStrength + fineGrid) * scan * pulse;
	vec3 col = mix(uCoreColor, uEdgeColor, clamp(sharpEdge * 0.85 + fresnel * 0.25, 0.0, 1.0)) * intensity;

	// Bright materialization laser scan front
	if (uMaterialize < 0.999) {
		float edgeDist = abs(vLocalPos.z - sweepZ);
		if (edgeDist < 0.28) {
			float band = 1.0 - edgeDist / 0.28;
			col += uEdgeColor * band * band * 2.4;
		}
	}

	gl_FragColor = vec4(col, 1.0);
}
`;

const holoTireFragmentShader = /* glsl */ `
precision highp float;

uniform vec3 uCoreColor;
uniform vec3 uEdgeColor;
uniform float uTime;
uniform float uTileU;
uniform float uTileV;
uniform float uMaterialize;

varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec2 vUv;

// Exact seamless periodic 2D regular hexagonal grid SDF (0.0 on hex edges, 0.5 at hex center)
float hexEdgeDist(vec2 p) {
	const vec2 s = vec2(1.0, 1.7320508);
	vec2 a = mod(p, s) - s * 0.5;
	vec2 b = mod(p - s * 0.5, s) - s * 0.5;
	vec2 gv = dot(a, a) < dot(b, b) ? a : b;
	vec2 q = abs(gv);
	float hexD = max(dot(q, vec2(0.5, 0.8660254)), q.x);
	return 0.5 - hexD;
}

void main() {
	if (uMaterialize < 0.999) {
		float sweepY = mix(-1.45, 1.45, uMaterialize);
		if (vLocalPos.y > sweepY) {
			discard;
		}
	}

	vec3 N = length(vWorldNormal) > 1e-4 ? normalize(vWorldNormal) : vec3(0.0, 1.0, 0.0);
	vec3 camDiff = cameraPosition - vWorldPos;
	vec3 V = length(camDiff) > 1e-4 ? normalize(camDiff) : vec3(0.0, 0.0, 1.0);
	float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
	float fresnel = pow(1.0 - ndv, 2.3);
	float sharpEdge = pow(1.0 - ndv, 4.0);

	// Seamless regular hexagonal honeycomb lattice wrapped around tire tread & sidewalls
	vec2 hexUv = vec2(vUv.x * uTileU, vUv.y * uTileV * 1.7320508);
	float dEdge = hexEdgeDist(hexUv);

	// Crisp glowing neon honeycomb ribs + delicate inner cell wall halo
	float hexLine = smoothstep(0.088, 0.020, dEdge);
	float hexInnerHalo = smoothstep(0.20, 0.02, dEdge) * 0.14;

	// Combine crisp honeycomb pattern with holographic Fresnel rim (calibrated so hex cells stay sharp)
	float intensity = 0.02 + hexInnerHalo + hexLine * (0.34 + 0.42 * fresnel) + fresnel * 0.42;
	vec3 col = mix(uCoreColor, uEdgeColor, clamp(hexLine * 0.30 + sharpEdge * 0.65, 0.0, 1.0)) * intensity;

	gl_FragColor = vec4(col, 1.0);
}
`;

export function createHoloCycle(
	initialColor: Color,
	renderOrder = 0
): VehicleVisualInstance | null {
	let holoGltf: any;
	let solidGroup: Group;
	let wireGroup: Group;

	try {
		holoGltf = getGltf(HOLOCYCLE_GLTF_PATH);
		solidGroup = cloneGltfScene(HOLOCYCLE_GLTF_PATH);
		wireGroup = cloneGltfScene(HOLOCYCLE_GLTF_PATH);
	} catch (err) {
		console.warn('HoloCycle model not preloaded yet during vehicle visual creation:', err);
		return null;
	}

	let frontWheelR = 1.27;
	let rearWheelR = 1.35;
	const extras = holoGltf?.asset?.extras || holoGltf?.parser?.json?.extras;
	if (extras) {
		if (typeof extras.frontWheelRadius === 'number' && extras.frontWheelRadius > 0.2) {
			frontWheelR = extras.frontWheelRadius;
		}
		if (typeof extras.rearWheelRadius === 'number' && extras.rearWheelRadius > 0.2) {
			rearWheelR = extras.rearWheelRadius;
		}
	}
	const wheelSpinRadius = 0.5 * (frontWheelR + rearWheelR);

	const coreColor = new Color();
	const edgeColor = new Color();
	computeHoloPalette(initialColor, coreColor, edgeColor);

	const sharedUniforms = {
		uTime: { value: 0.0 },
		uMaterialize: { value: 1.0 },
		uCoreColor: { value: coreColor.clone() },
		uEdgeColor: { value: edgeColor.clone() }
	};

	const makeBodyShader = (
		baseFill: number,
		rimStrength: number,
		fresnelPow: number,
		gridStrength = 0.0,
		pulseAmp = 0.05,
		customCore?: Color,
		customEdge?: Color
	): ShaderMaterial => {
		return new ShaderMaterial({
			uniforms: {
				uCoreColor: customCore ? { value: customCore } : sharedUniforms.uCoreColor,
				uEdgeColor: customEdge ? { value: customEdge } : sharedUniforms.uEdgeColor,
				uTime: sharedUniforms.uTime,
				uBaseFill: { value: baseFill },
				uRimStrength: { value: rimStrength },
				uFresnelPow: { value: fresnelPow },
				uGridStrength: { value: gridStrength },
				uMaterialize: sharedUniforms.uMaterialize,
				uPulseAmp: { value: pulseAmp }
			},
			vertexShader: holoVertexShader,
			fragmentShader: holoBodyFragmentShader,
			transparent: true,
			depthWrite: false,
			blending: AdditiveBlending,
			side: DoubleSide,
			toneMapped: false
		});
	};

	const makeTireShader = (tileU: number, tileV: number): ShaderMaterial => {
		return new ShaderMaterial({
			uniforms: {
				uCoreColor: sharedUniforms.uCoreColor,
				uEdgeColor: sharedUniforms.uEdgeColor,
				uTime: sharedUniforms.uTime,
				uTileU: { value: tileU },
				uTileV: { value: tileV },
				uMaterialize: sharedUniforms.uMaterialize
			},
			vertexShader: holoVertexShader,
			fragmentShader: holoTireFragmentShader,
			transparent: true,
			depthWrite: false,
			blending: AdditiveBlending,
			side: DoubleSide,
			toneMapped: false
		});
	};

	// Distinct tuned holographic shader presets matching every surface in the reference artwork
	const matShell = makeBodyShader(0.03, 0.62, 2.60, 0.035, 0.04);
	const matRibbon = makeBodyShader(0.045, 0.78, 2.25, 0.0, 0.05);
	const matWindscreen = makeBodyShader(0.038, 0.68, 2.20, 0.025, 0.04);
	const matMembrane = makeBodyShader(0.012, 0.28, 2.85, 0.12, 0.06);
	const matRimRing = makeBodyShader(0.22, 1.30, 1.55, 0.0, 0.06);
	const matTireFront = makeTireShader(24.0, 4.0);
	const matTireRear = makeTireShader(24.0, 5.0);

	// Headlights: hot bright neon-white brow slits
	const headlightCore = new Color(0.75, 0.98, 1.0);
	const headlightEdge = new Color(1.0, 1.0, 1.0);
	const matHeadlight = makeBodyShader(1.45, 1.35, 1.2, 0.0, 0.03, headlightCore, headlightEdge);

	// Tail lights: glowing recessed holographic vents in cruise
	const matTailLight = makeBodyShader(0.95, 1.05, 1.35, 0.0, 0.03);

	// Brake lights: subtle holo core in cruise -> intense crimson-red HDR bloom when braking
	const brakeCore = coreColor.clone();
	const brakeEdge = edgeColor.clone();
	const matBrakeLight = makeBodyShader(0.22, 0.45, 1.4, 0.0, 0.0, brakeCore, brakeEdge);

	const allShaders: ShaderMaterial[] = [
		matShell,
		matRibbon,
		matWindscreen,
		matMembrane,
		matRimRing,
		matTireFront,
		matTireRear,
		matHeadlight,
		matTailLight,
		matBrakeLight
	];

	const pickHoloMaterial = (origMat: any): ShaderMaterial => {
		const name: string = origMat?.name || '';
		if (name === 'Mat_HoloRibbon') return matRibbon;
		if (name === 'Mat_HoloWindscreen') return matWindscreen;
		if (name === 'Mat_HoloMembrane') return matMembrane;
		if (name === 'Mat_HoloRimRing') return matRimRing;
		if (name === 'Mat_HoloTireFront') return matTireFront;
		if (name === 'Mat_HoloTireRear') return matTireRear;
		if (name === 'Mat_HoloHeadlight') return matHeadlight;
		if (name === 'Mat_HoloTailLight') return matTailLight;
		if (name === 'Mat_HoloBrakeLight') return matBrakeLight;
		return matShell;
	};

	const solidMeshes: Mesh[] = [];
	const wireMeshes: Mesh[] = [];

	solidGroup.traverse((child) => {
		if (child instanceof Mesh) {
			child.geometry = child.geometry.clone();
			child.geometry.setDrawRange(0, Infinity);
			// Render additive hologram after opaque geometry
			child.renderOrder = renderOrder !== 0 ? renderOrder : 2;
			if (Array.isArray(child.material)) {
				child.material = child.material.map(pickHoloMaterial);
			} else {
				child.material = pickHoloMaterial(child.material);
			}
			solidMeshes.push(child);
		}
	});

	const frontWheel: Object3D | null = solidGroup.getObjectByName('Holo_WheelFront') ?? null;
	const rearWheel: Object3D | null = solidGroup.getObjectByName('Holo_WheelRear') ?? null;

	const rearLightBloom = createRearLightHorizontalBloom(
		[
			// Twin recessed rear tail-cowl brake light vents (ignites crimson horizontal bloom on brake)
			{ pos: [-0.20, 3.24, -2.84], width: 2.65, height: 0.40, kind: 'brake' },
			{ pos: [ 0.20, 3.24, -2.84], width: 2.65, height: 0.40, kind: 'brake' }
		],
		renderOrder
	);
	solidGroup.add(rearLightBloom.mesh);

	const wireMat = new MeshBasicMaterial({
		color: edgeColor.clone(),
		wireframe: true,
		transparent: true,
		opacity: 0.7,
		blending: AdditiveBlending,
		depthWrite: false,
		side: DoubleSide
	});
	wireGroup.traverse((child) => {
		if (child instanceof Mesh) {
			child.geometry = child.geometry.clone();
			child.material = wireMat;
			child.visible = false;
			wireMeshes.push(child);
		}
	});

	let brakeSmooth = 0.0;
	const applyBrakeState = (): void => {
		// In cruise (brakeSmooth = 0): matches pure holographic palette; on brake: flares fiery crimson red
		brakeCore.setRGB(
			sharedUniforms.uCoreColor.value.r * (1.0 - brakeSmooth) + 1.0 * brakeSmooth,
			sharedUniforms.uCoreColor.value.g * (1.0 - brakeSmooth) + 0.02 * brakeSmooth,
			sharedUniforms.uCoreColor.value.b * (1.0 - brakeSmooth) + 0.05 * brakeSmooth
		);
		brakeEdge.setRGB(
			sharedUniforms.uEdgeColor.value.r * (1.0 - brakeSmooth) + 1.0 * brakeSmooth,
			sharedUniforms.uEdgeColor.value.g * (1.0 - brakeSmooth) + 0.06 * brakeSmooth,
			sharedUniforms.uEdgeColor.value.b * (1.0 - brakeSmooth) + 0.09 * brakeSmooth
		);
		matBrakeLight.uniforms.uBaseFill.value = 0.18 + 4.4 * brakeSmooth;
		matBrakeLight.uniforms.uRimStrength.value = 0.38 + 3.2 * brakeSmooth;
		matTailLight.uniforms.uBaseFill.value = 0.95 + 0.65 * brakeSmooth;
		rearLightBloom.setState(brakeSmooth);
	};

	const resetRearLights = (): void => {
		brakeSmooth = 0.0;
		applyBrakeState();
	};

	return {
		solidGroup,
		wireGroup,
		solidMeshes,
		setColor(color: Color): void {
			computeHoloPalette(color, coreColor, edgeColor);
			sharedUniforms.uCoreColor.value.copy(coreColor);
			sharedUniforms.uEdgeColor.value.copy(edgeColor);
			wireMat.color.copy(edgeColor);
			applyBrakeState();
		},
		setMaterialize(fraction: number): void {
			const clamped = Math.max(0.0, Math.min(1.0, fraction));
			sharedUniforms.uMaterialize.value = clamped;
			const showWire = clamped < 0.999;
			wireMat.opacity = (1.0 - clamped) * 0.72;
			for (const wm of wireMeshes) {
				wm.visible = showWire;
			}
			rearLightBloom.setState(brakeSmooth, Math.max(0.0, (clamped - 0.85) / 0.15));
		},
		update(params: VehicleVisualUpdateParams): void {
			const dt = Math.min(0.1, Math.max(0.0, params.dt));
			sharedUniforms.uTime.value += dt;
			if (params.isMaterializing !== undefined) {
				const matFrac = params.isMaterializing
					? Math.max(0.0, Math.min(1.0, params.materializeFraction ?? 1.0))
					: 1.0;
				sharedUniforms.uMaterialize.value = matFrac;
				const showWire = matFrac < 0.999;
				wireMat.opacity = (1.0 - matFrac) * 0.72;
				for (const wm of wireMeshes) {
					wm.visible = showWire;
				}
				rearLightBloom.setState(brakeSmooth, Math.max(0.0, (matFrac - 0.85) / 0.15));
			}
			if (Math.abs(params.forwardDistDelta) > 1e-6) {
				const spinDelta = params.forwardDistDelta / wheelSpinRadius;
				if (frontWheel) {
					frontWheel.rotation.x += spinDelta;
				}
				if (rearWheel) {
					rearWheel.rotation.x += spinDelta;
				}
			}
			const targetBrake = params.braking ? 1.0 : 0.0;
			const brakeRate = targetBrake > brakeSmooth ? 26.0 : 14.0;
			brakeSmooth += (targetBrake - brakeSmooth) * Math.min(1.0, dt * brakeRate);
			applyBrakeState();
		},
		setPreviewRotation(angleRad: number): void {
			solidGroup.rotation.y = angleRad;
			solidGroup.position.set(0, 0, 0);
			wireGroup.visible = false;
			sharedUniforms.uMaterialize.value = 1.0;
			sharedUniforms.uTime.value += 1.0 / 60.0;
			resetRearLights();
		},
		resetPose(): void {
			solidGroup.rotation.set(0, 0, 0);
			solidGroup.position.set(0, 0, 0);
			if (frontWheel) frontWheel.rotation.set(0, 0, 0);
			if (rearWheel) rearWheel.rotation.set(0, 0, 0);
			sharedUniforms.uMaterialize.value = 1.0;
			resetRearLights();
		},
		dispose(): void {
			for (const sm of solidMeshes) {
				sm.geometry.dispose();
			}
			for (const mat of allShaders) {
				mat.dispose();
			}
			for (const wm of wireMeshes) {
				wm.geometry.dispose();
			}
			wireMat.dispose();
			rearLightBloom.dispose();
		}
	};
}
