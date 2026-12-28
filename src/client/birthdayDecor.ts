/***********************************************************************************
Description: Birthday Easter Egg (?bday=1) — 100% Client-Side Decorations:
- 4 double-sided "HAPPY BIRTHDAY TO YOU!" banners hanging cleanly across
  opposing tall buildings within the same sector (readable, non-mirrored text
  on BOTH faces, realistic cloth catenary sag, wind wave ripple, and anchor cables
  tied into both building facades).
- Floating bunches of sculpted 3D Cat Balloons + Glossy Regular Balloons tied
  with gently swaying ribbons to all 4 roof corners of every short yellow
  (`wide_short`) building across the city (12 buildings x 4 corners = 48 bunches).
- Syncs smoothly with per-sector building collapse (`uDropFrac`) and power-down
  lighting; server simulation service has zero knowledge of these decorations.
***********************************************************************************/

import {
	BufferGeometry,
	CanvasTexture,
	Color,
	DoubleSide,
	Float32BufferAttribute,
	FrontSide,
	Group,
	InstancedBufferAttribute,
	InstancedMesh,
	LinearFilter,
	LinearMipmapLinearFilter,
	MathUtils,
	Matrix4,
	Mesh,
	Quaternion,
	ShaderMaterial,
	SRGBColorSpace,
	Vector3
} from 'three';
import {
	FAR_SKYBOX_UNIFORMS_GLSL,
	addFarSkyboxUniforms,
	applyOpaqueFarSkyboxGLSL
} from './farFog.js';
import {
	type BuildingFootprint,
	SeededRandom,
	getSquareIndexForWorld
} from '../shared/gridDefs.js';

const TRUTHY_BDAY_VALUES = new Set(['', '1', 'true', 'yes', 'on']);
const FALSY_BDAY_VALUES = new Set(['0', 'false', 'no', 'off']);

/**
 * Checks whether the Birthday easter egg is enabled via URL query parameter
 * (`?bday=1`, `?bday=true`, `?bday`). Defaults to false when omitted.
 */
export function isBirthdayEasterEggEnabled(): boolean {
	if (typeof window === 'undefined' || !window.location || typeof window.location.search !== 'string') {
		return false;
	}
	try {
		const params = new URLSearchParams(window.location.search);
		const raw = params.get('bday');
		if (raw === null) return false;
		const normalized = raw.trim().toLowerCase();
		if (FALSY_BDAY_VALUES.has(normalized)) return false;
		return TRUTHY_BDAY_VALUES.has(normalized);
	} catch {
		return false;
	}
}

// Shared GLSL wind-bobbing function used identically by Cat Balloons, Regular Balloons, AND Strings
// so every balloon stays 100% locked to the top end of its tied ribbon string!
const BALLOON_SWAY_GLSL = `
	vec3 computeBalloonSway(float phase, float heightFrac, float time) {
		float amp = pow(clamp(heightFrac, 0.0, 1.0), 1.25);
		float sx = sin(time * 1.35 + phase * 6.28318) * 0.62 + sin(time * 0.68 + phase * 11.3) * 0.24;
		float sz = cos(time * 1.18 + phase * 7.854) * 0.54 + cos(time * 0.62 + phase * 9.1) * 0.22;
		float sy = sin(time * 1.85 + phase * 4.712) * 0.26;
		return vec3(sx * amp, sy * amp, sz * amp);
	}
`;

