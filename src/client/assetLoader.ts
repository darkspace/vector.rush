/***********************************************************************************
Description: Asset loading and caching using Three.js loaders.
***********************************************************************************/

import {
	CubeTexture,
	CubeTextureLoader,
	Group,
	LoadingManager,
	SRGBColorSpace,
	Texture,
	TextureLoader
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

export interface GLTFResult {
	scene: Group;
	scenes: Group[];
	animations: any[];
	cameras: any[];
	asset: any;
	parser?: any;
	userData?: any;
}

const sManager = new LoadingManager();
sManager.onProgress = (_url: string, itemsLoaded: number, itemsTotal: number) => {
	if (typeof document !== 'undefined') {
		const fill = document.getElementById('loading-progress-fill');
		if (fill) {
			fill.style.animation = 'none';
			fill.style.marginLeft = '0%';
			fill.style.width = `${Math.min(100, Math.round((itemsLoaded / itemsTotal) * 100))}%`;
		}
		const sub = document.getElementById('loading-sub-text');
		if (sub) {
			sub.textContent = `LOADING ASSETS (${itemsLoaded}/${itemsTotal})...`;
		}
	}
};

export function hideLoadingIndicator(): void {
	if (typeof document === 'undefined') return;
	const el = document.getElementById('loading-indicator');
	if (el) {
		el.classList.add('loading-hidden');
		el.style.opacity = '0';
		el.style.pointerEvents = 'none';
		setTimeout(() => {
			if (el && el.classList.contains('loading-hidden')) {
				el.style.display = 'none';
			}
		}, 400);
	}
}
const sGltfLoader = new GLTFLoader(sManager);
const sTextureLoader = new TextureLoader(sManager);
const sCubeTextureLoader = new CubeTextureLoader(sManager);

const sGltfCache = new Map<string, GLTFResult>();
const sTextureCache = new Map<string, Texture>();
const sCubeCache = new Map<string, CubeTexture>();

export function getLoadingManager(): LoadingManager {
	return sManager;
}

export function loadGltf(path: string): Promise<GLTFResult> {
	const cached = sGltfCache.get(path);
	if (cached) {
		return Promise.resolve(cached);
	}
	return new Promise((resolve, reject) => {
		sGltfLoader.load(
			path,
			(gltf: any) => {
				sGltfCache.set(path, gltf as GLTFResult);
				resolve(gltf as GLTFResult);
			},
			undefined,
			(err: unknown) => {
				console.error(`Failed to load glTF: ${path}`, err);
				reject(err);
			}
		);
	});
}

export function getGltf(path: string): GLTFResult {
	const gltf = sGltfCache.get(path);
	if (!gltf) {
		throw new Error(`glTF not found in cache: ${path}. Ensure it was preloaded.`);
	}
	return gltf;
}

export function cloneGltfScene(path: string): Group {
	const gltf = getGltf(path);
	return SkeletonUtils.clone(gltf.scene) as Group;
}

export function loadTexture(path: string, isColor = true): Promise<Texture> {
	const cached = sTextureCache.get(path);
	if (cached) {
		return Promise.resolve(cached);
	}
	return new Promise((resolve, reject) => {
		sTextureLoader.load(
			path,
			(tex: Texture) => {
				if (isColor) {
					tex.colorSpace = SRGBColorSpace;
				}
				sTextureCache.set(path, tex);
				resolve(tex);
			},
			undefined,
			(err: unknown) => {
				console.error(`Failed to load texture: ${path}`, err);
				reject(err);
			}
		);
	});
}

export function getTexture(path: string): Texture {
	const tex = sTextureCache.get(path);
	if (!tex) {
		throw new Error(`Texture not found in cache: ${path}. Ensure it was preloaded.`);
	}
	return tex;
}

/**
 * Loads a cube texture from 6 face URLs: [px, nx, py, ny, pz, nz].
 * Historically used [ft, rt, bk, lf, up, dn]:
 * px = rt, nx = lf, py = up, ny = dn, pz = ft, nz = bk
 */
export function loadCubeTexture(urls: readonly string[]): Promise<CubeTexture> {
	const key = urls.join('|');
	const cached = sCubeCache.get(key);
	if (cached) {
		return Promise.resolve(cached);
	}
	return new Promise((resolve, reject) => {
		sCubeTextureLoader.load(
			[...urls],
			(cube: CubeTexture) => {
				cube.colorSpace = SRGBColorSpace;
				sCubeCache.set(key, cube);
				resolve(cube);
			},
			undefined,
			(err: unknown) => {
				console.error('Failed to load cube texture:', urls, err);
				reject(err);
			}
		);
	});
}

export function loadSkybox(prefix = 'purple-nebula'): Promise<CubeTexture> {
	// Three.js order: +X (posx), -X (negx), +Y (posy), -Y (negy), +Z (posz), -Z (negz)
	const urls = [
		`assets/maps/${prefix}_posx.png?v=skyfix`,
		`assets/maps/${prefix}_negx.png?v=skyfix`,
		`assets/maps/${prefix}_posy.png?v=skyfix`,
		`assets/maps/${prefix}_negy.png?v=skyfix`,
		`assets/maps/${prefix}_posz.png?v=skyfix`,
		`assets/maps/${prefix}_negz.png?v=skyfix`
	];
	return loadCubeTexture(urls);
}

export async function preloadAllGameAssets(): Promise<void> {
	const gltfs = [
		'assets/meshes/prototype.gltf?v=proto_v7',
		'assets/meshes/hyperdrone.gltf?v=drone_v5',
		'assets/meshes/holocycle.gltf?v=holo_v1',
		'assets/meshes/rover.gltf?v=rover_v2',
		'assets/meshes/introVehicle.gltf?v=dronecam',
		'assets/meshes/reactor.gltf?v=reactor_v2',
		'assets/meshes/vehicleKey.gltf?v=key_v1',
		'assets/meshes/powerCollector.gltf?v=collector_v2',
		'assets/meshes/gridWorm.gltf?v=worm_v1',
		'assets/meshes/seeker.gltf?v=seeker_v1',
		'assets/meshes/centerpieces.gltf?v=centerpieces_v1',
		'assets/meshes/greenery.gltf?v=greenery_v1',
		...['centipede', 'moth', 'hunter', 'jelly', 'strider', 'crab'].map((kind) => `assets/meshes/${kind}.gltf?v=creature_v1`)
	];

	const textures: string[] = [];

	await Promise.all([
		...gltfs.map((p) => loadGltf(p)),
		...textures.map((p) => loadTexture(p)),
		loadSkybox('purple-nebula')
	]);
}
