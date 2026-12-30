import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

export const GALLERY_PAGE_SIZE = 12;

type AlbumId = "festa" | "colacao";
type GalleryScope = "all" | "highlights";
type GallerySource = "all" | "official" | "guest";
type MediaType = "image" | "video";
type MediaFilter = "all" | "image" | "video";

interface AlbumConfig {
	id: AlbumId;
	label: string;
	officialDirs: readonly string[];
	guestPhotoDirs: readonly string[];
	guestVideoDirs: readonly string[];
}

interface GalleryPhoto {
	id: string;
	index: number;
	filename: string;
	url: string;
	thumbUrl?: string;
	displayUrl?: string;
	downloadUrl?: string;
	album: AlbumId;
	source: "official" | "guest";
	mediaType: MediaType;
}

export interface GalleryPluginOptions {
	useExternalMedia?: boolean;
	copyNonMediaPublicFiles?: boolean;
}

interface AlbumMeta {
	id: AlbumId;
	label: string;
	total: number;
	officialTotal: number;
	guestTotal: number;
	guestPhotosTotal: number;
	guestVideosTotal: number;
	pageSize: number;
	totalPages: number;
	highlightsTotal: number;
	highlightsTotalPages: number;
}

interface GalleryIndexResponse {
	generatedAt: string;
	pageSize: number;
	albums: Record<AlbumId, AlbumMeta>;
}

interface GalleryPageResponse {
	album: AlbumId;
	page: number;
	pageSize: number;
	total: number;
	totalPages: number;
	hasNext: boolean;
	hasPrev: boolean;
	items: GalleryPhoto[];
}

interface HighlightsManifest {
	generatedAt?: string;
	method?: string;
	albums?: Partial<Record<AlbumId, { highlights?: string[] }>>;
}

const ALBUMS: readonly AlbumConfig[] = [
	{
		id: "festa",
		label: "Festa",
		officialDirs: ["img/festa"],
		guestPhotoDirs: ["img/festa-convidados"],
		guestVideoDirs: ["video/festa-convidados"],
	},
	{
		id: "colacao",
		label: "Colação",
		officialDirs: ["img/colacao", "img/colação"],
		guestPhotoDirs: ["img/colacao-convidados", "img/colação-convidados"],
		guestVideoDirs: ["video/colacao-convidados", "video/colação-convidados"],
	},
];

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|avif|gif)$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|webm|m4v)$/i;
const collator = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });

function encodeRelativeDir(dir: string): string {
	return dir
		.split("/")
		.filter(Boolean)
		.map((segment) => encodeURIComponent(segment))
		.join("/");
}

