import {
	hasGoogleAuth,
	hasPasswordAuth,
	loginWithAdminPassword,
	verifyAdminRequest,
} from "./auth.ts";
import { verifyMediaWithWorkersAI } from "./cvVerifier.ts";
import {
	buildGalleryIndex,
	buildGalleryPage,
	getGuestRecords,
	getPendingRecords,
	refreshDynamicHighlights,
	saveGuestRecords,
	savePendingRecords,
} from "./galleryStore.ts";
import { checkPartyTimeWindow, extractCapturedAt } from "./mediaMeta.ts";
import type {
	AlbumId,
	GallerySource,
	GuestMediaRecord,
	MediaFilter,
	MediaType,
	PendingRecord,
	WorkerEnv,
} from "./types.ts";

const IMAGE_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp", ".avif"]);
const VIDEO_EXTS = new Set([".mp4", ".mov", ".webm", ".m4v"]);
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024; // Workers request body limit on free tier
const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";

function getCorsHeaders(request: Request, env: WorkerEnv): Record<string, string> {
	const origin = request.headers.get("origin") ?? "";
	const allowed = (env.ALLOWED_ORIGINS ?? "")
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);

	const allowOrigin =
		origin && (allowed.includes(origin) || origin.startsWith("http://localhost:"))
			? origin
			: "*";

	return {
		"Access-Control-Allow-Origin": allowOrigin,
		"Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
		"Access-Control-Allow-Headers": "Content-Type, Authorization",
		"Access-Control-Max-Age": "86400",
	};
}

function jsonResponse(
	data: unknown,
	status: number,
	cors: Record<string, string>,
	cacheControl = "no-store",
): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control": cacheControl,
			...cors,
		},
	});
}

function getExt(filename: string): string {
	const idx = filename.lastIndexOf(".");
	return idx === -1 ? "" : filename.slice(idx).toLowerCase();
}

function sanitizeStem(filename: string): string {
	const idx = filename.lastIndexOf(".");
	const stem = idx === -1 ? filename : filename.slice(0, idx);
	return stem.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60) || "arquivo";
}

function classifyFile(file: File): { mediaType: MediaType; ext: string; maxBytes: number } | null {
	const ext = getExt(file.name);
	if (IMAGE_EXTS.has(ext) || (file.type.startsWith("image/") && !file.type.includes("svg"))) {
		return {
			mediaType: "image",
			ext: IMAGE_EXTS.has(ext) ? ext : ".jpg",
			maxBytes: MAX_IMAGE_BYTES,
		};
	}
	if (VIDEO_EXTS.has(ext) || file.type.startsWith("video/")) {
		return {
			mediaType: "video",
			ext: VIDEO_EXTS.has(ext) ? ext : ".mp4",
			maxBytes: MAX_VIDEO_BYTES,
		};
	}
	return null;
}

function encodeKeyPath(key: string): string {
	return key
		.split("/")
		.filter(Boolean)
		.map((seg) => encodeURIComponent(seg))
		.join("/");
}

function buildPublicKeys(album: AlbumId, mediaType: MediaType, storedName: string) {
	if (mediaType === "video") {
		return {
			originalKey: `video/${album}-convidados/${storedName}`,
			thumbKey: undefined,
			displayKey: undefined,
		};
	}
	const stem = sanitizeStem(storedName);
	return {
		originalKey: `img/${album}-convidados/${storedName}`,
		thumbKey: `thumb/${album}-convidados/${stem}.webp`,
		displayKey: `display/${album}-convidados/${stem}.webp`,
	};
}

async function copyR2Object(
	bucket: R2Bucket,
	srcKey: string,
	destKey: string,
	fallbackContentType: string,
): Promise<void> {
	const obj = await bucket.get(srcKey);
	if (!obj) return;
	await bucket.put(destKey, obj.body, {
		httpMetadata: {
			contentType: obj.httpMetadata?.contentType ?? fallbackContentType,
			cacheControl: IMMUTABLE_CACHE,
		},
	});
}

