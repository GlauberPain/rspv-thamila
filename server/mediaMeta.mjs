import exifr from "exifr";

const MP4_EPOCH_OFFSET_SEC = 2082844800; // Seconds between 1904-01-01 and 1970-01-01
const DEFAULT_TZ_OFFSET = "-03:00";

function parseIsoWithOffset(rawValue, offsetRaw) {
	if (rawValue instanceof Date && !Number.isNaN(rawValue.getTime())) {
		return rawValue;
	}

	if (typeof rawValue !== "string") return null;
	// Typical EXIF string: "2026:11:20 19:19:32"
	const match = rawValue.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
	if (!match) return null;

	const [, year, month, day, hour, minute, second] = match;
	const offset =
		typeof offsetRaw === "string" && /^[+-]\d{2}:\d{2}$/.test(offsetRaw.trim())
			? offsetRaw.trim()
			: DEFAULT_TZ_OFFSET;

	const parsed = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}${offset}`);
	return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export async function extractImageCapturedAt(buffer) {
	try {
		// Always pass a Buffer (never a file path string) to avoid FileHandle leak in Node 26
		const exif = await exifr.parse(buffer, {
			pick: ["DateTimeOriginal", "CreateDate", "OffsetTimeOriginal"],
			translateValues: false,
		});
		if (!exif) return null;

		const rawDate = exif.DateTimeOriginal ?? exif.CreateDate ?? null;
		if (!rawDate) return null;

		return parseIsoWithOffset(rawDate, exif.OffsetTimeOriginal);
	} catch {
		return null;
	}
}

function readBoxHeader(buffer, offset, end) {
	if (offset + 8 > end) return null;
	let size = buffer.readUInt32BE(offset);
	const type = buffer.toString("ascii", offset + 4, offset + 8);
	let headerSize = 8;

	if (size === 1) {
		if (offset + 16 > end) return null;
		const bigSize = buffer.readBigUInt64BE(offset + 8);
		if (bigSize > BigInt(Number.MAX_SAFE_INTEGER)) return null;
		size = Number(bigSize);
		headerSize = 16;
	} else if (size === 0) {
		size = end - offset;
	}

	if (size < headerSize || offset + size > end) return null;
	return { size, type, headerSize, dataStart: offset + headerSize, boxEnd: offset + size };
}

function findMvhdCreationTime(buffer, start, end) {
	let offset = start;

	while (offset < end) {
		const box = readBoxHeader(buffer, offset, end);
		if (!box) break;

		if (box.type === "moov") {
			const nested = findMvhdCreationTime(buffer, box.dataStart, box.boxEnd);
			if (nested !== null) return nested;
		} else if (box.type === "mvhd") {
			if (box.dataStart + 8 <= box.boxEnd) {
				const version = buffer.readUInt8(box.dataStart);
				let creationSec = 0;

				if (version === 0 && box.dataStart + 8 <= box.boxEnd) {
					creationSec = buffer.readUInt32BE(box.dataStart + 4);
				} else if (version === 1 && box.dataStart + 12 <= box.boxEnd) {
					const bigSec = buffer.readBigUInt64BE(box.dataStart + 4);
					if (bigSec <= BigInt(Number.MAX_SAFE_INTEGER)) {
						creationSec = Number(bigSec);
					}
				}

				if (creationSec > MP4_EPOCH_OFFSET_SEC) {
					const unixSec = creationSec - MP4_EPOCH_OFFSET_SEC;
					const date = new Date(unixSec * 1000);
					const year = date.getUTCFullYear();
					if (!Number.isNaN(date.getTime()) && year >= 2000 && year <= 2100) {
						return date;
					}
				}
			}
		}

		offset = box.boxEnd;
	}

	return null;
}

export function extractVideoCapturedAt(buffer) {
	try {
		return findMvhdCreationTime(buffer, 0, buffer.length);
	} catch {
		return null;
	}
}

export function checkPartyTimeWindow(capturedAt, startIso, endIso) {
	if (!capturedAt || Number.isNaN(capturedAt.getTime())) {
		return {
			withinPartyHours: false,
			capturedAtIso: null,
		};
	}

	const startMs = Date.parse(startIso);
	const endMs = Date.parse(endIso);
	const captureMs = capturedAt.getTime();

	return {
		withinPartyHours:
			Number.isFinite(startMs) &&
			Number.isFinite(endMs) &&
			captureMs >= startMs &&
			captureMs <= endMs,
		capturedAtIso: capturedAt.toISOString(),
	};
}
