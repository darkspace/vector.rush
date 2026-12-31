/***********************************************************************************
Description: SoundFXManager - realtime procedural synth sound effects engine built on the
Web Audio API. Every sound is synthesized live (no samples):
- Per-vehicle engine voices (pitch tracks speed, speedpad boost, airborne state)
  routed through HRTF PannerNodes for 3D spatial audio with a simulated Doppler shift.
- Vehicle event one-shots (turn, strafe, jump launch, landing, crash, materialize).
- Center Power Tower electrical drone (spatialized at the tower column).
- UI sounds: menu navigation, chat notifications, point-pickup chime.
***********************************************************************************/

import { isAudioForceMuted } from './audioMute.js';
import { type CreatureEventReason, type CreatureKind } from '../shared/creatureDefs.js';
import { VEHICLE_STATE } from '../shared/protocol.js';
import {
	CARDINAL_DIR,
	ENGINE_IDLE_FREQ,
	GRID_HALF_EXTENT,
	GRID_SPACING,
	NON_PLAYER_ADJUSTED_SPEED,
	POWER_TOWER_HEIGHT,
	REACTOR_HEIGHT,
	evaluateReactorForcefieldOverlap,
	speedToEngineFrequency
} from '../shared/gridDefs.js';

/** Minimal positional/orientation interface (satisfied by THREE.Vector3). */
export interface Vec3Like {
	x: number;
	y: number;
	z: number;
}

/** Per-frame engine parameters for a vehicle voice. */
export interface VehicleAudioParams {
	state: VEHICLE_STATE;
	position: Vec3Like;
	cardinalDir: CARDINAL_DIR;
	speed: number;
	boosted: boolean;
	airborne: boolean;
	materializeFraction: number;
	isLocal: boolean;
}

/** Simulated speed of sound in world units / second (deliberately low for an exaggerated Doppler pass-by). */
const SPEED_OF_SOUND = 140.0;
/** Higher effective speed of sound for fast high-altitude spire arcs so Doppler feels dramatic yet musical. */
const SPIRE_SPEED_OF_SOUND = 420.0;
const SPIRE_WRAP_HALF_Z = GRID_HALF_EXTENT * GRID_SPACING;
const SPIRE_WRAP_FULL_Z = SPIRE_WRAP_HALF_Z * 2.0;
const MAX_CONCURRENT_SPIRE_FLIGHTS = 8;

interface SpireFlightVoice {
	spireId: number;
	panner: PannerNode;
	airFilter: BiquadFilterNode;
	voiceOut: GainNode;
	/** Continuous plasma core + FM modulator + fifth harmonic. */
	oscCore: OscillatorNode;
	oscFifth: OscillatorNode;
	oscFm: OscillatorNode;
	fmDepth: GainNode;
	coreFilter: BiquadFilterNode;
	coreGain: GainNode;
	/** Sub-harmonic gravity hum. */
	oscSub: OscillatorNode;
	subGain: GainNode;
	/** Counter-rotating gyroscopic ring shimmer with accelerating tremolo LFO. */
	oscShimmerA: OscillatorNode;
	oscShimmerB: OscillatorNode;
	shimmerFilter: BiquadFilterNode;
	shimmerTrem: GainNode;
	ringLfo: OscillatorNode;
	ringLfoDepth: GainNode;
	shimmerGain: GainNode;
	/** Continuous aerodynamic plasma wake whoosh. */
	jetSrc: AudioBufferSourceNode;
	jetFilter: BiquadFilterNode;
	jetGain: GainNode;
	/** 3D tracking & Doppler state. */
	lastPos: { x: number; y: number; z: number };
	velX: number;
	velY: number;
	velZ: number;
	lastProgress: number;
	lastBaseFreq: number;
	lastCoreCutoff: number;
	lastAirCutoff: number;
	lastDopplerCents: number;
	lastPanPos: { x: number; y: number; z: number };
	impacted: boolean;
	disposed: boolean;
	cleanupTimer: ReturnType<typeof setTimeout> | null;
}

interface VehicleVoice {
	key: object;
	panner: PannerNode;
	/** Input for one-shot event sounds (shares the vehicle's 3D panner). */
	eventIn: GainNode;
	/** Engine oscillators. */
	oscSaw: OscillatorNode;
	oscSquare: OscillatorNode;
	oscSub: OscillatorNode;
	oscWhine: OscillatorNode;
	whineGain: GainNode;
	filter: BiquadFilterNode;
	engineGain: GainNode;
	wobbleLfo: OscillatorNode;
	wobbleDepth: GainNode;
	/** Materialize shimmer voice. */
	matOscA: OscillatorNode;
	matOscB: OscillatorNode;
	matTrem: OscillatorNode;
	matTremDepth: GainNode;
	matGain: GainNode;
	/** Reactor forcefield pass-through synth voice (gated on vehicle front-enter to back-exit). */
	ffOscA: OscillatorNode;
	ffOscB: OscillatorNode;
	ffFmOsc: OscillatorNode;
	ffFmDepth: GainNode;
	ffNoiseSrc: AudioBufferSourceNode | null;
	ffNoiseFilter: BiquadFilterNode;
	ffGain: GainNode;
	/** Doppler / smoothing state. */
	lastPos: { x: number; y: number; z: number } | null;
	velX: number;
	velY: number;
	velZ: number;
	lastState: VEHICLE_STATE | null;
	bendCents: number;
	isLocal?: boolean;
}

export class SoundFXManager {
	private ctx: AudioContext | null = null;
	private master: GainNode | null = null;
	private compressor: DynamicsCompressorNode | null = null;
	private gameplayBus: GainNode | null = null;
	private uiBus: GainNode | null = null;
	private noiseBuffer: AudioBuffer | null = null;
	private voices: Map<object, VehicleVoice> = new Map<object, VehicleVoice>();
	private spireFlights: Map<number, SpireFlightVoice> = new Map<number, SpireFlightVoice>();
	private impactingSpireVoices: Set<SpireFlightVoice> = new Set<SpireFlightVoice>();
	private towerGain: GainNode | null = null;
	private towerPanner: PannerNode | null = null;
	private towerOscs: OscillatorNode[] = [];
	private towerCrackleTimer = 0.0;
	private reactorActive = true;
	private reactorWorldY = POWER_TOWER_HEIGHT + REACTOR_HEIGHT * 0.5;
	private gameplayActive = false;
	private gameplayDuck = 1.0;
	private masterVolume = 0.8;
	private forceMuted = false;
	private localVehicleEngineSound = true;
	private listenerPos = { x: 0, y: 0, z: 0 };
	private unlockBound = false;

	/* ------------------------------------------------------------------ */
	/* Initialization                                                      */
	/* ------------------------------------------------------------------ */

	public init(): void {
		if (this.ctx || typeof window === 'undefined') return;
		this.forceMuted = isAudioForceMuted();
		if (this.forceMuted) {
			return;
		}
		const Ctor: typeof AudioContext | undefined =
			(window as any).AudioContext || (window as any).webkitAudioContext;
		if (!Ctor) {
			console.warn('[SoundFXManager] Web Audio API not available.');
			return;
		}
		const ctx = new Ctor();
		this.ctx = ctx;

		this.compressor = ctx.createDynamicsCompressor();
		this.compressor.threshold.value = -18;
		this.compressor.knee.value = 12;
		this.compressor.ratio.value = 4;
		this.compressor.attack.value = 0.004;
		this.compressor.release.value = 0.2;

		this.master = ctx.createGain();
		this.master.gain.value = this.masterVolume;
		this.master.connect(this.compressor);
		this.compressor.connect(ctx.destination);

		this.gameplayBus = ctx.createGain();
		this.gameplayBus.gain.value = 0.0;
		this.gameplayBus.connect(this.master);

		this.uiBus = ctx.createGain();
		this.uiBus.gain.value = 0.7;
		this.uiBus.connect(this.master);

		// 2 seconds of white noise reused by all noise-based effects
		const len = Math.floor(ctx.sampleRate * 2.0);
		this.noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
		const data = this.noiseBuffer.getChannelData(0);
		for (let i = 0; i < len; i++) {
			data[i] = Math.random() * 2.0 - 1.0;
		}

		this.createPowerTowerDrone();
		this.setupAutoplayUnlock();
	}

	private setupAutoplayUnlock(): void {
		if (this.unlockBound || !this.ctx || typeof window === 'undefined') return;
		const unlock = (): void => {
			if (!this.ctx) return;
			if (this.ctx.state === 'suspended') {
				this.ctx.resume().catch(() => {});
			}
			if (this.ctx.state === 'running') {
				window.removeEventListener('pointerdown', unlock);
				window.removeEventListener('keydown', unlock);
				window.removeEventListener('touchstart', unlock);
				this.unlockBound = false;
			}
		};
		this.unlockBound = true;
		window.addEventListener('pointerdown', unlock, { passive: true });
		window.addEventListener('keydown', unlock, { passive: true });
		window.addEventListener('touchstart', unlock, { passive: true });
		if (this.ctx.state === 'suspended') {
			this.ctx.resume().catch(() => {});
		}
	}

	private get now(): number {
		return this.ctx ? this.ctx.currentTime : 0;
	}

	private createPanner(refDistance: number, rolloff: number, maxDistance = 600): PannerNode {
		const p = this.ctx!.createPanner();
		p.panningModel = 'HRTF';
		p.distanceModel = 'inverse';
		p.refDistance = refDistance;
		p.rolloffFactor = rolloff;
		p.maxDistance = maxDistance;
		p.coneInnerAngle = 360;
		p.coneOuterAngle = 360;
		return p;
	}

	private setPannerPos(p: PannerNode, x: number, y: number, z: number): void {
		const t = this.now;
		if (p.positionX) {
			p.positionX.setTargetAtTime(x, t, 0.02);
			p.positionY.setTargetAtTime(y, t, 0.02);
			p.positionZ.setTargetAtTime(z, t, 0.02);
		} else {
			(p as any).setPosition(x, y, z);
		}
	}

	/* ------------------------------------------------------------------ */
	/* Global controls                                                     */
	/* ------------------------------------------------------------------ */

	public setMasterVolume(vol: number): void {
		this.masterVolume = Math.max(0, Math.min(1, vol));
		if (this.master) {
			const effective = this.forceMuted ? 0 : this.masterVolume;
			this.master.gain.setTargetAtTime(effective, this.now, 0.05);
		}
	}

	public getMasterVolume(): number {
		return this.forceMuted ? 0 : this.masterVolume;
	}

	public isForceMuted(): boolean {
		return this.forceMuted;
	}

	/** Enables or disables continuous engine / motion sounds of the local client vehicle. */
	public setLocalVehicleEngineSound(enabled: boolean): void {
		this.localVehicleEngineSound = Boolean(enabled);
		if (!this.localVehicleEngineSound && this.ctx) {
			const t = this.now;
			for (const v of this.voices.values()) {
				if (v.isLocal) {
					v.engineGain.gain.cancelScheduledValues(t);
					v.engineGain.gain.setTargetAtTime(0.0, t, 0.04);
					v.matGain.gain.cancelScheduledValues(t);
					v.matGain.gain.setTargetAtTime(0.0, t, 0.04);
				}
			}
		}
	}

	public isLocalVehicleEngineSoundEnabled(): boolean {
		return this.localVehicleEngineSound;
	}

	/** Enables / disables in-game sounds (vehicle engines & power tower drone). */
	public setGameplayActive(active: boolean): void {
		this.gameplayActive = active;
		if (!active) {
			this.clearSpireFlights();
		}
		this.applyGameplayGain();
	}

	/** Ducks gameplay sounds (e.g. while the pause menu overlay is open). */
	public setGameplayDucked(ducked: boolean): void {
		this.gameplayDuck = ducked ? 0.35 : 1.0;
		this.applyGameplayGain();
	}

	private applyGameplayGain(): void {
		if (!this.gameplayBus) return;
		const target = this.gameplayActive ? this.gameplayDuck : 0.0;
		this.gameplayBus.gain.setTargetAtTime(target, this.now, 0.15);
	}

