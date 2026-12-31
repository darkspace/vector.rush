/***********************************************************************************
Description: The walking creatures of Worm Hunt round 4: the giant Strider and the Shield
Crab. The server decides which cell each Strider foot stands on and where a crab turns its
shield; legs, balance and breathing follow from that here.
***********************************************************************************/

import { MathUtils, Mesh, type MeshBasicMaterial, type Object3D, RingGeometry, Vector3 } from 'three';
import {
	CRAB_BACK_ANGLE,
	CRAB_STEP_SEC,
	CRAB_TURN_RATE,
	type CrabState,
	CREATURE_BEATEN_SEC,
	angleDelta,
	STRIDER_COLLAPSE_SEC,
	STRIDER_LAND_SEC,
	STRIDER_LIFT_SEC,
	type StriderState
} from '../../shared/creatureDefs.js';
import { gridToWorld } from '../../shared/gridDefs.js';
import {
	type CreatureBlip,
	type CreatureContext,
	CreatureVisual,
	createBlip,
	createCreatureModel,
	createFloorMaterial,
	DROP_HEIGHT,
	ease,
	LandingMarker,
	TwoBoneLeg,
	wrapAngle
} from './creatureRig.js';

const _v = new Vector3();
const _hip = new Vector3();
const _end = new Vector3();
const _pole = new Vector3();
const _mid = new Vector3();
const _yAxis = new Vector3(0, 1, 0);

// --------------------------------------------------------------------------------
// Strider
// --------------------------------------------------------------------------------

/** Twice the size of its concept art: its back is 34 units up and its feet stand 20 units apart. */
const STRIDER_SCALE = 2;
const STRIDER_BODY_Y = 14; // In model units, like the ones below
const STRIDER_ANKLE_Y = 3.2;
const STRIDER_STEP_HEIGHT = 9; // World units
const STRIDER_HOVER_HEIGHT = 5;
const LOOP_HINT_DISTANCE = 75;

/** Outline of the smallest loop of trail that locks a foot (the four lanes around it). */
const sLoopSquare = new RingGeometry((5 - 0.45) * Math.SQRT2, 5 * Math.SQRT2, 4, 1, Math.PI / 4).rotateX(-Math.PI * 0.5);

export class StriderVisual extends CreatureVisual<StriderState> {
	public readonly kind = 'strider';
	private readonly model = createCreatureModel('strider');
	private readonly body = this.model.bone('Body');
	private readonly head = this.model.bone('Head');
	private readonly jaw = this.model.bone('Jaw');
	private readonly tail = [this.model.bone('Tail1'), this.model.bone('Tail2'), this.model.bone('Tail3')];
	private readonly feet: Object3D[] = [];
	private readonly legs: TwoBoneLeg[] = [];
	private readonly restHips: Vector3[] = [];
	private readonly footPos = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
	private readonly footIce = [0, 0, 0, 0];
	private readonly markers: LandingMarker[] = [];
	private readonly loops: Mesh[] = [];
	private readonly loopMats: MeshBasicMaterial[] = [];
	private readonly openFeet: CreatureBlip[] = [];
	private readonly center = new Vector3();
	private yaw = 0;
	private height = STRIDER_BODY_Y;
	private jolt = 0; // Sinks into its knees after each step
	private placed = false;

	constructor() {
		super();
		this.object.add(this.model.object);
		this.model.object.scale.setScalar(STRIDER_SCALE);
		for (let i = 0; i < 4; i++) {
			const hip = this.model.bone(`Hip${i}`);
			const foot = this.model.bone(`Foot${i}`);
			this.feet.push(foot);
			this.restHips.push(hip.position.clone());
			this.legs.push(new TwoBoneLeg(hip, this.model.bone(`Knee${i}`), foot.position.clone().setY(STRIDER_ANKLE_Y)));
			this.blips.push(createBlip(0x35ffb0));
			const marker = new LandingMarker(0x35ffb0);
			this.markers.push(marker);
			const mat = createFloorMaterial(0xff6a2a);
			const loop = new Mesh(sLoopSquare, mat);
			loop.position.y = 0.1;
			loop.renderOrder = 3;
			this.loops.push(loop);
			this.loopMats.push(mat);
			this.object.add(marker.mesh, loop);
		}
	}