function scanDirs(
	publicDir: string,
	dirs: readonly string[],
	extRe: RegExp,
	albumId: AlbumId,
	source: "official" | "guest",
	mediaType: MediaType,
): Omit<GalleryPhoto, "id" | "index">[] {
	const entries: Array<{ filename: string; dir: string }> = [];
	const seen = new Set<string>();

	for (const relDir of dirs) {
		const absDir = path.join(publicDir, ...relDir.split("/"));
		if (!fs.existsSync(absDir)) {
			continue;
		}

		let dirents: fs.Dirent[];
		try {
			dirents = fs.readdirSync(absDir, { withFileTypes: true });
		} catch {
			continue;
		}

		for (const entry of dirents) {
			if (!entry.isFile()) continue;
			if (!extRe.test(entry.name)) continue;
			const dedupeKey = `${relDir}/${entry.name}`;
			if (seen.has(dedupeKey)) continue;
			seen.add(dedupeKey);
			entries.push({ filename: entry.name, dir: relDir });
		}
	}

	entries.sort((a, b) => collator.compare(a.filename, b.filename));

	return entries.map((entry) => {
		const encodedDir = encodeRelativeDir(entry.dir);
		const originalUrl = `${encodedDir}/${encodeURIComponent(entry.filename)}`;

		if (mediaType === "image") {
			const folderAfterImg = entry.dir.replace(/^img\//, "");
			const encodedFolder = encodeRelativeDir(folderAfterImg);
			const stem = path.basename(entry.filename, path.extname(entry.filename));
			const encodedWebp = `${encodeURIComponent(stem)}.webp`;

			return {
				filename: entry.filename,
				url: originalUrl,
				thumbUrl: `thumb/${encodedFolder}/${encodedWebp}`,
				displayUrl: `display/${encodedFolder}/${encodedWebp}`,
				downloadUrl: originalUrl,
				album: albumId,
				source,
				mediaType,
			};
		}

		return {
			filename: entry.filename,
			url: originalUrl,
			album: albumId,
			source,
			mediaType,
		};
	});
}

function scanAlbumRaw(publicDir: string, config: AlbumConfig) {
	const official = scanDirs(
		publicDir,
		config.officialDirs,
		IMAGE_EXT_RE,
		config.id,
		"official",
		"image",
	);
	const guestPhotos = scanDirs(
		publicDir,
		config.guestPhotoDirs,
		IMAGE_EXT_RE,
		config.id,
		"guest",
		"image",
	);
	const guestVideos = scanDirs(
		publicDir,
		config.guestVideoDirs,
		VIDEO_EXT_RE,
		config.id,
		"guest",
		"video",
	);

	return {
		official,
		guestPhotos,
		guestVideos,
		all: [...official, ...guestPhotos, ...guestVideos],
	};
}

function indexPhotos(
	items: Omit<GalleryPhoto, "id" | "index">[],
	prefix: string,
): GalleryPhoto[] {
	return items.map((item, index) => ({
		...item,
		id: `${prefix}-${index}`,
		index,
	}));
}

function readHighlightsManifest(publicDir: string): HighlightsManifest | null {
	const manifestPath = path.resolve(publicDir, "..", "gallery-highlights.json");
	if (!fs.existsSync(manifestPath)) {
		return null;
	}

	try {
		const raw = fs.readFileSync(manifestPath, "utf8");
		return JSON.parse(raw) as HighlightsManifest;
	} catch {
		return null;
	}
}

function scanHighlights(
	publicDir: string,
	config: AlbumConfig,
	officialItems?: Omit<GalleryPhoto, "id" | "index">[],
): GalleryPhoto[] {
	const basePhotos = officialItems ?? scanAlbumRaw(publicDir, config).official;
	if (basePhotos.length === 0) {
		return [];
	}

	const manifest = readHighlightsManifest(publicDir);
	const curatedNames = manifest?.albums?.[config.id]?.highlights;
	if (!curatedNames || curatedNames.length === 0) {
		return indexPhotos(basePhotos, `${config.id}-hl`);
	}

	const byFilename = new Map<string, Omit<GalleryPhoto, "id" | "index">>();
	for (const photo of basePhotos) {
		byFilename.set(photo.filename, photo);
	}

	const selected: Omit<GalleryPhoto, "id" | "index">[] = [];
	for (const filename of curatedNames) {
		const found = byFilename.get(filename);
		if (!found) continue;
		selected.push(found);
	}

	return selected.length > 0
		? indexPhotos(selected, `${config.id}-hl`)
		: indexPhotos(basePhotos, `${config.id}-hl`);
}

function filterPhotos(
	items: Omit<GalleryPhoto, "id" | "index">[],
	source: GallerySource,
	media: MediaFilter,
): Omit<GalleryPhoto, "id" | "index">[] {
	return items.filter((item) => {
		if (source !== "all" && item.source !== source) return false;
		if (media !== "all" && item.mediaType !== media) return false;
		return true;
	});
}

function buildIndex(publicDir: string): GalleryIndexResponse {
	const albums = {} as Record<AlbumId, AlbumMeta>;

	for (const config of ALBUMS) {
		const raw = scanAlbumRaw(publicDir, config);
		const highlights = scanHighlights(publicDir, config, raw.official);
		const officialTotal = raw.official.length;
		const guestPhotosTotal = raw.guestPhotos.length;
		const guestVideosTotal = raw.guestVideos.length;
		const guestTotal = guestPhotosTotal + guestVideosTotal;
		const total = officialTotal + guestTotal;
		const highlightsTotal = highlights.length;

		albums[config.id] = {
			id: config.id,
			label: config.label,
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

function stripVariantUrls(
	items: Omit<GalleryPhoto, "id" | "index">[],
	useExternalMedia: boolean,
): Omit<GalleryPhoto, "id" | "index">[] {
	if (useExternalMedia) return items;
	return items.map((item) => {
		const copy = { ...item };
		delete copy.thumbUrl;
		delete copy.displayUrl;
		delete copy.downloadUrl;
		return copy;
	});
}

function buildPage(
	publicDir: string,
	albumId: AlbumId,
	pageNum: number,
	scope: GalleryScope = "all",
	source: GallerySource = "all",
	media: MediaFilter = "all",
	useExternalMedia = false,
): GalleryPageResponse | null {
	const config = ALBUMS.find((album) => album.id === albumId);
	if (!config) return null;

	let photos: GalleryPhoto[];
	if (scope === "highlights") {
		const hl = scanHighlights(publicDir, config);
		photos = useExternalMedia
			? hl
			: hl.map((item) => {
				const copy = { ...item };
				delete copy.thumbUrl;
				delete copy.displayUrl;
				delete copy.downloadUrl;
				return copy;
			});
	} else {
		const raw = scanAlbumRaw(publicDir, config);
		const filtered = stripVariantUrls(filterPhotos(raw.all, source, media), useExternalMedia);
		const prefix = `${albumId}-${source}-${media}`;
		photos = indexPhotos(filtered, prefix);
	}

	const total = photos.length;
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
	const end = start + GALLERY_PAGE_SIZE;

	return {
		album: albumId,
		page: pageNum,
		pageSize: GALLERY_PAGE_SIZE,
		total,
		totalPages,
		hasNext: pageNum < totalPages,
		hasPrev: pageNum > 1,
		items: photos.slice(start, end),
	};
}

function isAlbumId(value: string): value is AlbumId {
	return value === "festa" || value === "colacao";
}

function parseSource(value: string | null): GallerySource {
	if (value === "official" || value === "guest") return value;
	return "all";
}

function parseMedia(value: string | null): MediaFilter {
	if (value === "image" || value === "video") return value;
	return "all";
}

export function galleryManifestPlugin(options: GalleryPluginOptions = {}): Plugin {
	const useExternalMedia = Boolean(options.useExternalMedia);
	const copyNonMediaPublicFiles = Boolean(options.copyNonMediaPublicFiles);
	let publicDir = path.resolve(process.cwd(), "public");
	let outDir = path.resolve(process.cwd(), "dist");

	return {
		name: "vite-plugin-gallery-manifest",
		configResolved(config) {
			publicDir = config.publicDir;
			outDir = path.resolve(config.root, config.build.outDir);
		},
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				const rawUrl = req.url ?? "";
				const urlObj = new URL(rawUrl, "http://localhost");
				const pathname = urlObj.pathname;

				if (
					/\/img\/.+\.(jpe?g|png|webp|avif|gif)$/i.test(pathname) ||
					/\/video\/.+\.(mp4|mov|webm|m4v)$/i.test(pathname)
				) {
					const immutableHeader = "public, max-age=31536000, immutable";
					const originalSetHeader = res.setHeader.bind(res);
					res.setHeader = (name: string, value: number | string | readonly string[]) => {
						if (name.toLowerCase() === "cache-control") {
							return originalSetHeader(name, immutableHeader);
						}
						return originalSetHeader(name, value);
					};
					originalSetHeader("Cache-Control", immutableHeader);
					next();
					return;
				}

				if (pathname.endsWith("/gallery/index.json")) {
					const payload = buildIndex(publicDir);
					res.statusCode = 200;
					res.setHeader("Content-Type", "application/json; charset=utf-8");
					res.setHeader("Cache-Control", "no-cache");
					res.end(JSON.stringify(payload));
					return;
				}

				const highlightsMatch = pathname.match(/\/gallery\/([^/]+)\/highlights\/page-(\d+)\.json$/);
				if (highlightsMatch) {
					const albumRaw = decodeURIComponent(highlightsMatch[1]);
					const pageNum = Number.parseInt(highlightsMatch[2], 10);

					if (!isAlbumId(albumRaw) || !Number.isFinite(pageNum) || pageNum < 1) {
						res.statusCode = 404;
						res.setHeader("Content-Type", "application/json; charset=utf-8");
						res.end(JSON.stringify({ error: "Album or page not found" }));
						return;
					}

					const payload = buildPage(
						publicDir,
						albumRaw,
						pageNum,
						"highlights",
						"all",
						"all",
						useExternalMedia,
					);
					if (!payload) {
						res.statusCode = 404;
						res.setHeader("Content-Type", "application/json; charset=utf-8");
						res.end(JSON.stringify({ error: "Page out of range" }));
						return;
					}

					res.statusCode = 200;
					res.setHeader("Content-Type", "application/json; charset=utf-8");
					res.setHeader("Cache-Control", "no-cache");
					res.end(JSON.stringify(payload));
					return;
				}

				const pageMatch = pathname.match(/\/gallery\/([^/]+)\/page-(\d+)\.json$/);
				if (pageMatch) {
					const albumRaw = decodeURIComponent(pageMatch[1]);
					const pageNum = Number.parseInt(pageMatch[2], 10);
					const source = parseSource(urlObj.searchParams.get("source"));
					const media = parseMedia(urlObj.searchParams.get("media"));

					if (!isAlbumId(albumRaw) || !Number.isFinite(pageNum) || pageNum < 1) {
						res.statusCode = 404;
						res.setHeader("Content-Type", "application/json; charset=utf-8");
						res.end(JSON.stringify({ error: "Album or page not found" }));
						return;
					}

					const payload = buildPage(
						publicDir,
						albumRaw,
						pageNum,
						"all",
						source,
						media,
						useExternalMedia,
					);
					if (!payload) {
						res.statusCode = 404;
						res.setHeader("Content-Type", "application/json; charset=utf-8");
						res.end(JSON.stringify({ error: "Page out of range" }));
						return;
					}

					res.statusCode = 200;
					res.setHeader("Content-Type", "application/json; charset=utf-8");
					res.setHeader("Cache-Control", "no-cache");
					res.end(JSON.stringify(payload));
					return;
				}

				next();
			});
		},
		generateBundle() {
			const indexPayload = buildIndex(publicDir);
			this.emitFile({
				type: "asset",
				fileName: "gallery/index.json",
				source: JSON.stringify(indexPayload),
			});

			for (const config of ALBUMS) {
				const meta = indexPayload.albums[config.id];
				const pagesToEmit = meta.totalPages === 0 ? 1 : meta.totalPages;
				for (let pageNum = 1; pageNum <= pagesToEmit; pageNum += 1) {
					const pagePayload = buildPage(
						publicDir,
						config.id,
						pageNum,
						"all",
						"all",
						"all",
						useExternalMedia,
					);
					if (!pagePayload) continue;
					this.emitFile({
						type: "asset",
						fileName: `gallery/${config.id}/page-${pageNum}.json`,
						source: JSON.stringify(pagePayload),
					});
				}

				const hlPagesToEmit =
					meta.highlightsTotalPages === 0 ? 1 : meta.highlightsTotalPages;
				for (let pageNum = 1; pageNum <= hlPagesToEmit; pageNum += 1) {
					const hlPayload = buildPage(
						publicDir,
						config.id,
						pageNum,
						"highlights",
						"all",
						"all",
						useExternalMedia,
					);
					if (!hlPayload) continue;
					this.emitFile({
						type: "asset",
						fileName: `gallery/${config.id}/highlights/page-${pageNum}.json`,
						source: JSON.stringify(hlPayload),
					});
				}
			}
		},
		closeBundle() {
			if (!copyNonMediaPublicFiles) return;
			if (!fs.existsSync(publicDir)) return;

			fs.mkdirSync(outDir, { recursive: true });
			for (const entry of fs.readdirSync(publicDir, { withFileTypes: true })) {
				// Copia apenas arquivos leves da raiz (Buffalo.otf, CNAME, favicons, etc.),
				// pulando public/img e public/video que ficam hospedados no Cloudflare R2.
				if (!entry.isFile()) continue;
				const src = path.join(publicDir, entry.name);
				const dst = path.join(outDir, entry.name);
				fs.copyFileSync(src, dst);
			}
		},
	};
}
