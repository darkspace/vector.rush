/***********************************************************************************
Description: 3D floor-projected holographic directional arrow / chevron anchored
to the center of the active vehicle and extending 15 units toward the current
target objective (matching the screen-edge compass diamond).
***********************************************************************************/

import {
	Color,
	DoubleSide,
	Mesh,
	PlaneGeometry,
	ShaderMaterial
} from 'three';

export const FLOOR_OBJECTIVE_ARROW_LENGTH = 15.0;
const FLOOR_OBJECTIVE_ARROW_WIDTH = 6.4;
const FLOOR_OBJECTIVE_ARROW_Y = 0.16;

const floorArrowVertexShader = /* glsl */ `
precision highp float;

varying vec2 vLocalXZ;

void main() {
	vLocalXZ = vec2(position.x, position.z);
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const floorArrowFragmentShader = /* glsl */ `
precision highp float;

uniform vec3 uColor;
uniform float uTime;
uniform float uAlpha;

varying vec2 vLocalXZ;

// Signed distance to a symmetric swept chevron pointing along +Z with tip at z = tipZ,
// outer wings at (wingX, wingZ), and inner V-notch at (0, notchZ). Negative inside.
float sdChevron(vec2 p, float tipZ, float wingX, float wingZ, float notchZ) {
	float ax = abs(p.x);
	float dOut = dot(vec2(ax, p.y - tipZ), normalize(vec2(tipZ - wingZ, wingX)));
	float dIn  = dot(vec2(ax, p.y - notchZ), normalize(vec2(-(notchZ - wingZ), -wingX)));
	float dClipX = ax - wingX;
	return max(max(dOut, dIn), dClipX);
}

// Signed distance to a rounded central shaft segment along Z from z0 to z1 with half-width hw.
float sdSegmentZ(vec2 p, float z0, float z1, float hw) {
	float dz = p.y - clamp(p.y, z0, z1);
	return length(vec2(max(abs(p.x) - hw, 0.0), dz)) - 0.05;
}

