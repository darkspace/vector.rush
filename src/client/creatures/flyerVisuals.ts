/***********************************************************************************
Description: The flying creatures: Light Moth (round 2), Hunter and Jellyfish (round 3).
The server only sends the legs of their flights and whom they are after; the flutter, the
chase along a rider's rendered trail and the grip on a vehicle are made up here.
***********************************************************************************/

import { MathUtils, Mesh, type MeshBasicMaterial, type Object3D, RingGeometry, Vector3 } from 'three';
import {
	CREATURE_BEATEN_SEC,
	type CreatureEvent,
	glideX,
	glideZ,
	getJellyHeight,
	type HunterState,
	JELLY_LOW_Y,
	JELLY_POP_MAX_Y,
	JELLY_POP_RADIUS,
	type JellyState,
	type MothState
} from '../../shared/creatureDefs.js';
import { gridToWorld, POWER_COLLECTORS, worldToGrid } from '../../shared/gridDefs.js';
import { type EnergyCircleEndpoints } from '../energyCircles.js';
import { type PathPoint } from '../seekerFlock.js';
import {
	type CreatureBlip,
	type CreatureContext,
	type CreatureModel,
	CreatureVisual,
	createBlip,
	createCreatureModel,
	createFloorMaterial,
	distanceToRectXZ,
	DROP_HEIGHT,
	ease,
	FloorLoopRect,
	Flyer,
	swingOut,
	wrapAngle
} from './creatureRig.js';

const _target = new Vector3();
const _to = new Vector3();
const _pt: PathPoint = { x: 0, z: 0, dirX: 0, dirZ: 1 };

/** Turns white-hot, then shrinks away. Returns the scale left. */
function burnOut(model: CreatureModel, beatenSec: number): number {
	const u = beatenSec >= 0 ? beatenSec / CREATURE_BEATEN_SEC : 0;
	model.fx.body.y = beatenSec >= 0 ? ease(u / 0.3) : 0;
	return Math.max(0.001, 1 - ease((u - 0.3) / 0.6));
}

// --------------------------------------------------------------------------------
// Light Moth
// --------------------------------------------------------------------------------

const MOTH_SCALE = 0.72;

export class MothVisual extends CreatureVisual<MothState> {
	public readonly kind = 'moth';
	private readonly model = createCreatureModel('moth');
	private readonly flyer = new Flyer();
	private readonly wings = this.model.pair('Wing');
	private readonly tips = this.model.pair('WingTip');
	private readonly hinds = this.model.pair('Hind');
	private readonly feelers = this.model.pair('Feeler');
	private readonly eyes = this.model.pair('Eye');
	private readonly legs = this.model.pair('Legs');
	private readonly head = this.model.bone('Head');
	private readonly tail = [this.model.bone('Tail1'), this.model.bone('Tail2')];
	private readonly collectorBlip: CreatureBlip = createBlip(0xffd23c);
	private readonly atCollector = [this.collectorBlip];
	public readonly energyEndpoints: EnergyCircleEndpoints = {
		active: false,
		from: new Vector3(),
		to: new Vector3()
	};
	private flap = 0;
	private power = 0.5;
	private circleEmitCarry = 0;

	constructor() {
		super();
		this.object.add(this.model.object);
		this.blips.push(createBlip(0xffd23c));
	}

	public override begin(state: MothState): void {
		super.begin(state);
		this.flyer.reset();
		this.flap = state.id * 2.1;
		this.circleEmitCarry = 0;
		this.energyEndpoints.active = false;
	}

	public override end(): void {
		this.energyEndpoints.active = false;
		super.end();
	}

	public override getObjectives(_viewerId: number): readonly CreatureBlip[] {
		const s = this.state;
		if (!s || s.beatenSec >= 0) return [];
		return s.ownerId === 0 ? this.blips : [];
	}

