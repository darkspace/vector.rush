/***********************************************************************************
Description: Keyboard input routines (TypeScript/WebGL port).
Copyright (c) May 1997 by Kevin Bagnall
***********************************************************************************/

/* Key scancode constants mapped to SDL2 USB HID scancodes */
export const DIK_A = 4;
export const DIK_F = 9;
export const DIK_M = 16;
export const DIK_P = 19;
export const DIK_Q = 20;
export const DIK_R = 21;
export const DIK_S = 22;
export const DIK_T = 23;
export const DIK_RETURN = 40;
export const DIK_ESCAPE = 41;
export const DIK_SPACE = 44;
export const DIK_COMMA = 54;
export const DIK_PERIOD = 55;
export const DIK_SLASH = 56;
export const DIK_F4 = 61;
export const DIK_F11 = 68;
export const DIK_RIGHT = 79;
export const DIK_LEFT = 80;
export const DIK_DOWN = 81;
export const DIK_UP = 82;
export const DIK_GAMEPAD_LT = 224;
export const DIK_LSHIFT = 225;
export const DIK_LALT = 226;
export const DIK_GAMEPAD_RT = 228;
export const DIK_RSHIFT = 229;
export const DIK_RALT = 230;
export const DIK_TOUCH_STRAFE_LEFT = 240;
export const DIK_TOUCH_STRAFE_RIGHT = 241;

const CODE_TO_DIK: Record<string, number> = {
	KeyA: DIK_A,
	KeyF: DIK_F,
	KeyP: DIK_P,
	KeyQ: DIK_Q,
	KeyR: DIK_R,
	KeyS: DIK_S,
	KeyT: DIK_T,
	Enter: DIK_RETURN,
	NumpadEnter: DIK_RETURN,
	Escape: DIK_ESCAPE,
	Space: DIK_SPACE,
	Comma: DIK_COMMA,
	Period: DIK_PERIOD,
	Slash: DIK_SLASH,
	NumpadDivide: DIK_SLASH,
	F4: DIK_F4,
	F11: DIK_F11,
	ArrowRight: DIK_RIGHT,
	ArrowLeft: DIK_LEFT,
	ArrowDown: DIK_DOWN,
	ArrowUp: DIK_UP,
	Right: DIK_RIGHT,
	Left: DIK_LEFT,
	Down: DIK_DOWN,
	Up: DIK_UP,
	ShiftLeft: DIK_LSHIFT,
	AltLeft: DIK_LALT,
	ShiftRight: DIK_RSHIFT,
	AltRight: DIK_RALT
};

const KEY_FALLBACK_TO_DIK: Record<string, number> = {
	a: DIK_A,
	A: DIK_A,
	f: DIK_F,
	F: DIK_F,
	p: DIK_P,
	P: DIK_P,
	q: DIK_Q,
	Q: DIK_Q,
	r: DIK_R,
	R: DIK_R,
	s: DIK_S,
	S: DIK_S,
	t: DIK_T,
	T: DIK_T,
	Shift: DIK_LSHIFT,
	Enter: DIK_RETURN,
	Escape: DIK_ESCAPE,
	' ': DIK_SPACE,
	',': DIK_COMMA,
	'<': DIK_COMMA,
	'.': DIK_PERIOD,
	'>': DIK_PERIOD,
	'/': DIK_SLASH,
	F4: DIK_F4,
	F11: DIK_F11,
	ArrowRight: DIK_RIGHT,
	ArrowLeft: DIK_LEFT,
	ArrowDown: DIK_DOWN,
	ArrowUp: DIK_UP,
	Right: DIK_RIGHT,
	Left: DIK_LEFT,
	Down: DIK_DOWN,
	Up: DIK_UP
};

function isTypingInTextInput(e: KeyboardEvent): boolean {
	const target = e.target as HTMLElement | null;
	if (!target) return false;
	const tag = target.tagName ? target.tagName.toUpperCase() : '';
	return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable === true;
}

const HARDWARE_KEY_CODE_REGEX =
	/^(Key|Digit|Arrow|Shift|Control|Alt|Meta|Tab|Space|Enter|Escape|Backspace|Delete|Insert|Home|End|Page|Numpad|Bracket|Comma|Period|Slash|Backslash|Semicolon|Quote|Backquote|Minus|Equal|F\d)/;

export interface InputDeviceAvailability {
	hardwareKeyboard: boolean;
	gamepad: boolean;
}

export type InputPromptMode = 'keyboard' | 'gamepad' | 'none';

