import type {
	AdminUser,
	AlbumId,
	ApiHealth,
	PendingSubmission,
	UploadResult,
} from "../types/gallery";

export const ADMIN_TOKEN_STORAGE_KEY = "admin_google_id_token";

export function getSavedAdminToken(): string {
	return sessionStorage.getItem(ADMIN_TOKEN_STORAGE_KEY) ?? "";
}

export function saveAdminToken(token: string): void {
	sessionStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, token);
}

export function clearSavedAdminToken(): void {
	sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
}

function getApiBase(): string {
	const configured = (import.meta.env.VITE_API_BASE_URL ?? "").trim();
	return configured.replace(/\/+$/, "");
}

function apiUrl(path: string): string {
	const base = getApiBase();
	return `${base}${path}`;
}

export function extractVideoPreviewFrame(file: File): Promise<Blob | null> {
	return new Promise((resolve) => {
		const objectUrl = URL.createObjectURL(file);
		const video = document.createElement("video");
		video.muted = true;
		video.playsInline = true;
		video.preload = "metadata";

		let settled = false;
		const cleanup = (result: Blob | null) => {
			if (settled) return;
			settled = true;
			window.clearTimeout(timeoutId);
			video.removeAttribute("src");
			video.load();
			URL.revokeObjectURL(objectUrl);
			resolve(result);
		};

		const timeoutId = window.setTimeout(() => cleanup(null), 8000);

		video.addEventListener("error", () => cleanup(null), { once: true });

		video.addEventListener(
			"loadeddata",
			() => {
				const targetTime =
					Number.isFinite(video.duration) && video.duration > 0
						? Math.min(1.5, video.duration * 0.25)
						: 0;
				if (targetTime <= 0.05) {
					captureFrame();
				} else {
					video.currentTime = targetTime;
				}
			},
			{ once: true },
		);

		video.addEventListener("seeked", () => captureFrame(), { once: true });

		function captureFrame() {
			try {
				const width = video.videoWidth || 0;
				const height = video.videoHeight || 0;
				if (width === 0 || height === 0) {
					cleanup(null);
					return;
				}

				const scale = Math.min(1, 640 / Math.max(width, height));
				const canvas = document.createElement("canvas");
				canvas.width = Math.max(1, Math.round(width * scale));
				canvas.height = Math.max(1, Math.round(height * scale));
				const ctx = canvas.getContext("2d");
				if (!ctx) {
					cleanup(null);
					return;
				}
				ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
				canvas.toBlob((blob) => cleanup(blob), "image/jpeg", 0.85);
			} catch {
				cleanup(null);
			}
		}

		video.src = objectUrl;
	});
}

function canvasResizeToBlob(
	img: HTMLImageElement,
	maxSide: number,
	mimeType: "image/webp" | "image/jpeg",
	quality: number,
): Promise<Blob | null> {
	return new Promise((resolve) => {
		const width = img.naturalWidth || img.width;
		const height = img.naturalHeight || img.height;
		if (!width || !height) {
			resolve(null);
			return;
		}
		const scale = Math.min(1, maxSide / Math.max(width, height));
		const canvas = document.createElement("canvas");
		canvas.width = Math.max(1, Math.round(width * scale));
		canvas.height = Math.max(1, Math.round(height * scale));
		const ctx = canvas.getContext("2d");
		if (!ctx) {
			resolve(null);
			return;
		}
		ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
		canvas.toBlob((blob) => resolve(blob), mimeType, quality);
	});
}

async function createImageUploadVariants(file: File): Promise<{
	thumbBlob: Blob | null;
	displayBlob: Blob | null;
	previewBlob: Blob | null;
}> {
	return new Promise((resolve) => {
		const objectUrl = URL.createObjectURL(file);
		const img = new Image();
		img.decoding = "async";

		const done = (result: {
			thumbBlob: Blob | null;
			displayBlob: Blob | null;
			previewBlob: Blob | null;
		}) => {
			URL.revokeObjectURL(objectUrl);
			resolve(result);
		};

		img.onerror = () => done({ thumbBlob: null, displayBlob: null, previewBlob: null });
		img.onload = () => {
			Promise.all([
				canvasResizeToBlob(img, 600, "image/webp", 0.8),
				canvasResizeToBlob(img, 1600, "image/webp", 0.84),
				canvasResizeToBlob(img, 768, "image/jpeg", 0.82),
			])
				.then(([thumbBlob, displayBlob, previewBlob]) =>
					done({ thumbBlob, displayBlob, previewBlob }),
				)
				.catch(() => done({ thumbBlob: null, displayBlob: null, previewBlob: null }));
		};
		img.src = objectUrl;
	});
}