	public override begin(state: StriderState): void {
		super.begin(state);
		this.placed = false;
		this.height = STRIDER_BODY_Y;
		this.jolt = 0;
		this.footIce.fill(0);
	}

	public override getObjectives(): readonly CreatureBlip[] {
		const s = this.state;
		this.openFeet.length = 0;
		if (s && s.beatenSec < 0) {
			for (let i = 0; i < 4; i++) if (s.feet[i].phase !== 'locked') this.openFeet.push(this.blips[i]);
		}
		return this.openFeet;
	}

	/** A foot just came down. */
	public stomp(foot: number, out: Vector3): void {
		this.jolt = 1;
		out.copy(this.footPos[foot]);
	}

	public update(dt: number, ctx: CreatureContext): void {
		const s = this.state!;
		const arrival = this.getArrival();
		const drop = DROP_HEIGHT * (1 - arrival);
		this.model.object.visible = s.ageSec >= s.delaySec;
		const collapse = s.beatenSec >= 0 ? s.beatenSec / STRIDER_COLLAPSE_SEC : 0;
		const t = ctx.time;

		// Feet
		_mid.set(0, 0, 0);
		let locked = 0;
		for (let i = 0; i < 4; i++) {
			const f = s.feet[i];
			f.phaseSec += dt;
			const p = this.footPos[i];
			const toX = gridToWorld(f.gx);
			const toZ = gridToWorld(f.gz);
			let y = 0;
			let x = toX;
			let z = toZ;
			if (f.phase === 'lifting') {
				const u = f.phaseSec / STRIDER_LIFT_SEC;
				const move = ease((u - 0.15) / 0.8);
				x = MathUtils.lerp(gridToWorld(f.fromGX), toX, move);
				z = MathUtils.lerp(gridToWorld(f.fromGZ), toZ, move);
				y = u < 0.5 ? STRIDER_STEP_HEIGHT * ease(u * 2) : MathUtils.lerp(STRIDER_STEP_HEIGHT, STRIDER_HOVER_HEIGHT, ease(u * 2 - 1));
			} else if (f.phase === 'landing') {
				const u = Math.min(1, f.phaseSec / STRIDER_LAND_SEC);
				y = STRIDER_HOVER_HEIGHT * (1 - u * u);
			}
			if (!this.placed) p.set(x, y, z);
			// Following closely rather than exactly hides late or early messages
			p.x = MathUtils.damp(p.x, x, 18, dt);
			p.z = MathUtils.damp(p.z, z, 18, dt);
			p.y = MathUtils.damp(p.y, y, 24, dt);
			_mid.addScaledVector(p, 0.25);

			const isLocked = f.phase === 'locked';
			if (isLocked) locked++;
			this.footIce[i] = MathUtils.damp(this.footIce[i], isLocked ? 1 : 0, 6, dt);
			this.setBlip(this.blips[i], i, p.x, p.z, "LOOP A STRIDER'S FOOT TO LOCK ITS LEG");
			this.markers[i].update(toX, toZ, s.beatenSec >= 0 ? 1 : arrival, 3.4, t);
			const loop = this.loops[i];
			let opacity = 0;
			if (arrival >= 1 && s.beatenSec < 0 && ctx.viewer && f.phase === 'planted') {
				const d = Math.hypot(ctx.viewer.position.x - toX, ctx.viewer.position.z - toZ);
				opacity = (0.34 + 0.16 * Math.sin(t * 4 + i)) * (1 - MathUtils.smoothstep(d, LOOP_HINT_DISTANCE * 0.6, LOOP_HINT_DISTANCE));
			}
			this.loopMats[i].opacity = MathUtils.damp(this.loopMats[i].opacity, opacity, 8, dt);
			loop.visible = this.loopMats[i].opacity > 0.01;
			loop.position.x = toX;
			loop.position.z = toZ;
		}
		this.model.fx.parts.fromArray(this.footIce);

		// The body hangs between them, a little toward the feet that carry it
		const fp = this.footPos;
		const yaw = Math.atan2(fp[0].x + fp[1].x - fp[2].x - fp[3].x, fp[0].z + fp[1].z - fp[2].z - fp[3].z);
		if (!this.placed) {
			this.center.copy(_mid);
			this.yaw = yaw;
		}
		this.placed = true;
		_mid.y = 0;
		this.center.lerp(_mid, 1 - Math.exp(-2.6 * dt));
		this.yaw = wrapAngle(this.yaw + wrapAngle(yaw - this.yaw) * (1 - Math.exp(-2.2 * dt)));
		this.jolt = Math.max(0, this.jolt - dt * 1.6);
		const struggle = locked > 0 && collapse === 0 ? locked / 4 : 0;
		let want = STRIDER_BODY_Y - 0.8 * locked - 0.7 * Math.sin(this.jolt * Math.PI) + 0.25 * Math.sin(t * 1.1);
		if (collapse > 0) want = MathUtils.lerp(STRIDER_BODY_Y - 3, 2.6, Math.min(1, collapse / 0.55) ** 2);
		else if (arrival < 1) want += 1.5;
		this.height = MathUtils.damp(this.height, want, collapse > 0 ? 30 : 5, dt);

		const root = this.model.object;
		root.position.set(this.center.x, drop, this.center.z);
		root.rotation.y = this.yaw;
		const scale = STRIDER_SCALE;
		this.body.position.set(Math.sin(t * 13) * 0.12 * struggle, this.height, Math.cos(t * 11) * 0.12 * struggle);
		// Leans over the feet on the ground
		const carryX = (fp[0].y + fp[2].y - fp[1].y - fp[3].y) * 0.006;
		const carryZ = (fp[0].y + fp[1].y - fp[2].y - fp[3].y) * 0.006;
		this.body.rotation.set(
			MathUtils.damp(this.body.rotation.x, -carryZ + 0.02 * Math.sin(t * 0.9) + collapse * 0.12, 4, dt),
			0,
			MathUtils.damp(this.body.rotation.z, carryX + 0.025 * Math.sin(t * 0.7), 4, dt)
		);
		this.pos.set(this.center.x, drop + this.height * scale, this.center.z);

		// Legs: from the hips on the moving body to feet that stay where they stand
		for (let i = 0; i < 4; i++) {
			_v.copy(fp[i]).sub(this.center).applyAxisAngle(_yAxis, -this.yaw).divideScalar(scale);
			const lift = MathUtils.clamp(fp[i].y / STRIDER_STEP_HEIGHT, 0, 1);
			this.feet[i].position.copy(_v);
			const tilt = lift * 0.35;
			this.feet[i].rotation.x = tilt;
			_end.copy(_v);
			_end.y += Math.cos(tilt) * STRIDER_ANKLE_Y;
			_end.z += Math.sin(tilt) * STRIDER_ANKLE_Y;
			_hip.copy(this.restHips[i]);
			_hip.y -= STRIDER_BODY_Y;
			_hip.applyEuler(this.body.rotation).add(this.body.position);
			_pole.set(_end.x - _hip.x, 0, _end.z - _hip.z).normalize().multiplyScalar(0.9);
			_pole.y = 1.2;
			this.legs[i].solve(_hip, _end, _pole);
		}

		// Head: slow and heavy, watching whoever is near
		let look = Math.sin(t * 0.35) * 0.45;
		let nod = 0.12 + 0.06 * Math.sin(t * 0.8);
		if (ctx.viewer) {
			_v.copy(ctx.viewer.position).sub(this.center);
			const flat = Math.hypot(_v.x, _v.z);
			if (flat < 110) {
				look = MathUtils.clamp(wrapAngle(Math.atan2(_v.x, _v.z) - this.yaw), -0.7, 0.7);
				nod = MathUtils.clamp(Math.atan2(this.height * scale, flat + 12), 0.1, 0.75);
			}
		}
		this.head.rotation.set(
			MathUtils.damp(this.head.rotation.x, nod + 0.5 * collapse, 2, dt),
			MathUtils.damp(this.head.rotation.y, look, 2, dt),
			struggle * 0.14 * Math.sin(t * 6)
		);
		this.jaw.rotation.x = 0.05 + 0.05 * Math.sin(t * 1.2) + 0.45 * struggle * Math.max(0, Math.sin(t * 1.9)) + (collapse > 0 ? 0.5 : 0);
		for (let i = 0; i < 3; i++) {
			this.tail[i].rotation.set(0.05 * Math.sin(t * 0.9 - i), 0.2 * Math.sin(t * (0.8 + struggle * 2.5) - i * 0.8), 0);
		}
		this.model.fx.body.y = ease((collapse - 0.45) / 0.3);
		root.scale.setScalar(STRIDER_SCALE * Math.max(0.001, 1 - ease((collapse - 0.72) / 0.28)));
	}
}