	public update(dt: number, ctx: CreatureContext): void {
		const s = this.state!;
		s.legElapsedSec += dt;
		const collector = POWER_COLLECTORS[ctx.round] ?? POWER_COLLECTORS[0];
		this.setBlip(this.collectorBlip, 1, collector.worldX, collector.worldZ, 'LEAD THE MOTH PAST THE POWER COLLECTOR');
		const arrival = this.getArrival();
		this.object.visible = s.ageSec >= s.delaySec;

		const t = ctx.time + s.id * 3.7;
		const rider = s.ownerId > 0 ? ctx.getRider(s.ownerId) : null;
		let stiffness = 3.2;
		if (s.beatenSec >= 0) {
			// Drawn into the Power Collector
			const u = ease(s.beatenSec / 0.9);
			const a = t * 7;
			_target.set(
				MathUtils.lerp(this.flyer.pos.x, collector.worldX + Math.cos(a) * 3 * (1 - u), u),
				MathUtils.lerp(this.flyer.pos.y, 11, u),
				MathUtils.lerp(this.flyer.pos.z, collector.worldZ + Math.sin(a) * 3 * (1 - u), u)
			);
			stiffness = 9;
		} else if (rider) {
			// Nibbling at the end of the trail, right behind it
			rider.sampleTrailTail(_pt);
			const side = s.id % 2 === 0 ? 1 : -1;
			const sway = side * (0.7 + 0.8 * Math.sin(t * 3.1));
			_target.set(_pt.x - _pt.dirZ * sway, 2.0 + 0.45 * Math.sin(t * 5.3), _pt.z + _pt.dirX * sway);
			stiffness = 9;
		} else {
			_target.set(
				glideX(s) + Math.sin(t * 1.7) * 1.8,
				5.4 + Math.sin(t * 1.1) * 1.3 + (1 - arrival) * DROP_HEIGHT,
				glideZ(s) + Math.cos(t * 1.4) * 1.8
			);
			if (arrival < 1) stiffness = 12;
		}
		this.flyer.follow(_target, stiffness, dt);
		this.flyer.turn(dt, rider ? 9 : 4);
		this.pos.copy(this.flyer.pos);
		this.setBlip(this.blips[0], 0, this.pos.x, this.pos.z, 'LET A MOTH CHASE THE END OF YOUR TRAIL');
		this.flyer.applyTo(this.object);
		this.object.scale.setScalar(MOTH_SCALE * burnOut(this.model, s.beatenSec));

		// Broad lazy strokes on its own, a frantic flutter behind a trail
		this.power = MathUtils.damp(this.power, rider || arrival < 1 ? 1 : 0.45 + 0.2 * Math.sin(t * 0.9), 4, dt);
		this.flap += dt * (6 + 15 * this.power);
		const beat = Math.sin(this.flap);
		for (let i = 0; i < 2; i++) {
			const sgn = i === 0 ? 1 : -1;
			this.wings[i].rotation.set(0, sgn * -0.12 * Math.cos(this.flap), sgn * (0.18 + 0.72 * beat));
			this.tips[i].rotation.z = sgn * 0.42 * Math.sin(this.flap - 1.0);
			this.hinds[i].rotation.set(0, 0, sgn * (0.1 + 0.6 * Math.sin(this.flap - 0.7)));
			this.feelers[i].rotation.set(0.12 * Math.sin(t * 2.6 + i * 1.8), sgn * 0.14 * Math.sin(t * 1.9 + i), 0);
			this.legs[i].rotation.x = 0.25 + 0.14 * Math.sin(t * 3.4 + i * 2.2);
			this.eyes[i].scale.setScalar(1 + 0.05 * Math.sin(t * 4 + i));
		}
		this.model.object.position.y = -0.35 * beat;
		this.model.bone('Root').rotation.x = rider ? 0.28 : -0.12; // Head down while it eats
		this.head.rotation.set(rider ? 0.3 + 0.15 * Math.sin(t * 11) : 0.08 * Math.sin(t * 1.6), 0.35 * Math.sin(t * 0.8), 0);
		this.tail[0].rotation.set(0.1 * Math.sin(t * 2.2) - 0.1 * beat, this.flyer.yawRate * 0.06, 0);
		this.tail[1].rotation.set(0.16 * Math.sin(t * 2.2 - 0.9) - 0.12 * beat, this.flyer.yawRate * 0.08, 0);

		// Reverse energy circles: siphon glowing round circles from the trail end into the Light Moth's head
		if (s.beatenSec < 0 && rider && s.feeding && this.flyer.pos.distanceTo(_target) < 8.5) {
			this.object.updateMatrixWorld(true);
			const tailY = rider.getHeightAtDist(rider.getTrailTailDist()) + 1.05;
			this.energyEndpoints.from.set(_pt.x, tailY, _pt.z);
			this.energyEndpoints.to.set(0, 0, 0.55);
			this.head.localToWorld(this.energyEndpoints.to);
			this.energyEndpoints.active = true;
			this.circleEmitCarry += dt * 14;
			const emitCount = Math.floor(this.circleEmitCarry);
			if (emitCount > 0) {
				this.circleEmitCarry -= emitCount;
				ctx.energyCircles.spawn(s.id, rider.currentColor, Math.min(3, emitCount), {
					spread: 0.28,
					lifeSec: 0.36,
					startRadius: 0.85,
					peakRadius: 1.25,
					endRadius: 0.30,
					reverseEase: true
				});
			}
		} else {
			this.energyEndpoints.active = false;
			this.circleEmitCarry = 0;
		}
	}
}

