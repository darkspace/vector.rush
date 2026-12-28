/***********************************************************************************
Description: `GameBackend` for online play: picks a game server and exchanges
messages with it over a WebSocket.
***********************************************************************************/

import { PROTOCOL_VERSION, WS_CLOSE_PROTOCOL_MISMATCH } from '../shared/protocol.js';
import type { GameBackend, GameBackendHandlers } from './gameBackend.js';

export interface RegionServerConfig {
	id: string;
	name: string;
	url: string;
	gcpRegion?: string;
}

interface ResolvedServerEndpoint {
	apiBaseUrl: string;
	wsUrl: string;
	region: RegionServerConfig | null;
}

function isLocalOrLanHost(hostname: string): boolean {
	const h = hostname.toLowerCase();
	return (
		!h ||
		h === 'localhost' ||
		h === '127.0.0.1' ||
		h === '::1' ||
		h.endsWith('.local') ||
		/^10\./.test(h) ||
		/^192\.168\./.test(h) ||
		/^172\.(1[6-9]|2\d|3[0-1])\./.test(h)
	);
}

function makeSameOriginEndpoint(): ResolvedServerEndpoint {
	const proto = typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:';
	const host = (typeof window !== 'undefined' && window.location.host) || 'localhost:8000';
	return {
		apiBaseUrl: '',
		wsUrl: `${proto}//${host}`,
		region: null
	};
}

function makeRegionEndpoint(region: RegionServerConfig): ResolvedServerEndpoint {
	const cleanUrl = region.url.trim().replace(/\/+$/, '');
	const wsUrl = cleanUrl.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
	return {
		apiBaseUrl: cleanUrl,
		wsUrl,
		region: { ...region, url: cleanUrl }
	};
}

async function probeRegionLatencyMs(region: RegionServerConfig, timeoutMs = 2500): Promise<number> {
	const cleanUrl = region.url.trim().replace(/\/+$/, '');
	const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
	const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
	const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
	try {
		const res = await fetch(`${cleanUrl}/api/ping`, {
			cache: 'no-store',
			signal: controller ? controller.signal : undefined
		});
		if (!res.ok) return Number.POSITIVE_INFINITY;
		const finishedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
		return Math.max(0, finishedAt - startedAt);
	} catch {
		return Number.POSITIVE_INFINITY;
	} finally {
		if (timer !== null) clearTimeout(timer);
	}
}

export class WebSocketBackend implements GameBackend {
	private ws: WebSocket | null = null;
	/** True while choosing a server, before the socket exists. */
	private resolving = false;
	private connectAttemptId = 0;
	private handshakeComplete = false;
	private availableRegions: RegionServerConfig[] = [];
	private resolvedEndpoint: ResolvedServerEndpoint | null = null;
	private resolvingEndpointPromise: Promise<ResolvedServerEndpoint> | null = null;

	public getRegionName(): string | null {
		return this.resolvedEndpoint?.region?.name ?? null;
	}

	public getAvailableRegions(): RegionServerConfig[] {
		return this.availableRegions.slice();
	}

	private getPreferredRegionId(): string {
		if (typeof window === 'undefined') return '';
		try {
			const params = new URLSearchParams(window.location.search);
			const fromQuery = params.get('region');
			if (fromQuery && fromQuery.trim().length > 0) {
				return fromQuery.trim().toLowerCase();
			}
		} catch {
			// ignore
		}
		try {
			const stored = window.localStorage?.getItem('vector_rush_region');
			if (stored && stored.trim().length > 0) {
				return stored.trim().toLowerCase();
			}
		} catch {
			// ignore
		}
		return '';
	}

