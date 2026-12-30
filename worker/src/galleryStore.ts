import type {
	AlbumId,
	DynamicHighlightsManifest,
	GalleryPhotoItem,
	GallerySource,
	GuestMediaRecord,
	MediaFilter,
	OfficialGalleryManifest,
	PendingRecord,
	WorkerEnv,
} from "./types.ts";

export const GALLERY_PAGE_SIZE = 12;

const OFFICIAL_MANIFEST_KEY = "meta/official-gallery.json";
const GUEST_MANIFEST_KEY = "meta/guest-gallery.json";
const PENDING_MANIFEST_KEY = "meta/pending.json";
const DYNAMIC_HIGHLIGHTS_KEY = "meta/highlights-dynamic.json";

const ALBUMS: readonly { id: AlbumId; label: string }[] = [
	{ id: "festa", label: "Festa" },
	{ id: "colacao", label: "Colação" },
];

async function readJsonFromR2<T>(bucket: R2Bucket, key: string, fallback: T): Promise<T> {
	const obj = await bucket.get(key);
	if (!obj) return fallback;
	try {
		return (await obj.json()) as T;
	} catch {
		return fallback;
	}
}

async function writeJsonToR2(bucket: R2Bucket, key: string, data: unknown): Promise<void> {
	await bucket.put(key, JSON.stringify(data), {
		httpMetadata: {
			contentType: "application/json; charset=utf-8",
			cacheControl: "no-store",
		},
	});
}

export async function getOfficialManifest(bucket: R2Bucket): Promise<OfficialGalleryManifest> {
	return readJsonFromR2<OfficialGalleryManifest>(bucket, OFFICIAL_MANIFEST_KEY, {
		generatedAt: new Date(0).toISOString(),
		albums: {
			festa: { official: [], highlights: [] },
			colacao: { official: [], highlights: [] },
		},
	});
}

export async function getGuestRecords(bucket: R2Bucket): Promise<GuestMediaRecord[]> {
	return readJsonFromR2<GuestMediaRecord[]>(bucket, GUEST_MANIFEST_KEY, []);
}

export async function saveGuestRecords(bucket: R2Bucket, records: GuestMediaRecord[]): Promise<void> {
	await writeJsonToR2(bucket, GUEST_MANIFEST_KEY, records);
}

export async function getPendingRecords(bucket: R2Bucket): Promise<PendingRecord[]> {
	return readJsonFromR2<PendingRecord[]>(bucket, PENDING_MANIFEST_KEY, []);
}

export async function savePendingRecords(bucket: R2Bucket, records: PendingRecord[]): Promise<void> {
	await writeJsonToR2(bucket, PENDING_MANIFEST_KEY, records);
}

export async function getDynamicHighlights(
	bucket: R2Bucket,
): Promise<DynamicHighlightsManifest | null> {
	const obj = await bucket.get(DYNAMIC_HIGHLIGHTS_KEY);
	if (!obj) return null;
	try {
		return (await obj.json()) as DynamicHighlightsManifest;
	} catch {
		return null;
	}
}

function guestRecordToItem(record: GuestMediaRecord): Omit<GalleryPhotoItem, "id" | "index"> {
	return {
		filename: record.filename,
		url: record.url,
		...(record.thumbUrl ? { thumbUrl: record.thumbUrl } : {}),
		...(record.displayUrl ? { displayUrl: record.displayUrl } : {}),
		...(record.downloadUrl ? { downloadUrl: record.downloadUrl } : {}),
		album: record.album,
		source: "guest",
		mediaType: record.mediaType,
	};
}

function tokenizeSummary(text: string): Set<string> {
	return new Set(
		text
			.toLowerCase()
			.normalize("NFD")
			.replace(/[\u0300-\u036f]/g, "")
			.split(/[^a-z0-9]+/)
			.filter((w) => w.length >= 4),
	);
}

function tokenOverlap(a: Set<string>, b: Set<string>): number {
	if (a.size === 0 || b.size === 0) return 0;
	let common = 0;
	for (const word of a) {
		if (b.has(word)) common += 1;
	}
	return common / Math.min(a.size, b.size);
}

