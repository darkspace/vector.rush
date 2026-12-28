#!/usr/bin/env node
/***********************************************************************************
Description: Zero-dependency Firebase Hosting static deployment script using the
official Firebase Hosting REST API (v1beta1) and existing `gcloud` credentials.
Uploads `public/` + `regions.json` (as `/servers.json`) to Firebase Hosting CDN
with gzip content-hash deduplication (only modified files are uploaded).
***********************************************************************************/

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
	const opts = {
		project: process.env.PROJECT_ID || 'vector-rush-server',
		site: process.env.FIREBASE_SITE || 'vector-rush-server',
		publicDir: path.join(PROJECT_ROOT, 'public'),
		regionsFile: path.join(PROJECT_ROOT, 'regions.json')
	};
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if ((arg === '--project' || arg === '-p') && argv[i + 1]) {
			opts.project = argv[++i];
		} else if ((arg === '--site' || arg === '-s') && argv[i + 1]) {
			opts.site = argv[++i];
		} else if (arg === '--public-dir' && argv[i + 1]) {
			opts.publicDir = path.resolve(argv[++i]);
		} else if (arg === '--regions-file' && argv[i + 1]) {
			opts.regionsFile = path.resolve(argv[++i]);
		}
	}
	return opts;
}

function getGcloudBin() {
	const homeBin = path.join(os.homedir(), 'google-cloud-sdk', 'bin', 'gcloud');
	if (fs.existsSync(homeBin)) {
		return homeBin;
	}
	return 'gcloud';
}

function getAccessToken() {
	const gcloudBin = getGcloudBin();
	return execFileSync(gcloudBin, ['auth', 'print-access-token'], {
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'pipe']
	}).trim();
}

function walkFiles(dir, baseDir = dir, out = []) {
	const entries = fs.readdirSync(dir, { withFileTypes: true });
	for (const entry of entries) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			walkFiles(fullPath, baseDir, out);
		} else if (entry.isFile()) {
			if (entry.name.endsWith('.map')) continue;
			const rel = '/' + path.relative(baseDir, fullPath).split(path.sep).join('/');
			out.push({ urlPath: rel, fullPath });
		}
	}
	return out;
}

async function apiJson(url, token, projectId, method = 'GET', body = undefined) {
	const headers = {
		Authorization: `Bearer ${token}`,
		'x-goog-user-project': projectId
	};
	if (body !== undefined) {
		headers['Content-Type'] = 'application/json';
	}
	const res = await fetch(url, {
		method,
		headers,
		body: body !== undefined ? JSON.stringify(body) : undefined
	});
	const text = await res.text();
	let parsed = null;
	try {
		parsed = text ? JSON.parse(text) : {};
	} catch {
		parsed = { raw: text };
	}
	if (!res.ok) {
		throw new Error(
			`Firebase Hosting API ${method} ${url} failed (${res.status}): ${JSON.stringify(parsed)}`
		);
	}
	return parsed;
}

