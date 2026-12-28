/***********************************************************************************
Description: Cinema-grade anamorphic horizontal red bloom / lens streak effect
for vehicle tail lights and brake lights. Batches all emitters on a vehicle into
a single additive billboard ShaderMaterial mesh aligned horizontally to the camera.
***********************************************************************************/

import {
	AdditiveBlending,
	BufferAttribute,
	BufferGeometry,
	DoubleSide,
	Mesh,
	ShaderMaterial
} from 'three';

export interface RearLightBloomEmitter {
	/** Local position on the vehicle in Three.js coordinates (+Z forward, -Z rear, +Y up). */
	pos: readonly [number, number, number];
	/** Full horizontal streak span (world units). */
	width: number;
	/** Full vertical bloom height (world units). */
	height: number;
	/** 'tail' = always-on red tail light; 'brake' = ignites on braking. */
	kind: 'tail' | 'brake';
}

export interface RearLightBloomHandle {
	mesh: Mesh;
	setState(brakeAmount: number, visibilityAlpha?: number): void;
	dispose(): void;
}

const bloomVertexShader = /* glsl */ `
precision highp float;

attribute vec3 aAnchor;
attribute vec2 aSize;
attribute vec2 aCorner;
attribute float aKind;

uniform float uBrake;
uniform float uAlpha;

varying vec2 vCorner;
varying float vIntensity;
varying float vKind;

void main() {
	vCorner = aCorner;
	vKind = aKind;

	vec3 worldAnchor = (modelMatrix * vec4(aAnchor, 1.0)).xyz;
	vec3 camDiff = cameraPosition - worldAnchor;
	float camDist = length(camDiff);
	vec3 toCam = camDist > 1e-4 ? (camDiff / camDist) : vec3(0.0, 0.0, -1.0);

	// Vehicle rear direction in world space (-Z local)
	vec3 rearDir = normalize((modelMatrix * vec4(0.0, 0.0, -1.0, 0.0)).xyz);
	float rearVis = smoothstep(-0.22, 0.34, dot(rearDir, toCam));
	// Fade out cleanly at extreme high-altitude overhead/block views
	float distFade = 1.0 - smoothstep(130.0, 290.0, camDist);

	float isBrake = step(0.5, aKind);
	float tailInt = 0.82 + 0.38 * uBrake;
	float brakeInt = 1.65 * uBrake;
	float baseInt = mix(tailInt, brakeInt, isBrake);
	vIntensity = baseInt * uAlpha * rearVis * distFade;

	// Camera screen-horizontal right & vertical up axes (guarantees horizontal lens streak)
	vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
	vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

	float wScale = mix(1.0 + 0.28 * uBrake, 0.65 + 0.60 * uBrake, isBrake);
	float hScale = mix(1.0 + 0.14 * uBrake, 0.85 + 0.30 * uBrake, isBrake);

	// Collapse degenerate invisible quads cleanly
	float activeScale = vIntensity > 0.002 ? 1.0 : 0.0;
	vec3 worldPos =
		worldAnchor +
		toCam * 0.16 +
		camRight * (aCorner.x * aSize.x * 0.5 * wScale * activeScale) +
		camUp * (aCorner.y * aSize.y * 0.5 * hScale * activeScale);

	gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const bloomFragmentShader = /* glsl */ `
precision highp float;

uniform float uBrake;

varying vec2 vCorner;
varying float vIntensity;
varying float vKind;

