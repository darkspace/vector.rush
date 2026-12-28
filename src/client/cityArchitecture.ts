/***********************************************************************************
Description: Procedural High-Tech Cyberpunk Building & Skybridge Architecture Generator.
Takes inspiration from the East & West Containment Megawalls:
- Solid machined obsidian armor with procedural 5m/10m seams & micro-vent louvers
- Brushed-titanium structural exoskeletons, mullions, transoms & diagonal cross-braces
- Physically deep-recessed cyber-glass curtain bays with realistic clustered interior
  floor lighting, reflection sheen, and baked recess ambient occlusion
- Crisp physical 3D HDR neon accent rails, pylon channels, halos & segmented beacons
- 8 distinct procedural building styles:
  rectangular, tiered, cylindrical, cone, pyramid, dome, lshape, wide_short
- Batched into 16 regional building meshes (12 outer squares + 4 Center Court quadrants),
  12 outer-square short-wall meshes, plus 1 batched architectural skybridge mesh spanning
  cleanly over 2- and 3-lane speedpads.
***********************************************************************************/

import {
	BufferGeometry,
	Float32BufferAttribute,
	FrontSide,
	LessEqualDepth,
	Mesh,
	ShaderMaterial,
	Sphere,
	Vector3,
	Vector4
} from 'three';
import {
	FAR_SKYBOX_UNIFORMS_GLSL,
	addFarSkyboxUniforms,
	applyOpaqueFarSkyboxGLSL,
	applyTransparentFarFadeGLSL
} from './farFog.js';
import {
	type BuildingFootprint,
	type BuildingStyle,
	type CitySkybridgeSpec,
	GRID_SIZE,
	GRID_SPACING,
	OUTER_SQUARE_COUNT,
	SHORT_WALL_HEIGHT,
	SHORT_WALL_WIDTH,
	type ShortWallCell,
	SeededRandom,
	TIERED_H1_FRAC,
	TIERED_H2_FRAC,
	TIERED_INSET_2,
	TIERED_INSET_3,
	TOTAL_GRID_SQUARES,
	getSquareIndexForWorld,
	isPointInsideBuilding
} from '../shared/gridDefs.js';

// --------------------------------------------------------------------------------
// Shared Camera Line-of-Sight GPU Cutout Window Uniforms & Slice Helpers
// --------------------------------------------------------------------------------
export interface LosCutoutSharedUniforms {
	uLosTargetPos: { value: Vector3 };
	/** x = innerRadius, y = outerRadius, z = minOpacity, w = cutoutStrength (0..1) */
	uLosCutoutParams: { value: Vector4 };
}

export function createLosCutoutSharedUniforms(): LosCutoutSharedUniforms {
	return {
		uLosTargetPos: { value: new Vector3(0, 0, 0) },
		uLosCutoutParams: { value: new Vector4(12.0, 30.0, 0.20, 0.0) }
	};
}

/**
 * Creates a lightweight BufferGeometry that shares all BufferAttribute GPU buffers
 * with `sourceGeom` (zero VRAM duplication) and restricts rendering to [vertexStart, vertexCount].
 */
export function createSharedSliceGeometry(
	sourceGeom: BufferGeometry,
	vertexStart: number,
	vertexCount: number
): BufferGeometry {
	const slice = new BufferGeometry();
	const attrs = sourceGeom.attributes;
	for (const name of Object.keys(attrs)) {
		slice.setAttribute(name, attrs[name]);
	}
	slice.setDrawRange(vertexStart, vertexCount);
	slice.boundingBox = sourceGeom.boundingBox;
	slice.boundingSphere = sourceGeom.boundingSphere;
	return slice;
}

const LOS_CUTOUT_GLSL = `
	uniform vec3 uLosTargetPos;
	uniform vec4 uLosCutoutParams;
	uniform float uLosCutoutActive;

	float computeLosCutoutAlpha(vec3 worldPos, out float rimFactor) {
		rimFactor = 0.0;
		if (uLosCutoutActive < 0.5 || uLosCutoutParams.w <= 0.001) {
			return 1.0;
		}
		vec3 target = uLosTargetPos;
		// Seamlessly follow +/-1000m cylindrical N/S ghost camera shifts
		target.z -= 1000.0 * floor((target.z - cameraPosition.z) / 1000.0 + 0.5);
		vec3 seg = target - cameraPosition;
		float segLenSq = max(dot(seg, seg), 0.0001);
		float segLen = sqrt(segLenSq);
		float t = dot(worldPos - cameraPosition, seg) / segLenSq;
		float distFromCam = t * segLen;
		float depthBeforeTarget = (1.0 - t) * segLen;
		float inFrontOfCam = smoothstep(-0.2, 0.35, distFromCam);
		float beforeTarget = smoothstep(0.0, 2.0, depthBeforeTarget);
		if (inFrontOfCam * beforeTarget <= 0.0001) {
			return 1.0;
		}
		float tPos = max(t, 0.001);
		vec3 closestPt = cameraPosition + seg * tPos;
		// Perspective-locked cone radius projected onto the target plane (t = 1):
		// guarantees identical radialMask across all overlapping walls along each pixel ray!
		float targetPlaneDist = length(worldPos - closestPt) / tPos;
		float radialMask = smoothstep(uLosCutoutParams.y, uLosCutoutParams.x, targetPlaneDist);
		float mask = radialMask * inFrontOfCam * beforeTarget * uLosCutoutParams.w;
		rimFactor = 0.0;
		return mix(1.0, uLosCutoutParams.z, mask);
	}
`;

// Part type codes encoded into vertex attribute `aPartType`
const PART_ARMOR = 0.0;
const PART_GLASS = 0.22;
const PART_GLASS_CURVED = 0.32;
const PART_TITANIUM = 0.5;
const PART_ROOF = 0.72;
const PART_ROOF_CIRCULAR = 0.82;
const PART_NEON_PRIMARY = 1.0;
const PART_NEON_SECONDARY = 2.0;
const PART_NEON_BEACON = 3.0;

// Face bitmask for addBox (allows omitting hidden floor-touching bottom faces)
const FACE_PX = 1;
const FACE_NX = 2;
const FACE_PZ = 4;
const FACE_NZ = 8;
const FACE_PY = 16;
const FACE_NY = 32;
const FACE_ALL = 63;
const FACE_NO_BOTTOM = FACE_ALL & ~FACE_NY;

class ArchMeshBuilder {
	private pos: number[] = [];
	private norm: number[] = [];
	private uv: number[] = [];
	private part: number[] = [];
	private bldgIdx: number[] = [];
	private styleInfo: number[] = [];

	private curBldgIdx = 0;
	private curPalette = 0;
	private curSeed = 0;
	private curHeight = 100;

	public setContext(bldgIdx: number, palette: number, seed: number, height: number): void {
		this.curBldgIdx = bldgIdx;
		this.curPalette = palette;
		this.curSeed = seed;
		this.curHeight = Math.max(1.0, height);
	}

	public getTriangleCount(): number {
		return this.pos.length / 9;
	}

	public getVertexCount(): number {
		return this.pos.length / 3;
	}

	private pushVertex(
		x: number,
		y: number,
		z: number,
		nx: number,
		ny: number,
		nz: number,
		u: number,
		v: number,
		partType: number,
		ao: number
	): void {
		this.pos.push(x, y, z);
		this.norm.push(nx, ny, nz);
		this.uv.push(u, v);
		this.part.push(partType);
		this.bldgIdx.push(this.curBldgIdx);
		this.styleInfo.push(this.curPalette, this.curSeed, this.curHeight, ao);
	}

	private pushTri(
		x0: number, y0: number, z0: number, nx0: number, ny0: number, nz0: number, u0: number, v0: number,
		x1: number, y1: number, z1: number, nx1: number, ny1: number, nz1: number, u1: number, v1: number,
		x2: number, y2: number, z2: number, nx2: number, ny2: number, nz2: number, u2: number, v2: number,
		partType: number,
		ao: number
	): void {
		this.pushVertex(x0, y0, z0, nx0, ny0, nz0, u0, v0, partType, ao);
		this.pushVertex(x1, y1, z1, nx1, ny1, nz1, u1, v1, partType, ao);
		this.pushVertex(x2, y2, z2, nx2, ny2, nz2, u2, v2, partType, ao);
	}

	private pushQuadFlat(
		x0: number, y0: number, z0: number,
		x1: number, y1: number, z1: number,
		x2: number, y2: number, z2: number,
		x3: number, y3: number, z3: number,
		nx: number, ny: number, nz: number,
		partType: number,
		ao: number,
		u0 = 0, v0 = 0, u1 = 1, v1 = 1
	): void {
		this.pushVertex(x0, y0, z0, nx, ny, nz, u0, v0, partType, ao);
		this.pushVertex(x1, y1, z1, nx, ny, nz, u1, v0, partType, ao);
		this.pushVertex(x2, y2, z2, nx, ny, nz, u1, v1, partType, ao);
		this.pushVertex(x0, y0, z0, nx, ny, nz, u0, v0, partType, ao);
		this.pushVertex(x2, y2, z2, nx, ny, nz, u1, v1, partType, ao);
		this.pushVertex(x3, y3, z3, nx, ny, nz, u0, v1, partType, ao);
	}

	public addBox(
		cx: number,
		cy: number,
		cz: number,
		w: number,
		h: number,
		d: number,
		partType: number,
		ao = 1.0,
		rotY = 0.0,
		faceMask = FACE_ALL,
		topPartType = -1
	): void {
		if (w <= 1e-4 || h <= 1e-4 || d <= 1e-4) return;
		const hx = w * 0.5;
		const hy = h * 0.5;
		const hz = d * 0.5;
		const cosR = rotY !== 0 ? Math.cos(rotY) : 1.0;
		const sinR = rotY !== 0 ? Math.sin(rotY) : 0.0;

		const tx = (lx: number, lz: number): number => cx + lx * cosR + lz * sinR;
		const tz = (lx: number, lz: number): number => cz - lx * sinR + lz * cosR;
		const rnx = (nx: number, nz: number): number => nx * cosR + nz * sinR;
		const rnz = (nx: number, nz: number): number => -nx * sinR + nz * cosR;

		const y0 = cy - hy;
		const y1 = cy + hy;

		// +X face
		if (faceMask & FACE_PX) {
			this.pushQuadFlat(
				tx(hx, hz), y0, tz(hx, hz),
				tx(hx, -hz), y0, tz(hx, -hz),
				tx(hx, -hz), y1, tz(hx, -hz),
				tx(hx, hz), y1, tz(hx, hz),
				rnx(1, 0), 0, rnz(1, 0),
				partType, ao
			);
		}
		// -X face
		if (faceMask & FACE_NX) {
			this.pushQuadFlat(
				tx(-hx, -hz), y0, tz(-hx, -hz),
				tx(-hx, hz), y0, tz(-hx, hz),
				tx(-hx, hz), y1, tz(-hx, hz),
				tx(-hx, -hz), y1, tz(-hx, -hz),
				rnx(-1, 0), 0, rnz(-1, 0),
				partType, ao
			);
		}
		// +Z face
		if (faceMask & FACE_PZ) {
			this.pushQuadFlat(
				tx(-hx, hz), y0, tz(-hx, hz),
				tx(hx, hz), y0, tz(hx, hz),
				tx(hx, hz), y1, tz(hx, hz),
				tx(-hx, hz), y1, tz(-hx, hz),
				rnx(0, 1), 0, rnz(0, 1),
				partType, ao
			);
		}
		// -Z face
		if (faceMask & FACE_NZ) {
			this.pushQuadFlat(
				tx(hx, -hz), y0, tz(hx, -hz),
				tx(-hx, -hz), y0, tz(-hx, -hz),
				tx(-hx, -hz), y1, tz(-hx, -hz),
				tx(hx, -hz), y1, tz(hx, -hz),
				rnx(0, -1), 0, rnz(0, -1),
				partType, ao
			);
		}
		// +Y face
		if (faceMask & FACE_PY) {
			const tp = topPartType >= 0 ? topPartType : partType;
			this.pushQuadFlat(
				tx(-hx, hz), y1, tz(-hx, hz),
				tx(hx, hz), y1, tz(hx, hz),
				tx(hx, -hz), y1, tz(hx, -hz),
				tx(-hx, -hz), y1, tz(-hx, -hz),
				0, 1, 0,
				tp, topPartType >= 0 ? 1.0 : ao
			);
		}
		// -Y face
		if (faceMask & FACE_NY) {
			this.pushQuadFlat(
				tx(-hx, -hz), y0, tz(-hx, -hz),
				tx(hx, -hz), y0, tz(hx, -hz),
				tx(hx, hz), y0, tz(hx, hz),
				tx(-hx, hz), y0, tz(-hx, hz),
				0, -1, 0,
				partType, ao * 0.72
			);
		}
	}

	/**
	 * Adds an oriented 3D rectangular beam / strut between (x0,y0,z0) and (x1,y1,z1).
	 * Used for diagonal cross-braces, pyramid/cone sloped buttresses, and dome arch ribs.
	 */
	public addBeam(
		x0: number, y0: number, z0: number,
		x1: number, y1: number, z1: number,
		width: number,
		depth: number,
		partType: number,
		ao = 1.0,
		refNormalX = 0,
		refNormalY = 1,
		refNormalZ = 0
	): void {
		const dx = x1 - x0;
		const dy = y1 - y0;
		const dz = z1 - z0;
		const len = Math.hypot(dx, dy, dz);
		if (len < 1e-4) return;
		const fx = dx / len;
		const fy = dy / len;
		const fz = dz / len;

		// Build orthonormal right (R) and up (U) vectors perpendicular to forward (F)
		let rx = fy * refNormalZ - fz * refNormalY;
		let ry = fz * refNormalX - fx * refNormalZ;
		let rz = fx * refNormalY - fy * refNormalX;
		let rLen = Math.hypot(rx, ry, rz);
		if (rLen < 1e-4) {
			rx = fy * 0 - fz * 1;
			ry = fz * 0 - fx * 0;
			rz = fx * 1 - fy * 0;
			rLen = Math.hypot(rx, ry, rz);
			if (rLen < 1e-4) {
				rx = 1; ry = 0; rz = 0; rLen = 1;
			}
		}
		rx /= rLen; ry /= rLen; rz /= rLen;

		const ux = ry * fz - rz * fy;
		const uy = rz * fx - rx * fz;
		const uz = rx * fy - ry * fx;

		const hw = width * 0.5;
		const hd = depth * 0.5;

		// 4 corners at start (s) and end (e): A=(-R,-U), B=(+R,-U), C=(+R,+U), D=(-R,+U)
		const sAx = x0 - rx * hw - ux * hd, sAy = y0 - ry * hw - uy * hd, sAz = z0 - rz * hw - uz * hd;
		const sBx = x0 + rx * hw - ux * hd, sBy = y0 + ry * hw - uy * hd, sBz = z0 + rz * hw - uz * hd;
		const sCx = x0 + rx * hw + ux * hd, sCy = y0 + ry * hw + uy * hd, sCz = z0 + rz * hw + uz * hd;
		const sDx = x0 - rx * hw + ux * hd, sDy = y0 - ry * hw + uy * hd, sDz = z0 - rz * hw + uz * hd;

		const eAx = x1 - rx * hw - ux * hd, eAy = y1 - ry * hw - uy * hd, eAz = z1 - rz * hw - uz * hd;
		const eBx = x1 + rx * hw - ux * hd, eBy = y1 + ry * hw - uy * hd, eBz = z1 + rz * hw - uz * hd;
		const eCx = x1 + rx * hw + ux * hd, eCy = y1 + ry * hw + uy * hd, eCz = z1 + rz * hw + uz * hd;
		const eDx = x1 - rx * hw + ux * hd, eDy = y1 - ry * hw + uy * hd, eDz = z1 - rz * hw + uz * hd;

		// Note: (R x F) = -U, (F x R) = +U. Check outward normals:
		// +U face (D, C, eC, eD): (C-D) x (eC-D) = R x F = -U -> flip to (D, eD, eC, C) => F x R = +U!
		this.pushQuadFlat(sDx, sDy, sDz, eDx, eDy, eDz, eCx, eCy, eCz, sCx, sCy, sCz, ux, uy, uz, partType, ao);
		// -U face: (A, B, eB, eA) => R x F = -U!
		this.pushQuadFlat(sAx, sAy, sAz, sBx, sBy, sBz, eBx, eBy, eBz, eAx, eAy, eAz, -ux, -uy, -uz, partType, ao * 0.8);
		// +R face: (B, C, eC, eB) => U x F = +R? Check: R x U = -F => U x F = -R. Flip: (B, eB, eC, C) => F x U = +R?
		// Check standard basis: F=(0,0,1), ref=(0,1,0) => R = F x ref = (-1,0,0), U = R x F = (0,1,0).
		// Wait: R x U = (-1,0,0) x (0,1,0) = (0,0,-1) = -F.
		// So F x U = (0,0,1) x (0,1,0) = (-1,0,0) = +R! YES!
		this.pushQuadFlat(sBx, sBy, sBz, eBx, eBy, eBz, eCx, eCy, eCz, sCx, sCy, sCz, rx, ry, rz, partType, ao * 0.92);
		// -R face: (A, D, eD, eA) => U x F = -R!
		this.pushQuadFlat(sAx, sAy, sAz, sDx, sDy, sDz, eDx, eDy, eDz, eAx, eAy, eAz, -rx, -ry, -rz, partType, ao * 0.92);
		// End cap (+F): (eA, eB, eC, eD) => R x U = -F -> flip: (eD, eC, eB, eA) => U x R = +F!
		this.pushQuadFlat(eDx, eDy, eDz, eCx, eCy, eCz, eBx, eBy, eBz, eAx, eAy, eAz, fx, fy, fz, partType, ao);
		// Start cap (-F): (sA, sB, sC, sD) => R x U = -F!
		this.pushQuadFlat(sAx, sAy, sAz, sBx, sBy, sBz, sCx, sCy, sCz, sDx, sDy, sDz, -fx, -fy, -fz, partType, ao);
	}

