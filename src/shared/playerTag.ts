/**
 * Identifies a player to other clients, for example to highlight their own leaderboard row.
 * A `clientId` works like a password (it proves who owns a private room), so it must never
 * be sent to anyone else. This 53-bit hash keeps too little of it to work back from.
 */
export function getPlayerTag(clientId: string): string {
	if (!clientId) return '';
	let h1 = 0xdeadbeef;
	let h2 = 0x41c6ce57;
	for (let i = 0; i < clientId.length; i++) {
		const code = clientId.charCodeAt(i);
		h1 = Math.imul(h1 ^ code, 2654435761);
		h2 = Math.imul(h2 ^ code, 1597334677);
	}
	h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
	h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
	return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
