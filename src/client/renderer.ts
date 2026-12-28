/***********************************************************************************
Description: WebGL renderer and window management using Three.js.
***********************************************************************************/

import {
	ACESFilmicToneMapping,
	Camera,
	HalfFloatType,
	Object3D,
	OrthographicCamera,
	PerspectiveCamera,
	Scene,
	SRGBColorSpace,
	Vector2,
	Vector3,
	WebGLRenderTarget,
	WebGLRenderer
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FAR_FOG_END, FAR_FOG_MAX_CAM_Y, setSceneSkyboxVisible } from './farFog.js';
import { isMobileDevice } from './mobileSupport.js';

export type ActivateCallback = (active: boolean) => void;
export type ResizeCallback = (width: number, height: number, aspect: number) => void;

export interface RendererOptions {
	canvasId: string;
	width: number;
	height: number;
	onActivate?: ActivateCallback | null;
	onResize?: ResizeCallback | null;
	bloom?: boolean;
	reflections?: boolean;
}

let sRenderer: WebGLRenderer | null = null;
let sComposer: EffectComposer | null = null;
let sRenderPass: RenderPass | null = null;

export interface CylindricalRenderConfig {
	halfExtentZ: number;
	reflectionReachZ: number;
	scene?: Scene;
	onPrepareReflection?: (
		renderer: WebGLRenderer,
		scene: Scene,
		camera: Camera,
		reflGhostShiftsZ: number[]
	) => void;
	onEndReflection?: () => void;
}

let sCylindricalConfig: CylindricalRenderConfig | null = null;
let sCylindricalEnabled = false;
const CITY_MIN_VISIBLE_Y = -50.0;
const MAX_MAIN_GHOST_COPIES = 2; // Up to 3 cities total: primary + North/South wrapped ghost copies
const MAX_REFL_GHOST_COPIES = 1; // Reflections only ever need at most the single adjacent near-seam ghost copy
const MAX_GHOST_REFL_SEAM_DIST_Z = 300.0; // Skip ghost reflection passes when nearest N/S seam is far (>300m)
const _frustumCorner = new Vector3();
const _zBounds = { minZ: 0, maxZ: 0 };
const _shiftCandidates: { s: number; overlap: number; centerDist: number }[] = [];
const sGhostShifts: number[] = [];
const sReflGhostShifts: number[] = [];

export function getCylindricalRenderStats(): {
	mainPasses: number;
	reflPasses: number;
	ghostShifts: readonly number[];
	reflGhostShifts: readonly number[];
} {
	const mainPasses = 1 + sGhostShifts.length;
	const reflPasses = sReflectionsEnabled ? 1 + sReflGhostShifts.length : 0;
	return {
		mainPasses,
		reflPasses,
		ghostShifts: sGhostShifts,
		reflGhostShifts: sReflGhostShifts
	};
}

export function setCylindricalRenderConfig(config: CylindricalRenderConfig | null): void {
	sCylindricalConfig = config;
}

export function setCylindricalRenderEnabled(enabled: boolean): void {
	sCylindricalEnabled = enabled;
}

function computeFrustumZBounds(camera: Camera, minWorldY: number, maxXzRange?: number): void {
	const persCam = camera as PerspectiveCamera;
	camera.updateMatrixWorld();
	const cx = camera.position.x;
	const cy = camera.position.y;
	const cz = camera.position.z;
	let minZ = cz;
	let maxZ = cz;
	const pe = persCam.projectionMatrix?.elements;
	if (!persCam.isPerspectiveCamera || !pe || !pe[0] || !pe[5]) {
		_zBounds.minZ = minZ;
		_zBounds.maxZ = maxZ;
		return;
	}
	const farDist = persCam.far;
	const halfW = farDist / Math.abs(pe[0]);
	const halfH = farDist / Math.abs(pe[5]);
	const mw = camera.matrixWorld;
	// Sample across the horizontal and vertical frustum (not just the 4 far corners):
	// at wide aspect ratios with maxXzRange clamping, diagonal corners have large dx so
	// maxXzRange / hypot(dx, dz) drastically shrinks forward Z reach and pops the ghost city
	// in late when driving toward the power tower looking past the far seam.
	for (let sx = -1; sx <= 1.001; sx += 0.125) {
		for (let sy = -1; sy <= 1.001; sy += 0.5) {
			_frustumCorner.set(sx * halfW, sy * halfH, -farDist).applyMatrix4(mw);
			const dx = _frustumCorner.x - cx;
			const dy = _frustumCorner.y - cy;
			const dz = _frustumCorner.z - cz;
			let t = 1.0;
			// Clamp downward rays (overhead / elevated cameras) to the city floor/apron base
			// rather than extending thousands of units below ground to the camera far clip.
			if (cy > minWorldY && dy < -1e-4) {
				t = Math.min(t, (cy - minWorldY) / -dy);
			}
			if (maxXzRange !== undefined) {
				const xzLen = Math.hypot(dx, dz);
				if (xzLen > 1e-4) {
					t = Math.min(t, maxXzRange / xzLen);
				}
			}
			const endZ = cz + dz * t;
			if (endZ < minZ) minZ = endZ;
			if (endZ > maxZ) maxZ = endZ;
		}
	}
	_zBounds.minZ = minZ;
	_zBounds.maxZ = maxZ;
}

