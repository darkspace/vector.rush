/***********************************************************************************
Description: Procedural Three.js + custom GLSL shader "Interceptor" Cyber Wedge Car.
Shared by both in-game Vehicle instances and the Intro title screen diorama.
***********************************************************************************/

import {
	BufferAttribute,
	BufferGeometry,
	Color,
	DoubleSide,
	Group,
	Mesh,
	ShaderMaterial,
	Vector3
} from 'three';
import type { VehicleVisualInstance, VehicleVisualUpdateParams } from './vehicleVisual.js';
import { createRearLightHorizontalBloom } from './rearLightBloom.js';

export const INTERCEPTOR_FRONT_WHEEL_R = 0.64;
export const INTERCEPTOR_REAR_WHEEL_R = 0.72;

const FRONT_AXLE_Z = 2.24;
const REAR_AXLE_Z = -2.18;
const FRONT_WHEEL_X = 1.38;
const REAR_WHEEL_X = 1.40;
const FRONT_WHEEL_W = 0.48;
const REAR_WHEEL_W = 0.62;

type Vec3Tuple = [number, number, number];

interface BuilderMeshData {
	positions: number[];
	normals: number[];
	uvs: number[];
	zones: number[];
	indices: number[];
	vertexCount: number;
}

class ProceduralMeshBuilder {
	private data: BuilderMeshData = {
		positions: [],
		normals: [],
		uvs: [],
		zones: [],
		indices: [],
		vertexCount: 0
	};

	private pushVertex(p: Vec3Tuple, n: Vec3Tuple, u: number, v: number, zone: number): number {
		const idx = this.data.vertexCount++;
		this.data.positions.push(p[0], p[1], p[2]);
		this.data.normals.push(n[0], n[1], n[2]);
		this.data.uvs.push(u, v);
		this.data.zones.push(zone);
		return idx;
	}

	private static computeNormal(a: Vec3Tuple, b: Vec3Tuple, c: Vec3Tuple): Vec3Tuple {
		const ux = b[0] - a[0];
		const uy = b[1] - a[1];
		const uz = b[2] - a[2];
		const vx = c[0] - a[0];
		const vy = c[1] - a[1];
		const vz = c[2] - a[2];
		let nx = uy * vz - uz * vy;
		let ny = uz * vx - ux * vz;
		let nz = ux * vy - uy * vx;
		const len = Math.hypot(nx, ny, nz);
		if (len > 1e-6) {
			nx /= len;
			ny /= len;
			nz /= len;
		} else {
			nx = 0;
			ny = 1;
			nz = 0;
		}
		return [nx, ny, nz];
	}

	private static mirrorX(p: Vec3Tuple): Vec3Tuple {
		return [-p[0], p[1], p[2]];
	}

	public addTri(a: Vec3Tuple, b: Vec3Tuple, c: Vec3Tuple, zone: number): void {
		const n = ProceduralMeshBuilder.computeNormal(a, b, c);
		const i0 = this.pushVertex(a, n, 0, 0, zone);
		const i1 = this.pushVertex(b, n, 1, 0, zone);
		const i2 = this.pushVertex(c, n, 0.5, 1, zone);
		this.data.indices.push(i0, i1, i2);
	}

	public addMirroredTri(a: Vec3Tuple, b: Vec3Tuple, c: Vec3Tuple, zone: number): void {
		this.addTri(a, b, c, zone);
		this.addTri(
			ProceduralMeshBuilder.mirrorX(a),
			ProceduralMeshBuilder.mirrorX(c),
			ProceduralMeshBuilder.mirrorX(b),
			zone
		);
	}

	public addQuad(
		a: Vec3Tuple,
		b: Vec3Tuple,
		c: Vec3Tuple,
		d: Vec3Tuple,
		zone: number,
		uv0: [number, number] = [0, 0],
		uv1: [number, number] = [1, 0],
		uv2: [number, number] = [1, 1],
		uv3: [number, number] = [0, 1]
	): void {
		// Pick the triangle pair with better non-degenerate normal
		let n = ProceduralMeshBuilder.computeNormal(a, b, c);
		const areaCheck =
			Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) +
			Math.abs((b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1])) +
			Math.abs((b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]));
		if (areaCheck < 1e-6) {
			n = ProceduralMeshBuilder.computeNormal(a, c, d);
		}
		const i0 = this.pushVertex(a, n, uv0[0], uv0[1], zone);
		const i1 = this.pushVertex(b, n, uv1[0], uv1[1], zone);
		const i2 = this.pushVertex(c, n, uv2[0], uv2[1], zone);
		const i3 = this.pushVertex(d, n, uv3[0], uv3[1], zone);
		this.data.indices.push(i0, i1, i2, i0, i2, i3);
	}

	public addMirroredQuad(
		a: Vec3Tuple,
		b: Vec3Tuple,
		c: Vec3Tuple,
		d: Vec3Tuple,
		zone: number
	): void {
		this.addQuad(a, b, c, d, zone);
		this.addQuad(
			ProceduralMeshBuilder.mirrorX(a),
			ProceduralMeshBuilder.mirrorX(d),
			ProceduralMeshBuilder.mirrorX(c),
			ProceduralMeshBuilder.mirrorX(b),
			zone
		);
	}

	/**
	 * Adds a closed hexahedron defined by 8 corners:
	 * Front face (+Z): fbl, fbr, ftr, ftl (from +X=left, -X=right perspective)
	 * Back face (-Z):  bbl, bbr, btr, btl
	 * Winding assumes x(left) > x(right), y(top) > y(bottom), z(front) > z(back).
	 */
	public addPrism8(
		fbl: Vec3Tuple,
		fbr: Vec3Tuple,
		ftr: Vec3Tuple,
		ftl: Vec3Tuple,
		bbl: Vec3Tuple,
		bbr: Vec3Tuple,
		btr: Vec3Tuple,
		btl: Vec3Tuple,
		zone: number,
		topZone = zone,
		bottomZone = zone,
		frontZone = zone,
		backZone = zone
	): void {
		// Front (+Z): outward normal +Z => (fbr, fbl, ftl, ftr)
		this.addQuad(fbr, fbl, ftl, ftr, frontZone);
		// Back (-Z): outward normal -Z => (bbl, bbr, btr, btl)
		this.addQuad(bbl, bbr, btr, btl, backZone);
		// Left (+X): outward normal +X => (fbl, bbl, btl, ftl)
		this.addQuad(fbl, bbl, btl, ftl, zone);
		// Right (-X): outward normal -X => (bbr, fbr, ftr, btr)
		this.addQuad(bbr, fbr, ftr, btr, zone);
		// Top (+Y): outward normal +Y => (ftr, ftl, btl, btr)
		this.addQuad(ftr, ftl, btl, btr, topZone);
		// Bottom (-Y): outward normal -Y => (bbr, bbl, fbl, fbr)
		this.addQuad(bbr, bbl, fbl, fbr, bottomZone);
	}

	public addBox(
		cx: number,
		cy: number,
		cz: number,
		sx: number,
		sy: number,
		sz: number,
		zone: number,
		tiltX = 0,
		tiltY = 0,
		tiltZ = 0
	): void {
		const hx = sx * 0.5;
		const hy = sy * 0.5;
		const hz = sz * 0.5;
		const cX = Math.cos(tiltX);
		const sX = Math.sin(tiltX);
		const cY = Math.cos(tiltY);
		const sY = Math.sin(tiltY);
		const cZ = Math.cos(tiltZ);
		const sZ = Math.sin(tiltZ);

		const xform = (x: number, y: number, z: number): Vec3Tuple => {
			// Z -> X -> Y rotation
			const x1 = x * cZ - y * sZ;
			const y1 = x * sZ + y * cZ;
			const z1 = z;

			const x2 = x1;
			const y2 = y1 * cX - z1 * sX;
			const z2 = y1 * sX + z1 * cX;

			const x3 = x2 * cY + z2 * sY;
			const y3 = y2;
			const z3 = -x2 * sY + z2 * cY;

			return [cx + x3, cy + y3, cz + z3];
		};

		this.addPrism8(
			xform(+hx, -hy, +hz),
			xform(-hx, -hy, +hz),
			xform(-hx, +hy, +hz),
			xform(+hx, +hy, +hz),
			xform(+hx, -hy, -hz),
			xform(-hx, -hy, -hz),
			xform(-hx, +hy, -hz),
			xform(+hx, +hy, -hz),
			zone
		);
	}

	public addMirroredBox(
		cx: number,
		cy: number,
		cz: number,
		sx: number,
		sy: number,
		sz: number,
		zone: number,
		tiltX = 0,
		tiltY = 0,
		tiltZ = 0
	): void {
		this.addBox(cx, cy, cz, sx, sy, sz, zone, tiltX, tiltY, tiltZ);
		this.addBox(-cx, cy, cz, sx, sy, sz, zone, tiltX, -tiltY, -tiltZ);
	}

	/**
	 * Adds a surface of revolution around the X axis (used for wheels, rims, rings).
	 * `profile` is an array of [xOffset, radius] points ordered so outward normal faces out.
	 */
	public addLatheX(
		profile: [number, number][],
		radialSegs: number,
		zone: number,
		smoothRadial = true,
		treadNotchDepth = 0,
		treadStartIdx = -1,
		treadEndIdx = -1
	): void {
		const ringCount = profile.length;
		if (ringCount < 2) return;

		for (let p = 0; p < ringCount - 1; p++) {
			const [x0, r0Base] = profile[p];
			const [x1, r1Base] = profile[p + 1];
			const dx = x1 - x0;
			const dr = r1Base - r0Base;
			const segLen = Math.hypot(dx, dr) || 1.0;
			// Outward normal in (x, r) plane: rotate tangent (dx, dr) to (+dr, -dx) or (-dr, +dx)
			// Convention: profile progresses from outer-side (+X) -> tread -> inner-side (-X) (dx < 0 on tread => ny/nz outward = +r).
			// Tangent t = (dx, dr). Outward normal in (x,r) = (dr/L, -dx/L).
			const nxLocal = dr / segLen;
			const nrLocal = -dx / segLen;
			const isTread = treadNotchDepth > 0 && p >= treadStartIdx && p <= treadEndIdx;

			for (let s = 0; s < radialSegs; s++) {
				const a0 = (s / radialSegs) * Math.PI * 2.0;
				const a1 = ((s + 1) / radialSegs) * Math.PI * 2.0;
				const notch = isTread && s % 2 === 1 ? -treadNotchDepth : 0.0;
				const r0 = Math.max(0.001, r0Base + notch);
				const r1 = Math.max(0.001, r1Base + notch);

				const c0 = Math.cos(a0);
				const s0 = Math.sin(a0);
				const c1 = Math.cos(a1);
				const s1 = Math.sin(a1);

				const p00: Vec3Tuple = [x0, r0 * c0, r0 * s0];
				const p01: Vec3Tuple = [x0, r0 * c1, r0 * s1];
				const p11: Vec3Tuple = [x1, r1 * c1, r1 * s1];
				const p10: Vec3Tuple = [x1, r1 * c0, r1 * s0];

				if (smoothRadial && !isTread) {
					const n0: Vec3Tuple = [nxLocal, nrLocal * c0, nrLocal * s0];
					const n1: Vec3Tuple = [nxLocal, nrLocal * c1, nrLocal * s1];
					const u0 = s / radialSegs;
					const u1 = (s + 1) / radialSegs;
					const v0 = p / (ringCount - 1);
					const v1 = (p + 1) / (ringCount - 1);
					const i0 = this.pushVertex(p00, n0, u0, v0, zone);
					const i1 = this.pushVertex(p10, n0, u0, v1, zone);
					const i2 = this.pushVertex(p11, n1, u1, v1, zone);
					const i3 = this.pushVertex(p01, n1, u1, v0, zone);
					this.data.indices.push(i0, i1, i2, i0, i2, i3);
				} else {
					this.addQuad(p00, p10, p11, p01, zone);
				}
			}
		}
	}

	public build(): BufferGeometry {
		const geom = new BufferGeometry();
		geom.setAttribute('position', new BufferAttribute(new Float32Array(this.data.positions), 3));
		geom.setAttribute('normal', new BufferAttribute(new Float32Array(this.data.normals), 3));
		geom.setAttribute('uv', new BufferAttribute(new Float32Array(this.data.uvs), 2));
		geom.setAttribute('aZone', new BufferAttribute(new Float32Array(this.data.zones), 1));
		geom.setIndex(this.data.indices);
		geom.computeBoundingSphere();
		return geom;
	}
}