	/** Updates the 3D audio listener from the active camera's world position & orientation. */
	public updateListener(pos: Vec3Like, forward: Vec3Like, up: Vec3Like): void {
		if (!this.ctx) return;
		const l = this.ctx.listener;
		const t = this.now;
		this.listenerPos.x = pos.x;
		this.listenerPos.y = pos.y;
		this.listenerPos.z = pos.z;
		if (l.positionX) {
			l.positionX.setTargetAtTime(pos.x, t, 0.02);
			l.positionY.setTargetAtTime(pos.y, t, 0.02);
			l.positionZ.setTargetAtTime(pos.z, t, 0.02);
			l.forwardX.setTargetAtTime(forward.x, t, 0.02);
			l.forwardY.setTargetAtTime(forward.y, t, 0.02);
			l.forwardZ.setTargetAtTime(forward.z, t, 0.02);
			l.upX.setTargetAtTime(up.x, t, 0.02);
			l.upY.setTargetAtTime(up.y, t, 0.02);
			l.upZ.setTargetAtTime(up.z, t, 0.02);
		} else {
			(l as any).setPosition(pos.x, pos.y, pos.z);
			(l as any).setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
		}

		// Keep the reactor synth spatialized at the reactor's current 3D center
		if (this.towerPanner) {
			this.setPannerPos(this.towerPanner, 0, this.reactorWorldY, 0);
		}
	}

	/* ------------------------------------------------------------------ */
	/* Power Tower electrical drone                                        */
	/* ------------------------------------------------------------------ */

	private createPowerTowerDrone(): void {
		const ctx = this.ctx!;
		this.towerPanner = this.createPanner(42, 0.95, 900);
		this.setPannerPos(this.towerPanner, 0, this.reactorWorldY, 0);
		this.towerPanner.connect(this.gameplayBus!);

		this.towerGain = ctx.createGain();
		this.towerGain.gain.value = this.reactorActive ? 0.32 : 0.0;
		this.towerGain.connect(this.towerPanner);

		// Mains-style hum: 60 Hz fundamental + odd harmonics through a resonant bandpass
		const hum = ctx.createBiquadFilter();
		hum.type = 'lowpass';
		hum.frequency.value = 900;
		hum.Q.value = 6;
		hum.connect(this.towerGain);

		const freqs: [number, OscillatorType, number][] = [
			[60, 'sawtooth', 0.35],
			[60.4, 'sawtooth', 0.3],
			[120, 'square', 0.12],
			[180, 'sawtooth', 0.1],
			[30, 'sine', 0.45]
		];
		for (const [f, type, g] of freqs) {
			const o = ctx.createOscillator();
			o.type = type;
			o.frequency.value = f;
			const og = ctx.createGain();
			og.gain.value = g;
			o.connect(og);
			og.connect(hum);
			o.start();
			this.towerOscs.push(o);
		}

		// Slow filter sweep so the drone "breathes"
		const sweep = ctx.createOscillator();
		sweep.frequency.value = 0.18;
		const sweepDepth = ctx.createGain();
		sweepDepth.gain.value = 450;
		sweep.connect(sweepDepth);
		sweepDepth.connect(hum.frequency);
		sweep.start();
		this.towerOscs.push(sweep);

		// High-voltage sizzle: band-passed looping noise with amplitude flutter
		const sizzleSrc = ctx.createBufferSource();
		sizzleSrc.buffer = this.noiseBuffer;
		sizzleSrc.loop = true;
		const sizzleBp = ctx.createBiquadFilter();
		sizzleBp.type = 'bandpass';
		sizzleBp.frequency.value = 3200;
		sizzleBp.Q.value = 1.2;
		const sizzleGain = ctx.createGain();
		sizzleGain.gain.value = 0.05;
		const flutter = ctx.createOscillator();
		flutter.type = 'square';
		flutter.frequency.value = 13;
		const flutterDepth = ctx.createGain();
		flutterDepth.gain.value = 0.04;
		flutter.connect(flutterDepth);
		flutterDepth.connect(sizzleGain.gain);
		sizzleSrc.connect(sizzleBp);
		sizzleBp.connect(sizzleGain);
		sizzleGain.connect(this.towerGain);
		sizzleSrc.start();
		flutter.start();
		this.towerOscs.push(flutter);
	}

	/** Random electrical arc crackles from the tower. */
	private towerCrackle(): void {
		if (!this.ctx || !this.towerGain) return;
		const ctx = this.ctx;
		const t = this.now;
		const src = ctx.createBufferSource();
		src.buffer = this.noiseBuffer;
		src.playbackRate.value = 0.6 + Math.random() * 0.8;
		const bp = ctx.createBiquadFilter();
		bp.type = 'bandpass';
		bp.frequency.value = 1500 + Math.random() * 3500;
		bp.Q.value = 4;
		const g = ctx.createGain();
		const dur = 0.04 + Math.random() * 0.12;
		g.gain.setValueAtTime(0.0, t);
		g.gain.linearRampToValueAtTime(0.35 + Math.random() * 0.3, t + 0.004);
		g.gain.exponentialRampToValueAtTime(0.001, t + dur);
		src.connect(bp);
		bp.connect(g);
		g.connect(this.towerGain);
		src.start(t, Math.random() * 1.5, dur + 0.05);
	}

	/* ------------------------------------------------------------------ */
	/* Vehicle voices                                                      */
	/* ------------------------------------------------------------------ */

	private getVoice(key: object): VehicleVoice | null {
		if (!this.ctx || !this.gameplayBus) return null;
		let v = this.voices.get(key);
		if (v) return v;
		const ctx = this.ctx;

		const panner = this.createPanner(6, 1.25, 500);
		panner.connect(this.gameplayBus);

		const eventIn = ctx.createGain();
		eventIn.gain.value = 1.0;
		eventIn.connect(panner);

		// --- Engine: detuned saw + square + sub sine through a resonant lowpass, plus a turbine whine
		const engineGain = ctx.createGain();
		engineGain.gain.value = 0.0;
		engineGain.connect(panner);

		const filter = ctx.createBiquadFilter();
		filter.type = 'lowpass';
		filter.frequency.value = 400;
		filter.Q.value = 7;
		filter.connect(engineGain);

		const oscSaw = ctx.createOscillator();
		oscSaw.type = 'sawtooth';
		const oscSquare = ctx.createOscillator();
		oscSquare.type = 'square';
		const oscSub = ctx.createOscillator();
		oscSub.type = 'sine';
		const oscWhine = ctx.createOscillator();
		oscWhine.type = 'triangle';

		const sawG = ctx.createGain();
		sawG.gain.value = 0.35;
		const sqG = ctx.createGain();
		sqG.gain.value = 0.18;
		const subG = ctx.createGain();
		subG.gain.value = 0.6;
		const whineGain = ctx.createGain();
		whineGain.gain.value = 0.0;

		oscSaw.connect(sawG);
		sawG.connect(filter);
		oscSquare.connect(sqG);
		sqG.connect(filter);
		oscSub.connect(subG);
		subG.connect(engineGain);
		oscWhine.connect(whineGain);
		whineGain.connect(engineGain);

		// Pulsing wobble on the filter cutoff for a futuristic "light-cycle" growl
		const wobbleLfo = ctx.createOscillator();
		wobbleLfo.type = 'sine';
		wobbleLfo.frequency.value = 6.0;
		const wobbleDepth = ctx.createGain();
		wobbleDepth.gain.value = 120;
		wobbleLfo.connect(wobbleDepth);
		wobbleDepth.connect(filter.frequency);

		const baseF = ENGINE_IDLE_FREQ;
		oscSaw.frequency.value = baseF;
		oscSquare.frequency.value = baseF * 1.007;
		oscSub.frequency.value = baseF * 0.5;
		oscWhine.frequency.value = baseF * 6;

		// --- Materialize shimmer
		const matGain = ctx.createGain();
		matGain.gain.value = 0.0;
		matGain.connect(panner);
		const matTremGain = ctx.createGain();
		matTremGain.gain.value = 0.6;
		matTremGain.connect(matGain);
		const matOscA = ctx.createOscillator();
		matOscA.type = 'triangle';
		matOscA.frequency.value = 220;
		const matOscB = ctx.createOscillator();
		matOscB.type = 'sine';
		matOscB.frequency.value = 330;
		matOscA.connect(matTremGain);
		matOscB.connect(matTremGain);
		const matTrem = ctx.createOscillator();
		matTrem.type = 'square';
		matTrem.frequency.value = 8;
		const matTremDepth = ctx.createGain();
		matTremDepth.gain.value = 0.4;
		matTrem.connect(matTremDepth);
		matTremDepth.connect(matTremGain.gain);

		// --- Reactor forcefield pass-through synth (FM crystalline shimmer + swept bandpass plasma curtain)
		const ffGain = ctx.createGain();
		ffGain.gain.value = 0.0;
		ffGain.connect(panner);

		const ffOscA = ctx.createOscillator();
		ffOscA.type = 'sine';
		ffOscA.frequency.value = 540;
		const ffOscB = ctx.createOscillator();
		ffOscB.type = 'triangle';
		ffOscB.frequency.value = 810;
		const ffToneMixA = ctx.createGain();
		ffToneMixA.gain.value = 0.42;
		const ffToneMixB = ctx.createGain();
		ffToneMixB.gain.value = 0.24;
		ffOscA.connect(ffToneMixA);
		ffOscB.connect(ffToneMixB);
		ffToneMixA.connect(ffGain);
		ffToneMixB.connect(ffGain);

		const ffFmOsc = ctx.createOscillator();
		ffFmOsc.type = 'sine';
		ffFmOsc.frequency.value = 64;
		const ffFmDepth = ctx.createGain();
		ffFmDepth.gain.value = 60;
		ffFmOsc.connect(ffFmDepth);
		ffFmDepth.connect(ffOscA.frequency);
		ffFmDepth.connect(ffOscB.frequency);

		const ffNoiseFilter = ctx.createBiquadFilter();
		ffNoiseFilter.type = 'bandpass';
		ffNoiseFilter.frequency.value = 1400;
		ffNoiseFilter.Q.value = 4.2;
		const ffNoiseGain = ctx.createGain();
		ffNoiseGain.gain.value = 0.72;
		ffNoiseFilter.connect(ffNoiseGain);
		ffNoiseGain.connect(ffGain);

		let ffNoiseSrc: AudioBufferSourceNode | null = null;
		if (this.noiseBuffer) {
			ffNoiseSrc = ctx.createBufferSource();
			ffNoiseSrc.buffer = this.noiseBuffer;
			ffNoiseSrc.loop = true;
			ffNoiseSrc.connect(ffNoiseFilter);
			ffNoiseSrc.start();
		}

		for (const o of [oscSaw, oscSquare, oscSub, oscWhine, wobbleLfo, matOscA, matOscB, matTrem, ffOscA, ffOscB, ffFmOsc]) {
			o.start();
		}

		v = {
			key,
			panner,
			eventIn,
			oscSaw,
			oscSquare,
			oscSub,
			oscWhine,
			whineGain,
			filter,
			engineGain,
			wobbleLfo,
			wobbleDepth,
			matOscA,
			matOscB,
			matTrem,
			matTremDepth,
			matGain,
			ffOscA,
			ffOscB,
			ffFmOsc,
			ffFmDepth,
			ffNoiseSrc,
			ffNoiseFilter,
			ffGain,
			lastPos: null,
			velX: 0,
			velY: 0,
			velZ: 0,
			lastState: null,
			bendCents: 0,
			isLocal: Boolean((key as any).isLocal)
		};
		this.voices.set(key, v);
		return v;
	}

	public removeVehicle(key: object): void {
		const v = this.voices.get(key);
		if (!v) return;
		this.voices.delete(key);
		const t = this.now;
		v.engineGain.gain.setTargetAtTime(0, t, 0.05);
		v.matGain.gain.setTargetAtTime(0, t, 0.05);
		v.ffGain.gain.setTargetAtTime(0, t, 0.03);
		const stopAt = t + 0.4;
		for (const o of [
			v.oscSaw,
			v.oscSquare,
			v.oscSub,
			v.oscWhine,
			v.wobbleLfo,
			v.matOscA,
			v.matOscB,
			v.matTrem,
			v.ffOscA,
			v.ffOscB,
			v.ffFmOsc
		]) {
			try {
				o.stop(stopAt);
			} catch {
				// already stopped
			}
		}
		if (v.ffNoiseSrc) {
			try {
				v.ffNoiseSrc.stop(stopAt);
			} catch {
				// already stopped
			}
		}
		setTimeout(() => {
			try {
				v.panner.disconnect();
			} catch {
				// ignore
			}
		}, 600);
	}