function appendBoundaryShifts(
	minZ: number,
	maxZ: number,
	halfExtentZ: number,
	out: number[],
	maxCopies: number,
	camZ: number,
	maxSeamDistZ?: number
): void {
	out.length = 0;
	const fullSpanZ = halfExtentZ * 2.0;
	if (fullSpanZ <= 0 || maxCopies <= 0) return;
	// Visual wrap index s covers [s * fullSpanZ - halfExtentZ, s * fullSpanZ + halfExtentZ]
	// via camera shift = -s * fullSpanZ. Overlaps [minZ, maxZ] iff (minZ - halfExtentZ)/span < s < (maxZ + halfExtentZ)/span.
	const minS = Math.floor((minZ - halfExtentZ) / fullSpanZ) + 1;
	const maxS = Math.ceil((maxZ + halfExtentZ) / fullSpanZ) - 1;
	if (minS > maxS) return;

	_shiftCandidates.length = 0;
	for (let s = minS; s <= maxS; s++) {
		if (s === 0) continue;
		const bandMin = s * fullSpanZ - halfExtentZ;
		const bandMax = s * fullSpanZ + halfExtentZ;
		const overlap = Math.min(maxZ, bandMax) - Math.max(minZ, bandMin);
		if (overlap <= 0) continue;

		if (maxSeamDistZ !== undefined) {
			const seamDistZ = camZ < bandMin ? bandMin - camZ : camZ > bandMax ? camZ - bandMax : 0.0;
			if (seamDistZ > maxSeamDistZ) continue;
		}

		_shiftCandidates.push({
			s,
			overlap,
			centerDist: Math.abs(s * fullSpanZ - camZ)
		});
	}

	if (_shiftCandidates.length === 0) return;

	if (_shiftCandidates.length > maxCopies) {
		_shiftCandidates.sort((a, b) => b.overlap - a.overlap);
		_shiftCandidates.length = maxCopies;
	}

	// Render farthest ghost copies first for clean back-to-front compositing of transparent wall glass & haze
	_shiftCandidates.sort((a, b) => b.centerDist - a.centerDist);
	for (let i = 0; i < _shiftCandidates.length; i++) {
		out.push(-_shiftCandidates[i].s * fullSpanZ);
	}
}

function fillCylindricalShifts(camera: Camera, scene: Scene): boolean {
	sGhostShifts.length = 0;
	sReflGhostShifts.length = 0;
	if (!sCylindricalEnabled || !sCylindricalConfig) return false;
	if (sCylindricalConfig.scene && sCylindricalConfig.scene !== scene) return false;

	const maxMainXz = camera.position.y <= FAR_FOG_MAX_CAM_Y ? FAR_FOG_END : undefined;
	computeFrustumZBounds(camera, CITY_MIN_VISIBLE_Y, maxMainXz);
	appendBoundaryShifts(
		_zBounds.minZ,
		_zBounds.maxZ,
		sCylindricalConfig.halfExtentZ,
		sGhostShifts,
		MAX_MAIN_GHOST_COPIES,
		camera.position.z
	);
	if (sGhostShifts.length === 0) return false;

	if (camera.position.y > 0.05) {
		computeFrustumZBounds(camera, 0.0, sCylindricalConfig.reflectionReachZ);
		appendBoundaryShifts(
			_zBounds.minZ,
			_zBounds.maxZ,
			sCylindricalConfig.halfExtentZ,
			sReflGhostShifts,
			MAX_REFL_GHOST_COPIES,
			camera.position.z,
			MAX_GHOST_REFL_SEAM_DIST_Z
		);
	}
	return true;
}

function renderShiftedPasses(
	renderer: WebGLRenderer,
	scene: Scene,
	camera: Camera,
	clearFirst: boolean,
	clearColor: boolean,
	clearDepth: boolean,
	clearStencil: boolean
): void {
	if (!sCylindricalConfig) return;
	const savedBg = scene.background;
	const origZ = camera.position.z;
	const oldAutoClear = renderer.autoClear;
	renderer.autoClear = false;
	try {
		sCylindricalConfig.onPrepareReflection?.(renderer, scene, camera, sReflGhostShifts);
		if (clearFirst) {
			renderer.clear(clearColor, clearDepth, clearStencil);
		}
		// Render wrapped Z copies first (skybox on pass 0 only), then primary city
		for (let i = 0; i < sGhostShifts.length; i++) {
			scene.background = i === 0 ? savedBg : null;
			setSceneSkyboxVisible(scene, i === 0);
			camera.position.z = origZ + sGhostShifts[i];
			camera.updateMatrixWorld();
			renderer.render(scene, camera);
		}
		scene.background = null;
		setSceneSkyboxVisible(scene, sGhostShifts.length === 0);
		camera.position.z = origZ;
		camera.updateMatrixWorld();
		renderer.render(scene, camera);
	} finally {
		camera.position.z = origZ;
		camera.updateMatrixWorld();
		scene.background = savedBg;
		setSceneSkyboxVisible(scene, true);
		renderer.autoClear = oldAutoClear;
		sCylindricalConfig.onEndReflection?.();
	}
}