export async function refreshDynamicHighlights(env: WorkerEnv): Promise<DynamicHighlightsManifest> {
	const [officialManifest, guestRecords] = await Promise.all([
		getOfficialManifest(env.BUCKET),
		getGuestRecords(env.BUCKET),
	]);

	const albums = {} as Record<AlbumId, Array<Omit<GalleryPhotoItem, "id" | "index">>>;
	const stats = {} as Record<AlbumId, { official: number; guest: number; total: number }>;

	for (const albumCfg of ALBUMS) {
		const officialData = officialManifest.albums[albumCfg.id] ?? {
			official: [],
			highlights: [],
		};

		const byName = new Map<string, Omit<GalleryPhotoItem, "id" | "index">>();
		for (const item of officialData.official) {
			byName.set(item.filename, item);
		}

		const officialHighlights: Array<Omit<GalleryPhotoItem, "id" | "index">> = [];
		for (const filename of officialData.highlights) {
			const found = byName.get(filename);
			if (found) officialHighlights.push(found);
		}

		const baseOfficial =
			officialHighlights.length > 0
				? officialHighlights
				: officialData.official.slice(0, 30);

		// Select up to 10 diverse, high-quality approved guest photos & videos
		const eligibleGuests = guestRecords
			.filter(
				(rec) =>
					rec.album === albumCfg.id &&
					(rec.qualityScore >= 68 || rec.cvConfidence >= 82),
			)
			.sort((a, b) => {
				const scoreA = a.qualityScore * 0.65 + a.cvConfidence * 0.35 + (a.mediaType === "video" ? 6 : 0);
				const scoreB = b.qualityScore * 0.65 + b.cvConfidence * 0.35 + (b.mediaType === "video" ? 6 : 0);
				return scoreB - scoreA;
			});

		const pickedGuests: Array<GuestMediaRecord & { tokens: Set<string> }> = [];
		for (const cand of eligibleGuests) {
			if (pickedGuests.length >= 10) break;
			const candTokens = tokenizeSummary(cand.sceneSummary);

			const isTooSimilar = pickedGuests.some((picked) => {
				const sameScene = tokenOverlap(candTokens, picked.tokens) >= 0.7;
				if (!sameScene) return false;
				if (cand.capturedAtIso && picked.capturedAtIso) {
					const dtSec = Math.abs(
						Date.parse(cand.capturedAtIso) - Date.parse(picked.capturedAtIso),
					) / 1000;
					return dtSec <= 90;
				}
				return true;
			});

			if (!isTooSimilar) {
				pickedGuests.push({ ...cand, tokens: candTokens });
			}
		}

		const guestItems = pickedGuests.map(guestRecordToItem);

		// Interleave guest highlights cleanly throughout official highlights
		const merged: Array<Omit<GalleryPhotoItem, "id" | "index">> = [];
		if (baseOfficial.length === 0) {
			merged.push(...guestItems);
		} else if (guestItems.length === 0) {
			merged.push(...baseOfficial);
		} else {
			const stride = Math.max(2, Math.floor(baseOfficial.length / (guestItems.length + 1)));
			let gIdx = 0;
			for (let oIdx = 0; oIdx < baseOfficial.length; oIdx += 1) {
				merged.push(baseOfficial[oIdx]);
				if ((oIdx + 1) % stride === 0 && gIdx < guestItems.length) {
					merged.push(guestItems[gIdx]);
					gIdx += 1;
				}
			}
			while (gIdx < guestItems.length) {
				merged.push(guestItems[gIdx]);
				gIdx += 1;
			}
		}

		albums[albumCfg.id] = merged;
		stats[albumCfg.id] = {
			official: baseOfficial.length,
			guest: guestItems.length,
			total: merged.length,
		};
	}

	const manifest: DynamicHighlightsManifest = {
		updatedAt: new Date().toISOString(),
		albums,
		stats,
	};

	await writeJsonToR2(env.BUCKET, DYNAMIC_HIGHLIGHTS_KEY, manifest);
	console.log(JSON.stringify({ message: "dynamic_highlights_refreshed", stats }));
	return manifest;
}

function indexItems(
	items: Array<Omit<GalleryPhotoItem, "id" | "index">>,
	prefix: string,
): GalleryPhotoItem[] {
	return items.map((item, index) => ({
		...item,
		id: `${prefix}-${index}`,
		index,
	}));
}

