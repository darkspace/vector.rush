/***********************************************************************************
Description: Web Worker entry point for playing without a server. Running the
simulation off the page's main thread keeps rendering smooth.
***********************************************************************************/

import { LocalServer } from './localServer.js';
import type { PageToWorkerMessage, WorkerToPageMessage } from './localProtocol.js';

let server: LocalServer | null = null;

function post(msg: WorkerToPageMessage, transfer: ArrayBuffer[] = []): void {
	self.postMessage(msg, { transfer });
}

self.onmessage = (ev: MessageEvent<PageToWorkerMessage>) => {
	const msg = ev.data;
	if (msg.type === 'start') {
		server = new LocalServer(post, msg.saved);
		post({ type: 'ready' });
	} else if (msg.type === 'saved_elsewhere') {
		server?.useSave(msg.saved);
	} else {
		server?.handleClientMessage(msg.msg);
	}
};
