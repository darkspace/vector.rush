/***********************************************************************************
Description: Procedural Christmas Tree Easter Egg (?xmas=1).
Client-side only replacement for the 4 Center Court Spire Collectors:
- Exact same footprint & height as the spire collector (base diameter 18.0 / r=9.0,
  total height 24.0 world units) so server collision & cinematics remain identical.
- Sculpted multi-tiered snow-flocked white pine boughs calibrated below the bloom
  threshold so every scalloped branch tier stays crisp while HDR LEDs & star bloom.
- ~360 instanced modern addressable RGBIC LED bulbs (5 spiraling strands + octagonal
  base halo) with vivid HDR bloom and celebratory upward shockwave + rainbow burst
  when a spire strikes the tree.
- High-contrast jewel-toned metallic ornaments, braided gold-cyan shimmer garland,
  cyber-wrapped gifts on the white octagonal pedestal, and a rotating 3D HDR star.
- LEDs, base halo, garland glow & star power off cleanly when square is powered down.
***********************************************************************************/

import {
	BufferGeometry,
	CatmullRomCurve3,
	Color,
	CylinderGeometry,
	DoubleSide,
	Float32BufferAttribute,
	FrontSide,
	Group,
	InstancedBufferAttribute,
	InstancedMesh,
	Matrix4,
	Mesh,
	Quaternion,
	ShaderMaterial,
	SphereGeometry,
	TorusGeometry,
	TubeGeometry,
	Vector3
} from 'three';
import {
	FAR_SKYBOX_UNIFORMS_GLSL,
	addFarSkyboxUniforms,
	applyOpaqueFarSkyboxGLSL
} from './farFog.js';
import { POWER_COLLECTOR_HEIGHT, SeededRandom } from '../shared/gridDefs.js';

const TRUTHY_XMAS_VALUES = new Set(['', '1', 'true', 'yes', 'on']);
const FALSY_XMAS_VALUES = new Set(['0', 'false', 'no', 'off']);

/**
 * Checks whether the Christmas tree easter egg is enabled via URL query parameter
 * (?xmas=1, ?xmas, ?xmas=true, etc.). Defaults to false when omitted.
 */
export function isChristmasTreeEasterEggEnabled(): boolean {
	if (typeof window === 'undefined' || !window.location || typeof window.location.search !== 'string') {
		return false;
	}
	try {
		const params = new URLSearchParams(window.location.search);
		const raw = params.get('xmas');
		if (raw === null) return false;
		const normalized = raw.trim().toLowerCase();
		if (FALSY_XMAS_VALUES.has(normalized)) return false;
		return TRUTHY_XMAS_VALUES.has(normalized);
	} catch {
		return false;
	}
}

// Dimensions matched precisely to the Spire Collector (base diameter 18.0, total height 24.0)
const TREE_BASE_RADIUS = 9.0;
const TREE_TOTAL_HEIGHT = POWER_COLLECTOR_HEIGHT; // 24.0
const TREE_STAR_CENTER_Y = 22.35;
const TREE_STAR_OUTER_R = 1.65; // 22.35 + 1.65 = 24.00 exact top!

interface SharedChristmasTreeAssets {
	foliageGeom: BufferGeometry;
	pedestalGeom: BufferGeometry;
	garlandGeom: BufferGeometry;
	starGeom: BufferGeometry;
	starHaloGeom: BufferGeometry;
	ledUnitGeom: BufferGeometry;
	ornamentUnitGeom: BufferGeometry;
	ledTransforms: { pos: Vector3; scale: number; info: [number, number, number, number] }[];
	ornamentTransforms: { pos: Vector3; scale: number; color: Color; seed: number }[];
}

let cachedAssets: SharedChristmasTreeAssets | null = null;

/** Releases shared procedural geometries when NeonCity is disposed so future instances rebuild cleanly. */
export function disposeSharedChristmasTreeAssets(): void {
	if (!cachedAssets) return;
	cachedAssets.foliageGeom.dispose();
	cachedAssets.pedestalGeom.dispose();
	cachedAssets.garlandGeom.dispose();
	cachedAssets.starGeom.dispose();
	cachedAssets.starHaloGeom.dispose();
	cachedAssets.ledUnitGeom.dispose();
	cachedAssets.ornamentUnitGeom.dispose();
	cachedAssets = null;
}

/** Evaluates the outer bough cone envelope radius at height y (y in [2.6, 20.9]). */
function evalTreeRadiusAtY(y: number): number {
	const u = Math.max(0.0, Math.min(1.0, (y - 2.6) / 18.3));
	return 8.35 * Math.pow(1.0 - u, 0.90) + 0.14;
}

/**
 * Procedurally constructs 9 lush, deeply-layered scalloped frosted white pine bough tiers
 * plus central frosted trunk and deep underside shadow skirts, merged into 1 BufferGeometry.
 * Vertex attribute `aMeta`: x = AO (0.18..1.0), y = normY (0..1), z = surfaceType (0=foliage, 1=trunk).
 */
