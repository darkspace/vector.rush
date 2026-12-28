/***********************************************************************************
Description: Procedural audio-reactive morphing "Spectrum" orb vehicle using
Three.js + custom GLSL shaders. Shared by Vehicle and Intro.
***********************************************************************************/

import {
	Color,
	DoubleSide,
	Group,
	Mesh,
	MeshBasicMaterial,
	ShaderMaterial,
	SphereGeometry
} from 'three';
import { getMusicAudioAnalysis } from './music.js';
import type { VehicleVisualInstance, VehicleVisualUpdateParams } from './vehicleVisual.js';

export const SPECTRUM_RADIUS = 1.75 * 1.5; // 2.625 (diameter 5.25 = 3x trail height)

export const spectrumVertexShader = `
precision highp float;
uniform float uTime;
uniform float uBass;
uniform float uMid;
uniform float uTreble;
uniform float uLevel;
uniform float uSpeed;

varying vec3 vNormal;
varying vec3 vPosition;
varying vec3 vWorldPosition;
varying vec2 vUv;
varying float vDisplacement;

void main() {
	vUv = uv;
	vNormal = normalize(normalMatrix * normal);
	vPosition = position;

	// Spherical coordinate angles around the Y axis (guard against atan(0.0, 0.0) NaN at poles)
	float theta = (abs(position.x) > 0.0001 || abs(position.z) > 0.0001) ? atan(position.z, position.x) : 0.0;
	float phi = acos(clamp(normal.y, -1.0, 1.0));

	// Low-frequency bass breathing & traveling shockwaves (radial and polar symmetric)
	float bassThrob = uBass * 0.22 * sin(phi * 4.0 - mod(uTime * 3.5, 6.2831853));
	float bassBulge = uBass * 0.18 * (1.0 - abs(normal.y));

	// Mid-frequency harmonic ripples (symmetric around Y axis)
	float midRipple = uMid * 0.16 * sin(phi * 8.0 - mod(uTime * 4.0, 6.2831853)) * cos(theta * 6.0);

	// High-frequency treble crystalline ridges
	float trebleSpikes = uTreble * 0.12 * sin(phi * 16.0 + mod(uTime * 5.0, 6.2831853)) * sin(theta * 12.0);

	float totalDisp = bassThrob + bassBulge + midRipple + trebleSpikes;
	vDisplacement = totalDisp;

	// Purely radial displacement along normal vector: guarantees zero translation of center
	vec3 displacedPos = position + normal * totalDisp;

	vec4 worldPos = modelMatrix * vec4(displacedPos, 1.0);
	vWorldPosition = worldPos.xyz;
	gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const spectrumFragmentShader = `
precision highp float;
uniform float uTime;
uniform float uBass;
uniform float uMid;
uniform float uTreble;
uniform float uLevel;
uniform vec3 uVehicleColor;
uniform float uMaterialize;

varying vec3 vNormal;
varying vec3 vPosition;
varying vec3 vWorldPosition;
varying vec2 vUv;
varying float vDisplacement;

// Helper: spectral color gradient mapping normalized phase 0..1 to neon rainbow
vec3 spectralColor(float t) {
	return vec3(
		0.5 + 0.5 * cos(6.28318 * (t + 0.0)),
		0.5 + 0.5 * cos(6.28318 * (t + 0.33)),
		0.5 + 0.5 * cos(6.28318 * (t + 0.67))
	);
}