/* ============================================================================
   CUSTOM GLSL SHADERS FOR INTERCEPTOR CYBER WEDGE CAR
   ============================================================================ */

const interceptorCommonVert = /* glsl */ `
precision highp float;
attribute float aZone;
uniform float uPartZ;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying float vCarZ;
varying float vZone;
varying vec2 vUv;

void main() {
	vUv = uv;
	vZone = aZone;
	vLocalPos = position;
	vCarZ = position.z + uPartZ;

	vec4 worldPos = modelMatrix * vec4(position, 1.0);
	vWorldPos = worldPos.xyz;
	vWorldNormal = normalize(mat3(modelMatrix) * normal);

	gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const interceptorBodyFrag = /* glsl */ `
precision highp float;
uniform vec3 uVehicleColor;
uniform float uTime;
uniform float uSpeed;
uniform float uBoost;
uniform float uMaterialize;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying float vCarZ;
varying float vZone;
varying vec2 vUv;

// Procedural cyber-carbon micro-weave
float carbonWeave(vec2 p) {
	vec2 g = fract(p * 18.0);
	float checker = step(0.5, fract(floor(p.x * 18.0) * 0.5 + floor(p.y * 18.0) * 0.5));
	float stripe = mix(smoothstep(0.15, 0.85, g.x), smoothstep(0.15, 0.85, g.y), checker);
	return 0.86 + 0.14 * stripe;
}

// Synthetic neon cyberpunk sky & city horizon reflection
vec3 sampleCyberEnv(vec3 R, vec3 accent) {
	float h = clamp(R.y, -1.0, 1.0);
	// Horizon cyan/violet neon glow band
	float horizonBand = exp(-abs(h - 0.06) * 8.5);
	float upperSky = smoothstep(0.0, 0.85, h);
	float lowerFloor = smoothstep(0.0, -0.55, h);

	vec3 zenithCol = vec3(0.08, 0.09, 0.22);
	vec3 horizonCol = mix(vec3(0.26, 0.62, 0.85), accent * 0.85 + vec3(0.25), 0.28);
	vec3 floorCol = vec3(0.04, 0.04, 0.09);

	vec3 env = mix(horizonCol * 0.55, zenithCol, upperSky);
	env = mix(env, floorCol, lowerFloor);
	env += horizonCol * horizonBand * 0.82;

	// Subtle distant neon skyline glints in reflection
	float az = atan(R.z, R.x);
	float cityGlint = smoothstep(0.75, 0.99, sin(az * 9.0) * cos(az * 5.0 + 1.1));
	env += mix(vec3(0.25, 0.85, 1.0), vec3(0.95, 0.25, 0.78), 0.5 + 0.5 * sin(az * 3.0))
		* cityGlint * exp(-abs(h - 0.14) * 10.0) * 0.45;
	return env;
}

void main() {
	// Holographic back-to-front materialization scan slice
	float scanZ = mix(-4.20, 4.30, uMaterialize);
	if (uMaterialize < 0.999 && vCarZ > scanZ) {
		discard;
	}

	vec3 N = length(vWorldNormal) > 1e-4 ? normalize(vWorldNormal) : vec3(0.0, 1.0, 0.0);
	if (!gl_FrontFacing) N = -N;
	vec3 V = normalize(cameraPosition - vWorldPos);
	float NdotV = max(0.001, dot(N, V));
	float fresnel = pow(1.0 - NdotV, 3.2);
	vec3 R = reflect(-V, N);

	// Three-point cyber studio lighting (key sun + cyan rim + magenta back fill)
	vec3 Lkey = normalize(vec3(0.55, 0.82, 0.45));
	vec3 Lrim1 = normalize(vec3(-0.78, 0.36, -0.50));
	vec3 Lrim2 = normalize(vec3(0.42, 0.22, -0.88));

	float diffKey = max(0.0, dot(N, Lkey));
	float diffRim1 = max(0.0, dot(N, Lrim1));
	float diffRim2 = max(0.0, dot(N, Lrim2));

	vec3 Hkey = normalize(Lkey + V);
	vec3 Hrim1 = normalize(Lrim1 + V);

	// Height-based cavity AO (underside darker, upper wedge bright and readable)
	float ao = smoothstep(0.05, 1.45, vLocalPos.y) * 0.42 + 0.58;

	vec3 color;
	if (vZone < 0.5) {
		// ZONE 0: Glossy Satin Dark-Titanium Cyber Armor (linear-space PBR calibrated for ACES + sRGB)
		vec3 baseAlbedo = vec3(0.088, 0.102, 0.136);
		float maxCh = max(max(uVehicleColor.r, uVehicleColor.g), max(uVehicleColor.b, 0.001));
		vec3 vividAccent = mix(uVehicleColor, uVehicleColor / maxCh, 0.55);
		vec3 envRefl = sampleCyberEnv(R, vividAccent);

		float specBroad = pow(max(0.0, dot(N, Hkey)), 18.0) * 0.24;
		float specClear = pow(max(0.0, dot(N, Hkey)), 110.0) * 0.62;
		float specRim = pow(max(0.0, dot(N, Hrim1)), 32.0) * 0.26;

		vec3 ambient = baseAlbedo * (0.26 + 0.34 * max(0.0, N.y));
		vec3 direct = baseAlbedo * (diffKey * 0.88 + diffRim1 * 0.32 * vec3(0.50, 0.88, 1.0) + diffRim2 * 0.22 * vec3(0.95, 0.58, 1.0));
		vec3 specular = vec3(0.88, 0.95, 1.0) * (specBroad + specClear) + vec3(0.38, 0.85, 1.0) * specRim;

		color = (ambient + direct) * ao + envRefl * (0.14 + fresnel * 0.62) + specular;
		// Crisp iridescent player-color clearcoat sheen along grazing wedge creases
		color += vividAccent * fresnel * 0.38;

		// Subtle crisp cyber panel cutlines (hood & door seam grooves)
		float hoodCut = smoothstep(0.032, 0.0, abs(vLocalPos.z - 1.54)) * step(0.85, vLocalPos.y);
		float doorCut = smoothstep(0.028, 0.0, abs(vLocalPos.z + 0.45)) * step(0.40, vLocalPos.y) * step(1.15, abs(vLocalPos.x));
		color *= 1.0 - 0.48 * max(hoodCut, doorCut);

		// Subtle speedpad / high-speed energy wave sweeping down the wedge fuselage
		float speedFactor = clamp(uSpeed / 65.0, 0.0, 1.0);
		float wave = pow(max(0.0, sin(vCarZ * 1.35 + uTime * (4.5 + uBoost * 7.0))), 8.0);
		color += vividAccent * wave * (0.06 * speedFactor + 0.28 * uBoost) * (0.4 + 0.6 * fresnel);

		// Keep body paint cleanly below UnrealBloomPass threshold (0.88) for razor-sharp panels
		color = min(color, vec3(0.76));
	} else if (vZone < 1.5) {
		// ZONE 1: Deep Matte Obsidian-Carbon Fiber / Tires / Wheelhouses / Louvers / Diffuser
		float weave = carbonWeave(vLocalPos.xz + vec2(vLocalPos.y * 0.7, 0.0));
		vec3 baseAlbedo = vec3(0.016, 0.019, 0.028) * weave;
		vec3 envRefl = sampleCyberEnv(R, uVehicleColor);
		float spec = pow(max(0.0, dot(N, Hkey)), 36.0) * 0.14;

		color = baseAlbedo * (0.45 + diffKey * 0.68 + diffRim1 * 0.24) * ao;
		color += envRefl * (0.025 + fresnel * 0.16) + vec3(0.60, 0.78, 0.95) * spec;
		color = min(color, vec3(0.36));
	} else {
		// ZONE 2: Brushed Dark-Chrome Alloy (Turbo-Fan Wheel Spokes, Exhaust Bezels, Intake Strakes)
		vec3 baseAlbedo = vec3(0.16, 0.19, 0.25);
		vec3 envRefl = sampleCyberEnv(R, uVehicleColor);
		float spec = pow(max(0.0, dot(N, Hkey)), 56.0) * 0.72;
		float rimSpec = pow(max(0.0, dot(N, Hrim1)), 28.0) * 0.34;

		color = baseAlbedo * (0.34 + diffKey * 0.68) * ao;
		color += envRefl * (0.20 + fresnel * 0.46) + vec3(0.92, 0.96, 1.0) * spec + uVehicleColor * rimSpec * 0.38;
		color = min(color, vec3(0.80));
	}

	// Blazing plasma build scanline during materialization
	if (uMaterialize < 0.999) {
		float edgeDist = scanZ - vCarZ;
		if (edgeDist >= 0.0 && edgeDist < 0.24) {
			float band = 1.0 - edgeDist / 0.24;
			color += mix(uVehicleColor, vec3(0.65, 1.0, 1.0), 0.55) * band * band * 2.4;
		}
	}

	gl_FragColor = vec4(color, 1.0);
}
`;

const interceptorGlassFrag = /* glsl */ `
precision highp float;
uniform vec3 uVehicleColor;
uniform float uTime;
uniform float uMaterialize;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying float vCarZ;
varying float vZone;
varying vec2 vUv;