// --------------------------------------------------------------------------------
// Shield Crab
// --------------------------------------------------------------------------------

const CRAB_SCALE = 0.74;
const CRAB_LEG_ANGLES = [0.35, 0, -0.42];
const CRAB_LEG_REACH = [1, 1.06, 1];
const CRAB_FOOTFALL_SEC = 0.17;

/** The part of the floor from which its weak spot can be hit. */
const sBackArc = new RingGeometry(3.4, 9.5, 28, 1, CRAB_BACK_ANGLE - Math.PI / 2, 2 * (Math.PI - CRAB_BACK_ANGLE)).rotateX(-Math.PI * 0.5);

interface CrabLeg {
	bones: TwoBoneLeg;
	restHip: Vector3;
	restFoot: Vector3;
	/** World space: where it stands, or swings from and to. */
	from: Vector3;
	to: Vector3;
	stepT: number;
	/** Legs of the two tripods take turns. */
	tripod: number;
}

export class CrabVisual extends CreatureVisual<CrabState> {
	public readonly kind = 'crab';
	private readonly model = createCreatureModel('crab');
	private readonly body = this.model.bone('Body');
	private readonly shield = this.model.bone('Shield');
	private readonly eyes = this.model.pair('Eye');
	private readonly arms = this.model.pair('Arm');
	private readonly claws = this.model.pair('Claw');
	private readonly fingers = this.model.pair('Finger');
	private readonly legs: CrabLeg[] = [];
	private readonly marker = new LandingMarker(0x3fb4ff);
	private readonly backArc: Mesh;
	private readonly backMat: MeshBasicMaterial;
	private readonly ghostStrength: number;
	private yaw = 0;
	private exposed = 0;
	private placed = false;

