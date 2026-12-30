const MP4_EPOCH_OFFSET_SEC = 2082844800;
const DEFAULT_TZ_OFFSET = "-03:00";

function parseExifDateString(raw: string, offsetRaw: string | null): Date | null {
	const match = raw.trim().match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
	if (!match) return null;
	const [, year, month, day, hour, minute, second] = match;
	const offset =
		offsetRaw && /^[+-]\d{2}:\d{2}$/.test(offsetRaw.trim())
			? offsetRaw.trim()
			: DEFAULT_TZ_OFFSET;
	const parsed = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}${offset}`);
	return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function readAscii(view: DataView, start: number, maxLen: number): string {
	let out = "";
	const limit = Math.min(view.byteLength, start + maxLen);
	for (let i = start; i < limit; i += 1) {
		const code = view.getUint8(i);
		if (code === 0) break;
		out += String.fromCharCode(code);
	}
	return out;
}

function readTiffTagValue(
	view: DataView,
	tiffStart: number,
	entryOffset: number,
	littleEndian: boolean,
): string | null {
	const count = view.getUint32(entryOffset + 4, littleEndian);
	if (count <= 0 || count > 64) return null;
	const valueOffset =
		count <= 4 ? entryOffset + 8 : tiffStart + view.getUint32(entryOffset + 8, littleEndian);
	if (valueOffset < 0 || valueOffset >= view.byteLength) return null;
	return readAscii(view, valueOffset, count);
}

function parseExifFromJpeg(bytes: Uint8Array): Date | null {
	if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
		return null;
	}

	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let offset = 2;

	while (offset + 4 <= view.byteLength) {
		if (view.getUint8(offset) !== 0xff) break;
		const marker = view.getUint8(offset + 1);
		if (marker === 0xda || marker === 0xd9) break; // Start of scan / End of image

		const segLen = view.getUint16(offset + 2, false);
		if (segLen < 2 || offset + 2 + segLen > view.byteLength) break;

		if (marker === 0xe1 && segLen > 8) {
			const header = readAscii(view, offset + 4, 6);
			if (header === "Exif") {
				const tiffStart = offset + 10;
				if (tiffStart + 8 > view.byteLength) return null;

				const endianMarker = view.getUint16(tiffStart, false);
				const littleEndian = endianMarker === 0x4949;
				if (!littleEndian && endianMarker !== 0x4d4d) return null;

				const ifd0Offset = view.getUint32(tiffStart + 4, littleEndian);
				const ifd0Abs = tiffStart + ifd0Offset;
				if (ifd0Abs + 2 > view.byteLength) return null;

				let dateTimeOriginal: string | null = null;
				let dateTimeDigitized: string | null = null;
				let dateTime: string | null = null;
				let offsetTimeOriginal: string | null = null;
				let exifIfdPointer: number | null = null;

				const ifd0Count = view.getUint16(ifd0Abs, littleEndian);
				for (let i = 0; i < ifd0Count; i += 1) {
					const entry = ifd0Abs + 2 + i * 12;
					if (entry + 12 > view.byteLength) break;
					const tag = view.getUint16(entry, littleEndian);
					if (tag === 0x0132) {
						dateTime = readTiffTagValue(view, tiffStart, entry, littleEndian);
					} else if (tag === 0x8769) {
						exifIfdPointer = view.getUint32(entry + 8, littleEndian);
					}
				}

				if (exifIfdPointer !== null) {
					const exifAbs = tiffStart + exifIfdPointer;
					if (exifAbs + 2 <= view.byteLength) {
						const exifCount = view.getUint16(exifAbs, littleEndian);
						for (let i = 0; i < exifCount; i += 1) {
							const entry = exifAbs + 2 + i * 12;
							if (entry + 12 > view.byteLength) break;
							const tag = view.getUint16(entry, littleEndian);
							if (tag === 0x9003) {
								dateTimeOriginal = readTiffTagValue(view, tiffStart, entry, littleEndian);
							} else if (tag === 0x9004) {
								dateTimeDigitized = readTiffTagValue(view, tiffStart, entry, littleEndian);
							} else if (tag === 0x9011) {
								offsetTimeOriginal = readTiffTagValue(view, tiffStart, entry, littleEndian);
							}
						}
					}
				}

				const chosen = dateTimeOriginal ?? dateTimeDigitized ?? dateTime;
				if (chosen) {
					return parseExifDateString(chosen, offsetTimeOriginal);
				}
			}
		}

		offset += 2 + segLen;
	}

	return null;
}

function findMvhdCreationTime(view: DataView, start: number, end: number): Date | null {
	let offset = start;

	while (offset + 8 <= end) {
		let size = view.getUint32(offset, false);
		const type = readAscii(view, offset + 4, 4);
		let headerSize = 8;

		if (size === 1) {
			if (offset + 16 > end) break;
			const bigSize = view.getBigUint64(offset + 8, false);
			if (bigSize > BigInt(Number.MAX_SAFE_INTEGER)) break;
			size = Number(bigSize);
			headerSize = 16;
		} else if (size === 0) {
			size = end - offset;
		}

		if (size < headerSize || offset + size > end) break;
		const dataStart = offset + headerSize;
		const boxEnd = offset + size;

		if (type === "moov") {
			const nested = findMvhdCreationTime(view, dataStart, boxEnd);
			if (nested) return nested;
		} else if (type === "mvhd" && dataStart + 8 <= boxEnd) {
			const version = view.getUint8(dataStart);
			let creationSec = 0;

			if (version === 0 && dataStart + 8 <= boxEnd) {
				creationSec = view.getUint32(dataStart + 4, false);
			} else if (version === 1 && dataStart + 12 <= boxEnd) {
				const bigSec = view.getBigUint64(dataStart + 4, false);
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

		offset = boxEnd;
	}

	return null;
}

export function extractCapturedAt(bytes: Uint8Array, mediaType: "image" | "video"): Date | null {
	try {
		if (mediaType === "image") {
			return parseExifFromJpeg(bytes);
		}
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		return findMvhdCreationTime(view, 0, view.byteLength);
	} catch {
		return null;
	}
}

export function checkPartyTimeWindow(
	capturedAt: Date | null,
	startIso: string,
	endIso: string,
): { withinPartyHours: boolean; capturedAtIso: string | null } {
	if (!capturedAt || Number.isNaN(capturedAt.getTime())) {
		return { withinPartyHours: false, capturedAtIso: null };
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
