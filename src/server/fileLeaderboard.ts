/***********************************************************************************
Description: Disk persistence for the shared public leaderboard.
***********************************************************************************/

import fs from 'node:fs';
import path from 'node:path';
import { LeaderboardManager } from '../sim/leaderboard.js';

const LOG_PREFIX = '[LEADERBOARD]';

function readEntries(filePath: string): unknown {
	try {
		if (fs.existsSync(filePath)) {
			return JSON.parse(fs.readFileSync(filePath, 'utf8'));
		}
	} catch (err) {
		console.error(`${LOG_PREFIX} Error reading leaderboard file:`, err);
	}
	return [];
}

/** Creates a leaderboard loaded from `filePath` that writes itself back on every change. */
export function createFileLeaderboard(filePath: string): LeaderboardManager {
	return new LeaderboardManager({
		initialEntries: readEntries(filePath),
		logPrefix: LOG_PREFIX,
		onSave: (entries) => {
			try {
				fs.mkdirSync(path.dirname(filePath), { recursive: true });
				fs.writeFileSync(filePath, JSON.stringify(entries, null, 2), 'utf8');
			} catch (err) {
				console.error(`${LOG_PREFIX} Error writing leaderboard file:`, err);
			}
		}
	});
}
