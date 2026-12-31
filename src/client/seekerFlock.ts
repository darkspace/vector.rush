/***********************************************************************************
Description: Draws and animates the Seekers, the playful bionic flyers of the Worm Hunt.

The server only decides who each Seeker follows and where a free one roams. The flight of a
following Seeker is made up here from its rider's rendered path: it drifts back, scampers up
beside the rider, weaves across the trail, and dives under the arch of every jump.
***********************************************************************************/

import {
	AdditiveBlending,
	CanvasTexture,
	Color,
	DoubleSide,
	Group,
	MathUtils,
	Mesh,
	MeshBasicMaterial,
	MeshStandardMaterial,
	Object3D,
	RingGeometry,
	type Scene,
	SRGBColorSpace,
	Vector3
} from 'three';
import {
	GRID_SPACING,
	JUMP_LANDING_INTERVAL,
	MAX_SEEKERS,
	SEEKER_BEFRIEND_RADIUS,
	SEEKER_CINEMATIC_GROW_SEC,
	SEEKER_CINEMATIC_PULL_OUT_SEC
} from '../shared/gridDefs.js';
import { type SeekerEvent, type SeekerState } from '../shared/protocol.js';
import { cloneGltfScene } from './assetLoader.js';
import { type SeekerCameraPose } from './cameras.js';
import { type EnergyCircleEndpoints, EnergyCirclePool } from './energyCircles.js';
import { soundFX } from './soundFX.js';

/** A point on a rider's path plus the direction of travel there. */
export interface PathPoint {
	x: number;
	z: number;
	dirX: number;
	dirZ: number;
}

/** The parts of a `Vehicle` a Seeker needs in order to follow it. */
export interface SeekerRiderView {
	readonly position: Vector3;
	readonly speed: number;
	readonly currentColor: Color;
	isAirBorn(): boolean;
	getPathDist(): number;
	samplePath(dist: number, out: PathPoint): void;
	/** World Y height of the vehicle / trail at `dist` along its path history. */
	getHeightAtDist(dist: number): number;
	/** Odometer distance at the visible trailing end of the light trail. */
	getTrailTailDist(): number;
	/** Elapsed seconds in the Seeker trail-lengthening cinematic, or -1 when inactive. */
	getSeekerCinematicElapsedSec(): number;
	/** Launch distance of the jump whose arch is nearest ahead of or around `dist`, or -1. */
	findJumpLaunch(minLandDist: number, maxLaunchDist: number): number;
}

interface SeekerBones {
	root: Object3D;
	head: Object3D;
	ears: Object3D[];
	eyes: Object3D[];
	wings: Object3D[];
	wingTips: Object3D[];
	fins: Object3D[];
	tail: Object3D[];
}

interface RadarBlip {
	id: number;
	gx: number;
	gz: number;
	worldX: number;
	worldZ: number;
	isSpire: boolean;
	color: number;
	hint: string;
}

const MODEL_PATH = 'assets/meshes/seeker.gltf?v=seeker_v1';
const MODEL_SCALE = 0.75;
const FREE_COLOR = new Color(0x7dffe9);
const FREE_COLOR_HEX = 0x7dffe9;
const WHITE = new Color(0xffffff);

const CRUISE_Y = 2.9; // Clears every light trail (1.75 tall)
const ROAM_Y = 4.6;
const DISTRACT_Y = 3.2; // Eye-level hover in front of a Shield Crab
const ARCH_Y = 1.35; // Low enough to pass under a jump's trail
const OVER_ARCH_Y = 6.4; // High enough to pass over one
const BESIDE_LATERAL = 5.4;
const BEHIND_LATERAL = 3.6;
const DUCK_GAP = 6.0; // How far behind a jumping rider it must be to dive under the arch
const ARCH_HALF_SPAN = (JUMP_LANDING_INTERVAL * GRID_SPACING) / 2;
const CROSS_HALF_SPAN = 7.0;
const RING_SHOW_DISTANCE = 80.0;

const _pt: PathPoint = { x: 0, z: 0, dirX: 0, dirZ: 1 };
const _ptAhead: PathPoint = { x: 0, z: 0, dirX: 0, dirZ: 1 };
const _ptBehind: PathPoint = { x: 0, z: 0, dirX: 0, dirZ: 1 };
const _tailPt: PathPoint = { x: 0, z: 0, dirX: 0, dirZ: 1 };
const _target = new Vector3();
const _delta = new Vector3();
const _color = new Color();

// Local offset from Seeker_Tail3 to the animated tail tip between the flukes
const TAIL_TIP_LOCAL_Y = 0.90;
const TAIL_TIP_LOCAL_Z = -1.25;

function approach(current: number, goal: number, maxStep: number): number {
	return current < goal ? Math.min(goal, current + maxStep) : Math.max(goal, current - maxStep);
}

function wrapAngle(a: number): number {
	return Math.atan2(Math.sin(a), Math.cos(a));
}

/** One Seeker: its pooled model plus the state of its flight. */
class SeekerVisual {
	public state: SeekerState | null = null;
	public readonly object: Group;
	public readonly pos = new Vector3();
	public readonly energyEndpoints: EnergyCircleEndpoints = {
		active: false,
		from: new Vector3(),
		to: new Vector3()
	};
	public readonly blip: RadarBlip;