	/**
	 * Adds a vertical frustum / cylinder / cone / polygonal pyramid ring from y0 to y1.
	 * Uses verified CCW outward winding.
	 */
	public addFrustum(
		cx: number,
		y0: number,
		y1: number,
		cz: number,
		rBot: number,
		rTop: number,
		segs: number,
		partType: number,
		ao = 1.0,
		opts?: {
			angleOffset?: number;
			flatShade?: boolean;
			capTop?: boolean;
			capBottom?: boolean;
			topPartType?: number;
		}
	): void {
		const h = y1 - y0;
		if (h <= 1e-4) return;
		const angleOffset = opts?.angleOffset ?? 0.0;
		const flatShade = opts?.flatShade ?? false;
		const capTop = opts?.capTop ?? false;
		const capBottom = opts?.capBottom ?? false;
		const topPartType = opts?.topPartType ?? partType;

		const dr = rBot - rTop;
		const slopeLen = Math.hypot(h, dr);
		const nySide = dr / slopeLen;
		const nrSide = h / slopeLen;
		const step = (Math.PI * 2.0) / segs;

		for (let i = 0; i < segs; i++) {
			const a0 = angleOffset + i * step;
			const a1 = angleOffset + (i + 1) * step;
			const c0 = Math.cos(a0), s0 = Math.sin(a0);
			const c1 = Math.cos(a1), s1 = Math.sin(a1);

			const bx0 = cx + c0 * rBot, bz0 = cz + s0 * rBot;
			const bx1 = cx + c1 * rBot, bz1 = cz + s1 * rBot;
			const tx0 = cx + c0 * rTop, tz0 = cz + s0 * rTop;
			const tx1 = cx + c1 * rTop, tz1 = cz + s1 * rTop;

			const u0 = i / segs;
			const u1 = (i + 1) / segs;

			if (flatShade) {
				const aMid = (a0 + a1) * 0.5;
				const fnx = Math.cos(aMid) * nrSide;
				const fnz = Math.sin(aMid) * nrSide;
				// CCW outward: bot(a1), bot(a0), top(a0), top(a1)
				this.pushQuadFlat(
					bx1, y0, bz1,
					bx0, y0, bz0,
					tx0, y1, tz0,
					tx1, y1, tz1,
					fnx, nySide, fnz,
					partType, ao,
					0, 0, 1, 1
				);
			} else {
				const nx0 = c0 * nrSide, nz0 = s0 * nrSide;
				const nx1 = c1 * nrSide, nz1 = s1 * nrSide;
				this.pushTri(
					bx1, y0, bz1, nx1, nySide, nz1, u1, 0,
					bx0, y0, bz0, nx0, nySide, nz0, u0, 0,
					tx0, y1, tz0, nx0, nySide, nz0, u0, 1,
					partType, ao
				);
				this.pushTri(
					bx1, y0, bz1, nx1, nySide, nz1, u1, 0,
					tx0, y1, tz0, nx0, nySide, nz0, u0, 1,
					tx1, y1, tz1, nx1, nySide, nz1, u1, 1,
					partType, ao
				);
			}

			if (capTop && rTop > 1e-4) {
				const topAO = topPartType === PART_ROOF || topPartType === PART_ROOF_CIRCULAR ? 1.0 : ao;
				this.pushTri(
					cx, y1, cz, 0, 1, 0, 0.5, 0.5,
					tx1, y1, tz1, 0, 1, 0, 0.5 + c1 * 0.5, 0.5 + s1 * 0.5,
					tx0, y1, tz0, 0, 1, 0, 0.5 + c0 * 0.5, 0.5 + s0 * 0.5,
					topPartType, topAO
				);
			}

			if (capBottom && rBot > 1e-4) {
				this.pushTri(
					cx, y0, cz, 0, -1, 0, 0.5, 0.5,
					bx0, y0, bz0, 0, -1, 0, 0.5 + c0 * 0.5, 0.5 + s0 * 0.5,
					bx1, y0, bz1, 0, -1, 0, 0.5 + c1 * 0.5, 0.5 + s1 * 0.5,
					partType, ao * 0.72
				);
			}
		}
	}

	/** Adds a circular torus/collar ring around (cx, cy, cz) with flat bevels. */
	public addRingCollar(
		cx: number,
		cy: number,
		cz: number,
		outerR: number,
		thickH: number,
		segs: number,
		partType: number,
		ao = 1.0,
		angleOffset = 0.0
	): void {
		this.addFrustum(cx, cy - thickH * 0.5, cy + thickH * 0.5, cz, outerR, outerR, segs, partType, ao, {
			angleOffset,
			flatShade: segs <= 8,
			capTop: true,
			capBottom: true
		});
	}

	/**
	 * Adds a smooth hemispherical / oblate dome shell from latitude 0 up to maxTheta.
	 */
	public addHemisphere(
		cx: number,
		baseY: number,
		cz: number,
		rX: number,
		rY: number,
		segsLon: number,
		segsLat: number,
		maxTheta: number,
		partType: number,
		ao = 1.0
	): void {
		const lonStep = (Math.PI * 2.0) / segsLon;
		const latStep = maxTheta / segsLat;

		const evalPt = (a: number, th: number) => {
			const ct = Math.cos(th), st = Math.sin(th);
			const ca = Math.cos(a), sa = Math.sin(a);
			const x = cx + ca * ct * rX;
			const y = baseY + st * rY;
			const z = cz + sa * ct * rX;
			let nx = (ca * ct) / Math.max(0.01, rX);
			let ny = st / Math.max(0.01, rY);
			let nz = (sa * ct) / Math.max(0.01, rX);
			const nl = Math.hypot(nx, ny, nz) || 1.0;
			nx /= nl; ny /= nl; nz /= nl;
			return { x, y, z, nx, ny, nz };
		};

		for (let j = 0; j < segsLat; j++) {
			const th0 = j * latStep;
			const th1 = (j + 1) * latStep;
			const v0 = j / segsLat;
			const v1 = (j + 1) / segsLat;
			for (let i = 0; i < segsLon; i++) {
				const a0 = i * lonStep;
				const a1 = (i + 1) * lonStep;
				const u0 = i / segsLon;
				const u1 = (i + 1) / segsLon;

				const p00 = evalPt(a0, th0);
				const p10 = evalPt(a1, th0);
				const p01 = evalPt(a0, th1);
				const p11 = evalPt(a1, th1);

				// Outward CCW: (a1,th0), (a0,th0), (a0,th1), (a1,th1)
				this.pushTri(
					p10.x, p10.y, p10.z, p10.nx, p10.ny, p10.nz, u1, v0,
					p00.x, p00.y, p00.z, p00.nx, p00.ny, p00.nz, u0, v0,
					p01.x, p01.y, p01.z, p01.nx, p01.ny, p01.nz, u0, v1,
					partType, ao
				);
				this.pushTri(
					p10.x, p10.y, p10.z, p10.nx, p10.ny, p10.nz, u1, v0,
					p01.x, p01.y, p01.z, p01.nx, p01.ny, p01.nz, u0, v1,
					p11.x, p11.y, p11.z, p11.nx, p11.ny, p11.nz, u1, v1,
					partType, ao
				);
			}
		}
	}

	/** Adds a crisp 4-sided neon halo collar wrapping a rectangular footprint (8 tris vs 48 tris!). */
	public addRectNeonHalo(
		cx: number,
		y: number,
		cz: number,
		w: number,
		d: number,
		barH: number,
		_barThick: number,
		partType: number
	): void {
		this.addBox(cx, y, cz, w, barH, d, partType, 1.0, 0.0, FACE_PX | FACE_NX | FACE_PZ | FACE_NZ);
	}

	/** Adds a thin circular neon halo ring around (cx, y, cz). */
	public addCircleNeonHalo(
		cx: number,
		y: number,
		cz: number,
		radius: number,
		barH: number,
		segs: number,
		partType: number,
		angleOffset = 0.0
	): void {
		this.addFrustum(cx, y - barH * 0.5, y + barH * 0.5, cz, radius, radius, segs, partType, 1.0, {
			angleOffset,
			flatShade: segs <= 8,
			capTop: false,
			capBottom: false
		});
	}

	public buildGeometry(): BufferGeometry {
		const geom = new BufferGeometry();
		geom.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
		geom.setAttribute('normal', new Float32BufferAttribute(this.norm, 3));
		geom.setAttribute('uv', new Float32BufferAttribute(this.uv, 2));
		geom.setAttribute('aPartType', new Float32BufferAttribute(this.part, 1));
		geom.setAttribute('aBldgIdx', new Float32BufferAttribute(this.bldgIdx, 1));
		geom.setAttribute('aStyleInfo', new Float32BufferAttribute(this.styleInfo, 4));
		geom.computeBoundingBox();
		geom.computeBoundingSphere();
		return geom;
	}
}

// --------------------------------------------------------------------------------
// Shared Rectangular / Tiered Bay Helpers (Border-Wall Inspired Deep Recesses!)
// --------------------------------------------------------------------------------
function addRecessedBoxTowerSection(
	builder: ArchMeshBuilder,
	cx: number,
	cz: number,
	w: number,
	d: number,
	y0: number,
	y1: number,
	opts: {
		recess: number;
		pylonSize: number;
		decks: number;
		addCrossBraces: boolean;
		addCenterMullion: boolean;
		addPylonBeacons: boolean;
		hasTopCrown: boolean;
		crownH: number;
		topRoofDeck: boolean;
		crownNeonPart?: number;
		deckNeonPart?: number;
	}
): void {
	const h = y1 - y0;
	if (h < 4.0) return;
	const crownH = opts.hasTopCrown ? Math.min(opts.crownH, h * 0.28) : 0.0;
	const shaftTop = y1 - crownH;
	const shaftH = shaftTop - y0;
	const hx = w * 0.5;
	const hz = d * 0.5;
	const rec = Math.min(opts.recess, Math.min(w, d) * 0.14);
	const py = Math.min(opts.pylonSize, Math.min(w, d) * 0.24);

	// 1. Deeply recessed cyber-glass core (inset behind outer armored corner pylons!)
	if (shaftH > 1.0) {
		builder.addBox(
			cx,
			y0 + shaftH * 0.5,
			cz,
			w - rec * 2.0,
			shaftH,
			d - rec * 2.0,
			PART_GLASS,
			0.62,
			0.0,
			FACE_NO_BOTTOM & ~FACE_PY
		);
	}

	// 2. Four monumental armored outer corner pylons + twin vertical 3D neon channels
	const pyCenterX = hx - py * 0.5;
	const pyCenterZ = hz - py * 0.5;
	for (const sx of [-1, 1]) {
		for (const sz of [-1, 1]) {
			const px = cx + sx * pyCenterX;
			const pz = cz + sz * pyCenterZ;
			builder.addBox(px, y0 + shaftH * 0.5, pz, py, shaftH, py, PART_ARMOR, 1.0, 0.0, FACE_NO_BOTTOM);

			// Physical 3D vertical neon channel inlaid on both outer faces of each corner pylon (outward faces only)
			const neonOffset = py * 0.5 + 0.12;
			const channelShift = py * 0.18;
			if (shaftH > 6.0) {
				const xFaceMask = (sx > 0 ? FACE_PX : FACE_NX) | FACE_PZ | FACE_NZ;
				const zFaceMask = (sz > 0 ? FACE_PZ : FACE_NZ) | FACE_PX | FACE_NX;
				builder.addBox(
					px + sx * neonOffset,
					y0 + shaftH * 0.5,
					pz - sz * channelShift,
					0.24,
					shaftH - 1.2,
					0.56,
					PART_NEON_PRIMARY,
					1.0,
					0.0,
					xFaceMask
				);
				builder.addBox(
					px - sx * channelShift,
					y0 + shaftH * 0.5,
					pz + sz * neonOffset,
					0.56,
					shaftH - 1.2,
					0.24,
					PART_NEON_PRIMARY,
					1.0,
					0.0,
					zFaceMask
				);
			}
		}
	}

	// 3. Recessed brushed-titanium vertical center mullions + optional diagonal cross-braces
	const innerW = w - py * 2.0;
	const innerD = d - py * 2.0;
	const mullDepth = rec * 0.62;
	if (opts.addCenterMullion && shaftH > 8.0) {
		if (innerW > 7.0) {
			for (const sz of [-1, 1]) {
				builder.addBox(cx, y0 + shaftH * 0.5, cz + sz * (hz - rec + mullDepth * 0.45), 1.35, shaftH, mullDepth, PART_TITANIUM, 0.84);
			}
		}
		if (innerD > 7.0) {
			for (const sx of [-1, 1]) {
				builder.addBox(cx + sx * (hx - rec + mullDepth * 0.45), y0 + shaftH * 0.5, cz, mullDepth, shaftH, 1.35, PART_TITANIUM, 0.84);
			}
		}
	}

	// 4. Horizontal structural mechanical deck girders dividing the shaft into recessed bays
	const deckCount = Math.max(0, opts.decks);
	const deckNeon = opts.deckNeonPart ?? PART_NEON_SECONDARY;
	const bayStep = shaftH / (deckCount + 1);
	for (let k = 1; k <= deckCount; k++) {
		const deckY = y0 + bayStep * k;
		const deckH = Math.min(3.8, bayStep * 0.18);
		const deckW = w - rec * 0.55;
		const deckD = d - rec * 0.55;
		builder.addBox(cx, deckY, cz, deckW, deckH, deckD, PART_ARMOR, 0.94);
		builder.addRectNeonHalo(cx, deckY - deckH * 0.36, cz, deckW + 0.14, deckD + 0.14, 0.44, 0.24, deckNeon);
		builder.addRectNeonHalo(cx, deckY + deckH * 0.36, cz, deckW + 0.14, deckD + 0.14, 0.44, 0.24, PART_NEON_PRIMARY);

		// Segmented pylon energy beacons at mechanical deck elevations (Border-Wall homage!)
		if (opts.addPylonBeacons) {
			for (const sx of [-1, 1]) {
				for (const sz of [-1, 1]) {
					const xMask = (sx > 0 ? FACE_PX : FACE_NX) | FACE_PZ | FACE_NZ;
					const zMask = (sz > 0 ? FACE_PZ : FACE_NZ) | FACE_PX | FACE_NX;
					const px = cx + sx * (hx + 0.14);
					const pz = cz + sz * (hz - py * 0.5);
					builder.addBox(px, deckY, pz, 0.28, deckH * 1.45, 0.85, PART_NEON_BEACON, 1.0, 0.0, xMask);
					builder.addBox(cx + sx * (hx - py * 0.5), deckY, cz + sz * (hz + 0.14), 0.85, deckH * 1.45, 0.28, PART_NEON_BEACON, 1.0, 0.0, zMask);
				}
			}
		}
	}

	// 5. Border-Wall-inspired diagonal structural cross-braces inside the central panoramic bay
	if (opts.addCrossBraces && bayStep >= 14.0 && bayStep <= 44.0) {
		const midBayIdx = Math.floor((deckCount + 1) * 0.5);
		const bY0 = y0 + midBayIdx * bayStep + 1.8;
		const bY1 = y0 + (midBayIdx + 1) * bayStep - 1.8;
		if (bY1 - bY0 > 8.0) {
			if (innerW >= 11.0) {
				const spanX = innerW * 0.44;
				const fz = hz - rec + 0.55;
				for (const sz of [-1, 1]) {
					builder.addBeam(cx - spanX, bY0, cz + sz * fz, cx, bY1, cz + sz * fz, 0.95, 0.75, PART_TITANIUM, 0.84, 0, 0, sz);
					builder.addBeam(cx + spanX, bY0, cz + sz * fz, cx, bY1, cz + sz * fz, 0.95, 0.75, PART_TITANIUM, 0.84, 0, 0, sz);
				}
			}
			if (innerD >= 11.0) {
				const spanZ = innerD * 0.44;
				const fx = hx - rec + 0.55;
				for (const sx of [-1, 1]) {
					builder.addBeam(cx + sx * fx, bY0, cz - spanZ, cx + sx * fx, bY1, cz, 0.95, 0.75, PART_TITANIUM, 0.84, sx, 0, 0);
					builder.addBeam(cx + sx * fx, bY0, cz + spanZ, cx + sx * fx, bY1, cz, 0.95, 0.75, PART_TITANIUM, 0.84, sx, 0, 0);
				}
			}
		}
	}

	// 6. Overhanging armored crown parapet + crisp neon halo + rooftop deck
	if (opts.hasTopCrown && crownH > 0.5) {
		const overhang = 0.45;
		const cw = w + overhang * 2.0;
		const cd = d + overhang * 2.0;
		builder.addBox(
			cx,
			shaftTop + crownH * 0.5,
			cz,
			cw,
			crownH,
			cd,
			PART_ARMOR,
			1.0,
			0.0,
			FACE_ALL,
			opts.topRoofDeck ? PART_ROOF : -1
		);
		builder.addRectNeonHalo(cx, shaftTop + 0.8, cz, cw + 0.14, cd + 0.14, 0.55, 0.28, PART_NEON_PRIMARY);
		builder.addRectNeonHalo(cx, y1 - 0.55, cz, cw + 0.16, cd + 0.16, 0.62, 0.30, opts.crownNeonPart ?? PART_NEON_BEACON);
	}
}