async function handleUpload(
	request: Request,
	env: WorkerEnv,
	ctx: ExecutionContext,
	cors: Record<string, string>,
): Promise<Response> {
	const formData = await request.formData();
	const albumRaw = String(formData.get("album") ?? "festa");
	const album: AlbumId = albumRaw === "colacao" ? "colacao" : "festa";

	const file = formData.get("file");
	if (!(file instanceof File) || file.size === 0) {
		return jsonResponse({ error: "Nenhum arquivo enviado." }, 400, cors);
	}

	const classified = classifyFile(file);
	if (!classified) {
		return jsonResponse({ error: "Formato não suportado." }, 400, cors);
	}

	if (file.size > classified.maxBytes) {
		return jsonResponse({ error: "Arquivo excede o limite de tamanho." }, 413, cors);
	}

	const fileBytes = new Uint8Array(await file.arrayBuffer());
	const thumbEntry = formData.get("thumbFile");
	const displayEntry = formData.get("displayFile");
	const previewEntry = formData.get("previewFrame");

	const thumbBytes =
		thumbEntry instanceof File && thumbEntry.size > 0
			? new Uint8Array(await thumbEntry.arrayBuffer())
			: null;
	const displayBytes =
		displayEntry instanceof File && displayEntry.size > 0
			? new Uint8Array(await displayEntry.arrayBuffer())
			: null;
	const previewBytes =
		previewEntry instanceof File && previewEntry.size > 0
			? new Uint8Array(await previewEntry.arrayBuffer())
			: classified.mediaType === "image" && fileBytes.length <= 4 * 1024 * 1024
				? fileBytes
				: null;

	const partyStart = env.PARTY_START_ISO || "2026-11-20T18:00:00-03:00";
	const partyEnd = env.PARTY_END_ISO || "2026-11-21T07:00:00-03:00";
	const cvThreshold = Number.parseInt(env.CV_THRESHOLD ?? "80", 10) || 80;

	// 1. Check capture timestamp
	const capturedAt = extractCapturedAt(fileBytes, classified.mediaType);
	const { withinPartyHours, capturedAtIso } = checkPartyTimeWindow(
		capturedAt,
		partyStart,
		partyEnd,
	);

	// 2. Verify visual belonging using Cloudflare Workers AI vision
	const cv = previewBytes
		? await verifyMediaWithWorkersAI(
			env,
			previewBytes,
			previewEntry instanceof File ? previewEntry.type || "image/jpeg" : file.type || "image/jpeg",
			cvThreshold,
		)
		: {
			confidence: 0,
			threshold: cvThreshold,
			passed: false,
			qualityScore: 0,
			sceneSummary: "",
			reason: "Não foi possível extrair um quadro para análise visual.",
		};

	const reasons: string[] = [];
	if (!capturedAtIso) {
		reasons.push("Metadado de data/hora de captura ausente.");
	} else if (!withinPartyHours) {
		reasons.push("Data/hora de captura fora do horário da festa.");
	}
	if (cv.confidence < cvThreshold) {
		reasons.push(
			`Confiança visual (${cv.confidence}%) abaixo de ${cvThreshold}%.${cv.reason ? ` (${cv.reason})` : ""}`,
		);
	}

	const shouldAutoApprove = withinPartyHours && cv.passed;
	const stem = sanitizeStem(file.name);
	const id = crypto.randomUUID();
	const storedName = `${stem}_${Date.now()}_${id.slice(0, 8)}${classified.ext}`;
	const mimeType =
		file.type || (classified.mediaType === "video" ? "video/mp4" : "image/jpeg");

	console.log(
		JSON.stringify({
			message: "guest_upload_evaluated",
			album,
			mediaType: classified.mediaType,
			withinPartyHours,
			cvConfidence: cv.confidence,
			qualityScore: cv.qualityScore,
			approved: shouldAutoApprove,
		}),
	);

	if (shouldAutoApprove) {
		const { originalKey, thumbKey, displayKey } = buildPublicKeys(
			album,
			classified.mediaType,
			storedName,
		);

		const puts: Promise<unknown>[] = [
			env.BUCKET.put(originalKey, fileBytes, {
				httpMetadata: { contentType: mimeType, cacheControl: IMMUTABLE_CACHE },
			}),
		];
		if (thumbKey && thumbBytes) {
			puts.push(
				env.BUCKET.put(thumbKey, thumbBytes, {
					httpMetadata: { contentType: "image/webp", cacheControl: IMMUTABLE_CACHE },
				}),
			);
		}
		if (displayKey && displayBytes) {
			puts.push(
				env.BUCKET.put(displayKey, displayBytes, {
					httpMetadata: { contentType: "image/webp", cacheControl: IMMUTABLE_CACHE },
				}),
			);
		}
		await Promise.all(puts);

		const guestRecord: GuestMediaRecord = {
			id,
			album,
			mediaType: classified.mediaType,
			filename: storedName,
			originalFilename: file.name,
			url: encodeKeyPath(originalKey),
			...(thumbKey && thumbBytes ? { thumbUrl: encodeKeyPath(thumbKey) } : {}),
			...(displayKey && displayBytes ? { displayUrl: encodeKeyPath(displayKey) } : {}),
			downloadUrl: encodeKeyPath(originalKey),
			mimeType,
			sizeBytes: fileBytes.length,
			uploadedAt: new Date().toISOString(),
			approvedAt: new Date().toISOString(),
			capturedAtIso,
			withinPartyHours,
			cvConfidence: cv.confidence,
			qualityScore: cv.qualityScore,
			sceneSummary: cv.sceneSummary,
		};

		const existingGuests = await getGuestRecords(env.BUCKET);
		existingGuests.unshift(guestRecord);
		await saveGuestRecords(env.BUCKET, existingGuests);

		// Refresh dynamic highlights in background
		ctx.waitUntil(
			refreshDynamicHighlights(env).catch((err) =>
				console.error(JSON.stringify({ message: "highlights_bg_error", error: String(err) })),
			),
		);

		return jsonResponse(
			{
				status: "approved",
				album,
				mediaType: classified.mediaType,
				filename: storedName,
				originalFilename: file.name,
				publicUrl: guestRecord.url,
				capturedAtIso,
				withinPartyHours,
				cvConfidence: cv.confidence,
				cvThreshold,
				top5Similarity: 0,
				semanticMargin: 0,
				reasons: [],
				message: "Publicado!",
			},
			201,
			cors,
		);
	}

	// Save privately to pending/ queue for admin moderation
	const pendingKey = `pending/${id}_${stem}${classified.ext}`;
	const pendingThumbKey = thumbBytes ? `pending/${id}_thumb.webp` : undefined;
	const pendingDisplayKey = displayBytes ? `pending/${id}_display.webp` : undefined;

	const pendingPuts: Promise<unknown>[] = [
		env.BUCKET.put(pendingKey, fileBytes, {
			httpMetadata: { contentType: mimeType, cacheControl: "no-store" },
		}),
	];
	if (pendingThumbKey && thumbBytes) {
		pendingPuts.push(
			env.BUCKET.put(pendingThumbKey, thumbBytes, {
				httpMetadata: { contentType: "image/webp", cacheControl: "no-store" },
			}),
		);
	}
	if (pendingDisplayKey && displayBytes) {
		pendingPuts.push(
			env.BUCKET.put(pendingDisplayKey, displayBytes, {
				httpMetadata: { contentType: "image/webp", cacheControl: "no-store" },
			}),
		);
	}
	await Promise.all(pendingPuts);

	const pendingRecord: PendingRecord = {
		id,
		album,
		mediaType: classified.mediaType,
		originalFilename: file.name,
		pendingKey,
		pendingThumbKey,
		pendingDisplayKey,
		ext: classified.ext,
		mimeType,
		sizeBytes: fileBytes.length,
		uploadedAt: new Date().toISOString(),
		capturedAtIso,
		withinPartyHours,
		cvConfidence: cv.confidence,
		cvThreshold,
		qualityScore: cv.qualityScore,
		sceneSummary: cv.sceneSummary,
		reasons,
	};

	const existingPending = await getPendingRecords(env.BUCKET);
	existingPending.unshift(pendingRecord);
	await savePendingRecords(env.BUCKET, existingPending);

	return jsonResponse(
		{
			status: "pending",
			id,
			album,
			mediaType: classified.mediaType,
			originalFilename: file.name,
			capturedAtIso,
			withinPartyHours,
			cvConfidence: cv.confidence,
			cvThreshold,
			top5Similarity: 0,
			semanticMargin: 0,
			reasons,
			message: "Recebido!",
		},
		202,
		cors,
	);
}

