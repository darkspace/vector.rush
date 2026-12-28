/***********************************************************************************
Description: Shared far-horizon skybox fog helpers so distant geometry in all city
and vehicle shaders blends seamlessly into the background CubeTexture before the
perspective camera's far clip plane without affecting overhead views.
***********************************************************************************/

import { BoxGeometry, CubeTexture, DoubleSide, Material, Mesh, Scene, ShaderMaterial } from 'three';

export const FAR_FOG_START = 1200.0;
export const FAR_FOG_END = 1500.0;
export const FAR_FOG_MAX_CAM_Y = 280.0;

export const sharedSkyboxUniform: { value: CubeTexture | null } = { value: null };
export const sharedHasSkyboxUniform: { value: number } = { value: 0.0 };

export function setFarFogSkybox(skybox: CubeTexture | null): void {
	sharedSkyboxUniform.value = skybox;
	sharedHasSkyboxUniform.value = skybox ? 1.0 : 0.0;
}

export const FAR_SKYBOX_UNIFORMS_GLSL = `
	uniform samplerCube tFarSkybox;
	uniform float uHasFarSkybox;
`;

export function addFarSkyboxUniforms<T extends Record<string, { value: any }>>(
	uniforms: T
): T & { tFarSkybox: { value: CubeTexture | null }; uHasFarSkybox: { value: number } } {
	return Object.assign(uniforms, {
		tFarSkybox: sharedSkyboxUniform,
		uHasFarSkybox: sharedHasSkyboxUniform
	});
}

/**
 * Shared selective HDR skybox boost so nebula wisps & pinpoint stars cross UnrealBloomPass's
 * 0.88 luminance threshold uniformly regardless of reactor power state, while leaving deep-space
 * void dark and un-washed.
 */
export function applySkyboxBloomBoostGLSL(colExpr: string): string {
	return `{
		float _sbLuma = dot(${colExpr}, vec3(0.299, 0.587, 0.114));
		float _nebulaGlow = 4.2 * smoothstep(0.055, 0.30, _sbLuma);
		float _starGlow = 3.5 * smoothstep(0.35, 0.85, _sbLuma);
		${colExpr} *= (1.0 + _nebulaGlow + _starGlow);
	}`;
}

export function applyOpaqueFarSkyboxGLSL(worldPosExpr: string, colExpr: string): string {
	return `{
		float _farDist = length((${worldPosExpr}).xz - cameraPosition.xz);
		float _farFade = smoothstep(${FAR_FOG_START.toFixed(1)}, ${FAR_FOG_END.toFixed(1)}, _farDist) * step(abs(cameraPosition.y), ${FAR_FOG_MAX_CAM_Y.toFixed(1)});
		if (_farFade > 0.0001 && uHasFarSkybox > 0.5) {
			vec3 _viewRay = normalize((${worldPosExpr}) - cameraPosition);
			vec3 _skyFogCol = textureCube(tFarSkybox, vec3(-_viewRay.x, _viewRay.yz)).rgb;
			${applySkyboxBloomBoostGLSL('_skyFogCol')}
			${colExpr} = mix(${colExpr}, _skyFogCol, _farFade);
		}
	}`;
}

/**
 * Attaches an HDR-blooming skybox mesh onto `scene` (matching `farFog.ts` cubemap alignment)
 * and keeps `scene.background` null so `UnrealBloomPass` catches constant nebula & star bloom.
 */