export class Keyboard {
	private keyPressed: Uint8Array = new Uint8Array(256);
	private liveKeyState: Uint8Array = new Uint8Array(256);
	private liveTouchState: Uint8Array = new Uint8Array(256);
	private liveGamepadState: Uint8Array = new Uint8Array(256);
	private latchedKeyPress: Uint8Array = new Uint8Array(256);
	private keyToggled: boolean[] = new Array<boolean>(256).fill(false);
	private inBackground = false;
	private listenersAttached = false;
	private hardwareKeyboardDetected = false;
	private gamepadConnected = false;
	private lastInputDevice: 'keyboard' | 'gamepad' | null = null;
	private onFullscreenRequest?: () => void;
	private onInputDeviceChange?: (devices: InputDeviceAvailability) => void;

	public setFullscreenRequestCallback(cb: () => void): void {
		this.onFullscreenRequest = cb;
	}

	public setInputDeviceChangeCallback(cb: ((devices: InputDeviceAvailability) => void) | undefined): void {
		this.onInputDeviceChange = cb;
	}

	public hasHardwareKeyboard(): boolean {
		return this.hardwareKeyboardDetected;
	}

	public hasGamepad(): boolean {
		return this.gamepadConnected || this.hasConnectedGamepad();
	}

	public hasExternalInputDevice(): boolean {
		return this.hardwareKeyboardDetected || this.hasGamepad();
	}

	/**
	 * Returns which button prompt badge to display ('keyboard' | 'gamepad' | 'none')
	 * based on the most recently used input device, preferring a connected gamepad
	 * until a physical keyboard key is pressed, and falling back cleanly on disconnect.
	 */
	public getActivePromptMode(isMobile: boolean): InputPromptMode {
		const hasGamepad = this.hasGamepad();
		if (this.lastInputDevice === 'gamepad' && hasGamepad) {
			return 'gamepad';
		}
		if (this.lastInputDevice === 'keyboard') {
			return 'keyboard';
		}
		if (hasGamepad) {
			return 'gamepad';
		}
		if (!isMobile || this.hardwareKeyboardDetected) {
			return 'keyboard';
		}
		return 'none';
	}

	private notifyInputDeviceChange(): void {
		if (this.onInputDeviceChange) {
			this.onInputDeviceChange({
				hardwareKeyboard: this.hardwareKeyboardDetected,
				gamepad: this.gamepadConnected
			});
		}
	}

	private isPhysicalKeyEvent(e: KeyboardEvent, resolvedCode: number | undefined): boolean {
		if (e.isComposing) return false;
		if (e.key === 'Unidentified' || e.key === 'Process' || e.key === 'Dead') return false;
		if (resolvedCode !== undefined) return true;
		return typeof e.code === 'string' && HARDWARE_KEY_CODE_REGEX.test(e.code);
	}

	private resolveKeyCode(e: KeyboardEvent): number | undefined {
		if (e.code === 'ShiftRight' || (e.key === 'Shift' && e.location === 2)) {
			return DIK_RSHIFT;
		}
		if (e.code === 'ShiftLeft' || (e.key === 'Shift' && e.location === 1)) {
			return DIK_LSHIFT;
		}
		if (e.code === 'AltRight' || (e.key === 'Alt' && e.location === 2)) {
			return DIK_RALT;
		}
		if (e.code === 'AltLeft' || (e.key === 'Alt' && e.location === 1)) {
			return DIK_LALT;
		}
		return CODE_TO_DIK[e.code] ?? KEY_FALLBACK_TO_DIK[e.key];
	}