void main() {
	if (vIntensity <= 0.002) {
		discard;
	}

	float x = abs(vCorner.x);
	float y = abs(vCorner.y);

	// Smoothly zero out before quad borders to prevent any rectangular clip edge
	float edgeMask = smoothstep(1.0, 0.70, x) * smoothstep(1.0, 0.62, y);
	if (edgeMask <= 0.001) {
		discard;
	}

	// 1. Sleek anamorphic horizontal laser streak (very tight vertically, wide horizontally)
	float laser = exp(-y * y * 46.0) * exp(-x * 3.0) * edgeMask;
	// 2. Soft feathered horizontal crimson bloom halo
	float halo = exp(-y * y * 11.0) * exp(-x * x * 4.4) * edgeMask * 0.56;
	// 3. Hot lamp-center bloom pinpoint
	float core = exp(-(x * x * 24.0 + y * y * 28.0)) * 0.82;

	vec3 deepCrimson = vec3(1.0, 0.010, 0.028);
	vec3 vividRed = vec3(1.0, 0.048, 0.052);
	float hotBoost = mix(0.18, 0.34, step(0.5, vKind) * uBrake);
	vec3 hotCenter = vec3(1.0, hotBoost, hotBoost * 0.65);

	vec3 col = deepCrimson * halo + vividRed * laser + hotCenter * core;
	col *= vIntensity;

	gl_FragColor = vec4(col, 1.0);
}
`;

export function createRearLightHorizontalBloom(
	emitters: readonly RearLightBloomEmitter[],
	renderOrder = 0
): RearLightBloomHandle {
	const count = emitters.length;
	const positions = new Float32Array(count * 4 * 3);
	const anchors = new Float32Array(count * 4 * 3);
	const sizes = new Float32Array(count * 4 * 2);
	const corners = new Float32Array(count * 4 * 2);
	const kinds = new Float32Array(count * 4);
	const indices = new Uint16Array(count * 6);

	const quadCorners: readonly [number, number][] = [
		[-1, -1],
		[1, -1],
		[1, 1],
		[-1, 1]
	];

	for (let i = 0; i < count; i++) {
		const e = emitters[i];
		const kindVal = e.kind === 'brake' ? 1.0 : 0.0;
		const vBase = i * 4;

		for (let c = 0; c < 4; c++) {
			const vi = vBase + c;
			// Store anchor in position too so Three.js bounding sphere / frustum culling is exact
			positions[vi * 3 + 0] = e.pos[0];
			positions[vi * 3 + 1] = e.pos[1];
			positions[vi * 3 + 2] = e.pos[2];

			anchors[vi * 3 + 0] = e.pos[0];
			anchors[vi * 3 + 1] = e.pos[1];
			anchors[vi * 3 + 2] = e.pos[2];

			sizes[vi * 2 + 0] = e.width;
			sizes[vi * 2 + 1] = e.height;

			corners[vi * 2 + 0] = quadCorners[c][0];
			corners[vi * 2 + 1] = quadCorners[c][1];

			kinds[vi] = kindVal;
		}

		const idxBase = i * 6;
		indices[idxBase + 0] = vBase + 0;
		indices[idxBase + 1] = vBase + 1;
		indices[idxBase + 2] = vBase + 2;
		indices[idxBase + 3] = vBase + 0;
		indices[idxBase + 4] = vBase + 2;
		indices[idxBase + 5] = vBase + 3;
	}

	const geom = new BufferGeometry();
	geom.setAttribute('position', new BufferAttribute(positions, 3));
	geom.setAttribute('aAnchor', new BufferAttribute(anchors, 3));
	geom.setAttribute('aSize', new BufferAttribute(sizes, 2));
	geom.setAttribute('aCorner', new BufferAttribute(corners, 2));
	geom.setAttribute('aKind', new BufferAttribute(kinds, 1));
	geom.setIndex(new BufferAttribute(indices, 1));
	geom.computeBoundingSphere();

	const mat = new ShaderMaterial({
		uniforms: {
			uBrake: { value: 0.0 },
			uAlpha: { value: 1.0 }
		},
		vertexShader: bloomVertexShader,
		fragmentShader: bloomFragmentShader,
		transparent: true,
		depthTest: true,
		depthWrite: false,
		blending: AdditiveBlending,
		side: DoubleSide,
		toneMapped: false
	});

	const mesh = new Mesh(geom, mat);
	mesh.name = 'RearLightHorizontalBloom';
	mesh.frustumCulled = false;
	mesh.renderOrder = renderOrder !== 0 ? renderOrder + 1 : 4;

	return {
		mesh,
		setState(brakeAmount: number, visibilityAlpha?: number): void {
			mat.uniforms.uBrake.value = Math.max(0.0, Math.min(1.0, brakeAmount));
			if (visibilityAlpha !== undefined) {
				mat.uniforms.uAlpha.value = Math.max(0.0, Math.min(1.0, visibilityAlpha));
			}
		},
		dispose(): void {
			geom.dispose();
			mat.dispose();
		}
	};
}