	private readonly index: number;
	private readonly bones: SeekerBones;
	private readonly glowMat: MeshStandardMaterial;
	private readonly wingMat: MeshBasicMaterial;
	private readonly color = FREE_COLOR.clone();
	private wasInCinematic = false;
	private cineFinishedSpin = false;
	private cineDirX = 0;
	private cineDirZ = 1;
	private moteEmitCarry = 0;

	// Flight plan relative to the rider's path
	private gap = 8;
	private side = 1;
	private lateral = BESIDE_LATERAL;
	private lateralVel = 0;
	private beside = true;
	private moodTimer = 0;
	private archLaunch = -1;
	private archEntryLateral = 0;
	private skippedLaunch = -1;
	private seenLaunch = -1;
	private lastDirX = 0;
	private lastDirZ = 0;
	private riderWasAirborne = false;

	// The planned point can jump (turns, being won over); the offset hides that and springs back to zero
	private readonly lastTarget = new Vector3();
	private readonly targetVel = new Vector3();
	private readonly offset = new Vector3();
	private readonly offsetVel = new Vector3();
	private hasTarget = false;
	private planJumped = false;

	private readonly vel = new Vector3();
	private yaw = 0;
	private yawRate = 0;
	private pitch = 0;
	private bank = 0;
	private flapPhase = 0;
	private flapPower = 0.5;
	private swimPhase = 0;
	private time = 0;
	private hopT = 1;
	private hopRoom = 1; // 0 while there is an arch overhead
	private spinT = 1;
	private spinTurns = 1;
	private blinkIn = 2;
	private gloom = 0;
	private headTilt = 0;

	constructor(index: number, wingTexture: CanvasTexture) {
		this.index = index;
		this.time = index * 7.3;
		this.blip = {
			id: 70000 + index,
			gx: 0,
			gz: 0,
			worldX: 0,
			worldZ: 0,
			isSpire: true,
			color: FREE_COLOR_HEX,
			hint: 'JUMP NEAR A SEEKER FOR A LONGER TRAIL'
		};
		this.object = cloneGltfScene(MODEL_PATH);
		this.object.name = `Seeker_${index}`;
		this.object.visible = false;
		this.object.rotation.order = 'YXZ';
		this.object.scale.setScalar(MODEL_SCALE);

		let glow: MeshStandardMaterial | null = null;
		const wing = new MeshBasicMaterial({
			map: wingTexture,
			color: FREE_COLOR,
			transparent: true,
			side: DoubleSide,
			depthWrite: false
		});
		this.object.traverse((child) => {
			const mesh = child as Mesh;
			if (!mesh.isMesh) return;
			mesh.frustumCulled = false; // Skinned bounds do not follow the bones
			const mat = mesh.material as MeshStandardMaterial;
			if (mat.name === 'Mat_SeekerWing') {
				mesh.material = wing;
				mesh.renderOrder = 4;
			} else if (mat.name === 'Mat_SeekerGlow') {
				glow = mat.clone();
				glow.color.set(0x000000); // Pure light: room lighting on top would wash out the color
				mesh.material = glow;
			}
		});
		this.glowMat = glow!;
		this.wingMat = wing;

		const bone = (name: string): Object3D => this.object.getObjectByName(`Seeker_${name}`)!;
		const pair = (name: string): Object3D[] => [bone(`${name}L`), bone(`${name}R`)];
		this.bones = {
			root: bone('Root'),
			head: bone('Head'),
			ears: pair('Ear'),
			eyes: pair('Eye'),
			wings: pair('Wing'),
			wingTips: pair('WingTip'),
			fins: pair('Fin'),
			tail: [bone('Tail1'), bone('Tail2'), bone('Tail3')]
		};
	}

	public clear(): void {
		this.state = null;
		this.object.visible = false;
		this.hasTarget = false;
		this.energyEndpoints.active = false;
		this.wasInCinematic = false;
		this.cineFinishedSpin = false;
		this.moteEmitCarry = 0;
	}

	/** Takes over a server state. `rider` is the player it now follows, if any. */
	public setState(next: SeekerState, rider: SeekerRiderView | null): void {
		const prevOwner = this.state ? this.state.ownerId : 0;
		const prevDistract = this.state?.distractCreatureId ?? 0;
		this.state = next;
		if (next.ownerId !== prevOwner && next.ownerId > 0 && rider) {
			this.startFollowing(rider);
		} else if ((next.distractCreatureId ?? 0) !== prevDistract && (next.distractCreatureId ?? 0) > 0) {
			this.hop();
		}
	}

	private startFollowing(rider: SeekerRiderView): void {
		rider.samplePath(rider.getPathDist(), _pt);
		// Join on whichever side of the rider it already is
		const rel = (this.pos.x - rider.position.x) * -_pt.dirZ + (this.pos.z - rider.position.z) * _pt.dirX;
		this.side = rel >= 0 ? 1 : -1;
		this.lateral = this.side * BESIDE_LATERAL;
		this.lateralVel = 0;
		this.gap = DUCK_GAP;
		this.beside = true;
		this.moodTimer = 5;
		this.archLaunch = -1;
		this.skippedLaunch = -1;
		this.seenLaunch = -1;
		this.hopT = 0; // A happy leap
		this.riderWasAirborne = rider.isAirBorn();
		this.lastDirX = _pt.dirX;
		this.lastDirZ = _pt.dirZ;
	}