function buildFoliageGeometry(): BufferGeometry {
	const positions: number[] = [];
	const normals: number[] = [];
	const metas: number[] = [];

	const pushTri = (
		ax: number, ay: number, az: number, aao: number, any_: number, atype: number,
		bx: number, by: number, bz: number, bao: number, bny: number, btype: number,
		cx: number, cy: number, cz: number, cao: number, cny: number, ctype: number
	): void => {
		const ux = bx - ax, uy = by - ay, uz = bz - az;
		const vx = cx - ax, vy = cy - ay, vz = cz - az;
		let nx = uy * vz - uz * vy;
		let ny = uz * vx - ux * vz;
		let nz = ux * vy - uy * vx;
		const len = Math.hypot(nx, ny, nz) || 1.0;
		nx /= len;
		ny /= len;
		nz /= len;

		positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
		normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
		metas.push(aao, any_, atype, bao, bny, btype, cao, cny, ctype);
	};

	// 1. Central frosted silver-white trunk supporting all tiers cleanly from inside
	const trunkSegs = 12;
	const trunkY0 = 1.0;
	const trunkY1 = 19.8;
	const trunkR0 = 1.25;
	const trunkR1 = 0.25;
	for (let i = 0; i < trunkSegs; i++) {
		const a0 = (i / trunkSegs) * Math.PI * 2;
		const a1 = ((i + 1) / trunkSegs) * Math.PI * 2;
		const c0 = Math.cos(a0), s0 = Math.sin(a0);
		const c1 = Math.cos(a1), s1 = Math.sin(a1);
		pushTri(
			c0 * trunkR0, trunkY0, s0 * trunkR0, 0.35, 0.0, 1.0,
			c0 * trunkR1, trunkY1, s0 * trunkR1, 0.45, 0.9, 1.0,
			c1 * trunkR1, trunkY1, s1 * trunkR1, 0.45, 0.9, 1.0
		);
		pushTri(
			c0 * trunkR0, trunkY0, s0 * trunkR0, 0.35, 0.0, 1.0,
			c1 * trunkR1, trunkY1, s1 * trunkR1, 0.45, 0.9, 1.0,
			c1 * trunkR0, trunkY0, s1 * trunkR0, 0.35, 0.0, 1.0
		);
	}

	// 2. 9 Deeply-Layered Scalloped Frosted White Pine Bough Tiers
	const tierCount = 9;
	const rng = new SeededRandom(12252026);
	for (let t = 0; t < tierCount; t++) {
		const u0 = t / tierCount;
		const u1 = Math.min(1.0, (t + 1.38) / tierCount);
		const yBot = 2.65 + u0 * 16.5;
		const yTop = t === tierCount - 1 ? 21.05 : 2.65 + u1 * 18.05;
		const rBotBase = evalTreeRadiusAtY(yBot) * (t === 0 ? 1.01 : 1.0);
		// Narrower tucked top radius creates bold, unmistakable layered evergreen branch shelves!
		const rTopBase = t === tierCount - 1 ? 0.04 : Math.max(0.32, evalTreeRadiusAtY(yTop) * 0.48);

		const frondCount = Math.max(7, Math.round(14 - t * 0.8));
		const radialSegs = frondCount * 4;
		const heightRings = 4;
		const tierTwist = t * 1.23 + rng.range(-0.15, 0.15);

		const ringPts: { x: number; y: number; z: number; ao: number; ny: number }[][] = [];
		for (let h = 0; h <= heightRings; h++) {
			const v = h / heightRings; // 0 = tucked under upper tier, 1 = outer drooping bough tip
			const row: { x: number; y: number; z: number; ao: number; ny: number }[] = [];
			// Distinct graceful pine-bough sweep flaring outward near the outer rim
			const flare = Math.pow(v, 0.78);
			const baseR = rTopBase + (rBotBase - rTopBase) * flare;
			const baseY = yTop - (yTop - yBot) * Math.pow(v, 0.86);

			for (let s = 0; s < radialSegs; s++) {
				const theta = (s / radialSegs) * Math.PI * 2 + tierTwist;
				const lobe = Math.abs(Math.sin(theta * frondCount * 0.5));
				const tuft = 0.5 + 0.5 * Math.cos(theta * frondCount * 1.5 + t * 0.7);
				// Deeper sculpted frond scalloping so every branch cluster has crisp 3D depth!
				const scallopAmp = (0.19 + 0.05 * (1.0 - u0)) * Math.pow(v, 1.05);
				const r = baseR * (1.0 - scallopAmp * 0.48 + scallopAmp * (0.80 * lobe + 0.20 * tuft));
				const droop = (0.62 - u0 * 0.28) * Math.pow(v, 1.45) * (0.28 + 0.72 * lobe);
				const y = baseY - droop;
				const ny = Math.max(0.0, Math.min(1.0, (y - 2.0) / (TREE_TOTAL_HEIGHT - 2.5)));
				// Strong AO gradient: deep icy shadow tucked under upper tier (0.22) -> bright snow tip (1.0)
				const ao = 0.22 + 0.56 * Math.pow(v, 0.85) + 0.22 * lobe;
				row.push({ x: Math.cos(theta) * r, y, z: Math.sin(theta) * r, ao, ny });
			}
			ringPts.push(row);
		}

		// Outer sloped pine boughs (CCW outward)
		for (let h = 0; h < heightRings; h++) {
			const topRow = ringPts[h];
			const botRow = ringPts[h + 1];
			for (let s = 0; s < radialSegs; s++) {
				const sn = (s + 1) % radialSegs;
				const p00 = topRow[s];
				const p01 = topRow[sn];
				const p10 = botRow[s];
				const p11 = botRow[sn];
				pushTri(
					p00.x, p00.y, p00.z, p00.ao, p00.ny, 0.0,
					p01.x, p01.y, p01.z, p01.ao, p01.ny, 0.0,
					p11.x, p11.y, p11.z, p11.ao, p11.ny, 0.0
				);
				pushTri(
					p00.x, p00.y, p00.z, p00.ao, p00.ny, 0.0,
					p11.x, p11.y, p11.z, p11.ao, p11.ny, 0.0,
					p10.x, p10.y, p10.z, p10.ao, p10.ny, 0.0
				);
			}
		}

		// Solid underside shadow skirt closing each tier cleanly inward
		const bottomRow = ringPts[heightRings];
		const innerR = Math.max(0.32, rBotBase * 0.28);
		const innerY = yBot + 0.35;
		const innerNy = Math.max(0.0, Math.min(1.0, (innerY - 2.0) / (TREE_TOTAL_HEIGHT - 2.5)));
		for (let s = 0; s < radialSegs; s++) {
			const sn = (s + 1) % radialSegs;
			const p0 = bottomRow[s];
			const p1 = bottomRow[sn];
			const a0 = (s / radialSegs) * Math.PI * 2 + tierTwist;
			const a1 = (sn / radialSegs) * Math.PI * 2 + tierTwist;
			const ix0 = Math.cos(a0) * innerR, iz0 = Math.sin(a0) * innerR;
			const ix1 = Math.cos(a1) * innerR, iz1 = Math.sin(a1) * innerR;
			pushTri(
				p0.x, p0.y, p0.z, 0.30, p0.ny, 0.0,
				p1.x, p1.y, p1.z, 0.30, p1.ny, 0.0,
				ix1, innerY, iz1, 0.16, innerNy, 0.0
			);
			pushTri(
				p0.x, p0.y, p0.z, 0.30, p0.ny, 0.0,
				ix1, innerY, iz1, 0.16, innerNy, 0.0,
				ix0, innerY, iz0, 0.16, innerNy, 0.0
			);
		}
	}

	const geom = new BufferGeometry();
	geom.setAttribute('position', new Float32BufferAttribute(positions, 3));
	geom.setAttribute('normal', new Float32BufferAttribute(normals, 3));
	geom.setAttribute('aMeta', new Float32BufferAttribute(metas, 3));
	geom.computeBoundingBox();
	geom.computeBoundingSphere();
	return geom;
}

/**
 * Builds the collector-sized (r = 9.0) octagonal frosted-white pedestal, vivid LED perimeter
 * bezel, sculpted tree stand collar, and 8 festive wrapped gift boxes clearly visible around the base.
 */