void main() {
	if (uAlpha <= 0.002) {
		discard;
	}

	vec2 p = vLocalXZ;
	float z = p.y;

	// 1. Bold primary swept arrowhead chevron terminating at exact z = 15.0
	float dHead = sdChevron(p, 15.0, 2.75, 9.9, 11.85);

	// 2. Two bold trailing swept chevrons along the 15-unit span
	float dChev1 = sdChevron(p, 9.8, 1.90, 7.15, 8.45);
	float dChev2 = sdChevron(p, 6.2, 1.50, 3.90, 5.05);

	// 3. Bold directional stem running from vehicle center (z=0) into arrowhead notch (z=12.1)
	float shaftHalfW = mix(0.32, 0.48, smoothstep(0.0, 11.5, z));
	float dShaft = sdSegmentZ(p, 0.15, 12.1, shaftHalfW);

	// Animated forward-flowing energy pulse traveling outward from vehicle center (0) -> tip (15)
	float wave = 0.5 + 0.5 * sin(z * 0.72 - uTime * 5.6);
	float headPulse = 0.92 + 0.18 * sin(uTime * 4.2);

	// Smoothly emerge from center of vehicle (z=0..1.5)
	float centerFade = smoothstep(0.0, 1.5, z);

	// Crisp anti-aliased fill & white-hot edge masks
	float headFill = smoothstep(0.06, -0.04, dHead);
	float headRim  = smoothstep(0.22, 0.02, abs(dHead)) * smoothstep(0.18, -0.06, dHead);

	float dChevs = min(dChev1, dChev2);
	float chevFill = smoothstep(0.06, -0.04, dChevs);
	float chevRim  = smoothstep(0.18, 0.02, abs(dChevs)) * smoothstep(0.15, -0.05, dChevs);

	float shaftFill = smoothstep(0.06, -0.04, dShaft) * centerFade;

	// Strong dark-obsidian contrast outline around the entire arrow/chevrons so it pops cleanly
	// even directly on top of bright glowing cyan speedpads!
	float dAll = min(dHead, min(dChevs, dShaft));
	float darkOutline = smoothstep(0.46, 0.04, dAll) * (0.86 * centerFade + 0.10 * headFill);

	vec3 neonCol = uColor * 1.40;
	vec3 whiteHot = mix(uColor, vec3(1.0, 1.0, 1.0), 0.72) * 1.55;

	float chevEnergy = (0.72 + 0.28 * wave) * centerFade;
	float shaftEnergy = (0.58 + 0.26 * wave) * centerFade;

	float shapeAlpha = clamp(
		headFill * 0.98 +
		chevFill * 0.90 * chevEnergy +
		shaftFill * 0.78 * shaftEnergy,
		0.0,
		1.0
	);

	float finalAlpha = clamp(max(darkOutline, shapeAlpha), 0.0, 1.0) * uAlpha;
	if (finalAlpha <= 0.005) {
		discard;
	}

	vec3 darkBase = vec3(0.012, 0.018, 0.045);
	vec3 fillColor = mix(darkBase, neonCol * headPulse, clamp(shapeAlpha * 1.2, 0.0, 1.0));
	float rimFactor = clamp(headRim * 0.85 + chevRim * 0.55 * chevEnergy, 0.0, 1.0);
	vec3 finalColor = mix(fillColor, whiteHot, rimFactor);

	gl_FragColor = vec4(finalColor, finalAlpha);
}
`;

export class FloorObjectiveArrow {
	public readonly mesh: Mesh;
	private readonly geom: PlaneGeometry;
	private readonly mat: ShaderMaterial;
	private readonly colorObj = new Color(0xffd700);
	private lastColorHex = 0xffd700;

	constructor() {
		this.geom = new PlaneGeometry(FLOOR_OBJECTIVE_ARROW_WIDTH, FLOOR_OBJECTIVE_ARROW_LENGTH);
		this.geom.rotateX(-Math.PI * 0.5); // Lies flat on XZ floor, normal pointing +Y
		this.geom.translate(0.0, 0.0, FLOOR_OBJECTIVE_ARROW_LENGTH * 0.5); // Spans local Z = [0.0 .. 15.0]

		this.mat = new ShaderMaterial({
			uniforms: {
				uColor: { value: this.colorObj },
				uTime: { value: 0.0 },
				uAlpha: { value: 1.0 }
			},
			vertexShader: floorArrowVertexShader,
			fragmentShader: floorArrowFragmentShader,
			transparent: true,
			depthTest: true,
			depthWrite: false,
			polygonOffset: true,
			polygonOffsetFactor: -4,
			polygonOffsetUnits: -4,
			side: DoubleSide,
			toneMapped: false
		});

		this.mesh = new Mesh(this.geom, this.mat);
		this.mesh.name = 'FloorObjectiveArrow';
		this.mesh.visible = false;
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 4;
	}

	public update(
		vehicleX: number,
		vehicleZ: number,
		dx: number,
		dz: number,
		dist: number,
		colorHex: number,
		visible: boolean,
		dt: number
	): void {
		if (!visible) {
			this.mesh.visible = false;
			return;
		}

		this.mesh.visible = true;
		this.mesh.position.set(vehicleX, FLOOR_OBJECTIVE_ARROW_Y, vehicleZ);
		if (dist > 1e-4) {
			this.mesh.rotation.set(0.0, Math.atan2(dx, dz), 0.0);
		}

		if (colorHex !== this.lastColorHex) {
			this.lastColorHex = colorHex;
			this.colorObj.setHex(colorHex);
		}

		// Opacity scales linearly from 10% at 0 units to 80% at >= 250 units
		const distT = Math.max(0.0, Math.min(1.0, dist / 250.0));
		this.mat.uniforms.uAlpha.value = 0.10 + 0.70 * distT;
		this.mat.uniforms.uTime.value += Math.min(0.1, Math.max(0.0, dt));
	}

	public setVisible(visible: boolean): void {
		this.mesh.visible = visible;
	}

	public dispose(): void {
		this.geom.dispose();
		this.mat.dispose();
	}
}