	public spin(turns = 1): void {
		this.spinT = 0;
		this.spinTurns = turns;
	}

	public droop(): void {
		this.gloom = 1;
	}

	public fillCameraPose(out: SeekerCameraPose): void {
		out.position.copy(this.pos);
		out.velocity.copy(this.vel);
		out.yaw = this.yaw;
		out.pitch = this.pitch;
		out.bank = this.bank;
		out.gap = this.gap;
		out.lateral = this.lateral;
	}

	public update(dt: number, rider: SeekerRiderView | null, circles: EnergyCirclePool): void {
		const s = this.state;
		if (!s || dt <= 0) {
			this.energyEndpoints.active = false;
			return;
		}
		this.time += dt;
		const cineSec = rider ? rider.getSeekerCinematicElapsedSec() : -1;
		const inCinematic = rider !== null && cineSec >= 0;
		const isGrowingTail =
			inCinematic &&
			cineSec >= SEEKER_CINEMATIC_PULL_OUT_SEC &&
			cineSec < SEEKER_CINEMATIC_PULL_OUT_SEC + SEEKER_CINEMATIC_GROW_SEC;
		const distracting =
			!inCinematic &&
			rider !== null &&
			Boolean(s.distractCreatureId) &&
			s.distractX !== undefined &&
			s.distractZ !== undefined;

		if (!inCinematic && this.wasInCinematic && rider) {
			// Tail growth finished: stop emitting energy and resume flying playfully alongside the vehicle
			this.gap = 3.0;
			this.beside = true;
			this.moodTimer = 5.5;
		}
		if (inCinematic && !this.wasInCinematic) {
			this.cineFinishedSpin = false;
			this.moteEmitCarry = 0;
		}

		if (inCinematic) {
			this.planCinematic(dt, rider!, cineSec);
		} else if (distracting) {
			this.planDistracting(dt, s);
		} else if (rider) {
			this.planFollowing(dt, rider);
		} else {
			this.planRoaming(dt, s);
		}
		this.moveToTarget(dt, inCinematic ? 220.0 : rider && !distracting ? Math.abs(rider.speed) : 0);
		this.updateColor(dt, rider);
		this.animateBody(dt, rider, distracting ? s : null, inCinematic);
		this.object.visible = true;
		this.blip.worldX = this.pos.x;
		this.blip.worldZ = this.pos.z;

		// Emit round energy circles from Seeker's tail tip into the growing trail end ONLY while growing the tail.
		// Once grown, stop emitting and let any in-flight circles finish arriving during the brief hold beat.
		if (rider && inCinematic) {
			this.object.updateMatrixWorld(true);
			this.energyEndpoints.from.set(0, TAIL_TIP_LOCAL_Y, TAIL_TIP_LOCAL_Z);
			this.bones.tail[2].localToWorld(this.energyEndpoints.from);

			const tailDist = rider.getTrailTailDist();
			rider.samplePath(tailDist, _tailPt);
			const targetY = rider.getHeightAtDist(tailDist) + 1.05;
			this.energyEndpoints.to.set(_tailPt.x, targetY, _tailPt.z);

			const tipDist = this.energyEndpoints.from.distanceTo(this.energyEndpoints.to);
			this.energyEndpoints.active = tipDist <= 120.0;
			if (this.energyEndpoints.active && isGrowingTail) {
				if (!this.wasInCinematic) {
					// Pre-seed staggered round circles along the gap so the stream reads immediately
					for (let k = 1; k <= 5; k++) {
						circles.spawn(this.index, rider.currentColor, 1, {
							spread: 0.35,
							lifeSec: 0.42,
							startRadius: 0.65,
							peakRadius: 1.85,
							endRadius: 0.90,
							initialU: k / 6
						});
					}
				}
				const emitRate = 18;
				this.moteEmitCarry += dt * emitRate;
				const emitCount = Math.floor(this.moteEmitCarry);
				if (emitCount > 0) {
					this.moteEmitCarry -= emitCount;
					circles.spawn(this.index, rider.currentColor, Math.min(3, emitCount), {
						spread: 0.35,
						lifeSec: 0.42,
						startRadius: 0.65,
						peakRadius: 1.85,
						endRadius: 0.90
					});
				}
			}
		} else {
			this.energyEndpoints.active = false;
			this.moteEmitCarry = 0;
		}
		this.wasInCinematic = inCinematic;
	}