void main() {
	float scanZ = mix(-4.20, 4.30, uMaterialize);
	if (uMaterialize < 0.999 && vCarZ > scanZ) {
		discard;
	}

	vec3 N = length(vWorldNormal) > 1e-4 ? normalize(vWorldNormal) : vec3(0.0, 1.0, 0.0);
	if (!gl_FrontFacing) N = -N;
	vec3 V = normalize(cameraPosition - vWorldPos);
	float NdotV = max(0.001, dot(N, V));
	float fresnel = pow(1.0 - NdotV, 2.4);
	vec3 R = reflect(-V, N);

	vec3 Lkey = normalize(vec3(0.55, 0.85, 0.45));
	vec3 Hkey = normalize(Lkey + V);
	float specSharp = pow(max(0.0, dot(N, Hkey)), 120.0) * 0.72;
	float specWide = pow(max(0.0, dot(N, Hkey)), 20.0) * 0.16;

	// Deep smoked obsidian-indigo cockpit glass
	vec3 glassBase = vec3(0.025, 0.045, 0.095);

	// Sweeping neon horizon reflection streak across the raked wedge windshield
	float horizonStreak = exp(-abs(R.y - 0.10) * 9.0);
	vec3 skyRefl = mix(vec3(0.12, 0.42, 0.72), vec3(0.75, 0.22, 0.75), 0.5 + 0.5 * sin(R.x * 2.5));
	vec3 refl = skyRefl * horizonStreak * 0.58 + vec3(0.08, 0.12, 0.24) * smoothstep(-0.1, 0.7, R.y);

	// Subtle cyber HUD micro-scanline sheen inside the canopy
	float hudScan = smoothstep(0.86, 1.0, sin(vLocalPos.z * 32.0 - uTime * 2.2)) * 0.06;
	vec3 hudTint = mix(vec3(0.25, 0.90, 1.0), uVehicleColor, 0.45) * (hudScan + fresnel * 0.18);

	vec3 color = glassBase + refl * (0.28 + fresnel * 0.65) + vec3(0.88, 0.96, 1.0) * (specSharp + specWide) + hudTint;
	color = min(color, vec3(0.84));

	if (uMaterialize < 0.999) {
		float edgeDist = scanZ - vCarZ;
		if (edgeDist >= 0.0 && edgeDist < 0.24) {
			float band = 1.0 - edgeDist / 0.24;
			color += vec3(0.7, 1.0, 1.0) * band * band * 2.4;
		}
	}

	gl_FragColor = vec4(color, 1.0);
}
`;

const interceptorNeonFrag = /* glsl */ `
precision highp float;
uniform vec3 uVehicleColor;
uniform float uTime;
uniform float uSpeed;
uniform float uBoost;
uniform float uBrake;
uniform float uMaterialize;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying float vCarZ;
varying float vZone;
varying vec2 vUv;

void main() {
	float scanZ = mix(-4.20, 4.30, uMaterialize);
	if (uMaterialize < 0.999 && vCarZ > scanZ) {
		discard;
	}

	float speedNorm = clamp(uSpeed / 65.0, 0.0, 1.0);
	// Preserve pure saturated player hue (lifts deeper linear blues/greens cleanly without washing white)
	float maxCh = max(max(uVehicleColor.r, uVehicleColor.g), max(uVehicleColor.b, 0.001));
	vec3 vividPlayer = mix(uVehicleColor, uVehicleColor / maxCh, 0.55);
	vec3 color;

	if (vZone < 0.5) {
		// NEON 0: Pure vivid player-colored signature trim, tailbar, wheel rim rings, louvers, wing endplates
		float pulse = 0.94 + 0.06 * sin(uTime * 3.8 + vCarZ * 0.9);
		vec3 coreCol = mix(vividPlayer, vec3(1.0), 0.05 + 0.14 * uBoost);
		color = coreCol * (2.15 + 0.35 * speedNorm + 0.65 * uBoost) * pulse;
	} else if (vZone < 1.5) {
		// NEON 1: Razor front cyber headlight blade (blazing ice-white/cyan LED slits)
		float edgeFade = smoothstep(1.32, 0.72, abs(vLocalPos.x));
		vec3 headCol = mix(mix(vec3(0.65, 0.95, 1.0), vividPlayer, 0.25), vec3(0.96, 0.99, 1.0), edgeFade);
		color = headCol * (2.35 + 0.45 * uBoost);
	} else if (vZone < 2.5) {
		// NEON 2: Always-on crimson-red rear tail lights with HDR bloom
		color = vec3(3.4, 0.012, 0.06) * (1.0 + 0.35 * uBrake);
	} else if (vZone < 3.5) {
		// NEON 3: Underglow skirt emitter strip (vivid player color reflection halo on floor)
		float pulse = 0.92 + 0.08 * sin(uTime * 3.2 - vCarZ * 1.4);
		color = vividPlayer * (1.65 + 0.35 * uBoost) * pulse;
	} else {
		// NEON 4: Rear brake lights (dark smoked crimson lens when off -> blazing blooming red when braking)
		vec3 offCol = vec3(0.14, 0.004, 0.008);
		vec3 onCol = vec3(6.2, 0.03, 0.10);
		color = mix(offCol, onCol, uBrake);
	}

	gl_FragColor = vec4(color, 1.0);
}
`;

const interceptorWireFrag = /* glsl */ `
precision highp float;
uniform vec3 uVehicleColor;
uniform float uMaterialize;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying float vCarZ;
varying float vZone;
varying vec2 vUv;