export function setSceneSkybox(scene: Scene, skybox: CubeTexture | null): void {
	setFarFogSkybox(skybox);
	scene.background = null;

	const existing = scene.userData.__customSkyboxMesh as Mesh | undefined;
	if (!skybox) {
		if (existing) existing.visible = false;
		return;
	}

	if (existing && existing.material instanceof ShaderMaterial) {
		existing.material.uniforms.tSkybox.value = skybox;
		existing.visible = true;
		return;
	}

	const skyGeom = new BoxGeometry(200.0, 200.0, 200.0);
	const skyMat = new ShaderMaterial({
		uniforms: {
			tSkybox: { value: skybox }
		},
		vertexShader: `
			precision highp float;
			varying vec3 vWorldDir;
			void main() {
				vWorldDir = position;
				vec4 mvPos = vec4(mat3(viewMatrix) * position, 1.0);
				gl_Position = projectionMatrix * mvPos;
				gl_Position.z = gl_Position.w;
			}
		`,
		fragmentShader: `
			precision highp float;
			uniform samplerCube tSkybox;
			varying vec3 vWorldDir;
			void main() {
				vec3 sky = textureCube(tSkybox, vec3(-vWorldDir.x, vWorldDir.yz)).rgb;
				${applySkyboxBloomBoostGLSL('sky')}
				gl_FragColor = vec4(sky, 1.0);
			}
		`,
		side: DoubleSide,
		depthTest: false,
		depthWrite: false,
		fog: false
	});

	const skyMesh = new Mesh(skyGeom, skyMat);
	skyMesh.name = 'CustomBloomingSkybox';
	skyMesh.frustumCulled = false;
	skyMesh.renderOrder = -10000;
	scene.userData.__customSkyboxMesh = skyMesh;
	scene.add(skyMesh);
}

/** Toggles visibility of the scene's skybox mesh (used across multi-pass cylindrical rendering). */
export function setSceneSkyboxVisible(scene: Scene, visible: boolean): void {
	const mesh = scene.userData.__customSkyboxMesh as Mesh | undefined;
	if (mesh) {
		mesh.visible = visible && sharedHasSkyboxUniform.value > 0.5;
	}
}

export function applyTransparentFarFadeGLSL(
	worldPosExpr: string,
	colExpr: string,
	alphaExpr: string
): string {
	return `{
		float _farDist = length((${worldPosExpr}).xz - cameraPosition.xz);
		float _farVis = 1.0 - smoothstep(${FAR_FOG_START.toFixed(1)}, ${FAR_FOG_END.toFixed(1)}, _farDist) * step(abs(cameraPosition.y), ${FAR_FOG_MAX_CAM_Y.toFixed(1)});
		if (_farVis <= 0.001) discard;
		${colExpr} *= _farVis;
		${alphaExpr} *= _farVis;
	}`;
}

export function attachFarSkyboxFade<T extends Material>(
	material: T,
	transparentAlphaFade = false
): T {
	const prevOnBeforeCompile = material.onBeforeCompile;
	const prevCacheKey = material.customProgramCacheKey;

	material.customProgramCacheKey = () => {
		const base = prevCacheKey ? prevCacheKey.call(material) : '';
		return `${base}|farSkybox:${transparentAlphaFade ? 'T' : 'O'}`;
	};

	material.onBeforeCompile = (shader, renderer) => {
		if (prevOnBeforeCompile) {
			prevOnBeforeCompile.call(material, shader, renderer);
		}
		shader.uniforms.tFarSkybox = sharedSkyboxUniform;
		shader.uniforms.uHasFarSkybox = sharedHasSkyboxUniform;

		if (!shader.vertexShader.includes('vFarWorldPos')) {
			shader.vertexShader = `varying vec3 vFarWorldPos;\n` + shader.vertexShader;
			shader.vertexShader = shader.vertexShader.replace(
				'#include <project_vertex>',
				`#include <project_vertex>
				{
					vec4 _farWp = vec4(transformed, 1.0);
					#ifdef USE_INSTANCING
						_farWp = instanceMatrix * _farWp;
					#endif
					_farWp = modelMatrix * _farWp;
					vFarWorldPos = _farWp.xyz;
				}`
			);
		}

		if (!shader.fragmentShader.includes('vFarWorldPos')) {
			shader.fragmentShader =
				`${FAR_SKYBOX_UNIFORMS_GLSL}\nvarying vec3 vFarWorldPos;\n` + shader.fragmentShader;
			const fadeBlock = transparentAlphaFade
				? applyTransparentFarFadeGLSL('vFarWorldPos', 'gl_FragColor.rgb', 'gl_FragColor.a')
				: applyOpaqueFarSkyboxGLSL('vFarWorldPos', 'gl_FragColor.rgb');
			const anchor = shader.fragmentShader.includes('#include <tonemapping_fragment>')
				? '#include <tonemapping_fragment>'
				: '#include <colorspace_fragment>';
			shader.fragmentShader = shader.fragmentShader.replace(anchor, `${fadeBlock}\n${anchor}`);
		}
	};

	return material;
}
