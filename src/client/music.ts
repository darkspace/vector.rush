/***********************************************************************************
Description: Background music manager for vector.rush WebGL port.
Handles playback, looping, volume control, and browser autoplay policy unlock.
***********************************************************************************/

import { isAudioForceMuted } from './audioMute.js';

export interface AudioAnalysis {
	bass: number;
	mid: number;
	treble: number;
	level: number;
}

export type MusicTrackId = 'CHILL' | 'ENERGY';

export interface MusicTrackInfo {
	id: MusicTrackId;
	name: string; // 'Chill' | 'Energy'
	src: string;
}

export const MUSIC_TRACKS: Record<MusicTrackId, MusicTrackInfo> = {
	CHILL: {
		id: 'CHILL',
		name: 'Chill',
		src: './assets/music/vector_rush_ambient_chill.mp3'
	},
	ENERGY: {
		id: 'ENERGY',
		name: 'Energy',
		src: './assets/music/Midnight_Geometry.mp3'
	}
};

export const DEFAULT_MUSIC_TRACK: MusicTrackId = 'CHILL';
export const MUSIC_TRACK_ORDER: MusicTrackId[] = ['CHILL', 'ENERGY'];

export const STORAGE_KEY_MUSIC_TRACK = 'vector_rush_music_track';
export const STORAGE_KEY_MUSIC_VOL = 'vector_rush_music_volume';
/** Music volume steps 0..10 (0 = OFF, 10 = 100%). */
export const MUSIC_VOLUME_STEPS = 10;
export const DEFAULT_MUSIC_STEP = 4;
/** Maximum internal music volume; the UI's 100% maps to this value. */
export const MUSIC_VOLUME_CAP = 0.5;

export class MusicManager {
	private audio: HTMLAudioElement | null = null;
	private unlockBound = false;
	private shouldPlay = false;
	private forceMuted = false;
	private volume = 0.20;
	private currentTrackId: MusicTrackId = DEFAULT_MUSIC_TRACK;
	private src = MUSIC_TRACKS[DEFAULT_MUSIC_TRACK].src;

	/* Web Audio FFT Analyser */
	private audioCtx: AudioContext | null = null;
	private analyser: AnalyserNode | null = null;
	private sourceNode: MediaElementAudioSourceNode | null = null;
	private freqData: Uint8Array | null = null;

	/* 32-band spectrum analysis buffer & peak meter */
	private spectrum32 = new Float32Array(32);
	private peaks32 = new Float32Array(32);
	private lastSpectrumTime = 0;

	public init(srcOrTrack: string | MusicTrackId = DEFAULT_MUSIC_TRACK, volume = 0.20): void {
		if (srcOrTrack === 'CHILL' || srcOrTrack === 'ENERGY') {
			this.currentTrackId = srcOrTrack;
			this.src = MUSIC_TRACKS[srcOrTrack].src;
		} else if (typeof srcOrTrack === 'string' && srcOrTrack.includes('Midnight_Geometry')) {
			this.currentTrackId = 'ENERGY';
			this.src = srcOrTrack;
		} else if (typeof srcOrTrack === 'string' && srcOrTrack.includes('ambient_chill')) {
			this.currentTrackId = 'CHILL';
			this.src = srcOrTrack;
		} else if (typeof srcOrTrack === 'string' && srcOrTrack.length > 0) {
			this.src = srcOrTrack;
		} else {
			this.currentTrackId = DEFAULT_MUSIC_TRACK;
			this.src = MUSIC_TRACKS[DEFAULT_MUSIC_TRACK].src;
		}
		this.volume = Math.max(0, Math.min(1, volume));
		this.forceMuted = isAudioForceMuted();

		if (typeof Audio === 'undefined') {
			console.warn('[MusicManager] HTML Audio API not available in this environment.');
			return;
		}

		const mutedAtStart = this.forceMuted || this.volume <= 0;
		if (!this.audio) {
			this.audio = new Audio(this.src);
			this.audio.loop = true;
			this.audio.preload = mutedAtStart ? 'none' : 'auto';
		} else {
			this.audio.src = this.src;
		}

		if (mutedAtStart) {
			this.audio.muted = true;
			this.audio.volume = 0;
			this.audio.pause();
			this.shouldPlay = false;
			return;
		}

		this.audio.muted = false;
		this.audio.volume = this.volume;
		this.setupAutoplayUnlock();
		this.play();
	}

