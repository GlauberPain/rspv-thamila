import type {
	AlbumId,
	GalleryIndexResponse,
	GalleryPageResponse,
	GalleryPhoto,
	GalleryScope,
	GallerySource,
	MediaFilter,
} from "../types/gallery";

let indexCache: GalleryIndexResponse | null = null;
let indexInFlight: Promise<GalleryIndexResponse> | null = null;

const pageCache = new Map<string, GalleryPageResponse>();
const pageInFlight = new Map<string, Promise<GalleryPageResponse>>();
const prefetchedUrls = new Set<string>();
const loadedImageUrls = new Set<string>();

export function invalidateGalleryCache(): void {
	indexCache = null;
	indexInFlight = null;
	pageCache.clear();
	pageInFlight.clear();
}

export function markImageLoaded(resolvedUrl: string): void {
	loadedImageUrls.add(resolvedUrl);
}

export function isImageLoaded(resolvedUrl: string): boolean {
	return loadedImageUrls.has(resolvedUrl);
}

function buildPageCacheKey(
	album: AlbumId,
	scope: GalleryScope,
	source: GallerySource,
	media: MediaFilter,
	page: number,
): string {
	return `${album}:${scope}:${source}:${media}:${page}`;
}

export function getCachedAlbumPages(
	album: AlbumId,
	scope: GalleryScope = "all",
	source: GallerySource = "all",
	media: MediaFilter = "all",
): Record<number, GalleryPageResponse> {
	const prefix = `${album}:${scope}:${source}:${media}:`;
	const result: Record<number, GalleryPageResponse> = {};

	pageCache.forEach((value, key) => {
		if (!key.startsWith(prefix)) return;
		const pageNum = Number.parseInt(key.slice(prefix.length), 10);
		if (Number.isFinite(pageNum) && pageNum >= 1) {
			result[pageNum] = value;
		}
	});

	return result;
}

export function resolveAssetUrl(relativePath: string): string {
	const base = import.meta.env.BASE_URL || "/";
	const normalizedBase = base.endsWith("/") ? base : `${base}/`;
	const normalizedPath = relativePath.startsWith("/")
		? relativePath.slice(1)
		: relativePath;
	return `${normalizedBase}${normalizedPath}`;
}

export function resolveMediaUrl(relativePath: string): string {
	if (/^https?:\/\//i.test(relativePath)) {
		return relativePath;
	}

	const mediaBase = (import.meta.env.VITE_MEDIA_BASE_URL ?? "")
		.trim()
		.replace(/\/+$/, "");
	if (!mediaBase) {
		return resolveAssetUrl(relativePath);
	}

	const normalizedPath = relativePath.startsWith("/")
		? relativePath.slice(1)
		: relativePath;
	return `${mediaBase}/${normalizedPath}`;
}

function getGalleryApiBase(): string {
	return (import.meta.env.VITE_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
}

function resolveGalleryJsonUrl(relativePath: string): string {
	const apiBase = getGalleryApiBase();
	if (apiBase) {
		const clean = relativePath.startsWith("/") ? relativePath.slice(1) : relativePath;
		return `${apiBase}/api/${clean}`;
	}
	return resolveAssetUrl(relativePath);
}

export async function fetchGalleryIndex(force = false): Promise<GalleryIndexResponse> {
	if (!force && indexCache) {
		return indexCache;
	}
	if (!force && indexInFlight) {
		return indexInFlight;
	}

	const request = fetch(resolveGalleryJsonUrl("gallery/index.json"), {
		cache: force ? "no-cache" : "default",
	})
		.then(async (response) => {
			if (!response.ok) {
				throw new Error(`Falha ao carregar o índice da galeria (${response.status})`);
			}
			const data = (await response.json()) as GalleryIndexResponse;
			indexCache = data;
			return data;
		})
		.finally(() => {
			indexInFlight = null;
		});

	indexInFlight = request;
	return request;
}

export async function fetchAlbumPage(
	album: AlbumId,
	page: number,
	scope: GalleryScope = "all",
	source: GallerySource = "all",
	media: MediaFilter = "all",
): Promise<GalleryPageResponse> {
	const cacheKey = buildPageCacheKey(album, scope, source, media, page);
	const cached = pageCache.get(cacheKey);
	if (cached) {
		return cached;
	}

	const inFlight = pageInFlight.get(cacheKey);
	if (inFlight) {
		return inFlight;
	}

	let relativePath =
		scope === "highlights"
			? `gallery/${album}/highlights/page-${page}.json`
			: `gallery/${album}/page-${page}.json`;

	if (scope === "all" && (source !== "all" || media !== "all")) {
		const params = new URLSearchParams();
		if (source !== "all") params.set("source", source);
		if (media !== "all") params.set("media", media);
		relativePath = `${relativePath}?${params.toString()}`;
	}

	const request = fetch(resolveGalleryJsonUrl(relativePath))
		.then(async (response) => {
			if (!response.ok) {
				throw new Error(`Falha ao carregar a página ${page} do álbum (${response.status})`);
			}
			const data = (await response.json()) as GalleryPageResponse;
			pageCache.set(cacheKey, data);
			return data;
		})
		.finally(() => {
			pageInFlight.delete(cacheKey);
		});

	pageInFlight.set(cacheKey, request);
	return request;
}

export async function fetchPhotoAtIndex(
	album: AlbumId,
	index: number,
	pageSize: number,
	scope: GalleryScope = "all",
	source: GallerySource = "all",
	media: MediaFilter = "all",
): Promise<GalleryPhoto | null> {
	if (index < 0 || pageSize <= 0) {
		return null;
	}

	const page = Math.floor(index / pageSize) + 1;
	const pageData = await fetchAlbumPage(album, page, scope, source, media);
	return pageData.items.find((item) => item.index === index) ?? null;
}

export function prefetchImage(relativeUrl: string): void {
	const resolved = resolveMediaUrl(relativeUrl);
	if (prefetchedUrls.has(resolved)) {
		return;
	}

	prefetchedUrls.add(resolved);
	const img = new Image();
	img.decoding = "async";
	img.src = resolved;
}

export function downloadPhoto(photo: GalleryPhoto): void {
	const targetUrl = resolveMediaUrl(photo.downloadUrl ?? photo.url);
	const isCrossOrigin =
		/^https?:\/\//i.test(targetUrl) &&
		new URL(targetUrl, window.location.href).origin !== window.location.origin;

	if (!isCrossOrigin) {
		const link = document.createElement("a");
		link.href = targetUrl;
		link.download = photo.filename;
		link.rel = "noopener noreferrer";
		document.body.appendChild(link);
		link.click();
		document.body.removeChild(link);
		return;
	}

	fetch(targetUrl)
		.then(async (response) => {
			if (!response.ok) {
				throw new Error(`HTTP ${response.status}`);
			}
			const blob = await response.blob();
			const blobUrl = URL.createObjectURL(blob);
			const link = document.createElement("a");
			link.href = blobUrl;
			link.download = photo.filename;
			document.body.appendChild(link);
			link.click();
			document.body.removeChild(link);
			window.setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
		})
		.catch(() => {
			window.open(targetUrl, "_blank", "noopener,noreferrer");
		});
}