export async function buildGalleryIndex(bucket: R2Bucket) {
	const [officialManifest, guestRecords, dynamicHighlights] = await Promise.all([
		getOfficialManifest(bucket),
		getGuestRecords(bucket),
		getDynamicHighlights(bucket),
	]);

	const albums = {} as Record<AlbumId, Record<string, string | number>>;

	for (const albumCfg of ALBUMS) {
		const officialList = officialManifest.albums[albumCfg.id]?.official ?? [];
		const albumGuests = guestRecords.filter((g) => g.album === albumCfg.id);
		const guestPhotosTotal = albumGuests.filter((g) => g.mediaType === "image").length;
		const guestVideosTotal = albumGuests.filter((g) => g.mediaType === "video").length;
		const guestTotal = guestPhotosTotal + guestVideosTotal;
		const officialTotal = officialList.length;
		const total = officialTotal + guestTotal;

		const hlList =
			dynamicHighlights?.albums[albumCfg.id] ??
			officialManifest.albums[albumCfg.id]?.highlights ??
			[];
		const highlightsTotal =
			hlList.length > 0 ? hlList.length : total;

		albums[albumCfg.id] = {
			id: albumCfg.id,
			label: albumCfg.label,
			total,
			officialTotal,
			guestTotal,
			guestPhotosTotal,
			guestVideosTotal,
			pageSize: GALLERY_PAGE_SIZE,
			totalPages: total === 0 ? 0 : Math.ceil(total / GALLERY_PAGE_SIZE),
			highlightsTotal,
			highlightsTotalPages:
				highlightsTotal === 0 ? 0 : Math.ceil(highlightsTotal / GALLERY_PAGE_SIZE),
		};
	}

	return {
		generatedAt: new Date().toISOString(),
		pageSize: GALLERY_PAGE_SIZE,
		albums,
	};
}

export async function buildGalleryPage(
	bucket: R2Bucket,
	albumId: AlbumId,
	pageNum: number,
	scope: "all" | "highlights",
	source: GallerySource,
	media: MediaFilter,
) {
	const [officialManifest, guestRecords, dynamicHighlights] = await Promise.all([
		getOfficialManifest(bucket),
		getGuestRecords(bucket),
		getDynamicHighlights(bucket),
	]);

	let items: GalleryPhotoItem[];

	if (scope === "highlights") {
		const dyn = dynamicHighlights?.albums[albumId];
		if (dyn && dyn.length > 0) {
			items = indexItems(dyn, `${albumId}-hl`);
		} else {
			const offData = officialManifest.albums[albumId] ?? { official: [], highlights: [] };
			const byName = new Map<string, Omit<GalleryPhotoItem, "id" | "index">>();
			for (const it of offData.official) byName.set(it.filename, it);
			const hl = offData.highlights
				.map((name) => byName.get(name))
				.filter((x): x is Omit<GalleryPhotoItem, "id" | "index"> => Boolean(x));
			items = indexItems(hl.length > 0 ? hl : offData.official, `${albumId}-hl`);
		}
	} else {
		const offItems = officialManifest.albums[albumId]?.official ?? [];
		const guestItems = guestRecords
			.filter((g) => g.album === albumId)
			.sort((a, b) => Date.parse(b.approvedAt) - Date.parse(a.approvedAt))
			.map(guestRecordToItem);

		const combined = [...offItems, ...guestItems].filter((item) => {
			if (source !== "all" && item.source !== source) return false;
			if (media !== "all" && item.mediaType !== media) return false;
			return true;
		});

		items = indexItems(combined, `${albumId}-${source}-${media}`);
	}

	const total = items.length;
	const totalPages = total === 0 ? 0 : Math.ceil(total / GALLERY_PAGE_SIZE);

	if (total === 0) {
		if (pageNum !== 1) return null;
		return {
			album: albumId,
			page: 1,
			pageSize: GALLERY_PAGE_SIZE,
			total: 0,
			totalPages: 0,
			hasNext: false,
			hasPrev: false,
			items: [],
		};
	}

	if (pageNum < 1 || pageNum > totalPages) {
		return null;
	}

	const start = (pageNum - 1) * GALLERY_PAGE_SIZE;
	return {
		album: albumId,
		page: pageNum,
		pageSize: GALLERY_PAGE_SIZE,
		total,
		totalPages,
		hasNext: pageNum < totalPages,
		hasPrev: pageNum > 1,
		items: items.slice(start, start + GALLERY_PAGE_SIZE),
	};
}