function buildPedestalAndGiftsGeometry(): BufferGeometry {
	const positions: number[] = [];
	const normals: number[] = [];
	const colors: number[] = [];
	const pedInfo: number[] = [];

	const pushTri = (
		ax: number, ay: number, az: number,
		bx: number, by: number, bz: number,
		cx: number, cy: number, cz: number,
		r: number, g: number, b: number,
		isEmissive: number, metallic: number, giftPhase: number
	): void => {
		const ux = bx - ax, uy = by - ay, uz = bz - az;
		const vx = cx - ax, vy = cy - ay, vz = cz - az;
		let nx = uy * vz - uz * vy;
		let ny = uz * vx - ux * vz;
		let nz = ux * vy - uy * vx;
		const len = Math.hypot(nx, ny, nz) || 1.0;
		nx /= len; ny /= len; nz /= len;
		positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
		normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
		colors.push(r, g, b, r, g, b, r, g, b);
		pedInfo.push(isEmissive, metallic, giftPhase, isEmissive, metallic, giftPhase, isEmissive, metallic, giftPhase);
	};

	const addFrustum = (
		y0: number, y1: number, r0: number, r1: number, segs: number, angleOffset: number,
		cr: number, cg: number, cb: number, isEmissive: number, metallic: number, capTop: boolean
	): void => {
		for (let i = 0; i < segs; i++) {
			const a0 = (i / segs) * Math.PI * 2 + angleOffset;
			const a1 = ((i + 1) / segs) * Math.PI * 2 + angleOffset;
			const c0 = Math.cos(a0), s0 = Math.sin(a0);
			const c1 = Math.cos(a1), s1 = Math.sin(a1);
			pushTri(
				c0 * r0, y0, s0 * r0,
				c0 * r1, y1, s0 * r1,
				c1 * r1, y1, s1 * r1,
				cr, cg, cb, isEmissive, metallic, 0.0
			);
			pushTri(
				c0 * r0, y0, s0 * r0,
				c1 * r1, y1, s1 * r1,
				c1 * r0, y0, s1 * r0,
				cr, cg, cb, isEmissive, metallic, 0.0
			);
			if (capTop) {
				pushTri(
					0, y1, 0,
					c1 * r1, y1, s1 * r1,
					c0 * r1, y1, s0 * r1,
					cr, cg, cb, isEmissive, metallic, 0.0
				);
			}
		}
	};

	const addRotatedBox = (
		cx: number, cy: number, cz: number,
		w: number, h: number, d: number, yaw: number,
		cr: number, cg: number, cb: number, isEmissive: number, metallic: number, giftPhase: number
	): void => {
		const hx = w * 0.5, hy = h * 0.5, hz = d * 0.5;
		const cos = Math.cos(yaw), sin = Math.sin(yaw);
		const xf = (lx: number, ly: number, lz: number): [number, number, number] => [
			cx + lx * cos - lz * sin,
			cy + ly,
			cz + lx * sin + lz * cos
		];
		const v = [
			xf(-hx, -hy, -hz), xf(hx, -hy, -hz), xf(hx, hy, -hz), xf(-hx, hy, -hz),
			xf(-hx, -hy, hz), xf(hx, -hy, hz), xf(hx, hy, hz), xf(-hx, hy, hz)
		];
		const emitQuad = (i0: number, i1: number, i2: number, i3: number): void => {
			pushTri(v[i0][0], v[i0][1], v[i0][2], v[i1][0], v[i1][1], v[i1][2], v[i2][0], v[i2][1], v[i2][2], cr, cg, cb, isEmissive, metallic, giftPhase);
			pushTri(v[i0][0], v[i0][1], v[i0][2], v[i2][0], v[i2][1], v[i2][2], v[i3][0], v[i3][1], v[i3][2], cr, cg, cb, isEmissive, metallic, giftPhase);
		};
		emitQuad(4, 5, 6, 7); // +Z
		emitQuad(1, 0, 3, 2); // -Z
		emitQuad(5, 1, 2, 6); // +X
		emitQuad(0, 4, 7, 3); // -X
		emitQuad(7, 6, 2, 3); // +Y
	};

	const octOff = Math.PI / 8;
	// 1. Wide octagonal dark-frosted obsidian & silver-white base plinth matching collector's exact r = 9.0 footprint!
	addFrustum(0.0, 0.24, TREE_BASE_RADIUS, TREE_BASE_RADIUS - 0.14, 8, octOff, 0.16, 0.22, 0.34, 0.0, 0.65, true);
	addFrustum(0.24, 0.62, TREE_BASE_RADIUS - 0.14, TREE_BASE_RADIUS - 0.45, 8, octOff, 0.62, 0.68, 0.78, 0.0, 0.35, true);
	// Crisp recessed HDR LED perimeter strip wrapping the octagonal base
	addFrustum(0.22, 0.42, TREE_BASE_RADIUS - 0.06, TREE_BASE_RADIUS - 0.16, 8, octOff, 0.15, 0.95, 1.0, 1.0, 0.10, false);

	// 2. Sculpted inner snow-white pedestal skirt & metallic champagne bezel
	addFrustum(0.62, 1.15, 6.95, 6.05, 16, 0.0, 0.72, 0.78, 0.86, 0.0, 0.25, true);
	addFrustum(1.08, 1.24, 6.12, 5.98, 16, 0.0, 0.85, 0.72, 0.35, 0.30, 0.80, false);
	// Sleek silver-white tree stand pot around trunk base
	addFrustum(1.15, 2.55, 2.55, 2.05, 12, 0.0, 0.60, 0.66, 0.76, 0.0, 0.68, true);
	addFrustum(2.38, 2.58, 2.15, 2.13, 12, 0.0, 1.0, 0.80, 0.28, 0.50, 0.82, false);

	// 3. 8 Modern Festive Wrapped Gift Boxes prominently nestled on the octagonal base plinth
	const giftSpecs: {
		angle: number;
		dist: number;
		w: number;
		h: number;
		d: number;
		yaw: number;
		boxCol: [number, number, number];
		ribCol: [number, number, number];
	}[] = [
		{ angle: 0.22, dist: 6.5, w: 2.15, h: 1.55, d: 1.85, yaw: 0.4, boxCol: [0.85, 0.06, 0.14], ribCol: [1.0, 0.84, 0.22] },
		{ angle: 1.00, dist: 6.8, w: 1.75, h: 1.25, d: 1.75, yaw: 0.9, boxCol: [0.04, 0.56, 0.88], ribCol: [0.95, 0.98, 1.0] },
		{ angle: 1.78, dist: 6.4, w: 2.25, h: 1.35, d: 1.65, yaw: 1.6, boxCol: [0.86, 0.64, 0.12], ribCol: [0.95, 0.10, 0.26] },
		{ angle: 2.56, dist: 6.9, w: 1.80, h: 1.65, d: 1.80, yaw: 2.2, boxCol: [0.05, 0.68, 0.30], ribCol: [1.0, 0.84, 0.24] },
		{ angle: 3.34, dist: 6.5, w: 2.05, h: 1.35, d: 2.05, yaw: 3.1, boxCol: [0.76, 0.08, 0.72], ribCol: [0.12, 0.95, 1.0] },
		{ angle: 4.14, dist: 6.8, w: 2.15, h: 1.48, d: 1.70, yaw: 3.9, boxCol: [0.86, 0.07, 0.18], ribCol: [0.96, 0.98, 1.0] },
		{ angle: 4.92, dist: 6.5, w: 1.75, h: 1.55, d: 1.75, yaw: 4.7, boxCol: [0.06, 0.48, 0.90], ribCol: [1.0, 0.82, 0.25] },
		{ angle: 5.68, dist: 6.8, w: 2.00, h: 1.28, d: 1.75, yaw: 5.4, boxCol: [0.88, 0.66, 0.16], ribCol: [0.10, 0.92, 0.48] }
	];

	for (let i = 0; i < giftSpecs.length; i++) {
		const g = giftSpecs[i];
		const gx = Math.cos(g.angle) * g.dist;
		const gz = Math.sin(g.angle) * g.dist;
		const baseY = 0.62;
		const cy = baseY + g.h * 0.5;
		const phase = (i + 1) / giftSpecs.length;
		addRotatedBox(gx, cy, gz, g.w, g.h, g.d, g.yaw, g.boxCol[0], g.boxCol[1], g.boxCol[2], 0.0, 0.35, phase);
		addRotatedBox(gx, baseY + g.h - 0.10, gz, g.w + 0.16, 0.26, g.d + 0.16, g.yaw, g.boxCol[0] * 1.12, g.boxCol[1] * 1.12, g.boxCol[2] * 1.12, 0.0, 0.42, phase);
		addRotatedBox(gx, cy + 0.01, gz, 0.26, g.h + 0.08, g.d + 0.20, g.yaw, g.ribCol[0], g.ribCol[1], g.ribCol[2], 0.65, 0.55, phase);
		addRotatedBox(gx, cy + 0.01, gz, g.w + 0.20, g.h + 0.08, 0.26, g.yaw, g.ribCol[0], g.ribCol[1], g.ribCol[2], 0.65, 0.55, phase);
		addRotatedBox(gx, baseY + g.h + 0.18, gz, 0.64, 0.26, 0.22, g.yaw + 0.75, g.ribCol[0], g.ribCol[1], g.ribCol[2], 0.75, 0.55, phase);
		addRotatedBox(gx, baseY + g.h + 0.18, gz, 0.64, 0.26, 0.22, g.yaw - 0.75, g.ribCol[0], g.ribCol[1], g.ribCol[2], 0.75, 0.55, phase);
	}

	const geom = new BufferGeometry();
	geom.setAttribute('position', new Float32BufferAttribute(positions, 3));
	geom.setAttribute('normal', new Float32BufferAttribute(normals, 3));
	geom.setAttribute('color', new Float32BufferAttribute(colors, 3));
	geom.setAttribute('aPedInfo', new Float32BufferAttribute(pedInfo, 3));
	geom.computeBoundingBox();
	geom.computeBoundingSphere();
	return geom;
}

/** Builds a sleek braided metallic gold-cyan shimmer ribbon garland spiraling around the boughs. */
function buildGarlandGeometry(): BufferGeometry {
	const pts: Vector3[] = [];
	const turns = 5.5;
	const steps = 120;
	for (let i = 0; i <= steps; i++) {
		const u = i / steps;
		const y = 3.0 + u * 17.0;
		const angle = u * turns * Math.PI * 2;
		const swag = 0.30 * Math.sin(u * turns * 7.0 * Math.PI);
		const r = evalTreeRadiusAtY(y) + 0.26;
		pts.push(new Vector3(Math.cos(angle) * r, y + swag, Math.sin(angle) * r));
	}
	const curve = new CatmullRomCurve3(pts);
	return new TubeGeometry(curve, 144, 0.125, 6, false);
}

/**
 * Builds a true 3D multi-faceted 5-pointed crystalline star topper centered at origin,
 * with outer radius `TREE_STAR_OUTER_R` (1.65m) and peaked front/back crystal pyramids.
 */