// --------------------------------------------------------------------------------
// 1. High-Res Festive "HAPPY BIRTHDAY TO YOU!" Canvas Banner Texture
// --------------------------------------------------------------------------------
function createBirthdayBannerTexture(): CanvasTexture {
	const w = 2048;
	const h = 512;
	const canvas = document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext('2d')!;

	// Rich midnight-violet celebratory satin fabric background
	const bgGrad = ctx.createLinearGradient(0, 0, w, h);
	bgGrad.addColorStop(0.0, '#1a0a3c');
	bgGrad.addColorStop(0.5, '#2d0f5c');
	bgGrad.addColorStop(1.0, '#180c42');
	ctx.fillStyle = bgGrad;
	ctx.fillRect(0, 0, w, h);

	// Subtle radial festive glow spotlight behind the lettering
	const spotGrad = ctx.createRadialGradient(w * 0.5, h * 0.52, 40, w * 0.5, h * 0.52, w * 0.44);
	spotGrad.addColorStop(0.0, 'rgba(255, 70, 195, 0.30)');
	spotGrad.addColorStop(0.55, 'rgba(40, 180, 255, 0.14)');
	spotGrad.addColorStop(1.0, 'rgba(15, 6, 36, 0.0)');
	ctx.fillStyle = spotGrad;
	ctx.fillRect(0, 0, w, h);

	// Festive bunting flags draped along top inner edge
	const flagCount = 24;
	const flagColors = ['#ff3b9a', '#ffd23f', '#24e5ff', '#b55cff', '#3dff9e'];
	const flagW = (w - 96) / flagCount;
	for (let i = 0; i < flagCount; i++) {
		const x0 = 48 + i * flagW;
		ctx.fillStyle = flagColors[i % flagColors.length];
		ctx.globalAlpha = 0.88;
		ctx.beginPath();
		ctx.moveTo(x0 + 3, 28);
		ctx.lineTo(x0 + flagW - 3, 28);
		ctx.lineTo(x0 + flagW * 0.5, 66);
		ctx.closePath();
		ctx.fill();
	}
	ctx.globalAlpha = 1.0;

	// Scattered sparkling confetti, tiny stars & celebratory dots around margins
	const rng = new SeededRandom(7772026);
	const confettiCols = ['#ff4db8', '#ffd94a', '#30f0ff', '#ff7ae5', '#68ffaa', '#ffffff'];
	for (let i = 0; i < 110; i++) {
		const cx = rng.range(64, w - 64);
		const cy = rng.range(54, h - 54);
		// Keep center text corridor uncluttered
		if (cx > w * 0.16 && cx < w * 0.84 && cy > h * 0.22 && cy < h * 0.82) continue;
		ctx.save();
		ctx.translate(cx, cy);
		ctx.rotate(rng.range(0, Math.PI * 2));
		ctx.fillStyle = confettiCols[i % confettiCols.length];
		ctx.globalAlpha = rng.range(0.55, 0.95);
		if (i % 3 === 0) {
			// 4-point sparkle star
			const r = rng.range(8, 16);
			ctx.beginPath();
			for (let s = 0; s < 8; s++) {
				const a = (s * Math.PI) / 4;
				const rr = s % 2 === 0 ? r : r * 0.34;
				if (s === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
				else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
			}
			ctx.closePath();
			ctx.fill();
		} else if (i % 3 === 1) {
			ctx.fillRect(-9, -4, 18, 8);
		} else {
			ctx.beginPath();
			ctx.arc(0, 0, rng.range(4, 7), 0, Math.PI * 2);
			ctx.fill();
		}
		ctx.restore();
	}
	ctx.globalAlpha = 1.0;

	// Cute minimal decorative cat silhouette emblems flanking both ends of the banner!
	const drawSideCatBadge = (cx: number, cy: number, r: number, tint: string): void => {
		ctx.save();
		ctx.translate(cx, cy);
		ctx.fillStyle = tint;
		ctx.strokeStyle = '#ffffff';
		ctx.lineWidth = 4;
		// Pointed ears
		ctx.beginPath();
		ctx.moveTo(-r * 0.72, -r * 0.22);
		ctx.lineTo(-r * 0.85, -r * 1.12);
		ctx.lineTo(-r * 0.18, -r * 0.72);
		ctx.closePath();
		ctx.fill();
		ctx.stroke();

		ctx.beginPath();
		ctx.moveTo(r * 0.72, -r * 0.22);
		ctx.lineTo(r * 0.85, -r * 1.12);
		ctx.lineTo(r * 0.18, -r * 0.72);
		ctx.closePath();
		ctx.fill();
		ctx.stroke();

		// Plump oval cat head
		ctx.beginPath();
		ctx.ellipse(0, 0, r * 0.92, r * 0.76, 0, 0, Math.PI * 2);
		ctx.fill();
		ctx.stroke();

		// Cute eyes + nose + smile
		ctx.fillStyle = '#1b0a33';
		ctx.beginPath();
		ctx.arc(-r * 0.32, -r * 0.08, r * 0.11, 0, Math.PI * 2);
		ctx.arc(r * 0.32, -r * 0.08, r * 0.11, 0, Math.PI * 2);
		ctx.fill();
		ctx.fillStyle = '#ffffff';
		ctx.beginPath();
		ctx.arc(-r * 0.35, -r * 0.12, r * 0.04, 0, Math.PI * 2);
		ctx.arc(r * 0.29, -r * 0.12, r * 0.04, 0, Math.PI * 2);
		ctx.fill();
		ctx.fillStyle = '#ff4fa8';
		ctx.beginPath();
		ctx.moveTo(0, r * 0.14);
		ctx.lineTo(-r * 0.10, r * 0.02);
		ctx.lineTo(r * 0.10, r * 0.02);
		ctx.closePath();
		ctx.fill();
		ctx.strokeStyle = '#1b0a33';
		ctx.lineWidth = 3.5;
		ctx.beginPath();
		ctx.arc(-r * 0.12, r * 0.20, r * 0.12, 0.15, Math.PI - 0.15);
		ctx.stroke();
		ctx.beginPath();
		ctx.arc(r * 0.12, r * 0.20, r * 0.12, 0.15, Math.PI - 0.15);
		ctx.stroke();
		ctx.restore();
	};
	drawSideCatBadge(178, h * 0.56, 62, '#ffd6ec');
	drawSideCatBadge(w - 178, h * 0.56, 62, '#ccf6ff');

	// Crisp double festive neon border frame
	ctx.lineWidth = 14;
	ctx.strokeStyle = '#ff38a8';
	ctx.strokeRect(14, 14, w - 28, h - 28);
	ctx.lineWidth = 5;
	ctx.strokeStyle = '#ffd84d';
	ctx.strokeRect(30, 30, w - 60, h - 60);

	// Line 1: "HAPPY BIRTHDAY" in bright festive gold
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.font = '900 108px "Segoe UI", "Trebuchet MS", "Arial Black", sans-serif';
	ctx.lineJoin = 'round';
	ctx.shadowColor = 'rgba(255, 180, 30, 0.90)';
	ctx.shadowBlur = 22;
	ctx.lineWidth = 12;
	ctx.strokeStyle = '#3d0c4f';
	ctx.strokeText('HAPPY BIRTHDAY', w * 0.5, h * 0.34);
	const topTextGrad = ctx.createLinearGradient(0, h * 0.20, 0, h * 0.46);
	topTextGrad.addColorStop(0.0, '#fff7c2');
	topTextGrad.addColorStop(0.5, '#ffd43b');
	topTextGrad.addColorStop(1.0, '#ff8e3c');
	ctx.fillStyle = topTextGrad;
	ctx.fillText('HAPPY BIRTHDAY', w * 0.5, h * 0.34);

	// Line 2: "TO YOU!" bold hero display text
	ctx.font = '900 162px "Segoe UI", "Trebuchet MS", "Arial Black", sans-serif';
	ctx.shadowColor = 'rgba(45, 235, 255, 0.95)';
	ctx.shadowBlur = 28;
	ctx.lineWidth = 16;
	ctx.strokeStyle = '#2a0844';
	ctx.strokeText('TO YOU!', w * 0.5, h * 0.69);
	const nameGrad = ctx.createLinearGradient(0, h * 0.50, 0, h * 0.86);
	nameGrad.addColorStop(0.0, '#ffffff');
	nameGrad.addColorStop(0.45, '#b8faff');
	nameGrad.addColorStop(1.0, '#ff7ce0');
	ctx.fillStyle = nameGrad;
	ctx.fillText('TO YOU!', w * 0.5, h * 0.69);
	ctx.shadowBlur = 0;

	const tex = new CanvasTexture(canvas);
	tex.colorSpace = SRGBColorSpace;
	tex.minFilter = LinearMipmapLinearFilter;
	tex.magFilter = LinearFilter;
	tex.anisotropy = 8;
	tex.needsUpdate = true;
	return tex;
}

/**
 * Builds a true 2-sided subdivided cloth banner mesh (Front + Back faces separated by 0.08m)
 * with un-mirrored UVs on BOTH faces, plus steel mounting cables spanning into both anchor buildings!
 */
interface BannerPlacementSpec {
	squareIndex: number;
	b1Idx: number;
	b2Idx: number;
	axis: 'x' | 'z';
	/** Anchor point inside building 1 wall */
	x1: number;
	z1: number;
	/** Anchor point inside building 2 wall */
	x2: number;
	z2: number;
	/** Top mounting elevation */
	topY: number;
	bannerHeight: number;
	bannerWidth: number;
}

function selectFourSectorBanners(buildings: readonly BuildingFootprint[]): BannerPlacementSpec[] {
	// Prefer the 4 prominent Center Court sectors (12=NE, 13=SE, 14=SW, 15=NW), falling back to outer sectors if needed
	const preferredSectors = [12, 13, 14, 15, 0, 1, 3, 4, 6, 7, 9, 10];
	const result: BannerPlacementSpec[] = [];

	const stylePriority = (style?: string): number => {
		if (style === 'rectangular') return 4;
		if (style === 'tiered') return 3;
		if (style === 'lshape') return 2;
		if (style === 'cylindrical') return 1;
		return 0; // avoid sloped pyramid/cone/dome/short
	};

	for (let si = 0; si < preferredSectors.length && result.length < 4; si++) {
		const sq = preferredSectors[si];
		const list: { idx: number; b: BuildingFootprint }[] = [];
		for (let i = 0; i < buildings.length; i++) {
			const b = buildings[i];
			const bSq =
				typeof b.squareIndex === 'number'
					? b.squareIndex
					: getSquareIndexForWorld((b.minX + b.maxX) * 0.5, (b.minZ + b.maxZ) * 0.5);
			if (bSq === sq && b.height >= 45 && stylePriority(b.style) > 0) {
				list.push({ idx: i, b });
			}
		}

		let bestScore = -1;
		let bestSpec: BannerPlacementSpec | null = null;

		for (let a = 0; a < list.length; a++) {
			for (let c = a + 1; c < list.length; c++) {
				const A = list[a];
				const B = list[c];
				const pScore = stylePriority(A.b.style) + stylePriority(B.b.style);

				// Candidate 1: X-span (banner runs along X, faces +Z and -Z)
				const ovZ = Math.min(A.b.maxZ, B.b.maxZ) - Math.max(A.b.minZ, B.b.minZ);
				const gapX = Math.max(B.b.minX - A.b.maxX, A.b.minX - B.b.maxX);
				if (ovZ >= 20 && gapX >= 25 && gapX <= 65) {
					const left = A.b.maxX < B.b.minX ? A : B;
					const right = left === A ? B : A;
					const midZ = (Math.max(A.b.minZ, B.b.minZ) + Math.min(A.b.maxZ, B.b.maxZ)) * 0.5;
					// Favor pairs closer to the heart of Center Court
					const centerDist = Math.hypot((left.b.maxX + right.b.minX) * 0.5, midZ);
					const score = pScore * 100 - centerDist * 0.25 - Math.abs(gapX - 50);
					if (score > bestScore) {
						bestScore = score;
						bestSpec = {
							squareIndex: sq,
							b1Idx: left.idx,
							b2Idx: right.idx,
							axis: 'x',
							x1: left.b.maxX - 2.0,
							z1: midZ,
							x2: right.b.minX + 2.0,
							z2: midZ,
							topY: 24.0,
							bannerHeight: 8.6,
							bannerWidth: Math.min(40.0, gapX - 6.0)
						};
					}
				}

				// Candidate 2: Z-span (banner runs along Z, faces +X and -X)
				const ovX = Math.min(A.b.maxX, B.b.maxX) - Math.max(A.b.minX, B.b.minX);
				const gapZ = Math.max(B.b.minZ - A.b.maxZ, A.b.minZ - B.b.maxZ);
				if (ovX >= 20 && gapZ >= 25 && gapZ <= 65) {
					const north = A.b.maxZ < B.b.minZ ? A : B;
					const south = north === A ? B : A;
					const midX = (Math.max(A.b.minX, B.b.minX) + Math.min(A.b.maxX, B.b.maxX)) * 0.5;
					const centerDist = Math.hypot(midX, (north.b.maxZ + south.b.minZ) * 0.5);
					const score = pScore * 100 - centerDist * 0.25 - Math.abs(gapZ - 50);
					if (score > bestScore) {
						bestScore = score;
						bestSpec = {
							squareIndex: sq,
							b1Idx: north.idx,
							b2Idx: south.idx,
							axis: 'z',
							x1: midX,
							z1: north.b.maxZ - 2.0,
							x2: midX,
							z2: south.b.minZ + 2.0,
							topY: 24.0,
							bannerHeight: 8.6,
							bannerWidth: Math.min(40.0, gapZ - 6.0)
						};
					}
				}
			}
		}

		if (bestSpec) {
			result.push(bestSpec);
		}
	}

	return result;
}

/**
 * Builds a single banner's double-sided cloth mesh (`aKind = 0`) + steel support cables (`aKind = 1`)
 * in local coordinates centered at the span midpoint (X = along span, Y = vertical, Z = normal).
 */
function buildBannerAndCablesGeometry(spanLen: number, bannerW: number, bannerH: number): BufferGeometry {
	const positions: number[] = [];
	const normals: number[] = [];
	const uvs: number[] = [];
	const kinds: number[] = []; // 0 = cloth banner, 1 = mounting cable/grommet

	const halfW = bannerW * 0.5;
	const halfSpan = spanLen * 0.5;
	const segX = 44;
	const segY = 10;
	const halfThick = 0.06;

	// Natural gentle catenary sag across the cloth span
	const evalSag = (nx: number): number => -1.05 * (1.0 - nx * nx);

	const pushTri = (
		ax: number, ay: number, az: number, au: number, av: number,
		bx: number, by: number, bz: number, bu: number, bv: number,
		cx: number, cy: number, cz: number, cu: number, cv: number,
		nx: number, ny: number, nz: number,
		kind: number
	): void => {
		positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
		normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
		uvs.push(au, av, bu, bv, cu, cv);
		kinds.push(kind, kind, kind);
	};

	// Front face (+Z, facing viewer on +Z side -> left-to-right is x: -halfW -> +halfW, u: 0 -> 1!)
	for (let ix = 0; ix < segX; ix++) {
		const u0 = ix / segX;
		const u1 = (ix + 1) / segX;
		const x0 = (u0 - 0.5) * bannerW;
		const x1 = (u1 - 0.5) * bannerW;
		const sag0 = evalSag(u0 * 2.0 - 1.0);
		const sag1 = evalSag(u1 * 2.0 - 1.0);
		for (let iy = 0; iy < segY; iy++) {
			const v0 = iy / segY; // 0 = bottom, 1 = top
			const v1 = (iy + 1) / segY;
			const y00 = (v0 - 1.0) * bannerH + sag0;
			const y01 = (v1 - 1.0) * bannerH + sag0;
			const y10 = (v0 - 1.0) * bannerH + sag1;
			const y11 = (v1 - 1.0) * bannerH + sag1;
			// Front (+Z) CCW
			pushTri(
				x0, y00, halfThick, u0, v0,
				x1, y10, halfThick, u1, v0,
				x1, y11, halfThick, u1, v1,
				0, 0, 1, 0
			);
			pushTri(
				x0, y00, halfThick, u0, v0,
				x1, y11, halfThick, u1, v1,
				x0, y01, halfThick, u0, v1,
				0, 0, 1, 0
			);
			// Back (-Z, viewed from -Z side -> left-to-right is x: +halfW -> -halfW, so u = 1 - u!)
			const bu0 = 1.0 - u0;
			const bu1 = 1.0 - u1;
			pushTri(
				x1, y10, -halfThick, bu1, v0,
				x0, y00, -halfThick, bu0, v0,
				x0, y01, -halfThick, bu0, v1,
				0, 0, -1, 0
			);
			pushTri(
				x1, y10, -halfThick, bu1, v0,
				x0, y01, -halfThick, bu0, v1,
				x1, y11, -halfThick, bu1, v1,
				0, 0, -1, 0
			);
		}
	}

	// Support cables anchoring both top & bottom banner corners straight into the opposing building walls!
	const addCable = (
		x0: number, y0: number, z0: number,
		x1: number, y1: number, z1: number,
		radius: number,
		uvU0: number, uvU1: number
	): void => {
		const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
		const len = Math.hypot(dx, dy, dz) || 1.0;
		const dirX = dx / len, dirY = dy / len, dirZ = dz / len;
		// Cross with Z to get perpendicular Y-ish vector
		let px = -dirY, py = dirX, pz = 0;
		const plen = Math.hypot(px, py, pz) || 1.0;
		px = (px / plen) * radius;
		py = (py / plen) * radius;
		pz = (pz / plen) * radius;
		// Emit both front & back faces of crossed thin quads so cables stay 100% solid from every angle
		const emitStripBothSides = (ox: number, oy: number, oz: number, nx: number, ny: number, nz: number): void => {
			pushTri(
				x0 - ox, y0 - oy, z0 - oz, uvU0, 0,
				x1 - ox, y1 - oy, z1 - oz, uvU1, 0,
				x1 + ox, y1 + oy, z1 + oz, uvU1, 1,
				nx, ny, nz, 1
			);
			pushTri(
				x0 - ox, y0 - oy, z0 - oz, uvU0, 0,
				x1 + ox, y1 + oy, z1 + oz, uvU1, 1,
				x0 + ox, y0 + oy, z0 + oz, uvU0, 1,
				nx, ny, nz, 1
			);
			pushTri(
				x1 - ox, y1 - oy, z1 - oz, uvU1, 0,
				x0 - ox, y0 - oy, z0 - oz, uvU0, 0,
				x0 + ox, y0 + oy, z0 + oz, uvU0, 1,
				-nx, -ny, -nz, 1
			);
			pushTri(
				x1 - ox, y1 - oy, z1 - oz, uvU1, 0,
				x0 + ox, y0 + oy, z0 + oz, uvU0, 1,
				x1 + ox, y1 + oy, z1 + oz, uvU1, 1,
				-nx, -ny, -nz, 1
			);
		};
		emitStripBothSides(px, py, pz, 0, 0, 1);
		emitStripBothSides(0, 0, radius, 0, 1, 0);
	};

	const cableR = 0.13;
	// Left & right top suspension cables (angled slightly upward into building anchor bolts)
	addCable(-halfSpan, 1.35, 0, -halfW, 0.0, 0, cableR, 0, 0);
	addCable(halfW, 0.0, 0, halfSpan, 1.35, 0, cableR, 1, 1);
	// Left & right lower stabilizer guy cables
	addCable(-halfSpan, -bannerH - 0.85, 0, -halfW, -bannerH, 0, cableR, 0, 0);
	addCable(halfW, -bannerH, 0, halfSpan, -bannerH - 0.85, 0, cableR, 1, 1);
	// Continuous top steel support wire running along the sagged banner hem
	for (let ix = 0; ix < 16; ix++) {
		const u0 = ix / 16;
		const u1 = (ix + 1) / 16;
		const x0 = (u0 - 0.5) * bannerW;
		const x1 = (u1 - 0.5) * bannerW;
		addCable(x0, evalSag(u0 * 2.0 - 1.0) + 0.08, 0, x1, evalSag(u1 * 2.0 - 1.0) + 0.08, 0, 0.11, u0, u1);
	}

	const geom = new BufferGeometry();
	geom.setAttribute('position', new Float32BufferAttribute(positions, 3));
	geom.setAttribute('normal', new Float32BufferAttribute(normals, 3));
	geom.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
	geom.setAttribute('aKind', new Float32BufferAttribute(kinds, 1));
	geom.computeBoundingBox();
	geom.computeBoundingSphere();
	return geom;
}

// --------------------------------------------------------------------------------
// 2. Sculpted 3D Cat Balloon Geometry + Glossy Regular Teardrop Balloon Geometry
// --------------------------------------------------------------------------------
/**
 * Builds a plump 3D inflated Cat-Head Mylar Balloon centered at origin (knot at y = -1.08),
 * with two crisp pointed 3D cat ears perched on the crown (`aPart`: 0 = head/outer ear, 1 = knot).
 */
function buildCatBalloonGeometry(): BufferGeometry {
	const positions: number[] = [];
	const normals: number[] = [];
	const parts: number[] = []; // 0 = head/ears, 1 = bottom knot

	const pushSmoothTri = (
		ax: number, ay: number, az: number, anx: number, any_: number, anz: number,
		bx: number, by: number, bz: number, bnx: number, bny: number, bnz: number,
		cx: number, cy: number, cz: number, cnx: number, cny: number, cnz: number,
		part: number
	): void => {
		positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
		normals.push(anx, any_, anz, bnx, bny, bnz, cnx, cny, cnz);
		parts.push(part, part, part);
	};

	const pushFlatTri = (
		ax: number, ay: number, az: number,
		bx: number, by: number, bz: number,
		cx: number, cy: number, cz: number,
		part: number
	): void => {
		const ux = bx - ax, uy = by - ay, uz = bz - az;
		const vx = cx - ax, vy = cy - ay, vz = cz - az;
		let nx = uy * vz - uz * vy;
		let ny = uz * vx - ux * vz;
		let nz = ux * vy - uy * vx;
		const len = Math.hypot(nx, ny, nz) || 1.0;
		nx /= len; ny /= len; nz /= len;
		pushSmoothTri(ax, ay, az, nx, ny, nz, bx, by, bz, nx, ny, nz, cx, cy, cz, nx, ny, nz, part);
	};

	// 1. Plump wide oval cat head (wider cheeks, slightly pillowy Z depth like a foil/latex cat balloon)
	const rx = 1.20;
	const ry = 0.98;
	const rz = 0.86;
	const latSegs = 16;
	const lonSegs = 24;
	const headPt = (lat: number, lon: number): { x: number; y: number; z: number; nx: number; ny: number; nz: number } => {
		const phi = (lat / latSegs) * Math.PI; // 0 = top pole (+Y), PI = bottom pole (-Y)
		const theta = (lon / lonSegs) * Math.PI * 2;
		const sinP = Math.sin(phi);
		const cosP = Math.cos(phi);
		const cosT = Math.cos(theta);
		const sinT = Math.sin(theta);
		// Slight fuller cute cheeks near lower sides (cosP around -0.2)
		const cheekBoost = 1.0 + 0.06 * Math.exp(-Math.pow((cosP + 0.22) * 2.5, 2.0));
		const x = sinP * cosT * rx * cheekBoost;
		const y = cosP * ry;
		const z = sinP * sinT * rz;
		let nx = x / (rx * rx);
		let ny = y / (ry * ry);
		let nz = z / (rz * rz);
		const nl = Math.hypot(nx, ny, nz) || 1.0;
		return { x, y, z, nx: nx / nl, ny: ny / nl, nz: nz / nl };
	};

	for (let lat = 0; lat < latSegs; lat++) {
		for (let lon = 0; lon < lonSegs; lon++) {
			const p00 = headPt(lat, lon);
			const p01 = headPt(lat, lon + 1);
			const p10 = headPt(lat + 1, lon);
			const p11 = headPt(lat + 1, lon + 1);
			// Outward CCW winding
			if (lat > 0) {
				pushSmoothTri(
					p00.x, p00.y, p00.z, p00.nx, p00.ny, p00.nz,
					p01.x, p01.y, p01.z, p01.nx, p01.ny, p01.nz,
					p11.x, p11.y, p11.z, p11.nx, p11.ny, p11.nz,
					0
				);
			}
			if (lat < latSegs - 1) {
				pushSmoothTri(
					p00.x, p00.y, p00.z, p00.nx, p00.ny, p00.nz,
					p11.x, p11.y, p11.z, p11.nx, p11.ny, p11.nz,
					p10.x, p10.y, p10.z, p10.nx, p10.ny, p10.nz,
					0
				);
			}
		}
	}

	// 2. Two Sculpted 3D Pointed Cat Ears (rounded triangular cones tilted outward at ±30 deg!)
	for (const side of [-1, 1]) {
		const earSegs = 10;
		const rings = 4;
		const baseCx = side * 0.66;
		const baseCy = 0.62;
		const tipX = side * 1.02;
		const tipY = 1.62;
		const ringPts: [number, number, number][][] = [];
		for (let r = 0; r <= rings; r++) {
			const u = r / rings; // 0 = embedded into head, 1 = cute slightly rounded ear tip
			const cx = baseCx + (tipX - baseCx) * u;
			const cy = baseCy + (tipY - baseCy) * u;
			const radX = (1.0 - Math.pow(u, 0.92)) * 0.44 + 0.04;
			const radZ = (1.0 - Math.pow(u, 0.92)) * 0.34 + 0.03;
			const row: [number, number, number][] = [];
			for (let s = 0; s < earSegs; s++) {
				const a = (s / earSegs) * Math.PI * 2;
				// Tilt cross-section along ear direction
				const lx = Math.cos(a) * radX;
				const lz = Math.sin(a) * radZ;
				const tiltY = -side * lx * 0.32;
				row.push([cx + lx, cy + tiltY, lz]);
			}
			ringPts.push(row);
		}
		for (let r = 0; r < rings; r++) {
			for (let s = 0; s < earSegs; s++) {
				const sn = (s + 1) % earSegs;
				const a0 = ringPts[r][s];
				const a1 = ringPts[r][sn];
				const b0 = ringPts[r + 1][s];
				const b1 = ringPts[r + 1][sn];
				// Outward CCW (top ring is b, bottom ring is a)
				pushFlatTri(b0[0], b0[1], b0[2], b1[0], b1[1], b1[2], a1[0], a1[1], a1[2], 0);
				pushFlatTri(b0[0], b0[1], b0[2], a1[0], a1[1], a1[2], a0[0], a0[1], a0[2], 0);
			}
		}
		// Close rounded tip
		const topRing = ringPts[rings];
		for (let s = 0; s < earSegs; s++) {
			const sn = (s + 1) % earSegs;
			pushFlatTri(tipX, tipY + 0.03, 0, topRing[sn][0], topRing[sn][1], topRing[sn][2], topRing[s][0], topRing[s][1], topRing[s][2], 0);
		}
	}

	// 3. Cute tied balloon knot collar at bottom (y = -0.96 -> -1.16)
	const knotSegs = 8;
	for (let s = 0; s < knotSegs; s++) {
		const a0 = (s / knotSegs) * Math.PI * 2;
		const a1 = ((s + 1) / knotSegs) * Math.PI * 2;
		const c0 = Math.cos(a0), s0 = Math.sin(a0);
		const c1 = Math.cos(a1), s1 = Math.sin(a1);
		pushFlatTri(c0 * 0.14, -0.94, s0 * 0.14, c1 * 0.14, -0.94, s1 * 0.14, c1 * 0.24, -1.16, s1 * 0.24, 1);
		pushFlatTri(c0 * 0.14, -0.94, s0 * 0.14, c1 * 0.24, -1.16, s1 * 0.24, c0 * 0.24, -1.16, s0 * 0.24, 1);
	}

	const geom = new BufferGeometry();
	geom.setAttribute('position', new Float32BufferAttribute(positions, 3));
	geom.setAttribute('normal', new Float32BufferAttribute(normals, 3));
	geom.setAttribute('aPart', new Float32BufferAttribute(parts, 1));
	geom.computeBoundingBox();
	geom.computeBoundingSphere();
	return geom;
}

/**
 * Builds a classic realistic teardrop/pear inflated regular latex balloon
 * with smooth dome, tapered lower belly, and tied bottom knot (knot at y = -1.24).
 */
function buildRegularBalloonGeometry(): BufferGeometry {
	const positions: number[] = [];
	const normals: number[] = [];

	// Lathe profile: [radius, y] from top crown down to bottom tied knot
	const profile: [number, number][] = [
		[0.0, 1.12],
		[0.36, 1.06],
		[0.68, 0.90],
		[0.92, 0.62],
		[1.00, 0.26],
		[0.94, -0.14],
		[0.76, -0.54],
		[0.48, -0.86],
		[0.18, -1.08],
		[0.10, -1.14],
		[0.20, -1.28],
		[0.0, -1.28]
	];

	const segs = 20;
	const profNormals: [number, number][] = [];
	for (let i = 0; i < profile.length; i++) {
		const prev = profile[Math.max(0, i - 1)];
		const next = profile[Math.min(profile.length - 1, i + 1)];
		const dr = next[0] - prev[0];
		const dy = next[1] - prev[1];
		// Tangent is (dr, dy) going downward; outward normal is (-dy, dr)
		let nr = -dy;
		let ny = dr;
		const len = Math.hypot(nr, ny) || 1.0;
		profNormals.push([nr / len, ny / len]);
	}

	const pushSmoothTri = (
		ax: number, ay: number, az: number, anx: number, any_: number, anz: number,
		bx: number, by: number, bz: number, bnx: number, bny: number, bnz: number,
		cx: number, cy: number, cz: number, cnx: number, cny: number, cnz: number
	): void => {
		positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
		normals.push(anx, any_, anz, bnx, bny, bnz, cnx, cny, cnz);
	};

	for (let r = 0; r < profile.length - 1; r++) {
		const [r0, y0] = profile[r];
		const [r1, y1] = profile[r + 1];
		const [nr0, ny0] = profNormals[r];
		const [nr1, ny1] = profNormals[r + 1];
		for (let s = 0; s < segs; s++) {
			const a0 = (s / segs) * Math.PI * 2;
			const a1 = ((s + 1) / segs) * Math.PI * 2;
			const c0 = Math.cos(a0), s0 = Math.sin(a0);
			const c1 = Math.cos(a1), s1 = Math.sin(a1);
			if (r0 > 0.0001) {
				pushSmoothTri(
					c0 * r0, y0, s0 * r0, c0 * nr0, ny0, s0 * nr0,
					c1 * r0, y0, s1 * r0, c1 * nr0, ny0, s1 * nr0,
					c1 * r1, y1, s1 * r1, c1 * nr1, ny1, s1 * nr1
				);
			}
			if (r1 > 0.0001) {
				pushSmoothTri(
					c0 * r0, y0, s0 * r0, c0 * nr0, ny0, s0 * nr0,
					c1 * r1, y1, s1 * r1, c1 * nr1, ny1, s1 * nr1,
					c0 * r1, y1, s0 * r1, c0 * nr1, ny1, s0 * nr1
				);
			}
		}
	}

	const geom = new BufferGeometry();
	geom.setAttribute('position', new Float32BufferAttribute(positions, 3));
	geom.setAttribute('normal', new Float32BufferAttribute(normals, 3));
	geom.computeBoundingBox();
	geom.computeBoundingSphere();
	return geom;
}

// --------------------------------------------------------------------------------
// 3. Complete Birthday Decorations System (4 Sector Banners + 48 Corner Balloon Bunches)
// --------------------------------------------------------------------------------
interface ShortYellowBuildingRef {
	buildingIdx: number;
	squareIndex: number;
	height: number;
	stagger: number;
}

interface BannerEntry {
	spec: BannerPlacementSpec;
	mesh: Mesh;
	material: ShaderMaterial;
	fade: number;
}

export interface BirthdayDecorationsSystem {
	group: Group;
	bannerCount: number;
	shortYellowCount: number;
	catBalloonCount: number;
	regularBalloonCount: number;
	update(
		uTime: number,
		regionDropFrac: Float32Array,
		regionPowerDown: Float32Array,
		dt: number
	): void;
	dispose(): void;
}

export function createBirthdayDecorations(
	buildings: readonly BuildingFootprint[]
): BirthdayDecorationsSystem {
	const group = new Group();
	group.name = 'BirthdayEasterEggGroup';

	const uTimeUniform = { value: 0.0 };

	// =========================================================================
	// PART A: 4 Double-Sided "HAPPY BIRTHDAY TO YOU!" Banners Across 4 Sectors
	// =========================================================================
	const bannerSpecs = selectFourSectorBanners(buildings);
	const bannerTex = createBirthdayBannerTexture();
	const bannerEntries: BannerEntry[] = [];
	const bannerGeomsToDispose: BufferGeometry[] = [];

	for (let i = 0; i < bannerSpecs.length; i++) {
		const spec = bannerSpecs[i];
		const spanLen = Math.hypot(spec.x2 - spec.x1, spec.z2 - spec.z1);
		const geom = buildBannerAndCablesGeometry(spanLen, spec.bannerWidth, spec.bannerHeight);
		bannerGeomsToDispose.push(geom);

		const mat = new ShaderMaterial({
			uniforms: addFarSkyboxUniforms({
				uTime: uTimeUniform,
				uMap: { value: bannerTex },
				uFade: { value: 1.0 },
				uPowerDown: { value: 0.0 },
				uPhase: { value: i * 1.45 }
			}),
			side: FrontSide,
			transparent: true,
			depthWrite: true,
			vertexShader: `
				precision highp float;
				uniform float uTime;
				uniform float uPhase;
				attribute float aKind;
				varying vec2 vUv;
				varying vec3 vWorldPos;
				varying vec3 vWorldNormal;
				varying float vKind;
				varying float vRipple;

				void main() {
					vUv = uv;
					vKind = aKind;
					vec3 pos = position;

					// Smooth wind wave across banner cloth (pinned at left/right mounting edges u=0 and u=1!)
					float edgePin = sin(clamp(uv.x, 0.0, 1.0) * 3.14159265);
					float bottomFree = 1.0 - uv.y * 0.45;
					float wave = sin(uv.x * 8.5 - uTime * 2.4 + uPhase) * 0.42
					           + sin(uv.x * 15.0 + uTime * 3.8 + uPhase * 1.7) * 0.14;
					float clothDisp = (aKind < 0.5) ? (wave * edgePin * bottomFree) : 0.0;
					pos.z += clothDisp;
					vRipple = wave * edgePin;

					vec4 wp = modelMatrix * vec4(pos, 1.0);
					vWorldPos = wp.xyz;
					vWorldNormal = normalize(mat3(modelMatrix) * normal);
					gl_Position = projectionMatrix * viewMatrix * wp;
				}
			`,
			fragmentShader: `
				precision highp float;
				uniform sampler2D uMap;
				uniform float uFade;
				uniform float uPowerDown;
				uniform float uTime;
				${FAR_SKYBOX_UNIFORMS_GLSL}

				varying vec2 vUv;
				varying vec3 vWorldPos;
				varying vec3 vWorldNormal;
				varying float vKind;
				varying float vRipple;

				void main() {
					if (vWorldPos.y < -0.02 || uFade <= 0.01) discard;
					float lightOn = 1.0 - clamp(uPowerDown, 0.0, 1.0);

					vec3 col;
					if (vKind > 0.5) {
						// Tensioned metallic suspension cables
						vec3 n = normalize(vWorldNormal);
						float lit = 0.5 + 0.5 * abs(dot(n, normalize(vec3(0.4, 0.8, 0.4))));
						col = mix(vec3(0.14, 0.18, 0.26), vec3(0.58, 0.68, 0.82), lightOn) * lit;
					} else {
						vec3 texCol = texture2D(uMap, vUv).rgb;
						// Subtle cloth fold shading from wind ripple
						float foldShade = 0.90 + 0.12 * vRipple;
						// Selective crisp HDR boost ONLY on bright lettering & gold/pink festive border so text pops cleanly!
						float luma = dot(texCol, vec3(0.299, 0.587, 0.114));
						float textGlow = smoothstep(0.32, 0.78, luma);
						float pulse = 0.95 + 0.07 * sin(uTime * 2.8 + vUv.x * 6.283);
						vec3 litBanner = texCol * foldShade * (0.76 + textGlow * 0.72 * pulse);
						vec3 dimBanner = texCol * foldShade * 0.24;
						col = mix(dimBanner, litBanner, 0.22 + 0.78 * lightOn);
					}

					${applyOpaqueFarSkyboxGLSL('vWorldPos', 'col')}
					gl_FragColor = vec4(col, uFade);
					#include <colorspace_fragment>
				}
			`
		});

		const mesh = new Mesh(geom, mat);
		mesh.name = `BirthdayBanner_Sq${spec.squareIndex}`;
		mesh.position.set((spec.x1 + spec.x2) * 0.5, spec.topY, (spec.z1 + spec.z2) * 0.5);
		if (spec.axis === 'z') {
			mesh.rotation.y = Math.PI * 0.5;
		}
		mesh.renderOrder = 4;
		mesh.frustumCulled = false;
		group.add(mesh);

		bannerEntries.push({ spec, mesh, material: mat, fade: 1.0 });
	}

	// =========================================================================
	// PART B: Cat Balloons + Regular Balloons Tied to All 4 Corners of Every Short Yellow Building
	// =========================================================================
	const shortYellowRefs: ShortYellowBuildingRef[] = [];
	for (let i = 0; i < buildings.length; i++) {
		const b = buildings[i];
		if (b.style !== 'wide_short') continue;
		const sq =
			typeof b.squareIndex === 'number'
				? b.squareIndex
				: getSquareIndexForWorld((b.minX + b.maxX) * 0.5, (b.minZ + b.maxZ) * 0.5);
		// Exact match to cityArchitecture.ts per-building collapse stagger formula!
		const seed = Math.floor((i * 17 + (b.slot ?? i) * 5) % 97);
		const stagger = (((seed * 0.1731) % 1) + 1) % 1 * 0.22;
		shortYellowRefs.push({
			buildingIdx: i,
			squareIndex: sq,
			height: b.height,
			stagger
		});
	}

	const MAX_SY_BLDGS = 16;
	const bldgDropYUniform = { value: new Float32Array(MAX_SY_BLDGS) };
	const bldgPowerDownUniform = { value: new Float32Array(MAX_SY_BLDGS) };

	interface BalloonPlacement {
		syIdx: number;
		anchorX: number;
		anchorY: number;
		anchorZ: number;
		offsetX: number;
		offsetY: number; // height above roof to balloon center
		offsetZ: number;
		knotDeltaY: number; // local offset from balloon center down to its bottom knot
		scale: number;
		yaw: number;
		color: Color;
		swayPhase: number;
		isCat: boolean;
	}

	const catPlacements: BalloonPlacement[] = [];
	const regPlacements: BalloonPlacement[] = [];

	const catColors = [
		new Color(0xf6f0f8), // Creamy pearl white kitty
		new Color(0xff92c8), // Sakura pastel pink kitty
		new Color(0xffcf56), // Sunny golden kitty
		new Color(0x6ae8ff), // Glacier sky-cyan kitty
		new Color(0xd69cff)  // Soft lavender kitty
	];
	const regColors = [
		new Color(0xff2486), // Hot birthday pink
		new Color(0x00d8ff), // Electric sky cyan
		new Color(0xffd028), // Sunny festive gold
		new Color(0x9b48ff), // Vivid party violet
		new Color(0x18e078), // Mint emerald
		new Color(0xff4242)  // Festive coral red
	];

	const rng = new SeededRandom(9912026);
	for (let sy = 0; sy < shortYellowRefs.length && sy < MAX_SY_BLDGS; sy++) {
		const ref = shortYellowRefs[sy];
		const b = buildings[ref.buildingIdx];
		const W = b.maxX - b.minX;
		const D = b.maxZ - b.minZ;
		const longX = W >= D;
		const ovX = longX ? 0.6 : 0.85;
		const ovZ = longX ? 0.85 : 0.6;
		const roofY = b.height;
		// Tie each bunch cleanly near the 4 physical overhanging roof corners!
		const inset = 1.45;
		const corners: [number, number][] = [
			[b.minX - ovX + inset, b.minZ - ovZ + inset],
			[b.maxX + ovX - inset, b.minZ - ovZ + inset],
			[b.minX - ovX + inset, b.maxZ + ovZ - inset],
			[b.maxX + ovX - inset, b.maxZ + ovZ - inset]
		];

		for (let c = 0; c < 4; c++) {
			const [ax, az] = corners[c];
			// Outward diagonal vector from building center so cat faces look proudly outward toward the street!
			const outAngle = Math.atan2(az - (b.minZ + b.maxZ) * 0.5, ax - (b.minX + b.maxX) * 0.5);

			// 2 Adorable Sculpted Cat Balloons floating prominently at the crown of every corner bunch!
			const catConfigs = [
				{ angOff: -0.45, rad: 1.65, h: 12.6, sc: 1.18 },
				{ angOff: 0.72, rad: 1.85, h: 10.2, sc: 1.08 }
			];
			for (let k = 0; k < catConfigs.length; k++) {
				const cfg = catConfigs[k];
				const a = outAngle + cfg.angOff + rng.range(-0.18, 0.18);
				const r = cfg.rad + rng.range(-0.2, 0.25);
				const sc = cfg.sc * rng.range(0.95, 1.08);
				catPlacements.push({
					syIdx: sy,
					anchorX: ax,
					anchorY: roofY,
					anchorZ: az,
					offsetX: Math.cos(a) * r,
					offsetY: cfg.h + rng.range(-0.5, 0.7),
					offsetZ: Math.sin(a) * r,
					knotDeltaY: -1.14 * sc,
					scale: sc,
					yaw: Math.atan2(Math.cos(a), Math.sin(a)) + rng.range(-0.4, 0.4),
					color: catColors[(sy * 4 + c * 2 + k) % catColors.length].clone(),
					swayPhase: rng.next(),
					isCat: true
				});
			}

			// 5 Glossy Festive Regular Balloons clustered at staggered heights around the corner bunch!
			const regConfigs = [
				{ angOff: 0.12, rad: 1.25, h: 14.2, sc: 0.96 },
				{ angOff: -1.35, rad: 1.75, h: 11.4, sc: 0.92 },
				{ angOff: 1.75, rad: 1.80, h: 9.2, sc: 0.94 },
				{ angOff: -2.45, rad: 1.55, h: 8.1, sc: 0.88 },
				{ angOff: 2.85, rad: 1.40, h: 10.6, sc: 0.90 }
			];
			for (let k = 0; k < regConfigs.length; k++) {
				const cfg = regConfigs[k];
				const a = outAngle + cfg.angOff + rng.range(-0.20, 0.20);
				const r = cfg.rad + rng.range(-0.22, 0.28);
				const sc = cfg.sc * rng.range(0.94, 1.08);
				regPlacements.push({
					syIdx: sy,
					anchorX: ax,
					anchorY: roofY,
					anchorZ: az,
					offsetX: Math.cos(a) * r,
					offsetY: cfg.h + rng.range(-0.5, 0.6),
					offsetZ: Math.sin(a) * r,
					knotDeltaY: -1.26 * sc,
					scale: sc,
					yaw: rng.range(0, Math.PI * 2),
					color: regColors[(sy * 5 + c * 3 + k) % regColors.length].clone(),
					swayPhase: rng.next(),
					isCat: false
				});
			}
		}
	}

	// --- B1. Instanced Sculpted 3D Cat Balloons (1 Draw Call for all 96 Cat Balloons!) ---
	const catGeom = buildCatBalloonGeometry();
	const catMat = new ShaderMaterial({
		uniforms: addFarSkyboxUniforms({
			uTime: uTimeUniform,
			uBldgDropY: bldgDropYUniform,
			uBldgPowerDown: bldgPowerDownUniform
		}),
		side: FrontSide,
		vertexShader: `
			precision highp float;
			uniform float uTime;
			uniform float uBldgDropY[${MAX_SY_BLDGS}];
			uniform float uBldgPowerDown[${MAX_SY_BLDGS}];

			attribute float aPart;
			attribute vec3 aColor;
			attribute vec2 aBldgSway; // x = syIdx, y = swayPhase

			varying vec3 vWorldPos;
			varying vec3 vWorldNormal;
			varying vec3 vLocalPos;
			varying vec3 vColor;
			varying float vPart;
			varying float vPowerDown;

			${BALLOON_SWAY_GLSL}

			void main() {
				vLocalPos = position;
				vColor = aColor;
				vPart = aPart;

				int bIdx = int(aBldgSway.x + 0.5);
				float dropY = 0.0;
				float pDown = 0.0;
				for (int k = 0; k < ${MAX_SY_BLDGS}; k++) {
					if (k == bIdx) {
						dropY = uBldgDropY[k];
						pDown = uBldgPowerDown[k];
					}
				}
				vPowerDown = pDown;

				vec3 sway = computeBalloonSway(aBldgSway.y, 1.0, uTime);
				vec4 instPos = instanceMatrix * vec4(position, 1.0);
				instPos.xyz += sway;
				instPos.y -= dropY;

				vec4 wp = modelMatrix * instPos;
				vWorldPos = wp.xyz;
				vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
				gl_Position = projectionMatrix * viewMatrix * wp;
			}
		`,
		fragmentShader: `
			precision highp float;
			${FAR_SKYBOX_UNIFORMS_GLSL}

			varying vec3 vWorldPos;
			varying vec3 vWorldNormal;
			varying vec3 vLocalPos;
			varying vec3 vColor;
			varying float vPart;
			varying float vPowerDown;

			float sdSegment2D(vec2 p, vec2 a, vec2 b) {
				vec2 pa = p - a, ba = b - a;
				float h = clamp(dot(pa, ba) / max(dot(ba, ba), 0.0001), 0.0, 1.0);
				return length(pa - ba * h);
			}

			void main() {
				if (vWorldPos.y < -0.02) discard;

				vec3 n = normalize(vWorldNormal);
				vec3 viewDir = normalize(cameraPosition - vWorldPos);
				float ndotv = clamp(abs(dot(n, viewDir)), 0.0, 1.0);
				float fresnel = pow(1.0 - ndotv, 2.3);

				vec3 keyDir = normalize(vec3(0.42, 0.80, 0.44));
				float keyLit = max(dot(n, keyDir), 0.0);
				float fillLit = max(dot(n, vec3(-0.55, 0.30, -0.50)), 0.0);
				vec3 halfDir = normalize(keyDir + viewDir);
				float spec = pow(max(dot(n, halfDir), 0.0), 56.0);

				vec3 baseCol = vColor;
				// 1. Soft rosy pink inner ear triangle on BOTH front (+Z) and back (-Z) of the 3D ears
				if (vPart < 0.5 && abs(vLocalPos.z) > 0.05 && vLocalPos.y > 0.76) {
					float axEar = abs(vLocalPos.x);
					if (axEar > 0.54 && axEar < 1.04) {
						float earU = (vLocalPos.y - 0.78) / 0.68;
						float earCenter = 0.70 + earU * 0.25;
						float earHalfW = (1.0 - earU) * 0.20;
						if (abs(axEar - earCenter) < earHalfW && earU > 0.0 && earU < 0.88) {
							baseCol = mix(baseCol, vec3(1.0, 0.44, 0.72), 0.88);
						}
					}
				}
				// Paint adorable crisp cat face on BOTH front (+Z) and back (-Z) of every cat balloon!
				if (abs(vLocalPos.z) > 0.30 && vPart < 0.5) {
					vec2 p = vec2(vLocalPos.x, vLocalPos.y);
					float ax = abs(p.x);

					// 2. Soft rosy cheek blush ovals
					float blushD = length(vec2((ax - 0.66) * 0.85, (p.y + 0.14) * 1.45));
					float blushMask = smoothstep(0.24, 0.06, blushD);
					baseCol = mix(baseCol, vec3(1.0, 0.42, 0.68), blushMask * 0.55);

					// 3. Cute big glossy dark eyes + crisp white sparkle catchlights
					vec2 eyeCenter = vec2(0.42, 0.14);
					float eyeD = length(vec2((ax - eyeCenter.x) * 1.05, (p.y - eyeCenter.y) * 0.90));
					float eyeMask = smoothstep(0.175, 0.145, eyeD);
					baseCol = mix(baseCol, vec3(0.05, 0.03, 0.08), eyeMask);
					// Catchlight dot inside each eye
					float glintD = length(vec2(ax - (eyeCenter.x - 0.045), p.y - (eyeCenter.y + 0.055)));
					float glintMask = smoothstep(0.055, 0.035, glintD);
					baseCol = mix(baseCol, vec3(1.0, 1.0, 1.0), glintMask);

					// 4. Cute little pink heart/triangle kitty nose
					vec2 np = vec2(ax, p.y + 0.05);
					float noseD = max(abs(np.x) * 1.4 + np.y * 0.85, -np.y * 1.4) - 0.10;
					float noseMask = smoothstep(0.015, -0.01, noseD) * step(-0.11, np.y) * step(np.y, 0.09);
					baseCol = mix(baseCol, vec3(1.0, 0.30, 0.60), noseMask);

					// 5. Adorable ":3" cat mouth arcs
					vec2 mp = vec2(ax - 0.14, p.y + 0.19);
					float mouthRing = abs(length(mp) - 0.14);
					float mouthMask = smoothstep(0.036, 0.018, mouthRing) * step(mp.y, 0.02);
					baseCol = mix(baseCol, vec3(0.10, 0.04, 0.14), mouthMask);

					// 6. 3 Crisp whiskers on each cheek
					vec2 wp2 = vec2(ax, p.y);
					float w1 = sdSegment2D(wp2, vec2(0.56, -0.02), vec2(1.02, 0.07));
					float w2 = sdSegment2D(wp2, vec2(0.58, -0.11), vec2(1.06, -0.11));
					float w3 = sdSegment2D(wp2, vec2(0.56, -0.20), vec2(1.00, -0.29));
					float whiskerMask = smoothstep(0.032, 0.014, min(w1, min(w2, w3)));
					baseCol = mix(baseCol, vec3(0.10, 0.05, 0.15), whiskerMask);
				}

				float lightOn = 1.0 - clamp(vPowerDown, 0.0, 1.0);
				// Glossy metallic-satin foil balloon finish (below bloom blowout, with crisp chrome shine!)
				vec3 litCol = baseCol * (0.42 + 0.50 * keyLit + 0.16 * fillLit)
				            + vec3(0.95, 0.96, 1.0) * (spec * 0.85)
				            + mix(baseCol, vec3(0.85, 0.92, 1.0), 0.5) * (fresnel * 0.42);
				vec3 dimCol = baseCol * (0.16 + 0.22 * keyLit) + vec3(0.25, 0.32, 0.45) * (spec * 0.25);
				vec3 col = mix(dimCol, litCol, 0.22 + 0.78 * lightOn);

				${applyOpaqueFarSkyboxGLSL('vWorldPos', 'col')}
				gl_FragColor = vec4(col, 1.0);
				#include <colorspace_fragment>
			}
		`
	});

	const catCount = catPlacements.length;
	const catInstMesh = new InstancedMesh(catGeom, catMat, Math.max(1, catCount));
	catInstMesh.name = 'BirthdayCatBalloons';
	catInstMesh.renderOrder = 4;
	catInstMesh.frustumCulled = false;
	const catColorsArr = new Float32Array(Math.max(1, catCount) * 3);
	const catBldgSwayArr = new Float32Array(Math.max(1, catCount) * 2);
	const tmpMat = new Matrix4();
	const tmpPos = new Vector3();
	const tmpQuat = new Quaternion();
	const tmpScale = new Vector3();
	const yAxis = new Vector3(0, 1, 0);

	for (let i = 0; i < catCount; i++) {
		const p = catPlacements[i];
		tmpPos.set(p.anchorX + p.offsetX, p.anchorY + p.offsetY, p.anchorZ + p.offsetZ);
		tmpQuat.setFromAxisAngle(yAxis, p.yaw);
		tmpScale.setScalar(p.scale);
		tmpMat.compose(tmpPos, tmpQuat, tmpScale);
		catInstMesh.setMatrixAt(i, tmpMat);
		catColorsArr[i * 3 + 0] = p.color.r;
		catColorsArr[i * 3 + 1] = p.color.g;
		catColorsArr[i * 3 + 2] = p.color.b;
		catBldgSwayArr[i * 2 + 0] = p.syIdx;
		catBldgSwayArr[i * 2 + 1] = p.swayPhase;
	}
	catInstMesh.instanceMatrix.needsUpdate = true;
	catInstMesh.count = catCount;
	catGeom.setAttribute('aColor', new InstancedBufferAttribute(catColorsArr, 3));
	catGeom.setAttribute('aBldgSway', new InstancedBufferAttribute(catBldgSwayArr, 2));
	if (catCount > 0) group.add(catInstMesh);

	// --- B2. Instanced Glossy Regular Balloons (1 Draw Call for all 240 Regular Balloons!) ---
	const regGeom = buildRegularBalloonGeometry();
	const regMat = new ShaderMaterial({
		uniforms: addFarSkyboxUniforms({
			uTime: uTimeUniform,
			uBldgDropY: bldgDropYUniform,
			uBldgPowerDown: bldgPowerDownUniform
		}),
		side: FrontSide,
		vertexShader: `
			precision highp float;
			uniform float uTime;
			uniform float uBldgDropY[${MAX_SY_BLDGS}];
			uniform float uBldgPowerDown[${MAX_SY_BLDGS}];

			attribute vec3 aColor;
			attribute vec2 aBldgSway; // x = syIdx, y = swayPhase

			varying vec3 vWorldPos;
			varying vec3 vWorldNormal;
			varying vec3 vColor;
			varying float vPowerDown;

			${BALLOON_SWAY_GLSL}

			void main() {
				vColor = aColor;
				int bIdx = int(aBldgSway.x + 0.5);
				float dropY = 0.0;
				float pDown = 0.0;
				for (int k = 0; k < ${MAX_SY_BLDGS}; k++) {
					if (k == bIdx) {
						dropY = uBldgDropY[k];
						pDown = uBldgPowerDown[k];
					}
				}
				vPowerDown = pDown;

				vec3 sway = computeBalloonSway(aBldgSway.y, 1.0, uTime);
				vec4 instPos = instanceMatrix * vec4(position, 1.0);
				instPos.xyz += sway;
				instPos.y -= dropY;

				vec4 wp = modelMatrix * instPos;
				vWorldPos = wp.xyz;
				vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
				gl_Position = projectionMatrix * viewMatrix * wp;
			}
		`,
		fragmentShader: `
			precision highp float;
			${FAR_SKYBOX_UNIFORMS_GLSL}

			varying vec3 vWorldPos;
			varying vec3 vWorldNormal;
			varying vec3 vColor;
			varying float vPowerDown;

			void main() {
				if (vWorldPos.y < -0.02) discard;

				vec3 n = normalize(vWorldNormal);
				vec3 viewDir = normalize(cameraPosition - vWorldPos);
				float ndotv = clamp(abs(dot(n, viewDir)), 0.0, 1.0);
				float fresnel = pow(1.0 - ndotv, 2.2);

				vec3 keyDir = normalize(vec3(0.42, 0.80, 0.44));
				float keyLit = max(dot(n, keyDir), 0.0);
				float fillLit = max(dot(n, vec3(-0.55, 0.30, -0.50)), 0.0);
				vec3 halfDir = normalize(keyDir + viewDir);
				float spec = pow(max(dot(n, halfDir), 0.0), 64.0);

				float lightOn = 1.0 - clamp(vPowerDown, 0.0, 1.0);
				vec3 litCol = vColor * (0.36 + 0.54 * keyLit + 0.16 * fillLit)
				            + vec3(1.0, 0.98, 0.96) * (spec * 1.15)
				            + mix(vColor, vec3(0.9, 0.95, 1.0), 0.45) * (fresnel * 0.48);
				vec3 dimCol = vColor * (0.14 + 0.20 * keyLit) + vec3(0.24, 0.30, 0.42) * (spec * 0.25);
				vec3 col = mix(dimCol, litCol, 0.22 + 0.78 * lightOn);

				${applyOpaqueFarSkyboxGLSL('vWorldPos', 'col')}
				gl_FragColor = vec4(col, 1.0);
				#include <colorspace_fragment>
			}
		`
	});

	const regCount = regPlacements.length;
	const regInstMesh = new InstancedMesh(regGeom, regMat, Math.max(1, regCount));
	regInstMesh.name = 'BirthdayRegularBalloons';
	regInstMesh.renderOrder = 4;
	regInstMesh.frustumCulled = false;
	const regColorsArr = new Float32Array(Math.max(1, regCount) * 3);
	const regBldgSwayArr = new Float32Array(Math.max(1, regCount) * 2);

	for (let i = 0; i < regCount; i++) {
		const p = regPlacements[i];
		tmpPos.set(p.anchorX + p.offsetX, p.anchorY + p.offsetY, p.anchorZ + p.offsetZ);
		tmpQuat.setFromAxisAngle(yAxis, p.yaw);
		tmpScale.setScalar(p.scale);
		tmpMat.compose(tmpPos, tmpQuat, tmpScale);
		regInstMesh.setMatrixAt(i, tmpMat);
		regColorsArr[i * 3 + 0] = p.color.r;
		regColorsArr[i * 3 + 1] = p.color.g;
		regColorsArr[i * 3 + 2] = p.color.b;
		regBldgSwayArr[i * 2 + 0] = p.syIdx;
		regBldgSwayArr[i * 2 + 1] = p.swayPhase;
	}
	regInstMesh.instanceMatrix.needsUpdate = true;
	regInstMesh.count = regCount;
	regGeom.setAttribute('aColor', new InstancedBufferAttribute(regColorsArr, 3));
	regGeom.setAttribute('aBldgSway', new InstancedBufferAttribute(regBldgSwayArr, 2));
	if (regCount > 0) group.add(regInstMesh);

	// --- B3. Batched 3D Tied Balloon Strings (1 Draw Call for all 336 Swaying Ribbons + Roof Weights!) ---
	const allBalloons = [...catPlacements, ...regPlacements];
	const strPositions: number[] = [];
	const strMeta: number[] = []; // x = syIdx, y = swayPhase, z = heightFrac (0 at roof tie -> 1 at balloon knot)
	const strSegs = 8;
	const ribbonHalfW = 0.048;

	const pushStrQuad = (
		ax: number, ay: number, az: number, at: number,
		bx: number, by: number, bz: number, bt: number,
		ox: number, oz: number,
		syIdx: number, swayPhase: number
	): void => {
		strPositions.push(
			ax - ox, ay, az - oz,
			bx - ox, by, bz - oz,
			bx + ox, by, bz + oz,
			ax - ox, ay, az - oz,
			bx + ox, by, bz + oz,
			ax + ox, ay, az + oz
		);
		strMeta.push(
			syIdx, swayPhase, at,
			syIdx, swayPhase, bt,
			syIdx, swayPhase, bt,
			syIdx, swayPhase, at,
			syIdx, swayPhase, bt,
			syIdx, swayPhase, at
		);
	};

	for (let i = 0; i < allBalloons.length; i++) {
		const p = allBalloons[i];
		const topX = p.anchorX + p.offsetX;
		const topY = p.anchorY + p.offsetY + p.knotDeltaY;
		const topZ = p.anchorZ + p.offsetZ;

		for (let s = 0; s < strSegs; s++) {
			const t0 = s / strSegs;
			const t1 = (s + 1) / strSegs;
			// Gentle natural outward bow near the middle of each helium string
			const curve0 = Math.sin(t0 * Math.PI) * 0.16;
			const curve1 = Math.sin(t1 * Math.PI) * 0.16;
			const x0 = p.anchorX + p.offsetX * (t0 + curve0 * 0.35);
			const y0 = p.anchorY + (topY - p.anchorY) * t0;
			const z0 = p.anchorZ + p.offsetZ * (t0 + curve0 * 0.35);
			const x1 = p.anchorX + p.offsetX * (t1 + curve1 * 0.35);
			const y1 = p.anchorY + (topY - p.anchorY) * t1;
			const z1 = p.anchorZ + p.offsetZ * (t1 + curve1 * 0.35);
			// Crossed vertical ribbons so strings are crisp & visible from every azimuth
			pushStrQuad(x0, y0, z0, t0, x1, y1, z1, t1, ribbonHalfW, 0, p.syIdx, p.swayPhase);
			pushStrQuad(x0, y0, z0, t0, x1, y1, z1, t1, 0, ribbonHalfW, p.syIdx, p.swayPhase);
		}
	}

	const stringsGeom = new BufferGeometry();
	stringsGeom.setAttribute('position', new Float32BufferAttribute(strPositions, 3));
	stringsGeom.setAttribute('aStrMeta', new Float32BufferAttribute(strMeta, 3));
	stringsGeom.computeBoundingBox();
	stringsGeom.computeBoundingSphere();

	const stringsMat = new ShaderMaterial({
		uniforms: addFarSkyboxUniforms({
			uTime: uTimeUniform,
			uBldgDropY: bldgDropYUniform,
			uBldgPowerDown: bldgPowerDownUniform
		}),
		side: DoubleSide,
		vertexShader: `
			precision highp float;
			uniform float uTime;
			uniform float uBldgDropY[${MAX_SY_BLDGS}];
			uniform float uBldgPowerDown[${MAX_SY_BLDGS}];
			attribute vec3 aStrMeta;
			varying vec3 vWorldPos;
			varying float vPowerDown;

			${BALLOON_SWAY_GLSL}

			void main() {
				int bIdx = int(aStrMeta.x + 0.5);
				float dropY = 0.0;
				float pDown = 0.0;
				for (int k = 0; k < ${MAX_SY_BLDGS}; k++) {
					if (k == bIdx) {
						dropY = uBldgDropY[k];
						pDown = uBldgPowerDown[k];
					}
				}
				vPowerDown = pDown;

				vec3 pos = position + computeBalloonSway(aStrMeta.y, aStrMeta.z, uTime);
				pos.y -= dropY;
				vec4 wp = modelMatrix * vec4(pos, 1.0);
				vWorldPos = wp.xyz;
				gl_Position = projectionMatrix * viewMatrix * wp;
			}
		`,
		fragmentShader: `
			precision highp float;
			${FAR_SKYBOX_UNIFORMS_GLSL}
			varying vec3 vWorldPos;
			varying float vPowerDown;

			void main() {
				if (vWorldPos.y < -0.02) discard;
				float lightOn = 1.0 - clamp(vPowerDown, 0.0, 1.0);
				vec3 col = mix(vec3(0.24, 0.28, 0.36), vec3(0.82, 0.86, 0.94), 0.25 + 0.75 * lightOn);
				${applyOpaqueFarSkyboxGLSL('vWorldPos', 'col')}
				gl_FragColor = vec4(col, 1.0);
				#include <colorspace_fragment>
			}
		`
	});

	const stringsMesh = new Mesh(stringsGeom, stringsMat);
	stringsMesh.name = 'BirthdayBalloonStrings';
	stringsMesh.renderOrder = 3;
	stringsMesh.frustumCulled = false;
	if (allBalloons.length > 0) group.add(stringsMesh);

	return {
		group,
		bannerCount: bannerEntries.length,
		shortYellowCount: shortYellowRefs.length,
		catBalloonCount: catCount,
		regularBalloonCount: regCount,
		update(
			uTime: number,
			regionDropFrac: Float32Array,
			regionPowerDown: Float32Array,
			dt: number
		): void {
			uTimeUniform.value = uTime;

			// 1. Update 4 sector banners (sync power-down lighting & smoothly hide if anchor sector collapses)
			const fadeStep = dt > 0 ? Math.min(1.0, dt * 4.5) : 1.0;
			for (let i = 0; i < bannerEntries.length; i++) {
				const entry = bannerEntries[i];
				const sq = entry.spec.squareIndex;
				const dropF = regionDropFrac[sq] ?? 0.0;
				const targetFade = dropF > 0.04 ? 0.0 : 1.0;
				entry.fade = MathUtils.lerp(entry.fade, targetFade, fadeStep);
				if (Math.abs(entry.fade - targetFade) < 0.004) entry.fade = targetFade;
				entry.material.uniforms.uFade.value = entry.fade;
				entry.material.uniforms.uPowerDown.value = regionPowerDown[sq] ?? 0.0;
				entry.mesh.visible = entry.fade > 0.01;
			}

			// 2. Sync each short yellow building's exact staggered dropY and powerDown into balloon shaders
			const dropArr = bldgDropYUniform.value;
			const pdArr = bldgPowerDownUniform.value;
			for (let sy = 0; sy < shortYellowRefs.length && sy < MAX_SY_BLDGS; sy++) {
				const ref = shortYellowRefs[sy];
				const dFrac = Math.max(0.0, Math.min(1.0, regionDropFrac[ref.squareIndex] ?? 0.0));
				const localFrac = Math.max(0.0, Math.min(1.0, dFrac * 1.22 - ref.stagger));
				const smoothDrop = localFrac * localFrac * (3.0 - 2.0 * localFrac);
				dropArr[sy] = smoothDrop * (ref.height + 2.5);
				pdArr[sy] = regionPowerDown[ref.squareIndex] ?? 0.0;
			}
		},
		dispose(): void {
			bannerTex.dispose();
			for (let i = 0; i < bannerEntries.length; i++) {
				bannerEntries[i].material.dispose();
			}
			for (let i = 0; i < bannerGeomsToDispose.length; i++) {
				bannerGeomsToDispose[i].dispose();
			}
			catGeom.dispose();
			catMat.dispose();
			regGeom.dispose();
			regMat.dispose();
			stringsGeom.dispose();
			stringsMat.dispose();
		}
	};
}