async function handlePendingMedia(
	request: Request,
	env: WorkerEnv,
	id: string,
	cors: Record<string, string>,
): Promise<Response> {
	const records = await getPendingRecords(env.BUCKET);
	const record = records.find((r) => r.id === id);
	if (!record) {
		return jsonResponse({ error: "Item pendente não encontrado." }, 404, cors);
	}

	const rangeHeader = request.headers.get("range");
	if (rangeHeader) {
		const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
		if (match) {
			const start = Number.parseInt(match[1], 10);
			const end = match[2]
				? Math.min(record.sizeBytes - 1, Number.parseInt(match[2], 10))
				: record.sizeBytes - 1;
			if (start <= end && start < record.sizeBytes) {
				const length = end - start + 1;
				const obj = await env.BUCKET.get(record.pendingKey, {
					range: { offset: start, length },
				});
				if (!obj) return jsonResponse({ error: "Arquivo não encontrado." }, 404, cors);
				return new Response(obj.body, {
					status: 206,
					headers: {
						"Content-Type": record.mimeType,
						"Content-Range": `bytes ${start}-${end}/${record.sizeBytes}`,
						"Content-Length": String(length),
						"Accept-Ranges": "bytes",
						"Cache-Control": "no-store",
						...cors,
					},
				});
			}
		}
	}

	const obj = await env.BUCKET.get(record.pendingKey);
	if (!obj) {
		return jsonResponse({ error: "Arquivo não encontrado." }, 404, cors);
	}

	return new Response(obj.body, {
		status: 200,
		headers: {
			"Content-Type": record.mimeType,
			"Content-Length": String(obj.size),
			"Accept-Ranges": "bytes",
			"Cache-Control": "no-store",
			...cors,
		},
	});
}