	public removeAllVehicles(): void {
		for (const key of Array.from(this.voices.keys())) {
			this.removeVehicle(key);
		}
	}

	/**
	 * Per-frame update for a vehicle's continuous voices (engine / materialize shimmer).
	 * Engine pitch rises with speed and further when boosted on a speedpad or airborne.
	 */
	public updateVehicle(key: object, p: VehicleAudioParams, dt: number): void {
		const v = this.getVoice(key);
		if (!v || !this.ctx) return;
		const t = this.now;

		// Position + smoothed velocity (for simulated Doppler)
		const pos = p.position;
		if (v.lastPos && dt > 1e-4) {
			const k = Math.min(1.0, dt * 8.0);
			const vx = (pos.x - v.lastPos.x) / dt;
			const vy = (pos.y - v.lastPos.y) / dt;
			const vz = (pos.z - v.lastPos.z) / dt;
			// Ignore teleports (respawn / rewind / strafe)
			if (Math.abs(vx) < 200 && Math.abs(vz) < 200) {
				v.velX += (vx - v.velX) * k;
				v.velY += (vy - v.velY) * k;
				v.velZ += (vz - v.velZ) * k;
			}
		}
		v.lastPos = { x: pos.x, y: pos.y, z: pos.z };
		v.isLocal = p.isLocal;
		this.setPannerPos(v.panner, pos.x, pos.y + 0.8, pos.z);

		// Doppler factor: positive radial velocity (moving away) lowers pitch
		let dopplerCents = 0;
		if (!p.isLocal) {
			const dx = pos.x - this.listenerPos.x;
			const dy = pos.y - this.listenerPos.y;
			const dz = pos.z - this.listenerPos.z;
			const dist = Math.hypot(dx, dy, dz);
			if (dist > 0.5) {
				const radial = (v.velX * dx + v.velY * dy + v.velZ * dz) / dist;
				const clamped = Math.max(-SPEED_OF_SOUND * 0.6, Math.min(SPEED_OF_SOUND * 0.6, radial));
				const factor = SPEED_OF_SOUND / (SPEED_OF_SOUND + clamped);
				dopplerCents = 1200 * Math.log2(factor);
			}
		}

		// Decay turn / strafe pitch-bend quickly back to zero (exponential decay)
		v.bendCents *= Math.exp(-dt * 10.0);
		if (Math.abs(v.bendCents) < 1.0) v.bendCents = 0.0;

		const driving = p.state === VEHICLE_STATE.DRIVING || p.state === VEHICLE_STATE.REWINDING;
		const materializing = p.state === VEHICLE_STATE.MATERIALIZING;

		// State transitions
		if (v.lastState !== p.state) {
			if (v.lastState === VEHICLE_STATE.MATERIALIZING && driving) {
				this.playMaterializeComplete(v);
			}
			v.lastState = p.state;
		}

		if (driving) {
			const baseSpeed = p.boosted ? 40.0 : 20.0;
			const speedRatio = Math.max(0, p.speed / baseSpeed);
			const speedNorm = Math.max(0, p.speed / NON_PLAYER_ADJUSTED_SPEED);

			// Engine fundamental matches exact musical note frequencies across all speed tiers & boosts:
			// C2 (13.33 m/s), G2 (20), C3 (26.67), D3 (30), G3 (40), A3 (45), D4 (60), A4 (90).
			let f = speedToEngineFrequency(p.speed);
			if (p.airborne) f *= 1.18;
			if (p.state === VEHICLE_STATE.REWINDING) f *= 1.35;

			// Grid-line synchronized pitch modulation:
			// Intersections are spaced every GRID_SPACING (5.0m) in world coordinates.
			// Along any street, the transversal coordinate is at an intersection line (cos = 1.0),
			// while the longitudinal coordinate sweeps continuously through [-1.0, 1.0].
			// Rise in pitch at intersections (phase = +1.0) and lower halfway between (phase = -1.0).
			let gridPhase = 0.0;
			let gridSpeedBlend = 0.0;
			if (p.speed > 0.1) {
				const cx = Math.cos((2.0 * Math.PI / GRID_SPACING) * pos.x);
				const cz = Math.cos((2.0 * Math.PI / GRID_SPACING) * pos.z);
				gridPhase = Math.min(cx, cz);
				gridSpeedBlend = Math.min(1.0, Math.max(0.0, (p.speed - 0.5) / 4.0));
				const gridPitchMultiplier = 1.0 + 0.08 * gridPhase * gridSpeedBlend;
				f *= gridPitchMultiplier;
			}

			const cents = dopplerCents + v.bendCents;
			const tc = 0.025;
			v.oscSaw.frequency.setTargetAtTime(f, t, tc);
			v.oscSquare.frequency.setTargetAtTime(f * 1.007, t, tc);
			v.oscSub.frequency.setTargetAtTime(f * 0.5, t, tc);
			v.oscWhine.frequency.setTargetAtTime(f * (p.boosted ? 8.0 : 6.0), t, tc);
			for (const o of [v.oscSaw, v.oscSquare, v.oscSub, v.oscWhine]) {
				o.detune.setTargetAtTime(cents, t, 0.025);
			}
			const baseCutoff = 260 + Math.min(2.5, speedNorm) * 900 + (p.boosted ? 1400 : 0) + (p.airborne ? 600 : 0);
			const cutoffMod = Math.max(0.4, 1.0 + v.bendCents / 2400.0);
			const cutoff = baseCutoff * (1.0 + 0.10 * gridPhase * gridSpeedBlend) * cutoffMod;
			v.filter.frequency.setTargetAtTime(cutoff, t, 0.035);
			v.wobbleLfo.frequency.setTargetAtTime(4 + Math.min(2.5, speedNorm) * 8 + (p.boosted ? 10 : 0), t, 0.1);
			v.wobbleDepth.gain.setTargetAtTime(80 + Math.min(2.0, speedNorm) * 160, t, 0.1);
			v.whineGain.gain.setTargetAtTime((p.boosted ? 0.14 * Math.min(1.6, speedRatio) : 0.03 * Math.min(1.5, speedNorm)) * (p.airborne ? 1.5 : 1.0), t, 0.1);
			const isSilenced = p.isLocal && !this.localVehicleEngineSound;
			const baseLevel = (p.isLocal ? 0.20 : 0.275) * (0.55 + 0.45 * Math.min(1.2, speedNorm)) * (p.airborne ? 0.8 : 1.0);
			const level = isSilenced ? 0.0 : baseLevel;
			v.engineGain.gain.setTargetAtTime(level, t, 0.08);
			v.matGain.gain.setTargetAtTime(0.0, t, 0.05);
		} else if (materializing) {
			const isSilenced = p.isLocal && !this.localVehicleEngineSound;
			const frac = Math.max(0, Math.min(1, p.materializeFraction));
			v.engineGain.gain.setTargetAtTime(0.0, t, 0.05);
			const mf = 180 + frac * frac * 900;
			v.matOscA.frequency.setTargetAtTime(mf, t, 0.05);
			v.matOscB.frequency.setTargetAtTime(mf * 1.5, t, 0.05);
			v.matOscA.detune.setTargetAtTime(dopplerCents, t, 0.03);
			v.matOscB.detune.setTargetAtTime(dopplerCents, t, 0.03);
			v.matTrem.frequency.setTargetAtTime(6 + frac * 30, t, 0.05);
			const baseLevel = (p.isLocal ? 0.08 : 0.1) * (0.4 + 0.6 * frac);
			const level = isSilenced ? 0.0 : baseLevel;
			v.matGain.gain.setTargetAtTime(level, t, 0.05);
		} else {
			v.engineGain.gain.setTargetAtTime(0.0, t, 0.04);
			v.matGain.gain.setTargetAtTime(0.0, t, 0.04);
		}

		// Reactor forcefield wall pass-through synth:
		// Starts the instant the vehicle front enters ±REACTOR_FORCEFIELD_HALF_SIZE and stops the instant the rear exits.
		if (driving && p.speed > 0.1) {
			const overlap = evaluateReactorForcefieldOverlap(
				pos.x,
				pos.z,
				p.cardinalDir,
				p.state === VEHICLE_STATE.REWINDING
			);
			if (overlap.active) {
				const env = overlap.envelope;
				const prog = overlap.progress;
				const speedNorm = Math.min(2.2, Math.max(0.5, p.speed / NON_PLAYER_ADJUSTED_SPEED));
				const baseF = (520.0 + 380.0 * env + 120.0 * prog) * (p.airborne ? 1.14 : 1.0) * (0.9 + 0.12 * speedNorm);
				v.ffOscA.frequency.setTargetAtTime(baseF, t, 0.015);
				v.ffOscB.frequency.setTargetAtTime(baseF * 1.498, t, 0.015);
				v.ffOscA.detune.setTargetAtTime(dopplerCents, t, 0.02);
				v.ffOscB.detune.setTargetAtTime(dopplerCents, t, 0.02);
				v.ffFmOsc.frequency.setTargetAtTime(56.0 + 44.0 * env + 14.0 * speedNorm, t, 0.02);
				v.ffFmDepth.gain.setTargetAtTime(42.0 + 118.0 * env, t, 0.02);
				v.ffNoiseFilter.frequency.setTargetAtTime(680.0 + 2500.0 * env + 350.0 * speedNorm, t, 0.015);
				const ffLevel = (p.isLocal ? 0.24 : 0.28) * (0.45 + 0.55 * env);
				v.ffGain.gain.setTargetAtTime(ffLevel, t, 0.010);
			} else {
				v.ffGain.gain.setTargetAtTime(0.0, t, 0.014);
			}
		} else {
			v.ffGain.gain.setTargetAtTime(0.0, t, 0.014);
		}
	}

	/* ------------------------------------------------------------------ */
	/* One-shot helpers                                                    */
	/* ------------------------------------------------------------------ */