class CylindricalRenderPass extends RenderPass {
	override render(renderer: WebGLRenderer, writeBuffer: any, readBuffer: any, deltaTime?: any, maskActive?: any): void {
		if (!fillCylindricalShifts(this.camera, this.scene)) {
			super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
			return;
		}
		renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
		if (this.clearDepth) renderer.clearDepth();
		renderShiftedPasses(
			renderer,
			this.scene,
			this.camera,
			this.clear,
			renderer.autoClearColor,
			renderer.autoClearDepth,
			renderer.autoClearStencil
		);
	}
}
let sBloomPass: UnrealBloomPass | null = null;
let sDistortionPass: ShaderPass | null = null;
let sOutputPass: OutputPass | null = null;

const _reactorProjVec = new Vector3();
const _reactorCamVec = new Vector3();
const _ffProjVec = new Vector3();
const _ffCamVec = new Vector3();

const FORCEFIELD_POSTFX_DURATION = 0.44;

const sReactorDistortionState = {
	enabled: false,
	worldX: 0,
	worldY: 0,
	worldZ: 0,
	worldRadius: 22,
	intensity: 0,
	timeSec: 0
};

const sForcefieldPostFXState = {
	active: false,
	worldX: 0,
	worldY: 0,
	worldZ: 0,
	elapsedSec: 0
};

const ReactorDistortionShader = {
	uniforms: {
		tDiffuse: { value: null },
		uCenter: { value: new Vector2(0.5, 0.5) },
		uRadius: { value: 0.14 },
		uIntensity: { value: 0.0 },
		uAspect: { value: 1.0 },
		uTime: { value: 0.0 },
		uFfCenter: { value: new Vector2(0.5, 0.5) },
		uFfRadius: { value: 0.34 },
		uFfIntensity: { value: 0.0 },
		uFfProgress: { value: 0.0 },
		uFfFlash: { value: 0.0 }
	},
	vertexShader: /* glsl */ `
		varying vec2 vUv;
		void main() {
			vUv = uv;
			gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
		}
	`,
	fragmentShader: /* glsl */ `
		uniform sampler2D tDiffuse;
		uniform vec2 uCenter;
		uniform float uRadius;
		uniform float uIntensity;
		uniform float uAspect;
		uniform float uTime;
		uniform vec2 uFfCenter;
		uniform float uFfRadius;
		uniform float uFfIntensity;
		uniform float uFfProgress;
		uniform float uFfFlash;
		varying vec2 vUv;

		void main() {
			vec4 baseSample = texture2D(tDiffuse, vUv);
			bool hasReactor = uIntensity > 0.0001 && uRadius > 0.0001;
			bool hasFf = uFfIntensity > 0.0001 || uFfFlash > 0.0001;
			if (!hasReactor && !hasFf) {
				gl_FragColor = baseSample;
				return;
			}

			vec2 uvOffset = vec2(0.0);
			float chromaScale = 0.0;
			float whiteGlow = 0.0;

			if (hasReactor) {
				vec2 delta = vUv - uCenter;
				vec2 scaled = vec2(delta.x * uAspect, delta.y);
				float dist = length(scaled);
				if (dist < uRadius && dist >= 0.0001) {
					float t = dist / uRadius;
					float falloff = smoothstep(1.0, 0.0, t);
					float ripple = sin(t * 18.0 - uTime * 6.5) * 0.22 + 0.78;
					float pinch = falloff * falloff * ripple * uIntensity;
					vec2 dir = scaled / dist;
					uvOffset += vec2(dir.x / max(0.001, uAspect), dir.y) * pinch * uRadius * 0.16;
					chromaScale = max(chromaScale, 0.12);
				}
			}

			if (hasFf) {
				vec2 fDelta = vUv - uFfCenter;
				vec2 fScaled = vec2(fDelta.x * uAspect, fDelta.y);
				float fDist = length(fScaled);
				float ringR = uFfRadius * (0.08 + 0.92 * uFfProgress);
				float bandW = max(0.024, uFfRadius * (0.18 + 0.16 * uFfProgress));
				float ringDelta = (fDist - ringR) / bandW;
				float ringEnvelope = exp(-ringDelta * ringDelta) * uFfIntensity;
				if (fDist >= 0.0001 && ringEnvelope > 0.0005) {
					vec2 fDir = fScaled / fDist;
					float waveSign = sin(ringDelta * 2.4);
					uvOffset += vec2(fDir.x / max(0.001, uAspect), fDir.y) * ringEnvelope * waveSign * 0.014;
					chromaScale = max(chromaScale, 0.22 * ringEnvelope);
					whiteGlow += ringEnvelope * 0.22;
				}
				// Subtle white-neon peripheral energy membrane shimmer as the vehicle punches through
				if (uFfFlash > 0.0001) {
					vec2 edge = abs(vUv - 0.5) * 2.0;
					float edgeRim = smoothstep(0.45, 1.05, length(edge * vec2(0.88, 1.0)));
					whiteGlow += edgeRim * uFfFlash * 0.18;
				}
			}

			vec2 uvR = clamp(vUv - uvOffset * (1.0 + chromaScale), vec2(0.001), vec2(0.999));
			vec2 uvG = clamp(vUv - uvOffset, vec2(0.001), vec2(0.999));
			vec2 uvB = clamp(vUv - uvOffset * (1.0 - chromaScale), vec2(0.001), vec2(0.999));
			float r = texture2D(tDiffuse, uvR).r;
			float g = texture2D(tDiffuse, uvG).g;
			float b = texture2D(tDiffuse, uvB).b;
			vec3 col = vec3(r, g, b) + vec3(0.92, 0.97, 1.0) * whiteGlow;
			gl_FragColor = vec4(col, baseSample.a);
		}
	`
};