	private setupAutoplayUnlock(): void {
		if (this.unlockBound || typeof window === 'undefined') {
			return;
		}

		const unlock = (): void => {
			if (this.forceMuted || this.volume <= 0 || !this.shouldPlay) {
				removeListeners();
				return;
			}
			this.ensureAudioContext();
			if (this.audioCtx && this.audioCtx.state === 'suspended') {
				this.audioCtx.resume().catch(() => {});
			}
			if (this.audio && this.audio.paused && this.shouldPlay) {
				const promise = this.audio.play();
				if (promise !== undefined) {
					promise.then(() => {
						removeListeners();
					}).catch(() => {
						// Keep waiting if still blocked
					});
					return;
				}
			}
			removeListeners();
		};

		const removeListeners = (): void => {
			window.removeEventListener('pointerdown', unlock);
			window.removeEventListener('keydown', unlock);
			window.removeEventListener('click', unlock);
			window.removeEventListener('touchstart', unlock);
			this.unlockBound = false;
		};

		this.unlockBound = true;
		window.addEventListener('pointerdown', unlock, { passive: true });
		window.addEventListener('keydown', unlock, { passive: true });
		window.addEventListener('click', unlock, { passive: true });
		window.addEventListener('touchstart', unlock, { passive: true });
	}

	private ensureAudioContext(): void {
		if (this.audioCtx || typeof window === 'undefined') return;
		try {
			const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
			if (!AudioContextClass || !this.audio) return;
			this.audioCtx = new AudioContextClass();
			this.analyser = this.audioCtx.createAnalyser();
			this.analyser.fftSize = 256;
			this.analyser.smoothingTimeConstant = 0.75;
			this.sourceNode = this.audioCtx.createMediaElementSource(this.audio);
			this.sourceNode.connect(this.analyser);
			this.analyser.connect(this.audioCtx.destination);
			this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
		} catch (err) {
			console.warn('[MusicManager] Could not initialize Web Audio Analyser:', err);
		}
	}

	public play(): Promise<void> {
		if (this.forceMuted || this.volume <= 0) {
			this.shouldPlay = false;
			if (this.audio) {
				this.audio.muted = true;
				this.audio.volume = 0;
				this.audio.pause();
			}
			return Promise.resolve();
		}
		this.shouldPlay = true;
		this.ensureAudioContext();
		if (this.audioCtx && this.audioCtx.state === 'suspended') {
			this.audioCtx.resume().catch(() => {});
		}
		if (!this.audio) {
			return Promise.resolve();
		}
		this.audio.muted = false;
		this.audio.volume = this.volume;

		const playPromise = this.audio.play();
		if (playPromise !== undefined) {
			return playPromise.catch((err: any) => {
				console.log('[MusicManager] Autoplay prevented by browser, waiting for user interaction:', err?.message || err);
				this.setupAutoplayUnlock();
			});
		}
		return Promise.resolve();
	}

	public pause(): void {
		this.shouldPlay = false;
		if (this.audio) {
			this.audio.pause();
		}
	}

	public setTrack(trackId: MusicTrackId): void {
		if (!MUSIC_TRACKS[trackId]) return;
		const track = MUSIC_TRACKS[trackId];
		if (trackId === this.currentTrackId && this.src === track.src && this.audio) {
			return;
		}
		this.currentTrackId = trackId;
		this.src = track.src;

		if (this.audio) {
			const wasPlaying = this.shouldPlay || (!this.audio.paused && !this.audio.ended);
			this.audio.src = this.src;
			if (this.forceMuted || this.volume <= 0) {
				this.audio.muted = true;
				this.audio.volume = 0;
				this.audio.pause();
				return;
			}
			this.audio.load();
			this.audio.muted = false;
			this.audio.volume = this.volume;
			if (wasPlaying) {
				void this.play();
			}
		}
	}

	public getTrack(): MusicTrackId {
		return this.currentTrackId;
	}

	public getTrackName(): string {
		return MUSIC_TRACKS[this.currentTrackId]?.name ?? 'Chill';
	}

	public setVolume(vol: number): void {
		this.volume = Math.max(0, Math.min(1, vol));
		if (this.audio) {
			if (this.forceMuted || this.volume <= 0) {
				this.shouldPlay = false;
				this.audio.muted = true;
				this.audio.volume = 0;
				this.audio.pause();
			} else {
				this.audio.muted = false;
				this.audio.volume = this.volume;
				if (this.audio.paused) {
					this.audio.preload = 'auto';
					void this.play();
				}
			}
		}
	}

	public isForceMuted(): boolean {
		return this.forceMuted;
	}

	public getVolume(): number {
		return this.audio ? this.audio.volume : this.volume;
	}

	public isPlaying(): boolean {
		return !!(this.audio && !this.audio.paused && !this.audio.ended && this.audio.readyState >= 2);
	}

