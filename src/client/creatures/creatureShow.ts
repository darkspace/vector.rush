/***********************************************************************************
Description: Puts the creatures of Worm Hunt rounds 2-4 on stage: matches the server's list
with pooled visuals, turns events into sounds, sparks and messages, and tells the objective
pointer and the HUD what there is to do.
***********************************************************************************/

import {
	AdditiveBlending,
	BufferAttribute,
	BufferGeometry,
	DoubleSide,
	Group,
	MathUtils,
	Mesh,
	MeshBasicMaterial,
	RingGeometry,
	type Scene,
	Vector3
} from 'three';
import {
	type CreatureEvent,
	type CreatureKind,
	type CreatureState,
	isCreatureDown,
	MOTH_COLLECTOR_RADIUS
} from '../../shared/creatureDefs.js';
import { FLOOR_TRAIL_LENGTH, gridToWorld, MAX_TRAIL_LENGTH, POWER_COLLECTORS } from '../../shared/gridDefs.js';
import { EnergyCirclePool } from '../energyCircles.js';
import { soundFX } from '../soundFX.js';
import { CentipedeParts, CentipedeVisual } from './centipedeVisual.js';
import {
	type CreatureBlip,
	type CreatureContext,
	type CreatureRiderView,
	CreatureVisual,
	createBlip,
	createFloorMaterial,
	SparkPool
} from './creatureRig.js';
import { HunterVisual, JellyVisual, MothVisual } from './flyerVisuals.js';
import { CrabVisual, StriderVisual } from './groundVisuals.js';

const COLORS: Record<CreatureKind, number> = {
	centipede: 0xff8a1e,
	moth: 0xffd23c,
	hunter: 0xff3040,
	jelly: 0xc65cff,
	strider: 0x35ffb0,
	crab: 0x3fb4ff
};

const KINDS = Object.keys(COLORS) as CreatureKind[];
const ZAP_SEC = 0.55;
const ZAP_POINTS = 12;

const _at = new Vector3();

/** A crackling bolt from the Power Collector to a moth. */
class ZapBolt {
	public readonly mesh: Mesh;
	private readonly mat = new MeshBasicMaterial({
		color: 0xfff2b0,
		transparent: true,
		side: DoubleSide,
		blending: AdditiveBlending,
		depthWrite: false
	});
	private readonly positions = new Float32Array(ZAP_POINTS * 4 * 3);
	private left = 0;
	private target: CreatureVisual | null = null;
	private readonly from = new Vector3();

	constructor() {
		// Two crossed ribbons, so that it has some width from every side
		const index: number[] = [];
		for (let r = 0; r < 2; r++) {
			for (let i = 0; i < ZAP_POINTS - 1; i++) {
				const a = (r * ZAP_POINTS + i) * 2;
				index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
			}
		}
		const geom = new BufferGeometry();
		geom.setAttribute('position', new BufferAttribute(this.positions, 3));
		geom.setIndex(index);
		this.mesh = new Mesh(geom, this.mat);
		this.mesh.frustumCulled = false;
		this.mesh.visible = false;
		this.mesh.renderOrder = 6;
	}

	public strike(from: Vector3, target: CreatureVisual): void {
		this.from.copy(from);
		this.target = target;
		this.left = ZAP_SEC;
	}

	public update(dt: number): void {
		this.left -= dt;
		this.mesh.visible = this.left > 0 && this.target !== null;
		if (!this.mesh.visible) return;
		const to = this.target!.pos;
		const jag = 1.5;
		for (let i = 0; i < ZAP_POINTS; i++) {
			const u = i / (ZAP_POINTS - 1);
			const loose = Math.sin(u * Math.PI) * jag;
			const x = MathUtils.lerp(this.from.x, to.x, u) + (Math.random() - 0.5) * 2 * loose;
			const y = MathUtils.lerp(this.from.y, to.y, u) + (Math.random() - 0.5) * 2 * loose;
			const z = MathUtils.lerp(this.from.z, to.z, u) + (Math.random() - 0.5) * 2 * loose;
			const w = 0.1 + 0.12 * Math.random();
			this.positions.set([x, y - w, z, x, y + w, z], i * 6);
			this.positions.set([x - w, y, z - w, x + w, y, z + w], (ZAP_POINTS + i) * 6);
		}
		this.mesh.geometry.attributes.position.needsUpdate = true;
		this.mat.opacity = Math.min(1, this.left / 0.2) * (0.7 + 0.3 * Math.random());
	}