	/** Sweeps smoothly alongside and just ahead of the growing trail end so its tail tip pours energy into it. */
	private planCinematic(dt: number, rider: SeekerRiderView, cineSec: number): void {
		this.hopRoom = 1;
		const riderDist = rider.getPathDist();
		const tailDist = rider.getTrailTailDist();
		const along = Math.min(riderDist - 0.5, tailDist + 4.8);
		this.gap = Math.max(0.5, riderDist - along);

		rider.samplePath(along, _pt);
		rider.samplePath(Math.min(riderDist, along + 4), _ptAhead);
		rider.samplePath(Math.max(tailDist, along - 4), _ptBehind);
		let dirX = _pt.dirX;
		let dirZ = _pt.dirZ;
		let px = _pt.x;
		let pz = _pt.z;
		const chordX = _ptAhead.x - _ptBehind.x;
		const chordZ = _ptAhead.z - _ptBehind.z;
		const chord = Math.hypot(chordX, chordZ);
		if (chord > 0.5 && chord < 20) {
			dirX = chordX / chord;
			dirZ = chordZ / chord;
			px = (_ptAhead.x + _ptBehind.x + 2 * _pt.x) * 0.25;
			pz = (_ptAhead.z + _ptBehind.z + 2 * _pt.z) * 0.25;
		}
		this.cineDirX = dirX;
		this.cineDirZ = dirZ;
		const lateral = this.side * (3.3 + 0.5 * Math.sin(this.time * 3.4));
		const y = rider.getHeightAtDist(along) + 2.85 + Math.sin(this.time * 4.2) * 0.35;
		_target.set(px - dirZ * lateral, y, pz + dirX * lateral);

		const growing = cineSec >= SEEKER_CINEMATIC_PULL_OUT_SEC && cineSec < SEEKER_CINEMATIC_PULL_OUT_SEC + SEEKER_CINEMATIC_GROW_SEC;
		if (!growing && cineSec >= SEEKER_CINEMATIC_PULL_OUT_SEC + SEEKER_CINEMATIC_GROW_SEC && !this.cineFinishedSpin) {
			this.cineFinishedSpin = true;
			this.spin(1);
			this.hop();
		}
		this.flapPower = MathUtils.damp(this.flapPower, growing ? 0.92 : 0.72, 7, dt);
	}

	/** Hovers in one fixed spot in front of a Shield Crab to hold its gaze. */
	private planDistracting(dt: number, s: SeekerState): void {
		this.hopRoom = 1;
		_target.set(s.distractX!, DISTRACT_Y + Math.sin(this.time * 3.0) * 0.45, s.distractZ!);
		this.flapPower = MathUtils.damp(this.flapPower, 0.78, 5, dt);
	}

	private planRoaming(dt: number, s: SeekerState): void {
		this.hopRoom = 1;
		s.legElapsedSec = Math.min(s.legDurationSec, s.legElapsedSec + dt);
		const u = s.legElapsedSec / s.legDurationSec;
		_target.set(
			s.fromX + (s.toX - s.fromX) * u,
			ROAM_Y + Math.sin(this.time * 1.3) * 0.7,
			s.fromZ + (s.toZ - s.fromZ) * u
		);
		this.flapPower = MathUtils.damp(this.flapPower, 0.45, 3, dt);
	}

