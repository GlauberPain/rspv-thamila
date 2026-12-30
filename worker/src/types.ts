export interface WorkerEnv {
	BUCKET: R2Bucket;
	AI: Ai;
	GOOGLE_CLIENT_ID?: string;
	ADMIN_EMAILS?: string;
	ADMIN_PASSWORD?: string;
	PARTY_START_ISO?: string;
	PARTY_END_ISO?: string;
	CV_THRESHOLD?: string;
	ALLOWED_ORIGINS?: string;
	R2_PUBLIC_URL?: string;
}

export type AlbumId = "festa" | "colacao";
export type MediaType = "image" | "video";
export type GallerySource = "all" | "official" | "guest";
export type MediaFilter = "all" | "image" | "video";

export interface GalleryPhotoItem {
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

export interface GuestMediaRecord {
	id: string;
	album: AlbumId;
	mediaType: MediaType;
	filename: string;
	originalFilename: string;
	url: string;
	thumbUrl?: string;
	displayUrl?: string;
	downloadUrl?: string;
	mimeType: string;
	sizeBytes: number;
	uploadedAt: string;
	approvedAt: string;
	capturedAtIso: string | null;
	withinPartyHours: boolean;
	cvConfidence: number;
	qualityScore: number;
	sceneSummary: string;
}

export interface PendingRecord {
	id: string;
	album: AlbumId;
	mediaType: MediaType;
	originalFilename: string;
	pendingKey: string;
	pendingThumbKey?: string;
	pendingDisplayKey?: string;
	ext: string;
	mimeType: string;
	sizeBytes: number;
	uploadedAt: string;
	capturedAtIso: string | null;
	withinPartyHours: boolean;
	cvConfidence: number;
	cvThreshold: number;
	qualityScore: number;
	sceneSummary: string;
	reasons: string[];
}

export interface OfficialGalleryManifest {
	generatedAt: string;
	albums: Record<
		AlbumId,
		{
			official: Array<Omit<GalleryPhotoItem, "id" | "index">>;
			highlights: string[];
		}
	>;
}

export interface DynamicHighlightsManifest {
	updatedAt: string;
	albums: Record<AlbumId, Array<Omit<GalleryPhotoItem, "id" | "index">>>;
	stats: Record<AlbumId, { official: number; guest: number; total: number }>;
}

export interface AdminUser {
	email: string;
	name: string;
	picture: string;
}
