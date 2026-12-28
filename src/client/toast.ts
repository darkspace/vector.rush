/***********************************************************************************
Description: General purpose toast notification overlay with glowing neon styling.
***********************************************************************************/

export interface ToastOptions {
	durationMs?: number;
	className?: string;
}

export class ToastManager {
	private container: HTMLElement | null = null;
	private currentToast: HTMLElement | null = null;
	private priorToast: HTMLElement | null = null;
	private fadingToast: HTMLElement | null = null;
	private lastToastCreatedTime = 0;

	public get lastToast(): HTMLElement | null {
		return this.currentToast;
	}

	public init(canvasId = 'game-canvas', containerId = 'toast-container'): boolean {
		if (typeof document === 'undefined') return false;
		let container = document.getElementById(containerId);
		if (!container) {
			const canvas = document.getElementById(canvasId);
			const parent = canvas?.parentElement || document.body;
			container = document.createElement('div');
			container.id = containerId;
			container.className = 'toast-container';
			parent.appendChild(container);
		}
		this.container = container;
		return true;
	}

	public show(message: string, durationMs = 3000): HTMLElement | null {
		if (typeof document === 'undefined') return null;
		if (!this.container) {
			this.init();
		}
		if (!this.container) return null;

		// If an earlier toast was already fading out, immediately remove it
		if (this.fadingToast && this.fadingToast.isConnected) {
			this.fadingToast.remove();
			this.fadingToast = null;
		}

		const prevCurrent = this.currentToast && this.currentToast.isConnected ? this.currentToast : null;
		const prevPrior = this.priorToast && this.priorToast.isConnected ? this.priorToast : null;

		// Measure current vertical positions before DOM change (FLIP animation)
		const rectCurrent = prevCurrent ? prevCurrent.getBoundingClientRect() : null;
		const rectPrior = prevPrior ? prevPrior.getBoundingClientRect() : null;

		const toast = document.createElement('div');
		toast.className = 'toast-item';
		toast.textContent = message;

		// Prepend new toast at the top
		this.container.prepend(toast);

		// Seamlessly move previous toasts down using FLIP technique
		if (prevCurrent && rectCurrent) {
			const newRectCurrent = prevCurrent.getBoundingClientRect();
			const deltaCurrent = rectCurrent.top - newRectCurrent.top;
			prevCurrent.style.transition = 'none';
			prevCurrent.style.transform = `translateY(${deltaCurrent}px)`;
		}

		if (prevPrior && rectPrior) {
			const newRectPrior = prevPrior.getBoundingClientRect();
			const deltaPrior = rectPrior.top - newRectPrior.top;
			prevPrior.style.transition = 'none';
			prevPrior.style.transform = `translateY(${deltaPrior}px)`;
		}

		// Force reflow to commit inverted positions
		if (prevCurrent) {
			void prevCurrent.offsetHeight;
		}

		// Animate in next frame
		requestAnimationFrame(() => {
			// 1. New toast fades and slides in at the top
			toast.classList.add('toast-visible');

			// 2. Previous most recent seamlessly moves down to second slot and becomes translucent
			if (prevCurrent && prevCurrent.isConnected) {
				prevCurrent.style.transition = '';
				prevCurrent.style.transform = '';
				prevCurrent.classList.add('toast-visible');
				prevCurrent.classList.add('toast-prior');
			}

			// 3. Old prior toast smoothly slides down while fading out, then gets removed
			if (prevPrior && prevPrior.isConnected) {
				this.fadingToast = prevPrior;
				prevPrior.style.transition = '';
				prevPrior.style.transform = '';
				prevPrior.classList.remove('toast-visible');
				prevPrior.classList.add('toast-fading');
				setTimeout(() => {
					if (prevPrior.isConnected) {
						prevPrior.remove();
					}
					if (this.fadingToast === prevPrior) {
						this.fadingToast = null;
					}
				}, 350);
			}
		});

		this.priorToast = prevCurrent;
		this.currentToast = toast;
		this.lastToastCreatedTime = Date.now();

		return toast;
	}

	public clear(): void {
		if (this.container) {
			this.container.innerHTML = '';
		}
		this.currentToast = null;
		this.priorToast = null;
		this.fadingToast = null;
		this.lastToastCreatedTime = 0;
	}
}

export const toastManager = new ToastManager();

export function initToast(canvasId?: string): boolean {
	return toastManager.init(canvasId);
}

export function showToast(message: string, durationMs = 3000): HTMLElement | null {
	return toastManager.show(message, durationMs);
}

export function clearToasts(): void {
	toastManager.clear();
}