// --------------------------------------------------------------------------------
// Hunter
// --------------------------------------------------------------------------------

const HUNTER_SCALE = 0.62;
/** Per-vehicle roof perch so the Hunter sits cleanly on top of each hull without clipping in. */
const DEFAULT_HUNTER_PERCH = { back: 0.8, height: 4.35 };
const HUNTER_PERCH_BY_VEHICLE: Record<string, { back: number; height: number }> = {
	PROTOTYPE: { back: 0.8, height: 4.35 },
	HOLOCYCLE: { back: 0.8, height: 4.4 },
	INTERCEPTOR: { back: 0.7, height: 2.95 },
	HYPERDRONE: { back: 0.8, height: 3.3 },
	ROVER: { back: 0.7, height: 4.85 },
	SPECTRUM: { back: 0.2, height: 6.0 }
};

export class HunterVisual extends CreatureVisual<HunterState> {
	public readonly kind = 'hunter';
	private readonly model = createCreatureModel('hunter');
	private readonly flyer = new Flyer();
	private readonly wings = this.model.pair('Wing');
	private readonly arms = this.model.pair('Arm');
	private readonly fores = this.model.pair('Fore');
	private readonly flames = this.model.pair('Flame');
	private readonly claws: Object3D[] = [];
	private readonly head = this.model.bone('Head');
	private readonly jaw = this.model.bone('Jaw');
	private readonly tail = [this.model.bone('Tail1'), this.model.bone('Tail2')];
	private grip = 0;
	private lunge = 0; // 0 on patrol, 1 on the chase
	private roar = 0;

	constructor() {
		super();
		for (const side of ['L', 'R']) for (let k = 0; k < 3; k++) this.claws.push(this.model.bone(`Claw${side}${k}`));
		this.object.add(this.model.object);
		this.blips.push(createBlip(0xff3040));
	}

	public override begin(state: HunterState): void {
		super.begin(state);
		this.flyer.reset();
		this.grip = this.lunge = this.roar = 0;
	}

	public override react(event: CreatureEvent): void {
		if (event.reason === 'scare' || event.reason === 'chase' || event.reason === 'clamp') this.roar = 1;
	}

	/** One that is hanging on to somebody else is out of the viewer's reach. */
	public override getObjectives(viewerId: number): readonly CreatureBlip[] {
		const s = this.state;
		return s && s.mode !== 'patrol' && s.targetId !== viewerId ? [] : super.getObjectives(viewerId);
	}