	constructor() {
		super();
		this.model.object.scale.setScalar(CRAB_SCALE);
		for (const [side, s] of [['L', 1], ['R', -1]] as const) {
			for (let j = 0; j < 3; j++) {
				const hip = this.model.bone(`Hip${side}${j}`);
				const reach = 3.75 * CRAB_LEG_REACH[j];
				const restFoot = new Vector3(
					hip.position.x + s * Math.cos(CRAB_LEG_ANGLES[j]) * reach,
					0,
					hip.position.z + Math.sin(CRAB_LEG_ANGLES[j]) * reach
				);
				this.legs.push({
					bones: new TwoBoneLeg(hip, this.model.bone(`Knee${side}${j}`), restFoot),
					restHip: hip.position.clone(),
					restFoot,
					from: new Vector3(),
					to: new Vector3(),
					stepT: 1,
					tripod: (j + (s > 0 ? 0 : 1)) % 2
				});
			}
		}
		this.backMat = createFloorMaterial(0xff6a2a);
		this.backArc = new Mesh(sBackArc, this.backMat);
		this.backArc.position.y = 0.1;
		this.backArc.renderOrder = 3;
		this.ghostStrength = this.model.material('Mat_Ghost').color.r;
		this.object.add(this.model.object, this.marker.mesh, this.backArc);
		this.blips.push(createBlip(0x3fb4ff));
	}

