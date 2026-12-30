import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ROOT_DIR } from "./env.mjs";
import { uploadMediaToR2 } from "./r2Storage.mjs";

const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const PENDING_DIR = path.join(ROOT_DIR, "server", "pending");
const DATA_DIR = path.join(ROOT_DIR, "server", "data");
const SUBMISSIONS_PATH = path.join(DATA_DIR, "submissions.json");

export const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".avif"]);
export const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".webm", ".m4v"]);
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 150 * 1024 * 1024;

function ensureDirs() {
	fs.mkdirSync(PENDING_DIR, { recursive: true });
	fs.mkdirSync(DATA_DIR, { recursive: true });
}

export function sanitizeFilename(rawName, fallbackExt = ".jpg") {
	const base = path.basename(rawName || "upload").replace(/[^a-zA-Z0-9._-]/g, "_");
	const ext = path.extname(base).toLowerCase() || fallbackExt;
	const stem = path.basename(base, path.extname(base)).slice(0, 60) || "arquivo";
	return { stem, ext, safeName: `${stem}${ext}` };
}

export function classifyMedia(filename, mimeType = "") {
	const ext = path.extname(filename || "").toLowerCase();
	if (IMAGE_EXTENSIONS.has(ext) || (mimeType.startsWith("image/") && !mimeType.includes("svg"))) {
		return {
			mediaType: "image",
			ext: IMAGE_EXTENSIONS.has(ext) ? ext : ".jpg",
			maxBytes: MAX_IMAGE_BYTES,
		};
	}
	if (VIDEO_EXTENSIONS.has(ext) || mimeType.startsWith("video/")) {
		return {
			mediaType: "video",
			ext: VIDEO_EXTENSIONS.has(ext) ? ext : ".mp4",
			maxBytes: MAX_VIDEO_BYTES,
		};
	}
	return null;
}

export function getPublicGuestDir(album, mediaType) {
	const safeAlbum = album === "colacao" ? "colacao" : "festa";
	if (mediaType === "video") {
		return {
			relDir: `video/${safeAlbum}-convidados`,
			absDir: path.join(PUBLIC_DIR, "video", `${safeAlbum}-convidados`),
		};
	}
	return {
		relDir: `img/${safeAlbum}-convidados`,
		absDir: path.join(PUBLIC_DIR, "img", `${safeAlbum}-convidados`),
	};
}

function readSubmissions() {
	ensureDirs();
	if (!fs.existsSync(SUBMISSIONS_PATH)) {
		return [];
	}

	try {
		const raw = fs.readFileSync(SUBMISSIONS_PATH, "utf8");
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed : [];
	} catch {
		return [];
	}
}

function writeSubmissions(entries) {
	ensureDirs();
	const tmpPath = `${SUBMISSIONS_PATH}.tmp`;
	fs.writeFileSync(tmpPath, JSON.stringify(entries, null, "\t"));
	fs.renameSync(tmpPath, SUBMISSIONS_PATH);
}

function uniqueFilename(stem, ext) {
	const stamp = Date.now();
	const shortId = crypto.randomBytes(4).toString("hex");
	return `${stem}_${stamp}_${shortId}${ext}`;
}

export async function saveApprovedMedia(
	{ album, mediaType, originalFilename, buffer, ext, mimeType },
	r2Config = null,
) {
	const { stem } = sanitizeFilename(originalFilename, ext);
	const storedName = uniqueFilename(stem, ext);
	const { relDir, absDir } = getPublicGuestDir(album, mediaType);

	fs.mkdirSync(absDir, { recursive: true });
	const destPath = path.join(absDir, storedName);
	fs.writeFileSync(destPath, buffer);

	if (r2Config?.enabled) {
		await uploadMediaToR2(r2Config, {
			relDir,
			filename: storedName,
			buffer,
			mediaType,
			contentType: mimeType,
		});
	}

	return {
		storedName,
		publicUrl: `${relDir}/${encodeURIComponent(storedName)}`,
	};
}