export function triggerForcefieldPassThroughEffect(worldX: number, worldY: number, worldZ: number): void {
	sForcefieldPostFXState.active = true;
	sForcefieldPostFXState.worldX = worldX;
	sForcefieldPostFXState.worldY = worldY;
	sForcefieldPostFXState.worldZ = worldZ;
	sForcefieldPostFXState.elapsedSec = 0.0;
}

export function updateForcefieldPassThroughEffect(dt: number): void {
	if (!sForcefieldPostFXState.active) return;
	sForcefieldPostFXState.elapsedSec += Math.max(0.0, dt);
	if (sForcefieldPostFXState.elapsedSec >= FORCEFIELD_POSTFX_DURATION) {
		sForcefieldPostFXState.active = false;
		sForcefieldPostFXState.elapsedSec = 0.0;
	}
}

export function setReactorRadialDistortion(
	enabled: boolean,
	worldX = 0,
	worldY = 0,
	worldZ = 0,
	worldRadius = 22,
	intensity = 1.0,
	timeSec = 0
): void {
	sReactorDistortionState.enabled = enabled;
	sReactorDistortionState.worldX = worldX;
	sReactorDistortionState.worldY = worldY;
	sReactorDistortionState.worldZ = worldZ;
	sReactorDistortionState.worldRadius = worldRadius;
	sReactorDistortionState.intensity = intensity;
	sReactorDistortionState.timeSec = timeSec;
}

function syncDistortionPassForCamera(camera: Camera): void {
	if (!sDistortionPass) return;
	const uniforms = sDistortionPass.uniforms;
	const aspect = sCurrentWidth / Math.max(1, sCurrentHeight);
	uniforms.uAspect.value = aspect;

	let reactorActive = false;
	if (sReactorDistortionState.enabled && sReactorDistortionState.intensity > 0.0001) {
		camera.updateMatrixWorld();
		_reactorCamVec
			.set(sReactorDistortionState.worldX, sReactorDistortionState.worldY, sReactorDistortionState.worldZ)
			.applyMatrix4(camera.matrixWorldInverse);
		const camZ = -_reactorCamVec.z;
		if (camZ > 1.0) {
			_reactorProjVec
				.set(sReactorDistortionState.worldX, sReactorDistortionState.worldY, sReactorDistortionState.worldZ)
				.project(camera);
			const u = _reactorProjVec.x * 0.5 + 0.5;
			const v = _reactorProjVec.y * 0.5 + 0.5;
			if (u >= -0.5 && u <= 1.5 && v >= -0.5 && v <= 1.5) {
				let visibleHeight = camZ;
				if (camera instanceof PerspectiveCamera) {
					visibleHeight = (2.0 * camZ * Math.tan((camera.fov * Math.PI) / 360.0)) / Math.max(0.01, camera.zoom);
				} else if (camera instanceof OrthographicCamera) {
					visibleHeight = Math.abs(camera.top - camera.bottom) / Math.max(0.01, camera.zoom);
				}
				const screenRadius = Math.max(0.025, Math.min(0.42, sReactorDistortionState.worldRadius / Math.max(1.0, visibleHeight)));
				const distAtten = Math.max(0.18, Math.min(1.0, 220.0 / Math.max(40.0, camZ)));

				uniforms.uCenter.value.set(u, v);
				uniforms.uRadius.value = screenRadius;
				uniforms.uIntensity.value = sReactorDistortionState.intensity * distAtten;
				uniforms.uTime.value = sReactorDistortionState.timeSec;
				reactorActive = true;
			}
		}
	}
	if (!reactorActive) {
		uniforms.uIntensity.value = 0.0;
	}

	let ffActive = false;
	if (sForcefieldPostFXState.active) {
		const p = Math.max(0.0, Math.min(1.0, sForcefieldPostFXState.elapsedSec / FORCEFIELD_POSTFX_DURATION));
		const fade = (1.0 - p) * (1.0 - p);
		const flashFade = Math.max(0.0, 1.0 - sForcefieldPostFXState.elapsedSec / 0.22);
		camera.updateMatrixWorld();
		_ffCamVec
			.set(sForcefieldPostFXState.worldX, sForcefieldPostFXState.worldY, sForcefieldPostFXState.worldZ)
			.applyMatrix4(camera.matrixWorldInverse);
		const camZ = -_ffCamVec.z;
		let u = 0.5;
		let v = 0.5;
		let screenR = 0.36;
		if (camZ > 0.5) {
			_ffProjVec
				.set(sForcefieldPostFXState.worldX, sForcefieldPostFXState.worldY, sForcefieldPostFXState.worldZ)
				.project(camera);
			u = Math.max(-0.25, Math.min(1.25, _ffProjVec.x * 0.5 + 0.5));
			v = Math.max(-0.25, Math.min(1.25, _ffProjVec.y * 0.5 + 0.5));
			let visibleHeight = camZ;
			if (camera instanceof PerspectiveCamera) {
				visibleHeight = (2.0 * camZ * Math.tan((camera.fov * Math.PI) / 360.0)) / Math.max(0.01, camera.zoom);
			} else if (camera instanceof OrthographicCamera) {
				visibleHeight = Math.abs(camera.top - camera.bottom) / Math.max(0.01, camera.zoom);
			}
			screenR = Math.max(0.07, Math.min(0.55, 22.0 / Math.max(1.0, visibleHeight)));
		}
		uniforms.uFfCenter.value.set(u, v);
		uniforms.uFfRadius.value = screenR;
		uniforms.uFfProgress.value = p;
		uniforms.uFfIntensity.value = fade;
		uniforms.uFfFlash.value = flashFade * flashFade;
		ffActive = true;
	} else {
		uniforms.uFfIntensity.value = 0.0;
		uniforms.uFfFlash.value = 0.0;
	}

	sDistortionPass.enabled = reactorActive || ffActive;
}
let sCanvas: HTMLCanvasElement | null = null;
let sLastScene: Scene | null = null;
let sLastCamera: Camera | null = null;
let sBaseWidth = 1024;
let sBaseHeight = 768;
let sCurrentWidth = 1024;
let sCurrentHeight = 768;
let sAspect = 4.0 / 3.0;
let sOnActivate: ActivateCallback | null = null;
let sOnResize: ResizeCallback | null = null;
export const STORAGE_KEY_BLOOM = 'vector_rush_bloom';
export const STORAGE_KEY_REFLECTIONS = 'vector_rush_reflections';