	public getAudio(): HTMLAudioElement | null {
		return this.audio;
	}

	public getAudioAnalysis(): AudioAnalysis {
		if (this.analyser && this.freqData && this.isPlaying()) {
			this.analyser.getByteFrequencyData(this.freqData as any);
			const binCount = this.freqData.length; // 128 bins (fftSize 256)

			// Bass: bins 1..8 (~40Hz .. 350Hz)
			let bassSum = 0;
			const bassEnd = Math.min(8, binCount);
			for (let i = 1; i <= bassEnd; i++) {
				bassSum += this.freqData[i];
			}
			const bass = bassSum / (bassEnd * 255.0);

			// Mid: bins 9..32 (~350Hz .. 1400Hz)
			let midSum = 0;
			const midEnd = Math.min(32, binCount);
			for (let i = 9; i <= midEnd; i++) {
				midSum += this.freqData[i];
			}
			const mid = midSum / ((midEnd - 8) * 255.0);

			// Treble: bins 33..96 (~1400Hz .. 8000Hz)
			let trebleSum = 0;
			const trebleEnd = Math.min(96, binCount);
			for (let i = 33; i <= trebleEnd; i++) {
				trebleSum += this.freqData[i];
			}
			const treble = trebleSum / ((trebleEnd - 32) * 255.0);

			// Level: overall average
			let totalSum = 0;
			for (let i = 0; i < binCount; i++) {
				totalSum += this.freqData[i];
			}
			const level = totalSum / (binCount * 255.0);

			if (level > 0.01) {
				return {
					bass: Math.min(1.0, bass * 1.35),
					mid: Math.min(1.0, mid * 1.45),
					treble: Math.min(1.0, treble * 1.8),
					level: Math.min(1.0, level * 1.5)
				};
			}
		}

		// Procedural fallback rhythm when muted, waiting for unlock, or loading
		const now = performance.now() * 0.001;
		const beatPhase = (now * 2.133) % 1.0; // ~128 BPM
		const beatPulse = Math.pow(Math.max(0.0, 1.0 - beatPhase), 3.0);
		const midWave = 0.35 + 0.30 * Math.sin(now * 3.7);
		const trebleWave = 0.25 + 0.25 * Math.cos(now * 7.5);
		const levelWave = 0.30 + 0.40 * beatPulse;

		return {
			bass: Math.min(1.0, beatPulse * 0.85 + 0.15),
			mid: Math.min(1.0, midWave),
			treble: Math.min(1.0, trebleWave),
			level: Math.min(1.0, levelWave)
		};
	}