void main() {
	float scanZ = mix(-4.20, 4.30, uMaterialize);
	// Show holographic wireframe only ahead of the materialization build beam
	if (vCarZ < scanZ - 0.12) {
		discard;
	}
	float alpha = clamp((1.0 - uMaterialize) * 1.25 + 0.25, 0.0, 0.95);
	vec3 wireCol = mix(vec3(0.15, 1.05, 1.35), uVehicleColor * 1.2, 0.35);
	gl_FragColor = vec4(wireCol, alpha);
}
`;

/* ============================================================================
   GEOMETRY CONSTRUCTION
   ============================================================================ */

interface InterceptorSharedGeometries {
	bodyGeom: BufferGeometry;
	glassGeom: BufferGeometry;
	neonGeom: BufferGeometry;
	frontWheelBodyGeom: BufferGeometry;
	frontWheelNeonGeom: BufferGeometry;
	rearWheelBodyGeom: BufferGeometry;
	rearWheelNeonGeom: BufferGeometry;
}

let sCachedGeoms: InterceptorSharedGeometries | null = null;

function buildWheelGeometries(
	radius: number,
	width: number,
	outerSideSign: 1 | -1
): { bodyGeom: BufferGeometry; neonGeom: BufferGeometry } {
	const body = new ProceduralMeshBuilder();
	const neon = new ProceduralMeshBuilder();
	const hw = width * 0.5;
	const s = outerSideSign; // +1 for +X left wheels (outer face is +hw), -1 for -X right wheels (outer face is -hw)

	// Tire + recessed barrel profile along X (from outer-side to inner-side in +X -> -X order so outward normals face out!)
	const rRim = radius * 0.72;
	const rLip = radius * 0.77;
	const rShoulder = radius * 0.96;
	const rInnerHub = radius * 0.24;
	const dishDepth = width * 0.34;

	// Build tire profile symmetrically: always progress from +X to -X so addLatheX normals point outward
	const tireProfile: [number, number][] = [
		[+hw * 0.96, rRim],
		[+hw, rLip],
		[+hw, rShoulder],
		[+hw * 0.84, radius],
		[+hw * 0.30, radius],
		[-hw * 0.30, radius],
		[-hw * 0.84, radius],
		[-hw, rShoulder],
		[-hw, rLip],
		[-hw * 0.96, rRim]
	];
	// Zone 1 = dark matte cyber tire rubber, subtle tread notches on center segments 3..5
	body.addLatheX(tireProfile, 24, 1.0, true, 0.012, 3, 5);

	// Inner dark wheel barrel & hub recess (Zone 1)
	const barrelProfile: [number, number][] =
		s > 0
			? [
					[-hw * 0.96, rRim],
					[-hw * 0.55, rInnerHub],
					[+hw * 0.96 - dishDepth, rInnerHub],
					[+hw * 0.96 - dishDepth, rRim * 0.96],
					[+hw * 0.96, rRim]
				]
			: [
					[-hw * 0.96, rRim],
					[-hw * 0.96 + dishDepth, rRim * 0.96],
					[-hw * 0.96 + dishDepth, rInnerHub],
					[+hw * 0.55, rInnerHub],
					[+hw * 0.96, rRim]
				];
	body.addLatheX(barrelProfile, 20, 1.0, true);

	// Outer face alloy rim lip & center-lock hubcap (Zone 2 = brushed chrome-alloy)
	const faceX = s * (hw * 0.92);
	const dishX = s * (hw * 0.92 - dishDepth * 0.78);
	const hubProfile: [number, number][] =
		s > 0
			? [
					[faceX, rInnerHub * 0.95],
					[faceX + 0.03, rInnerHub * 0.55],
					[faceX + 0.04, 0.005]
				]
			: [
					[faceX - 0.04, 0.005],
					[faceX - 0.03, rInnerHub * 0.55],
					[faceX, rInnerHub * 0.95]
				];
	body.addLatheX(hubProfile, 12, 2.0, false);

	// 5 directional sculpted cyber turbine spokes (Zone 2 alloy) + thin glowing neon spoke inlays
	const spokeCount = 5;
	const spokeInnerR = radius * 0.24;
	const spokeOuterR = radius * 0.72;
	const spokeLen = spokeOuterR - spokeInnerR;
	const spokeMidR = (spokeInnerR + spokeOuterR) * 0.5;
	const spokeThickX = width * 0.14;
	const spokeWidth = radius * 0.15;

	for (let i = 0; i < spokeCount; i++) {
		const angle = (i / spokeCount) * Math.PI * 2.0;
		const cy = Math.cos(angle) * spokeMidR;
		const cz = Math.sin(angle) * spokeMidR;
		// Spoke box oriented radially in YZ plane (tiltX rotates around X axis)
		body.addBox(
			(faceX + dishX) * 0.5,
			cy,
			cz,
			spokeThickX,
			spokeLen,
			spokeWidth,
			2.0,
			angle + 0.18 * s,
			0,
			0
		);

		// Crisp neon micro-accent bar along each turbine spoke so spin reads clearly at all speeds!
		const neonR = radius * 0.49;
		neon.addBox(
			faceX - s * 0.015,
			Math.cos(angle) * neonR,
			Math.sin(angle) * neonR,
			0.032,
			spokeLen * 0.76,
			0.034,
			0.0,
			angle + 0.18 * s,
			0,
			0
		);
	}

	// Iconic glowing player-color outer neon wheel rim ring + inner hub halo ring (bold Tron wheel halo!)
	const ringX0 = s > 0 ? hw + 0.026 : -hw + 0.016;
	const ringX1 = s > 0 ? hw - 0.016 : -hw - 0.026;
	const outerNeonProfile: [number, number][] = [
		[ringX0, radius * 0.67],
		[ringX0, radius * 0.80],
		[ringX1, radius * 0.80],
		[ringX1, radius * 0.67]
	];
	neon.addLatheX(outerNeonProfile, 24, 0.0, true);

	const innerNeonProfile: [number, number][] = [
		[faceX + s * 0.028, radius * 0.17],
		[faceX + s * 0.028, radius * 0.26],
		[faceX - s * 0.008, radius * 0.26],
		[faceX - s * 0.008, radius * 0.17]
	];
	neon.addLatheX(innerNeonProfile, 16, 0.0, true);

	return {
		bodyGeom: body.build(),
		neonGeom: neon.build()
	};
}

/**
 * Adds a crisp flared hexagonal Cyberpunk fender arch wrapping cleanly around a wheel
 * with genuine open wheelhouse cavity and recessed dark inner shroud.
 */
function addMirroredFenderArch(
	body: ProceduralMeshBuilder,
	neon: ProceduralMeshBuilder,
	axleZ: number,
	wheelCenterY: number,
	archInnerR: number,
	archOuterR: number,
	innerWallX: number,
	archFlareX: number,
	shoulderX: number,
	shoulderYFront: number,
	shoulderYPeak: number,
	shoulderYBack: number,
	lowerZFront: number,
	lowerZBack: number
): Vec3Tuple[] {
	const segs = 8;
	const startAng = -0.14; // slightly below axle line front
	const endAng = Math.PI + 0.14; // slightly below axle line back
	const lipDepth = 0.10;
	const floorY = 0.26;

	const innerPts: Vec3Tuple[] = [];
	const flarePts: Vec3Tuple[] = [];
	const outerRimPts: Vec3Tuple[] = [];
	const shoulderPts: Vec3Tuple[] = [];

	for (let i = 0; i <= segs; i++) {
		const t = i / segs;
		const ang = startAng + (endAng - startAng) * t;
		const cosA = Math.cos(ang); // +1 front (+Z), -1 rear (-Z)
		const sinA = Math.sin(ang); // +1 top (+Y)

		const iy = Math.max(floorY, wheelCenterY + sinA * archInnerR);
		const iz = axleZ + cosA * archInnerR;

		const oy = Math.max(floorY, wheelCenterY + sinA * archOuterR);
		const oz = axleZ + cosA * archOuterR;

		// Smoothly interpolate shoulder height along Z from front corner -> top peak -> rear corner
		const sz = i === 0 ? lowerZFront : i === segs ? lowerZBack : oz;
		const zFrac = Math.max(0.0, Math.min(1.0, (lowerZFront - sz) / Math.max(1e-4, lowerZFront - lowerZBack)));
		const targetSy =
			zFrac <= 0.5
				? shoulderYFront + (shoulderYPeak - shoulderYFront) * (zFrac * 2.0)
				: shoulderYPeak + (shoulderYBack - shoulderYPeak) * ((zFrac - 0.5) * 2.0);
		const sy = Math.max(oy + 0.05, targetSy);

		innerPts.push([innerWallX, iy, iz]);
		flarePts.push([archFlareX - lipDepth, iy, iz]);
		outerRimPts.push([archFlareX, oy, oz]);
		shoulderPts.push([shoulderX, sy, sz]);
	}

	for (let i = 0; i < segs; i++) {
		// 1. Dark inner wheelhouse shroud lining (connects innerWallX to arch lip, facing inward toward wheel)
		body.addMirroredQuad(innerPts[i], innerPts[i + 1], flarePts[i + 1], flarePts[i], 1.0);

		// 2. Crisp beveled obsidian fender lip face (connects arch opening to flared outer arch rim)
		body.addMirroredQuad(flarePts[i], flarePts[i + 1], outerRimPts[i + 1], outerRimPts[i], 1.0);

		// 3. Sculpted titanium fender flare cheek (connects outer arch rim up to upper fender shoulder ridge)
		body.addMirroredQuad(outerRimPts[i], outerRimPts[i + 1], shoulderPts[i + 1], shoulderPts[i], 0.0);
	}

	// Front & back outer lower skirts closing the corner between the outer arch flare and the shoulder
	body.addMirroredTri(
		outerRimPts[0],
		shoulderPts[0],
		[archFlareX - 0.04, floorY, lowerZFront],
		0.0
	);
	body.addMirroredTri(
		outerRimPts[segs],
		[archFlareX - 0.04, floorY, lowerZBack],
		shoulderPts[segs],
		0.0
	);

	// Front & back wheelwell vertical bulkhead caps so no hollow interior is ever visible
	body.addMirroredQuad(
		[innerWallX, floorY, innerPts[0][2]],
		[archFlareX - lipDepth, floorY, flarePts[0][2]],
		flarePts[0],
		innerPts[0],
		1.0
	);
	body.addMirroredQuad(
		[archFlareX - lipDepth, floorY, flarePts[segs][2]],
		[innerWallX, floorY, innerPts[segs][2]],
		innerPts[segs],
		flarePts[segs],
		1.0
	);

	// Close the back wall of the wheelhouse at x = innerWallX
	const hubBack: Vec3Tuple = [innerWallX, wheelCenterY, axleZ];
	for (let i = 0; i < segs; i++) {
		body.addMirroredTri(hubBack, innerPts[i + 1], innerPts[i], 1.0);
	}

	// Crisp glowing player-color neon fender-arch accent running cleanly over the flared arch crown
	for (let i = 1; i < segs - 1; i++) {
		const a0 = outerRimPts[i];
		const a1 = outerRimPts[i + 1];
		const b0: Vec3Tuple = [a0[0] + 0.022, a0[1] + 0.052, a0[2]];
		const b1: Vec3Tuple = [a1[0] + 0.022, a1[1] + 0.052, a1[2]];
		const c0: Vec3Tuple = [a0[0] + 0.016, a0[1] - 0.008, a0[2]];
		const c1: Vec3Tuple = [a1[0] + 0.016, a1[1] - 0.008, a1[2]];
		neon.addMirroredQuad(c0, c1, b1, b0, 0.0);
	}

	return shoulderPts;
}

function buildInterceptorGeometries(): InterceptorSharedGeometries {
	const body = new ProceduralMeshBuilder();
	const glass = new ProceduralMeshBuilder();
	const neon = new ProceduralMeshBuilder();

	/* -----------------------------------------------------------------------
	   1. LOWER CHASSIS BELLY, FRONT CHIN SPLITTER & REAR VENTURI DIFFUSER
	   (zone 1.0 = matte obsidian carbon fiber)
	   ----------------------------------------------------------------------- */
	// Central underbody spine spanning full length, narrow enough inside wheel bays to clear tires cleanly
	body.addPrism8(
		[+0.94, 0.22, +3.96],
		[-0.94, 0.22, +3.96],
		[-0.94, 0.50, +3.96],
		[+0.94, 0.50, +3.96],
		[+0.92, 0.22, -3.66],
		[-0.92, 0.22, -3.66],
		[-0.92, 0.62, -3.66],
		[+0.92, 0.62, -3.66],
		1.0
	);

	// Protruding Front Chin Aero Splitter (+Z nose blade)
	body.addPrism8(
		[+1.42, 0.19, +4.12],
		[-1.42, 0.19, +4.12],
		[-1.40, 0.26, +4.08],
		[+1.40, 0.26, +4.08],
		[+1.52, 0.22, +3.14],
		[-1.52, 0.22, +3.14],
		[-1.50, 0.30, +3.14],
		[+1.50, 0.30, +3.14],
		1.0
	);

	// Front Splitter Vertical Dive-Plane End Winglets
	body.addMirroredBox(1.44, 0.33, 3.68, 0.07, 0.24, 0.78, 1.0, 0.0, -0.08, -0.10);

	// Center Door Sill / Side Rocker Blades between Front & Rear Wheel Arches (z = -1.36 .. +1.50)
	body.addMirroredBox(1.28, 0.27, 0.07, 0.68, 0.10, 2.86, 1.0);

	// Sculpted Rear Venturi Diffuser rising under the Kammback tail
	body.addPrism8(
		[+1.54, 0.22, -3.02],
		[-1.54, 0.22, -3.02],
		[-1.54, 0.64, -3.02],
		[+1.54, 0.64, -3.02],
		[+1.58, 0.42, -3.76],
		[-1.58, 0.42, -3.76],
		[-1.58, 0.74, -3.72],
		[+1.58, 0.74, -3.72],
		1.0
	);

	// 6 Razor-Sharp Vertical Aero Diffuser Strakes (Zone 2 brushed alloy edges)
	for (const fx of [0.34, 0.86, 1.38]) {
		body.addMirroredBox(fx, 0.40, -3.50, 0.055, 0.38, 0.56, 2.0, 0.18, 0, 0);
	}

	/* -----------------------------------------------------------------------
	   2. FOUR FLARED POLYGONAL CYBERPUNK FENDER ARCHES (REAL OPEN WHEEL WELLS!)
	   Built first so the hood & rear haunch decks stitch 100% watertight onto shoulderPts!
	   ----------------------------------------------------------------------- */
	// Front wheel arches: center y=0.64, z=+2.24, wheel R=0.64 => arch inner R=0.74 (0.10 clearance!)
	const frontArchShoulder = addMirroredFenderArch(
		body,
		neon,
		FRONT_AXLE_Z,
		INTERCEPTOR_FRONT_WHEEL_R,
		0.74,
		0.84,
		1.02,
		1.68,
		1.38,
		0.96,
		1.48,
		1.44,
		3.02,
		1.48
	);

	// Rear wheel arches: center y=0.72, z=-2.18, wheel R=0.72 => arch inner R=0.82 (0.10 clearance!)
	const rearArchShoulder = addMirroredFenderArch(
		body,
		neon,
		REAR_AXLE_Z,
		INTERCEPTOR_REAR_WHEEL_R,
		0.82,
		0.94,
		0.98,
		1.78,
		1.48,
		1.72,
		1.78,
		1.76,
		-1.30,
		-3.04
	);

	/* -----------------------------------------------------------------------
	   3. MAIN WEDGE FRONT NOSE, WATERTIGHT HOOD & FRONT QUARTER PANELS
	   ----------------------------------------------------------------------- */
	// Razor-low nose wedge cap (z = +4.06 -> +3.02)
	const nTipC: Vec3Tuple = [0, 0.54, 4.06];
	const nTipI: Vec3Tuple = [0.76, 0.52, 4.02];
	const nTipO: Vec3Tuple = [1.34, 0.48, 3.88];
	const nLowO: Vec3Tuple = [1.44, 0.34, 3.80];
	const nLowBot: Vec3Tuple = [1.42, 0.23, 3.84];

	const nMidC: Vec3Tuple = [0, 0.84, 3.02];
	const nMidI: Vec3Tuple = [0.68, 0.88, 3.02];
	const nMidO: Vec3Tuple = frontArchShoulder[0]; // exact shared vertex with front arch!
	const nMidSide: Vec3Tuple = [1.64, 0.78, 3.00];
	const nMidBot: Vec3Tuple = [1.56, 0.26, 3.02];

	// Center hood wedge (recessed central channel flanked by raised fender shoulders!)
	body.addMirroredQuad(nTipC, nTipI, nMidI, nMidC, 0.0);
	body.addMirroredQuad(nTipI, nTipO, nMidO, nMidI, 0.0);
	// Outer front nose cheek bevel down to chin splitter
	body.addMirroredQuad(nTipO, nLowO, nMidSide, nMidO, 0.0);
	body.addMirroredQuad(nLowO, nLowBot, nMidBot, nMidSide, 0.0);
	// Close seam between nMidO, nMidSide and outer front arch corner
	body.addMirroredTri(nMidSide, nMidBot, [1.64, 0.26, 3.02], 0.0);

	// Recessed dark front nose visor grille cavity behind the razor brow
	body.addQuad(
		[-1.34, 0.28, 3.90],
		[+1.34, 0.28, 3.90],
		[+1.34, 0.49, 3.90],
		[-1.34, 0.49, 3.90],
		1.0
	);
	// Front chin brow overhang connecting nose tip back into the headlight cavity
	body.addMirroredQuad(nTipI, [0.76, 0.47, 3.94], [1.34, 0.46, 3.90], nTipO, 1.0);
	body.addMirroredQuad(nTipC, [0, 0.48, 3.96], [0.76, 0.47, 3.94], nTipI, 1.0);

	// Mid-Hood Section stitched 100% WATERTIGHT onto EVERY frontArchShoulder[0..8] vertex!
	for (let i = 0; i < frontArchShoulder.length - 1; i++) {
		const s0 = frontArchShoulder[i];
		const s1 = frontArchShoulder[i + 1];
		const f0 = Math.max(0.0, Math.min(1.0, (3.02 - s0[2]) / (3.02 - 1.48)));
		const f1 = Math.max(0.0, Math.min(1.0, (3.02 - s1[2]) / (3.02 - 1.48)));

		const c0: Vec3Tuple = [0, 0.84 + f0 * (1.30 - 0.84), s0[2]];
		const c1: Vec3Tuple = [0, 0.84 + f1 * (1.30 - 0.84), s1[2]];
		const m0: Vec3Tuple = [0.68, 0.88 + f0 * (1.32 - 0.88), s0[2]];
		const m1: Vec3Tuple = [0.68, 0.88 + f1 * (1.32 - 0.88), s1[2]];

		body.addMirroredQuad(c0, m0, m1, c1, 0.0);
		body.addMirroredQuad(m0, s0, s1, m1, 0.0);
	}

	// Recessed NACA Hood Heat-Extractor Vent (centered on front hood, z = +2.10..+2.90)
	body.addBox(0, 1.06, 2.48, 0.84, 0.08, 0.78, 1.0, -0.26, 0, 0);
	for (const vz of [2.24, 2.48, 2.72]) {
		body.addBox(0, 1.11 - (vz - 2.24) * 0.26, vz, 0.78, 0.035, 0.09, 2.0, -0.46, 0, 0);
	}

	/* -----------------------------------------------------------------------
	   4. SCULPTED WAIST DOORS, DEEP SIDE INTAKE SCOOPS & MUSCULAR REAR HAUNCHES
	   ----------------------------------------------------------------------- */
	// Front door trailing shoulder -> sculpted inward waist -> dramatic flared rear haunch scoop
	const dFrontTop: Vec3Tuple = frontArchShoulder[frontArchShoulder.length - 1]; // exact shared vertex!
	const dFrontMid: Vec3Tuple = [1.66, 1.08, 1.48];
	const dFrontBot: Vec3Tuple = [1.58, 0.28, 1.48];

	const dMidTop: Vec3Tuple = [1.34, 1.50, -0.35];
	const dMidCrease: Vec3Tuple = [1.46, 1.02, -0.45]; // tucks INWARD ahead of rear intake!
	const dMidBot: Vec3Tuple = [1.56, 0.28, -0.45];

	const dIntakeBackTop: Vec3Tuple = [1.34, 1.56, -1.28];
	const dIntakeBackMid: Vec3Tuple = [1.36, 0.98, -1.32];
	const dIntakeBackBot: Vec3Tuple = [1.54, 0.28, -1.32];

	// Sculpted door upper & lower facets (+X outward)
	body.addMirroredQuad(dFrontTop, dFrontMid, dMidCrease, dMidTop, 0.0);
	body.addMirroredQuad(dFrontMid, dFrontBot, dMidBot, dMidCrease, 0.0);

	// Deep recessed dark side air-intake maw (Testarossa / Countach / Quadra side scoop!)
	body.addMirroredQuad(dMidTop, dMidCrease, dIntakeBackMid, dIntakeBackTop, 1.0);
	body.addMirroredQuad(dMidCrease, dMidBot, dIntakeBackBot, dIntakeBackMid, 1.0);

	// Flared outer intake shroud cowl wrapping smoothly into the muscular rear fender!
	const rHaunchFrontTop: Vec3Tuple = rearArchShoulder[0]; // exact shared vertex!
	const rHaunchFrontMid: Vec3Tuple = [1.76, 1.18, -1.30];
	const rHaunchFrontBot: Vec3Tuple = [1.70, 0.30, -1.32];

	// Forward-facing open intake scoop cheek (+Z outward dark interior recess)
	body.addMirroredQuad(dIntakeBackMid, rHaunchFrontMid, rHaunchFrontTop, dIntakeBackTop, 1.0);
	body.addMirroredQuad(dIntakeBackBot, rHaunchFrontBot, rHaunchFrontMid, dIntakeBackMid, 1.0);

	// Connect top of door waist smoothly up onto the rear haunch intake brow (+Y outward)
	body.addMirroredTri(dMidTop, rHaunchFrontTop, dIntakeBackTop, 0.0);
	// Twin horizontal brushed-alloy Testarossa/Cyber intake aero strakes inside each side scoop
	body.addMirroredBox(1.52, 0.72, -0.92, 0.30, 0.048, 0.76, 2.0, 0.04, 0.14, 0);
	body.addMirroredBox(1.52, 1.06, -0.96, 0.30, 0.048, 0.80, 2.0, 0.04, 0.14, 0);

	// Rear Quarter Panels behind rear wheel arch (z = -3.04 -> -3.72, +X outward)
	const rArchBackTop: Vec3Tuple = rearArchShoulder[rearArchShoulder.length - 1]; // exact shared vertex!
	const rArchBackMid: Vec3Tuple = [1.76, 1.24, -3.04];
	const rArchBackBot: Vec3Tuple = [1.66, 0.34, -3.06];

	const rTailTopO: Vec3Tuple = [1.44, 1.78, -3.70];
	const rTailMidO: Vec3Tuple = [1.66, 1.24, -3.70];
	const rTailBotO: Vec3Tuple = [1.58, 0.64, -3.72];

	body.addMirroredQuad(rArchBackTop, rArchBackMid, rTailMidO, rTailTopO, 0.0);
	body.addMirroredQuad(rArchBackMid, rArchBackBot, rTailBotO, rTailMidO, 0.0);

	// Upper rear haunch deck stitched 100% WATERTIGHT onto EVERY rearArchShoulder[0..8] vertex!
	for (let i = 0; i < rearArchShoulder.length - 1; i++) {
		const s0 = rearArchShoulder[i];
		const s1 = rearArchShoulder[i + 1];
		const f0 = Math.max(0.0, Math.min(1.0, (-1.30 - s0[2]) / (-1.30 - -3.04)));
		const f1 = Math.max(0.0, Math.min(1.0, (-1.30 - s1[2]) / (-1.30 - -3.04)));
		const in0: Vec3Tuple = [1.14, 1.84 - f0 * 0.03, s0[2]];
		const in1: Vec3Tuple = [1.14, 1.84 - f1 * 0.03, s1[2]];
		body.addMirroredQuad(in0, s0, s1, in1, 0.0);
	}
	const rHaunchInnerF: Vec3Tuple = [1.14, 1.84, -1.30];
	const rHaunchInnerEnd: Vec3Tuple = [1.14, 1.81, -3.04];
	const rHaunchInnerB: Vec3Tuple = [1.14, 1.80, -3.70];
	body.addMirroredQuad(rHaunchInnerEnd, rArchBackTop, rTailTopO, rHaunchInnerB, 0.0);

	// Door beltline inner deck bridging door shoulder flush to cockpit sill (eliminates side window gap!)
	body.addMirroredQuad([1.14, 1.40, 1.44], dFrontTop, dMidTop, [1.08, 1.56, -0.84], 0.0);
	body.addMirroredQuad([1.08, 1.56, -0.84], dMidTop, rHaunchFrontTop, rHaunchInnerF, 0.0);

	/* -----------------------------------------------------------------------
	   5. CABIN ROOF, RAKERED A-PILLARS, FLYING BUTTRESSES & LOUVERED ENGINE BAY
	   (Central spine stays y >= 1.84 for |x| <= 0.78, z in [-3.72, 0] so 1.75m
	    light trail sits 100% inside chassis and erupts cleanly from tail!)
	   ----------------------------------------------------------------------- */
	const roofFrontC: Vec3Tuple = [0, 2.20, 0.06];
	const roofFrontO: Vec3Tuple = [0.76, 2.16, 0.02];
	const roofRearC: Vec3Tuple = [0, 2.22, -0.96];
	const roofRearO: Vec3Tuple = [0.80, 2.18, -0.98];

	// Sleek slightly crowned central roof panel (+Y outward)
	body.addMirroredQuad(roofFrontC, roofFrontO, roofRearO, roofRearC, 0.0);

	// Slim metallic roof-edge rails & raked A-pillars framing the cyber canopy
	const aBaseO: Vec3Tuple = [1.12, 1.38, 1.52];
	const aBaseI: Vec3Tuple = [1.02, 1.35, 1.54];
	const aTopI: Vec3Tuple = [0.68, 2.14, 0.06];
	body.addMirroredQuad(aBaseI, aBaseO, roofFrontO, aTopI, 1.0);
	body.addMirroredQuad(aBaseO, [1.18, 1.40, 1.46], [0.84, 2.12, -0.02], roofFrontO, 0.0);

	// Side blade cyber-mirrors at A-pillar base
	body.addMirroredBox(1.32, 1.42, 1.12, 0.34, 0.075, 0.16, 0.0, 0.0, -0.22, 0.12);
	body.addMirroredBox(1.16, 1.36, 1.16, 0.16, 0.09, 0.08, 1.0, 0, -0.2, -0.35);

	// Twin Sculpted Flying Buttresses sweeping from rear roof pillars to tail deck
	const buttTopF: Vec3Tuple = [0.80, 2.18, -0.98];
	const buttTopB: Vec3Tuple = [1.12, 1.84, -3.68];
	const buttInF: Vec3Tuple = [0.72, 2.14, -0.98];
	const buttInB: Vec3Tuple = [0.76, 1.86, -3.68];
	const buttOutF: Vec3Tuple = [1.06, 1.56, -0.82];
	const buttOutB: Vec3Tuple = [1.44, 1.78, -3.70];

	// Buttress top crest (+Y outward)
	body.addMirroredQuad(buttInF, buttTopF, buttTopB, buttInB, 0.0);
	// Buttress outer cheek down onto rear haunch (+X/+Y outward)
	body.addMirroredQuad(buttTopF, buttOutF, buttOutB, buttTopB, 0.0);
	// Buttress inner dark wall dropping into the recessed louvered engine bay (-X facing inward)
	body.addMirroredQuad(buttInF, buttInB, [0.76, 1.80, -3.68], [0.72, 1.82, -0.98], 1.0);

	// Solid recessed engine-bay floor & sealed rear bulkhead (y = 1.82..1.86 > 1.75 TRAIL_HEIGHT!)
	// Encloses the entire central rear volume so the light wall emerges ONLY out the rear fascia!
	body.addPrism8(
		[+0.88, 0.50, +0.20],
		[-0.88, 0.50, +0.20],
		[-0.78, 1.86, +0.20],
		[+0.78, 1.86, +0.20],
		[+0.84, 0.62, -3.68],
		[-0.84, 0.62, -3.68],
		[-0.78, 1.84, -3.68],
		[+0.78, 1.84, -3.68],
		1.0
	);

	// 6 Sharp Angled Obsidian-Carbon Engine Deck Louvers hovering above the glowing core
	for (let i = 0; i < 6; i++) {
		const t = i / 5;
		const lz = -1.24 - t * 2.16;
		const ly = 2.08 - t * 0.20;
		const lw = 1.44 + t * 0.06;
		body.addBox(0, ly, lz, lw, 0.055, 0.28, 1.0, 0.24, 0, 0);
		// Subtle metallic silver trailing edge on each louver slat
		body.addBox(0, ly + 0.025, lz - 0.12, lw - 0.04, 0.022, 0.045, 2.0, 0.24, 0, 0);
	}

	/* -----------------------------------------------------------------------
	   6. REAR KAMMBACK FASCIA, TAIL-LAMP GRILLE & TWIN THRUSTER BEZELS
	   ----------------------------------------------------------------------- */
	// Upper rear deck trailing lip bridging across the tail above the lightbar
	body.addQuad(
		[+1.44, 1.78, -3.70],
		[-1.44, 1.78, -3.70],
		[-1.44, 1.84, -3.66],
		[+1.44, 1.84, -3.66],
		0.0
	);
	body.addQuad(
		[+1.44, 1.66, -3.72],
		[-1.44, 1.66, -3.72],
		[-1.44, 1.78, -3.70],
		[+1.44, 1.78, -3.70],
		0.0
	);

	// Deep recessed dark rear Kammback grille fascia (houses full-width neon tailbar + thrusters)
	body.addQuad(
		[+1.64, 0.64, -3.68],
		[-1.64, 0.64, -3.68],
		[-1.64, 1.68, -3.68],
		[+1.64, 1.68, -3.68],
		1.0
	);

	// Lower metallic rear bumper lip framing the diffuser & central trail emitter slot
	body.addMirroredBox(1.12, 1.10, -3.70, 0.94, 0.14, 0.14, 0.0);

	// Recessed dark brake-light housings between outer C-brackets & inner trail dividers
	body.addMirroredBox(1.11, 1.45, -3.72, 0.80, 0.135, 0.07, 1.0);

	// Twin Brushed-Alloy Hex/Rectangular Thruster Exhaust Bezels flanking the central trail exit (x = ±1.02)
	body.addMirroredBox(1.02, 0.84, -3.72, 0.56, 0.28, 0.20, 2.0);
	body.addMirroredBox(1.02, 0.84, -3.77, 0.44, 0.18, 0.12, 1.0);

	/* -----------------------------------------------------------------------
	   7. SUSPENDED WIDE CYBER REAR WING
	   ----------------------------------------------------------------------- */
	// Twin forward-canted aero pylons rising from rear haunch deck
	body.addMirroredBox(1.08, 2.04, -3.52, 0.09, 0.58, 0.34, 1.0, 0.30, 0, -0.06);

	// Sculpted swept airfoil wing plane (wide 3.36m stance!)
	const wInF: Vec3Tuple = [0.0, 2.31, -3.46];
	const wInB: Vec3Tuple = [0.0, 2.36, -3.96];
	const wMidF: Vec3Tuple = [1.14, 2.33, -3.48];
	const wMidB: Vec3Tuple = [1.14, 2.38, -3.96];
	const wTipF: Vec3Tuple = [1.68, 2.30, -3.52];
	const wTipB: Vec3Tuple = [1.68, 2.35, -3.98];

	const wInFB: Vec3Tuple = [0.0, 2.25, -3.48];
	const wInBB: Vec3Tuple = [0.0, 2.33, -3.96];
	const wMidFB: Vec3Tuple = [1.14, 2.27, -3.50];
	const wMidBB: Vec3Tuple = [1.14, 2.35, -3.96];
	const wTipFB: Vec3Tuple = [1.68, 2.24, -3.54];
	const wTipBB: Vec3Tuple = [1.68, 2.32, -3.98];

	// Wing top surface (titanium, +Y outward)
	body.addMirroredQuad(wInF, wMidF, wMidB, wInB, 0.0);
	body.addMirroredQuad(wMidF, wTipF, wTipB, wMidB, 0.0);
	// Wing underside (obsidian carbon, -Y outward)
	body.addMirroredQuad(wInFB, wInBB, wMidBB, wMidFB, 1.0);
	body.addMirroredQuad(wMidFB, wMidBB, wTipBB, wTipFB, 1.0);
	// Wing leading (+Z) & trailing (-Z) edges
	body.addMirroredQuad(wInFB, wMidFB, wMidF, wInF, 0.0);
	body.addMirroredQuad(wMidFB, wTipFB, wTipF, wMidF, 0.0);
	body.addMirroredQuad(wMidBB, wInBB, wInB, wMidB, 1.0);
	body.addMirroredQuad(wTipBB, wMidBB, wMidB, wTipB, 1.0);

	// Vertical trapezoidal wing endplates
	body.addMirroredBox(1.70, 2.22, -3.72, 0.065, 0.44, 0.58, 1.0, 0.14, 0, 0);

	// Center High-Mount Stop Light (CHMSL) dark housing tucked beneath rear wing trailing edge
	body.addBox(0, 2.27, -3.93, 1.18, 0.075, 0.10, 1.0);

	/* -----------------------------------------------------------------------
	   8. PANORAMIC CYBER-GLASS CANOPY (glass builder)
	   ----------------------------------------------------------------------- */
	const wsBotC: Vec3Tuple = [0, 1.31, 1.56];
	const wsBotO: Vec3Tuple = [1.02, 1.35, 1.50];
	const wsTopC: Vec3Tuple = [0, 2.19, 0.07];
	const wsTopO: Vec3Tuple = [0.70, 2.15, 0.04];

	// Wrap-around faceted wedge windshield (+Y/+Z outward)
	glass.addMirroredQuad(wsBotC, wsBotO, wsTopO, wsTopC, 0.0);

	// Flush raked triangular side cockpit glass (+X outward)
	const swFrontBot: Vec3Tuple = [1.14, 1.40, 1.44];
	const swFrontTop: Vec3Tuple = [0.76, 2.14, 0.02];
	const swRearTop: Vec3Tuple = [0.80, 2.15, -0.96];
	const swRearBot: Vec3Tuple = [1.08, 1.56, -0.84];
	glass.addMirroredQuad(swFrontTop, swFrontBot, swRearBot, swRearTop, 0.0);

	// Slim angled rear engine-bay viewport tint under the roof header (-Z outward)
	glass.addQuad(
		[+0.72, 1.88, -1.04],
		[-0.72, 1.88, -1.04],
		[-0.72, 2.16, -0.96],
		[+0.72, 2.16, -0.96],
		0.0
	);

	/* -----------------------------------------------------------------------
	   9. SIGNATURE NEON LIGHTBARS, HEADLIGHTS, TAIL/BRAKE LIGHTS & UNDERGLOW (neon builder)
	   Zones: 0.0 = player color, 1.0 = front headlights, 2.0 = always-on red tail lights,
	          3.0 = underglow, 4.0 = rear brake lights
	   ----------------------------------------------------------------------- */
	// 9a. Front Cyber Headlight Blades (Zone 1.0 blazing ice-white/cyan LED slits!)
	neon.addMirroredBox(0.86, 0.42, 3.96, 0.86, 0.072, 0.08, 1.0, 0.0, -0.10, 0.0);
	// Center player-color LED nose light-bar linking the twin headlight blades
	neon.addBox(0, 0.42, 3.99, 0.90, 0.048, 0.06, 0.0);
	// Front lower chin corner fang accents (vivid player color)
	neon.addMirroredBox(1.18, 0.28, 3.97, 0.44, 0.052, 0.07, 0.0, 0.0, -0.12, 0.0);
	// Sleek hood twin neon accent creases following exact front-nose + mid-hood wedge bend
	neon.addMirroredQuad(
		[0.72, 0.545, 4.00],
		[0.78, 0.545, 4.00],
		[0.71, 0.902, 3.02],
		[0.65, 0.902, 3.02],
		0.0
	);
	neon.addMirroredQuad(
		[0.65, 0.902, 3.02],
		[0.71, 0.902, 3.02],
		[0.71, 1.342, 1.56],
		[0.65, 1.342, 1.56],
		0.0
	);

	// 9b. Full-Width Cyberpunk Rear LED Tailbar (HERO Close-Follow signature!)
	// Continuous glowing upper horizontal bar
	neon.addBox(0, 1.58, -3.74, 3.22, 0.11, 0.09, 0.0);
	// Continuous thinner lower horizontal bar
	neon.addBox(0, 1.34, -3.74, 2.98, 0.068, 0.09, 0.0);
	// Aggressive wrap-around outer corner C-brackets framing the lightbar & rear haunch corners
	neon.addMirroredBox(1.59, 1.46, -3.74, 0.095, 0.36, 0.10, 0.0);
	neon.addMirroredBox(1.66, 1.56, -3.54, 0.055, 0.088, 0.36, 0.0);
	// Twin inner vertical chevron dividers framing the center light-trail spine
	neon.addMirroredBox(0.65, 1.46, -3.74, 0.072, 0.28, 0.10, 0.0);
	// Rear diffuser trail-emitter collar frame (links light wall cleanly to car rear!)
	neon.addBox(0, 1.77, -3.73, 1.34, 0.058, 0.09, 0.0);
	neon.addMirroredBox(0.65, 1.12, -3.73, 0.058, 0.96, 0.08, 0.0);

	// 9c. Twin Always-On Red Rear Tail Lights (Zone 2.0 crimson bloom) + Twin Recessed Upper Brake Lights (Zone 4.0)
	neon.addMirroredBox(1.04, 0.86, -3.81, 0.44, 0.18, 0.09, 2.0);
	neon.addMirroredBox(1.11, 1.45, -3.76, 0.74, 0.115, 0.06, 4.0);

	// 9d. Engine Bay Under-Louver Reactor Core Glow Rails (visible between the 6 rear louvers!)
	neon.addMirroredBox(0.46, 1.88, -2.32, 0.14, 0.055, 2.34, 0.0, -0.09, 0, 0);
	neon.addBox(0, 1.88, -2.32, 0.24, 0.055, 2.38, 0.0, -0.09, 0, 0);

	// 9e. Bold Side Rocker Neon Accent Rail & Side Intake Leading-Lip Glow
	neon.addMirroredBox(1.62, 0.30, 0.07, 0.065, 0.084, 2.80, 0.0);
	// Door waist crease neon accent line flowing straight into the side air intake!
	neon.addMirroredQuad(
		[1.67, 1.11, 1.46],
		[1.67, 1.04, 1.46],
		[1.47, 0.97, -0.44],
		[1.47, 1.04, -0.44],
		0.0
	);
	// Angled glowing edge framing the rear side intake scoop mouth
	neon.addMirroredBox(1.58, 1.02, -1.27, 0.072, 1.02, 0.072, 0.0, 0.0, 0.0, -0.22);

	// 9f. Flying Buttress Upper Spine Piping + Full-Width Rear Wing Trailing-Edge Neon Blade & Endplates!
	neon.addMirroredQuad(
		[0.75, 2.19, -1.00],
		[0.85, 2.19, -1.00],
		[1.18, 1.85, -3.66],
		[1.08, 1.85, -3.66],
		0.0
	);
	// Razor-sharp full-width neon trailing edge along the rear wing (blazing Close-Follow hero accent!)
	neon.addBox(0, 2.35, -3.99, 3.36, 0.052, 0.065, 0.0);
	neon.addMirroredBox(1.71, 2.22, -3.99, 0.074, 0.46, 0.074, 0.0, 0.14, 0, 0);
	// Center High-Mount 3rd Brake Light (CHMSL) LED bar directly under rear wing trailing edge (Zone 4.0)
	neon.addBox(0, 2.265, -3.985, 1.12, 0.056, 0.055, 4.0);

	// 9g. Underglow Perimeter Strips tucked under side skirts, chin & diffuser (Zone 3.0)
	neon.addMirroredBox(1.42, 0.21, 0.07, 0.22, 0.032, 2.74, 3.0);
	neon.addBox(0, 0.19, 3.90, 2.40, 0.032, 0.18, 3.0);
	neon.addBox(0, 0.23, -3.55, 2.40, 0.032, 0.18, 3.0);

	/* -----------------------------------------------------------------------
	   10. STAGGERED SPINNING WHEELS (LEFT +X / RIGHT -X BUILT SYMMETRICALLY)
	   ----------------------------------------------------------------------- */
	const frontWheel = buildWheelGeometries(INTERCEPTOR_FRONT_WHEEL_R, FRONT_WHEEL_W, 1);
	const rearWheel = buildWheelGeometries(INTERCEPTOR_REAR_WHEEL_R, REAR_WHEEL_W, 1);

	return {
		bodyGeom: body.build(),
		glassGeom: glass.build(),
		neonGeom: neon.build(),
		frontWheelBodyGeom: frontWheel.bodyGeom,
		frontWheelNeonGeom: frontWheel.neonGeom,
		rearWheelBodyGeom: rearWheel.bodyGeom,
		rearWheelNeonGeom: rearWheel.neonGeom
	};
}

function getSharedInterceptorGeometries(): InterceptorSharedGeometries {
	if (!sCachedGeoms) {
		sCachedGeoms = buildInterceptorGeometries();
	}
	return sCachedGeoms;
}

/* ============================================================================
   PUBLIC INTERCEPTOR VEHICLE INSTANCE
   ============================================================================ */

export type InterceptorCarInstance = VehicleVisualInstance;

export function createInterceptorCar(initialColor: Color, renderOrder = 0): VehicleVisualInstance {
	const geoms = getSharedInterceptorGeometries();

	const sharedVehicleColor = initialColor.clone();
	const uTime = { value: 0.0 };
	const uSpeed = { value: 0.0 };
	const uBoost = { value: 0.0 };
	const uBrake = { value: 0.0 };
	const uMaterialize = { value: 1.0 };

	const createBodyMat = (partZ: number): ShaderMaterial =>
		new ShaderMaterial({
			uniforms: {
				uVehicleColor: { value: sharedVehicleColor },
				uTime,
				uSpeed,
				uBoost,
				uMaterialize,
				uPartZ: { value: partZ }
			},
			vertexShader: interceptorCommonVert,
			fragmentShader: interceptorBodyFrag,
			side: DoubleSide
		});

	const createNeonMat = (partZ: number): ShaderMaterial =>
		new ShaderMaterial({
			uniforms: {
				uVehicleColor: { value: sharedVehicleColor },
				uTime,
				uSpeed,
				uBoost,
				uBrake,
				uMaterialize,
				uPartZ: { value: partZ }
			},
			vertexShader: interceptorCommonVert,
			fragmentShader: interceptorNeonFrag,
			side: DoubleSide
		});

	const createWireMat = (partZ: number): ShaderMaterial =>
		new ShaderMaterial({
			uniforms: {
				uVehicleColor: { value: sharedVehicleColor },
				uMaterialize,
				uPartZ: { value: partZ }
			},
			vertexShader: interceptorCommonVert,
			fragmentShader: interceptorWireFrag,
			wireframe: true,
			transparent: true,
			depthWrite: false,
			side: DoubleSide
		});

	const bodyMat = createBodyMat(0.0);
	const glassMat = new ShaderMaterial({
		uniforms: {
			uVehicleColor: { value: sharedVehicleColor },
			uTime,
			uMaterialize,
			uPartZ: { value: 0.0 }
		},
		vertexShader: interceptorCommonVert,
		fragmentShader: interceptorGlassFrag,
		side: DoubleSide
	});
	const neonMat = createNeonMat(0.0);

	const frontWheelBodyMat = createBodyMat(FRONT_AXLE_Z);
	const frontWheelNeonMat = createNeonMat(FRONT_AXLE_Z);
	const rearWheelBodyMat = createBodyMat(REAR_AXLE_Z);
	const rearWheelNeonMat = createNeonMat(REAR_AXLE_Z);

	const bodyWireMat = createWireMat(0.0);
	const frontWheelWireMat = createWireMat(FRONT_AXLE_Z);
	const rearWheelWireMat = createWireMat(REAR_AXLE_Z);

	const materialsToDispose: ShaderMaterial[] = [
		bodyMat,
		glassMat,
		neonMat,
		frontWheelBodyMat,
		frontWheelNeonMat,
		rearWheelBodyMat,
		rearWheelNeonMat,
		bodyWireMat,
		frontWheelWireMat,
		rearWheelWireMat
	];

	const solidGroup = new Group();
	solidGroup.name = 'Interceptor_Solid';
	const wireGroup = new Group();
	wireGroup.name = 'Interceptor_Wire';

	const bodyMesh = new Mesh(geoms.bodyGeom, bodyMat);
	const glassMesh = new Mesh(geoms.glassGeom, glassMat);
	const neonMesh = new Mesh(geoms.neonGeom, neonMat);
	if (renderOrder !== 0) {
		bodyMesh.renderOrder = renderOrder;
		glassMesh.renderOrder = renderOrder;
		neonMesh.renderOrder = renderOrder;
	}
	solidGroup.add(bodyMesh, glassMesh, neonMesh);

	const bodyWireMesh = new Mesh(geoms.bodyGeom, bodyWireMat);
	const glassWireMesh = new Mesh(geoms.glassGeom, bodyWireMat);
	wireGroup.add(bodyWireMesh, glassWireMesh);

	// 4 spinning wheels (front left/right, rear left/right).
	// Right-side (-X) wheels mirror X via scale.x = -1 inside a non-scaled axle container,
	// OR better: rotate Y by PI on the wheel geometry wrapper so triangle winding stays 100% outward FrontSide!
	// Wait: rotating a wheel by PI around Y maps (+X outer face) -> (-X outer face), (+Y) -> (+Y), (+Z) -> (-Z),
	// preserving right-handed CCW winding! And when spinning the outer axle Group around +X,
	// both left and right wheels roll cleanly forward along +Z with identical `+rotation.x`!
	const makeWheelAssembly = (
		name: string,
		xPos: number,
		yPos: number,
		zPos: number,
		isRightSide: boolean,
		wBodyGeom: BufferGeometry,
		wNeonGeom: BufferGeometry,
		wBodyMat: ShaderMaterial,
		wNeonMat: ShaderMaterial,
		wWireMat: ShaderMaterial
	): { solidAxle: Group; wireAxle: Group; meshes: Mesh[] } => {
		const solidAxle = new Group();
		solidAxle.name = name;
		solidAxle.position.set(xPos, yPos, zPos);

		const solidOrient = new Group();
		if (isRightSide) solidOrient.rotation.y = Math.PI;
		const wmBody = new Mesh(wBodyGeom, wBodyMat);
		const wmNeon = new Mesh(wNeonGeom, wNeonMat);
		if (renderOrder !== 0) {
			wmBody.renderOrder = renderOrder;
			wmNeon.renderOrder = renderOrder;
		}
		solidOrient.add(wmBody, wmNeon);
		solidAxle.add(solidOrient);

		const wireAxle = new Group();
		wireAxle.position.set(xPos, yPos, zPos);
		const wireOrient = new Group();
		if (isRightSide) wireOrient.rotation.y = Math.PI;
		const wmWire = new Mesh(wBodyGeom, wWireMat);
		wireOrient.add(wmWire);
		wireAxle.add(wireOrient);

		return { solidAxle, wireAxle, meshes: [wmBody, wmNeon] };
	};

	const fl = makeWheelAssembly(
		'Interceptor_WheelFL',
		+FRONT_WHEEL_X,
		INTERCEPTOR_FRONT_WHEEL_R,
		FRONT_AXLE_Z,
		false,
		geoms.frontWheelBodyGeom,
		geoms.frontWheelNeonGeom,
		frontWheelBodyMat,
		frontWheelNeonMat,
		frontWheelWireMat
	);
	const fr = makeWheelAssembly(
		'Interceptor_WheelFR',
		-FRONT_WHEEL_X,
		INTERCEPTOR_FRONT_WHEEL_R,
		FRONT_AXLE_Z,
		true,
		geoms.frontWheelBodyGeom,
		geoms.frontWheelNeonGeom,
		frontWheelBodyMat,
		frontWheelNeonMat,
		frontWheelWireMat
	);
	const rl = makeWheelAssembly(
		'Interceptor_WheelRL',
		+REAR_WHEEL_X,
		INTERCEPTOR_REAR_WHEEL_R,
		REAR_AXLE_Z,
		false,
		geoms.rearWheelBodyGeom,
		geoms.rearWheelNeonGeom,
		rearWheelBodyMat,
		rearWheelNeonMat,
		rearWheelWireMat
	);
	const rr = makeWheelAssembly(
		'Interceptor_WheelRR',
		-REAR_WHEEL_X,
		INTERCEPTOR_REAR_WHEEL_R,
		REAR_AXLE_Z,
		true,
		geoms.rearWheelBodyGeom,
		geoms.rearWheelNeonGeom,
		rearWheelBodyMat,
		rearWheelNeonMat,
		rearWheelWireMat
	);

	solidGroup.add(fl.solidAxle, fr.solidAxle, rl.solidAxle, rr.solidAxle);
	wireGroup.add(fl.wireAxle, fr.wireAxle, rl.wireAxle, rr.wireAxle);

	const rearLightBloom = createRearLightHorizontalBloom(
		[
			// Twin always-on red rear tail lights
			{ pos: [-1.04, 0.86, -3.84], width: 2.35, height: 0.40, kind: 'tail' },
			{ pos: [ 1.04, 0.86, -3.84], width: 2.35, height: 0.40, kind: 'tail' },
			// Twin recessed upper brake lights + center high-mount 3rd brake light bar
			{ pos: [-1.11, 1.45, -3.79], width: 3.35, height: 0.48, kind: 'brake' },
			{ pos: [ 1.11, 1.45, -3.79], width: 3.35, height: 0.48, kind: 'brake' },
			{ pos: [ 0.00, 2.265, -4.01], width: 3.90, height: 0.42, kind: 'brake' }
		],
		renderOrder
	);
	solidGroup.add(rearLightBloom.mesh);

	const solidMeshes: Mesh[] = [
		bodyMesh,
		glassMesh,
		neonMesh,
		...fl.meshes,
		...fr.meshes,
		...rl.meshes,
		...rr.meshes
	];

	const frontAxles = [fl.solidAxle, fr.solidAxle, fl.wireAxle, fr.wireAxle];
	const rearAxles = [rl.solidAxle, rr.solidAxle, rl.wireAxle, rr.wireAxle];

	let boostSmooth = 0.0;
	let brakeSmooth = 0.0;

	return {
		solidGroup,
		wireGroup,
		solidMeshes,
		setColor(color: Color): void {
			sharedVehicleColor.copy(color);
		},
		setMaterialize(fraction: number): void {
			const clamped = Math.max(0.0, Math.min(1.0, fraction));
			uMaterialize.value = clamped;
			rearLightBloom.setState(brakeSmooth, Math.max(0.0, (clamped - 0.85) / 0.15));
		},
		update(params: VehicleVisualUpdateParams): void {
			uTime.value += params.dt;
			uSpeed.value = params.speed;
			const targetBoost = params.boosted ? 1.0 : 0.0;
			boostSmooth += (targetBoost - boostSmooth) * Math.min(1.0, params.dt * 8.0);
			uBoost.value = boostSmooth;
			const targetBrake = params.braking ? 1.0 : 0.0;
			const brakeRate = targetBrake > brakeSmooth ? 26.0 : 14.0;
			brakeSmooth += (targetBrake - brakeSmooth) * Math.min(1.0, params.dt * brakeRate);
			uBrake.value = brakeSmooth;
			rearLightBloom.setState(brakeSmooth);

			if (Math.abs(params.forwardDistDelta) > 1e-6) {
				const dFront = params.forwardDistDelta / INTERCEPTOR_FRONT_WHEEL_R;
				const dRear = params.forwardDistDelta / INTERCEPTOR_REAR_WHEEL_R;
				for (const a of frontAxles) a.rotation.x += dFront;
				for (const a of rearAxles) a.rotation.x += dRear;
			}
		},
		setPreviewRotation(angleRad: number): void {
			solidGroup.rotation.y = angleRad;
			solidGroup.position.set(0, 0, 0);
			wireGroup.visible = false;
			uMaterialize.value = 1.0;
			uTime.value += 1.0 / 60.0;
			uSpeed.value = 0.0;
			uBoost.value = 0.0;
			brakeSmooth = 0.0;
			uBrake.value = 0.0;
			rearLightBloom.setState(0.0, 1.0);
		},
		resetPose(): void {
			solidGroup.rotation.set(0, 0, 0);
			solidGroup.position.set(0, 0, 0);
			wireGroup.rotation.set(0, 0, 0);
			wireGroup.position.set(0, 0, 0);
			brakeSmooth = 0.0;
			uBrake.value = 0.0;
			rearLightBloom.setState(0.0);
			for (const a of frontAxles) a.rotation.x = 0;
			for (const a of rearAxles) a.rotation.x = 0;
		},
		dispose(): void {
			for (const m of materialsToDispose) {
				m.dispose();
			}
			rearLightBloom.dispose();
		}
	};
}

// Keep Vector3 import check clean if needed in future utilities
export const _INTERCEPTOR_FORWARD_AXIS = new Vector3(0, 0, 1);