export function loadPersistedReflectionsSetting(): boolean {
	let enabled = true; // Default is ON if not persisted yet
	if (typeof window !== 'undefined' && window.localStorage) {
		try {
			const saved = window.localStorage.getItem(STORAGE_KEY_REFLECTIONS);
			if (saved !== null) {
				enabled = saved === 'true' || saved === '1';
			}
		} catch (err) {
			console.warn('Failed to load reflections setting from localStorage:', err);
		}
	}
	return enabled;
}

export function savePersistedReflectionsSetting(enabled: boolean): void {
	if (typeof window === 'undefined' || !window.localStorage) return;
	try {
		window.localStorage.setItem(STORAGE_KEY_REFLECTIONS, enabled ? 'true' : 'false');
	} catch (err) {
		console.warn('Failed to save reflections setting to localStorage:', err);
	}
}

export function loadPersistedBloomSetting(): boolean {
	let enabled = true; // Default is ON if not persisted yet
	if (typeof window !== 'undefined' && window.localStorage) {
		try {
			const saved = window.localStorage.getItem(STORAGE_KEY_BLOOM);
			if (saved !== null) {
				enabled = saved === 'true' || saved === '1';
			}
		} catch (err) {
			console.warn('Failed to load bloom setting from localStorage:', err);
		}
	}
	return enabled;
}

export function savePersistedBloomSetting(enabled: boolean): void {
	if (typeof window === 'undefined' || !window.localStorage) return;
	try {
		window.localStorage.setItem(STORAGE_KEY_BLOOM, enabled ? 'true' : 'false');
	} catch (err) {
		console.warn('Failed to save bloom setting to localStorage:', err);
	}
}

async function applyKeyboardLock(): Promise<void> {
	if (typeof navigator === 'undefined' || !('keyboard' in navigator) || !(navigator as any).keyboard?.lock) {
		return;
	}
	if (typeof document === 'undefined' || !document.fullscreenElement) {
		return;
	}
	try {
		await (navigator as any).keyboard.lock(['Escape']);
		sKeyboardLockActive = true;
	} catch {
		try {
			await (navigator as any).keyboard.lock();
			sKeyboardLockActive = true;
		} catch (err) {
			console.warn('Keyboard lock failed:', err);
		}
	}
}

let sQuitRequested = false;
let sKeyboardLockActive = false;
let sBloomEnabled = true;
let sReflectionsEnabled = true;
let sOnReflectionsChange: ((enabled: boolean) => void) | null = null;

export function isKeyboardLockActive(): boolean {
	return sKeyboardLockActive;
}

function isTextInputFocused(): boolean {
	if (typeof document === 'undefined') return false;
	const el = document.activeElement as HTMLElement | null;
	if (!el) return false;
	const tag = el.tagName ? el.tagName.toUpperCase() : '';
	return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable === true;
}

function getEffectivePixelRatio(): number {
	const raw = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
	return isMobileDevice() ? Math.min(raw, 2) : raw;
}