	public stop(): void {
		this.left = 0;
		this.target = null;
		this.mesh.visible = false;
	}
}

export class CreatureShow {
	private readonly group = new Group();
	private readonly parts = new CentipedeParts();
	private readonly active: CreatureVisual[] = [];
	private readonly pool: CreatureVisual[] = [];
	private readonly sparks = new SparkPool();
	private readonly energyCircles = new EnergyCirclePool(120);
	private readonly zap = new ZapBolt();
	private readonly collectorRing: Mesh;
	private readonly collectorMat: MeshBasicMaterial;
	private readonly mothCollectorBlip: CreatureBlip = createBlip(0xffd23c);
	private readonly ctx: CreatureContext;
	private lastAudioViewerId = 0;
	private wasMothAttachedToViewer = false;
	private mothAudioPulseTimer = 0;

	constructor(
		scene: Scene,
		getRider: (playerId: number) => CreatureRiderView | null
	) {
		this.group.name = 'Creatures';
		this.group.visible = false;
		this.ctx = {
			time: 0,
			round: 0,
			viewer: null,
			viewerId: 0,
			getRider,
			sparks: this.sparks,
			energyCircles: this.energyCircles
		};
		this.collectorMat = createFloorMaterial(0xffd23c);
		this.collectorRing = new Mesh(
			new RingGeometry(MOTH_COLLECTOR_RADIUS - 0.6, MOTH_COLLECTOR_RADIUS, 96).rotateX(-Math.PI * 0.5),
			this.collectorMat
		);
		this.collectorRing.position.y = 0.12;
		this.collectorRing.renderOrder = 3;
		this.group.add(this.parts.group, this.sparks.points, this.energyCircles.mesh, this.zap.mesh, this.collectorRing);
		for (const kind of KINDS) this.release(this.create(kind)); // So that their shaders are ready early
		scene.add(this.group);
	}

	private create(kind: CreatureKind): CreatureVisual {
		let visual: CreatureVisual;
		switch (kind) {
			case 'centipede':
				visual = new CentipedeVisual(this.parts);
				break;
			case 'moth':
				visual = new MothVisual();
				break;
			case 'hunter':
				visual = new HunterVisual();
				break;
			case 'jelly':
				visual = new JellyVisual();
				break;
			case 'strider':
				visual = new StriderVisual();
				break;
			case 'crab':
				visual = new CrabVisual();
				break;
		}
		this.group.add(visual.object);
		return visual;
	}

	private release(visual: CreatureVisual): void {
		visual.end();
		this.pool.push(visual);
	}

	private find(id: number): CreatureVisual | undefined {
		return this.active.find((v) => v.state!.id === id);
	}

	private put(next: CreatureState): void {
		const state = structuredClone(next);
		const known = this.find(state.id);
		if (known && known.kind === state.kind) {
			known.sync(state);
			return;
		}
		const index = this.pool.findIndex((v) => v.kind === state.kind);
		const visual = index >= 0 ? this.pool.splice(index, 1)[0] : this.create(state.kind);
		this.active.push(visual);
		visual.begin(state);
	}

	private drop(id: number): void {
		const index = this.active.findIndex((v) => v.state!.id === id);
		if (index >= 0) this.release(this.active.splice(index, 1)[0]);
	}

	/** Replaces everything with the server's full list (round start, joining). */
	public sync(states: readonly CreatureState[]): void {
		for (const v of this.active.slice()) {
			if (!states.some((s) => s.id === v.state!.id && s.kind === v.kind)) this.drop(v.state!.id);
		}
		for (const s of states) this.put(s);
	}

