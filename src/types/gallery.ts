export type AlbumId = "festa" | "colacao";

export type GalleryViewMode = "carousel" | "cards";

export type GalleryScope = "all" | "highlights";

export type GallerySource = "all" | "official" | "guest";

export type MediaType = "image" | "video";

export type MediaFilter = "all" | "image" | "video";

export interface GalleryPhoto {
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

export interface AlbumMeta {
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

export interface GalleryIndexResponse {
	generatedAt: string;
	pageSize: number;
	albums: Record<AlbumId, AlbumMeta>;
}

export interface GalleryPageResponse {
	album: AlbumId;
	page: number;
	pageSize: number;
	total: number;
	totalPages: number;
	hasNext: boolean;
	hasPrev: boolean;
	items: GalleryPhoto[];
}

export interface UploadResult {
	status: "approved" | "pending";
	id?: string;
	album: AlbumId;
	mediaType: MediaType;
	filename?: string;
	originalFilename: string;
	publicUrl?: string;
	capturedAtIso: string | null;
	withinPartyHours: boolean;
	cvConfidence: number;
	cvThreshold: number;
	top5Similarity: number;
	semanticMargin: number;
	reasons: string[];
	message: string;
}

export interface PendingSubmission {
	id: string;
	album: AlbumId;
	mediaType: MediaType;
	originalFilename: string;
	mimeType: string;
	sizeBytes: number;
	uploadedAt: string;
	capturedAtIso: string | null;
	withinPartyHours: boolean;
	cvConfidence: number;
	cvThreshold: number;
	top5Similarity: number;
	semanticMargin: number;
	reasons: string[];
}

export interface AdminUser {
	email: string;
	name: string;
	picture: string;
}

export interface ApiHealth {
	ok: boolean;
	signatureReady: boolean;
	cvThreshold: number;
	partyStartIso: string;
	partyEndIso: string;
	googleAuthConfigured: boolean;
	passwordAuthConfigured: boolean;
	r2Configured?: boolean;
}