// --------------------------------------------------------------------------------
// Style 1: Rectangular High-Tech Monolith (East/West Border Wall Inspired)
// --------------------------------------------------------------------------------
function buildRectangularBuilding(builder: ArchMeshBuilder, b: BuildingFootprint, rng: SeededRandom): void {
	const w = b.maxX - b.minX;
	const d = b.maxZ - b.minZ;
	const cx = (b.minX + b.maxX) * 0.5;
	const cz = (b.minZ + b.maxZ) * 0.5;
	const H = b.height;

	// Ground armored impact plinth with dual horizontal cyber neon speed rails
	const plinthH = Math.min(9.0, H * 0.14);
	builder.addBox(cx, plinthH * 0.5, cz, w, plinthH, d, PART_ARMOR, 1.0, 0.0, FACE_NO_BOTTOM);
	builder.addRectNeonHalo(cx, 2.2, cz, w + 0.18, d + 0.18, 0.52, 0.26, PART_NEON_SECONDARY);
	builder.addRectNeonHalo(cx, plinthH - 1.3, cz, w + 0.18, d + 0.18, 0.52, 0.26, PART_NEON_PRIMARY);

	const decks = H > 145 ? 3 : H > 90 ? 2 : 1;
	addRecessedBoxTowerSection(builder, cx, cz, w, d, plinthH, H, {
		recess: 1.85,
		pylonSize: Math.min(5.2, Math.min(w, d) * 0.18),
		decks,
		addCrossBraces: H >= 92 && rng.next() < 0.72,
		addCenterMullion: true,
		addPylonBeacons: true,
		hasTopCrown: true,
		crownH: Math.min(7.0, H * 0.08),
		topRoofDeck: true,
		crownNeonPart: PART_NEON_BEACON,
		deckNeonPart: PART_NEON_SECONDARY
	});
}

// --------------------------------------------------------------------------------
// Style 2: Tiered Stepped Cyberpunk Ziggurat / Arcology
// --------------------------------------------------------------------------------
function buildTieredBuilding(builder: ArchMeshBuilder, b: BuildingFootprint, rng: SeededRandom): void {
	const w1 = b.maxX - b.minX;
	const d1 = b.maxZ - b.minZ;
	const cx = (b.minX + b.maxX) * 0.5;
	const cz = (b.minZ + b.maxZ) * 0.5;
	const H = b.height;

	const h1 = H * TIERED_H1_FRAC;
	const h2 = H * TIERED_H2_FRAC;
	const w2 = Math.max(16.0, w1 - TIERED_INSET_2 * 2.0);
	const d2 = Math.max(16.0, d1 - TIERED_INSET_2 * 2.0);
	const w3 = Math.max(12.0, w1 - TIERED_INSET_3 * 2.0);
	const d3 = Math.max(12.0, d1 - TIERED_INSET_3 * 2.0);

	// Base impact plinth
	const plinthH = 7.5;
	builder.addBox(cx, plinthH * 0.5, cz, w1, plinthH, d1, PART_ARMOR, 1.0, 0.0, FACE_NO_BOTTOM);
	builder.addRectNeonHalo(cx, 2.2, cz, w1 + 0.18, d1 + 0.18, 0.50, 0.26, PART_NEON_SECONDARY);
	builder.addRectNeonHalo(cx, plinthH - 1.1, cz, w1 + 0.18, d1 + 0.18, 0.48, 0.24, PART_NEON_PRIMARY);

	// Tier 1 Podium
	addRecessedBoxTowerSection(builder, cx, cz, w1, d1, plinthH, h1, {
		recess: 1.65,
		pylonSize: Math.min(4.8, Math.min(w1, d1) * 0.16),
		decks: h1 > 55 ? 1 : 0,
		addCrossBraces: false,
		addCenterMullion: true,
		addPylonBeacons: true,
		hasTopCrown: true,
		crownH: 3.6,
		topRoofDeck: true,
		crownNeonPart: PART_NEON_SECONDARY
	});

	// Tier 2 Mid-Shaft
	addRecessedBoxTowerSection(builder, cx, cz, w2, d2, h1, h2, {
		recess: 1.5,
		pylonSize: Math.min(4.2, Math.min(w2, d2) * 0.18),
		decks: h2 - h1 > 42 ? 1 : 0,
		addCrossBraces: rng.next() < 0.65,
		addCenterMullion: true,
		addPylonBeacons: true,
		hasTopCrown: true,
		crownH: 3.4,
		topRoofDeck: true,
		crownNeonPart: PART_NEON_BEACON
	});

	// Tier 3 Upper Crown Tower
	addRecessedBoxTowerSection(builder, cx, cz, w3, d3, h2, H, {
		recess: 1.25,
		pylonSize: Math.min(3.4, Math.min(w3, d3) * 0.20),
		decks: 0,
		addCrossBraces: false,
		addCenterMullion: false,
		addPylonBeacons: false,
		hasTopCrown: true,
		crownH: 4.5,
		topRoofDeck: true,
		crownNeonPart: PART_NEON_BEACON
	});
}

// --------------------------------------------------------------------------------
// Style 3: Cylindrical High-Tech Arcology Tower
// --------------------------------------------------------------------------------
function buildCylindricalBuilding(builder: ArchMeshBuilder, b: BuildingFootprint, rng: SeededRandom): void {
	const cx = b.centerX ?? (b.minX + b.maxX) * 0.5;
	const cz = b.centerZ ?? (b.minZ + b.maxZ) * 0.5;
	const R = b.radius ?? (b.maxX - b.minX) * 0.5;
	const H = b.height;
	const segs = R >= 30 ? 24 : 12;

	// 1. Armored circular base plinth + twin horizontal containment neon rings
	const plinthH = Math.min(8.5, H * 0.20);
	const lowerHaloY = Math.min(2.2, plinthH * 0.28);
	const upperHaloY = plinthH - Math.min(1.2, plinthH * 0.18);
	builder.addFrustum(cx, 0, plinthH, cz, R, R * 0.98, segs, PART_ARMOR, 1.0, { capTop: true });
	builder.addCircleNeonHalo(cx, lowerHaloY, cz, R + 0.18, 0.52, segs, PART_NEON_SECONDARY);
	builder.addCircleNeonHalo(cx, upperHaloY, cz, R + 0.12, 0.50, segs, PART_NEON_PRIMARY);

	const crownH = Math.min(6.2, Math.max(2.2, H * 0.075));
	const shaftTop = H - crownH;
	const shaftH = shaftTop - plinthH;
	const glassR = R - 1.55;

	// 2. Deeply recessed smooth cylindrical cyber-glass curtain wall
	builder.addFrustum(cx, plinthH, shaftTop, cz, glassR, glassR, segs, PART_GLASS_CURVED, 0.64, { flatShade: false });

	// 3. Protruding horizontal armored structural collar decks + glowing rings
	const deckCount = H > 145 ? 3 : H > 95 ? 2 : 1;
	const deckStep = shaftH / (deckCount + 1);
	const dh = Math.min(3.8, shaftH * 0.20);
	const beaconH = Math.min(4.8, shaftH * 0.26);
	for (let k = 1; k <= deckCount; k++) {
		const dy = plinthH + deckStep * k;
		builder.addRingCollar(cx, dy, cz, R - 0.15, dh, segs, PART_ARMOR, 0.94);
		builder.addCircleNeonHalo(cx, dy - dh * 0.36, cz, R + 0.06, 0.44, segs, PART_NEON_SECONDARY);
		builder.addCircleNeonHalo(cx, dy + dh * 0.36, cz, R + 0.06, 0.44, segs, PART_NEON_PRIMARY);
	}

	// 4. Six full-height protruding armored exoskeleton vertical pylon ribs + 6 titanium mullions
	const ribCount = 6;
	const rotBase = rng.next() < 0.5 ? 0.0 : Math.PI / ribCount;
	for (let i = 0; i < ribCount; i++) {
		const a = rotBase + (i / ribCount) * Math.PI * 2.0;
		const rMid = glassR + 0.92;
		const px = cx + Math.cos(a) * rMid;
		const pz = cz + Math.sin(a) * rMid;
		// Rotate box so its local X aligns radially along angle a
		builder.addBox(px, plinthH + shaftH * 0.5, pz, 2.0, shaftH, 2.3, PART_ARMOR, 1.0, -a, FACE_NO_BOTTOM);

		// Vertical 3D neon energy spine on outer edge of each rib
		const nx = cx + Math.cos(a) * (R + 0.28);
		const nz = cz + Math.sin(a) * (R + 0.28);
		builder.addBox(nx, plinthH + shaftH * 0.5, nz, 0.34, shaftH - 1.2, 0.62, PART_NEON_PRIMARY, 1.0, -a);

		// Segmented beacons at mechanical deck heights
		for (let k = 1; k <= deckCount; k++) {
			const dy = plinthH + deckStep * k;
			const bx = cx + Math.cos(a) * (R + 0.38);
			const bz = cz + Math.sin(a) * (R + 0.38);
			builder.addBox(bx, dy, bz, 0.32, beaconH, 0.92, PART_NEON_BEACON, 1.0, -a);
		}

		// Alternating recessed brushed-titanium secondary mullion halfway between ribs
		const ma = a + Math.PI / ribCount;
		const mx = cx + Math.cos(ma) * (glassR + 0.36);
		const mz = cz + Math.sin(ma) * (glassR + 0.36);
		builder.addBox(mx, plinthH + shaftH * 0.5, mz, 0.95, shaftH, 0.85, PART_TITANIUM, 0.84, -ma, FACE_NO_BOTTOM);
	}

	// 5. Overhanging armored circular crown parapet + flat circular turbine roof deck
	builder.addFrustum(cx, shaftTop, H, cz, R + 0.28, R + 0.28, segs, PART_ARMOR, 1.0, {
		capTop: true,
		capBottom: true,
		topPartType: PART_ROOF_CIRCULAR
	});
	builder.addCircleNeonHalo(cx, shaftTop + Math.min(0.75, crownH * 0.25), cz, R + 0.42, 0.54, segs, PART_NEON_PRIMARY);
	builder.addCircleNeonHalo(cx, H - Math.min(0.55, crownH * 0.22), cz, R + 0.44, 0.60, segs, PART_NEON_BEACON);
}

