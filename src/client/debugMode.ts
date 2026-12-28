const FALSY_DEBUG_VALUES = new Set(['0', 'false', 'no', 'off']);

/** Whether the page address asks for debugging features with `?debug=1`. */
export function isDebugMode(): boolean {
	const raw = new URLSearchParams(window.location.search).get('debug');
	return raw !== null && !FALSY_DEBUG_VALUES.has(raw.trim().toLowerCase());
}