	public override begin(state: CrabState): void {
		super.begin(state);
		this.yaw = state.facing;
		this.exposed = 0;
		this.placed = false;
	}

	public update(dt: number, ctx: CreatureContext): void {
		const s = this.state!;
		const t = ctx.time + s.id * 1.7;
		const arrival = this.getArrival();
		const beaten = s.beatenSec >= 0 ? s.beatenSec / CREATURE_BEATEN_SEC : 0;
		s.stepElapsedSec = Math.min(CRAB_STEP_SEC, s.stepElapsedSec + dt);
		const u = ease(s.stepElapsedSec / CRAB_STEP_SEC);
		const x = MathUtils.lerp(gridToWorld(s.fromGX), gridToWorld(s.gx), u);
		const z = MathUtils.lerp(gridToWorld(s.fromGZ), gridToWorld(s.gz), u);
		const drop = DROP_HEIGHT * (1 - arrival);
		this.pos.set(x, 1.4 + drop, z);
		this.marker.update(x, z, s.beatenSec >= 0 ? 1 : arrival, 3.6, ctx.time);
		this.setBlip(this.blips[0], 0, x, z, 'HIT THE SHIELD CRAB FROM BEHIND');
		this.model.object.visible = s.ageSec >= s.delaySec;

		// Turn the same way the server does
		const distracted = s.baitX !== undefined && s.baitZ !== undefined;
		const target = !distracted && s.targetId > 0 ? ctx.getRider(s.targetId) : null;
		let behind = false;
		if (arrival >= 1 && s.beatenSec < 0) {
			if (distracted) {
				const want = Math.atan2(s.baitX! - x, s.baitZ! - z);
				s.facing += MathUtils.clamp(angleDelta(s.facing, want), -CRAB_TURN_RATE * dt, CRAB_TURN_RATE * dt);
				if (ctx.viewer) {
					const dx = ctx.viewer.position.x - x;
					const dz = ctx.viewer.position.z - z;
					behind = Math.hypot(dx, dz) < 20 && Math.abs(angleDelta(s.facing, Math.atan2(dx, dz))) > CRAB_BACK_ANGLE;
				}
			} else if (target) {
				const dx = target.position.x - x;
				const dz = target.position.z - z;
				const d = Math.hypot(dx, dz);
				const want = Math.atan2(dx, dz);
				behind = d < 20 && Math.abs(angleDelta(s.facing, want)) > CRAB_BACK_ANGLE;
				if (!(behind && d < 11)) s.facing += MathUtils.clamp(angleDelta(s.facing, want), -CRAB_TURN_RATE * dt, CRAB_TURN_RATE * dt);
			}
		}
		this.yaw += angleDelta(this.yaw, s.facing) * (1 - Math.exp(-14 * dt));
		this.exposed = MathUtils.damp(this.exposed, behind ? 1 : 0, 10, dt);

		const root = this.model.object;
		root.position.set(x, drop, z);
		root.rotation.y = this.yaw;
		const pop = beaten > 0 ? ease(beaten / 0.2) * 0.25 : 0;
		root.scale.setScalar(CRAB_SCALE * Math.max(0.001, (1 + pop) * (1 - ease((beaten - 0.3) / 0.6))));
		this.model.fx.body.y = beaten > 0 ? ease(beaten / 0.35) : 0;

		// The body is alive: it breathes, sinks when startled, and never keeps quite still
		const breath = Math.sin(t * 2.2);
		this.body.scale.set(1 + 0.022 * breath, 1 + 0.05 * breath, 1 + 0.022 * breath);
		this.body.position.set(0.07 * Math.sin(t * 1.3), 1.7 + 0.08 * breath - 0.35 * this.exposed + beaten * 2.5, 0);
		this.body.rotation.set(0.03 * Math.sin(t * 1.1) - 0.12 * this.exposed, 0, 0.045 * Math.sin(t * 0.9));
		for (let i = 0; i < 2; i++) {
			const sgn = i === 0 ? 1 : -1;
			// Eyestalks sway, and swing around to a rider behind it
			this.eyes[i].rotation.set(
				0.14 * Math.sin(t * 1.7 + i * 1.3) - 0.55 * this.exposed,
				sgn * 0.7 * this.exposed + 0.2 * Math.sin(t * 0.8 + i),
				sgn * -0.1 + 0.12 * Math.sin(t * 1.4 + i * 2.1)
			);
			const flex = Math.max(0, Math.sin(t * 1.5 + i * 2.6)) ** 3;
			this.arms[i].rotation.set(-0.1 + 0.1 * Math.sin(t * 1.2 + i), sgn * (0.1 + 0.08 * Math.sin(t * 0.9 + i * 2)), 0);
			this.claws[i].rotation.set(0.06 * Math.sin(t * 1.9 + i), sgn * 0.12 * Math.sin(t * 1.1 + i), 0);
			this.fingers[i].rotation.y = sgn * -0.45 * flex;
		}

		// The shield flickers out of line when it has been outflanked
		this.shield.rotation.y = 0.04 * Math.sin(t * 1.6);
		this.shield.position.set(0, 1.6 + 0.05 * breath, 0);
		const flicker = this.exposed > 0.3 ? 0.55 + 0.35 * Math.sin(ctx.time * 31) : 1 + 0.12 * Math.sin(t * 3);
		this.model.material('Mat_Ghost').color.setScalar(this.ghostStrength * flicker);
		this.shield.scale.setScalar(Math.max(0.001, 1 - ease(beaten / 0.15)));

		this.stepLegs(dt, x, z, arrival, beaten);

		let hint = 0;
		if (arrival >= 1 && s.beatenSec < 0 && ctx.viewer) {
			const d = Math.hypot(ctx.viewer.position.x - x, ctx.viewer.position.z - z);
			hint = (0.13 + 0.05 * Math.sin(ctx.time * 5) + 0.25 * this.exposed) * (1 - MathUtils.smoothstep(d, 40, 65));
		}
		this.backMat.opacity = MathUtils.damp(this.backMat.opacity, hint, 8, dt);
		this.backArc.visible = this.backMat.opacity > 0.01;
		this.backArc.position.x = x;
		this.backArc.position.z = z;
		this.backArc.rotation.y = this.yaw;
	}