	/** Picks this frame's spot along (`gap`), across (`lateral`) and above the rider's path. */
	private planFollowing(dt: number, rider: SeekerRiderView): void {
		const speed = Math.abs(rider.speed);
		const riderDist = rider.getPathDist();
		const stopped = speed < 1.5;

		// Is a jump's arch ahead (or are we inside one)?
		let along = riderDist - this.gap;
		const launch = rider.findJumpLaunch(along - CROSS_HALF_SPAN + ARCH_HALF_SPAN, along + 40);
		const mid = launch + ARCH_HALF_SPAN;
		if (this.archLaunch >= 0 && (launch !== this.archLaunch || along >= mid + CROSS_HALF_SPAN)) {
			// Through: it is now on the other side
			this.archLaunch = -1;
			this.side = -this.side;
		}
		// Still swinging in from somewhere else (just won over): leap past this one instead of clipping it
		// ...or in the middle of changing sides, too close to the arch to finish
		const isNew = launch !== this.seenLaunch;
		if (
			launch >= 0 &&
			this.archLaunch !== launch &&
			((along > mid - CROSS_HALF_SPAN && this.offset.lengthSq() > 2.25) ||
				(isNew && along > mid - 14 && Math.abs(this.lateral) < 2.0))
		) {
			this.skippedLaunch = launch;
		}
		const archAhead = launch >= 0 && launch !== this.skippedLaunch && along < mid + CROSS_HALF_SPAN;
		// Only change sides where the trail is flat
		const maySwitch = rider.findJumpLaunch(along - 8, along + 40) < 0;
		if (archAhead && isNew) {
			// Settle on one side before the trail starts to rise
			this.seenLaunch = launch;
			this.side = this.lateral + this.lateralVel * 0.15 >= 0 ? 1 : -1;
		}

		// The rider turned: get out of the way if that was towards us
		rider.samplePath(riderDist, _pt);
		const turn = _pt.dirX * -this.lastDirZ + _pt.dirZ * this.lastDirX;
		if (Math.abs(turn) > 0.5 && this.gap < 9 && Math.sign(turn) === Math.sign(this.lateral) && maySwitch) {
			this.side = -Math.sign(turn);
			this.hop();
		}
		this.lastDirX = _pt.dirX;
		this.lastDirZ = _pt.dirZ;

		// Alternate between playing beside the rider and hanging back
		this.moodTimer -= dt;
		if (this.moodTimer <= 0) {
			this.beside = !this.beside;
			this.moodTimer = this.beside ? 5 + Math.random() * 3 : 4 + Math.random() * 3;
			if (maySwitch && Math.random() < 0.6) this.side = -this.side;
		}

		// Fall back up to 15% slower than the rider, then scamper to catch up
		let gapGoal = this.beside || stopped ? 1.5 + 1.5 * Math.sin(this.time * 0.9) : 20 + 6 * Math.sin(this.time * 0.7);
		let fallRate = speed * 0.15 + 1.0;
		const airborne = rider.isAirBorn();
		if (airborne && !this.riderWasAirborne && this.gap > 9) this.hop();
		this.riderWasAirborne = airborne;

		// Hold back far enough to dive through the arch behind the rider
		if (archAhead) {
			gapGoal = Math.max(DUCK_GAP, this.gap);
			fallRate = speed * 0.75 + 2.0;
		}
		const scamperRate = speed * 0.45 + 5.0;
		const prevGap = this.gap;
		this.gap = approach(this.gap, gapGoal, (gapGoal > this.gap ? fallRate : scamperRate) * dt);
		along = riderDist - this.gap;

		let y = CRUISE_Y + Math.sin(this.time * 2.1) * 0.35;
		this.hopRoom = 1;
		if (archAhead) {
			this.hopRoom = MathUtils.smoothstep(Math.abs(along - mid), 4.0, 11.0);
			y = MathUtils.lerp(y, ARCH_Y, 1 - MathUtils.smoothstep(Math.abs(along - mid), 3.5, 8.0));
		}
		if (launch >= 0 && launch === this.skippedLaunch) {
			y = MathUtils.lerp(y, OVER_ARCH_Y, 1 - MathUtils.smoothstep(Math.abs(along - mid), 7.0, 13.0));
		}
		const inCrossing = archAhead && along > mid - CROSS_HALF_SPAN;
		if (inCrossing) {
			// Swoop through the arch: from one side of the trail to the other, lowest at its middle
			if (this.archLaunch !== launch) {
				this.archLaunch = launch;
				this.archEntryLateral = this.lateral - this.side * BEHIND_LATERAL;
			}
			const c = MathUtils.clamp((along - mid) / CROSS_HALF_SPAN, -1, 1);
			const prevLateral = this.lateral;
			this.lateral =
				this.side * BEHIND_LATERAL * -(1.5 * c - 0.5 * c * c * c) +
				this.archEntryLateral * Math.exp(-(c + 1) * 5);
			this.lateralVel = MathUtils.clamp((this.lateral - prevLateral) / dt, -30, 30);
		} else {
			const weave = this.beside || stopped ? BESIDE_LATERAL : BEHIND_LATERAL + 1.6 * Math.sin(this.time * 1.7);
			const goal = this.side * weave;
			const k = 4.5;
			this.lateralVel += (k * k * (goal - this.lateral) - 2 * k * this.lateralVel) * dt;
			this.lateral += this.lateralVel * dt;
		}

		// Average the path a little so that corners become curves
		rider.samplePath(along, _pt);
		rider.samplePath(along + 6, _ptAhead);
		rider.samplePath(along - 6, _ptBehind);
		let dirX = _pt.dirX;
		let dirZ = _pt.dirZ;
		let px = _pt.x;
		let pz = _pt.z;
		const chordX = _ptAhead.x - _ptBehind.x;
		const chordZ = _ptAhead.z - _ptBehind.z;
		const chord = Math.hypot(chordX, chordZ);
		if (chord > 0.5 && chord < 20) {
			dirX = chordX / chord;
			dirZ = chordZ / chord;
			px = (_ptAhead.x + _ptBehind.x + 2 * _pt.x) * 0.25;
			pz = (_ptAhead.z + _ptBehind.z + 2 * _pt.z) * 0.25;
		}
		_target.set(px - dirZ * this.lateral, y, pz + dirX * this.lateral);

		const gapSpeed = (prevGap - this.gap) / dt;
		const effort = inCrossing ? 0.1 : MathUtils.clamp(0.4 + gapSpeed * 0.06, 0.12, 1);
		this.flapPower = MathUtils.damp(this.flapPower, effort, 6, dt);
	}

	private hop(): void {
		if (this.hopT >= 1) this.hopT = 0;
	}

	private moveToTarget(dt: number, riderSpeed: number): void {
		if (!this.hasTarget) {
			this.hasTarget = true;
			this.lastTarget.copy(_target);
			this.targetVel.set(0, 0, 0);
			this.offset.set(0, 0, 0);
			this.offsetVel.set(0, 0, 0);
			this.pos.copy(_target);
			this.vel.set(0, 0, 0);
		}

		// Turn any sudden change of plan into an offset, so that the Seeker itself never teleports
		_delta.copy(_target).sub(this.lastTarget).addScaledVector(this.targetVel, -dt);
		const jumped = _delta.length();
		if (jumped > 150) {
			this.offset.set(0, 0, 0); // Its rider crossed the city's edge: cross with them
		} else if (
			jumped > 0.35 + riderSpeed * dt * 0.6 &&
			(!this.planJumped || _target.distanceTo(this.lastTarget) > (riderSpeed * 4 + 40) * dt)
		) {
			this.offset.sub(_delta);
			this.planJumped = true;
		} else {
			// Right after a jump this also picks up the plan's new direction
			this.targetVel.copy(_target).sub(this.lastTarget).divideScalar(dt);
			this.planJumped = false;
		}
		this.lastTarget.copy(_target);
		const k = 5;
		this.offsetVel.addScaledVector(this.offset, -k * k * dt).multiplyScalar(1 / (1 + 2 * k * dt));
		this.offset.addScaledVector(this.offsetVel, dt);

		const hopY = this.hopT < 1 ? Math.sin(this.hopT * Math.PI) * 1.8 * this.hopRoom : 0;
		this.hopT = Math.min(1, this.hopT + dt / 0.6);

		_target.add(this.offset);
		_target.y = Math.max(1.0, _target.y + hopY);
		if (jumped <= 150) {
			_delta.copy(_target).sub(this.pos).divideScalar(dt);
			this.vel.lerp(_delta, 1 - Math.exp(-14 * dt));
		}
		this.pos.copy(_target);
	}