	private onKeyDown = (e: KeyboardEvent): void => {
		// Prevent browser default on Escape to ensure game menu opens without unintended exit
		if (e.key === 'Escape' || e.code === 'Escape') {
			e.preventDefault();
		}

		// Alt+Enter triggers DOM fullscreen toggle request
		const isAlt = e.altKey;
		const isEnter = e.code === 'Enter' || e.code === 'NumpadEnter' || e.key === 'Enter';
		if (isAlt && isEnter) {
			e.preventDefault();
			if (this.onFullscreenRequest) {
				this.onFullscreenRequest();
				return;
			}
		}

		// If F11 is pressed while in DOM fullscreen, exit DOM fullscreen so native F11 window fullscreen can take over
		const isF11 = e.code === 'F11' || e.key === 'F11';
		if (isF11 && typeof document !== 'undefined' && document.fullscreenElement) {
			void document.exitFullscreen?.();
		}
		// Note: Do NOT preventDefault() on F11! Allow the browser to natively toggle window fullscreen.
		// Native window fullscreen ignores Escape, preventing Escape from exiting fullscreen mode.

		if (isTypingInTextInput(e)) {
			return;
		}
		const code = this.resolveKeyCode(e);
		if (this.isPhysicalKeyEvent(e, code)) {
			this.lastInputDevice = 'keyboard';
			if (!this.hardwareKeyboardDetected) {
				this.hardwareKeyboardDetected = true;
				this.notifyInputDeviceChange();
			}
		}
		if (code !== undefined) {
			if (
				code === DIK_LEFT ||
				code === DIK_RIGHT ||
				code === DIK_UP ||
				code === DIK_DOWN ||
				code === DIK_SPACE ||
				code === DIK_COMMA ||
				code === DIK_PERIOD ||
				code === DIK_SLASH ||
				code === DIK_ESCAPE ||
				code === DIK_P ||
				code === DIK_Q ||
				code === DIK_A
			) {
				e.preventDefault();
			}
			if (!this.inBackground) {
				this.liveKeyState[code] = 1;
				this.latchedKeyPress[code] = 1;
			}
		}
	};

	private onKeyUp = (e: KeyboardEvent): void => {
		const code = this.resolveKeyCode(e);
		if (code !== undefined) {
			this.liveKeyState[code] = 0;
		}
	};

	public init(): boolean {
		this.keyPressed.fill(0);
		this.liveKeyState.fill(0);
		this.liveTouchState.fill(0);
		this.latchedKeyPress.fill(0);
		this.keyToggled.fill(false);
		this.inBackground = false;
		this.hardwareKeyboardDetected = false;
		this.gamepadConnected = this.hasConnectedGamepad();
		this.lastInputDevice = this.gamepadConnected ? 'gamepad' : null;

		if (typeof window !== 'undefined' && !this.listenersAttached) {
			window.addEventListener('keydown', this.onKeyDown, { capture: true });
			window.addEventListener('keyup', this.onKeyUp, { capture: true });
			window.addEventListener('gamepadconnected', this.onGamepadConnected);
			window.addEventListener('gamepaddisconnected', this.onGamepadDisconnected);
			this.listenersAttached = true;
		}
		return true;
	}

	public shutdown(): void {
		if (typeof window !== 'undefined' && this.listenersAttached) {
			window.removeEventListener('keydown', this.onKeyDown, { capture: true });
			window.removeEventListener('keyup', this.onKeyUp, { capture: true });
			window.removeEventListener('gamepadconnected', this.onGamepadConnected);
			window.removeEventListener('gamepaddisconnected', this.onGamepadDisconnected);
			this.listenersAttached = false;
		}
	}

	private onGamepadConnected = (_e: any): void => {
		this.lastInputDevice = 'gamepad';
		if (!this.gamepadConnected) {
			this.gamepadConnected = true;
			this.notifyInputDeviceChange();
		}
	};

	private onGamepadDisconnected = (e: any): void => {
		const disconnectedIdx = typeof e?.gamepad?.index === 'number' ? e.gamepad.index : -1;
		const stillConnected = this.hasConnectedGamepad(disconnectedIdx);
		if (!stillConnected && this.lastInputDevice === 'gamepad') {
			this.lastInputDevice = this.hardwareKeyboardDetected ? 'keyboard' : null;
		}
		if (this.gamepadConnected !== stillConnected) {
			this.gamepadConnected = stillConnected;
			this.notifyInputDeviceChange();
		}
	};

	public pollGamepads(): void {
		this.liveGamepadState.fill(0);
		if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
			return;
		}

		let gamepads: any = null;
		try {
			gamepads = navigator.getGamepads();
		} catch {
			return;
		}
		if (!gamepads) {
			if (this.lastInputDevice === 'gamepad') {
				this.lastInputDevice = this.hardwareKeyboardDetected ? 'keyboard' : null;
			}
			if (this.gamepadConnected) {
				this.gamepadConnected = false;
				this.notifyInputDeviceChange();
			}
			return;
		}