// --------------------------------------------------------------------------------
// Style 4: Cone-Shaped Tapered Conical Arcology Spire
// --------------------------------------------------------------------------------
function buildConeBuilding(builder: ArchMeshBuilder, b: BuildingFootprint, rng: SeededRandom): void {
	const cx = b.centerX ?? (b.minX + b.maxX) * 0.5;
	const cz = b.centerZ ?? (b.minZ + b.maxZ) * 0.5;
	const R = b.radius ?? (b.maxX - b.minX) * 0.5;
	const H = b.height;
	const segs = 12;

	// 1. Flared armored circular base plinth
	const plinthH = 8.0;
	builder.addFrustum(cx, 0, plinthH, cz, R, R * 0.93, segs, PART_ARMOR, 1.0, { capTop: true });
	builder.addCircleNeonHalo(cx, 2.2, cz, R + 0.16, 0.52, segs, PART_NEON_SECONDARY);
	builder.addCircleNeonHalo(cx, plinthH - 1.1, cz, R * 0.95 + 0.15, 0.48, segs, PART_NEON_PRIMARY);

	const crownH = 5.2;
	const coneTopY = H - crownH;
	const rGlassBot = R * 0.84;
	const rGlassTop = 4.4;

	// 2. Deeply recessed smooth tapered conical cyber-glass core
	builder.addFrustum(cx, plinthH, coneTopY, cz, rGlassBot, rGlassTop, segs, PART_GLASS_CURVED, 0.64, { flatShade: false });

	// 3. Stepped protruding armored horizontal structural collar rings stepping up the cone
	const ringFracs = H > 145 ? [0.24, 0.48, 0.72] : [0.30, 0.62];
	for (let k = 0; k < ringFracs.length; k++) {
		const u = ringFracs[k];
		const ry = plinthH + (coneTopY - plinthH) * u;
		const rAtY = rGlassBot + (rGlassTop - rGlassBot) * u;
		const collarR = rAtY + 1.55;
		builder.addRingCollar(cx, ry, cz, collarR, 3.2, segs, PART_ARMOR, 0.94);
		builder.addCircleNeonHalo(cx, ry + 1.15, cz, collarR + 0.18, 0.46, segs, PART_NEON_PRIMARY);
		builder.addCircleNeonHalo(cx, ry - 1.15, cz, collarR + 0.18, 0.42, segs, PART_NEON_SECONDARY);
	}

	// 4. Six sloped armored exoskeleton buttress ribs climbing from base to crown + sloped neon channels
	const ribCount = 6;
	const rotBase = rng.next() < 0.5 ? 0.0 : Math.PI / ribCount;
	for (let i = 0; i < ribCount; i++) {
		const a = rotBase + (i / ribCount) * Math.PI * 2.0;
		const ca = Math.cos(a), sa = Math.sin(a);
		const r0 = R * 0.93;
		const r1 = 5.2;
		builder.addBeam(
			cx + ca * r0, plinthH - 0.5, cz + sa * r0,
			cx + ca * r1, coneTopY + 0.4, cz + sa * r1,
			2.1, 2.2, PART_ARMOR, 1.0, ca, 0, sa
		);
		// Crisp sloped 3D neon spine running along the outer ridge of each buttress
		builder.addBeam(
			cx + ca * (r0 + 1.18), plinthH + 0.4, cz + sa * (r0 + 1.18),
			cx + ca * (r1 + 1.12), coneTopY - 0.3, cz + sa * (r1 + 1.12),
			0.52, 0.32, PART_NEON_PRIMARY, 1.0, ca, 0, sa
		);
	}

	// 5. Flat armored summit crown collar + glowing beacon halo + flat roof pad (for rooftop spires)
	const topCollarR = 5.6;
	builder.addFrustum(cx, coneTopY, H, cz, topCollarR * 1.06, topCollarR, segs, PART_ARMOR, 1.0, {
		capTop: true,
		capBottom: true,
		topPartType: PART_ROOF_CIRCULAR
	});
	builder.addCircleNeonHalo(cx, coneTopY + 0.8, cz, topCollarR + 0.45, 0.48, segs, PART_NEON_PRIMARY);
	builder.addCircleNeonHalo(cx, H - 0.55, cz, topCollarR + 0.22, 0.58, segs, PART_NEON_BEACON);
}