	/** Legs are machinery: each one stays planted, then snaps over to its next foothold. */
	private stepLegs(dt: number, x: number, z: number, arrival: number, beaten: number): void {
		const flying = arrival < 1 || beaten > 0;
		const swinging = [false, false];
		for (const leg of this.legs) if (leg.stepT < 1) swinging[leg.tripod] = true;
		for (const leg of this.legs) {
			_v.copy(leg.restFoot).multiplyScalar(CRAB_SCALE).applyAxisAngle(_yAxis, this.yaw);
			_v.x += x;
			_v.z += z;
			if (!this.placed || flying) {
				leg.from.copy(_v);
				leg.to.copy(_v);
				leg.stepT = 1;
			} else if (leg.stepT >= 1 && leg.to.distanceTo(_v) > 0.75 && !swinging[1 - leg.tripod]) {
				leg.from.copy(leg.to);
				// A little further than needed, in the direction the body is moving
				leg.to.lerp(_v, 1.45);
				leg.stepT = 0;
			}
			leg.stepT = Math.min(1, leg.stepT + dt / CRAB_FOOTFALL_SEC);
			const e = leg.stepT;
			_end.copy(leg.from).lerp(leg.to, e);
			_end.y = Math.sin(e * Math.PI) * 0.7;
			_end.x -= x;
			_end.z -= z;
			_end.applyAxisAngle(_yAxis, -this.yaw).divideScalar(CRAB_SCALE);
			if (arrival < 1) _end.y -= 0.6; // Reaching for the ground
			_hip.copy(leg.restHip);
			_hip.y += this.body.position.y - 1.7;
			_pole.set(_end.x - _hip.x, 0, _end.z - _hip.z).normalize().multiplyScalar(0.35);
			_pole.y = 1;
			leg.bones.solve(_hip, _end, _pole);
		}
		this.placed = true;
	}
}