	private updateColor(dt: number, rider: SeekerRiderView | null): void {
		_color.copy(rider ? rider.currentColor : FREE_COLOR);
		this.color.lerp(_color, 1 - Math.exp(-5 * dt));
		// Dark rider colors still need to read as light
		_color.copy(this.color).lerp(WHITE, 0.12);
		this.glowMat.emissive.copy(_color);
		this.glowMat.emissiveIntensity = 1.35 * (1 - 0.6 * this.gloom);
		this.wingMat.color.copy(_color).multiplyScalar(1.15 * (1 - 0.4 * this.gloom));
	}

	private animateBody(
		dt: number,
		rider: SeekerRiderView | null,
		distracting: SeekerState | null = null,
		inCinematic = false
	): void {
		const b = this.bones;
		const flatSpeed = Math.hypot(this.vel.x, this.vel.z);
		const lookCrab =
			distracting !== null && distracting.distractLookX !== undefined && distracting.distractLookZ !== undefined;

		// Face where it is going, forward along the trail during the lengthen cinematic (tail tip aimed at growing end),
		// the crab it is distracting, or its rider when they have stopped
		let wantYaw = this.yaw;
		let watching = false;
		if (inCinematic) {
			wantYaw = Math.atan2(this.cineDirX, this.cineDirZ);
			watching = true;
		} else if (flatSpeed > 3.0) {
			wantYaw = Math.atan2(this.vel.x, this.vel.z);
		} else if (lookCrab) {
			wantYaw = Math.atan2(distracting!.distractLookX! - this.pos.x, distracting!.distractLookZ! - this.pos.z);
			watching = true;
		} else if (rider) {
			wantYaw = Math.atan2(rider.position.x - this.pos.x, rider.position.z - this.pos.z);
			watching = true;
		}
		const yawStep = wrapAngle(wantYaw - this.yaw) * (1 - Math.exp(-(watching ? 4 : 10) * dt));
		this.yaw = wrapAngle(this.yaw + yawStep);
		this.yawRate = MathUtils.damp(this.yawRate, yawStep / dt, 8, dt);
		this.pitch = MathUtils.damp(this.pitch, watching ? 0 : -Math.atan2(this.vel.y, Math.max(6, flatSpeed)) * 0.8, 8, dt);
		this.bank = MathUtils.damp(this.bank, MathUtils.clamp(-this.yawRate * 0.22, -0.8, 0.8), 7, dt);
		this.object.position.copy(this.pos);
		this.object.rotation.set(this.pitch, this.yaw, this.bank);

		// Barrel roll
		if (this.spinT < 1) {
			this.spinT = Math.min(1, this.spinT + dt / (0.65 * this.spinTurns));
			const e = this.spinT * this.spinT * (3 - 2 * this.spinT);
			b.root.rotation.z = e * Math.PI * 2 * this.spinTurns;
		} else {
			b.root.rotation.z = 0;
		}
		this.gloom = MathUtils.damp(this.gloom, 0, 0.7, dt);

		// Wings: busy when hurrying, a held glide when drifting back or ducking
		this.flapPhase += dt * (7 + 15 * this.flapPower);
		const beat = 0.12 + 0.55 * this.flapPower;
		const flap = Math.sin(this.flapPhase) * beat - 0.12;
		const tip = Math.sin(this.flapPhase - 1.1) * beat * 0.8;
		this.swimPhase += dt * (3 + flatSpeed * 0.22);
		for (let i = 0; i < 2; i++) {
			const sgn = i === 0 ? 1 : -1;
			b.wings[i].rotation.set(0, sgn * -0.12 * this.flapPower, sgn * flap);
			b.wingTips[i].rotation.z = sgn * tip;
			b.fins[i].rotation.z = sgn * Math.sin(this.swimPhase * 1.3 + i) * 0.25;
			// Ears perk up when it plays and sink when it has just lost its rider
			b.ears[i].rotation.set(
				-0.25 * this.gloom + Math.sin(this.time * 2.3 + i * 1.7) * 0.06,
				0,
				sgn * (-0.75 * this.gloom + Math.sin(this.time * 1.9 + i) * 0.07)
			);
		}

		// Tail: a travelling wave that also trails behind turns
		const lean = MathUtils.clamp(this.yawRate * 0.1, -0.35, 0.35);
		for (let i = 0; i < b.tail.length; i++) {
			b.tail[i].rotation.set(
				Math.sin(this.swimPhase * 0.7 - i * 0.8) * 0.07 + 0.12 * this.gloom,
				Math.sin(this.swimPhase - i * 0.9) * (0.16 + i * 0.05) + lean,
				0
			);
		}

		// Head: look at the distracted crab or the rider, with a curious tilt while hovering still
		let lookYaw = Math.sin(this.time * 0.8) * 0.3;
		let lookPitch = 0.05 + 0.35 * this.gloom;
		if (lookCrab) {
			_delta.set(distracting!.distractLookX! - this.pos.x, 2.0 - this.pos.y, distracting!.distractLookZ! - this.pos.z);
			lookYaw = MathUtils.clamp(wrapAngle(Math.atan2(_delta.x, _delta.z) - this.yaw), -0.75, 0.75);
			lookPitch = MathUtils.clamp(-Math.atan2(_delta.y, Math.hypot(_delta.x, _delta.z) + 2), -0.4, 0.5);
		} else if (rider) {
			_delta.copy(rider.position).sub(this.pos);
			lookYaw = MathUtils.clamp(wrapAngle(Math.atan2(_delta.x, _delta.z) - this.yaw), -0.75, 0.75);
			lookPitch = MathUtils.clamp(-Math.atan2(_delta.y + 1.5, Math.hypot(_delta.x, _delta.z) + 2), -0.4, 0.5);
		}
		const tiltGoal = watching ? (Math.sin(this.time * 0.9) > 0 ? 0.42 : -0.42) : 0;
		this.headTilt = MathUtils.damp(this.headTilt, tiltGoal, 6, dt);
		b.head.rotation.set(
			MathUtils.damp(b.head.rotation.x, lookPitch - this.pitch * 0.5, 7, dt),
			MathUtils.damp(b.head.rotation.y, lookYaw, 7, dt),
			this.headTilt - this.bank * 0.5
		);

		this.blinkIn -= dt;
		if (this.blinkIn < -0.13) this.blinkIn = 1.5 + Math.random() * 3.5;
		const open = this.blinkIn < 0 ? 0.12 : 1 - 0.45 * this.gloom;
		b.eyes[0].scale.y = open;
		b.eyes[1].scale.y = open;
	}
}

