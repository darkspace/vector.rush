/***********************************************************************************
Description: The sculptures in the middle of the 12 outer squares. Four Blender designs, each
in three of four quadrant colors so that no two are alike. They sink into the floor and go
dark with their square, and rise and light up again with it.
***********************************************************************************/

import { Color, Group, MathUtils, type Mesh, MeshStandardMaterial, type Object3D } from 'three';
import {
	CENTERPIECE_RADIUS_GRID,
	GRID_SPACING,
	GRID_SQUARES,
	OUTER_SQUARE_COUNT,
	PERIMETER_MINIGAMES
} from '../shared/gridDefs.js';
import { cloneGltfScene } from './assetLoader.js';
import { attachFarSkyboxFade } from './farFog.js';

export const CENTERPIECES_GLTF = 'assets/meshes/centerpieces.gltf?v=centerpieces_v1';

const DESIGNS = ['Orrery', 'Lotus', 'Helix', 'Knot'] as const;
/** By quadrant: NE, SE, SW, NW. */
const COLORS: readonly number[] = [0x2fe0ff, 0xff4cc8, 0x55ffa8, 0xa678ff];
/** Unscaled octagonal stone plinth apothem at y = 0 (circumradius 7.2 * cos(22.5°)). */
const BASE_FLAT_HALF_UNSCALED = 7.2 * Math.cos(Math.PI / 8);
/** Scale that snaps the four cardinal base edges flush onto the ±(CENTERPIECE_RADIUS_GRID * GRID_SPACING) = ±15 grid lines. */
const CENTERPIECE_SCALE = (CENTERPIECE_RADIUS_GRID * GRID_SPACING) / BASE_FLAT_HALF_UNSCALED;
const SINK_DEPTH = 50.0 * CENTERPIECE_SCALE; // Tallest sculpture is 46.17 * 2.255 = 104.1 units high
const GLOW_INTENSITY = 1.9;
const GLASS_INTENSITY = 0.5;

interface Centerpiece {
	square: number;
	root: Object3D;
	spinners: Object3D[];
	glow: MeshStandardMaterial;
	glass: MeshStandardMaterial;
}

export class Centerpieces {
	public readonly group = new Group();
	private readonly pieces: Centerpiece[] = [];
	private readonly shared = new Map<string, MeshStandardMaterial>();

	constructor() {
		this.group.name = 'Centerpieces';
	}

	/** False while the model has not been loaded yet. */
	private build(): boolean {
		if (this.pieces.length > 0) return true;
		for (let square = 0; square < OUTER_SQUARE_COUNT; square++) {
			let root: Object3D | undefined;
			try {
				root = cloneGltfScene(CENTERPIECES_GLTF).getObjectByName(DESIGNS[square % DESIGNS.length]);
			} catch {
				return false;
			}
			if (!root) return false;
			const color = new Color(COLORS[PERIMETER_MINIGAMES.findIndex((m) => m.targetSquares.includes(square))]);
			let glow: MeshStandardMaterial | null = null;
			let glass: MeshStandardMaterial | null = null;
			const spinners: Object3D[] = [];
			root.traverse((o) => {
				if (o.name.endsWith('_Spin')) spinners.push(o);
				const mesh = o as Mesh;
				if (!mesh.isMesh) return;
				const from = mesh.material as MeshStandardMaterial;
				mesh.renderOrder = 3;
				if (from.name === 'Glow') {
					glow ??= this.tint(from, color, false);
					mesh.material = glow;
				} else if (from.name === 'Glass') {
					glass ??= this.tint(from, color, true);
					mesh.material = glass;
					mesh.renderOrder = 4;
				} else {
					let mat = this.shared.get(from.name);
					if (!mat) this.shared.set(from.name, (mat = attachFarSkyboxFade(from.clone(), false)));
					mesh.material = mat;
				}
			});
			const { centerX, centerZ } = GRID_SQUARES[square];
			root.scale.setScalar(CENTERPIECE_SCALE);
			root.position.set(centerX, 0, centerZ);
			this.group.add(root);
			this.pieces.push({ square, root, spinners, glow: glow!, glass: glass! });
		}
		return true;
	}

	private tint(from: MeshStandardMaterial, color: Color, isGlass: boolean): MeshStandardMaterial {
		const mat = from.clone();
		mat.color.copy(color);
		mat.emissive.copy(color);
		if (isGlass) {
			mat.transparent = true;
			mat.depthWrite = false;
		}
		return attachFarSkyboxFade(mat, isGlass);
	}

	public update(time: number, dropFrac: Float32Array, powerDown: Float32Array): void {
		if (!this.build()) return;
		for (const p of this.pieces) {
			const drop = dropFrac[p.square];
			p.root.visible = drop < 0.998;
			if (!p.root.visible) continue;
			p.root.position.y = -MathUtils.smoothstep(drop, 0, 1) * SINK_DEPTH;
			const power = Math.pow(MathUtils.clamp(1 - powerDown[p.square], 0, 1), 2.6);
			const breath = 0.88 + 0.12 * Math.sin(time * 1.3 + p.square * 1.9);
			p.glow.emissiveIntensity = GLOW_INTENSITY * power * breath;
			p.glass.emissiveIntensity = GLASS_INTENSITY * power * breath;
			for (let i = 0; i < p.spinners.length; i++) {
				p.spinners[i].rotation.y = time * (0.22 + 0.09 * i) * (i % 2 === 0 ? 1 : -1) + p.square;
			}
		}
	}

	public dispose(): void {
		for (const p of this.pieces) {
			p.glow.dispose();
			p.glass.dispose();
		}
		for (const m of this.shared.values()) m.dispose();
		this.pieces.length = 0;
		this.group.removeFromParent();
	}
}