	public update(dt: number, ctx: CreatureContext): void {
		const s = this.state!;
		s.legElapsedSec += dt;
		const arrival = this.getArrival();
		this.object.visible = s.ageSec >= s.delaySec;
		const t = ctx.time + s.id * 2.9;
		const rider = s.targetId > 0 ? ctx.getRider(s.targetId) : null;
		const clamped = s.mode === 'clamped' && rider !== null && s.beatenSec < 0;
		const chasing = s.mode === 'chase';

		_target.set(glideX(s), (chasing ? 3.6 : 7.5 + Math.sin(t * 0.8) * 1.2) + (1 - arrival) * DROP_HEIGHT, glideZ(s));
		let wantYaw: number | undefined;
		if (chasing && rider) {
			_to.copy(rider.position).sub(this.flyer.pos);
			wantYaw = Math.atan2(_to.x, _to.z);
			_target.x += Math.sin(t * 5.1) * 0.7;
			_target.z += Math.cos(t * 4.3) * 0.7;
		}
		if (clamped) {
			rider.samplePath(rider.getPathDist(), _pt);
			const perch = HUNTER_PERCH_BY_VEHICLE[rider.getVehicleType()] ?? DEFAULT_HUNTER_PERCH;
			_target.set(
				rider.position.x - _pt.dirX * perch.back,
				rider.position.y + perch.height,
				rider.position.z - _pt.dirZ * perch.back
			);
			// Wrestling with the vehicle
			_target.x += _pt.dirZ * Math.sin(t * 13) * 0.14;
			_target.z -= _pt.dirX * Math.sin(t * 13) * 0.14;
			wantYaw = Math.atan2(_pt.dirX, _pt.dirZ);
		} else if (s.beatenSec >= 0) {
			_target.copy(this.flyer.pos).setY(Math.min(6, this.flyer.pos.y + 1));
		}
		this.grip = clamped ? Math.min(1, this.grip + dt / 0.3) : 0;
		this.flyer.follow(_target, clamped ? 16 : chasing ? 12 : arrival < 1 ? 12 : 4, dt);
		if (this.grip > 0) this.flyer.pos.lerp(_target, ease(this.grip));
		this.flyer.turn(dt, clamped ? 14 : chasing ? 9 : 3.5, wantYaw);
		this.pos.copy(this.flyer.pos);
		this.setBlip(
			this.blips[0],
			0,
			this.pos.x,
			this.pos.z,
			clamped ? 'DRIVE UNDER ANY TRAIL ARC TO SHAKE IT OFF' : 'LET A HUNTER GRAB YOU, THEN DRIVE UNDER A TRAIL ARC'
		);
		this.flyer.applyTo(this.object);
		if (clamped) this.object.rotation.set(0.24, this.flyer.yaw, this.flyer.bank * 0.4 + Math.sin(t * 13) * 0.06);
		this.object.scale.setScalar(HUNTER_SCALE * burnOut(this.model, s.beatenSec));
		if (s.beatenSec >= 0) this.object.rotation.z += ease(s.beatenSec) * 9;

		// Precise, mechanical moves: poses are held, with quick changes in between
		this.lunge = MathUtils.damp(this.lunge, chasing || clamped ? 1 : 0, 9, dt);
		this.roar = Math.max(0, this.roar - dt / 1.1);
		const held = ease(this.grip);
		const twitch = Math.round(Math.sin(t * 1.7) * 2) / 2;
		for (let i = 0; i < 2; i++) {
			const sgn = i === 0 ? 1 : -1;
			// Swept back for speed, folded while it holds on
			this.wings[i].rotation.set(
				0,
				sgn * (0.3 * this.lunge + 0.45 * held),
				sgn * (0.08 * Math.sin(t * 2.4) + 0.12 * twitch * (1 - this.lunge) - 0.1 + 0.5 * held)
			);
			this.arms[i].rotation.set(
				MathUtils.lerp(0.75, -0.25, this.lunge) + 0.65 * held,
				sgn * (-0.1 + 0.28 * held),
				sgn * -0.12 * held
			);
			this.fores[i].rotation.set(
				MathUtils.lerp(-0.9, 0.1, this.lunge) + 0.35 * held,
				sgn * (0.2 * this.lunge - 0.35 * held),
				0
			);
			const flame = 0.5 + 0.7 * this.lunge - 0.35 * held + 0.12 * Math.sin(t * 37 + i * 2);
			this.flames[i].scale.set(1, 1, Math.max(0.1, flame));
			for (let k = 0; k < 3; k++) {
				const a = k * 2.1;
				const open = this.lunge * (1 - held) * 0.55 - held * 0.25;
				this.claws[i * 3 + k].rotation.set(-Math.sin(a) * open, Math.cos(a) * open, 0);
			}
		}
		let look = 0;
		if (rider && !clamped) {
			_to.copy(rider.position).sub(this.flyer.pos);
			look = MathUtils.clamp(wrapAngle(Math.atan2(_to.x, _to.z) - this.flyer.yaw), -0.6, 0.6);
		} else if (!clamped) {
			look = twitch * 0.55; // Scans left and right
		}
		this.head.rotation.set(
			MathUtils.damp(this.head.rotation.x, 0.15 * this.lunge + 0.25 * held - 0.25 * this.roar, 12, dt),
			MathUtils.damp(this.head.rotation.y, look, 10, dt),
			clamped ? Math.sin(t * 9) * 0.12 : 0
		);
		this.jaw.rotation.x = 0.06 + 0.5 * ease(this.roar * 2) + held * 0.16 * (1 + Math.sin(t * 15));
		this.tail[0].rotation.set(0.05 + 0.2 * held, -this.flyer.yawRate * 0.12 + 0.12 * Math.sin(t * 2.7), 0);
		this.tail[1].rotation.set(0.05, -this.flyer.yawRate * 0.14 + 0.2 * Math.sin(t * 2.7 - 1), 0);
	}
}

// --------------------------------------------------------------------------------
// Jellyfish
// --------------------------------------------------------------------------------