function buildStarTopperGeometry(): BufferGeometry {
	const outerR = TREE_STAR_OUTER_R;
	const innerR = outerR * 0.43;
	const depthZ = 0.52;
	const positions: number[] = [];
	const normals: number[] = [];
	const coreMask: number[] = [];

	const pushFace = (
		ax: number, ay: number, az: number, am: number,
		bx: number, by: number, bz: number, bm: number,
		cx: number, cy: number, cz: number, cm: number
	): void => {
		const ux = bx - ax, uy = by - ay, uz = bz - az;
		const vx = cx - ax, vy = cy - ay, vz = cz - az;
		let nx = uy * vz - uz * vy;
		let ny = uz * vx - ux * vz;
		let nz = ux * vy - uy * vx;
		const len = Math.hypot(nx, ny, nz) || 1.0;
		nx /= len; ny /= len; nz /= len;
		positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
		normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
		coreMask.push(am, bm, cm);
	};

	const ringPts: [number, number][] = [];
	for (let i = 0; i < 10; i++) {
		const angle = Math.PI * 0.5 + (i * Math.PI) / 5;
		const r = i % 2 === 0 ? outerR : innerR;
		ringPts.push([Math.cos(angle) * r, Math.sin(angle) * r]);
	}

	for (let i = 0; i < 10; i++) {
		const p0 = ringPts[i];
		const p1 = ringPts[(i + 1) % 10];
		const m0 = i % 2 === 0 ? 0.0 : 0.45;
		const m1 = (i + 1) % 2 === 0 ? 0.0 : 0.45;
		pushFace(0, 0, depthZ, 1.0, p0[0], p0[1], 0, m0, p1[0], p1[1], 0, m1);
		pushFace(0, 0, -depthZ, 1.0, p1[0], p1[1], 0, m1, p0[0], p0[1], 0, m0);
	}

	const geom = new BufferGeometry();
	geom.setAttribute('position', new Float32BufferAttribute(positions, 3));
	geom.setAttribute('normal', new Float32BufferAttribute(normals, 3));
	geom.setAttribute('aCoreMask', new Float32BufferAttribute(coreMask, 1));
	geom.computeBoundingBox();
	geom.computeBoundingSphere();
	return geom;
}

function getSharedChristmasTreeAssets(): SharedChristmasTreeAssets {
	if (cachedAssets) return cachedAssets;

	const foliageGeom = buildFoliageGeometry();
	const pedestalGeom = buildPedestalAndGiftsGeometry();
	const garlandGeom = buildGarlandGeometry();
	const starGeom = buildStarTopperGeometry();
	const starHaloGeom = new TorusGeometry(TREE_STAR_OUTER_R * 0.90, 0.075, 8, 32);
	const ledUnitGeom = new SphereGeometry(0.24, 8, 6);
	const ornamentUnitGeom = new SphereGeometry(0.48, 12, 10);

	// 5 lush spiraling modern LED strands (320 bulbs) + 40 octagonal base perimeter LEDs = 360 LEDs!
	const ledTransforms: SharedChristmasTreeAssets['ledTransforms'] = [];
	const rng = new SeededRandom(20261225);
	const strandCount = 5;
	const ledsPerStrand = 64;
	for (let st = 0; st < strandCount; st++) {
		const strandOffset = (st / strandCount) * Math.PI * 2;
		const turns = 4.5;
		for (let i = 0; i < ledsPerStrand; i++) {
			const rawU = i / (ledsPerStrand - 1);
			const u = Math.pow(rawU, 0.80);
			const y = 2.85 + u * 17.65;
			const angle = strandOffset + u * turns * Math.PI * 2 + rng.range(-0.06, 0.06);
			// Perched cleanly outside the scalloped pine tips so every LED diode shines unobstructed!
			const r = evalTreeRadiusAtY(y) + 0.34 + rng.range(-0.06, 0.14);
			const normY = (y - 2.6) / 18.3;
			const scale = 1.15 - u * 0.38;
			ledTransforms.push({
				pos: new Vector3(Math.cos(angle) * r, y, Math.sin(angle) * r),
				scale,
				info: [normY, ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2), rng.next(), ((i + st * 2) % 5) / 5]
			});
		}
	}
	// 40 Perimeter LED bulbs around the octagonal collector-sized base
	const baseLedCount = 40;
	for (let i = 0; i < baseLedCount; i++) {
		const a = (i / baseLedCount) * Math.PI * 2;
		const sector = ((a % (Math.PI / 4)) + Math.PI / 4) % (Math.PI / 4);
		const octScale = Math.cos(Math.PI / 8) / Math.cos(sector - Math.PI / 8);
		const r = (TREE_BASE_RADIUS - 0.32) * octScale;
		ledTransforms.push({
			pos: new Vector3(Math.cos(a) * r, 0.68, Math.sin(a) * r),
			scale: 0.96,
			info: [0.0, a, rng.next(), (i % 5) / 5]
		});
	}

	// 96 Rich Jewel-Toned Glossy Metallic Ornaments
	const ornamentTransforms: SharedChristmasTreeAssets['ornamentTransforms'] = [];
	const ornamentPalette = [
		new Color(0xd60824), // Deep ruby crimson
		new Color(0xe8a814), // Rich metallic gold
		new Color(0x00b8f0), // Glacier cyber-cyan
		new Color(0xd80e96), // Vibrant holiday magenta
		new Color(0x08be4c), // Jewel emerald green
		new Color(0x6e42ff)  // Royal winter violet
	];
	const ornamentCount = 96;
	const goldenAngle = 2.39996323;
	for (let i = 0; i < ornamentCount; i++) {
		const rawU = (i + 0.5) / ornamentCount;
		const u = 1.0 - Math.sqrt(1.0 - rawU * 0.94);
		const y = 3.1 + u * 16.5;
		const angle = i * goldenAngle + rng.range(-0.10, 0.10);
		const r = evalTreeRadiusAtY(y) + 0.16 + rng.range(-0.14, 0.14);
		const scale = (1.16 - u * 0.42) * rng.range(0.84, 1.14);
		const color = ornamentPalette[i % ornamentPalette.length].clone();
		ornamentTransforms.push({
			pos: new Vector3(Math.cos(angle) * r, y, Math.sin(angle) * r),
			scale,
			color,
			seed: rng.next()
		});
	}

	cachedAssets = {
		foliageGeom,
		pedestalGeom,
		garlandGeom,
		starGeom,
		starHaloGeom,
		ledUnitGeom,
		ornamentUnitGeom,
		ledTransforms,
		ornamentTransforms
	};
	return cachedAssets;
}

// --------------------------------------------------------------------------------
// Vivid Modern RGBIC Addressable Holiday LED Palette (saturated for crisp HDR bloom)
// --------------------------------------------------------------------------------
const XMAS_LED_PALETTE_GLSL = `
	vec3 sampleHolidayPalette(float t) {
		float p = fract(t) * 5.0;
		vec3 c0 = vec3(1.00, 0.08, 0.16); // Vivid Ruby Red
		vec3 c1 = vec3(1.00, 0.78, 0.12); // Warm Amber Gold
		vec3 c2 = vec3(0.04, 0.88, 1.00); // Electric Ice Cyan
		vec3 c3 = vec3(0.08, 1.00, 0.34); // Neon Emerald
		vec3 c4 = vec3(0.98, 0.10, 0.84); // Cyber Magenta
		if (p < 1.0) return mix(c0, c1, p);
		if (p < 2.0) return mix(c1, c2, p - 1.0);
		if (p < 3.0) return mix(c2, c3, p - 2.0);
		if (p < 4.0) return mix(c3, c4, p - 3.0);
		return mix(c4, c0, p - 4.0);
	}
`;

export interface ChristmasTreeVisual {
	root: Group;
	update(
		uTime: number,
		ledPower: number,
		standbyGlow: number,
		impactGlow: number,
		impactElapsed: number,
		spinPhase: number
	): void;
	dispose(): void;
}

/**
 * Creates a complete procedurally generated white Christmas tree instance
 * with independent uniforms for its quadrant's power state and spire impact animation.
 */