export function savePendingMedia({
	album,
	mediaType,
	originalFilename,
	buffer,
	ext,
	mimeType,
	capturedAtIso,
	withinPartyHours,
	cvConfidence,
	cvThreshold,
	top5Similarity,
	semanticMargin,
	reasons,
}) {
	ensureDirs();
	const id = crypto.randomUUID();
	const { stem } = sanitizeFilename(originalFilename, ext);
	const pendingFilename = `${id}_${stem}${ext}`;
	const absPath = path.join(PENDING_DIR, pendingFilename);

	fs.writeFileSync(absPath, buffer);

	const record = {
		id,
		album: album === "colacao" ? "colacao" : "festa",
		mediaType,
		originalFilename,
		pendingFilename,
		ext,
		mimeType: mimeType || (mediaType === "video" ? "video/mp4" : "image/jpeg"),
		sizeBytes: buffer.length,
		uploadedAt: new Date().toISOString(),
		capturedAtIso,
		withinPartyHours,
		cvConfidence,
		cvThreshold,
		top5Similarity,
		semanticMargin,
		reasons,
	};

	const entries = readSubmissions();
	entries.unshift(record);
	writeSubmissions(entries);

	return record;
}

export function listPending() {
	return readSubmissions().map((entry) => ({
		id: entry.id,
		album: entry.album,
		mediaType: entry.mediaType,
		originalFilename: entry.originalFilename,
		mimeType: entry.mimeType,
		sizeBytes: entry.sizeBytes,
		uploadedAt: entry.uploadedAt,
		capturedAtIso: entry.capturedAtIso,
		withinPartyHours: entry.withinPartyHours,
		cvConfidence: entry.cvConfidence,
		cvThreshold: entry.cvThreshold,
		top5Similarity: entry.top5Similarity,
		semanticMargin: entry.semanticMargin,
		reasons: entry.reasons,
	}));
}

export function getPendingById(id) {
	const entries = readSubmissions();
	const found = entries.find((entry) => entry.id === id);
	if (!found) return null;

	const absPath = path.join(PENDING_DIR, found.pendingFilename);
	if (!fs.existsSync(absPath)) return null;

	return { ...found, absPath };
}

export async function approvePendingById(id, r2Config = null) {
	const entries = readSubmissions();
	const idx = entries.findIndex((entry) => entry.id === id);
	if (idx === -1) return null;

	const entry = entries[idx];
	const srcPath = path.join(PENDING_DIR, entry.pendingFilename);
	if (!fs.existsSync(srcPath)) {
		entries.splice(idx, 1);
		writeSubmissions(entries);
		return null;
	}

	const { stem } = sanitizeFilename(entry.originalFilename, entry.ext);
	const storedName = uniqueFilename(stem, entry.ext);
	const { relDir, absDir } = getPublicGuestDir(entry.album, entry.mediaType);

	if (r2Config?.enabled) {
		const buffer = await fs.promises.readFile(srcPath);
		await uploadMediaToR2(r2Config, {
			relDir,
			filename: storedName,
			buffer,
			mediaType: entry.mediaType,
			contentType: entry.mimeType,
		});
	}

	fs.mkdirSync(absDir, { recursive: true });
	const destPath = path.join(absDir, storedName);
	fs.renameSync(srcPath, destPath);

	entries.splice(idx, 1);
	writeSubmissions(entries);

	return {
		id: entry.id,
		album: entry.album,
		mediaType: entry.mediaType,
		storedName,
		publicUrl: `${relDir}/${encodeURIComponent(storedName)}`,
	};
}

export function rejectPendingById(id) {
	const entries = readSubmissions();
	const idx = entries.findIndex((entry) => entry.id === id);
	if (idx === -1) return false;

	const entry = entries[idx];
	const srcPath = path.join(PENDING_DIR, entry.pendingFilename);
	if (fs.existsSync(srcPath)) {
		fs.unlinkSync(srcPath);
	}

	entries.splice(idx, 1);
	writeSubmissions(entries);
	return true;
}