/** Translucent wing skin: bright ribs and rim over a faint cell pattern (u: root to tip, v: front to back). */
export function createWingTexture(): CanvasTexture {
	const size = 128;
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	const ctx = canvas.getContext('2d')!;
	ctx.clearRect(0, 0, size, size);
	ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
	ctx.fillRect(0, 0, size, size);
	ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
	ctx.lineWidth = 1.2;
	const cell = 16;
	for (let row = 0; row <= size / cell; row++) {
		for (let col = 0; col <= size / cell; col++) {
			const cx = col * cell + (row % 2) * (cell / 2);
			const cy = row * cell;
			ctx.beginPath();
			for (let k = 0; k <= 6; k++) {
				const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
				ctx.lineTo(cx + Math.cos(a) * cell * 0.58, cy + Math.sin(a) * cell * 0.58);
			}
			ctx.stroke();
		}
	}
	ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
	ctx.fillRect(0, 0, size, 7);
	ctx.fillRect(0, size - 7, size, 7);
	ctx.fillRect(size - 7, 0, 7, size);
	const tex = new CanvasTexture(canvas);
	tex.colorSpace = SRGBColorSpace;
	return tex;
}

export class SeekerFlock {
	private readonly group = new Group();
	private readonly visuals: SeekerVisual[] = [];
	private readonly rings: Mesh[] = [];
	private readonly ringMats: MeshBasicMaterial[] = [];
	private readonly energyCircles = new EnergyCirclePool(120);
	private hiddenPovPlayerId = 0;
	private time = 0;

	constructor(
		scene: Scene,
		private readonly getRider: (playerId: number) => SeekerRiderView | null
	) {
		this.group.name = 'Seekers';
		this.group.add(this.energyCircles.mesh);
		const wingTexture = createWingTexture();
		const ringGeom = new RingGeometry(SEEKER_BEFRIEND_RADIUS - 0.35, SEEKER_BEFRIEND_RADIUS, 72);
		ringGeom.rotateX(-Math.PI * 0.5);
		for (let i = 0; i < MAX_SEEKERS; i++) {
			const visual = new SeekerVisual(i, wingTexture);
			this.visuals.push(visual);
			this.group.add(visual.object);
			const mat = new MeshBasicMaterial({
				color: FREE_COLOR,
				transparent: true,
				opacity: 0,
				blending: AdditiveBlending,
				depthWrite: false
			});
			const ring = new Mesh(ringGeom, mat);
			ring.position.y = 0.12;
			ring.renderOrder = 3;
			ring.visible = false;
			this.rings.push(ring);
			this.ringMats.push(mat);
			this.group.add(ring);
		}
		scene.add(this.group);
	}