const JELLY_SCALE = 0.85;
const TENTACLES = 10;
const RIBBONS = 4;
const sJellyRing = new RingGeometry(JELLY_POP_RADIUS - 0.4, JELLY_POP_RADIUS, 56).rotateX(-Math.PI * 0.5);

export class JellyVisual extends CreatureVisual<JellyState> {
	public readonly kind = 'jelly';
	private readonly model = createCreatureModel('jelly');
	private readonly flyer = new Flyer();
	private readonly bell = this.model.bone('Bell');
	private readonly core = this.model.bone('Core');
	private readonly tentacles: Object3D[][] = [];
	private readonly ribbons: Object3D[][] = [];
	private readonly ring: Mesh;
	private readonly ringMat: MeshBasicMaterial;
	private readonly loopRect = new FloorLoopRect(0xff6a2a);
	private pulse = 0;
	private low = 0;
	private ice = 0;
	private lagX = 0;
	private lagZ = 0;

	constructor() {
		super();
		for (let k = 0; k < TENTACLES; k++) this.tentacles.push([0, 1, 2].map((j) => this.model.bone(`T${k}_${j}`)));
		for (let k = 0; k < RIBBONS; k++) this.ribbons.push([0, 1].map((j) => this.model.bone(`R${k}_${j}`)));
		this.ringMat = createFloorMaterial(0xff6a2a);
		this.ring = new Mesh(sJellyRing, this.ringMat);
		this.ring.position.y = 0.11;
		this.ring.renderOrder = 3;
		this.object.add(this.model.object, this.ring, this.loopRect.mesh);
		this.blips.push(createBlip(0xc65cff));
	}

	public override begin(state: JellyState): void {
		super.begin(state);
		this.flyer.reset();
		this.pulse = state.id * 1.9;
		this.ice = 0;
		this.loopRect.reset();
	}