function parseSource(value: string | null): GallerySource {
	if (value === "official" || value === "guest") return value;
	return "all";
}

function parseMedia(value: string | null): MediaFilter {
	if (value === "image" || value === "video") return value;
	return "all";
}

export default {
	async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
		const cors = getCorsHeaders(request, env);

		if (request.method === "OPTIONS") {
			return new Response(null, { status: 204, headers: cors });
		}

		const url = new URL(request.url);
		const pathname = url.pathname;

		try {
			if (request.method === "GET" && pathname === "/api/health") {
				return jsonResponse(
					{
						ok: true,
						runtime: "cloudflare-worker",
						signatureReady: true,
						cvThreshold: Number.parseInt(env.CV_THRESHOLD ?? "80", 10) || 80,
						partyStartIso: env.PARTY_START_ISO || "2026-11-20T18:00:00-03:00",
						partyEndIso: env.PARTY_END_ISO || "2026-11-21T07:00:00-03:00",
						googleAuthConfigured: hasGoogleAuth(env),
						passwordAuthConfigured: hasPasswordAuth(env),
						r2Configured: true,
					},
					200,
					cors,
				);
			}

			// Public dynamic gallery manifests backed by R2
			if (request.method === "GET" && pathname === "/api/gallery/index.json") {
				const index = await buildGalleryIndex(env.BUCKET);
				return jsonResponse(index, 200, cors, "public, max-age=15");
			}

			const hlMatch = pathname.match(/^\/api\/gallery\/(festa|colacao)\/highlights\/page-(\d+)\.json$/);
			if (request.method === "GET" && hlMatch) {
				const album = hlMatch[1] as AlbumId;
				const pageNum = Number.parseInt(hlMatch[2], 10);
				const page = await buildGalleryPage(env.BUCKET, album, pageNum, "highlights", "all", "all");
				if (!page) return jsonResponse({ error: "Página não encontrada." }, 404, cors);
				return jsonResponse(page, 200, cors, "public, max-age=15");
			}

			const pageMatch = pathname.match(/^\/api\/gallery\/(festa|colacao)\/page-(\d+)\.json$/);
			if (request.method === "GET" && pageMatch) {
				const album = pageMatch[1] as AlbumId;
				const pageNum = Number.parseInt(pageMatch[2], 10);
				const source = parseSource(url.searchParams.get("source"));
				const media = parseMedia(url.searchParams.get("media"));
				const page = await buildGalleryPage(env.BUCKET, album, pageNum, "all", source, media);
				if (!page) return jsonResponse({ error: "Página não encontrada." }, 404, cors);
				return jsonResponse(page, 200, cors, "public, max-age=15");
			}

			// Anonymous guest upload
			if (request.method === "POST" && pathname === "/api/uploads") {
				return await handleUpload(request, env, ctx, cors);
			}

			// Optional password login
			if (request.method === "POST" && pathname === "/api/admin/login") {
				const body = (await request.json().catch(() => ({}))) as { password?: string };
				const session = await loginWithAdminPassword(body.password ?? "", env);
				return jsonResponse(session, 200, cors);
			}

			// Admin protected endpoints
			if (request.method === "GET" && pathname === "/api/admin/me") {
				const admin = await verifyAdminRequest(request, env);
				return jsonResponse({ admin }, 200, cors);
			}

			if (request.method === "GET" && pathname === "/api/admin/pending") {
				await verifyAdminRequest(request, env);
				const records = await getPendingRecords(env.BUCKET);
				const items = records.map(({ pendingKey: _pk, pendingThumbKey: _pt, pendingDisplayKey: _pd, ...rest }) => {
					void _pk;
					void _pt;
					void _pd;
					return rest;
				});
				return jsonResponse({ items }, 200, cors);
			}

			const mediaMatch = pathname.match(/^\/api\/admin\/pending\/([^/]+)\/media$/);
			if (request.method === "GET" && mediaMatch) {
				await verifyAdminRequest(request, env);
				return await handlePendingMedia(request, env, decodeURIComponent(mediaMatch[1]), cors);
			}

			const approveMatch = pathname.match(/^\/api\/admin\/pending\/([^/]+)\/approve$/);
			if (request.method === "POST" && approveMatch) {
				await verifyAdminRequest(request, env);
				const id = decodeURIComponent(approveMatch[1]);
				const pendingList = await getPendingRecords(env.BUCKET);
				const idx = pendingList.findIndex((r) => r.id === id);
				if (idx === -1) {
					return jsonResponse({ error: "Item pendente não encontrado." }, 404, cors);
				}

				const record = pendingList[idx];
				const stem = sanitizeStem(record.originalFilename);
				const storedName = `${stem}_${Date.now()}_${id.slice(0, 8)}${record.ext}`;
				const { originalKey, thumbKey, displayKey } = buildPublicKeys(
					record.album,
					record.mediaType,
					storedName,
				);

				await Promise.all([
					copyR2Object(env.BUCKET, record.pendingKey, originalKey, record.mimeType),
					...(thumbKey && record.pendingThumbKey
						? [copyR2Object(env.BUCKET, record.pendingThumbKey, thumbKey, "image/webp")]
						: []),
					...(displayKey && record.pendingDisplayKey
						? [copyR2Object(env.BUCKET, record.pendingDisplayKey, displayKey, "image/webp")]
						: []),
				]);

				const deleteKeys = [record.pendingKey];
				if (record.pendingThumbKey) deleteKeys.push(record.pendingThumbKey);
				if (record.pendingDisplayKey) deleteKeys.push(record.pendingDisplayKey);
				await env.BUCKET.delete(deleteKeys);

				pendingList.splice(idx, 1);
				await savePendingRecords(env.BUCKET, pendingList);

				const guestRecord: GuestMediaRecord = {
					id: record.id,
					album: record.album,
					mediaType: record.mediaType,
					filename: storedName,
					originalFilename: record.originalFilename,
					url: encodeKeyPath(originalKey),
					...(thumbKey && record.pendingThumbKey ? { thumbUrl: encodeKeyPath(thumbKey) } : {}),
					...(displayKey && record.pendingDisplayKey
						? { displayUrl: encodeKeyPath(displayKey) }
						: {}),
					downloadUrl: encodeKeyPath(originalKey),
					mimeType: record.mimeType,
					sizeBytes: record.sizeBytes,
					uploadedAt: record.uploadedAt,
					approvedAt: new Date().toISOString(),
					capturedAtIso: record.capturedAtIso,
					withinPartyHours: record.withinPartyHours,
					cvConfidence: record.cvConfidence,
					qualityScore: record.qualityScore,
					sceneSummary: record.sceneSummary,
				};

				const guests = await getGuestRecords(env.BUCKET);
				guests.unshift(guestRecord);
				await saveGuestRecords(env.BUCKET, guests);

				ctx.waitUntil(
					refreshDynamicHighlights(env).catch((err) =>
						console.error(JSON.stringify({ message: "highlights_bg_error", error: String(err) })),
					),
				);

				return jsonResponse({ ok: true, approved: guestRecord }, 200, cors);
			}

			const deleteMatch = pathname.match(/^\/api\/admin\/pending\/([^/]+)$/);
			if (request.method === "DELETE" && deleteMatch) {
				await verifyAdminRequest(request, env);
				const id = decodeURIComponent(deleteMatch[1]);
				const pendingList = await getPendingRecords(env.BUCKET);
				const idx = pendingList.findIndex((r) => r.id === id);
				if (idx === -1) {
					return jsonResponse({ error: "Item pendente não encontrado." }, 404, cors);
				}

				const record = pendingList[idx];
				const deleteKeys = [record.pendingKey];
				if (record.pendingThumbKey) deleteKeys.push(record.pendingThumbKey);
				if (record.pendingDisplayKey) deleteKeys.push(record.pendingDisplayKey);
				await env.BUCKET.delete(deleteKeys);

				pendingList.splice(idx, 1);
				await savePendingRecords(env.BUCKET, pendingList);

				return jsonResponse({ ok: true }, 200, cors);
			}

			if (request.method === "POST" && pathname === "/api/admin/refresh-highlights") {
				await verifyAdminRequest(request, env);
				const manifest = await refreshDynamicHighlights(env);
				return jsonResponse({ updatedAt: manifest.updatedAt, albums: manifest.stats }, 200, cors);
			}

			return jsonResponse({ error: "Rota não encontrada." }, 404, cors);
		} catch (err) {
			const status =
				typeof err === "object" && err !== null && "status" in err && typeof err.status === "number"
					? err.status
					: 500;
			const message = err instanceof Error ? err.message : "Erro interno.";
			if (status >= 500) {
				console.error(
					JSON.stringify({
						message: "worker_request_error",
						path: pathname,
						status,
						error: message,
					}),
				);
			}
			return jsonResponse({ error: message }, status, cors);
		}
	},

	async scheduled(controller: ScheduledController, env: WorkerEnv, ctx: ExecutionContext): Promise<void> {
		console.log(
			JSON.stringify({
				message: "scheduled_highlights_start",
				cron: controller.cron,
				scheduledTime: new Date(controller.scheduledTime).toISOString(),
			}),
		);
		ctx.waitUntil(refreshDynamicHighlights(env));
	},
} satisfies ExportedHandler<WorkerEnv>;
