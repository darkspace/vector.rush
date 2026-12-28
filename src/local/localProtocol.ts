/***********************************************************************************
Description: Messages between the page (client/localBackend.ts) and the worker that
runs the game without a server (localWorker.ts).
***********************************************************************************/

import type { RoomInitialConfig } from '../sim/roomConfig.js';

export type PageToWorkerMessage =
	/** Must come first; the worker answers with `ready`. */
	| { type: 'start'; saved: RoomInitialConfig }
	/** Another tab changed the save, so this one must build on that version. */
	| { type: 'saved_elsewhere'; saved: RoomInitialConfig }
	/** A message the client would otherwise send to a server. */
	| { type: 'client_message'; msg: object };

export type WorkerToPageMessage =
	| { type: 'ready' }
	/** A message a server would otherwise send to the client. */
	| { type: 'server_message'; json: string }
	| { type: 'state_tick'; buffer: ArrayBuffer }
	/** The page keeps this, because workers cannot use localStorage. */
	| { type: 'save'; data: RoomInitialConfig };