	private resolveServerEndpoint(): Promise<ResolvedServerEndpoint> {
		if (this.resolvedEndpoint) {
			return Promise.resolve(this.resolvedEndpoint);
		}
		if (this.resolvingEndpointPromise) {
			return this.resolvingEndpointPromise;
		}

		this.resolvingEndpointPromise = (async (): Promise<ResolvedServerEndpoint> => {
			if (typeof window === 'undefined' || typeof fetch !== 'function') {
				const fallback = makeSameOriginEndpoint();
				this.resolvedEndpoint = fallback;
				return fallback;
			}

			const hostname = window.location.hostname || '';
			if (isLocalOrLanHost(hostname)) {
				const local = makeSameOriginEndpoint();
				this.resolvedEndpoint = local;
				return local;
			}

			try {
				const res = await fetch('/servers.json', { cache: 'no-cache' });
				if (!res.ok) {
					const fallback = makeSameOriginEndpoint();
					this.resolvedEndpoint = fallback;
					return fallback;
				}
				const data = await res.json();
				const rawRegions: unknown[] = Array.isArray(data?.regions) ? data.regions : [];
				const validRegions: RegionServerConfig[] = rawRegions
					.filter(
						(r: any): r is RegionServerConfig =>
							Boolean(
								r &&
									typeof r.id === 'string' &&
									r.id.trim().length > 0 &&
									typeof r.name === 'string' &&
									r.name.trim().length > 0 &&
									typeof r.url === 'string' &&
									/^https?:\/\//i.test(r.url.trim())
							)
					)
					.map((r) => ({
						id: r.id.trim().toLowerCase(),
						name: r.name.trim(),
						url: r.url.trim().replace(/\/+$/, ''),
						gcpRegion: typeof r.gcpRegion === 'string' ? r.gcpRegion.trim() : undefined
					}));

				this.availableRegions = validRegions;

				if (validRegions.length === 0) {
					const fallback = makeSameOriginEndpoint();
					this.resolvedEndpoint = fallback;
					return fallback;
				}

				const preferredId = this.getPreferredRegionId();
				if (preferredId && preferredId !== 'auto') {
					const matched = validRegions.find((r) => r.id === preferredId);
					if (matched) {
						const ep = makeRegionEndpoint(matched);
						this.resolvedEndpoint = ep;
						return ep;
					}
				}

				if (validRegions.length === 1) {
					const ep = makeRegionEndpoint(validRegions[0]);
					this.resolvedEndpoint = ep;
					return ep;
				}

				const latencies = await Promise.all(
					validRegions.map((region) => probeRegionLatencyMs(region))
				);
				let bestIdx = 0;
				let bestLatency = latencies[0];
				for (let i = 1; i < validRegions.length; i++) {
					if (latencies[i] < bestLatency) {
						bestLatency = latencies[i];
						bestIdx = i;
					}
				}
				const ep = makeRegionEndpoint(validRegions[bestIdx]);
				this.resolvedEndpoint = ep;
				return ep;
			} catch {
				const fallback = makeSameOriginEndpoint();
				this.resolvedEndpoint = fallback;
				return fallback;
			} finally {
				this.resolvingEndpointPromise = null;
			}
		})();

		return this.resolvingEndpointPromise;
	}

	public isReady(): boolean {
		return this.handshakeComplete && this.ws !== null && this.ws.readyState === WebSocket.OPEN;
	}

	public connect(handlers: GameBackendHandlers): void {
		if (typeof window === 'undefined' || typeof WebSocket === 'undefined') {
			return;
		}
		if (this.ws || this.resolving) {
			return;
		}

		this.resolving = true;
		const attemptId = ++this.connectAttemptId;

		void this.resolveServerEndpoint().then((endpoint) => {
			if (attemptId !== this.connectAttemptId) return;
			this.resolving = false;

			let sock: WebSocket;
			try {
				sock = new WebSocket(endpoint.wsUrl);
			} catch {
				handlers.onClose();
				return;
			}
			sock.binaryType = 'arraybuffer';
			this.ws = sock;

			sock.onmessage = (ev: MessageEvent) => {
				if (this.ws !== sock) return;
				if (ev.data instanceof ArrayBuffer) {
					handlers.onBinary(new DataView(ev.data));
				} else {
					this.handleTextMessage(String(ev.data), handlers);
				}
			};

			// Failed connections also end here, so there is no separate onerror handler
			sock.onclose = (ev: CloseEvent) => {
				if (this.ws !== sock) return;
				this.ws = null;
				this.handshakeComplete = false;
				if (ev.code === WS_CLOSE_PROTOCOL_MISMATCH) {
					handlers.onProtocolMismatch();
				} else {
					handlers.onClose();
				}
			};
		});
	}

	public disconnect(): void {
		this.closeSocket();
	}

	public send(msg: object): void {
		if (this.isReady()) {
			this.ws!.send(JSON.stringify(msg));
		}
	}

	public async fetchLeaderboard(): Promise<any> {
		const endpoint = await this.resolveServerEndpoint();
		const res = await fetch(`${endpoint.apiBaseUrl}/api/leaderboard`);
		return res.json();
	}

	private handleTextMessage(raw: string, handlers: GameBackendHandlers): void {
		let msg: any;
		try {
			msg = JSON.parse(raw);
		} catch {
			return;
		}
		if (!msg || typeof msg.type !== 'string') return;

		if (msg.type !== 'hello') {
			handlers.onMessage(msg);
			return;
		}
		if (msg.protocolVersion !== PROTOCOL_VERSION) {
			this.closeSocket(WS_CLOSE_PROTOCOL_MISMATCH, 'protocol_mismatch');
			handlers.onProtocolMismatch(typeof msg.protocolVersion === 'number' ? msg.protocolVersion : undefined);
			return;
		}
		if (!this.handshakeComplete) {
			this.handshakeComplete = true;
			handlers.onReady();
		}
	}

	/** Drops the connection, or the attempt to open one, without calling any handler. */
	private closeSocket(code?: number, reason?: string): void {
		this.connectAttemptId++;
		this.resolving = false;
		this.handshakeComplete = false;
		const sock = this.ws;
		if (!sock) return;
		this.ws = null;
		sock.onmessage = null;
		sock.onclose = null;
		try {
			sock.close(code, reason);
		} catch {
			// ignore
		}
	}
}
