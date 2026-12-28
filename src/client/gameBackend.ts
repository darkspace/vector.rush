/***********************************************************************************
Description: Connection between `MultiplayerClient` and whatever runs the game
session. Messages are those of shared/protocol.ts whichever backend carries them.
***********************************************************************************/

export interface GameBackendHandlers {
	/** The backend accepts messages from now on. */
	onReady(): void;
	/** A message other than a binary state tick; `msg.type` is always a string. */
	onMessage(msg: any): void;
	/** A message in the binary state tick format. */
	onBinary(view: DataView): void;
	/** The connection was lost or could not be opened. Not called after `disconnect()`. */
	onClose(): void;
	/** The connection was dropped because the server speaks another protocol version. */
	onProtocolMismatch(serverVersion?: number): void;
}

export interface GameBackend {
	/** Opens the connection; does nothing if it is already open or opening. */
	connect(handlers: GameBackendHandlers): void;
	disconnect(): void;
	/** Whether `send` can deliver a message now. */
	isReady(): boolean;
	/** Sends a message, or drops it when the backend is not ready. */
	send(msg: object): void;
	/** Gets the public leaderboard without an open connection. */
	fetchLeaderboard(): Promise<any>;
	/** Name of the server region in use, if there is one. */
	getRegionName(): string | null;
}