	/** Applies the server's list. `events` is only given for live updates and drives sounds and reactions. */
	public sync(states: readonly SeekerState[], events: readonly SeekerEvent[] = []): void {
		for (let i = 0; i < this.visuals.length; i++) {
			const visual = this.visuals[i];
			const next = states.find((s) => s.id === i);
			if (!next) {
				visual.clear();
				continue;
			}
			visual.setState({ ...next }, next.ownerId > 0 ? this.getRider(next.ownerId) : null);
		}
		for (let i = 0; i < events.length; i++) {
			const visual = this.visuals[events[i].seekerId];
			if (!visual?.state) continue;
			if (events[i].reason === 'befriend') {
				visual.spin(2);
				soundFX.playSeekerBefriend(visual.pos);
			} else if (events[i].reason === 'lost') {
				visual.droop();
				soundFX.playSeekerLost(visual.pos);
			} else if (events[i].reason === 'distract') {
				soundFX.playSeekerChirp(visual.pos);
			}
		}
	}

	public clear(): void {
		this.sync([]);
		this.energyCircles.clear();
	}

	public isFollowing(playerId: number): boolean {
		return playerId > 0 && this.visuals.some((v) => v.state?.ownerId === playerId);
	}

	/** Copies the world pose of the Seeker following `playerId` into `out`. Returns false if none is active/following. */
	public getFollowingSeekerPose(playerId: number, out: SeekerCameraPose): boolean {
		if (!this.group.visible || playerId <= 0) return false;
		const visual = this.visuals.find((v) => v.state !== null && v.state.ownerId === playerId);
		if (!visual) return false;
		visual.fillCameraPose(out);
		return true;
	}

	/** Hides only the Seeker following `playerId` (0 = show all) so first-person Seeker POV never clips its own mesh. */
	public setHiddenPovPlayerId(playerId: number): void {
		const nextId = playerId > 0 ? playerId : 0;
		if (nextId === this.hiddenPovPlayerId) return;
		this.hiddenPovPlayerId = nextId;
		for (let i = 0; i < this.visuals.length; i++) {
			const v = this.visuals[i];
			if (!v.state) continue;
			v.object.visible = !(this.hiddenPovPlayerId > 0 && v.state.ownerId === this.hiddenPovPlayerId);
		}
	}

	public hasFreeSeeker(): boolean {
		return this.visuals.some((v) => v.state !== null && v.state.ownerId === 0);
	}

	/** A worm was caught or its spire collected: the Seeker of `playerId`, if any, rolls with joy. */
	public celebrate(playerId: number): void {
		const visual = this.visuals.find((v) => v.state !== null && v.state.ownerId === playerId);
		if (!visual || playerId <= 0) return;
		visual.spin(1);
		soundFX.playSeekerChirp(visual.pos);
	}

	/** The rider with a Seeker closest to a point, or 0 (a lassoed worm does not say who caught it). */
	public getNearestFollowedPlayer(x: number, z: number, maxDist: number): number {
		let best = 0;
		let bestD = maxDist;
		for (const v of this.visuals) {
			if (!v.state || v.state.ownerId <= 0) continue;
			const rider = this.getRider(v.state.ownerId);
			if (!rider) continue;
			const d = Math.hypot(rider.position.x - x, rider.position.z - z);
			if (d < bestD) {
				bestD = d;
				best = v.state.ownerId;
			}
		}
		return best;
	}

	/** Free Seekers for the radar, for a player who still `needsOne`. The entries keep moving with them. */
	public getRadarBlips(viewPlayerId: number, needsOne: boolean): RadarBlip[] {
		if (!needsOne || this.isFollowing(viewPlayerId)) return [];
		return this.visuals.filter((v) => v.state !== null && v.state.ownerId === 0).map((v) => v.blip);
	}

	/** Call after the vehicles have moved this frame. */
	public update(dt: number, viewPlayerId: number, active: boolean): void {
		this.group.visible = active;
		if (!active) {
			this.energyCircles.clear();
			return;
		}
		this.time += dt;
		const viewer = this.getRider(viewPlayerId);
		const wantsRing = viewer !== null && !this.isFollowing(viewPlayerId);
		for (let i = 0; i < this.visuals.length; i++) {
			const v = this.visuals[i];
			const ownerRider = v.state && v.state.ownerId > 0 ? this.getRider(v.state.ownerId) : null;
			v.update(dt, ownerRider, this.energyCircles);
			if (v.state && this.hiddenPovPlayerId > 0 && v.state.ownerId === this.hiddenPovPlayerId) {
				v.object.visible = false;
			}

			// Faint circle on the floor: jump inside it to win this Seeker over
			let opacity = 0;
			if (wantsRing && v.state && v.state.ownerId === 0) {
				const d = Math.hypot(viewer!.position.x - v.pos.x, viewer!.position.z - v.pos.z);
				opacity = (0.4 + 0.15 * Math.sin(this.time * 4)) * (1 - MathUtils.smoothstep(d, RING_SHOW_DISTANCE * 0.6, RING_SHOW_DISTANCE));
			}
			this.rings[i].visible = opacity > 0.01;
			this.ringMats[i].opacity = opacity;
			this.rings[i].position.x = v.pos.x;
			this.rings[i].position.z = v.pos.z;
		}
		this.energyCircles.update(dt, (idx) => this.visuals[idx]?.energyEndpoints ?? null);
	}
}
