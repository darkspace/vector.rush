/***********************************************************************************
Description: Shared visual contract for pluggable vehicle models (Prototype,
Interceptor, Spectrum, etc.) used identically by in-game Vehicle instances and
the Intro title screen diorama.
***********************************************************************************/

import { Color, Group, Mesh } from 'three';

export interface VehicleVisualUpdateParams {
	/** Elapsed frame delta in seconds. */
	dt: number;
	/** Signed planar travel distance along vehicle forward axis (+Z) since previous frame. */
	forwardDistDelta: number;
	/** Current world speed in units/sec. */
	speed: number;
	/** Vehicle's speedpad-boosted reference speed (m/s) for linear thrust-vectoring interpolation. */
	maxBoostedSpeed?: number;
	/** True when boosted by a speedpad. */
	boosted: boolean;
	/** True when parked in the Intro idle diorama. */
	isIdle?: boolean;
	/** True while vehicle is currently materializing. */
	isMaterializing?: boolean;
	/** Current materialization fraction 0..1. */
	materializeFraction?: number;
	/** Decaying signed turn impulse (+1 = left turn, -1 = right turn, 0 = straight). */
	turnImpulse?: number;
	/** Decaying signed strafe impulse (+1 = left strafe, -1 = right strafe, 0 = none). */
	strafeImpulse?: number;
	/** True while the vehicle is airborne in a jump arc. */
	isAirBorn?: boolean;
	/** True while rewinding backward along the trail. */
	isRewinding?: boolean;
	/** True while the player is actively braking/slowing down. */
	braking?: boolean;
	/** Local yaw angle (radians, 0 = +Z forward) pointing toward the current objective, or null if none. */
	objectiveLocalYaw?: number | null;
}

export interface VehicleVisualInstance {
	/** Root group containing solid vehicle meshes. */
	solidGroup: Group;
	/** Root group containing wireframe/holographic overlay meshes shown during materialization. */
	wireGroup: Group;
	/** All solid meshes used by derez triangle-shatter collector. */
	solidMeshes: Mesh[];
	/** Update player neon/accent color dynamically. */
	setColor(color: Color): void;
	/** Update materialization progress 0..1 (syncs shader slice / drawRange / wireframe). */
	setMaterialize(fraction: number): void;
	/** Advance per-frame animation (wheel spin, audio uniforms, core rotor, thruster glow). */
	update(params: VehicleVisualUpdateParams): void;
	/** Preview turntable spin helper (sets rotation.y, ensures full solid visibility). */
	setPreviewRotation(angleRad: number): void;
	/** Reset wheel/model pose & preview orientation to neutral. */
	resetPose(): void;
	/** Dispose per-instance GPU resources without disposing shared cached BufferGeometries. */
	dispose(): void;
}
