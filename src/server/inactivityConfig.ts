/** Resolves the server-configured inactivity timeout in ms from INACTIVITY_TIMEOUT_MINUTES (0 = disabled). */
export function resolveConfiguredInactivityTimeoutMs(): number {
	const raw = process.env.INACTIVITY_TIMEOUT_MINUTES;
	if (!raw || !raw.trim()) return 0;
	const mins = parseFloat(raw.trim());
	if (!Number.isFinite(mins) || mins <= 0) return 0;
	const clamped = Math.min(1440, mins);
	return Math.round(clamped * 60 * 1000);
}