async function uploadHashes(uploadUrl, hashes, hashToBuffer, token, concurrency = 6) {
	let index = 0;
	let completed = 0;
	let totalBytes = 0;

	async function worker() {
		while (true) {
			const i = index++;
			if (i >= hashes.length) return;
			const hash = hashes[i];
			const gzipped = hashToBuffer.get(hash);
			if (!gzipped) {
				throw new Error(`Missing gzipped payload for hash ${hash}`);
			}
			const res = await fetch(`${uploadUrl}/${hash}`, {
				method: 'POST',
				headers: {
					Authorization: `Bearer ${token}`,
					'Content-Type': 'application/octet-stream'
				},
				body: gzipped
			});
			if (!res.ok) {
				const errText = await res.text();
				throw new Error(`Upload failed for hash ${hash} (${res.status}): ${errText}`);
			}
			completed++;
			totalBytes += gzipped.byteLength;
		}
	}

	const workers = [];
	const count = Math.min(concurrency, Math.max(1, hashes.length));
	for (let w = 0; w < count; w++) {
		workers.push(worker());
	}
	await Promise.all(workers);
	return { completed, totalBytes };
}

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	if (!fs.existsSync(opts.publicDir) || !fs.existsSync(path.join(opts.publicDir, 'index.html'))) {
		throw new Error(`Public directory '${opts.publicDir}' is missing index.html. Run 'npm run build' first.`);
	}
	if (!fs.existsSync(opts.regionsFile)) {
		throw new Error(`Regions config '${opts.regionsFile}' not found.`);
	}

	const token = getAccessToken();
	const filesOnDisk = walkFiles(opts.publicDir);

	const urlPathToHash = {};
	const hashToGzip = new Map();

	for (const item of filesOnDisk) {
		const raw = fs.readFileSync(item.fullPath);
		const gzipped = zlib.gzipSync(raw, { level: 9 });
		const hash = crypto.createHash('sha256').update(gzipped).digest('hex');
		urlPathToHash[item.urlPath] = hash;
		if (!hashToGzip.has(hash)) {
			hashToGzip.set(hash, gzipped);
		}
	}

	// Validate & include regions.json as /servers.json on Firebase Hosting
	const regionsRaw = fs.readFileSync(opts.regionsFile, 'utf8');
	const regionsParsed = JSON.parse(regionsRaw);
	if (!regionsParsed || !Array.isArray(regionsParsed.regions) || regionsParsed.regions.length === 0) {
		throw new Error(`'${opts.regionsFile}' must contain a non-empty "regions" array.`);
	}
	const serversJsonBuf = Buffer.from(JSON.stringify(regionsParsed, null, 2) + '\n', 'utf8');
	const serversJsonGz = zlib.gzipSync(serversJsonBuf, { level: 9 });
	const serversJsonHash = crypto.createHash('sha256').update(serversJsonGz).digest('hex');
	urlPathToHash['/servers.json'] = serversJsonHash;
	if (!hashToGzip.has(serversJsonHash)) {
		hashToGzip.set(serversJsonHash, serversJsonGz);
	}

	const totalFiles = Object.keys(urlPathToHash).length;
	console.log(
		`==> Deploying ${totalFiles} static file(s) to Firebase Hosting site '${opts.site}' (project: ${opts.project})...`
	);

	// 1. Create a new Hosting Version with CDN Cache-Control & Permissions-Policy headers
	const version = await apiJson(
		`https://firebasehosting.googleapis.com/v1beta1/sites/${encodeURIComponent(opts.site)}/versions`,
		token,
		opts.project,
		'POST',
		{
			config: {
				headers: [
					{
						glob: '**',
						headers: {
							'Cache-Control': 'public, max-age=0, must-revalidate',
							'Permissions-Policy': 'keyboard-lock=*, fullscreen=*'
						}
					},
					{
						glob: '/servers.json',
						headers: {
							'Cache-Control': 'public, max-age=60, must-revalidate'
						}
					},
					{
						glob: '/assets/**',
						headers: {
							'Cache-Control': 'public, max-age=3600, must-revalidate'
						}
					},
					{
						glob: '/js/**',
						headers: {
							'Cache-Control': 'public, max-age=31536000, immutable'
						}
					},
					{
						glob: '/libs/**',
						headers: {
							'Cache-Control': 'public, max-age=604800, immutable'
						}
					}
				]
			}
		}
	);
	const versionName = version.name;

	// 2. Populate file hashes (Firebase returns only hashes not already cached on Google's CDN)
	const populateResp = await apiJson(
		`https://firebasehosting.googleapis.com/v1beta1/${versionName}:populateFiles`,
		token,
		opts.project,
		'POST',
		{ files: urlPathToHash }
	);

	const requiredHashes = Array.isArray(populateResp.uploadRequiredHashes)
		? populateResp.uploadRequiredHashes
		: [];
	const uploadUrl = populateResp.uploadUrl;

	if (requiredHashes.length > 0) {
		console.log(
			`    Uploading ${requiredHashes.length} new/changed file(s) (${totalFiles - requiredHashes.length} unchanged skipped)...`
		);
		const { totalBytes } = await uploadHashes(uploadUrl, requiredHashes, hashToGzip, token);
		console.log(`    Uploaded ${(totalBytes / 1024).toFixed(1)} KiB (gzipped).`);
	} else {
		console.log(`    All ${totalFiles} file(s) already cached on Firebase Hosting (0 uploads needed).`);
	}

	// 3. Finalize version
	await apiJson(
		`https://firebasehosting.googleapis.com/v1beta1/${versionName}?update_mask=status`,
		token,
		opts.project,
		'PATCH',
		{ status: 'FINALIZED' }
	);

	// 4. Release version to live channel
	const release = await apiJson(
		`https://firebasehosting.googleapis.com/v1beta1/sites/${encodeURIComponent(opts.site)}/releases?versionName=${encodeURIComponent(versionName)}`,
		token,
		opts.project,
		'POST',
		{}
	);

	console.log(`==> Firebase Hosting release live: https://${opts.site}.web.app (${release.name})`);
}

main().catch((err) => {
	console.error('[FIREBASE DEPLOY ERROR]', err?.message || err);
	process.exit(1);
});