	public update(dt: number, ctx: CreatureContext): void {
		const s = this.state!;
		const arrival = this.getArrival();
		const beaten = s.beatenSec >= 0;
		const frozen = s.frozenSec > 0 && !beaten;
		if (frozen) s.frozenSec = Math.max(0.01, s.frozenSec - dt);
		else s.legElapsedSec += dt;
		this.ice = MathUtils.damp(this.ice, frozen ? 1 : 0, 10, dt);
		const thaw = frozen && s.frozenSec < 2.2 ? 1 - s.frozenSec / 2.2 : 0;
		const iceFx = this.ice * (1 - thaw * (0.35 + 0.35 * Math.sin(ctx.time * 21)));
		this.model.fx.body.x = iceFx;

		const t = ctx.time + s.id * 2.3;
		const bob = getJellyHeight(s);
		_target.set(glideX(s), bob + (1 - ease(arrival)) * DROP_HEIGHT * 0.6, glideZ(s));
		if (beaten) _target.copy(this.flyer.pos).setY(5);
		this.flyer.follow(_target, frozen ? 12 : 5, dt);
		if (arrival >= 1 && !beaten) this.flyer.pos.y = MathUtils.damp(this.flyer.pos.y, bob, 12, dt); // Its height decides whether a jump gets it
		this.pos.copy(this.flyer.pos);
		const poppable = !beaten && !frozen && arrival >= 1 && bob <= JELLY_POP_MAX_Y;
		this.setBlip(
			this.blips[0],
			0,
			this.pos.x,
			this.pos.z,
			frozen
				? 'LOOP THE FROZEN JELLYFISH TO FINISH IT'
				: poppable
					? 'JUMP THROUGH THE JELLYFISH NOW TO FREEZE IT'
					: 'JUMP THROUGH A JELLYFISH WHEN IT DIPS DOWN'
		);

		// Sinks with a wide open bell and squeezes itself back up (still while frozen)
		const live = 1 - this.ice;
		this.low = MathUtils.damp(this.low, 1 - MathUtils.smoothstep(this.pos.y, JELLY_LOW_Y, JELLY_LOW_Y + 5), 5, dt);
		const rising = MathUtils.clamp(this.flyer.vel.y * 0.12, -1, 1) * live;
		this.pulse += dt * (2.3 + 2.2 * Math.max(0, rising)) * live;
		const squeeze = Math.max(0, Math.sin(this.pulse)) ** 2 * (0.11 + 0.1 * Math.max(0, rising)) * live;
		const pop = beaten ? ease(s.beatenSec / 0.22) * (1 - ease((s.beatenSec - 0.22) / 0.3)) : 0;
		this.bell.scale.set(1 - squeeze + pop * 0.5, 1 + squeeze * 1.1 + pop * 0.3, 1 - squeeze + pop * 0.5);
		const beat = 1 + 0.12 * Math.sin(t * 4.2) * live;
		this.core.scale.setScalar(beat);
		this.core.rotation.y += dt * 0.8 * live;

		// Everything hanging down trails behind the drift
		this.lagX = MathUtils.damp(this.lagX, MathUtils.clamp(-this.flyer.vel.x * 0.05, -0.3, 0.3) * live, 1.5, dt);
		this.lagZ = MathUtils.damp(this.lagZ, MathUtils.clamp(-this.flyer.vel.z * 0.05, -0.3, 0.3) * live, 1.5, dt);
		for (let k = 0; k < TENTACLES; k++) {
			const a = (Math.PI * 2 * k) / TENTACLES + 0.1;
			const ox = Math.sin(a);
			const oz = Math.cos(a);
			const lag = ox * this.lagX + oz * this.lagZ;
			for (let j = 0; j < 3; j++) {
				const wave = Math.sin(t * 1.6 + k * 1.7 - j * 1.1) * live;
				// Near the floor they spread out like a skirt instead of dragging on it
				swingOut(this.tentacles[k][j], ox, oz, 0.1 * wave + lag + this.low * (j === 0 ? 0.75 : 0.38) - squeeze * 0.9, 0.12 * Math.sin(t * 1.1 + k + j) * live);
			}
		}
		for (let k = 0; k < RIBBONS; k++) {
			const a = (Math.PI * 2 * k) / RIBBONS;
			const ox = Math.sin(a);
			const oz = Math.cos(a);
			for (let j = 0; j < 2; j++) {
				swingOut(this.ribbons[k][j], ox, oz, 0.12 * Math.sin(t * 1.3 + k * 2 - j) * live + this.low * 0.62 + ox * this.lagX + oz * this.lagZ);
			}
		}
		const shakeX = thaw > 0 ? Math.sin(ctx.time * 47 + s.id) * 0.1 * thaw : 0;
		const shakeZ = thaw > 0 ? Math.cos(ctx.time * 53 + s.id) * 0.1 * thaw : 0;
		this.object.position.set(this.pos.x, 0, this.pos.z);
		this.model.object.position.set(shakeX, this.pos.y, shakeZ);
		this.model.object.rotation.set(this.flyer.vel.z * 0.02 * live, t * 0.12 * live, -this.flyer.vel.x * 0.02 * live);
		this.model.object.scale.setScalar(JELLY_SCALE * burnOut(this.model, s.beatenSec));

		// Lights up on the floor while a jump freezes it; switches to an icy loop rectangle once frozen
		const near = ctx.viewer ? 1 - MathUtils.smoothstep(Math.hypot(ctx.viewer.position.x - this.pos.x, ctx.viewer.position.z - this.pos.z), 70, 110) : 0;
		const glow = beaten || frozen || arrival < 1 ? 0 : poppable ? 0.65 + 0.25 * Math.sin(ctx.time * 9) : 0.1;
		this.ringMat.opacity = MathUtils.damp(this.ringMat.opacity, glow * near, 10, dt);
		this.ring.visible = this.ringMat.opacity > 0.01;
		this.ring.scale.setScalar(poppable ? 1 : 0.85);

		if (arrival >= 1 && frozen) {
			const gx = worldToGrid(s.fromX);
			const gz = worldToGrid(s.fromZ);
			const wMinX = gridToWorld(gx - 1);
			const wMaxX = gridToWorld(gx + 1);
			const wMinZ = gridToWorld(gz - 1);
			const wMaxZ = gridToWorld(gz + 1);
			let loopOpacity = 0;
			if (ctx.viewer) {
				const d = distanceToRectXZ(ctx.viewer.position.x, ctx.viewer.position.z, wMinX, wMaxX, wMinZ, wMaxZ);
				loopOpacity = (0.48 + 0.22 * Math.sin(ctx.time * 5.2 + s.id)) * (1 - MathUtils.smoothstep(d, 60, 105));
			}
			// Snap bounds in local space relative to this.object.position so the floor frame stays locked to world grid lanes
			this.loopRect.update(wMinX - this.pos.x, wMaxX - this.pos.x, wMinZ - this.pos.z, wMaxZ - this.pos.z, loopOpacity, dt, true);
		} else if (beaten) {
			this.loopRect.fadeOut(dt);
		} else {
			this.loopRect.reset();
		}
	}
}