// --------------------------------------------------------------------------------
// Style 5: Monumental Stepped / Sloped Arcology Pyramid
// --------------------------------------------------------------------------------
function buildPyramidBuilding(builder: ArchMeshBuilder, b: BuildingFootprint): void {
	const w = b.maxX - b.minX;
	const d = b.maxZ - b.minZ;
	const side = Math.min(w, d);
	const cx = (b.minX + b.maxX) * 0.5;
	const cz = (b.minZ + b.maxZ) * 0.5;
	const H = b.height;

	// 1. Heavy armored square base plinth with glowing perimeter speed rails
	const plinthH = 8.0;
	builder.addBox(cx, plinthH * 0.5, cz, side, plinthH, side, PART_ARMOR, 1.0, 0.0, FACE_NO_BOTTOM);
	builder.addRectNeonHalo(cx, 2.2, cz, side + 0.18, side + 0.18, 0.54, 0.26, PART_NEON_SECONDARY);
	builder.addRectNeonHalo(cx, plinthH - 1.2, cz, side + 0.18, side + 0.18, 0.52, 0.26, PART_NEON_PRIMARY);

	const apexH = 4.8;
	const pyrTopY = H - apexH;
	const botHalf = side * 0.5 - 2.0; // Inset behind armored steps & corner buttresses!
	const topHalf = 4.6;

	// 2. Deeply recessed sloped square cyber-glass pyramid core (4-sided frustum rotated 45 deg)
	builder.addFrustum(cx, plinthH, pyrTopY, cz, botHalf * Math.SQRT2, topHalf * Math.SQRT2, 4, PART_GLASS, 0.62, {
		angleOffset: Math.PI * 0.25,
		flatShade: true
	});

	// 3. Stepped horizontal armored terrace collars wrapping the pyramid (creating deep shadow ledges!)
	const stepFracs = H > 105 ? [0.26, 0.52, 0.78] : [0.32, 0.66];
	for (let k = 0; k < stepFracs.length; k++) {
		const u = stepFracs[k];
		const sy = plinthH + (pyrTopY - plinthH) * u;
		const halfAtY = botHalf + (topHalf - botHalf) * u;
		const terraceSide = (halfAtY + 1.85) * 2.0;
		const terraceH = 3.4;
		builder.addBox(cx, sy, cz, terraceSide, terraceH, terraceSide, PART_ARMOR, 0.94);
		builder.addRectNeonHalo(cx, sy - terraceH * 0.36, cz, terraceSide + 0.16, terraceSide + 0.16, 0.44, 0.24, PART_NEON_SECONDARY);
		builder.addRectNeonHalo(cx, sy + terraceH * 0.36, cz, terraceSide + 0.16, terraceSide + 0.16, 0.46, 0.24, PART_NEON_PRIMARY);
	}

	// 4. Four monumental sloped armored corner buttress ridges + glowing diagonal 3D neon spines
	const cornerBot = side * 0.5 - 1.0;
	const cornerTop = topHalf + 0.85;
	for (const sx of [-1, 1]) {
		for (const sz of [-1, 1]) {
			const diagNX = sx * 0.7071;
			const diagNZ = sz * 0.7071;
			builder.addBeam(
				cx + sx * cornerBot, plinthH - 0.5, cz + sz * cornerBot,
				cx + sx * cornerTop, pyrTopY + 0.4, cz + sz * cornerTop,
				3.0, 2.8, PART_ARMOR, 1.0, diagNX, 0, diagNZ
			);
			builder.addBeam(
				cx + sx * (cornerBot + 1.05), plinthH + 0.3, cz + sz * (cornerBot + 1.05),
				cx + sx * (cornerTop + 1.00), pyrTopY - 0.2, cz + sz * (cornerTop + 1.00),
				0.64, 0.34, PART_NEON_PRIMARY, 1.0, diagNX, 0, diagNZ
			);
		}
	}

	// 5. Four brushed-titanium central sloped spine mullions climbing the center of each face
	for (const [fx, fz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
		builder.addBeam(
			cx + fx * (botHalf + 0.45), plinthH, cz + fz * (botHalf + 0.45),
			cx + fx * (topHalf + 0.45), pyrTopY, cz + fz * (topHalf + 0.45),
			1.45, 0.9, PART_TITANIUM, 0.86, fx, 0, fz
		);
	}

	// 6. Flat truncated square Apex Observatory Crown + beacon halo + roof grid deck
	const crownSide = (topHalf + 1.1) * 2.0;
	builder.addBox(cx, pyrTopY + apexH * 0.5, cz, crownSide, apexH, crownSide, PART_ARMOR, 1.0, 0.0, FACE_ALL, PART_ROOF);
	builder.addRectNeonHalo(cx, pyrTopY + 0.8, cz, crownSide + 0.16, crownSide + 0.16, 0.48, 0.26, PART_NEON_PRIMARY);
	builder.addRectNeonHalo(cx, H - 0.5, cz, crownSide + 0.18, crownSide + 0.18, 0.58, 0.28, PART_NEON_BEACON);
}

// --------------------------------------------------------------------------------
// Style 6: Half-Sphere Shaped Armored Geodesic Cyber-Dome
// --------------------------------------------------------------------------------
function buildDomeBuilding(builder: ArchMeshBuilder, b: BuildingFootprint): void {
	const cx = b.centerX ?? (b.minX + b.maxX) * 0.5;
	const cz = b.centerZ ?? (b.minZ + b.maxZ) * 0.5;
	const R = b.radius ?? (b.maxX - b.minX) * 0.5;
	const H = b.height;
	const segs = 12;

	const drumH = R >= 20 ? 9.0 : 7.5;
	const zenithH = 2.0;
	const domeH = Math.max(10.0, H - drumH - zenithH * 0.35);

	// 1. Armored circular base drum: lower impact collar + recessed glass gallery + upper equatorial collar
	builder.addFrustum(cx, 0, 2.8, cz, R, R, segs, PART_ARMOR, 1.0, { capTop: true });
	builder.addCircleNeonHalo(cx, 1.4, cz, R + 0.18, 0.50, segs, PART_NEON_SECONDARY);
	builder.addFrustum(cx, 2.8, drumH - 1.6, cz, R - 1.35, R - 1.35, segs, PART_GLASS_CURVED, 0.64);
	builder.addRingCollar(cx, drumH - 0.8, cz, R + 0.25, 1.8, segs, PART_ARMOR, 1.0);
	builder.addCircleNeonHalo(cx, drumH - 0.25, cz, R + 0.42, 0.52, segs, PART_NEON_PRIMARY);

	// 2. Deeply recessed hemispherical cyber-glass dome shell (stops cleanly below zenith oculus platform)
	const maxTheta = Math.PI * 0.395; // cos(maxTheta) ≈ 0.324 -> opening matches zenith collar
	const glassR = R - 1.15;
	builder.addHemisphere(cx, drumH, cz, glassR, domeH, segs, 5, maxTheta, PART_GLASS_CURVED, 0.68);

	// 3. Mid-latitude brushed-titanium structural ring + glowing secondary latitude halo
	const midTheta = maxTheta * 0.50;
	const midR = (glassR + 0.55) * Math.cos(midTheta);
	const midY = drumH + domeH * Math.sin(midTheta);
	builder.addRingCollar(cx, midY, cz, midR + 0.35, 1.35, segs, PART_TITANIUM, 0.88);
	builder.addCircleNeonHalo(cx, midY, cz, midR + 0.55, 0.42, segs, PART_NEON_SECONDARY);

	// 4. Six perimeter pier buttresses + curved armored meridian arch ribs + glowing 3D neon spines
	const archCount = 6;
	const archSegs = 4;
	for (let i = 0; i < archCount; i++) {
		const a = (i / archCount) * Math.PI * 2.0;
		const ca = Math.cos(a), sa = Math.sin(a);

		// Ground drum armored buttress pier
		builder.addBox(
			cx + ca * (R - 0.6), drumH * 0.5, cz + sa * (R - 0.6),
			2.2, drumH, 2.1, PART_ARMOR, 1.0, -a, FACE_NO_BOTTOM
		);

		// Sweep curved armored meridian arch rib + glowing neon spine over the recessed glass dome
		for (let s = 0; s < archSegs; s++) {
			const t0 = (s / archSegs) * maxTheta;
			const t1 = ((s + 1) / archSegs) * maxTheta;
			const rOuter = glassR + 0.85;
			const rNeon = glassR + 1.48;
			const yScale = domeH + 0.65;
			const yNeonScale = domeH + 1.25;

			const x0 = cx + ca * Math.cos(t0) * rOuter;
			const y0 = drumH + Math.sin(t0) * yScale;
			const z0 = cz + sa * Math.cos(t0) * rOuter;

			const x1 = cx + ca * Math.cos(t1) * rOuter;
			const y1 = drumH + Math.sin(t1) * yScale;
			const z1 = cz + sa * Math.cos(t1) * rOuter;

			const tMid = (t0 + t1) * 0.5;
			const rnx = ca * Math.cos(tMid);
			const rny = Math.sin(tMid);
			const rnz = sa * Math.cos(tMid);

			builder.addBeam(x0, y0, z0, x1, y1, z1, 1.55, 1.35, PART_ARMOR, 1.0, rnx, rny, rnz);

			const nx0 = cx + ca * Math.cos(t0) * rNeon;
			const ny0 = drumH + Math.sin(t0) * yNeonScale;
			const nz0 = cz + sa * Math.cos(t0) * rNeon;
			const nx1 = cx + ca * Math.cos(t1) * rNeon;
			const ny1 = drumH + Math.sin(t1) * yNeonScale;
			const nz1 = cz + sa * Math.cos(t1) * rNeon;
			builder.addBeam(nx0, ny0, nz0, nx1, ny1, nz1, 0.44, 0.26, PART_NEON_PRIMARY, 1.0, rnx, rny, rnz);
		}
	}

	// 5. Flat armored Zenith Oculus Platform at y = H (cleanly supports rooftop spires!)
	const zenR = Math.max(4.8, R * 0.34);
	const zenBotY = drumH + Math.sin(maxTheta) * domeH - 0.6;
	builder.addFrustum(cx, zenBotY, H, cz, zenR * 1.08, zenR, segs, PART_ARMOR, 1.0, {
		capTop: true,
		capBottom: true,
		topPartType: PART_ROOF_CIRCULAR
	});
	builder.addCircleNeonHalo(cx, H - 0.45, cz, zenR + 0.22, 0.56, segs, PART_NEON_BEACON);
}

// --------------------------------------------------------------------------------
// Style 7: L-Shaped Angular Courtyard Command Complex (True L-Footprint!)
// --------------------------------------------------------------------------------
function buildLShapeBuilding(builder: ArchMeshBuilder, b: BuildingFootprint, rng: SeededRandom): void {
	const W = b.maxX - b.minX;
	const D = b.maxZ - b.minZ;
	const H = b.height;
	const ori = ((b.orientation ?? 0) % 4 + 4) % 4;

	const armW = W >= 40 ? 20.0 : 15.0;
	const armD = D >= 40 ? 20.0 : 15.0;

	// Anchor corner tower box (full height H) + Wing X (mid-high) + Wing Z (stepped lower)
	let tMinX: number, tMaxX: number, tMinZ: number, tMaxZ: number;
	let wxMinX: number, wxMaxX: number, wxMinZ: number, wxMaxZ: number;
	let wzMinX: number, wzMaxX: number, wzMinZ: number, wzMaxZ: number;

	if (ori === 0) {
		tMinX = b.minX; tMaxX = b.minX + armW; tMinZ = b.minZ; tMaxZ = b.minZ + armD;
		wxMinX = tMaxX; wxMaxX = b.maxX; wxMinZ = b.minZ; wxMaxZ = tMaxZ;
		wzMinX = b.minX; wzMaxX = tMaxX; wzMinZ = tMaxZ; wzMaxZ = b.maxZ;
	} else if (ori === 1) {
		tMinX = b.maxX - armW; tMaxX = b.maxX; tMinZ = b.minZ; tMaxZ = b.minZ + armD;
		wxMinX = b.minX; wxMaxX = tMinX; wxMinZ = b.minZ; wxMaxZ = tMaxZ;
		wzMinX = tMinX; wzMaxX = b.maxX; wzMinZ = tMaxZ; wzMaxZ = b.maxZ;
	} else if (ori === 2) {
		tMinX = b.maxX - armW; tMaxX = b.maxX; tMinZ = b.maxZ - armD; tMaxZ = b.maxZ;
		wxMinX = b.minX; wxMaxX = tMinX; wxMinZ = tMinZ; wxMaxZ = b.maxZ;
		wzMinX = tMinX; wzMaxX = b.maxX; wzMinZ = b.minZ; wzMaxZ = tMinZ;
	} else {
		tMinX = b.minX; tMaxX = b.minX + armW; tMinZ = b.maxZ - armD; tMaxZ = b.maxZ;
		wxMinX = tMaxX; wxMaxX = b.maxX; wxMinZ = tMinZ; wxMaxZ = b.maxZ;
		wzMinX = b.minX; wzMaxX = tMaxX; wzMinZ = b.minZ; wzMaxZ = tMinZ;
	}

	const wingXH = Math.max(28.0, Math.round(H * rng.range(0.58, 0.72) * 2) * 0.5);
	const wingZH = Math.max(24.0, Math.round(H * rng.range(0.46, 0.60) * 2) * 0.5);
	const plinthH = 7.5;

	// Build each of the 3 flush-abutting L-volumes (anchor tower + X-wing + Z-wing) with shared plinth elevation
	const buildWing = (
		x0: number,
		x1: number,
		z0: number,
		z1: number,
		wingH: number,
		isAnchor: boolean
	): void => {
		const w = x1 - x0;
		const d = z1 - z0;
		if (w < 4 || d < 4) return;
		const cx = (x0 + x1) * 0.5;
		const cz = (z0 + z1) * 0.5;

		// Shared armored ground plinth
		builder.addBox(cx, plinthH * 0.5, cz, w, plinthH, d, PART_ARMOR, 1.0, 0.0, FACE_NO_BOTTOM);
		builder.addRectNeonHalo(cx, 2.2, cz, w + 0.16, d + 0.16, 0.48, 0.24, PART_NEON_SECONDARY);
		builder.addRectNeonHalo(cx, plinthH - 1.1, cz, w + 0.16, d + 0.16, 0.46, 0.22, PART_NEON_PRIMARY);

		addRecessedBoxTowerSection(builder, cx, cz, w, d, plinthH, wingH, {
			recess: Math.min(1.5, Math.min(w, d) * 0.11),
			pylonSize: Math.min(3.6, Math.min(w, d) * 0.22),
			decks: wingH > 110 ? 2 : wingH > 55 ? 1 : 0,
			addCrossBraces: isAnchor && wingH > 95,
			addCenterMullion: Math.max(w, d) >= 18,
			addPylonBeacons: isAnchor,
			hasTopCrown: true,
			crownH: isAnchor ? 5.2 : 3.8,
			topRoofDeck: true,
			crownNeonPart: isAnchor ? PART_NEON_BEACON : PART_NEON_SECONDARY
		});
	};

	buildWing(tMinX, tMaxX, tMinZ, tMaxZ, H, true);
	buildWing(wxMinX, wxMaxX, wxMinZ, wxMaxZ, wingXH, false);
	buildWing(wzMinX, wzMaxX, wzMinZ, wzMaxZ, wingZH, false);
}

// --------------------------------------------------------------------------------
// Style 8: Wide & Short Horizontal Data-Foundry / Cyber-Pavilion
// --------------------------------------------------------------------------------
function buildWideShortBuilding(builder: ArchMeshBuilder, b: BuildingFootprint): void {
	const W = b.maxX - b.minX;
	const D = b.maxZ - b.minZ;
	const cx = (b.minX + b.maxX) * 0.5;
	const cz = (b.minZ + b.maxZ) * 0.5;
	const H = b.height;
	const longX = W >= D;
	const longLen = longX ? W : D;
	const shortLen = longX ? D : W;

	// 1. Armored ground foundation plinth with continuous dual neon speed rails
	const plinthH = Math.min(5.2, H * 0.22);
	builder.addBox(cx, plinthH * 0.5, cz, W, plinthH, D, PART_ARMOR, 1.0, 0.0, FACE_NO_BOTTOM);
	builder.addRectNeonHalo(cx, 1.8, cz, W + 0.18, D + 0.18, 0.48, 0.24, PART_NEON_SECONDARY);
	builder.addRectNeonHalo(cx, plinthH - 0.9, cz, W + 0.18, D + 0.18, 0.44, 0.22, PART_NEON_PRIMARY);

	const canopyH = Math.min(4.2, H * 0.17);
	const hallTop = H - canopyH;
	const hallH = hallTop - plinthH;
	const hallMidY = plinthH + hallH * 0.5;

	// 2. Deeply recessed panoramic cyber-glass hall (1.6m recess on long sides, 1.2m on ends!)
	const recX = longX ? 1.2 : 1.75;
	const recZ = longX ? 1.75 : 1.2;
	builder.addBox(cx, hallMidY, cz, W - recX * 2.0, hallH, D - recZ * 2.0, PART_GLASS, 0.62, 0.0, FACE_NO_BOTTOM & ~FACE_PY);

	// Horizontal brushed-titanium mid-hall transom beam wrapping all 4 recessed glass walls
	builder.addBox(cx, hallMidY, cz, W - recX * 1.15, 1.35, D - recZ * 1.15, PART_TITANIUM, 0.84);

	// 3. Rhythmic protruding full-wrap armored structural portal bents (exoskeleton ribs!)
	const bentCount = longLen >= 40 ? 5 : 4;
	const bentThick = 2.6;
	const bentSpan = longLen - bentThick;
	for (let i = 0; i < bentCount; i++) {
		const t = bentCount > 1 ? i / (bentCount - 1) - 0.5 : 0.0;
		const along = t * bentSpan;

		if (longX) {
			const bx = cx + along;
			// Left & right protruding wall ribs
			builder.addBox(bx, hallMidY, cz + D * 0.5 - 1.1, bentThick, hallH, 2.2, PART_ARMOR, 1.0, 0.0, FACE_NO_BOTTOM);
			builder.addBox(bx, hallMidY, cz - D * 0.5 + 1.1, bentThick, hallH, 2.2, PART_ARMOR, 1.0, 0.0, FACE_NO_BOTTOM);
			// Crisp vertical 3D neon accent strips on outer rib faces
			builder.addBox(bx, hallMidY, cz + D * 0.5 + 0.14, 0.52, hallH - 0.8, 0.28, PART_NEON_PRIMARY, 1.0);
			builder.addBox(bx, hallMidY, cz - D * 0.5 - 0.14, 0.52, hallH - 0.8, 0.28, PART_NEON_PRIMARY, 1.0);
		} else {
			const bz = cz + along;
			builder.addBox(cx + W * 0.5 - 1.1, hallMidY, bz, 2.2, hallH, bentThick, PART_ARMOR, 1.0, 0.0, FACE_NO_BOTTOM);
			builder.addBox(cx - W * 0.5 + 1.1, hallMidY, bz, 2.2, hallH, bentThick, PART_ARMOR, 1.0, 0.0, FACE_NO_BOTTOM);
			builder.addBox(cx + W * 0.5 + 0.14, hallMidY, bz, 0.28, hallH - 0.8, 0.52, PART_NEON_PRIMARY, 1.0);
			builder.addBox(cx - W * 0.5 - 0.14, hallMidY, bz, 0.28, hallH - 0.8, 0.52, PART_NEON_PRIMARY, 1.0);
		}
	}

	// Short-end sleek diagonal brushed-titanium structural K-braces tucked neatly inside recess
	if (shortLen >= 18.0 && hallH >= 7.0) {
		const halfShort = shortLen * 0.32;
		if (longX) {
			for (const sx of [-1, 1]) {
				const ex = cx + sx * (W * 0.5 - recX + 0.35);
				builder.addBeam(ex, plinthH + 0.6, cz - halfShort, ex, hallTop - 0.6, cz, 0.68, 0.55, PART_TITANIUM, 0.84, sx, 0, 0);
				builder.addBeam(ex, plinthH + 0.6, cz + halfShort, ex, hallTop - 0.6, cz, 0.68, 0.55, PART_TITANIUM, 0.84, sx, 0, 0);
			}
		} else {
			for (const sz of [-1, 1]) {
				const ez = cz + sz * (D * 0.5 - recZ + 0.35);
				builder.addBeam(cx - halfShort, plinthH + 0.6, ez, cx, hallTop - 0.6, ez, 0.68, 0.55, PART_TITANIUM, 0.84, 0, 0, sz);
				builder.addBeam(cx + halfShort, plinthH + 0.6, ez, cx, hallTop - 0.6, ez, 0.68, 0.55, PART_TITANIUM, 0.84, 0, 0, sz);
			}
		}
	}

	// 4. Cantilevered overhanging armored roof canopy + dual longitudinal neon fascia strips + roof deck
	const ovX = longX ? 0.6 : 0.85;
	const ovZ = longX ? 0.85 : 0.6;
	builder.addBox(
		cx,
		hallTop + canopyH * 0.5,
		cz,
		W + ovX * 2.0,
		canopyH,
		D + ovZ * 2.0,
		PART_ARMOR,
		1.0,
		0.0,
		FACE_ALL,
		PART_ROOF
	);
	builder.addRectNeonHalo(cx, hallTop + 0.65, cz, W + ovX * 2.0 + 0.16, D + ovZ * 2.0 + 0.16, 0.50, 0.26, PART_NEON_PRIMARY);
	builder.addRectNeonHalo(cx, H - 0.45, cz, W + ovX * 2.0 + 0.18, D + ovZ * 2.0 + 0.18, 0.56, 0.28, PART_NEON_BEACON);
}

// --------------------------------------------------------------------------------
// Shared High-Tech Architectural Building Shader Pair (Opaque + GPU Cutout Overlay)
// --------------------------------------------------------------------------------
function createRegionBuildingShaderPair(
	useStagger = true,
	losUniforms: LosCutoutSharedUniforms = createLosCutoutSharedUniforms()
): { material: ShaderMaterial; depthPrepassMaterial: ShaderMaterial; transparentMaterial: ShaderMaterial } {
	const uniforms = addFarSkyboxUniforms({
		uTime: { value: 0.0 },
		uReflectionsEnabled: { value: 1.0 },
		uPowerDown: { value: 0.0 },
		uDropFrac: { value: 0.0 },
		uLosTargetPos: losUniforms.uLosTargetPos,
		uLosCutoutParams: losUniforms.uLosCutoutParams,
		uLosCutoutActive: { value: 0.0 }
	});

	const vertexShader = `
			precision highp float;
			uniform float uDropFrac;
			attribute float aPartType;
			attribute float aBldgIdx;
			attribute vec4 aStyleInfo;

			varying vec3 vWorldPosition;
			varying vec3 vWorldNormal;
			varying vec2 vUv;
			varying float vPartType;
			varying float vLocalY;
			varying vec4 vStyleInfo;
			invariant gl_Position;

			void main() {
				vUv = uv;
				vPartType = aPartType;
				vLocalY = position.y;
				vStyleInfo = aStyleInfo;

				float bldgSeed = floor(aStyleInfo.y + 0.5);
				float bldgH = max(aStyleInfo.z, 1.0);
				float dFrac = clamp(uDropFrac, 0.0, 1.0);
				${
					useStagger
						? `float stagger = fract(bldgSeed * 0.1731) * 0.22;
				float localFrac = clamp(dFrac * 1.22 - stagger, 0.0, 1.0);
				float smoothDrop = localFrac * localFrac * (3.0 - 2.0 * localFrac);
				float dropY = smoothDrop * (bldgH + 2.5);`
						: `float smoothDrop = dFrac * dFrac * (3.0 - 2.0 * dFrac);
				float dropY = smoothDrop * (bldgH + 0.8);`
				}

				vec3 displaced = position;
				displaced.y -= dropY;

				vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
				vWorldPosition = worldPos.xyz;
				vWorldNormal = normalize(mat3(modelMatrix) * normal);
				gl_Position = projectionMatrix * viewMatrix * worldPos;
			}
		`;

	const buildFragmentShader = (isCutoutOverlay: boolean): string => `
			precision highp float;

			uniform float uTime;
			uniform float uReflectionsEnabled;
			uniform float uPowerDown;
			${FAR_SKYBOX_UNIFORMS_GLSL}
			${LOS_CUTOUT_GLSL}

			varying vec3 vWorldPosition;
			varying vec3 vWorldNormal;
			varying vec2 vUv;
			varying float vPartType;
			varying float vLocalY;
			varying vec4 vStyleInfo;

			float hash21(vec2 p) {
				p = fract(p * vec2(123.34, 456.21));
				p += dot(p, p + 45.32);
				return fract(p.x * p.y);
			}

			void getPaletteColors(float palId, out vec3 colPrimary, out vec3 colSecondary, out vec3 colBeacon) {
				if (palId < 0.5) {
					// Scheme 0: Containment Border-Wall Core (Cyan + Cyber Green + Hot Magenta)
					colPrimary   = vec3(0.06, 1.50, 2.05);
					colSecondary = vec3(0.10, 1.72, 0.44);
					colBeacon    = vec3(1.82, 0.14, 1.24);
				} else if (palId < 1.5) {
					// Scheme 1: Grand Avenue Royal (Cyan + Hot Magenta + Solar Amber)
					colPrimary   = vec3(0.06, 1.50, 2.05);
					colSecondary = vec3(1.80, 0.14, 1.22);
					colBeacon    = vec3(1.88, 1.15, 0.14);
				} else if (palId < 2.5) {
					// Scheme 2: Arcane Spire (Neon Violet + Cyber Cyan + Hot Magenta)
					colPrimary   = vec3(0.95, 0.28, 2.02);
					colSecondary = vec3(0.06, 1.48, 2.00);
					colBeacon    = vec3(1.82, 0.16, 1.24);
				} else {
					// Scheme 3: Cyber Foundry (Solar Amber + Cyber Cyan + Cyber Green)
					colPrimary   = vec3(1.86, 1.15, 0.14);
					colSecondary = vec3(0.06, 1.48, 2.00);
					colBeacon    = vec3(0.12, 1.66, 0.46);
				}
			}

			void main() {
				// Cleanly clip sunken building geometry below the opaque arena floor during collapse
				if (vWorldPosition.y < -0.02) discard;

				float cutoutRim = 0.0;
				float cutoutAlpha = computeLosCutoutAlpha(vWorldPosition, cutoutRim);
				${isCutoutOverlay ? 'if (cutoutAlpha >= 0.999) discard;' : 'if (cutoutAlpha < 0.999) discard;'}

				float lightOn = 1.0 - clamp(uPowerDown, 0.0, 1.0);
				vec3 n = normalize(vWorldNormal);
				vec3 viewDir = normalize(cameraPosition - vWorldPosition);
				float ndotv = clamp(abs(dot(n, viewDir)), 0.0, 1.0);
				float fresnel = pow(1.0 - ndotv, 2.35);

				// Snap per-building constants cleanly to integers (immune to triangle barycentric interpolation jitter!)
				float palId = floor(vStyleInfo.x + 0.5);
				float bldgSeed = floor(vStyleInfo.y + 0.5);
				float bldgH = max(vStyleInfo.z, 1.0);
				float recessAO = vStyleInfo.w;

				vec3 colPrimary, colSecondary, colBeacon;
				getPaletteColors(palId, colPrimary, colSecondary, colBeacon);

				// Shared directional studio key + cool fill lighting (harmonized with East/West Border Walls)
				vec3 keyDir = normalize(vec3(0.36, 0.76, 0.52));
				float keyLit = max(dot(n, keyDir), 0.0);
				float fillLit = max(dot(n, vec3(-0.60, 0.30, -0.50)), 0.0);
				vec3 halfDir = normalize(keyDir + viewDir);
				float spec = pow(max(dot(n, halfDir), 0.0), 36.0) * uReflectionsEnabled;
				float heightGrad = clamp(vLocalY / bldgH, 0.0, 1.0);

				vec3 finalColor;

				if (vPartType > 0.88) {
					// --- Physical 3D Neon Accent Bars & Beacons (HDR bloom) ---
					float wave = 0.82 + 0.22 * sin(vLocalY * 0.095 - uTime * 3.1 + bldgSeed * 2.17);
					float horizWave = 0.84 + 0.20 * sin((vWorldPosition.x + vWorldPosition.z) * 0.06 - uTime * 3.4 + bldgSeed);

					vec3 litCol;
					vec3 dimCol;
					if (vPartType < 1.5) {
						litCol = colPrimary * wave;
						dimCol = vec3(0.014, 0.032, 0.044);
					} else if (vPartType < 2.5) {
						litCol = colSecondary * horizWave;
						dimCol = vec3(0.014, 0.036, 0.022);
					} else {
						litCol = colBeacon * (0.85 + 0.26 * sin(vLocalY * 0.14 - uTime * 4.2 + bldgSeed * 3.1));
						dimCol = vec3(0.034, 0.014, 0.028);
					}
					finalColor = mix(dimCol, litCol, lightOn);
				} else if (vPartType > 0.62) {
					// --- Architectural Rooftop Deck (Rectangular 5m Grid OR Circular Concentric Turbine Deck) ---
					vec3 deckBase = mix(vec3(0.008, 0.014, 0.018), vec3(0.018, 0.026, 0.048), lightOn)
					              * (0.55 + 0.50 * keyLit) + vec3(0.10, 0.14, 0.22) * spec * 0.5;
					vec3 accentNorm = colPrimary * 0.58;
					if (vPartType > 0.77) {
						// Circular roof: concentric turbine rings + 8 radial spokes + outer rim
						vec2 rc = vUv - 0.5;
						float rCenter = length(rc);
						float ang = (abs(rc.x) > 1e-4 || abs(rc.y) > 1e-4) ? atan(rc.y, rc.x) : 0.0;
						float rim = smoothstep(0.41, 0.485, rCenter);
						float rings = smoothstep(0.010, 0.0, abs(rCenter - 0.34))
						            + smoothstep(0.009, 0.0, abs(rCenter - 0.20));
						float spokes = smoothstep(0.05, 0.0, abs(fract(ang * 8.0 / 6.2831853) - 0.5))
						             * step(0.12, rCenter) * step(rCenter, 0.45);
						vec3 roofGlow = (accentNorm * (rim * 1.25 + rings * 1.15 + spokes * 0.55) + vec3(0.28) * rings) * lightOn;
						finalColor = deckBase + roofGlow;
					} else {
						// Rectangular / L-shape / Pyramid roof: crisp 5m world grid + perimeter rim
						vec2 gridCoord = vWorldPosition.xz / 5.0;
						vec2 fw = max(fwidth(gridCoord), vec2(1e-4));
						vec2 c = fract(gridCoord + 0.5) - 0.5;
						float hw = (0.18 * 0.5) / 5.0;
						vec2 p1 = c - fw * 0.5;
						vec2 p2 = c + fw * 0.5;
						vec2 lineAxis = clamp((min(p2, hw) - max(p1, -hw)) / fw, 0.0, 1.0);
						vec2 blendWeight = smoothstep(vec2(0.5), vec2(1.0), fw);
						lineAxis = mix(lineAxis, vec2(2.0 * hw), blendWeight);
						float gridLine = 1.0 - (1.0 - lineAxis.x) * (1.0 - lineAxis.y);

						float edgeBorder = max(abs(vUv.x - 0.5), abs(vUv.y - 0.5));
						float rim = smoothstep(0.41, 0.49, edgeBorder);
						vec3 roofGlow = (accentNorm * (gridLine * 0.95 + rim * 1.15) + vec3(0.32) * gridLine) * lightOn;
						finalColor = deckBase + roofGlow;
					}
				} else if (vPartType > 0.12 && vPartType < 0.38) {
					// --- Deep Physically Recessed Cyber-Glass Facade Curtain ---
					bool isCurvedGlass = vPartType > 0.27;
					float horizWorld = (abs(n.x) > abs(n.z)) ? vWorldPosition.z : vWorldPosition.x;
					// 60.0 is an exact integer multiple of both 2.5m window bays (24) & 5.0m cyber lattice (12)
					float horizCoord = isCurvedGlass ? (vUv.x * 60.0) : horizWorld;

					vec2 cellSize = vec2(2.5, 3.6); // Realistic 2.5m window bay x 3.6m floor story
					vec2 p = vec2(horizCoord, vLocalY);
					vec2 fCoord = p / cellSize;
					vec2 cellIdx = floor(fCoord);
					vec2 cellFrac = fract(fCoord);
					vec2 px = max(fwidth(fCoord), vec2(0.005));

					// Architectural floor spandrel (bottom 30% opaque dark slab) + slim mullions
					float inGlassX = smoothstep(0.08 - px.x, 0.08 + px.x, cellFrac.x)
					               * smoothstep(0.92 + px.x, 0.92 - px.x, cellFrac.x);
					float inGlassY = smoothstep(0.30 - px.y, 0.30 + px.y, cellFrac.y)
					               * smoothstep(0.92 + px.y, 0.92 - px.y, cellFrac.y);
					float glassPane = inGlassX * inGlassY * step(2.0, vLocalY);

					// Clustered suite lighting (groups of 3 adjacent bays share occupancy like real offices/labs!)
					vec2 wrappedCell = mod(cellIdx, 128.0);
					vec2 suiteIdx = vec2(floor(wrappedCell.x / 3.0), wrappedCell.y);
					float suiteRand = hash21(suiteIdx + vec2(bldgSeed * 13.0, bldgSeed * 7.0));
					float paneRand = hash21(wrappedCell + vec2(bldgSeed * 29.0, bldgSeed * 11.0));
					float floorBand = hash21(vec2(wrappedCell.y, bldgSeed * 19.0));

					// ~38% of suites illuminated in realistic architectural clusters (not random rainbow confetti)
					float isLit = step(0.58, suiteRand * 0.65 + floorBand * 0.35) * step(0.24, paneRand);

					// Subtle ceiling-to-floor interior lighting gradient inside each window
					float ceilingGrad = mix(0.48, 1.12, smoothstep(0.30, 0.88, cellFrac.y));

					// Realistic nocturnal high-tech interior lighting hues (capped below harsh bloom blowout)
					vec3 interiorCol;
					if (paneRand > 0.84) {
						// Occasional building-accent tech bay (tinted softly to building's cohesive palette)
						interiorCol = colPrimary * 0.38;
					} else if (paneRand > 0.62) {
						// Soft warm architectural amber-white office suite
						interiorCol = vec3(0.68, 0.54, 0.34);
					} else {
						// Crisp cool cyan-ice architectural interior lighting
						interiorCol = vec3(0.26, 0.58, 0.78);
					}
					float gentlePulse = 0.94 + 0.06 * sin(uTime * 1.4 + suiteRand * 6.283);

					// Border-Wall inspired fine architectural cyber-glass lattice sheen
					vec2 g5 = abs(fract(p / 5.0 - 0.5) - 0.5) * 5.0;
					float pfw = max(max(fwidth(p.x), fwidth(p.y)), 0.025);
					float lattice = 1.0 - smoothstep(0.06, 0.06 + pfw * 1.35, min(g5.x, g5.y));

					// Deep recess perimeter shadow vignette from face UV (vertical-only on wrapped curved shells)
					float uvEdge = isCurvedGlass ? abs(vUv.y - 0.5) : max(abs(vUv.x - 0.5), abs(vUv.y - 0.5));
					float recessShadow = 1.0 - smoothstep(0.36, 0.50, uvEdge) * 0.42;

					// Grazing angle fade to avoid sub-pixel shimmer on distant curved glass
					float edgeFade = smoothstep(0.08, 0.24, ndotv);

					// Base smoked reflective cyber-glass + spandrel framing
					vec3 spandrelCol = mix(vec3(0.008, 0.015, 0.018), vec3(0.018, 0.028, 0.050), lightOn) * (0.55 + 0.45 * keyLit);
					vec3 darkGlass = mix(vec3(0.006, 0.016, 0.014), vec3(0.014, 0.038, 0.074), lightOn);
					vec3 skyReflect = mix(vec3(0.01, 0.03, 0.02), vec3(0.08, 0.24, 0.44), lightOn) * (fresnel * 0.72 + spec * 0.85) * (0.5 + 0.5 * heightGrad);
					vec3 glassBase = darkGlass + skyReflect + colPrimary * (lattice * 0.09 * lightOn * edgeFade);
					vec3 litInterior = interiorCol * (isLit * ceilingGrad * gentlePulse * 0.92 * lightOn * edgeFade);

					finalColor = mix(spandrelCol, glassBase + litInterior, glassPane) * recessAO * recessShadow;
				} else {
					// --- Solid Machined Obsidian Armor (0.0) & Brushed Titanium Exoskeleton (0.5) ---
					bool isTitanium = vPartType > 0.38;

					// Architectural 5m/10m machined armor panel seams anchored to local Y
					float seamX = abs(fract(vWorldPosition.x * 0.10) - 0.5);
					float seamY = abs(fract(vLocalY * 0.10) - 0.5);
					float seamZ = abs(fract(vWorldPosition.z * 0.10) - 0.5);
					float seamMask = max(max(smoothstep(0.472, 0.496, seamX), smoothstep(0.472, 0.496, seamY)), smoothstep(0.472, 0.496, seamZ));
					float seam = 1.0 - seamMask * 0.42;

					vec3 baseArmor = isTitanium ? vec3(0.064, 0.088, 0.136) : vec3(0.024, 0.035, 0.062);
					vec3 dimArmor  = isTitanium ? vec3(0.018, 0.028, 0.025) : vec3(0.008, 0.019, 0.015);
					vec3 albedo = mix(dimArmor, baseArmor, lightOn);

					// Cool cyber rim & ambient bounce matching East/West Containment Walls
					vec3 rimTint = mix(vec3(0.014, 0.040, 0.024), vec3(0.045, 0.38, 0.64), lightOn);
					vec3 topGlow = mix(vec3(0.008, 0.018, 0.012), vec3(0.045, 0.11, 0.25), lightOn) * heightGrad;

					finalColor = albedo * (0.48 + 0.58 * keyLit + 0.22 * fillLit) * seam * recessAO
					           + vec3(0.14, 0.18, 0.28) * (spec * (isTitanium ? 0.85 : 0.38) * lightOn)
					           + rimTint * (fresnel * 0.56 * recessAO)
					           + topGlow * 0.42;

					// Subtle recessed micro-vent louvers along ground plinths & top crowns
					float ventBand = smoothstep(0.41, 0.48, abs(fract(vLocalY * 0.55) - 0.5));
					float inPlinthOrCrown = step(vLocalY, 8.2) + step(bldgH - 6.5, vLocalY);
					finalColor += colPrimary * (ventBand * clamp(inPlinthOrCrown, 0.0, 1.0) * 0.10 * lightOn * recessAO);
				}

				// Atmospheric depth haze matching East/West Border Walls & City Haze
				float dist = length(vWorldPosition.xz - cameraPosition.xz);
				float distHaze = smoothstep(95.0, 680.0, dist) * 0.56;
				float groundMist = (1.0 - smoothstep(0.0, 48.0, vWorldPosition.y)) * 0.22;
				float totalHaze = clamp(distHaze + groundMist, 0.0, 0.72);
				vec3 hazeCol = mix(vec3(0.006, 0.014, 0.012), vec3(0.032, 0.024, 0.074), lightOn);

				// Let crisp physical 3D neon strips cut clearly through atmospheric haze
				float neonCut = (vPartType > 0.88) ? 0.35 : 1.0;
				finalColor = mix(finalColor, hazeCol, totalHaze * neonCut);

				${applyOpaqueFarSkyboxGLSL('vWorldPosition', 'finalColor')}
				gl_FragColor = vec4(finalColor, ${isCutoutOverlay ? 'cutoutAlpha' : '1.0'});
				#include <colorspace_fragment>
			}
		`;

	const material = new ShaderMaterial({
		uniforms,
		side: FrontSide,
		transparent: false,
		depthWrite: true,
		vertexShader,
		fragmentShader: buildFragmentShader(false)
	});

	const depthPrepassMaterial = new ShaderMaterial({
		uniforms,
		side: FrontSide,
		transparent: true,
		colorWrite: false,
		depthWrite: true,
		depthTest: true,
		vertexShader,
		fragmentShader: `
			precision highp float;
			${LOS_CUTOUT_GLSL}
			varying vec3 vWorldPosition;
			void main() {
				if (vWorldPosition.y < -0.02) discard;
				float cutoutRim = 0.0;
				float cutoutAlpha = computeLosCutoutAlpha(vWorldPosition, cutoutRim);
				if (cutoutAlpha >= 0.999) discard;
				gl_FragColor = vec4(0.0);
			}
		`
	});

	const transparentMaterial = new ShaderMaterial({
		uniforms,
		side: FrontSide,
		transparent: true,
		depthWrite: false,
		depthTest: true,
		depthFunc: LessEqualDepth,
		polygonOffset: true,
		polygonOffsetFactor: -0.25,
		polygonOffsetUnits: -1.0,
		vertexShader,
		fragmentShader: buildFragmentShader(true)
	});

	return { material, depthPrepassMaterial, transparentMaterial };
}

// --------------------------------------------------------------------------------
// 16-Region Batched City Building Mesh Builder (12 Outer Squares + 4 Center Court)
// --------------------------------------------------------------------------------
export interface RegionCityBatch {
	regionIndex: number;
	mesh: Mesh;
	material: ShaderMaterial;
	depthPrepassMaterial: ShaderMaterial;
	transparentMaterial: ShaderMaterial;
	buildingIndices: number[];
}

export interface ProceduralBuildingsResult {
	batches: RegionCityBatch[];
	bldgLookup: { batchIdx: number; localIdx: number }[];
	buildingSliceGeoms: (BufferGeometry | null)[];
	totalTriangles: number;
}

export function buildProceduralCityBuildings(
	buildings: BuildingFootprint[],
	appearanceSeed: number,
	losUniforms: LosCutoutSharedUniforms = createLosCutoutSharedUniforms()
): ProceduralBuildingsResult {
	const regionBuilders: ArchMeshBuilder[] = [];
	const regionBuildingIndices: number[][] = [];
	for (let r = 0; r < TOTAL_GRID_SQUARES; r++) {
		regionBuilders.push(new ArchMeshBuilder());
		regionBuildingIndices.push([]);
	}
	const bldgLookup: { batchIdx: number; localIdx: number }[] = new Array(buildings.length);
	const bldgVertexRanges: { rIdx: number; start: number; count: number }[] = new Array(buildings.length);

	for (let i = 0; i < buildings.length; i++) {
		const b = buildings[i];
		const cx = b.centerX ?? (b.minX + b.maxX) * 0.5;
		const cz = b.centerZ ?? (b.minZ + b.maxZ) * 0.5;
		const rIdx =
			typeof b.squareIndex === 'number' && b.squareIndex >= 0 && b.squareIndex < TOTAL_GRID_SQUARES
				? b.squareIndex
				: getSquareIndexForWorld(cx, cz);
		const localIdx = regionBuildingIndices[rIdx].length;
		regionBuildingIndices[rIdx].push(i);
		bldgLookup[i] = { batchIdx: rIdx, localIdx };

		const builder = regionBuilders[rIdx];
		const vertexStart = builder.getVertexCount();
		const bRng = new SeededRandom((appearanceSeed + i * 7919) >>> 0);
		const seed = Math.floor((i * 17 + (b.slot ?? i) * 5) % 97);
		const palette = b.palette ?? (i % 4);
		builder.setContext(localIdx, palette, seed, b.height);

		const style: BuildingStyle = b.style ?? (b.type === 'cylinder' ? 'cylindrical' : 'rectangular');
		switch (style) {
			case 'tiered':
				buildTieredBuilding(builder, b, bRng);
				break;
			case 'cylindrical':
				buildCylindricalBuilding(builder, b, bRng);
				break;
			case 'cone':
				buildConeBuilding(builder, b, bRng);
				break;
			case 'pyramid':
				buildPyramidBuilding(builder, b);
				break;
			case 'dome':
				buildDomeBuilding(builder, b);
				break;
			case 'lshape':
				buildLShapeBuilding(builder, b, bRng);
				break;
			case 'wide_short':
				buildWideShortBuilding(builder, b);
				break;
			case 'rectangular':
			default:
				buildRectangularBuilding(builder, b, bRng);
				break;
		}
		bldgVertexRanges[i] = {
			rIdx,
			start: vertexStart,
			count: builder.getVertexCount() - vertexStart
		};
	}

	const batches: RegionCityBatch[] = [];
	const regionGeoms: BufferGeometry[] = [];
	let totalTriangles = 0;

	for (let r = 0; r < TOTAL_GRID_SQUARES; r++) {
		const builder = regionBuilders[r];
		totalTriangles += builder.getTriangleCount();
		const geom = builder.buildGeometry();
		if (geom.boundingBox) {
			geom.boundingBox.min.y = -240;
			const center = new Vector3();
			geom.boundingBox.getCenter(center);
			const radius = geom.boundingBox.min.distanceTo(geom.boundingBox.max) * 0.5;
			geom.boundingSphere = new Sphere(center, radius);
		}
		regionGeoms.push(geom);
		const { material, depthPrepassMaterial, transparentMaterial } = createRegionBuildingShaderPair(true, losUniforms);
		const mesh = new Mesh(geom, material);
		mesh.name = `CityRegionBuildings_${r}`;
		mesh.renderOrder = 2;
		batches.push({
			regionIndex: r,
			mesh,
			material,
			depthPrepassMaterial,
			transparentMaterial,
			buildingIndices: regionBuildingIndices[r]
		});
	}

	const buildingSliceGeoms: (BufferGeometry | null)[] = new Array(buildings.length);
	for (let i = 0; i < buildings.length; i++) {
		const range = bldgVertexRanges[i];
		buildingSliceGeoms[i] =
			range && range.count > 0
				? createSharedSliceGeometry(regionGeoms[range.rIdx], range.start, range.count)
				: null;
	}

	return { batches, bldgLookup, buildingSliceGeoms, totalTriangles };
}

// --------------------------------------------------------------------------------
// 12-Region Procedural Short Non-Jumpable Wall Builder (5m Wide, Clean Mitering)
// --------------------------------------------------------------------------------
export interface RegionShortWallBatch {
	regionIndex: number;
	mesh: Mesh;
	material: ShaderMaterial;
	depthPrepassMaterial: ShaderMaterial;
	transparentMaterial: ShaderMaterial;
	cellCount: number;
}

export interface ProceduralShortWallsResult {
	batches: RegionShortWallBatch[];
	totalTriangles: number;
}

/**
 * Generates clean, mitered 5m-wide x 5.2m-tall procedural short non-jumpable walls
 * batched into 12 independent outer-square regional meshes. Omits internal shared faces
 * between adjacent wall cells, cleanly miters L-corners / T-junctions / crosses, and
 * seamlessly docks wall ends flush into adjacent building facades.
 */
export function buildProceduralShortWalls(
	shortWalls: readonly ShortWallCell[],
	buildings: readonly BuildingFootprint[],
	losUniforms: LosCutoutSharedUniforms = createLosCutoutSharedUniforms()
): ProceduralShortWallsResult {
	const cellMap = new Map<number, ShortWallCell>();
	const bySquare: ShortWallCell[][] = [];
	for (let s = 0; s < OUTER_SQUARE_COUNT; s++) {
		bySquare.push([]);
	}
	for (let i = 0; i < shortWalls.length; i++) {
		const c = shortWalls[i];
		if (c.squareIndex < 0 || c.squareIndex >= OUTER_SQUARE_COUNT) continue;
		cellMap.set(c.gz * GRID_SIZE + c.gx, c);
		bySquare[c.squareIndex].push(c);
	}

	const hasWall = (gx: number, gz: number, sq: number): boolean => {
		const hit = cellMap.get(gz * GRID_SIZE + gx);
		return hit !== undefined && hit.squareIndex === sq;
	};

	const touchesBuilding = (wx: number, wz: number): boolean => {
		for (let i = 0; i < buildings.length; i++) {
			if (isPointInsideBuilding(buildings[i], wx, wz, 0.25)) {
				return true;
			}
		}
		return false;
	};

	const W = SHORT_WALL_WIDTH; // 5.0
	const H = SHORT_WALL_HEIGHT; // 5.2
	const hw = W * 0.5; // 2.5
	const baseH = 4.35;
	const capH = 0.55;
	const topH = H - baseH - capH; // 0.30
	// Flush with the 5m armored wall plinth (which omits FACE_PY) so the cap seals the top edge watertight with zero extra geometry
	const capInset = 0.0;

	const batches: RegionShortWallBatch[] = [];
	let totalTriangles = 0;

	for (let s = 0; s < OUTER_SQUARE_COUNT; s++) {
		const cells = bySquare[s];
		const builder = new ArchMeshBuilder();
		const sqPalette = cells.length > 0 ? cells[0].palette : s % 4;
		builder.setContext(s, sqPalette, (s * 13 + 7) % 97, H);

		for (let i = 0; i < cells.length; i++) {
			const c = cells[i];
			const cx = c.worldX;
			const cz = c.worldZ;

			const wN = hasWall(c.gx, c.gz - 1, s);
			const wS = hasWall(c.gx, c.gz + 1, s);
			const wE = hasWall(c.gx + 1, c.gz, s);
			const wW = hasWall(c.gx - 1, c.gz, s);

			const bN = !wN && touchesBuilding(cx, cz - GRID_SPACING);
			const bS = !wS && touchesBuilding(cx, cz + GRID_SPACING);
			const bE = !wE && touchesBuilding(cx + GRID_SPACING, cz);
			const bW = !wW && touchesBuilding(cx - GRID_SPACING, cz);

			const connN = wN || bN;
			const connS = wS || bS;
			const connE = wE || bE;
			const connW = wW || bW;

			// 1. Main armored wall plinth (omit shared faces with neighbor wall cells)
			let bodyMask = FACE_NO_BOTTOM & ~FACE_PY;
			if (wE) bodyMask &= ~FACE_PX;
			if (wW) bodyMask &= ~FACE_NX;
			if (wS) bodyMask &= ~FACE_PZ;
			if (wN) bodyMask &= ~FACE_NZ;
			builder.addBox(cx, baseH * 0.5, cz, W, baseH, W, PART_ARMOR, 0.96, 0.0, bodyMask);

			// 2. Stepped brushed-titanium mitered cap (only inset exposed outer sides for exact 45-deg miters)
			const capMinX = cx - hw + (connW ? 0.0 : capInset);
			const capMaxX = cx + hw - (connE ? 0.0 : capInset);
			const capMinZ = cz - hw + (connN ? 0.0 : capInset);
			const capMaxZ = cz + hw - (connS ? 0.0 : capInset);
			const capW = Math.max(0.5, capMaxX - capMinX);
			const capD = Math.max(0.5, capMaxZ - capMinZ);
			const capCX = (capMinX + capMaxX) * 0.5;
			const capCZ = (capMinZ + capMaxZ) * 0.5;
			let capMask = FACE_NO_BOTTOM;
			if (wE) capMask &= ~FACE_PX;
			if (wW) capMask &= ~FACE_NX;
			if (wS) capMask &= ~FACE_PZ;
			if (wN) capMask &= ~FACE_NZ;
			builder.addBox(capCX, baseH + capH * 0.5, capCZ, capW, capH, capD, PART_TITANIUM, 0.98, 0.0, capMask);

			// 3. Top armored parapet cap (stepped cleanly inward atop the sealed flush titanium cap)
			const topInset = 0.24;
			const topMinX = cx - hw + (connW ? 0.0 : topInset);
			const topMaxX = cx + hw - (connE ? 0.0 : topInset);
			const topMinZ = cz - hw + (connN ? 0.0 : topInset);
			const topMaxZ = cz + hw - (connS ? 0.0 : topInset);
			builder.addBox(
				(topMinX + topMaxX) * 0.5,
				baseH + capH + topH * 0.5,
				(topMinZ + topMaxZ) * 0.5,
				Math.max(0.5, topMaxX - topMinX),
				topH,
				Math.max(0.5, topMaxZ - topMinZ),
				PART_ARMOR,
				1.0,
				0.0,
				capMask,
				PART_ROOF
			);

			// 4. Exterior HDR neon accent strips on exposed outer faces (flush across straight runs & corners)
			const railT = 0.16;
			const upperY = baseH - 0.24;
			const lowerY = 0.58;
			const spanX = W + (connE ? 0 : 0.06) + (connW ? 0 : 0.06);
			const offX = ((connE ? 0 : 0.03) - (connW ? 0 : 0.03));
			const spanZ = W + (connS ? 0 : 0.06) + (connN ? 0 : 0.06);
			const offZ = ((connS ? 0 : 0.03) - (connN ? 0 : 0.03));

			if (!connN) {
				builder.addBox(cx + offX, upperY, cz - hw - railT * 0.5, spanX, 0.26, railT, PART_NEON_PRIMARY, 1.0, 0.0, FACE_ALL & ~FACE_PZ);
				builder.addBox(cx + offX, lowerY, cz - hw - railT * 0.4, spanX, 0.18, railT * 0.8, PART_NEON_SECONDARY, 1.0, 0.0, FACE_ALL & ~FACE_PZ);
			}
			if (!connS) {
				builder.addBox(cx + offX, upperY, cz + hw + railT * 0.5, spanX, 0.26, railT, PART_NEON_PRIMARY, 1.0, 0.0, FACE_ALL & ~FACE_NZ);
				builder.addBox(cx + offX, lowerY, cz + hw + railT * 0.4, spanX, 0.18, railT * 0.8, PART_NEON_SECONDARY, 1.0, 0.0, FACE_ALL & ~FACE_NZ);
			}
			if (!connE) {
				builder.addBox(cx + hw + railT * 0.5, upperY, cz + offZ, railT, 0.26, spanZ, PART_NEON_PRIMARY, 1.0, 0.0, FACE_ALL & ~FACE_NX);
				builder.addBox(cx + hw + railT * 0.4, lowerY, cz + offZ, railT * 0.8, 0.18, spanZ, PART_NEON_SECONDARY, 1.0, 0.0, FACE_ALL & ~FACE_NX);
			}
			if (!connW) {
				builder.addBox(cx - hw - railT * 0.5, upperY, cz + offZ, railT, 0.26, spanZ, PART_NEON_PRIMARY, 1.0, 0.0, FACE_ALL & ~FACE_PX);
				builder.addBox(cx - hw - railT * 0.4, lowerY, cz + offZ, railT * 0.8, 0.18, spanZ, PART_NEON_SECONDARY, 1.0, 0.0, FACE_ALL & ~FACE_PX);
			}

			// 5. Continuous mitered top centerline neon spine (seamless across L-corners, T-junctions & crosses)
			const spineY = H + 0.10;
			const spineW = 0.52;
			const spineH = 0.20;
			builder.addBox(cx, spineY, cz, spineW, spineH, spineW, PART_NEON_PRIMARY, 1.0, 0.0, FACE_NO_BOTTOM);
			const armLen = hw - spineW * 0.5;
			const armOff = spineW * 0.5 + armLen * 0.5;
			if (connN) builder.addBox(cx, spineY, cz - armOff, spineW, spineH, armLen, PART_NEON_PRIMARY, 1.0, 0.0, FACE_NO_BOTTOM);
			if (connS) builder.addBox(cx, spineY, cz + armOff, spineW, spineH, armLen, PART_NEON_PRIMARY, 1.0, 0.0, FACE_NO_BOTTOM);
			if (connE) builder.addBox(cx + armOff, spineY, cz, armLen, spineH, spineW, PART_NEON_PRIMARY, 1.0, 0.0, FACE_NO_BOTTOM);
			if (connW) builder.addBox(cx - armOff, spineY, cz, armLen, spineH, spineW, PART_NEON_PRIMARY, 1.0, 0.0, FACE_NO_BOTTOM);

			// 6. Seamless architectural docking collars where wall abuts an existing building (bridges up to full cell step into boxes/cylinders/L-shapes)
			const dockEmbed = 3.0;
			if (bN) {
				builder.addBox(cx, H * 0.5, cz - hw - dockEmbed * 0.5, W + 0.35, H + 0.18, dockEmbed, PART_TITANIUM, 0.96, 0.0, FACE_NO_BOTTOM);
				builder.addBox(cx, H + 0.14, cz - hw - 0.18, W + 0.52, 0.24, 0.28, PART_NEON_BEACON, 1.0);
			}
			if (bS) {
				builder.addBox(cx, H * 0.5, cz + hw + dockEmbed * 0.5, W + 0.35, H + 0.18, dockEmbed, PART_TITANIUM, 0.96, 0.0, FACE_NO_BOTTOM);
				builder.addBox(cx, H + 0.14, cz + hw + 0.18, W + 0.52, 0.24, 0.28, PART_NEON_BEACON, 1.0);
			}
			if (bE) {
				builder.addBox(cx + hw + dockEmbed * 0.5, H * 0.5, cz, dockEmbed, H + 0.18, W + 0.35, PART_TITANIUM, 0.96, 0.0, FACE_NO_BOTTOM);
				builder.addBox(cx + hw + 0.18, H + 0.14, cz, 0.28, 0.24, W + 0.52, PART_NEON_BEACON, 1.0);
			}
			if (bW) {
				builder.addBox(cx - hw - dockEmbed * 0.5, H * 0.5, cz, dockEmbed, H + 0.18, W + 0.35, PART_TITANIUM, 0.96, 0.0, FACE_NO_BOTTOM);
				builder.addBox(cx - hw - 0.18, H + 0.14, cz, 0.28, 0.24, W + 0.52, PART_NEON_BEACON, 1.0);
			}
		}

		totalTriangles += builder.getTriangleCount();
		const geom = builder.buildGeometry();
		if (geom.boundingBox) {
			geom.boundingBox.min.y = -(H + 2.0);
			const center = new Vector3();
			geom.boundingBox.getCenter(center);
			const radius = geom.boundingBox.min.distanceTo(geom.boundingBox.max) * 0.5;
			geom.boundingSphere = new Sphere(center, radius);
		}
		const { material, depthPrepassMaterial, transparentMaterial } = createRegionBuildingShaderPair(false, losUniforms);
		const mesh = new Mesh(geom, material);
		mesh.name = `CityRegionShortWalls_${s}`;
		mesh.renderOrder = 2;
		mesh.visible = cells.length > 0;
		batches.push({
			regionIndex: s,
			mesh,
			material,
			depthPrepassMaterial,
			transparentMaterial,
			cellCount: cells.length
		});
	}

	return { batches, totalTriangles };
}

// --------------------------------------------------------------------------------
// Batched High-Tech Orthogonal Skybridges Over 2- & 3-Lane Speedpads (1 Draw Call!)
// --------------------------------------------------------------------------------
export interface ProceduralSkybridgesResult {
	mesh: Mesh;
	material: ShaderMaterial;
	depthPrepassMaterial: ShaderMaterial;
	transparentMaterial: ShaderMaterial;
	sliceGeoms: (BufferGeometry | null)[];
	fadeUniforms: Vector4[];
	specs: CitySkybridgeSpec[];
	totalTriangles: number;
}

export function buildProceduralSkybridges(
	specs: CitySkybridgeSpec[],
	losUniforms: LosCutoutSharedUniforms = createLosCutoutSharedUniforms()
): ProceduralSkybridgesResult | null {
	if (specs.length === 0) return null;

	const builder = new ArchMeshBuilder();
	const cappedCount = Math.min(specs.length, 32);
	const bridgeVertexRanges: { start: number; count: number }[] = new Array(cappedCount);

	for (let i = 0; i < cappedCount; i++) {
		const vertexStart = builder.getVertexCount();
		const br = specs[i];
		const mx = (br.x1 + br.x2) * 0.5;
		const mz = (br.z1 + br.z2) * 0.5;
		const len = Math.hypot(br.x2 - br.x1, br.z2 - br.z1);
		if (len < 2.0) {
			bridgeVertexRanges[i] = { start: vertexStart, count: 0 };
			continue;
		}

		const isX = br.axis === 'x';
		const w = br.width;
		const h = br.height;
		const y = br.y;

		builder.setContext(i, br.palette, (i * 11) % 64, h);

		const addBridgeBox = (
			alongOffset: number,
			yOffset: number,
			acrossOffset: number,
			alongLen: number,
			boxH: number,
			acrossW: number,
			partType: number,
			ao = 1.0,
			faceMask = FACE_ALL
		): void => {
			if (isX) {
				builder.addBox(mx + alongOffset, y + yOffset, mz + acrossOffset, alongLen, boxH, acrossW, partType, ao, 0.0, faceMask);
			} else {
				builder.addBox(mx + acrossOffset, y + yOffset, mz + alongOffset, acrossW, boxH, alongLen, partType, ao, 0.0, faceMask);
			}
		};

		const deckH = 0.95;
		const roofH = 0.72;
		const glassH = Math.max(1.2, h - deckH - roofH);
		const glassRecess = 0.55;

		// 1. Armored obsidian underside structural deck & keel spine
		addBridgeBox(0, -h * 0.5 + deckH * 0.5, 0, len, deckH, w, PART_ARMOR, 0.96);
		addBridgeBox(0, -h * 0.5 - 0.25, 0, len - 2.0, 0.5, w * 0.52, PART_TITANIUM, 0.85);

		// 2. Armored obsidian overhanging roof canopy
		addBridgeBox(0, h * 0.5 - roofH * 0.5, 0, len, roofH, w + 0.3, PART_ARMOR, 1.0);

		// 3. Deeply recessed cyber-glass side transit gallery walls
		addBridgeBox(0, -h * 0.5 + deckH + glassH * 0.5, 0, len - 1.2, glassH, w - glassRecess * 2.0, PART_GLASS, 0.68);

		// 4. Rhythmic brushed-titanium wraparound structural exoskeleton ribs along span
		const ribCount = Math.max(3, Math.round(len / 6.5));
		const innerSpan = Math.max(4.0, len - 6.0);
		for (let r = 0; r < ribCount; r++) {
			const u = ribCount > 1 ? r / (ribCount - 1) - 0.5 : 0.0;
			const along = u * innerSpan;
			for (const side of [-1, 1]) {
				addBridgeBox(along, -h * 0.5 + deckH + glassH * 0.5, side * (w * 0.5 - 0.35), 0.75, glassH + 0.2, 0.72, PART_TITANIUM, 0.90);
			}
			// Top transverse rib spine
			addBridgeBox(along, h * 0.5 + 0.16, 0, 0.75, 0.32, w + 0.45, PART_TITANIUM, 0.94);
		}

		// 5. Continuous 3D neon side rails & underside beacon rail
		for (const side of [-1, 1]) {
			// Lower deck edge cyan/primary rail
			addBridgeBox(0, -h * 0.5 + 0.42, side * (w * 0.5 + 0.14), len - 1.6, 0.40, 0.26, PART_NEON_PRIMARY, 1.0);
			// Upper canopy edge secondary rail
			addBridgeBox(0, h * 0.5 - 0.35, side * (w * 0.5 + 0.24), len - 1.6, 0.38, 0.24, PART_NEON_SECONDARY, 1.0);
		}
		// Underside speedpad-facing glowing keel rail (unmistakable when driving underneath!)
		addBridgeBox(0, -h * 0.5 - 0.54, 0, len - 3.0, 0.26, 0.70, PART_NEON_PRIMARY, 1.0);

		// 6. Heavy flanged armored facade docking collars at BOTH ends (embedded into opposing tower facades!)
		for (const endSign of [-1, 1]) {
			const endAlong = endSign * (len * 0.5 - 1.65);
			addBridgeBox(endAlong, 0, 0, 2.3, h + 1.5, w + 1.7, PART_ARMOR, 1.0);
			// Neon portal bezel framing the docking collar
			addBridgeBox(endAlong - endSign * 1.18, h * 0.5 + 0.45, 0, 0.28, 0.46, w + 1.85, PART_NEON_BEACON, 1.0);
			addBridgeBox(endAlong - endSign * 1.18, -h * 0.5 - 0.45, 0, 0.28, 0.46, w + 1.85, PART_NEON_BEACON, 1.0);
		}
		bridgeVertexRanges[i] = {
			start: vertexStart,
			count: builder.getVertexCount() - vertexStart
		};
	}

	const geom = builder.buildGeometry();
	const sliceGeoms: (BufferGeometry | null)[] = new Array(cappedCount);
	for (let i = 0; i < cappedCount; i++) {
		const range = bridgeVertexRanges[i];
		sliceGeoms[i] =
			range && range.count > 0 ? createSharedSliceGeometry(geom, range.start, range.count) : null;
	}

	const fadeUniforms: Vector4[] = [];
	for (let u = 0; u < 8; u++) {
		fadeUniforms.push(new Vector4(1, 1, 1, 1));
	}

	const skybridgeUniforms = addFarSkyboxUniforms({
		uTime: { value: 0.0 },
		uPowerDown: { value: 0.0 },
		uBridgeFade: { value: fadeUniforms },
		uLosTargetPos: losUniforms.uLosTargetPos,
		uLosCutoutParams: losUniforms.uLosCutoutParams,
		uLosCutoutActive: { value: 0.0 }
	});

	const bridgeVertexShader = `
			precision highp float;
			uniform vec4 uBridgeFade[8];
			attribute float aPartType;
			attribute float aBldgIdx;
			attribute vec4 aStyleInfo;

			varying vec3 vWorldPosition;
			varying vec3 vWorldNormal;
			varying vec2 vUv;
			varying float vPartType;
			varying vec4 vStyleInfo;
			varying float vBridgeFade;
			invariant gl_Position;

			float getBridgeFade(float fIdx) {
				int idx = int(fIdx + 0.5);
				int v = idx / 4;
				int c = idx - v * 4;
				vec4 pack = vec4(1.0);
				if (v == 0) pack = uBridgeFade[0];
				else if (v == 1) pack = uBridgeFade[1];
				else if (v == 2) pack = uBridgeFade[2];
				else if (v == 3) pack = uBridgeFade[3];
				else if (v == 4) pack = uBridgeFade[4];
				else if (v == 5) pack = uBridgeFade[5];
				else if (v == 6) pack = uBridgeFade[6];
				else pack = uBridgeFade[7];
				if (c == 0) return pack.x;
				if (c == 1) return pack.y;
				if (c == 2) return pack.z;
				return pack.w;
			}

			void main() {
				vUv = uv;
				vPartType = aPartType;
				vStyleInfo = aStyleInfo;
				vBridgeFade = getBridgeFade(aBldgIdx);

				vec4 worldPos = modelMatrix * vec4(position, 1.0);
				vWorldPosition = worldPos.xyz;
				vWorldNormal = normalize(mat3(modelMatrix) * normal);
				gl_Position = projectionMatrix * viewMatrix * worldPos;
			}
		`;

	const buildBridgeFragmentShader = (isCutoutOverlay: boolean): string => `
			precision highp float;
			uniform float uTime;
			uniform float uPowerDown;
			${FAR_SKYBOX_UNIFORMS_GLSL}
			${LOS_CUTOUT_GLSL}

			varying vec3 vWorldPosition;
			varying vec3 vWorldNormal;
			varying vec2 vUv;
			varying float vPartType;
			varying vec4 vStyleInfo;
			varying float vBridgeFade;

			void getBridgePalette(float palId, out vec3 colPrimary, out vec3 colSecondary, out vec3 colBeacon) {
				if (palId < 0.5) {
					colPrimary   = vec3(0.06, 1.50, 2.05);
					colSecondary = vec3(0.10, 1.72, 0.44);
					colBeacon    = vec3(1.82, 0.14, 1.24);
				} else if (palId < 1.5) {
					colPrimary   = vec3(0.06, 1.50, 2.05);
					colSecondary = vec3(1.80, 0.14, 1.22);
					colBeacon    = vec3(1.88, 1.15, 0.14);
				} else if (palId < 2.5) {
					colPrimary   = vec3(0.95, 0.28, 2.02);
					colSecondary = vec3(0.06, 1.48, 2.00);
					colBeacon    = vec3(1.82, 0.16, 1.24);
				} else {
					colPrimary   = vec3(1.86, 1.15, 0.14);
					colSecondary = vec3(0.06, 1.48, 2.00);
					colBeacon    = vec3(0.12, 1.66, 0.46);
				}
			}

			void main() {
				float dissolveU = clamp(uPowerDown / 0.92, 0.0, 1.0);
				float smoothFade = 1.0 - dissolveU * dissolveU * (3.0 - 2.0 * dissolveU);
				float bFade = clamp(vBridgeFade, 0.0, 1.0);
				float bridgeAppear = bFade * bFade * (3.0 - 2.0 * bFade);
				float totalFade = smoothFade * bridgeAppear;
				if (totalFade <= 0.002) discard;

				float cutoutRim = 0.0;
				float cutoutAlpha = computeLosCutoutAlpha(vWorldPosition, cutoutRim);
				${isCutoutOverlay ? 'if (cutoutAlpha >= 0.999) discard;' : 'if (cutoutAlpha < 0.999) discard;'}

				float lightOn = 1.0 - clamp(uPowerDown, 0.0, 1.0);
				vec3 n = normalize(vWorldNormal);
				vec3 viewDir = normalize(cameraPosition - vWorldPosition);
				float ndotv = clamp(abs(dot(n, viewDir)), 0.0, 1.0);
				float fresnel = pow(1.0 - ndotv, 2.2);

				vec3 colPrimary, colSecondary, colBeacon;
				getBridgePalette(floor(vStyleInfo.x + 0.5), colPrimary, colSecondary, colBeacon);
				float seed = floor(vStyleInfo.y + 0.5);
				float ao = vStyleInfo.w;

				float alongCoord = (abs(n.x) > abs(n.z)) ? vWorldPosition.z : vWorldPosition.x;
				float dirSign = (fract(seed * 0.37) > 0.5) ? 1.0 : -1.0;
				float transitPulse = pow(0.5 + 0.5 * sin(alongCoord * 0.22 - uTime * 4.8 * dirSign + seed), 4.0);

				vec3 keyDir = normalize(vec3(0.36, 0.76, 0.52));
				float keyLit = max(dot(n, keyDir), 0.0);

				vec3 finalColor;
				if (vPartType > 0.88) {
					float railWave = 0.80 + 0.30 * transitPulse;
					if (vPartType < 1.5) finalColor = colPrimary * railWave;
					else if (vPartType < 2.5) finalColor = colSecondary * (0.85 + 0.20 * sin(alongCoord * 0.14 + uTime * 3.0));
					else finalColor = colBeacon * 1.05;
				} else if (vPartType > 0.12 && vPartType < 0.38) {
					// Recessed transit gallery cyber-glass with flowing interior shuttle light pulses
					vec2 g = abs(fract(vec2(alongCoord / 2.2, vUv.y * 2.0) - 0.5) - 0.5);
					float mullion = smoothstep(0.42, 0.49, max(g.x, g.y));
					vec3 glassBase = vec3(0.020, 0.055, 0.115) + colPrimary * (0.28 + 0.72 * transitPulse) * 0.65;
					vec3 mullCol = vec3(0.035, 0.048, 0.075);
					finalColor = (mix(glassBase, mullCol, mullion) + colPrimary * (fresnel * 0.45)) * ao * lightOn;
				} else {
					bool isTit = vPartType > 0.38;
					vec3 baseCol = isTit ? vec3(0.068, 0.094, 0.145) : vec3(0.026, 0.038, 0.066);
					finalColor = baseCol * (0.50 + 0.55 * keyLit) * ao + vec3(0.045, 0.38, 0.64) * (fresnel * 0.50 * lightOn);
				}

				float dist = length(vWorldPosition.xz - cameraPosition.xz);
				float depthHaze = smoothstep(95.0, 680.0, dist) * 0.52;
				vec3 hazeCol = vec3(0.032, 0.024, 0.074);
				finalColor = mix(finalColor, hazeCol, depthHaze * ((vPartType > 0.88) ? 0.35 : 1.0));

				${
					isCutoutOverlay
						? 'gl_FragColor = vec4(finalColor * totalFade, totalFade * cutoutAlpha);'
						: 'gl_FragColor = vec4(finalColor * totalFade, totalFade);'
				}
				${applyTransparentFarFadeGLSL('vWorldPosition', 'gl_FragColor.rgb', 'gl_FragColor.a')}
				#include <colorspace_fragment>
			}
		`;

	const material = new ShaderMaterial({
		uniforms: skybridgeUniforms,
		side: FrontSide,
		transparent: true,
		depthWrite: true,
		vertexShader: bridgeVertexShader,
		fragmentShader: buildBridgeFragmentShader(false)
	});

	const depthPrepassMaterial = new ShaderMaterial({
		uniforms: skybridgeUniforms,
		side: FrontSide,
		transparent: true,
		colorWrite: false,
		depthWrite: true,
		depthTest: true,
		vertexShader: bridgeVertexShader,
		fragmentShader: `
			precision highp float;
			uniform float uPowerDown;
			${LOS_CUTOUT_GLSL}
			varying vec3 vWorldPosition;
			varying float vBridgeFade;
			void main() {
				float dissolveU = clamp(uPowerDown / 0.92, 0.0, 1.0);
				float smoothFade = 1.0 - dissolveU * dissolveU * (3.0 - 2.0 * dissolveU);
				float bFade = clamp(vBridgeFade, 0.0, 1.0);
				float bridgeAppear = bFade * bFade * (3.0 - 2.0 * bFade);
				if (smoothFade * bridgeAppear <= 0.002) discard;
				float cutoutRim = 0.0;
				float cutoutAlpha = computeLosCutoutAlpha(vWorldPosition, cutoutRim);
				if (cutoutAlpha >= 0.999) discard;
				gl_FragColor = vec4(0.0);
			}
		`
	});

	const transparentMaterial = new ShaderMaterial({
		uniforms: skybridgeUniforms,
		side: FrontSide,
		transparent: true,
		depthWrite: false,
		depthTest: true,
		depthFunc: LessEqualDepth,
		polygonOffset: true,
		polygonOffsetFactor: -0.25,
		polygonOffsetUnits: -1.0,
		vertexShader: bridgeVertexShader,
		fragmentShader: buildBridgeFragmentShader(true)
	});

	const mesh = new Mesh(geom, material);
	mesh.name = 'CityArchitecturalSkybridges';
	mesh.frustumCulled = false;
	mesh.renderOrder = 3;

	return {
		mesh,
		material,
		depthPrepassMaterial,
		transparentMaterial,
		sliceGeoms,
		fadeUniforms,
		specs: specs.slice(0, cappedCount),
		totalTriangles: builder.getTriangleCount()
	};
}

/**
 * Procedurally constructs the Center Power Tower's circular Second Tier by directly
 * reusing `buildCylindricalBuilding` and `createRegionBuildingShaderPair`.
 */
export function buildProceduralSecondTier(
	radius: number,
	height: number,
	losUniforms: LosCutoutSharedUniforms = createLosCutoutSharedUniforms()
): { mesh: Mesh; material: ShaderMaterial; depthPrepassMaterial: ShaderMaterial; transparentMaterial: ShaderMaterial } {
	const builder = new ArchMeshBuilder();
	// Palette 0: Containment Border-Wall Core (Cyan + Cyber Green + Hot Magenta)
	builder.setContext(0, 0, 42, height);

	const footprint: BuildingFootprint = {
		type: 'cylinder',
		minX: -radius,
		maxX: radius,
		minZ: -radius,
		maxZ: radius,
		height,
		centerX: 0,
		centerZ: 0,
		radius
	};
	buildCylindricalBuilding(builder, footprint, new SeededRandom(42));

	const geom = builder.buildGeometry();
	const { material, depthPrepassMaterial, transparentMaterial } = createRegionBuildingShaderPair(false, losUniforms);
	const mesh = new Mesh(geom, material);
	mesh.name = 'CenterSecondTierCylindricalBuilding';
	mesh.frustumCulled = false;

	return { mesh, material, depthPrepassMaterial, transparentMaterial };
}