		let anyConnected = false;
		let anyGamepadActivity = false;
		for (let g = 0; g < gamepads.length; g++) {
			const gp = gamepads[g];
			if (!gp || !gp.connected) continue;
			anyConnected = true;

			if (!anyGamepadActivity && gp.buttons) {
				for (let b = 0; b < gp.buttons.length; b++) {
					const btn = gp.buttons[b];
					if (btn && (btn.pressed || (typeof btn.value === 'number' && btn.value > 0.25))) {
						anyGamepadActivity = true;
						break;
					}
				}
			}
			if (!anyGamepadActivity && gp.axes) {
				for (let a = 0; a < gp.axes.length; a++) {
					if (Math.abs(gp.axes[a]) > 0.45) {
						anyGamepadActivity = true;
						break;
					}
				}
			}

			// Button 0: A button (Jump / Skip / Respawn / Select in menu) -> DIK_SPACE
			if (gp.buttons && gp.buttons[0] && gp.buttons[0].pressed) {
				this.liveGamepadState[DIK_SPACE] = 1;
				this.keyPressed[DIK_SPACE] = 1;
			}

			// Button 1: B button (Back / Cancel / Close Menu) -> DIK_ESCAPE
			if (gp.buttons && gp.buttons[1] && gp.buttons[1].pressed) {
				this.liveGamepadState[DIK_ESCAPE] = 1;
				this.keyPressed[DIK_ESCAPE] = 1;
			}

			// D-pad Left (button 14) or Left Stick Left (axis 0 < -0.4) -> DIK_LEFT
			const dpadLeft = gp.buttons && gp.buttons[14] && gp.buttons[14].pressed;
			const stickLeft = gp.axes && gp.axes.length > 0 && gp.axes[0] < -0.4;
			if (dpadLeft || stickLeft) {
				this.liveGamepadState[DIK_LEFT] = 1;
				this.keyPressed[DIK_LEFT] = 1;
			}

			// D-pad Right (button 15) or Left Stick Right (axis 0 > 0.4) -> DIK_RIGHT
			const dpadRight = gp.buttons && gp.buttons[15] && gp.buttons[15].pressed;
			const stickRight = gp.axes && gp.axes.length > 0 && gp.axes[0] > 0.4;
			if (dpadRight || stickRight) {
				this.liveGamepadState[DIK_RIGHT] = 1;
				this.keyPressed[DIK_RIGHT] = 1;
			}

			// D-pad Up (button 12) or Left Stick Up (axis 1 < -0.4) -> DIK_UP
			const dpadUp = gp.buttons && gp.buttons[12] && gp.buttons[12].pressed;
			const stickUp = gp.axes && gp.axes.length > 1 && gp.axes[1] < -0.4;
			if (dpadUp || stickUp) {
				this.liveGamepadState[DIK_UP] = 1;
				this.keyPressed[DIK_UP] = 1;
			}

			// D-pad Down (button 13) or Left Stick Down (axis 1 > 0.4) -> DIK_DOWN
			const dpadDown = gp.buttons && gp.buttons[13] && gp.buttons[13].pressed;
			const stickDown = gp.axes && gp.axes.length > 1 && gp.axes[1] > 0.4;
			if (dpadDown || stickDown) {
				this.liveGamepadState[DIK_DOWN] = 1;
				this.keyPressed[DIK_DOWN] = 1;
			}

			// LB (Button 4) -> Prev Camera (DIK_COMMA)
			if (gp.buttons && gp.buttons[4] && gp.buttons[4].pressed) {
				this.liveGamepadState[DIK_COMMA] = 1;
				this.keyPressed[DIK_COMMA] = 1;
			}

			// RB (Button 5) -> Next Camera (DIK_PERIOD)
			if (gp.buttons && gp.buttons[5] && gp.buttons[5].pressed) {
				this.liveGamepadState[DIK_PERIOD] = 1;
				this.keyPressed[DIK_PERIOD] = 1;
			}

			// Button 2: X button -> Strafe Modifier (DIK_RSHIFT)
			if (gp.buttons && gp.buttons[2] && gp.buttons[2].pressed) {
				this.liveGamepadState[DIK_RSHIFT] = 1;
				this.keyPressed[DIK_RSHIFT] = 1;
			}

			// LT / Left Trigger (Button 6) -> Slowdown Modifier (DIK_GAMEPAD_LT)
			if (
				gp.buttons &&
				gp.buttons[6] &&
				(gp.buttons[6].pressed || (typeof gp.buttons[6].value === 'number' && gp.buttons[6].value > 0.25))
			) {
				this.liveGamepadState[DIK_GAMEPAD_LT] = 1;
				this.keyPressed[DIK_GAMEPAD_LT] = 1;
			}

			// RT / Right Trigger (Button 7) -> Speedup Modifier (DIK_GAMEPAD_RT)
			if (
				gp.buttons &&
				gp.buttons[7] &&
				(gp.buttons[7].pressed || (typeof gp.buttons[7].value === 'number' && gp.buttons[7].value > 0.25))
			) {
				this.liveGamepadState[DIK_GAMEPAD_RT] = 1;
				this.keyPressed[DIK_GAMEPAD_RT] = 1;
			}

			// Start button (Button 9) -> DIK_ESCAPE (Menu Toggle)
			if (gp.buttons && gp.buttons[9] && gp.buttons[9].pressed) {
				this.liveGamepadState[DIK_ESCAPE] = 1;
				this.keyPressed[DIK_ESCAPE] = 1;
			}
		}

