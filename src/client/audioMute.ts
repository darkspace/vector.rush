/***********************************************************************************
Description: Determines whether client audio (music + Web Audio SFX) should be
force-muted, e.g., when requested via URL query parameter (?mute=1) or when running
under an automated / headless browser (navigator.webdriver or HeadlessChrome).
Use ?mute=0 (or ?mute=false) to explicitly allow audio in automated browsers.
***********************************************************************************/

const TRUTHY_MUTE_VALUES = new Set(['', '1', 'true', 'yes', 'on']);
const FALSY_MUTE_VALUES = new Set(['0', 'false', 'no', 'off']);

/**
 * Evaluates URL query params (?mute / ?muted) and automated-browser signals to
 * decide if audio output must be force-muted for this page load.
 */
export function isAudioForceMuted(): boolean {
	if (typeof window !== 'undefined' && window.location && typeof window.location.search === 'string') {
		try {
			const params = new URLSearchParams(window.location.search);
			const raw = params.get('mute') ?? params.get('muted');
			if (raw !== null) {
				const normalized = raw.trim().toLowerCase();
				if (FALSY_MUTE_VALUES.has(normalized)) {
					return false;
				}
				if (TRUTHY_MUTE_VALUES.has(normalized)) {
					return true;
				}
			}
		} catch {
			// Ignore malformed search strings
		}
	}

	if (typeof navigator !== 'undefined') {
		if ((navigator as any).webdriver === true) {
			return true;
		}
		if (typeof navigator.userAgent === 'string' && /HeadlessChrome/i.test(navigator.userAgent)) {
			return true;
		}
	}

	return false;
}