	/** Applies what changed since the last message. */
	public apply(changed: readonly CreatureState[], removed: readonly number[], events: readonly CreatureEvent[]): void {
		for (const s of changed) this.put(s);
		for (const e of events) this.play(e);
		for (const id of removed) this.drop(id);
	}

	public clear(): void {
		this.sync([]);
		this.energyCircles.clear();
		this.zap.stop();
		this.collectorMat.opacity = 0;
		this.collectorRing.visible = false;
		this.wasMothAttachedToViewer = false;
		this.mothAudioPulseTimer = 0;
	}

	/** True while any creature still has to be beaten. */
	public hasLiving(): boolean {
		return this.active.some((v) => v.state!.beatenSec < 0);
	}

	/** True while a Light Moth is attached and actively eating `viewerId`'s trail. */
	public isMothAttachedTo(viewerId: number): boolean {
		if (viewerId <= 0) return false;
		for (const v of this.active) {
			const s = v.state!;
			if (s.kind === 'moth' && s.beatenSec < 0 && s.ownerId === viewerId && s.feeding && isCreatureDown(s)) {
				return true;
			}
		}
		return false;
	}

	/** Power Collector objective blip while a Light Moth is attached to `viewerId`'s tail, or null. */
	public getMothCollectorObjective(viewerId: number, round = this.ctx.round): CreatureBlip | null {
		if (!this.isMothAttachedTo(viewerId)) return null;
		const c = POWER_COLLECTORS[round] ?? POWER_COLLECTORS[0];
		this.mothCollectorBlip.id = 70999;
		this.mothCollectorBlip.worldX = c.worldX;
		this.mothCollectorBlip.worldZ = c.worldZ;
		this.mothCollectorBlip.isPrey = false;
		this.mothCollectorBlip.hint = 'MOTH EATING TRAIL! LEAD IT TO THE POWER COLLECTOR';
		return this.mothCollectorBlip;
	}

	/** Creatures for the radar and the objective pointer. The entries keep moving with them. */
	public getObjectives(viewerId: number): CreatureBlip[] {
		return this.active.flatMap((v) => v.getObjectives(viewerId));
	}

	/** Something the viewer has to deal with right now, or ''. */
	public getUrgentHint(viewerId: number): string {
		for (const v of this.active) {
			const s = v.state!;
			if (s.kind === 'hunter' && s.beatenSec < 0 && s.mode === 'clamped' && s.targetId === viewerId) {
				return 'HUNTER ON YOU! DRIVE UNDER ANY TRAIL ARC';
			}
		}
		if (this.isMothAttachedTo(viewerId)) {
			return 'MOTH EATING TRAIL! LEAD IT TO THE POWER COLLECTOR';
		}
		return '';
	}

	private play(e: CreatureEvent): void {
		const visual = this.find(e.creatureId);
		if (!visual) return;
		const s = visual.state!;
		visual.react(e, this.ctx);
		_at.copy(visual.pos);
		if (visual instanceof StriderVisual && e.foot !== undefined) {
			visual.stomp(e.foot, _at);
			_at.y = 0.5;
		}
		const color = COLORS[s.kind];
		soundFX.playCreature(s.kind, e.reason, _at);

		switch (e.reason) {
			case 'land':
				if (s.kind === 'strider') {
					for (const f of s.feet) this.sparks.burst(_at.set(gridToWorld(f.gx), 0.5, gridToWorld(f.gz)), color, 14, 11);
				} else if (s.kind === 'centipede' || s.kind === 'crab') {
					this.sparks.burst(_at.setY(0.5), color, 16, 9);
				}
				break;
			case 'cut':
				if (s.kind === 'centipede') {
					// Right behind the front half
					_at.set(gridToWorld(s.tailGX), 1.2, gridToWorld(s.tailGZ));
					this.sparks.burst(_at, 0xffb050, 46, 13, 1.0);
				}
				break;
			case 'freeze':
				this.sparks.burst(_at, 0x9fe8ff, 34, 8, 1.0);
				break;
			case 'thaw':
				this.sparks.burst(_at, 0x9fe8ff, 26, 10);
				break;
			case 'clamp':
				this.sparks.burst(_at, color, 24, 10);
				break;
			case 'stomp':
				this.sparks.burst(_at, color, 7, 7, 0.6);
				break;
			case 'lock':
				this.sparks.burst(_at.setY(1.5), 0x9fe8ff, 40, 12, 1.0);
				break;
			case 'beaten':
				if (s.kind === 'moth') {
					const c = POWER_COLLECTORS[this.ctx.round] ?? POWER_COLLECTORS[0];
					this.zap.strike(_at.set(c.worldX, 14, c.worldZ), visual);
				}
				this.sparks.burst(_at.copy(visual.pos), 0xffffff, 40, 12, 1.0);
				break;
		}
	}