export async function uploadGuestMedia(
	album: AlbumId,
	file: File,
): Promise<UploadResult> {
	const formData = new FormData();
	formData.append("album", album);
	formData.append("file", file, file.name);

	const isVideo =
		file.type.startsWith("video/") || /\.(mp4|mov|webm|m4v)$/i.test(file.name);
	if (isVideo) {
		const frameBlob = await extractVideoPreviewFrame(file);
		if (frameBlob) {
			formData.append("previewFrame", frameBlob, "preview.jpg");
		}
	} else {
		const { thumbBlob, displayBlob, previewBlob } =
			await createImageUploadVariants(file);
		if (thumbBlob) formData.append("thumbFile", thumbBlob, "thumb.webp");
		if (displayBlob) formData.append("displayFile", displayBlob, "display.webp");
		if (previewBlob) formData.append("previewFrame", previewBlob, "preview.jpg");
	}

	const response = await fetch(apiUrl("/api/uploads"), {
		method: "POST",
		body: formData,
	});

	const data = (await response.json().catch(() => null)) as
		| (UploadResult & { error?: string })
		| null;

	if (!response.ok || !data || data.error) {
		throw new Error(data?.error || `Falha no envio (${response.status})`);
	}

	return data;
}

export async function fetchApiHealth(): Promise<ApiHealth> {
	const response = await fetch(apiUrl("/api/health"));
	if (!response.ok) {
		throw new Error("Servidor de uploads indisponível.");
	}
	return (await response.json()) as ApiHealth;
}

export async function loginAdminWithPassword(
	password: string,
): Promise<{ token: string; admin: AdminUser }> {
	const response = await fetch(apiUrl("/api/admin/login"), {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ password }),
	});
	const data = (await response.json().catch(() => null)) as
		| { token?: string; admin?: AdminUser; error?: string }
		| null;
	if (!response.ok || !data?.token || !data?.admin) {
		throw new Error(data?.error || `Falha no login (${response.status})`);
	}
	return { token: data.token, admin: data.admin };
}

export async function fetchAdminProfile(idToken: string): Promise<AdminUser> {
	const response = await fetch(apiUrl("/api/admin/me"), {
		headers: { Authorization: `Bearer ${idToken}` },
	});
	const data = (await response.json().catch(() => null)) as
		| { admin?: AdminUser; error?: string }
		| null;
	if (!response.ok || !data?.admin) {
		throw new Error(data?.error || `Erro de autenticação (${response.status})`);
	}
	return data.admin;
}

export async function fetchPendingSubmissions(
	idToken: string,
): Promise<PendingSubmission[]> {
	const response = await fetch(apiUrl("/api/admin/pending"), {
		headers: { Authorization: `Bearer ${idToken}` },
	});
	const data = (await response.json().catch(() => null)) as
		| { items?: PendingSubmission[]; error?: string }
		| null;
	if (!response.ok || !data?.items) {
		throw new Error(data?.error || `Falha ao listar pendentes (${response.status})`);
	}
	return data.items;
}

export async function fetchPendingMediaBlobUrl(
	idToken: string,
	id: string,
): Promise<string> {
	const response = await fetch(
		apiUrl(`/api/admin/pending/${encodeURIComponent(id)}/media`),
		{
			headers: { Authorization: `Bearer ${idToken}` },
		},
	);
	if (!response.ok) {
		throw new Error(`Falha ao carregar mídia (${response.status})`);
	}
	const blob = await response.blob();
	return URL.createObjectURL(blob);
}

export async function approvePendingSubmission(
	idToken: string,
	id: string,
): Promise<void> {
	const response = await fetch(
		apiUrl(`/api/admin/pending/${encodeURIComponent(id)}/approve`),
		{
			method: "POST",
			headers: { Authorization: `Bearer ${idToken}` },
		},
	);
	if (!response.ok) {
		const data = (await response.json().catch(() => null)) as { error?: string } | null;
		throw new Error(data?.error || `Falha ao aprovar (${response.status})`);
	}
}

export async function rejectPendingSubmission(
	idToken: string,
	id: string,
): Promise<void> {
	const response = await fetch(apiUrl(`/api/admin/pending/${encodeURIComponent(id)}`), {
		method: "DELETE",
		headers: { Authorization: `Bearer ${idToken}` },
	});
	if (!response.ok) {
		const data = (await response.json().catch(() => null)) as { error?: string } | null;
		throw new Error(data?.error || `Falha ao rejeitar (${response.status})`);
	}
}

export async function triggerRefreshHighlights(idToken: string): Promise<{
	updatedAt: string;
	albums: Record<string, { official: number; guest: number; total: number }>;
}> {
	const response = await fetch(apiUrl("/api/admin/refresh-highlights"), {
		method: "POST",
		headers: { Authorization: `Bearer ${idToken}` },
	});
	const data = (await response.json().catch(() => null)) as
		| {
			updatedAt?: string;
			albums?: Record<string, { official: number; guest: number; total: number }>;
			error?: string;
		}
		| null;
	if (!response.ok || !data?.updatedAt || !data.albums) {
		throw new Error(data?.error || `Falha ao atualizar destaques (${response.status})`);
	}
	return { updatedAt: data.updatedAt, albums: data.albums };
}