export function isFullscreen(): boolean {
	if (
		typeof document !== 'undefined' &&
		(Boolean(document.fullscreenElement) || Boolean((document as any).webkitFullscreenElement))
	) {
		return true;
	}
	if (typeof window !== 'undefined') {
		if (window.matchMedia && window.matchMedia('(display-mode: fullscreen)').matches) {
			return true;
		}
		if (
			window.screen &&
			window.innerHeight >= window.screen.height - 4 &&
			window.innerWidth >= window.screen.width - 4
		) {
			return true;
		}
	}
	return false;
}

export function getRenderer(): WebGLRenderer {
	if (!sRenderer) {
		throw new Error('Renderer not initialized. Call initRenderer first.');
	}
	return sRenderer;
}

export function getCanvas(): HTMLCanvasElement {
	if (!sCanvas) {
		throw new Error('Canvas not initialized.');
	}
	return sCanvas;
}

export function getAspect(): number {
	return sAspect;
}

export function getViewportWidth(): number {
	return sCurrentWidth;
}

export function getViewportHeight(): number {
	return sCurrentHeight;
}

export function getComposer(): EffectComposer | null {
	return sComposer;
}

export function getBloomPass(): UnrealBloomPass | null {
	return sBloomPass;
}

export function getOutputPass(): OutputPass | null {
	return sOutputPass;
}

export function isBloomEnabled(): boolean {
	return sBloomPass ? sBloomPass.enabled : sBloomEnabled;
}

export function getBloom(): boolean {
	return isBloomEnabled();
}

export function setBloom(enabled: boolean, persist = true): void {
	sBloomEnabled = enabled;
	if (sBloomPass) {
		sBloomPass.enabled = enabled;
	}
	if (persist) {
		savePersistedBloomSetting(enabled);
	}
}

export function isReflectionsEnabled(): boolean {
	return sReflectionsEnabled;
}

export function getReflections(): boolean {
	return sReflectionsEnabled;
}

export function setOnReflectionsChange(cb: ((enabled: boolean) => void) | null): void {
	sOnReflectionsChange = cb;
}

export function setReflections(enabled: boolean, persist = true): void {
	sReflectionsEnabled = enabled;
	if (persist) {
		savePersistedReflectionsSetting(enabled);
	}
	if (sOnReflectionsChange) {
		sOnReflectionsChange(enabled);
	}
}

/**
 * Compiles all shader programs in `scene` and executes an offscreen warmup draw against a
 * HalfFloat render target matching EffectComposer's RenderPass so that WebGLProgram first-use
 * linking, texture uploads, and GPU pipeline setup complete before the intro begins.
 */
export async function precompileScene(scene: Scene, camera: Camera): Promise<void> {
	if (!sRenderer) return;
	const renderer = sRenderer;

	camera.updateMatrixWorld(true);
	scene.updateMatrixWorld(true);

	const prevTarget = renderer.getRenderTarget();
	const warmupTarget = new WebGLRenderTarget(64, 64, {
		type: HalfFloatType,
		depthBuffer: true,
		stencilBuffer: false
	});
	const savedCulling: Object3D[] = [];

	try {
		renderer.setRenderTarget(sComposer ? warmupTarget : null);
		await renderer.compileAsync(scene, camera);

		// Render one offscreen frame with frustum culling disabled so every visible mesh
		// uploads its textures and completes WebGLProgram.onFirstUse() and GPU pipeline setup.
		scene.traverse((obj) => {
			if (obj.frustumCulled) {
				savedCulling.push(obj);
				obj.frustumCulled = false;
			}
		});
		renderer.setRenderTarget(warmupTarget);
		renderer.clear();
		renderer.render(scene, camera);
	} finally {
		for (let i = 0; i < savedCulling.length; i++) {
			savedCulling[i].frustumCulled = true;
		}
		renderer.setRenderTarget(prevTarget);
		warmupTarget.dispose();
	}
}

export function renderScene(scene: Scene, camera: Camera): void {
	if (!sRenderer) return;
	sLastScene = scene;
	sLastCamera = camera;
	if (sComposer && sRenderPass) {
		sRenderPass.scene = scene;
		sRenderPass.camera = camera;
		syncDistortionPassForCamera(camera);
		sComposer.render();
	} else {
		if (fillCylindricalShifts(camera, scene)) {
			renderShiftedPasses(sRenderer, scene, camera, true, true, true, true);
		} else {
			sRenderer.clear();
			sRenderer.render(scene, camera);
		}
	}
}

function getViewportSize(fallbackWidth: number, fallbackHeight: number): { width: number; height: number } {
	if (typeof window === 'undefined') {
		return { width: fallbackWidth, height: fallbackHeight };
	}
	const vv = isMobileDevice() ? window.visualViewport : null;
	const width = Math.max(1, Math.round(vv ? vv.width : window.innerWidth || fallbackWidth));
	const height = Math.max(1, Math.round(vv ? vv.height : window.innerHeight || fallbackHeight));
	return { width, height };
}