	/** Call after the vehicles have moved this frame. */
	public update(dt: number, viewerId: number, round: number, active: boolean): void {
		this.group.visible = active && (this.active.length > 0 || this.sparks.points.visible || this.energyCircles.mesh.visible);
		if (!active) {
			this.energyCircles.clear();
			this.collectorMat.opacity = 0;
			this.collectorRing.visible = false;
			this.wasMothAttachedToViewer = false;
			this.mothAudioPulseTimer = 0;
			return;
		}
		const ctx = this.ctx;
		ctx.time += dt;
		ctx.round = round;
		ctx.viewerId = viewerId;
		ctx.viewer = ctx.getRider(viewerId);
		this.parts.begin();
		let fed = false;
		for (const v of this.active) {
			const s = v.state!;
			s.ageSec += dt;
			if (s.beatenSec >= 0) s.beatenSec += dt;
			v.update(dt, ctx);
			fed ||= s.kind === 'moth' && s.beatenSec < 0 && s.ownerId === viewerId && Boolean(s.feeding) && isCreatureDown(s);
		}
		this.parts.commit();
		this.zap.update(dt);
		this.sparks.update(dt);
		this.energyCircles.update(dt, (id) => {
			const v = this.find(id);
			return v instanceof MothVisual ? v.energyEndpoints : null;
		});

		// Audio cue when a Light Moth attaches to and drains the viewed vehicle's trail
		if (viewerId !== this.lastAudioViewerId) {
			this.lastAudioViewerId = viewerId;
			this.wasMothAttachedToViewer = fed;
			this.mothAudioPulseTimer = fed ? 0.45 : 0;
		} else if (fed && !this.wasMothAttachedToViewer) {
			soundFX.playMothAttachAlert();
			this.mothAudioPulseTimer = 0.85;
		} else if (fed) {
			this.mothAudioPulseTimer -= dt;
			if (this.mothAudioPulseTimer <= 0) {
				const limit = ctx.viewer ? ctx.viewer.getTrailLengthLimit() : MAX_TRAIL_LENGTH;
				const remainingFrac = MathUtils.clamp(
					(limit - FLOOR_TRAIL_LENGTH) / (MAX_TRAIL_LENGTH - FLOOR_TRAIL_LENGTH),
					0,
					1
				);
				soundFX.playMothDrainTick(remainingFrac);
				this.mothAudioPulseTimer = MathUtils.lerp(0.45, 0.9, remainingFrac);
			}
		} else {
			this.mothAudioPulseTimer = 0;
		}
		this.wasMothAttachedToViewer = fed;

		// Only show the ring around the Power Collector while a moth is attached to the viewed vehicle's tail
		const c = POWER_COLLECTORS[round] ?? POWER_COLLECTORS[0];
		if (!fed) {
			this.collectorMat.opacity = 0;
			this.collectorRing.visible = false;
		} else {
			this.collectorMat.opacity = MathUtils.damp(this.collectorMat.opacity, 0.5 + 0.2 * Math.sin(ctx.time * 5), 10, dt);
			this.collectorRing.visible = this.collectorMat.opacity > 0.01;
		}
		this.collectorRing.position.x = c.worldX;
		this.collectorRing.position.z = c.worldZ;
	}
}
