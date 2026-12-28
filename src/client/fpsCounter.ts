/***********************************************************************************
Description: DOM-based FPS overlay with glowing neon styling at top-center.
***********************************************************************************/

export class FpsCounter {
	private container: HTMLElement | null = null;
	private fpsElement: HTMLElement | null = null;
	private visible = false;
	private fpsHistory: number[] = [];
	private readonly maxSamples = 20;

	public init(canvasId = 'game-canvas', containerId = 'stats-overlay', fpsId = 'fps-counter'): boolean {
		if (typeof document === 'undefined') return false;

		let container = document.getElementById(containerId);
		if (!container) {
			const canvas = document.getElementById(canvasId);
			const parent = canvas?.parentElement || document.body;
			container = document.createElement('div');
			container.id = containerId;
			container.className = 'stats-overlay stats-hidden';
			parent.appendChild(container);
		}
		this.container = container;

		let fpsEl = document.getElementById(fpsId);
		if (!fpsEl) {
			fpsEl = document.createElement('div');
			fpsEl.id = fpsId;
			fpsEl.className = 'fps-counter hud-box fps-hidden';
			container.appendChild(fpsEl);
		}
		this.fpsElement = fpsEl;

		return true;
	}

	public isVisible(): boolean {
		return this.visible;
	}

	public setVisible(visible: boolean): void {
		this.visible = visible;
		if (!visible) {
			this.fpsHistory = [];
		}
		if (!this.container) {
			this.init();
		}
		if (this.container) {
			if (visible) {
				this.container.classList.remove('stats-hidden');
				this.fpsElement?.classList.remove('fps-hidden');
			} else {
				this.container.classList.add('stats-hidden');
				this.fpsElement?.classList.add('fps-hidden');
			}
		}
	}

	public toggle(): boolean {
		this.setVisible(!this.visible);
		return this.visible;
	}

	public setFps(text: string | null): void {
		if (!this.fpsElement) {
			this.init();
		}
		if (this.fpsElement && this.visible) {
			this.fpsElement.textContent = text ?? '';
		}
	}

	public update(dt: number): void {
		if (!this.visible) return;
		const instantFps = dt > 0 ? 1.0 / dt : 60.0;
		this.fpsHistory.push(instantFps);
		if (this.fpsHistory.length > this.maxSamples) {
			this.fpsHistory.shift();
		}
		let sum = 0;
		for (let i = 0; i < this.fpsHistory.length; i++) {
			sum += this.fpsHistory[i];
		}
		const avgFps = sum / this.fpsHistory.length;
		const roundedFps = Math.round(avgFps);
		this.setFps(`FPS: ${roundedFps}`);
	}

	public dispose(): void {
		this.fpsHistory = [];
		if (this.container && this.container.parentElement) {
			this.container.parentElement.removeChild(this.container);
			this.container = null;
			this.fpsElement = null;
		}
	}
}

export const fpsCounter = new FpsCounter();

export function initFpsCounter(canvasId?: string): boolean {
	return fpsCounter.init(canvasId);
}

export function setFpsText(text: string | null): void {
	fpsCounter.setFps(text);
}

export function updateFps(dt: number): void {
	fpsCounter.update(dt);
}

export function toggleFps(): boolean {
	return fpsCounter.toggle();
}

export function isFpsVisible(): boolean {
	return fpsCounter.isVisible();
}

export function setFpsVisible(visible: boolean): void {
	fpsCounter.setVisible(visible);
}