	/**
	 * Populates a 32-band RGBA byte buffer (128 bytes) representing real-time audio spectrum:
	 * R: Normalized amplitude (0..255)
	 * G: Falling peak-hold meter (0..255)
	 * B: Harmonic phase wave (0..255)
	 * A: 255
	 */
	public getSpectrumData(targetRgba?: Uint8Array): Uint8Array {
		const out = targetRgba || new Uint8Array(32 * 4);
		const now = performance.now() * 0.001;
		const dt = this.lastSpectrumTime > 0 ? Math.min(0.1, now - this.lastSpectrumTime) : 0.016;
		this.lastSpectrumTime = now;

		if (this.analyser && this.freqData && this.isPlaying()) {
			this.analyser.getByteFrequencyData(this.freqData as any);

			for (let b = 0; b < 32; b++) {
				const t0 = b / 32.0;
				const t1 = (b + 1) / 32.0;
				// Perceptual logarithmic frequency bin distribution: bins 1..126
				const startBin = Math.max(1, Math.min(126, Math.floor(Math.pow(t0, 1.7) * 122) + 1));
				const endBin = Math.max(startBin, Math.min(127, Math.floor(Math.pow(t1, 1.7) * 122) + 1));

				let sum = 0;
				for (let i = startBin; i <= endBin; i++) {
					sum += this.freqData[i];
				}
				const raw = sum / ((endBin - startBin + 1) * 255.0);
				// High-frequency compensation so higher bands are vivid on typical music mixes
				const hfBoost = 1.0 + (b / 31.0) * 1.35;
				const boosted = Math.min(1.0, raw * hfBoost * 1.25);

				// Smooth decay
				const prev = this.spectrum32[b];
				const current = Math.max(boosted, prev * Math.exp(-dt * 12.0));
				this.spectrum32[b] = current;

				// Peak hold with gravity fall
				if (current >= this.peaks32[b]) {
					this.peaks32[b] = current;
				} else {
					this.peaks32[b] = Math.max(0.0, this.peaks32[b] - dt * 0.65);
				}

				out[b * 4 + 0] = Math.min(255, Math.floor(current * 255));
				out[b * 4 + 1] = Math.min(255, Math.floor(this.peaks32[b] * 255));
				out[b * 4 + 2] = Math.min(255, Math.floor((Math.sin(b * 0.38 - now * 6.0) * 0.5 + 0.5) * 255));
				out[b * 4 + 3] = 255;
			}
			return out;
		}

		// Procedural fallback rhythm when muted, waiting for unlock, or loading
		const beatPhase = (now * 2.133) % 1.0; // ~128 BPM
		const beatPulse = Math.pow(Math.max(0.0, 1.0 - beatPhase), 3.0);
		const snareHit = Math.pow(Math.max(0.0, 1.0 - ((now * 1.066) % 1.0)), 6.0);

		for (let b = 0; b < 32; b++) {
			// Sub & bass on low bands (0..6)
			const bassEnv = Math.exp(-b * 0.35) * (beatPulse * 0.85 + 0.15);
			// Mid synth harmonics on bands 6..20
			const midWave = Math.sin(now * 3.6 + b * 0.42) * 0.28 + 0.28;
			const midEnv = Math.exp(-Math.pow((b - 12) / 6.0, 2.0)) * (midWave + snareHit * 0.4);
			// Treble shimmer on bands 18..31
			const trebleWave = Math.cos(now * 8.2 - b * 0.55) * 0.22 + 0.22;
			const trebleEnv = Math.exp(-Math.pow((b - 25) / 5.5, 2.0)) * (trebleWave + snareHit * 0.3);

			const current = Math.min(1.0, bassEnv + midEnv + trebleEnv);
			this.spectrum32[b] = current;

			if (current >= this.peaks32[b]) {
				this.peaks32[b] = current;
			} else {
				this.peaks32[b] = Math.max(0.0, this.peaks32[b] - dt * 0.65);
			}

			out[b * 4 + 0] = Math.min(255, Math.floor(current * 255));
			out[b * 4 + 1] = Math.min(255, Math.floor(this.peaks32[b] * 255));
			out[b * 4 + 2] = Math.min(255, Math.floor((Math.sin(b * 0.38 - now * 6.0) * 0.5 + 0.5) * 255));
			out[b * 4 + 3] = 255;
		}

		return out;
	}
}

export const musicManager = new MusicManager();

export function getMusicAudioAnalysis(): AudioAnalysis {
	return musicManager.getAudioAnalysis();
}

export function getMusicSpectrumData(targetRgba?: Uint8Array): Uint8Array {
	return musicManager.getSpectrumData(targetRgba);
}

export function initBackgroundMusic(srcOrTrack: string | MusicTrackId = DEFAULT_MUSIC_TRACK, volume?: number): void {
	// Respect persisted track & volume immediately so music never plays audibly during asset load when turned off
	let target: string | MusicTrackId = srcOrTrack;
	let targetVolume = volume ?? (DEFAULT_MUSIC_STEP / MUSIC_VOLUME_STEPS) * MUSIC_VOLUME_CAP;
	if (typeof window !== 'undefined' && window.localStorage) {
		try {
			if (srcOrTrack === DEFAULT_MUSIC_TRACK || srcOrTrack === 'ENERGY') {
				const savedTrack = window.localStorage.getItem(STORAGE_KEY_MUSIC_TRACK);
				if (savedTrack === 'CHILL' || savedTrack === 'ENERGY') {
					target = savedTrack as MusicTrackId;
				}
			}
			if (volume === undefined) {
				const savedVol = window.localStorage.getItem(STORAGE_KEY_MUSIC_VOL);
				if (savedVol !== null && !isNaN(Number(savedVol))) {
					const step = Math.max(0, Math.min(MUSIC_VOLUME_STEPS, Math.round(Number(savedVol))));
					targetVolume = (step / MUSIC_VOLUME_STEPS) * MUSIC_VOLUME_CAP;
				}
			}
		} catch {
			// Ignore
		}
	}
	musicManager.init(target, targetVolume);
	if (typeof window !== 'undefined') {
		(window as any).__musicManager = musicManager;
		(window as any).__bgAudio = musicManager.getAudio();
	}
}

export function setMusicTrack(trackId: MusicTrackId): void {
	musicManager.setTrack(trackId);
}

export function getMusicTrack(): MusicTrackId {
	return musicManager.getTrack();
}

export function getMusicTrackName(): string {
	return musicManager.getTrackName();
}

export function playBackgroundMusic(): Promise<void> {
	return musicManager.play();
}

export function pauseBackgroundMusic(): void {
	musicManager.pause();
}

export function setMusicVolume(vol: number): void {
	musicManager.setVolume(vol);
}