export function initRenderer(opts: RendererOptions): WebGLRenderer {
	sBaseWidth = opts.width;
	sBaseHeight = opts.height;
	const initialSize = getViewportSize(sBaseWidth, sBaseHeight);
	sCurrentWidth = initialSize.width;
	sCurrentHeight = initialSize.height;
	sAspect = sCurrentWidth / sCurrentHeight;
	sOnActivate = opts.onActivate ?? null;
	sOnResize = opts.onResize ?? null;
	sQuitRequested = false;

	sBloomEnabled = loadPersistedBloomSetting();
	sReflectionsEnabled = loadPersistedReflectionsSetting();

	if (opts.bloom !== undefined) sBloomEnabled = opts.bloom;
	if (opts.reflections !== undefined) sReflectionsEnabled = opts.reflections;

	let canvas = document.getElementById(opts.canvasId) as HTMLCanvasElement | null;
	if (!canvas) {
		canvas = document.createElement('canvas');
		canvas.id = opts.canvasId;
		document.body.appendChild(canvas);
	}
	canvas.width = sCurrentWidth;
	canvas.height = sCurrentHeight;
	sCanvas = canvas;

	const renderer = new WebGLRenderer({
		canvas,
		antialias: false,
		alpha: false,
		powerPreference: 'high-performance',
		preserveDrawingBuffer: false
	});

	renderer.setSize(sCurrentWidth, sCurrentHeight, false);
	renderer.setPixelRatio(getEffectivePixelRatio());
	renderer.outputColorSpace = SRGBColorSpace;
	renderer.toneMapping = ACESFilmicToneMapping;
	renderer.toneMappingExposure = 0.95;
	renderer.autoClear = false;

	sRenderer = renderer;

	// Post-processing pipeline: Scene -> UnrealBloomPass -> OutputPass
	const dpr = renderer.getPixelRatio();
	const renderTarget = new WebGLRenderTarget(sCurrentWidth * dpr, sCurrentHeight * dpr, {
		type: HalfFloatType,
		samples: 0
	});
	renderTarget.texture.name = 'EffectComposer.rt1';

	const composer = new EffectComposer(renderer, renderTarget);
	composer.setPixelRatio(dpr);
	composer.setSize(sCurrentWidth, sCurrentHeight);

	const renderPass = new CylindricalRenderPass(new Scene(), new PerspectiveCamera());
	composer.addPass(renderPass);

	// Refined, subtle neon bloom pass
	const bloomPass = new UnrealBloomPass(
		new Vector2(sCurrentWidth, sCurrentHeight),
		0.32,  // Bloom strength (refined, sleek neon glow)
		0.24,  // Bloom radius (tight, crisp halo)
		0.88   // Luminance threshold (isolates bright neon emissives; prevents background/skybox wash out)
	);
	bloomPass.enabled = sBloomEnabled;
	bloomPass.materialHighPassFilter.toneMapped = false;
	bloomPass.compositeMaterial.toneMapped = false;
	bloomPass.blendMaterial.toneMapped = false;
	for (let i = 0; i < bloomPass.separableBlurMaterials.length; i++) {
		bloomPass.separableBlurMaterials[i].toneMapped = false;
	}
	bloomPass.materialHighPassFilter.fragmentShader = /* glsl */`
		uniform sampler2D tDiffuse;
		uniform vec3 defaultColor;
		uniform float defaultOpacity;
		uniform float luminosityThreshold;
		uniform float smoothWidth;

		varying vec2 vUv;

		void main() {
			vec4 texel = texture2D(tDiffuse, vUv);
			if (!(texel.r >= 0.0 && texel.r <= 65000.0)) texel.r = 0.0;
			if (!(texel.g >= 0.0 && texel.g <= 65000.0)) texel.g = 0.0;
			if (!(texel.b >= 0.0 && texel.b <= 65000.0)) texel.b = 0.0;

			vec3 luma = vec3(0.299, 0.587, 0.114);
			float v = dot(texel.xyz, luma);
			vec4 outputColor = vec4(defaultColor.rgb, defaultOpacity);
			float alpha = smoothstep(luminosityThreshold, luminosityThreshold + smoothWidth, v);
			vec4 res = mix(outputColor, texel, alpha);
			if (!(res.r >= 0.0 && res.r <= 65000.0)) res.r = 0.0;
			if (!(res.g >= 0.0 && res.g <= 65000.0)) res.g = 0.0;
			if (!(res.b >= 0.0 && res.b <= 65000.0)) res.b = 0.0;
			gl_FragColor = res;
		}
	`;
	bloomPass.materialHighPassFilter.needsUpdate = true;
	composer.addPass(bloomPass);

	const distortionPass = new ShaderPass(ReactorDistortionShader);
	distortionPass.enabled = false;
	composer.addPass(distortionPass);

	const outputPass = new OutputPass();
	composer.addPass(outputPass);

	sComposer = composer;
	sRenderPass = renderPass;
	sBloomPass = bloomPass;
	sDistortionPass = distortionPass;
	sOutputPass = outputPass;

	if (typeof window !== 'undefined') {
		(window as any).__renderer = renderer;
		(window as any).__composer = composer;
		(window as any).__setBloom = setBloom;
		(window as any).__isBloomEnabled = isBloomEnabled;
		(window as any).__loadPersistedBloomSetting = loadPersistedBloomSetting;
		(window as any).__savePersistedBloomSetting = savePersistedBloomSetting;
		(window as any).__setReflections = setReflections;
		(window as any).__isReflectionsEnabled = isReflectionsEnabled;
		(window as any).__loadPersistedReflectionsSetting = loadPersistedReflectionsSetting;
		(window as any).__savePersistedReflectionsSetting = savePersistedReflectionsSetting;
	}

	// Focus/blur/visibility handling
	window.addEventListener('focus', () => {
		if (sOnActivate) sOnActivate(true);
	});
	window.addEventListener('blur', () => {
		if (sOnActivate) sOnActivate(false);
	});
	document.addEventListener('visibilitychange', () => {
		if (sOnActivate) sOnActivate(!document.hidden);
	});

	// Viewport & fullscreen handling (always fills the browser tab)
	const handleResize = (): void => {
		if (!sCanvas || !sRenderer) return;
		const { width, height } = getViewportSize(sBaseWidth, sBaseHeight);
		sCurrentWidth = width;
		sCurrentHeight = height;
		sAspect = sCurrentWidth / sCurrentHeight;

		const dpr = getEffectivePixelRatio();
		sRenderer.setPixelRatio(dpr);
		sRenderer.setSize(sCurrentWidth, sCurrentHeight, false);
		if (sComposer) {
			sComposer.setPixelRatio(dpr);
			sComposer.setSize(sCurrentWidth, sCurrentHeight);
		}
		if (sOnResize) {
			sOnResize(sCurrentWidth, sCurrentHeight, sAspect);
		}
		if (sCanvas && !isTextInputFocused()) {
			sCanvas.focus();
		}
	};

	const onFullscreenChange = async (): Promise<void> => {
		handleResize();
		if (document.fullscreenElement || (document as any).webkitFullscreenElement) {
			if (sCanvas && !isTextInputFocused()) sCanvas.focus();
			await applyKeyboardLock();
		} else {
			sKeyboardLockActive = false;
			if (typeof navigator !== 'undefined' && 'keyboard' in navigator && (navigator as any).keyboard?.unlock) {
				try {
					(navigator as any).keyboard.unlock();
				} catch {}
			}
		}
	};
	document.addEventListener('fullscreenchange', () => {
		void onFullscreenChange();
	});
	document.addEventListener('webkitfullscreenchange', () => {
		void onFullscreenChange();
	});
	const scheduleSettledResize = (): void => {
		handleResize();
		setTimeout(handleResize, 60);
		setTimeout(handleResize, 180);
	};
	window.addEventListener('resize', scheduleSettledResize);
	window.addEventListener('orientationchange', scheduleSettledResize);
	window.visualViewport?.addEventListener('resize', scheduleSettledResize);
	if (typeof window !== 'undefined' && window.matchMedia) {
		const mql = window.matchMedia('(display-mode: fullscreen)');
		const onMqlChange = (): void => {
			scheduleSettledResize();
		};
		if (mql.addEventListener) {
			mql.addEventListener('change', onMqlChange);
		} else if ((mql as any).addListener) {
			(mql as any).addListener(onMqlChange);
		}
	}

	handleResize();

	return renderer;
}