		if (anyGamepadActivity) {
			this.lastInputDevice = 'gamepad';
		} else if (!anyConnected && this.lastInputDevice === 'gamepad') {
			this.lastInputDevice = this.hardwareKeyboardDetected ? 'keyboard' : null;
		} else if (anyConnected && !this.gamepadConnected && this.lastInputDevice === null) {
			this.lastInputDevice = 'gamepad';
		}

		if (this.gamepadConnected !== anyConnected) {
			this.gamepadConnected = anyConnected;
			this.notifyInputDeviceChange();
		}
	}

	public hasConnectedGamepad(excludeIndex = -1): boolean {
		if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
			return false;
		}
		try {
			const gamepads = navigator.getGamepads();
			if (!gamepads) return false;
			for (let i = 0; i < gamepads.length; i++) {
				const gp = gamepads[i];
				if (gp && gp.connected && gp.index !== excludeIndex) return true;
			}
		} catch {
			return false;
		}
		return false;
	}

	public updateKeys(): void {
		if (this.inBackground) {
			this.keyPressed.fill(0);
			this.latchedKeyPress.fill(0);
			this.liveGamepadState.fill(0);
			return;
		}

		for (let i = 0; i < 256; i++) {
			this.keyPressed[i] = this.liveKeyState[i] | this.liveTouchState[i] | this.latchedKeyPress[i];
			this.latchedKeyPress[i] = 0;
		}

		this.pollGamepads();
	}

	public syncAcquire(background: boolean | number): void {
		this.inBackground = Boolean(background);
		if (this.inBackground) {
			this.keyPressed.fill(0);
			this.liveKeyState.fill(0);
			this.liveTouchState.fill(0);
			this.latchedKeyPress.fill(0);
			this.liveGamepadState.fill(0);
		}
	}

	/** Clears any latched presses and marks currently held keys/buttons as already toggled. */
	public consumeAll(): void {
		this.latchedKeyPress.fill(0);
		for (let i = 0; i < 256; i++) {
			const isHeld =
				this.liveKeyState[i] !== 0 ||
				this.liveTouchState[i] !== 0 ||
				this.liveGamepadState[i] !== 0;
			this.keyToggled[i] = isHeld;
			this.keyPressed[i] = isHeld ? 1 : 0;
		}
	}

	/** Marks a specific key/button as consumed/already toggled so it won't fire again until released. */
	public consume(key: number): void {
		this.latchedKeyPress[key] = 0;
		const isHeld =
			this.liveKeyState[key] !== 0 ||
			this.liveTouchState[key] !== 0 ||
			this.liveGamepadState[key] !== 0;
		this.keyToggled[key] = isHeld;
		this.keyPressed[key] = isHeld ? 1 : 0;
	}

	public pressed(key: number): boolean {
		return this.keyPressed[key] !== 0;
	}

	public toggled(key: number): boolean {
		if (this.keyPressed[key]) {
			if (this.keyToggled[key]) {
				return false;
			} else {
				this.keyToggled[key] = true;
				return true;
			}
		} else {
			this.keyToggled[key] = false;
			return false;
		}
	}

	/* Allow on-screen touch/button controls to trigger keys without interfering with keyboard or gamepad state */
	public setVirtualKey(key: number, isDown: boolean): void {
		if (key < 0 || key >= 256) return;
		if (isDown) {
			if (!this.inBackground) {
				this.liveTouchState[key] = 1;
				this.latchedKeyPress[key] = 1;
			}
		} else {
			this.liveTouchState[key] = 0;
		}
	}

	/* Releases all currently held on-screen touch virtual keys without affecting keyboard or gamepad inputs */
	public clearVirtualKeys(): void {
		this.liveTouchState.fill(0);
	}
}