void main() {
	// Materialization slice: bottom to top (-SPECTRUM_RADIUS to +SPECTRUM_RADIUS)
	float matY = mix(-2.75, 2.75, uMaterialize);
	if (vPosition.y > matY) {
		discard;
	}

	vec3 N = length(vNormal) > 1e-4 ? normalize(vNormal) : vec3(0.0, 1.0, 0.0);
	vec3 camDiff = cameraPosition - vWorldPosition;
	vec3 V = length(camDiff) > 1e-4 ? normalize(camDiff) : vec3(0.0, 1.0, 0.0);
	float NdotV = max(0.0, dot(N, V));

	// Fresnel rim highlight
	float fresnel = pow(1.0 - NdotV, 2.5);

	// Equalizer latitude rings along Y (-2.625 to +2.625)
	float normY = clamp((vPosition.y + 2.625) / 5.25, 0.0, 1.0);
	float eqRings = sin(normY * 40.0 - mod(uTime * 2.0, 6.2831853));
	float eqLine = smoothstep(0.72, 0.96, eqRings);

	// Frequency band assignment across latitude:
	// Bottom: Bass; Middle: Mid-range; Top: Treble
	float bandEnergy = 0.0;
	if (normY < 0.35) {
		bandEnergy = mix(uBass, uMid, normY / 0.35);
	} else if (normY < 0.70) {
		bandEnergy = mix(uMid, uTreble, (normY - 0.35) / 0.35);
	} else {
		bandEnergy = mix(uTreble, uLevel, (normY - 0.70) / 0.30);
	}

	// Spectral color gradient shifted by audio energy and time
	float spectrumPhase = normY * 1.5 + mod(uTime * 0.25, 1.0) + vDisplacement * 1.0 + bandEnergy * 0.35;
	vec3 audioRainbow = spectralColor(spectrumPhase);

	// Core body color blended with player's selected vehicle color (balanced, non-overpowering)
	vec3 baseColor = mix(uVehicleColor * 0.65, audioRainbow * 0.75, 0.50);

	// Controlled emissive equalizer bands (subtle glow, no bloom blowout)
	vec3 eqGlow = audioRainbow * eqLine * (0.28 + bandEnergy * 0.50);

	// Controlled bass rhythmic beat pulse (subtle pulse, reduced maximum whiteness)
	float beatFlash = smoothstep(0.75, 0.98, uBass) * 0.14;
	vec3 flashColor = vec3(1.0, 0.95, 0.9) * beatFlash;

	// Sleek rim highlight without blinding bloom corona
	vec3 rimGlow = (uVehicleColor * 0.60 + audioRainbow * 0.40) * fresnel * (0.45 + uTreble * 0.45);

	// Combine passes
	vec3 color = baseColor * (0.45 + bandEnergy * 0.35) + eqGlow + rimGlow + flashColor;

	// Subtle futuristic surface grid
	float sphereGrid = smoothstep(0.48, 0.50, fract(vUv.x * 24.0)) + smoothstep(0.48, 0.50, fract(vUv.y * 16.0));
	color += uVehicleColor * sphereGrid * 0.08;

	// Materialization edge glow
	float edgeDist = abs(vPosition.y - matY);
	if (edgeDist < 0.15 && uMaterialize < 0.99) {
		color += vec3(0.8, 1.4, 1.8) * (1.0 - edgeDist / 0.15) * 1.5;
	}

	// Tightly bound peak luminance to eliminate excessive bloom glare
	color = clamp(color, vec3(0.0), vec3(1.05));

	gl_FragColor = vec4(color, 1.0);
}
`;

let sSharedSphereGeom: SphereGeometry | null = null;

function getSharedSpectrumGeometry(): SphereGeometry {
	if (!sSharedSphereGeom) {
		sSharedSphereGeom = new SphereGeometry(SPECTRUM_RADIUS, 48, 32);
	}
	return sSharedSphereGeom;
}

export function createSpectrumOrb(initialColor: Color, renderOrder = 0): VehicleVisualInstance {
	const geom = getSharedSpectrumGeometry();
	const uniforms = {
		uTime: { value: 0.0 },
		uBass: { value: 0.0 },
		uMid: { value: 0.0 },
		uTreble: { value: 0.0 },
		uLevel: { value: 0.0 },
		uSpeed: { value: 0.0 },
		uVehicleColor: { value: initialColor.clone() },
		uMaterialize: { value: 1.0 }
	};

	const solidMat = new ShaderMaterial({
		uniforms,
		vertexShader: spectrumVertexShader,
		fragmentShader: spectrumFragmentShader,
		side: DoubleSide
	});

	const wireMat = new MeshBasicMaterial({
		color: initialColor.clone(),
		wireframe: true,
		transparent: true,
		opacity: 0.95,
		side: DoubleSide
	});

	const solidGroup = new Group();
	solidGroup.name = 'Spectrum_Solid';
	const sphereMesh = new Mesh(geom, solidMat);
	sphereMesh.position.set(0, SPECTRUM_RADIUS, 0);
	if (renderOrder !== 0) {
		sphereMesh.renderOrder = renderOrder;
	}
	solidGroup.add(sphereMesh);

	const wireGroup = new Group();
	wireGroup.name = 'Spectrum_Wire';
	const wireMesh = new Mesh(geom, wireMat);
	wireMesh.position.set(0, SPECTRUM_RADIUS, 0);
	wireGroup.add(wireMesh);

	const solidMeshes: Mesh[] = [sphereMesh];

	return {
		solidGroup,
		wireGroup,
		solidMeshes,
		setColor(color: Color): void {
			uniforms.uVehicleColor.value.copy(color);
			wireMat.color.copy(color);
		},
		setMaterialize(fraction: number): void {
			const clamped = Math.max(0.0, Math.min(1.0, fraction));
			uniforms.uMaterialize.value = clamped;
			wireMat.opacity = (1.0 - clamped) * 0.95;
		},
		update(params: VehicleVisualUpdateParams): void {
			const audio = getMusicAudioAnalysis();
			uniforms.uTime.value += params.dt;
			uniforms.uBass.value = audio.bass;
			uniforms.uMid.value = audio.mid;
			uniforms.uTreble.value = audio.treble;
			uniforms.uLevel.value = audio.level;
			uniforms.uSpeed.value = params.speed;
			if (params.isMaterializing !== undefined) {
				uniforms.uMaterialize.value = params.isMaterializing
					? Math.max(0.0, Math.min(1.0, params.materializeFraction ?? 1.0))
					: 1.0;
			}
			const spinRate = params.isIdle ? 0.5 : 0.8;
			sphereMesh.rotation.y += params.dt * spinRate;
			wireMesh.rotation.y = sphereMesh.rotation.y;
		},
		setPreviewRotation(angleRad: number): void {
			sphereMesh.rotation.y = angleRad;
			wireMesh.rotation.y = angleRad;
			wireGroup.visible = false;
			uniforms.uMaterialize.value = 1.0;
			wireMat.opacity = 0.0;
		},
		resetPose(): void {
			solidGroup.rotation.set(0, 0, 0);
			solidGroup.position.set(0, 0, 0);
			wireGroup.rotation.set(0, 0, 0);
			wireGroup.position.set(0, 0, 0);
			sphereMesh.rotation.y = 0;
			wireMesh.rotation.y = 0;
		},
		dispose(): void {
			solidMat.dispose();
			wireMat.dispose();
		}
	};
}