export async function toggleFullscreen(): Promise<void> {
	if (!sCanvas || typeof document === 'undefined') return;
	const target = (sCanvas.parentElement || sCanvas) as any;
	const fsEl = document.fullscreenElement || (document as any).webkitFullscreenElement;
	if (!fsEl) {
		try {
			if (typeof target.requestFullscreen === 'function') {
				try {
					await target.requestFullscreen({ navigationUI: 'hide', keyboardLock: 'browser' });
				} catch {
					try {
						await target.requestFullscreen({ navigationUI: 'hide' });
					} catch {
						await target.requestFullscreen();
					}
				}
			} else if (typeof target.webkitRequestFullscreen === 'function') {
				await target.webkitRequestFullscreen();
			}
			if (sCanvas && !isTextInputFocused()) sCanvas.focus();
			await applyKeyboardLock();
		} catch (err) {
			console.warn('Fullscreen request failed:', err);
		}
	} else {
		try {
			if (typeof navigator !== 'undefined' && 'keyboard' in navigator && (navigator as any).keyboard?.unlock) {
				try {
					(navigator as any).keyboard.unlock();
				} catch {}
			}
			sKeyboardLockActive = false;
			if (typeof document.exitFullscreen === 'function') {
				await document.exitFullscreen();
			} else if (typeof (document as any).webkitExitFullscreen === 'function') {
				await (document as any).webkitExitFullscreen();
			}
		} catch {}
	}
}

export function processEvents(): boolean {
	return !sQuitRequested;
}

export function exitApp(): void {
	sQuitRequested = true;
}

export function nextFrame(): Promise<void> {
	return new Promise((resolve) => {
		requestAnimationFrame(() => resolve());
	});
}

let sScreenshotCount = 0;

export function saveScreenshot(): void {
	if (!sCanvas) return;
	if (sLastScene && sLastCamera) {
		renderScene(sLastScene, sLastCamera);
	}
	const link = document.createElement('a');
	const pad = (n: number): string => (n < 10 ? `0${n}` : `${n}`);
	link.download = `screen${pad(sScreenshotCount++)}.png`;
	link.href = sCanvas.toDataURL('image/png');
	link.click();
}