export function createChristmasTreeVisual(quadrantIndex: number): ChristmasTreeVisual {
	const assets = getSharedChristmasTreeAssets();
	const root = new Group();
	root.name = `ChristmasTreeCollector_${quadrantIndex}`;

	const sharedUniforms = {
		uTime: { value: 0.0 },
		uLedPower: { value: 1.0 },
		uStandbyGlow: { value: 0.0 },
		uImpactGlow: { value: 0.0 },
		uImpactElapsed: { value: 0.0 },
		uTreePhase: { value: quadrantIndex * 1.57 }
	};

	// 1. Crisp Snow-Flocked White Pine Foliage Shader
	//    Calibrated strictly BELOW UnrealBloomPass's 0.88 threshold so the white boughs stay
	//    sculpted, snowy, and crisp while the vivid HDR LEDs & star bloom cleanly on top!
	const foliageMat = new ShaderMaterial({
		uniforms: addFarSkyboxUniforms({
			uTime: sharedUniforms.uTime,
			uLedPower: sharedUniforms.uLedPower,
			uStandbyGlow: sharedUniforms.uStandbyGlow,
			uImpactGlow: sharedUniforms.uImpactGlow,
			uImpactElapsed: sharedUniforms.uImpactElapsed,
			uTreePhase: sharedUniforms.uTreePhase
		}),
		side: FrontSide,
		vertexShader: `
			precision highp float;
			attribute vec3 aMeta;
			varying vec3 vWorldPos;
			varying vec3 vWorldNormal;
			varying vec3 vLocalPos;
			varying vec3 vMeta;
			void main() {
				vMeta = aMeta;
				vLocalPos = position;
				vec4 wp = modelMatrix * vec4(position, 1.0);
				vWorldPos = wp.xyz;
				vWorldNormal = normalize(mat3(modelMatrix) * normal);
				gl_Position = projectionMatrix * viewMatrix * wp;
			}
		`,
		fragmentShader: `
			precision highp float;
			uniform float uTime;
			uniform float uLedPower;
			uniform float uStandbyGlow;
			uniform float uImpactGlow;
			uniform float uImpactElapsed;
			uniform float uTreePhase;
			${FAR_SKYBOX_UNIFORMS_GLSL}
			${XMAS_LED_PALETTE_GLSL}

			varying vec3 vWorldPos;
			varying vec3 vWorldNormal;
			varying vec3 vLocalPos;
			varying vec3 vMeta;

			float hash31(vec3 p) {
				p = fract(p * vec3(443.897, 441.423, 437.195));
				p += dot(p, p.yzx + 19.19);
				return fract((p.x + p.y) * p.z);
			}

			void main() {
				if (vWorldPos.y < -0.02) discard;

				vec3 n = normalize(vWorldNormal);
				vec3 viewDir = normalize(cameraPosition - vWorldPos);
				float ndotv = clamp(abs(dot(n, viewDir)), 0.0, 1.0);
				float fresnel = pow(1.0 - ndotv, 2.6);

				float ao = vMeta.x;
				float normY = vMeta.y;
				bool isTrunk = vMeta.z > 0.5;

				// Fine organic pine-needle frond striations (no regular checkerboard moire)
				float ang = atan(vLocalPos.z, vLocalPos.x);
				float needleRib = 0.93 + 0.07 * sin(ang * 64.0 + vLocalPos.y * 2.2) * cos(ang * 19.0 - vLocalPos.y * 1.1);

				vec3 keyDir = normalize(vec3(0.45, 0.80, 0.38));
				vec3 fillDir = normalize(vec3(-0.55, 0.25, -0.52));
				float keyLit = max(dot(n, keyDir), 0.0);
				float fillLit = max(dot(n, fillDir), 0.0);
				float upLit = clamp(n.y * 0.5 + 0.5, 0.0, 1.0);

				// Deep rich evergreen spruce/pine green in linear space (renders as classic lush Christmas green after sRGB gamma!)
				vec3 pineTip = isTrunk ? vec3(0.18, 0.09, 0.045) : vec3(0.022, 0.24, 0.058);
				vec3 pineCrevice = isTrunk ? vec3(0.04, 0.02, 0.01) : vec3(0.004, 0.042, 0.014);
				float shadeTerm = clamp(ao * (0.34 + 0.48 * keyLit + 0.22 * upLit + 0.14 * fillLit), 0.0, 1.0);
				vec3 litFoliage = mix(pineCrevice, pineTip, shadeTerm) * needleRib;

				// Subtle frosted needle glint
				vec3 frostCell = floor(vLocalPos * 4.5);
				float frostRand = hash31(frostCell);
				vec3 halfDir = normalize(keyDir + viewDir);
				float spec = pow(max(dot(n, halfDir), 0.0), 36.0);
				float sparkle = step(0.92, frostRand) * (0.4 + 0.6 * sin(uTime * 3.6 + frostRand * 62.8));

				// Nocturnal dimmed pine silhouette when square is powered down
				float envLight = clamp(max(uLedPower, uStandbyGlow * 1.3), 0.0, 1.0);
				vec3 dimFoliage = litFoliage * vec3(0.32, 0.36, 0.34);
				vec3 col = mix(dimFoliage, litFoliage, 0.30 + 0.70 * envLight);
				col += vec3(0.02, 0.14, 0.07) * (fresnel * (0.12 + 0.22 * envLight));
				col += vec3(0.14, 0.28, 0.16) * ((spec * 0.20 + sparkle * 0.22) * envLight);

				// Subtle tinted bounce glow cast onto the evergreen pine needles by the animated LED strands
				float spiralPhase = normY * 1.6 - uTime * 0.28 + ang * 0.15915 + uTreePhase * 0.2;
				vec3 ledBounceCol = sampleHolidayPalette(spiralPhase);
				float bounceWave = 0.5 + 0.5 * sin(normY * 24.0 + ang * 5.0 - uTime * 2.8);
				col += ledBounceCol * (uLedPower * (0.025 + 0.055 * bounceWave) * (0.4 + 0.6 * ao));

				// Spire Impact Celebration: vivid upward neon-gold energy shockwave sweeping up the white boughs!
				if (uImpactGlow > 0.001) {
					float waveHead = clamp(uImpactElapsed * 1.95, 0.0, 1.30);
					float waveBand = exp(-pow((normY - waveHead) * 6.5, 2.0));
					vec3 rainbowSweep = sampleHolidayPalette(normY * 2.4 - uImpactElapsed * 2.8 + ang * 0.159);
					vec3 impactTint = mix(rainbowSweep * 0.55, vec3(1.25, 1.02, 0.35), waveBand);
					col += impactTint * (uImpactGlow * (0.35 + 1.05 * waveBand) * (0.45 + 0.55 * ao));
				}

				${applyOpaqueFarSkyboxGLSL('vWorldPos', 'col')}
				gl_FragColor = vec4(col, 1.0);
				#include <colorspace_fragment>
			}
		`
	});

	const foliageMesh = new Mesh(assets.foliageGeom, foliageMat);
	foliageMesh.name = 'ChristmasTreeFoliage';
	foliageMesh.renderOrder = 3;
	root.add(foliageMesh);

	// 2. Collector-Sized Octagonal Base Plinth + Vivid LED Base Ring + Wrapped Gift Boxes
	const pedestalMat = new ShaderMaterial({
		uniforms: addFarSkyboxUniforms({
			uTime: sharedUniforms.uTime,
			uLedPower: sharedUniforms.uLedPower,
			uStandbyGlow: sharedUniforms.uStandbyGlow,
			uImpactGlow: sharedUniforms.uImpactGlow,
			uImpactElapsed: sharedUniforms.uImpactElapsed,
			uTreePhase: sharedUniforms.uTreePhase
		}),
		side: FrontSide,
		vertexShader: `
			precision highp float;
			attribute vec3 color;
			attribute vec3 aPedInfo;
			varying vec3 vWorldPos;
			varying vec3 vWorldNormal;
			varying vec3 vLocalPos;
			varying vec3 vColor;
			varying vec3 vPedInfo;
			void main() {
				vColor = color;
				vPedInfo = aPedInfo;
				vLocalPos = position;
				vec4 wp = modelMatrix * vec4(position, 1.0);
				vWorldPos = wp.xyz;
				vWorldNormal = normalize(mat3(modelMatrix) * normal);
				gl_Position = projectionMatrix * viewMatrix * wp;
			}
		`,
		fragmentShader: `
			precision highp float;
			uniform float uTime;
			uniform float uLedPower;
			uniform float uStandbyGlow;
			uniform float uImpactGlow;
			uniform float uImpactElapsed;
			uniform float uTreePhase;
			${FAR_SKYBOX_UNIFORMS_GLSL}
			${XMAS_LED_PALETTE_GLSL}

			varying vec3 vWorldPos;
			varying vec3 vWorldNormal;
			varying vec3 vLocalPos;
			varying vec3 vColor;
			varying vec3 vPedInfo;

			void main() {
				if (vWorldPos.y < -0.02) discard;

				vec3 n = normalize(vWorldNormal);
				vec3 viewDir = normalize(cameraPosition - vWorldPos);
				float ndotv = clamp(abs(dot(n, viewDir)), 0.0, 1.0);
				float fresnel = pow(1.0 - ndotv, 2.4);

				float isEmissive = vPedInfo.x;
				float metallic = vPedInfo.y;
				float giftPhase = vPedInfo.z;
				float envLight = clamp(max(uLedPower, uStandbyGlow * 1.3), 0.0, 1.0);

				vec3 keyDir = normalize(vec3(0.40, 0.80, 0.42));
				float keyLit = max(dot(n, keyDir), 0.0);
				vec3 halfDir = normalize(keyDir + viewDir);
				float spec = pow(max(dot(n, halfDir), 0.0), 40.0);

				vec3 col;
				if (isEmissive > 0.85) {
					// Vivid animated HDR LED perimeter strip around collector-sized octagonal base
					float ang = atan(vLocalPos.z, vLocalPos.x) * 0.15915;
					vec3 ledCol = sampleHolidayPalette(ang * 2.0 - uTime * 0.42 + uTreePhase * 0.25);
					float chase = 0.72 + 0.28 * sin(ang * 25.13 - uTime * 6.0);
					float burst = uImpactGlow * (2.6 + 1.4 * sin(uImpactElapsed * 20.0 + ang * 18.84));
					vec3 offCol = vec3(0.04, 0.06, 0.10) * (0.6 + 0.4 * keyLit);
					vec3 onCol = ledCol * (2.15 * chase * uLedPower) + mix(ledCol, vec3(1.2, 1.0, 0.4), 0.55) * burst;
					col = mix(offCol, onCol, clamp(uLedPower + uImpactGlow, 0.0, 1.0));
				} else {
					// Non-blooming crisp frosted white pedestal & rich glossy festive gift boxes
					vec3 baseAl = vColor * (0.34 + 0.46 * keyLit);
					vec3 dimAl = vColor * vec3(0.14, 0.18, 0.26) * (0.45 + 0.55 * keyLit);
					col = mix(dimAl, baseAl, 0.24 + 0.76 * envLight);
					col += vec3(0.50, 0.65, 0.85) * (spec * (0.24 + 0.45 * metallic) * (0.20 + 0.80 * envLight));
					col += vec3(0.20, 0.42, 0.72) * (fresnel * 0.18 * envLight);
					if (isEmissive > 0.1) {
						float ribbonPulse = 0.78 + 0.22 * sin(uTime * 3.4 + giftPhase * 12.56);
						col += vColor * (isEmissive * (uLedPower * 0.55 * ribbonPulse + uImpactGlow * 1.8));
					}
				}

				${applyOpaqueFarSkyboxGLSL('vWorldPos', 'col')}
				gl_FragColor = vec4(col, 1.0);
				#include <colorspace_fragment>
			}
		`
	});

	const pedestalMesh = new Mesh(assets.pedestalGeom, pedestalMat);
	pedestalMesh.name = 'ChristmasTreePedestal';
	pedestalMesh.renderOrder = 3;
	root.add(pedestalMesh);

	// 3. Metallic Gold-Cyan Shimmer Ribbon Garland (rich metallic base + traveling HDR glint pulses)
	const garlandMat = new ShaderMaterial({
		uniforms: addFarSkyboxUniforms({
			uTime: sharedUniforms.uTime,
			uLedPower: sharedUniforms.uLedPower,
			uImpactGlow: sharedUniforms.uImpactGlow,
			uImpactElapsed: sharedUniforms.uImpactElapsed,
			uTreePhase: sharedUniforms.uTreePhase
		}),
		side: FrontSide,
		vertexShader: `
			precision highp float;
			varying vec3 vWorldPos;
			varying vec3 vWorldNormal;
			varying vec2 vUv;
			void main() {
				vUv = uv;
				vec4 wp = modelMatrix * vec4(position, 1.0);
				vWorldPos = wp.xyz;
				vWorldNormal = normalize(mat3(modelMatrix) * normal);
				gl_Position = projectionMatrix * viewMatrix * wp;
			}
		`,
		fragmentShader: `
			precision highp float;
			uniform float uTime;
			uniform float uLedPower;
			uniform float uImpactGlow;
			uniform float uImpactElapsed;
			uniform float uTreePhase;
			${FAR_SKYBOX_UNIFORMS_GLSL}

			varying vec3 vWorldPos;
			varying vec3 vWorldNormal;
			varying vec2 vUv;

			void main() {
				if (vWorldPos.y < -0.02) discard;

				vec3 n = normalize(vWorldNormal);
				vec3 viewDir = normalize(cameraPosition - vWorldPos);
				float fresnel = pow(1.0 - clamp(abs(dot(n, viewDir)), 0.0, 1.0), 2.0);
				float keyLit = 0.45 + 0.55 * max(dot(n, normalize(vec3(0.4, 0.8, 0.4))), 0.0);

				float pulse = pow(0.5 + 0.5 * sin(vUv.x * 38.0 - uTime * 5.2 + uTreePhase), 4.0);
				vec3 goldRibbon = vec3(0.76, 0.54, 0.12) * keyLit;
				vec3 shimmerCol = mix(vec3(1.55, 1.18, 0.30), vec3(0.35, 1.45, 1.80), 0.35 + 0.35 * sin(vUv.x * 16.0 - uTime * 2.0));
				vec3 offCol = vec3(0.14, 0.16, 0.22) * keyLit;

				float waveHead = clamp(uImpactElapsed * 1.95, 0.0, 1.30);
				float impactWave = exp(-pow((vUv.x - waveHead) * 7.5, 2.0));
				vec3 litCol = goldRibbon + shimmerCol * (pulse * 0.95) + vec3(0.35, 0.30, 0.18) * fresnel;
				vec3 impactAdd = vec3(1.9, 1.5, 0.45) * (uImpactGlow * (0.75 + 2.5 * impactWave));

				vec3 col = mix(offCol, litCol, uLedPower) + impactAdd;
				${applyOpaqueFarSkyboxGLSL('vWorldPos', 'col')}
				gl_FragColor = vec4(col, 1.0);
				#include <colorspace_fragment>
			}
		`
	});

	const garlandMesh = new Mesh(assets.garlandGeom, garlandMat);
	garlandMesh.name = 'ChristmasTreeGarland';
	garlandMesh.renderOrder = 3;
	root.add(garlandMesh);

	// 4. Instanced Modern Addressable RGBIC LED Bulbs (360 vibrant HDR diodes, 1 draw call, lush Bloom!)
	const ledMat = new ShaderMaterial({
		uniforms: addFarSkyboxUniforms({
			uTime: sharedUniforms.uTime,
			uLedPower: sharedUniforms.uLedPower,
			uImpactGlow: sharedUniforms.uImpactGlow,
			uImpactElapsed: sharedUniforms.uImpactElapsed,
			uTreePhase: sharedUniforms.uTreePhase
		}),
		side: FrontSide,
		vertexShader: `
			precision highp float;
			attribute vec4 aLedInfo;
			varying vec3 vWorldPos;
			varying vec3 vWorldNormal;
			varying vec4 vLedInfo;
			void main() {
				vLedInfo = aLedInfo;
				vec4 instPos = instanceMatrix * vec4(position, 1.0);
				vec4 wp = modelMatrix * instPos;
				vWorldPos = wp.xyz;
				vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
				gl_Position = projectionMatrix * viewMatrix * wp;
			}
		`,
		fragmentShader: `
			precision highp float;
			uniform float uTime;
			uniform float uLedPower;
			uniform float uImpactGlow;
			uniform float uImpactElapsed;
			uniform float uTreePhase;
			${FAR_SKYBOX_UNIFORMS_GLSL}
			${XMAS_LED_PALETTE_GLSL}

			varying vec3 vWorldPos;
			varying vec3 vWorldNormal;
			varying vec4 vLedInfo;

			void main() {
				if (vWorldPos.y < -0.02) discard;

				float normY = vLedInfo.x;
				float angle = vLedInfo.y;
				float twinkleSeed = vLedInfo.z;
				float groupHue = vLedInfo.w;

				vec3 n = normalize(vWorldNormal);
				vec3 viewDir = normalize(cameraPosition - vWorldPos);
				float ndotv = clamp(abs(dot(n, viewDir)), 0.0, 1.0);
				float diodeCore = 0.80 + 0.55 * pow(ndotv, 1.4);

				// Modern programmable RGBIC light show: rich spiraling neon holiday ribbons + crisp sparkles!
				float modeCycle = 0.5 + 0.5 * sin(uTime * 0.30 + uTreePhase);
				float spiralHue = normY * 1.55 - uTime * 0.35 + angle * 0.15915 + uTreePhase * 0.25;
				vec3 colSpiral = sampleHolidayPalette(spiralHue);
				vec3 colDiscrete = sampleHolidayPalette(groupHue + floor(uTime * 0.4 + normY * 2.5) * 0.2);
				vec3 baseLedCol = mix(colSpiral, colDiscrete, modeCycle * 0.45);

				// Vivid HDR intensity (2.0..3.6) so ONLY the LEDs glow with crisp colorful bloom halos!
				float chaseWave = 0.58 + 0.42 * sin(normY * 20.0 + angle * 4.0 - uTime * 4.8 + uTreePhase);
				float twinkle = pow(0.5 + 0.5 * sin(uTime * (3.6 + twinkleSeed * 3.8) + twinkleSeed * 62.83), 6.0);
				vec3 litColor = (baseLedCol * (2.15 * chaseWave) + mix(baseLedCol, vec3(1.0, 0.96, 0.85), 0.45) * (1.85 * twinkle)) * diodeCore;

				// Powered-down unlit glass LED bulb (100% unlit, zero bloom, blends discreetly on green pine!)
				vec3 offBulb = vec3(0.08, 0.11, 0.13) * (0.55 + 0.45 * ndotv);

				// Celebratory Spire Impact LED Show (2.0s):
				// 1) Blazing golden-white upward shockwave racing base -> star
				// 2) Rapid counter-rotating RGBIC helix + celebratory strobe twinkle!
				vec3 impactColor = vec3(0.0);
				if (uImpactGlow > 0.001) {
					float waveHead = clamp(uImpactElapsed * 1.95, 0.0, 1.30);
					float shockBand = exp(-pow((normY - waveHead) * 7.0, 2.0));
					float helix1 = 0.5 + 0.5 * sin(normY * 26.0 - uImpactElapsed * 16.0 + angle * 3.0);
					float helix2 = 0.5 + 0.5 * sin(normY * 22.0 + uImpactElapsed * 13.0 - angle * 3.0);
					float rapidSparkle = pow(0.5 + 0.5 * sin(uImpactElapsed * 26.0 + twinkleSeed * 62.83), 4.0);
					vec3 rainbowCol = sampleHolidayPalette(normY * 2.8 - uImpactElapsed * 3.0 + angle * 0.318);
					vec3 shockCol = vec3(1.55, 1.25, 0.45);
					impactColor = (rainbowCol * (2.2 + 2.0 * max(helix1, helix2)) + shockCol * (4.2 * shockBand) + vec3(1.3, 1.25, 1.0) * (1.6 * rapidSparkle)) * diodeCore * uImpactGlow;
				}

				vec3 finalCol = mix(offBulb, litColor, uLedPower) + impactColor;
				${applyOpaqueFarSkyboxGLSL('vWorldPos', 'finalCol')}
				gl_FragColor = vec4(finalCol, 1.0);
				#include <colorspace_fragment>
			}
		`
	});

	const ledCount = assets.ledTransforms.length;
	const ledInstMesh = new InstancedMesh(assets.ledUnitGeom, ledMat, ledCount);
	ledInstMesh.name = 'ChristmasTreeLEDs';
	ledInstMesh.renderOrder = 4;
	const ledInfoArr = new Float32Array(ledCount * 4);
	const tmpMat = new Matrix4();
	const tmpQuat = new Quaternion();
	const tmpScale = new Vector3();
	for (let i = 0; i < ledCount; i++) {
		const item = assets.ledTransforms[i];
		tmpScale.setScalar(item.scale);
		tmpMat.compose(item.pos, tmpQuat, tmpScale);
		ledInstMesh.setMatrixAt(i, tmpMat);
		ledInfoArr[i * 4 + 0] = item.info[0];
		ledInfoArr[i * 4 + 1] = item.info[1];
		ledInfoArr[i * 4 + 2] = item.info[2];
		ledInfoArr[i * 4 + 3] = item.info[3];
	}
	ledInstMesh.instanceMatrix.needsUpdate = true;
	ledInstMesh.geometry = assets.ledUnitGeom.clone();
	ledInstMesh.geometry.setAttribute('aLedInfo', new InstancedBufferAttribute(ledInfoArr, 4));
	root.add(ledInstMesh);

	// 5. Instanced High-Contrast Jewel-Toned Glossy Metallic Ornaments (96 baubles, 1 draw call!)
	const ornamentMat = new ShaderMaterial({
		uniforms: addFarSkyboxUniforms({
			uTime: sharedUniforms.uTime,
			uLedPower: sharedUniforms.uLedPower,
			uStandbyGlow: sharedUniforms.uStandbyGlow,
			uImpactGlow: sharedUniforms.uImpactGlow,
			uImpactElapsed: sharedUniforms.uImpactElapsed
		}),
		side: FrontSide,
		vertexShader: `
			precision highp float;
			attribute vec3 aOrnColor;
			attribute float aOrnSeed;
			varying vec3 vWorldPos;
			varying vec3 vWorldNormal;
			varying vec3 vOrnColor;
			varying float vOrnSeed;
			void main() {
				vOrnColor = aOrnColor;
				vOrnSeed = aOrnSeed;
				vec4 instPos = instanceMatrix * vec4(position, 1.0);
				vec4 wp = modelMatrix * instPos;
				vWorldPos = wp.xyz;
				vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
				gl_Position = projectionMatrix * viewMatrix * wp;
			}
		`,
		fragmentShader: `
			precision highp float;
			uniform float uTime;
			uniform float uLedPower;
			uniform float uStandbyGlow;
			uniform float uImpactGlow;
			uniform float uImpactElapsed;
			${FAR_SKYBOX_UNIFORMS_GLSL}

			varying vec3 vWorldPos;
			varying vec3 vWorldNormal;
			varying vec3 vOrnColor;
			varying float vOrnSeed;

			void main() {
				if (vWorldPos.y < -0.02) discard;

				vec3 n = normalize(vWorldNormal);
				vec3 viewDir = normalize(cameraPosition - vWorldPos);
				float ndotv = clamp(abs(dot(n, viewDir)), 0.0, 1.0);
				float fresnel = pow(1.0 - ndotv, 2.4);

				vec3 keyDir = normalize(vec3(0.45, 0.78, 0.42));
				float keyLit = max(dot(n, keyDir), 0.0);
				vec3 halfDir = normalize(keyDir + viewDir);
				float spec = pow(max(dot(n, halfDir), 0.0), 64.0);
				vec3 halfDir2 = normalize(normalize(vec3(-0.6, 0.3, -0.5)) + viewDir);
				float spec2 = pow(max(dot(n, halfDir2), 0.0), 32.0);

				// Rich glossy metallic jewel tones (deep shadow + sharp chrome highlight, never chalky pastel!)
				float envLight = clamp(max(uLedPower, uStandbyGlow * 1.3), 0.0, 1.0);
				float glint = 0.88 + 0.12 * sin(uTime * 2.8 + vOrnSeed * 62.83);
				vec3 dimBauble = vOrnColor * 0.12 * (0.35 + 0.65 * keyLit) + vec3(0.14, 0.20, 0.30) * (spec * 0.30);
				vec3 litBauble = vOrnColor * (0.26 + 0.64 * keyLit) * glint
					+ vec3(1.0, 0.98, 0.94) * (spec * 1.15 + spec2 * 0.32)
					+ mix(vOrnColor, vec3(0.70, 0.90, 1.0), 0.35) * (fresnel * 0.42);

				vec3 col = mix(dimBauble, litBauble, 0.20 + 0.80 * envLight);
				if (uImpactGlow > 0.001) {
					float pop = 0.55 + 0.45 * sin(uImpactElapsed * 16.0 + vOrnSeed * 31.4);
					col += (vOrnColor * 1.6 + vec3(0.85, 0.72, 0.30)) * (uImpactGlow * pop * (0.45 + 0.55 * fresnel));
				}

				${applyOpaqueFarSkyboxGLSL('vWorldPos', 'col')}
				gl_FragColor = vec4(col, 1.0);
				#include <colorspace_fragment>
			}
		`
	});

	const ornCount = assets.ornamentTransforms.length;
	const ornamentInstMesh = new InstancedMesh(assets.ornamentUnitGeom, ornamentMat, ornCount);
	ornamentInstMesh.name = 'ChristmasTreeOrnaments';
	ornamentInstMesh.renderOrder = 3;
	const ornColorArr = new Float32Array(ornCount * 3);
	const ornSeedArr = new Float32Array(ornCount);
	for (let i = 0; i < ornCount; i++) {
		const item = assets.ornamentTransforms[i];
		tmpScale.setScalar(item.scale);
		tmpMat.compose(item.pos, tmpQuat, tmpScale);
		ornamentInstMesh.setMatrixAt(i, tmpMat);
		ornColorArr[i * 3 + 0] = item.color.r;
		ornColorArr[i * 3 + 1] = item.color.g;
		ornColorArr[i * 3 + 2] = item.color.b;
		ornSeedArr[i] = item.seed;
	}
	ornamentInstMesh.instanceMatrix.needsUpdate = true;
	ornamentInstMesh.geometry = assets.ornamentUnitGeom.clone();
	ornamentInstMesh.geometry.setAttribute('aOrnColor', new InstancedBufferAttribute(ornColorArr, 3));
	ornamentInstMesh.geometry.setAttribute('aOrnSeed', new InstancedBufferAttribute(ornSeedArr, 1));
	root.add(ornamentInstMesh);

	// 6. Radiant Rotating 3D Faceted Gold Star Topper + Halo Ring (reaches exact y = 24.0!)
	const starPivot = new Group();
	starPivot.name = 'ChristmasTreeStarPivot';
	starPivot.position.set(0.0, TREE_STAR_CENTER_Y, 0.0);

	const starMat = new ShaderMaterial({
		uniforms: addFarSkyboxUniforms({
			uTime: sharedUniforms.uTime,
			uLedPower: sharedUniforms.uLedPower,
			uImpactGlow: sharedUniforms.uImpactGlow,
			uImpactElapsed: sharedUniforms.uImpactElapsed,
			uTreePhase: sharedUniforms.uTreePhase
		}),
		side: DoubleSide,
		vertexShader: `
			precision highp float;
			attribute float aCoreMask;
			varying vec3 vWorldPos;
			varying vec3 vWorldNormal;
			varying float vCoreMask;
			void main() {
				vCoreMask = aCoreMask;
				vec4 wp = modelMatrix * vec4(position, 1.0);
				vWorldPos = wp.xyz;
				vWorldNormal = normalize(mat3(modelMatrix) * normal);
				gl_Position = projectionMatrix * viewMatrix * wp;
			}
		`,
		fragmentShader: `
			precision highp float;
			uniform float uTime;
			uniform float uLedPower;
			uniform float uImpactGlow;
			uniform float uImpactElapsed;
			uniform float uTreePhase;
			${FAR_SKYBOX_UNIFORMS_GLSL}

			varying vec3 vWorldPos;
			varying vec3 vWorldNormal;
			varying float vCoreMask;

			void main() {
				if (vWorldPos.y < -0.02) discard;

				vec3 n = normalize(vWorldNormal);
				vec3 viewDir = normalize(cameraPosition - vWorldPos);
				float ndotv = clamp(abs(dot(n, viewDir)), 0.0, 1.0);
				vec3 keyDir = normalize(vec3(0.35, 0.85, 0.42));
				float facetLit = 0.55 + 0.45 * max(dot(n, keyDir), 0.0);

				// Warm golden outer facets -> radiant white-gold crystalline core with crisp HDR bloom!
				float pulse = 0.90 + 0.14 * sin(uTime * 3.6 + uTreePhase);
				vec3 goldTip = vec3(2.45, 1.68, 0.28);
				vec3 whiteCore = vec3(3.35, 2.95, 1.55);
				vec3 litStar = mix(goldTip, whiteCore, vCoreMask) * facetLit * pulse;

				// Unlit dark metallic gold ornament when square is powered down (ZERO bloom!)
				vec3 offStar = vec3(0.14, 0.12, 0.09) * (0.45 + 0.55 * facetLit) + vec3(0.06, 0.08, 0.12) * pow(1.0 - ndotv, 2.0);

				// Supernova star flare when a spire strikes the tree!
				float starDelay = smoothstep(0.18, 0.52, uImpactElapsed);
				float flare = uImpactGlow * (1.5 + 3.4 * starDelay * (0.8 + 0.2 * sin(uImpactElapsed * 22.0)));
				vec3 flareCol = mix(vec3(3.2, 2.4, 0.65), vec3(1.5, 2.8, 3.4), 0.25 * sin(uImpactElapsed * 10.0) + 0.25) * flare;

				vec3 col = mix(offStar, litStar, uLedPower) + flareCol;
				${applyOpaqueFarSkyboxGLSL('vWorldPos', 'col')}
				gl_FragColor = vec4(col, 1.0);
				#include <colorspace_fragment>
			}
		`
	});

	const starMesh = new Mesh(assets.starGeom, starMat);
	starMesh.name = 'ChristmasTreeStar';
	starMesh.renderOrder = 4;
	starPivot.add(starMesh);

	const starHaloMat = new ShaderMaterial({
		uniforms: addFarSkyboxUniforms({
			uTime: sharedUniforms.uTime,
			uLedPower: sharedUniforms.uLedPower,
			uImpactGlow: sharedUniforms.uImpactGlow,
			uImpactElapsed: sharedUniforms.uImpactElapsed,
			uTreePhase: sharedUniforms.uTreePhase
		}),
		side: FrontSide,
		vertexShader: `
			precision highp float;
			varying vec3 vWorldPos;
			void main() {
				vec4 wp = modelMatrix * vec4(position, 1.0);
				vWorldPos = wp.xyz;
				gl_Position = projectionMatrix * viewMatrix * wp;
			}
		`,
		fragmentShader: `
			precision highp float;
			uniform float uTime;
			uniform float uLedPower;
			uniform float uImpactGlow;
			uniform float uImpactElapsed;
			uniform float uTreePhase;
			${FAR_SKYBOX_UNIFORMS_GLSL}

			varying vec3 vWorldPos;

			void main() {
				if (vWorldPos.y < -0.02) discard;
				float shimmer = 0.85 + 0.15 * sin(uTime * 4.5 + uTreePhase);
				vec3 litCol = vec3(1.95, 1.50, 0.48) * shimmer;
				vec3 offCol = vec3(0.06, 0.08, 0.12);
				vec3 impactAdd = vec3(1.4, 2.5, 3.2) * (uImpactGlow * 2.0);
				vec3 col = mix(offCol, litCol, uLedPower) + impactAdd;
				${applyOpaqueFarSkyboxGLSL('vWorldPos', 'col')}
				gl_FragColor = vec4(col, 1.0);
				#include <colorspace_fragment>
			}
		`
	});

	const starHaloMesh = new Mesh(assets.starHaloGeom, starHaloMat);
	starHaloMesh.name = 'ChristmasTreeStarHalo';
	starHaloMesh.rotation.x = 0.32;
	starHaloMesh.renderOrder = 4;
	starPivot.add(starHaloMesh);

	const stemMesh = new Mesh(new CylinderGeometry(0.11, 0.18, 1.3, 8), pedestalMat);
	stemMesh.position.set(0, -1.25, 0);
	stemMesh.geometry.setAttribute('color', new Float32BufferAttribute(new Float32Array(stemMesh.geometry.attributes.position.count * 3).fill(0.75), 3));
	stemMesh.geometry.setAttribute('aPedInfo', new Float32BufferAttribute(new Float32Array(stemMesh.geometry.attributes.position.count * 3).map((_, idx) => (idx % 3 === 1 ? 0.75 : 0.2)), 3));
	stemMesh.renderOrder = 3;
	starPivot.add(stemMesh);

	root.add(starPivot);

	const materialsToDispose = [foliageMat, pedestalMat, garlandMat, ledMat, ornamentMat, starMat, starHaloMat];

	return {
		root,
		update(
			uTime: number,
			ledPower: number,
			standbyGlow: number,
			impactGlow: number,
			impactElapsed: number,
			spinPhase: number
		): void {
			sharedUniforms.uTime.value = uTime;
			sharedUniforms.uLedPower.value = ledPower;
			sharedUniforms.uStandbyGlow.value = standbyGlow;
			sharedUniforms.uImpactGlow.value = impactGlow;
			sharedUniforms.uImpactElapsed.value = impactElapsed;

			starPivot.rotation.y = spinPhase * 0.65;
			starHaloMesh.rotation.z = -spinPhase * 1.35;
			const starScale = 1.0 + impactGlow * 0.26;
			starMesh.scale.setScalar(starScale);
		},
		dispose(): void {
			ledInstMesh.geometry.dispose();
			ornamentInstMesh.geometry.dispose();
			stemMesh.geometry.dispose();
			for (let i = 0; i < materialsToDispose.length; i++) {
				materialsToDispose[i].dispose();
			}
		}
	};
}