	private tone(
		dest: AudioNode,
		type: OscillatorType,
		f0: number,
		f1: number,
		start: number,
		dur: number,
		peak: number,
		attack = 0.005
	): void {
		const ctx = this.ctx!;
		const o = ctx.createOscillator();
		o.type = type;
		o.frequency.setValueAtTime(f0, start);
		if (f1 !== f0) {
			o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), start + dur);
		}
		const g = ctx.createGain();
		g.gain.setValueAtTime(0.0001, start);
		g.gain.exponentialRampToValueAtTime(peak, start + attack);
		g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
		o.connect(g);
		g.connect(dest);
		o.start(start);
		o.stop(start + dur + 0.05);
	}

	private noise(
		dest: AudioNode,
		filterType: BiquadFilterType,
		f0: number,
		f1: number,
		q: number,
		start: number,
		dur: number,
		peak: number,
		attack = 0.005
	): void {
		const ctx = this.ctx!;
		const src = ctx.createBufferSource();
		src.buffer = this.noiseBuffer;
		const flt = ctx.createBiquadFilter();
		flt.type = filterType;
		flt.Q.value = q;
		flt.frequency.setValueAtTime(f0, start);
		if (f1 !== f0) {
			flt.frequency.exponentialRampToValueAtTime(Math.max(20, f1), start + dur);
		}
		const g = ctx.createGain();
		g.gain.setValueAtTime(0.0001, start);
		g.gain.exponentialRampToValueAtTime(peak, start + attack);
		g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
		src.connect(flt);
		flt.connect(g);
		g.connect(dest);
		src.start(start, Math.random() * 1.0);
		src.stop(start + dur + 0.05);
	}

	private isRunning(): boolean {
		return !!this.ctx && this.ctx.state === 'running';
	}

	/* ------------------------------------------------------------------ */
	/* Vehicle event sounds (spatialized through the vehicle's panner)     */
	/* ------------------------------------------------------------------ */

	/** 90-degree turn: sharply drop the engine frequency and quickly raise it back. */
	public vehicleTurn(key: object, _turnDir = 0): void {
		if (!this.isRunning()) return;
		const v = this.getVoice(key);
		if (!v || (v.isLocal && !this.localVehicleEngineSound)) return;
		const t = this.now;
		// Sharply drop engine frequency (approx -900 cents / ~40% frequency drop)
		v.bendCents = -900;
		for (const o of [v.oscSaw, v.oscSquare, v.oscSub, v.oscWhine]) {
			o.detune.cancelScheduledValues(t);
			o.detune.setTargetAtTime(v.bendCents, t, 0.012);
		}
	}

	/** Lateral speedpad strafe: sharply raise the engine frequency and quickly drop it back down. */
	public vehicleStrafe(key: object, _strafeDir = 0): void {
		if (!this.isRunning()) return;
		const v = this.getVoice(key);
		if (!v || (v.isLocal && !this.localVehicleEngineSound)) return;
		const t = this.now;
		// Sharply raise engine frequency (approx +850 cents / ~63% frequency surge)
		v.bendCents = 850;
		for (const o of [v.oscSaw, v.oscSquare, v.oscSub, v.oscWhine]) {
			o.detune.cancelScheduledValues(t);
			o.detune.setTargetAtTime(v.bendCents, t, 0.012);
		}
	}

	/** Jump launch: rising "whoomp" and air rush. */
	public vehicleJump(key: object): void {
		if (!this.isRunning()) return;
		const v = this.getVoice(key);
		if (!v || (v.isLocal && !this.localVehicleEngineSound)) return;
		const t = this.now;
		this.tone(v.eventIn, 'sine', 110, 420, t, 0.28, 0.35);
		this.tone(v.eventIn, 'triangle', 220, 880, t, 0.22, 0.1);
		this.noise(v.eventIn, 'bandpass', 600, 2800, 1.5, t, 0.4, 0.2, 0.05);
	}

	/** Jump touchdown: low thud + gravel-less impact noise. */
	public vehicleLand(key: object): void {
		if (!this.isRunning()) return;
		const v = this.getVoice(key);
		if (!v || (v.isLocal && !this.localVehicleEngineSound)) return;
		const t = this.now;
		this.tone(v.eventIn, 'sine', 160, 45, t, 0.25, 0.5);
		this.noise(v.eventIn, 'lowpass', 1800, 200, 1.0, t, 0.18, 0.3);
	}

	/** Crash / derez: electrical explosion with descending shatter. */
	public vehicleCrash(key: object): void {
		if (!this.isRunning()) return;
		const v = this.getVoice(key);
		if (!v) return;
		const t = this.now;
		// Kill engine immediately
		v.engineGain.gain.cancelScheduledValues(t);
		v.engineGain.gain.setTargetAtTime(0.0, t, 0.02);
		// Impact boom
		this.tone(v.eventIn, 'sine', 140, 28, t, 0.9, 0.9);
		this.tone(v.eventIn, 'sawtooth', 320, 40, t, 0.7, 0.25);
		// Explosion noise
		this.noise(v.eventIn, 'lowpass', 5000, 150, 0.7, t, 1.3, 0.8, 0.003);
		// Electrical crackle burst
		for (let i = 0; i < 9; i++) {
			const st = t + 0.05 + Math.random() * 0.9;
			this.noise(v.eventIn, 'bandpass', 2000 + Math.random() * 4000, 1500, 6, st, 0.05 + Math.random() * 0.08, 0.35);
		}
		// Descending digital shatter arpeggio
		const notes = [1760, 1320, 990, 740, 554, 415];
		for (let i = 0; i < notes.length; i++) {
			this.tone(v.eventIn, 'square', notes[i], notes[i] * 0.94, t + 0.08 + i * 0.07, 0.12, 0.05);
		}
	}

	/** Materialization lock-in chime when a vehicle finishes materializing. */
	private playMaterializeComplete(v: VehicleVoice): void {
		if (!this.isRunning()) return;
		if (v.isLocal && !this.localVehicleEngineSound) return;
		const t = this.now;
		v.matGain.gain.cancelScheduledValues(t);
		v.matGain.gain.setTargetAtTime(0.0, t, 0.03);
		this.tone(v.eventIn, 'triangle', 660, 660, t, 0.25, 0.12);
		this.tone(v.eventIn, 'triangle', 990, 990, t + 0.06, 0.3, 0.1);
		this.tone(v.eventIn, 'sine', 1320, 1320, t + 0.12, 0.45, 0.08);
		this.noise(v.eventIn, 'highpass', 4000, 8000, 0.7, t, 0.3, 0.08);
	}

	/* ------------------------------------------------------------------ */
	/* Pickups                                                             */
	/* ------------------------------------------------------------------ */

	/**
	 * Point-pickup collected: bright sparkling arpeggio. Spatialized at `pos` when provided
	 * (remote players), otherwise played directly (local player).
	 */
	public pickup(pos?: Vec3Like | null): void {
		if (!this.isRunning() || !this.ctx) return;
		const ctx = this.ctx;
		const t = this.now;
		let dest: AudioNode = this.uiBus!;
		let panner: PannerNode | null = null;
		if (pos) {
			panner = this.createPanner(10, 1.2, 500);
			panner.connect(this.gameplayBus!);
			if (panner.positionX) {
				panner.positionX.value = pos.x;
				panner.positionY.value = pos.y + 2;
				panner.positionZ.value = pos.z;
			} else {
				(panner as any).setPosition(pos.x, pos.y + 2, pos.z);
			}
			dest = panner;
		}
		const out = ctx.createGain();
		out.gain.value = 0.9;
		out.connect(dest);

		const notes = [1046.5, 1318.5, 1568.0, 2093.0, 2637.0];
		for (let i = 0; i < notes.length; i++) {
			const st = t + i * 0.055;
			this.tone(out, 'triangle', notes[i], notes[i], st, 0.35, 0.16);
			this.tone(out, 'sine', notes[i] * 2, notes[i] * 2, st, 0.25, 0.05);
		}
		// Coin-like shimmer sweep
		this.tone(out, 'square', 900, 3600, t, 0.4, 0.04);
		this.noise(out, 'highpass', 6000, 9000, 0.7, t + 0.05, 0.5, 0.06, 0.05);
		if (panner) {
			setTimeout(() => {
				try {
					panner!.disconnect();
				} catch {
					// ignore
				}
			}, 1500);
		}
	}

	/**
	 * Point-pickup streak sound (Tiers 2 to 5):
	 * Plays distinct escalating arcade synthesizer audio effects for consecutive pickups within 5s:
	 *  - Tier 2 (2X): E-major / D-major dual-harmonic arpeggio with twin rising chime sweep.
	 *  - Tier 3 (3X): Rapid 6-step ascending arpeggio with punchy sub-thump and glissando chirp.
	 *  - Tier 4 (4X): High-velocity 7-note lightning trill with seismic bass punch and dual power sweeps.
	 *  - Tier 5 (5X): Full triumphant double-octave fanfare with deep sub impact, hyper-warp siren,
	 *                 and sustained crystalline victory chord shimmer.
	 */
	public pickupStreak(tier: number, pos?: Vec3Like | null): void {
		if (!this.isRunning() || !this.ctx) return;
		if (tier <= 1) {
			this.pickup(pos);
			return;
		}

		const ctx = this.ctx;
		const t = this.now;
		let dest: AudioNode = this.uiBus!;
		let panner: PannerNode | null = null;
		if (pos) {
			panner = this.createPanner(12, 1.2, 600);
			panner.connect(this.gameplayBus!);
			if (panner.positionX) {
				panner.positionX.value = pos.x;
				panner.positionY.value = pos.y + 2;
				panner.positionZ.value = pos.z;
			} else {
				(panner as any).setPosition(pos.x, pos.y + 2, pos.z);
			}
			dest = panner;
		}
		const out = ctx.createGain();
		out.gain.value = 1.0;
		out.connect(dest);

		const effectiveTier = Math.min(5, Math.max(2, Math.floor(tier)));

		if (effectiveTier === 2) {
			// Tier 2 (2X Streak): Bright, punchy dual-tone arpeggio with twin rising sweeps
			const notes = [1318.5, 1648.1, 1975.5, 2637.0, 3296.3]; // E6, G#6, B6, E7, G#7
			for (let i = 0; i < notes.length; i++) {
				const st = t + i * 0.045;
				this.tone(out, 'triangle', notes[i], notes[i], st, 0.32, 0.18);
				this.tone(out, 'sine', notes[i] * 2, notes[i] * 2, st, 0.22, 0.06);
			}
			// Low-mid punch + twin sweeps
			this.tone(out, 'sine', 320, 90, t, 0.16, 0.22);
			this.tone(out, 'square', 1200, 4800, t, 0.35, 0.05);
			this.tone(out, 'triangle', 1800, 5600, t + 0.04, 0.30, 0.06);
			this.noise(out, 'bandpass', 4500, 8500, 2.0, t + 0.03, 0.35, 0.07, 0.03);
		} else if (effectiveTier === 3) {
			// Tier 3 (3X Streak): 6-step rapid arpeggio + laser chirp glissando + punchy sub
			const notes = [1568.0, 1975.5, 2349.3, 3136.0, 3951.0, 4698.6]; // G6, B6, D7, G7, B7, D8
			for (let i = 0; i < notes.length; i++) {
				const st = t + i * 0.038;
				this.tone(out, 'triangle', notes[i], notes[i], st, 0.34, 0.20);
				this.tone(out, 'sawtooth', notes[i] * 0.5, notes[i] * 0.5, st, 0.18, 0.04);
				this.tone(out, 'sine', notes[i] * 2, notes[i] * 2, st, 0.20, 0.06);
			}
			// Sub drop punch
			this.tone(out, 'sine', 260, 60, t, 0.22, 0.32);
			// Laser chirp glissando
			this.tone(out, 'sawtooth', 1400, 6800, t, 0.38, 0.08);
			this.tone(out, 'sine', 2200, 7500, t + 0.05, 0.32, 0.07);
			this.noise(out, 'bandpass', 5200, 11000, 3.0, t + 0.04, 0.40, 0.10, 0.02);
		} else if (effectiveTier === 4) {
			// Tier 4 (4X Streak): 7-step electric lightning trill + deep bass impact + dual sonic sweeps
			const notes = [1760.0, 2217.5, 2637.0, 3520.0, 4434.9, 5274.0, 7040.0]; // A6, C#7, E7, A7, C#8, E8, A8
			for (let i = 0; i < notes.length; i++) {
				const st = t + i * 0.032;
				this.tone(out, 'triangle', notes[i], notes[i], st, 0.36, 0.22);
				this.tone(out, 'square', notes[i] * 0.5, notes[i] * 0.5, st, 0.16, 0.04);
				this.tone(out, 'sine', notes[i] * 1.5, notes[i] * 1.5, st, 0.22, 0.07);
			}
			// Heavy sub punch
			this.tone(out, 'sine', 340, 50, t, 0.32, 0.45);
			this.tone(out, 'sawtooth', 180, 40, t, 0.25, 0.18);
			// Dual hypersonic sweeps
			this.tone(out, 'sawtooth', 1800, 8500, t, 0.42, 0.08);
			this.tone(out, 'square', 1200, 7800, t + 0.04, 0.36, 0.06);
			this.noise(out, 'highpass', 6500, 12500, 2.5, t + 0.02, 0.50, 0.12, 0.02);
		} else {
			// Tier 5 (5X Streak / Max Tier): Double-octave triumphant fanfare, seismic shockwave, hyper-warp siren, sustained shimmer
			const notes = [1046.5, 1318.5, 1568.0, 2093.0, 2637.0, 3136.0, 4186.0, 5274.0]; // C6, E6, G6, C7, E7, G7, C8, E8
			for (let i = 0; i < notes.length; i++) {
				const st = t + i * 0.028;
				this.tone(out, 'triangle', notes[i], notes[i], st, 0.38, 0.24);
				this.tone(out, 'sawtooth', notes[i], notes[i], st, 0.24, 0.05);
				this.tone(out, 'sine', notes[i] * 2, notes[i] * 2, st, 0.22, 0.08);
			}
			// Sustained victory chord at apex (C7, E7, G7, C8)
			const chordStart = t + 0.22;
			const chordNotes = [2093.0, 2637.0, 3136.0, 4186.0];
			for (let i = 0; i < chordNotes.length; i++) {
				this.tone(out, 'triangle', chordNotes[i], chordNotes[i], chordStart, 0.65, 0.20, 0.02);
				this.tone(out, 'sine', chordNotes[i] * 2, chordNotes[i] * 2, chordStart, 0.55, 0.10, 0.02);
			}
			// Seismic shockwave impact
			this.tone(out, 'sine', 400, 40, t, 0.45, 0.60);
			this.tone(out, 'sawtooth', 220, 35, t, 0.35, 0.25);
			// Hyper-warp siren sweep
			this.tone(out, 'sine', 1600, 9800, t + 0.05, 0.45, 0.14);
			this.tone(out, 'sawtooth', 2400, 10500, t + 0.08, 0.35, 0.08);
			// Sparkle pings
			this.tone(out, 'triangle', 5587.6, 5587.6, t + 0.16, 0.35, 0.14);
			this.tone(out, 'triangle', 7040.0, 7040.0, t + 0.24, 0.40, 0.14);
			this.tone(out, 'sine', 8870.0, 8870.0, t + 0.32, 0.48, 0.12);
			this.noise(out, 'bandpass', 3500, 13000, 1.8, t + 0.05, 0.60, 0.15, 0.02);
		}

		if (panner) {
			setTimeout(() => {
				try {
					panner!.disconnect();
				} catch {
					// ignore
				}
			}, 2000);
		}
	}

	/**
	 * Magnetic obstacle point pickup collected:
	 * High-energy magnetic discharge implosion followed by ascending warp launch whistle.
	 * Spatialized at `pos`.
	 */
	public magneticPickup(pos?: Vec3Like | null): void {
		if (!this.isRunning() || !this.ctx) return;
		const ctx = this.ctx;
		const t = this.now;
		let dest: AudioNode = this.uiBus!;
		let panner: PannerNode | null = null;
		if (pos) {
			panner = this.createPanner(12, 1.2, 600);
			panner.connect(this.gameplayBus!);
			if (panner.positionX) {
				panner.positionX.value = pos.x;
				panner.positionY.value = pos.y + 2;
				panner.positionZ.value = pos.z;
			} else {
				(panner as any).setPosition(pos.x, pos.y + 2, pos.z);
			}
			dest = panner;
		}
		const out = ctx.createGain();
		out.gain.value = 1.0;
		out.connect(dest);

		// 1. Magnetic resonance snap: low-frequency rapid descending sweep
		this.tone(out, 'sawtooth', 380, 40, t, 0.5, 0.22);
		this.tone(out, 'sine', 190, 30, t, 0.6, 0.28);

		// 2. High-voltage electromagnetic arc chirp
		const harmonics = [880, 1320, 1760, 2640, 3520];
		for (let i = 0; i < harmonics.length; i++) {
			const st = t + i * 0.035;
			this.tone(out, 'triangle', harmonics[i], harmonics[i] * 1.5, st, 0.35, 0.14);
		}

		// 3. Ascending warp launch whistle shooting up into the sky
		this.tone(out, 'sine', 950, 4400, t + 0.06, 0.55, 0.45);
		this.noise(out, 'bandpass', 2400, 4800, 1.2, t + 0.05, 0.4, 0.22, 0.08);

		if (panner) {
			setTimeout(() => {
				try {
					panner!.disconnect();
				} catch {
					// ignore
				}
			}, 1800);
		}
	}

	/* ------------------------------------------------------------------ */
	/* UI sounds                                                           */
	/* ------------------------------------------------------------------ */

	/** Incoming chat message notification ping. */
	public chatNotify(isSystem = false): void {
		if (!this.isRunning()) return;
		const t = this.now;
		const out = this.uiBus!;
		if (isSystem) {
			this.tone(out, 'sine', 740, 740, t, 0.12, 0.12);
			return;
		}
		this.tone(out, 'sine', 880, 880, t, 0.16, 0.18);
		this.tone(out, 'sine', 1320, 1320, t + 0.09, 0.24, 0.16);
		this.tone(out, 'triangle', 2640, 2640, t + 0.09, 0.14, 0.03);
	}

	/** Menu cursor moved. */
	public menuMove(): void {
		if (!this.isRunning()) return;
		const t = this.now;
		this.tone(this.uiBus!, 'square', 1100, 900, t, 0.05, 0.05, 0.002);
		this.tone(this.uiBus!, 'sine', 2200, 2200, t, 0.04, 0.03, 0.002);
	}

	/** Menu item activated. */
	public menuSelect(): void {
		if (!this.isRunning()) return;
		const t = this.now;
		this.tone(this.uiBus!, 'square', 660, 660, t, 0.07, 0.06, 0.002);
		this.tone(this.uiBus!, 'square', 990, 990, t + 0.06, 0.1, 0.06, 0.002);
		this.tone(this.uiBus!, 'sine', 1980, 1980, t + 0.06, 0.18, 0.05);
	}

	/** Menu back / close. */
	public menuBack(): void {
		if (!this.isRunning()) return;
		const t = this.now;
		this.tone(this.uiBus!, 'square', 880, 880, t, 0.06, 0.05, 0.002);
		this.tone(this.uiBus!, 'square', 520, 520, t + 0.05, 0.1, 0.05, 0.002);
	}

	/** Menu opened. */
	public menuOpen(): void {
		if (!this.isRunning()) return;
		const t = this.now;
		this.tone(this.uiBus!, 'sawtooth', 220, 880, t, 0.16, 0.05);
		this.noise(this.uiBus!, 'bandpass', 800, 4000, 2.0, t, 0.16, 0.06);
	}

	/* ------------------------------------------------------------------ */
	/* Spire Launch -> Arc Flight -> Reactor Impact (3D Spatial DSP)       */
	/* ------------------------------------------------------------------ */

	private wrapSpatialZ(worldZ: number): number {
		let dz = worldZ - this.listenerPos.z;
		if (dz > SPIRE_WRAP_HALF_Z) dz -= SPIRE_WRAP_FULL_Z;
		else if (dz < -SPIRE_WRAP_HALF_Z) dz += SPIRE_WRAP_FULL_Z;
		return this.listenerPos.z + dz;
	}

	private computeAirCutoff(x: number, y: number, panZ: number): number {
		const dist = Math.hypot(
			x - this.listenerPos.x,
			y - this.listenerPos.y,
			panZ - this.listenerPos.z
		);
		const norm = Math.max(0.0, Math.min(1.0, (dist - 50.0) / 600.0));
		return 14000.0 * Math.pow(1700.0 / 14000.0, norm);
	}

	private setPannerPosImmediate(p: PannerNode, x: number, y: number, z: number): void {
		const t = this.now;
		if (p.positionX) {
			p.positionX.cancelScheduledValues(t);
			p.positionY.cancelScheduledValues(t);
			p.positionZ.cancelScheduledValues(t);
			p.positionX.setValueAtTime(x, t);
			p.positionY.setValueAtTime(y, t);
			p.positionZ.setValueAtTime(z, t);
		} else {
			(p as any).setPosition(x, y, z);
		}
	}

	private stopSpireFlightOscillators(v: SpireFlightVoice, stopTime: number): void {
		const stoppables: { stop: (when?: number) => void }[] = [
			v.oscCore,
			v.oscFifth,
			v.oscFm,
			v.oscSub,
			v.oscShimmerA,
			v.oscShimmerB,
			v.ringLfo,
			v.jetSrc
		];
		for (const node of stoppables) {
			try {
				node.stop(stopTime);
			} catch {
				// already stopped
			}
		}
	}

	private disposeSpireVoice(v: SpireFlightVoice, immediate = false): void {
		if (v.disposed) return;
		v.disposed = true;
		if (v.cleanupTimer !== null) {
			clearTimeout(v.cleanupTimer);
			v.cleanupTimer = null;
		}
		if (this.spireFlights.get(v.spireId) === v) {
			this.spireFlights.delete(v.spireId);
		}
		this.impactingSpireVoices.delete(v);

		if (this.ctx) {
			const t = this.now;
			if (!immediate) {
				v.voiceOut.gain.cancelScheduledValues(t);
				v.voiceOut.gain.setTargetAtTime(0.0001, t, 0.015);
				this.stopSpireFlightOscillators(v, t + 0.06);
				setTimeout(() => {
					try {
						v.voiceOut.disconnect();
						v.airFilter.disconnect();
						v.panner.disconnect();
					} catch {
						// ignore
					}
				}, 90);
				return;
			}
			this.stopSpireFlightOscillators(v, t);
		}
		try {
			v.voiceOut.disconnect();
			v.airFilter.disconnect();
			v.panner.disconnect();
		} catch {
			// ignore
		}
	}

	private createSpireFlightVoice(
		spireId: number,
		startPos: Vec3Like,
		initialU: number,
		playLaunchTransient: boolean
	): SpireFlightVoice | null {
		if (!this.isRunning() || !this.ctx || !this.gameplayBus) return null;

		const existing = this.spireFlights.get(spireId);
		if (existing) {
			this.disposeSpireVoice(existing, false);
		}
		// Keep active concurrent spire flight voices bounded
		while (this.spireFlights.size >= MAX_CONCURRENT_SPIRE_FLIGHTS) {
			const oldest = this.spireFlights.values().next().value;
			if (!oldest) break;
			this.disposeSpireVoice(oldest, false);
		}

		const ctx = this.ctx;
		const t = this.now;
		const panZ = this.wrapSpatialZ(startPos.z);
		const airCutoff = this.computeAirCutoff(startPos.x, startPos.y, panZ);

		// 3D HRTF spatializer: loud when close (<= 36m), smoothly decaying yet faintly audible across the arena
		const panner = this.createPanner(36, 1.05, 1200);
		this.setPannerPosImmediate(panner, startPos.x, startPos.y, panZ);
		panner.connect(this.gameplayBus);

		const airFilter = ctx.createBiquadFilter();
		airFilter.type = 'lowpass';
		airFilter.Q.value = 0.707;
		airFilter.frequency.setValueAtTime(airCutoff, t);
		airFilter.connect(panner);

		const voiceOut = ctx.createGain();
		voiceOut.gain.setValueAtTime(0.95, t);
		voiceOut.connect(airFilter);

		// Layer A: FM-modulated plasma core sawtooth + fifth-harmonic companion through resonant sweeping lowpass
		const coreFilter = ctx.createBiquadFilter();
		coreFilter.type = 'lowpass';
		coreFilter.frequency.setValueAtTime(480, t);
		coreFilter.Q.setValueAtTime(2.2, t);
		const coreGain = ctx.createGain();
		coreGain.gain.setValueAtTime(0.0001, t);
		coreFilter.connect(coreGain);
		coreGain.connect(voiceOut);

		const oscCore = ctx.createOscillator();
		oscCore.type = 'sawtooth';
		const oscFifth = ctx.createOscillator();
		oscFifth.type = 'triangle';
		const fifthMix = ctx.createGain();
		fifthMix.gain.value = 0.55;
		const oscFm = ctx.createOscillator();
		oscFm.type = 'sine';
		const fmDepth = ctx.createGain();
		fmDepth.gain.setValueAtTime(35, t);

		oscFm.connect(fmDepth);
		fmDepth.connect(oscCore.frequency);
		oscCore.connect(coreFilter);
		oscFifth.connect(fifthMix);
		fifthMix.connect(coreFilter);

		// Layer B: Deep sub-harmonic gravity hum
		const oscSub = ctx.createOscillator();
		oscSub.type = 'sine';
		const subGain = ctx.createGain();
		subGain.gain.setValueAtTime(0.0001, t);
		oscSub.connect(subGain);
		subGain.connect(voiceOut);

		// Layer C: Counter-rotating gyroscopic ring shimmer with accelerating tremolo LFO
		const oscShimmerA = ctx.createOscillator();
		oscShimmerA.type = 'sine';
		const oscShimmerB = ctx.createOscillator();
		oscShimmerB.type = 'triangle';
		const shimmerBMix = ctx.createGain();
		shimmerBMix.gain.value = 0.45;
		const shimmerFilter = ctx.createBiquadFilter();
		shimmerFilter.type = 'bandpass';
		shimmerFilter.Q.value = 2.5;
		const shimmerTrem = ctx.createGain();
		shimmerTrem.gain.setValueAtTime(0.55, t);
		const ringLfo = ctx.createOscillator();
		ringLfo.type = 'sine';
		const ringLfoDepth = ctx.createGain();
		ringLfoDepth.gain.setValueAtTime(0.42, t);
		const shimmerGain = ctx.createGain();
		shimmerGain.gain.setValueAtTime(0.0001, t);

		oscShimmerA.connect(shimmerFilter);
		oscShimmerB.connect(shimmerBMix);
		shimmerBMix.connect(shimmerFilter);
		shimmerFilter.connect(shimmerTrem);
		ringLfo.connect(ringLfoDepth);
		ringLfoDepth.connect(shimmerTrem.gain);
		shimmerTrem.connect(shimmerGain);
		shimmerGain.connect(voiceOut);

		// Layer D: Continuous aerodynamic plasma wake whoosh
		const jetSrc = ctx.createBufferSource();
		jetSrc.buffer = this.noiseBuffer;
		jetSrc.loop = true;
		const jetFilter = ctx.createBiquadFilter();
		jetFilter.type = 'bandpass';
		jetFilter.Q.setValueAtTime(2.2, t);
		const jetGain = ctx.createGain();
		jetGain.gain.setValueAtTime(0.0001, t);
		jetSrc.connect(jetFilter);
		jetFilter.connect(jetGain);
		jetGain.connect(voiceOut);

		const voice: SpireFlightVoice = {
			spireId,
			panner,
			airFilter,
			voiceOut,
			oscCore,
			oscFifth,
			oscFm,
			fmDepth,
			coreFilter,
			coreGain,
			oscSub,
			subGain,
			oscShimmerA,
			oscShimmerB,
			shimmerFilter,
			shimmerTrem,
			ringLfo,
			ringLfoDepth,
			shimmerGain,
			jetSrc,
			jetFilter,
			jetGain,
			lastPos: { x: startPos.x, y: startPos.y, z: startPos.z },
			velX: 0,
			velY: 0,
			velZ: 0,
			lastProgress: initialU,
			lastBaseFreq: 135,
			lastCoreCutoff: 480,
			lastAirCutoff: airCutoff,
			lastDopplerCents: 0,
			lastPanPos: { x: startPos.x, y: startPos.y, z: panZ },
			impacted: false,
			disposed: false,
			cleanupTimer: null
		};

		this.applySpireFlightParams(voice, initialU, 0, t, true);

		oscCore.start(t);
		oscFifth.start(t);
		oscFm.start(t);
		oscSub.start(t);
		oscShimmerA.start(t);
		oscShimmerB.start(t);
		ringLfo.start(t);
		jetSrc.start(t, Math.random() * 1.2);

		// Smooth fast fade-in on continuous flight layers so launch never clicks
		this.applySpireFlightParams(voice, initialU, 0, t + 0.005, false);

		// Launch ignition burst at the spire's launch coordinates
		if (playLaunchTransient) {
			// Electromagnetic unlatch sub kick
			this.tone(voiceOut, 'sine', 165, 42, t, 0.26, 0.78, 0.004);
			// Energy detachment rising sweep
			this.tone(voiceOut, 'sawtooth', 95, 340, t, 0.22, 0.22, 0.006);
			// Crisp plasma ignition burst
			this.noise(voiceOut, 'bandpass', 750, 4200, 2.2, t, 0.18, 0.52, 0.003);
		}

		this.spireFlights.set(spireId, voice);
		return voice;
	}

	private applySpireFlightParams(
		v: SpireFlightVoice,
		progressU: number,
		dopplerCents: number,
		t: number,
		immediate: boolean
	): void {
		const u = Math.max(0.0, Math.min(1.0, progressU));
		const pitchCurve = Math.pow(u, 1.35);
		const baseFreq = 135.0 * Math.pow(4.6, pitchCurve); // 135 Hz -> ~621 Hz
		const subFreq = 67.5 * Math.pow(2.8, pitchCurve); // 67.5 Hz -> ~189 Hz
		const fmFreq = baseFreq * 1.502;
		const fmIndex = 35.0 + baseFreq * (0.32 + 1.15 * u * u);
		const coreCutoff = Math.min(9000.0, 480.0 * Math.pow(11.25, Math.pow(u, 0.9)));
		const coreQ = 2.2 + 6.3 * u * u;
		const ringRate = 7.0 + 31.0 * u * u;
		const shimmerCutoff = Math.min(10000.0, baseFreq * 3.2);
		const arcSpeedBoost = Math.sin(u * Math.PI);
		const jetCutoff = Math.min(7200.0, 550.0 + 2800.0 * Math.pow(u, 1.1) + 900.0 * arcSpeedBoost);
		const jetQ = 2.2 + 3.8 * u;

		const swell = 0.85 + 0.45 * u * u;
		const targetCoreGain = 0.24 * swell;
		const targetSubGain = 0.34 * swell;
		const targetShimmerGain = 0.07 + 0.16 * Math.sin(u * Math.PI * 0.85) + 0.10 * u * u;
		const targetJetGain = 0.12 + 0.32 * arcSpeedBoost + 0.18 * u * u;

		v.lastProgress = u;
		v.lastBaseFreq = baseFreq;
		v.lastCoreCutoff = coreCutoff;
		v.lastDopplerCents = dopplerCents;

		const setParam = (param: AudioParam, val: number, tc = 0.025): void => {
			if (immediate) {
				param.setValueAtTime(val, t);
			} else {
				param.setTargetAtTime(val, t, tc);
			}
		};

		setParam(v.oscCore.frequency, baseFreq);
		setParam(v.oscFifth.frequency, baseFreq * 1.498);
		setParam(v.oscFm.frequency, fmFreq);
		setParam(v.fmDepth.gain, fmIndex);
		setParam(v.coreFilter.frequency, coreCutoff);
		setParam(v.coreFilter.Q, coreQ);
		setParam(v.oscSub.frequency, subFreq);
		setParam(v.oscShimmerA.frequency, baseFreq * 2.0);
		setParam(v.oscShimmerB.frequency, baseFreq * 3.01);
		setParam(v.shimmerFilter.frequency, shimmerCutoff);
		setParam(v.ringLfo.frequency, ringRate);
		setParam(v.jetFilter.frequency, jetCutoff);
		setParam(v.jetFilter.Q, jetQ);

		setParam(v.oscCore.detune, dopplerCents, 0.03);
		setParam(v.oscFifth.detune, dopplerCents, 0.03);
		setParam(v.oscSub.detune, dopplerCents, 0.03);
		setParam(v.oscShimmerA.detune, dopplerCents, 0.03);
		setParam(v.oscShimmerB.detune, dopplerCents, 0.03);

		if (!immediate) {
			v.coreGain.gain.setTargetAtTime(targetCoreGain, t, 0.025);
			v.subGain.gain.setTargetAtTime(targetSubGain, t, 0.025);
			v.shimmerGain.gain.setTargetAtTime(targetShimmerGain, t, 0.025);
			v.jetGain.gain.setTargetAtTime(targetJetGain, t, 0.025);
		}
	}

	private triggerSpireImpactBurst(dest: AudioNode, t: number): void {
		// 1. Seismic reactor core slam (chest-thumping sub drop close up, warm distant boom afar)
		this.tone(dest, 'sine', 155, 26, t, 1.25, 1.0, 0.003);
		this.tone(dest, 'triangle', 260, 48, t, 0.55, 0.42, 0.003);

		// 2. Plasma discharge shockwave + ionization hiss
		this.noise(dest, 'lowpass', 6200, 180, 1.4, t, 0.85, 0.62, 0.002);
		this.noise(dest, 'bandpass', 3400, 850, 3.5, t + 0.015, 0.48, 0.32, 0.005);

		// 3. Reactor core harmonic absorption resonance chord (shimmering metallic bloom)
		const chord: [number, OscillatorType, number, number, number][] = [
			[220.0, 'triangle', 0.0, 1.65, 0.16],
			[330.0, 'sine', 0.012, 1.55, 0.13],
			[440.0, 'triangle', 0.022, 1.50, 0.14],
			[659.25, 'sine', 0.038, 1.40, 0.10],
			[880.0, 'sine', 0.055, 1.35, 0.08]
		];
		for (const [freq, type, delay, dur, amp] of chord) {
			this.tone(dest, type, freq, freq * 0.985, t + delay, dur, amp, 0.014);
		}

		// 4. Staggered high-voltage core stabilization crackles
		for (let i = 0; i < 5; i++) {
			const st = t + 0.05 + i * 0.10 + Math.random() * 0.04;
			const f0 = 2200 + Math.random() * 3600;
			this.noise(dest, 'bandpass', f0, f0 * 0.55, 5.5, st, 0.045 + Math.random() * 0.055, 0.26, 0.002);
		}
	}

	/** Starts a 3D spatialized continuous evolving synth voice when a spire launches toward the reactor. */
	public startSpireFlight(spireId: number, startPos: Vec3Like): void {
		this.createSpireFlightVoice(spireId, startPos, 0.0, true);
	}

	/** Updates an in-flight spire's 3D position, Doppler shift, air absorption, and evolving synth timbre. */
	public updateSpireFlight(spireId: number, pos: Vec3Like, progressU: number, dt: number): void {
		if (!this.isRunning() || !this.ctx) return;
		let v = this.spireFlights.get(spireId);
		if (!v) {
			if (progressU < 0.88) {
				v = this.createSpireFlightVoice(spireId, pos, progressU, false) ?? undefined;
			}
			if (!v) return;
		}
		if (v.impacted || v.disposed) return;

		const t = this.now;
		const panZ = this.wrapSpatialZ(pos.z);

		// Compute smoothed 3D velocity (handling cylindrical Z wrap) for subtle radial Doppler shift
		if (dt > 1e-4) {
			let dPosZ = pos.z - v.lastPos.z;
			if (dPosZ > SPIRE_WRAP_HALF_Z) dPosZ -= SPIRE_WRAP_FULL_Z;
			else if (dPosZ < -SPIRE_WRAP_HALF_Z) dPosZ += SPIRE_WRAP_FULL_Z;
			const vx = (pos.x - v.lastPos.x) / dt;
			const vy = (pos.y - v.lastPos.y) / dt;
			const vz = dPosZ / dt;
			const k = Math.min(1.0, dt * 10.0);
			v.velX += (vx - v.velX) * k;
			v.velY += (vy - v.velY) * k;
			v.velZ += (vz - v.velZ) * k;
		}
		v.lastPos.x = pos.x;
		v.lastPos.y = pos.y;
		v.lastPos.z = pos.z;

		this.setPannerPos(v.panner, pos.x, pos.y, panZ);
		v.lastPanPos.x = pos.x;
		v.lastPanPos.y = pos.y;
		v.lastPanPos.z = panZ;

		const airCutoff = this.computeAirCutoff(pos.x, pos.y, panZ);
		v.lastAirCutoff = airCutoff;
		v.airFilter.frequency.setTargetAtTime(airCutoff, t, 0.03);

		// Radial Doppler shift: approaching raises pitch, receding lowers pitch
		let dopplerCents = 0.0;
		const dx = pos.x - this.listenerPos.x;
		const dy = pos.y - this.listenerPos.y;
		const dz = panZ - this.listenerPos.z;
		const dist = Math.hypot(dx, dy, dz);
		if (dist > 1.0) {
			const radial = (v.velX * dx + v.velY * dy + v.velZ * dz) / dist;
			const clamped = Math.max(-SPIRE_SPEED_OF_SOUND * 0.45, Math.min(SPIRE_SPEED_OF_SOUND * 0.45, radial));
			const factor = SPIRE_SPEED_OF_SOUND / (SPIRE_SPEED_OF_SOUND + clamped);
			dopplerCents = Math.max(-350, Math.min(350, 1200 * Math.log2(factor)));
		}

		this.applySpireFlightParams(v, progressU, dopplerCents, t, false);
	}

	/** Seamlessly transitions an in-flight spire synth into a 3D spatialized reactor core impact discharge. */
	public impactSpireFlight(spireId: number, impactPos: Vec3Like): void {
		if (!this.isRunning() || !this.ctx || !this.gameplayBus) return;
		const ctx = this.ctx;
		const t = this.now;
		const panZ = this.wrapSpatialZ(impactPos.z);
		const airCutoff = this.computeAirCutoff(impactPos.x, impactPos.y, panZ);

		const v = this.spireFlights.get(spireId);
		if (v && !v.disposed) {
			v.impacted = true;
			this.spireFlights.delete(spireId);
			this.impactingSpireVoices.add(v);

			this.setPannerPosImmediate(v.panner, impactPos.x, impactPos.y, panZ);
			v.lastPos.x = impactPos.x;
			v.lastPos.y = impactPos.y;
			v.lastPos.z = impactPos.z;
			v.lastPanPos.x = impactPos.x;
			v.lastPanPos.y = impactPos.y;
			v.lastPanPos.z = panZ;
			v.lastAirCutoff = airCutoff;
			v.airFilter.frequency.setTargetAtTime(airCutoff, t, 0.015);

			// Tight click-free handoff from flight synth into reactor impact explosion
			const fadeOut = (param: AudioParam): void => {
				param.cancelScheduledValues(t);
				param.setTargetAtTime(0.0001, t, 0.012);
			};
			fadeOut(v.coreGain.gain);
			fadeOut(v.subGain.gain);
			fadeOut(v.shimmerGain.gain);
			fadeOut(v.jetGain.gain);
			this.stopSpireFlightOscillators(v, t + 0.08);

			this.triggerSpireImpactBurst(v.voiceOut, t);

			v.cleanupTimer = setTimeout(() => {
				this.disposeSpireVoice(v, true);
			}, 2000);
			return;
		}

		// Fallback if audio unlocked just before impact: play the spatialized impact at the reactor
		const panner = this.createPanner(36, 1.05, 1200);
		this.setPannerPosImmediate(panner, impactPos.x, impactPos.y, panZ);
		panner.connect(this.gameplayBus);
		const airFilter = ctx.createBiquadFilter();
		airFilter.type = 'lowpass';
		airFilter.Q.value = 0.707;
		airFilter.frequency.setValueAtTime(airCutoff, t);
		airFilter.connect(panner);
		const out = ctx.createGain();
		out.gain.setValueAtTime(0.95, t);
		out.connect(airFilter);

		this.triggerSpireImpactBurst(out, t);

		setTimeout(() => {
			try {
				out.disconnect();
				airFilter.disconnect();
				panner.disconnect();
			} catch {
				// ignore
			}
		}, 2000);
	}

	/** Cancels an active spire flight sound (e.g. if reset before impact). */
	public cancelSpireFlight(spireId: number): void {
		const v = this.spireFlights.get(spireId);
		if (v) {
			this.disposeSpireVoice(v, false);
		}
	}

	/** Stops and cleans up all active spire flight and impact resonance voices. */
	public clearSpireFlights(): void {
		for (const v of Array.from(this.spireFlights.values())) {
			this.disposeSpireVoice(v, false);
		}
		for (const v of Array.from(this.impactingSpireVoices.values())) {
			this.disposeSpireVoice(v, false);
		}
	}

	public getActiveSpireFlightCount(): number {
		return this.spireFlights.size;
	}

	public getSpireFlightDebugState(spireId: number): {
		progress: number;
		baseFreq: number;
		coreCutoff: number;
		airCutoff: number;
		dopplerCents: number;
		panPos: { x: number; y: number; z: number };
		impacted: boolean;
	} | null {
		const v = this.spireFlights.get(spireId);
		if (!v) return null;
		return {
			progress: v.lastProgress,
			baseFreq: v.lastBaseFreq,
			coreCutoff: v.lastCoreCutoff,
			airCutoff: v.lastAirCutoff,
			dopplerCents: v.lastDopplerCents,
			panPos: { ...v.lastPanPos },
			impacted: v.impacted
		};
	}

	/* ------------------------------------------------------------------ */
	/* Frame update                                                        */
	/* ------------------------------------------------------------------ */

	/** Updates whether the fusion reactor drone & arc crackles are active and moves its 3D source height. */
	public setReactorSoundState(active: boolean, worldY: number): void {
		this.reactorActive = active;
		this.reactorWorldY = Math.max(0.5, worldY);
		if (this.towerPanner) {
			this.setPannerPos(this.towerPanner, 0, this.reactorWorldY, 0);
		}
		if (this.ctx && this.towerGain) {
			const targetGain = active ? 0.32 : 0.0;
			this.towerGain.gain.setTargetAtTime(targetGain, this.now, active ? 0.12 : 0.35);
		}
	}

	/** Subtle crisp synth countdown beep for the final 5 seconds of a perimeter mini-game. */
	public minigameCountdownTick(urgent: boolean): void {
		if (!this.isRunning() || !this.ctx || !this.gameplayBus) return;
		const ctx = this.ctx;
		const t = this.now;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = urgent ? 'triangle' : 'sine';
		const freq = urgent ? 1046.5 : 784.0;
		osc.frequency.setValueAtTime(freq, t);
		osc.frequency.exponentialRampToValueAtTime(freq * (urgent ? 1.18 : 0.96), t + 0.11);
		gain.gain.setValueAtTime(0.0001, t);
		gain.gain.linearRampToValueAtTime(urgent ? 0.16 : 0.10, t + 0.012);
		gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
		osc.connect(gain);
		gain.connect(this.gameplayBus);
		osc.start(t);
		osc.stop(t + 0.16);
	}

	/** Crisp upward synth launch chime when synchronized mini-game materialization completes ("GO!"). */
	public minigameLaunchGo(): void {
		if (!this.isRunning() || !this.ctx || !this.gameplayBus) return;
		const ctx = this.ctx;
		const t = this.now;

		const osc1 = ctx.createOscillator();
		const osc2 = ctx.createOscillator();
		const gain = ctx.createGain();
		osc1.type = 'triangle';
		osc2.type = 'sine';
		osc1.frequency.setValueAtTime(587.33, t); // D5
		osc1.frequency.exponentialRampToValueAtTime(1174.66, t + 0.08); // D6
		osc2.frequency.setValueAtTime(880.0, t); // A5
		osc2.frequency.exponentialRampToValueAtTime(1760.0, t + 0.09); // A6

		gain.gain.setValueAtTime(0.0001, t);
		gain.gain.linearRampToValueAtTime(0.15, t + 0.015);
		gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);

		osc1.connect(gain);
		osc2.connect(gain);
		gain.connect(this.gameplayBus);
		osc1.start(t);
		osc2.start(t);
		osc1.stop(t + 0.30);
		osc2.stop(t + 0.30);
	}

	/** 3D spatialized organic-to-crystalline transformation sweep when a Grid Worm is lassoed and stands straight up into a white spire. */
	public playWormTransform(pos: Vec3Like): void {
		if (!this.isRunning() || !this.ctx || !this.gameplayBus) return;
		const ctx = this.ctx;
		const t = this.now;
		const panZ = this.wrapSpatialZ(pos.z);

		const panner = this.createPanner(34, 0.85, 800);
		this.setPannerPosImmediate(panner, pos.x, pos.y + 3.0, panZ);
		panner.connect(this.gameplayBus);

		const master = ctx.createGain();
		master.gain.setValueAtTime(0.0001, t);
		master.gain.linearRampToValueAtTime(0.42, t + 0.04);
		master.gain.setValueAtTime(0.38, t + 0.72);
		master.gain.exponentialRampToValueAtTime(0.0001, t + 1.15);
		master.connect(panner);

		// 1. Rising organic-synth vocal sweep as the worm straightens vertically
		const sweepOsc = ctx.createOscillator();
		const sweepFilter = ctx.createBiquadFilter();
		const sweepGain = ctx.createGain();
		sweepOsc.type = 'sawtooth';
		sweepOsc.frequency.setValueAtTime(145, t);
		sweepOsc.frequency.exponentialRampToValueAtTime(587.33, t + 0.85);
		sweepFilter.type = 'bandpass';
		sweepFilter.Q.setValueAtTime(3.2, t);
		sweepFilter.frequency.setValueAtTime(320, t);
		sweepFilter.frequency.exponentialRampToValueAtTime(2800, t + 0.92);
		sweepGain.gain.setValueAtTime(0.0001, t);
		sweepGain.gain.linearRampToValueAtTime(0.32, t + 0.08);
		sweepGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.98);
		sweepOsc.connect(sweepFilter);
		sweepFilter.connect(sweepGain);
		sweepGain.connect(master);
		sweepOsc.start(t);
		sweepOsc.stop(t + 1.02);

		// 2. Radiant harmonic crystallization chimes (D5 -> A5 -> D6 -> F#6) as it morphs pure white
		const chimeNotes = [587.33, 880.0, 1174.66, 1479.98];
		for (let i = 0; i < chimeNotes.length; i++) {
			const osc = ctx.createOscillator();
			const g = ctx.createGain();
			const st = t + i * 0.14;
			osc.type = i % 2 === 0 ? 'triangle' : 'sine';
			osc.frequency.setValueAtTime(chimeNotes[i] * 0.96, st);
			osc.frequency.exponentialRampToValueAtTime(chimeNotes[i], st + 0.08);
			g.gain.setValueAtTime(0.0001, st);
			g.gain.linearRampToValueAtTime(0.18, st + 0.03);
			g.gain.exponentialRampToValueAtTime(0.0001, st + 0.52);
			osc.connect(g);
			g.connect(master);
			osc.start(st);
			osc.stop(st + 0.55);
		}

		// 3. Final crystalline lock burst right as the white spire materializes (~0.92s)
		const lockOsc = ctx.createOscillator();
		const lockGain = ctx.createGain();
		const lockT = t + 0.86;
		lockOsc.type = 'sine';
		lockOsc.frequency.setValueAtTime(1760, lockT);
		lockOsc.frequency.exponentialRampToValueAtTime(2349.32, lockT + 0.16);
		lockGain.gain.setValueAtTime(0.0001, lockT);
		lockGain.gain.linearRampToValueAtTime(0.24, lockT + 0.02);
		lockGain.gain.exponentialRampToValueAtTime(0.0001, lockT + 0.28);
		lockOsc.connect(lockGain);
		lockGain.connect(master);
		lockOsc.start(lockT);
		lockOsc.stop(lockT + 0.30);

		setTimeout(() => {
			try {
				master.disconnect();
				panner.disconnect();
			} catch {
				// ignore
			}
		}, 1350);
	}

	/** Subtle 3D spatialized touchdown thump when a sky-dropped Grid Worm lands on the grid. */
	public playWormLand(pos: Vec3Like): void {
		if (!this.isRunning() || !this.ctx || !this.gameplayBus) return;
		const ctx = this.ctx;
		const t = this.now;
		const panZ = this.wrapSpatialZ(pos.z);

		const panner = this.createPanner(26, 1.0, 520);
		this.setPannerPosImmediate(panner, pos.x, 0.5, panZ);
		panner.connect(this.gameplayBus);

		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = 'sine';
		osc.frequency.setValueAtTime(130, t);
		osc.frequency.exponentialRampToValueAtTime(42, t + 0.16);
		gain.gain.setValueAtTime(0.0001, t);
		gain.gain.linearRampToValueAtTime(0.26, t + 0.012);
		gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
		osc.connect(gain);
		gain.connect(panner);
		osc.start(t);
		osc.stop(t + 0.24);

		setTimeout(() => {
			try {
				gain.disconnect();
				panner.disconnect();
			} catch {
				// ignore
			}
		}, 350);
	}

	/** A little creature voice: each note glides from one pitch to another with a fast warble. */
	private seekerVoice(pos: Vec3Like, notes: readonly { at: number; from: number; to: number; dur: number }[], level: number): void {
		if (!this.isRunning() || !this.ctx || !this.gameplayBus) return;
		const ctx = this.ctx;
		const t = this.now;

		const panner = this.createPanner(30, 0.9, 600);
		this.setPannerPosImmediate(panner, pos.x, pos.y, this.wrapSpatialZ(pos.z));
		panner.connect(this.gameplayBus);
		// A soft peak around the voice makes it sound like a throat rather than a beep
		const throat = ctx.createBiquadFilter();
		throat.type = 'peaking';
		throat.frequency.value = 1900;
		throat.Q.value = 1.4;
		throat.gain.value = 9;
		throat.connect(panner);

		let end = 0;
		for (const n of notes) {
			const st = t + n.at;
			end = Math.max(end, n.at + n.dur);
			const osc = ctx.createOscillator();
			const warble = ctx.createOscillator();
			const warbleDepth = ctx.createGain();
			const gain = ctx.createGain();
			osc.type = 'triangle';
			osc.frequency.setValueAtTime(n.from, st);
			osc.frequency.exponentialRampToValueAtTime(n.to, st + n.dur * 0.7);
			warble.frequency.value = 27;
			warbleDepth.gain.value = n.to * 0.025;
			warble.connect(warbleDepth);
			warbleDepth.connect(osc.frequency);
			gain.gain.setValueAtTime(0.0001, st);
			gain.gain.linearRampToValueAtTime(level, st + 0.015);
			gain.gain.exponentialRampToValueAtTime(0.0001, st + n.dur);
			osc.connect(gain);
			gain.connect(throat);
			osc.start(st);
			warble.start(st);
			osc.stop(st + n.dur + 0.02);
			warble.stop(st + n.dur + 0.02);
		}

		setTimeout(() => {
			try {
				throat.disconnect();
				panner.disconnect();
			} catch {
				// ignore
			}
		}, (end + 0.2) * 1000);
	}

	/** Delighted rising trill when a Seeker starts following someone. */
	public playSeekerBefriend(pos: Vec3Like): void {
		this.seekerVoice(
			pos,
			[
				{ at: 0, from: 620, to: 930, dur: 0.13 },
				{ at: 0.12, from: 830, to: 1245, dur: 0.13 },
				{ at: 0.24, from: 1110, to: 1865, dur: 0.34 }
			],
			0.3
		);
	}

	/** Falling whimper when a Seeker loses its rider. */
	public playSeekerLost(pos: Vec3Like): void {
		this.seekerVoice(
			pos,
			[
				{ at: 0, from: 1050, to: 740, dur: 0.24 },
				{ at: 0.26, from: 780, to: 430, dur: 0.5 }
			],
			0.24
		);
	}

	/** Quick double chirp when its rider catches a worm or collects a spire. */
	public playSeekerChirp(pos: Vec3Like): void {
		this.seekerVoice(
			pos,
			[
				{ at: 0, from: 1100, to: 1650, dur: 0.1 },
				{ at: 0.11, from: 1300, to: 2100, dur: 0.16 }
			],
			0.22
		);
	}

	/** Clear non-spatial alert chime when a Light Moth latches onto the viewed vehicle's tail. */
	public playMothAttachAlert(): void {
		if (!this.isRunning() || !this.ctx || !this.gameplayBus) return;
		const t = this.now;
		const bus = this.gameplayBus;
		// Crisp two-step golden siphon alert + light wing flutter
		this.tone(bus, 'triangle', 980, 680, t, 0.11, 0.24, 0.008);
		this.tone(bus, 'sine', 1470, 1020, t, 0.11, 0.10, 0.008);
		this.tone(bus, 'triangle', 1175, 840, t + 0.13, 0.15, 0.26, 0.008);
		this.tone(bus, 'sine', 1760, 1260, t + 0.13, 0.15, 0.11, 0.008);
		this.noise(bus, 'bandpass', 1800, 950, 2.2, t + 0.02, 0.14, 0.12, 0.015);
	}

	/** Subtle rhythmic siphon pulse while a Light Moth is actively draining the viewed vehicle's trail. */
	public playMothDrainTick(remainingFrac: number): void {
		if (!this.isRunning() || !this.ctx || !this.gameplayBus) return;
		const t = this.now;
		const bus = this.gameplayBus;
		const urgency = 1 - Math.max(0, Math.min(1, remainingFrac));
		const startHz = 620 + urgency * 260;
		const endHz = 410 + urgency * 150;
		const gain = 0.11 + urgency * 0.06;
		this.tone(bus, 'triangle', startHz, endHz, t, 0.095, gain, 0.006);
		this.tone(bus, 'sine', startHz * 1.5, endHz * 1.5, t, 0.075, gain * 0.35, 0.006);
	}

	/** The voice of a creature of Worm Hunt rounds 2-4 for something that just happened to it. */
	public playCreature(kind: CreatureKind, reason: CreatureEventReason, pos: Vec3Like): void {
		if (!this.isRunning() || !this.ctx || !this.gameplayBus) return;
		const t = this.now;
		const isHuge = kind === 'strider';
		const panner = this.createPanner(isHuge ? 60 : 32, isHuge ? 0.8 : 0.95, 800);
		this.setPannerPosImmediate(panner, pos.x, pos.y, this.wrapSpatialZ(pos.z));
		panner.connect(this.gameplayBus);

		let dur = 1.2;
		switch (reason) {
			case 'land':
			case 'stomp':
				if (isHuge) {
					// A falling weight, the floor giving way, and servo motors catching it
					const loud = reason === 'land' ? 1 : 0.55; // Its steps keep coming
					this.tone(panner, 'sine', 84, 27, t, 0.7, 0.55 * loud, 0.008);
					this.noise(panner, 'lowpass', 420, 60, 0.8, t, 0.55, 0.4 * loud, 0.006);
					this.tone(panner, 'sawtooth', 190, 92, t + 0.12, 0.35, 0.035, 0.05);
				} else if (kind === 'centipede' || kind === 'crab') {
					this.tone(panner, 'sine', 130, 42, t, 0.24, 0.26, 0.01);
					this.noise(panner, 'bandpass', 2400, 900, 2, t, 0.14, 0.09);
				}
				break;
			case 'cut':
				// A crack of shell and a two-voiced shriek, one for each half
				this.noise(panner, 'bandpass', 3400, 700, 1.4, t, 0.22, 0.42);
				this.tone(panner, 'square', 210, 60, t, 0.18, 0.14);
				this.tone(panner, 'sawtooth', 980, 420, t + 0.06, 0.55, 0.09, 0.03);
				this.tone(panner, 'sawtooth', 760, 300, t + 0.14, 0.6, 0.08, 0.03);
				break;
			case 'freeze':
			case 'lock':
				// Ice spreading: a hiss topped with splinters of glass
				this.noise(panner, 'highpass', 5200, 2600, 0.8, t, 0.7, 0.26, 0.05);
				[1568, 2093, 2637, 3136, 3951].forEach((f, i) => this.tone(panner, 'triangle', f, f * 0.985, t + i * 0.055, 0.5, 0.2));
				if (isHuge) {
					this.tone(panner, 'sine', 70, 40, t, 0.6, 0.45);
					this.tone(panner, 'square', 330, 165, t + 0.05, 0.16, 0.12); // The lock snapping shut
				}
				dur = 1.5;
				break;
			case 'thaw':
				for (let i = 0; i < 6; i++) this.noise(panner, 'bandpass', 3000 - i * 260, 1200, 5, t + i * 0.045 + Math.random() * 0.02, 0.09, 0.45);
				this.tone(panner, 'sawtooth', 300, 640, t + 0.2, 0.35, 0.07, 0.04);
				break;
			case 'feed':
				// Quick wing beats and a delighted chitter
				for (let i = 0; i < 7; i++) this.noise(panner, 'bandpass', 900 + 60 * i, 500, 1.2, t + i * 0.055, 0.05, 0.3);
				this.tone(panner, 'triangle', 1180, 1760, t + 0.1, 0.16, 0.34, 0.02);
				this.tone(panner, 'triangle', 1320, 1980, t + 0.27, 0.2, 0.34, 0.02);
				break;
			case 'chase':
				// Turbines winding up under a two-tone lock-on
				this.tone(panner, 'sawtooth', 90, 340, t, 0.7, 0.13, 0.2);
				this.noise(panner, 'bandpass', 500, 2600, 1.5, t, 0.8, 0.14, 0.3);
				this.tone(panner, 'square', 880, 880, t, 0.07, 0.07);
				this.tone(panner, 'square', 1174, 1174, t + 0.11, 0.07, 0.07);
				break;
			case 'scare':
				this.tone(panner, 'sawtooth', 420, 95, t, 0.8, 0.22, 0.03);
				this.tone(panner, 'square', 283, 70, t, 0.8, 0.12, 0.03);
				this.noise(panner, 'bandpass', 1500, 400, 0.9, t, 0.7, 0.25, 0.03);
				break;
			case 'clamp':
				// Three claws of steel
				[0, 0.08, 0.15].forEach((at, i) => {
					this.noise(panner, 'bandpass', 2600 + i * 500, 1500, 3, t + at, 0.12, 0.34);
					this.tone(panner, 'square', 240 + i * 45, 130, t + at, 0.12, 0.16);
				});
				this.tone(panner, 'sawtooth', 120, 170, t + 0.18, 0.7, 0.12, 0.1);
				break;
			case 'release':
				this.noise(panner, 'bandpass', 700, 2300, 1.3, t, 0.5, 0.17, 0.05);
				this.tone(panner, 'square', 200, 330, t, 0.12, 0.08);
				break;
			case 'beaten':
				if (kind === 'moth') {
					// Zapped by the Power Collector
					for (let i = 0; i < 5; i++) this.noise(panner, 'highpass', 2800, 1400, 1, t + i * 0.07 + Math.random() * 0.03, 0.08, 0.3);
					this.tone(panner, 'sawtooth', 110, 98, t, 0.45, 0.2);
				} else if (kind === 'jelly') {
					// A big wet bubble
					this.tone(panner, 'sine', 220, 940, t, 0.14, 0.4);
					this.tone(panner, 'sine', 940, 180, t + 0.14, 0.4, 0.25);
					this.noise(panner, 'bandpass', 1200, 400, 1, t + 0.12, 0.3, 0.2);
				} else if (kind === 'hunter') {
					this.noise(panner, 'lowpass', 3600, 200, 0.8, t, 0.6, 0.45);
					this.tone(panner, 'sawtooth', 520, 50, t, 0.6, 0.2);
				} else if (kind === 'centipede') {
					// The ice shatters
					this.noise(panner, 'highpass', 4200, 1500, 0.9, t, 0.45, 0.4);
					[3136, 2349, 1760, 1319].forEach((f, i) => this.tone(panner, 'triangle', f, f * 0.8, t + i * 0.04, 0.18, 0.22));
					this.tone(panner, 'sine', 150, 45, t, 0.25, 0.25);
				} else if (kind === 'crab') {
					this.noise(panner, 'bandpass', 1900, 500, 2, t, 0.2, 0.42);
					this.tone(panner, 'square', 330, 75, t, 0.25, 0.2);
				} else if (isHuge) {
					// A long groan before it hits the floor
					this.tone(panner, 'sawtooth', 130, 38, t, 1.7, 0.28, 0.15);
					this.tone(panner, 'sawtooth', 196, 55, t + 0.15, 1.6, 0.18, 0.15);
					this.tone(panner, 'sine', 64, 24, t + 1.35, 1.0, 0.6, 0.01);
					this.noise(panner, 'lowpass', 520, 50, 0.8, t + 1.35, 1.0, 0.5, 0.01);
					dur = 3;
				}
				// Whatever it was, a white spire comes free
				[587.33, 880, 1174.66, 1479.98].forEach((f, i) => this.tone(panner, 'triangle', f, f, t + 0.3 + i * 0.12, 0.5, 0.18));
				break;
		}

		setTimeout(() => {
			try {
				panner.disconnect();
			} catch {
				// ignore
			}
		}, (dur + 0.4) * 1000);
	}

	/** Per-frame housekeeping (spire impact spatial tracking + reactor arc crackles). */
	public update(dt: number): void {
		if (!this.isRunning() || !this.gameplayActive) return;

		if (this.impactingSpireVoices.size > 0) {
			const t = this.now;
			for (const v of this.impactingSpireVoices) {
				if (v.disposed) continue;
				const panZ = this.wrapSpatialZ(v.lastPos.z);
				this.setPannerPos(v.panner, v.lastPos.x, v.lastPos.y, panZ);
				v.lastPanPos.x = v.lastPos.x;
				v.lastPanPos.y = v.lastPos.y;
				v.lastPanPos.z = panZ;
				const airCutoff = this.computeAirCutoff(v.lastPos.x, v.lastPos.y, panZ);
				v.lastAirCutoff = airCutoff;
				v.airFilter.frequency.setTargetAtTime(airCutoff, t, 0.03);
			}
		}

		if (!this.reactorActive) return;
		const dist = Math.hypot(
			this.listenerPos.x,
			this.listenerPos.y - this.reactorWorldY,
			this.listenerPos.z
		);
		if (dist > 280) return;
		this.towerCrackleTimer -= dt;
		if (this.towerCrackleTimer <= 0) {
			this.towerCrackle();
			this.towerCrackleTimer = 0.08 + Math.random() * (0.4 + dist / 300);
		}
	}
}

export const soundFX = new SoundFXManager();

if (typeof window !== 'undefined') {
	(window as any).__soundFX = soundFX;
}
