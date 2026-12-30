import fs from "node:fs";
import http from "node:http";
import Busboy from "busboy";
import { getConfig } from "./env.mjs";
import { loginWithAdminPassword, verifyAdminRequest } from "./auth.mjs";
import {
	extractServerVideoFrame,
	isSignatureAvailable,
	verifyImageBuffers,
} from "./cvVerifier.mjs";
import {
	checkPartyTimeWindow,
	extractImageCapturedAt,
	extractVideoCapturedAt,
} from "./mediaMeta.mjs";
import {
	MAX_VIDEO_BYTES,
	approvePendingById,
	classifyMedia,
	getPendingById,
	listPending,
	rejectPendingById,
	saveApprovedMedia,
	savePendingMedia,
} from "./store.mjs";

const config = getConfig();

function setCorsHeaders(req, res) {
	const origin = req.headers.origin;
	if (origin && (config.allowedOrigins.includes(origin) || origin.startsWith("http://localhost:"))) {
		res.setHeader("Access-Control-Allow-Origin", origin);
	} else {
		res.setHeader("Access-Control-Allow-Origin", "*");
	}
	res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
	res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
	res.setHeader("Access-Control-Max-Age", "86400");
}

function sendJson(res, status, payload) {
	res.statusCode = status;
	res.setHeader("Content-Type", "application/json; charset=utf-8");
	res.setHeader("Cache-Control", "no-store");
	res.end(JSON.stringify(payload));
}

function readJsonBody(req, maxBytes = 64 * 1024) {
	return new Promise((resolve, reject) => {
		const chunks = [];
		let total = 0;

		req.on("data", (chunk) => {
			total += chunk.length;
			if (total > maxBytes) {
				reject(Object.assign(new Error("Corpo da requisição muito grande."), { status: 413 }));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});

		req.on("end", () => {
			try {
				const raw = Buffer.concat(chunks).toString("utf8");
				resolve(raw ? JSON.parse(raw) : {});
			} catch {
				reject(Object.assign(new Error("JSON inválido."), { status: 400 }));
			}
		});

		req.on("error", (err) => reject(err));
	});
}

function parseMultipartUpload(req) {
	return new Promise((resolve, reject) => {
		const contentType = req.headers["content-type"] ?? "";
		if (!contentType.includes("multipart/form-data")) {
			reject(Object.assign(new Error("Envie os dados como multipart/form-data."), { status: 400 }));
			return;
		}

		let album = "festa";
		let mediaFile = null;
		let previewFrame = null;
		let aborted = false;

		const busboy = Busboy({
			headers: req.headers,
			limits: {
				files: 2,
				fileSize: MAX_VIDEO_BYTES + 1024 * 1024,
			},
		});

		busboy.on("field", (name, value) => {
			if (name === "album") {
				album = value === "colacao" ? "colacao" : "festa";
			}
		});

		busboy.on("file", (fieldname, file, info) => {
			const chunks = [];
			let total = 0;

			file.on("data", (chunk) => {
				total += chunk.length;
				if (total > MAX_VIDEO_BYTES) {
					aborted = true;
					file.resume();
					return;
				}
				chunks.push(chunk);
			});

			file.on("end", () => {
				const buffer = Buffer.concat(chunks);
				if (fieldname === "file") {
					mediaFile = {
						filename: info.filename || "upload",
						mimeType: info.mimeType || "",
						buffer,
					};
				} else if (fieldname === "previewFrame") {
					previewFrame = {
						filename: info.filename || "preview.jpg",
						mimeType: info.mimeType || "image/jpeg",
						buffer,
					};
				}
			});
		});

		busboy.on("error", (err) => reject(err));
		busboy.on("finish", () => {
			if (aborted) {
				reject(Object.assign(new Error("Arquivo excede o limite máximo (150 MB para vídeos)."), { status: 413 }));
				return;
			}
			resolve({ album, mediaFile, previewFrame });
		});

		req.pipe(busboy);
	});
}

async function handleUpload(req, res) {
	const { album, mediaFile, previewFrame } = await parseMultipartUpload(req);

	if (!mediaFile || mediaFile.buffer.length === 0) {
		sendJson(res, 400, { error: "Nenhum arquivo enviado." });
		return;
	}

	const classified = classifyMedia(mediaFile.filename, mediaFile.mimeType);
	if (!classified) {
		sendJson(res, 400, {
			error: "Formato não suportado. Envie fotos (JPG, PNG, WebP, AVIF) ou vídeos (MP4, MOV, WebM, M4V).",
		});
		return;
	}

	if (mediaFile.buffer.length > classified.maxBytes) {
		const maxMb = Math.round(classified.maxBytes / (1024 * 1024));
		sendJson(res, 413, {
			error: `Arquivo muito grande. Limite para ${classified.mediaType === "video" ? "vídeo" : "foto"}: ${maxMb} MB.`,
		});
		return;
	}

	// 1. Check capture timestamp
	const capturedAt =
		classified.mediaType === "video"
			? extractVideoCapturedAt(mediaFile.buffer)
			: await extractImageCapturedAt(mediaFile.buffer);

	const { withinPartyHours, capturedAtIso } = checkPartyTimeWindow(
		capturedAt,
		config.partyStartIso,
		config.partyEndIso,
	);

	// 2. Verify visual belonging via CLIP ViT-B/32 against official party signature
	const framesToCheck = [];
	if (classified.mediaType === "image") {
		framesToCheck.push(mediaFile.buffer);
	} else {
		if (previewFrame?.buffer && previewFrame.buffer.length > 0) {
			framesToCheck.push(previewFrame.buffer);
		} else {
			const extracted = await extractServerVideoFrame(mediaFile.buffer, classified.ext);
			if (extracted) framesToCheck.push(extracted);
		}
	}

	const cv = await verifyImageBuffers(framesToCheck, config.cvThreshold);

	const reasons = [];
	if (!capturedAtIso) {
		reasons.push("Metadado de data/hora de captura ausente no arquivo.");
	} else if (!withinPartyHours) {
		reasons.push("Data/hora de captura fora do horário da festa.");
	}

	if (framesToCheck.length === 0) {
		reasons.push("Não foi possível extrair um quadro do vídeo para análise visual.");
	} else if (cv.confidence < config.cvThreshold) {
		reasons.push(
			`Confiança visual de pertencimento à festa (${cv.confidence}%) abaixo de ${config.cvThreshold}%.`,
		);
	}

	const shouldAutoApprove =
		withinPartyHours && framesToCheck.length > 0 && cv.confidence >= config.cvThreshold;

	if (shouldAutoApprove) {
		const saved = await saveApprovedMedia(
			{
				album,
				mediaType: classified.mediaType,
				originalFilename: mediaFile.filename,
				buffer: mediaFile.buffer,
				ext: classified.ext,
				mimeType: mediaFile.mimeType,
			},
			config.r2,
		);

		sendJson(res, 201, {
			status: "approved",
			album,
			mediaType: classified.mediaType,
			filename: saved.storedName,
			originalFilename: mediaFile.filename,
			publicUrl: saved.publicUrl,
			capturedAtIso,
			withinPartyHours,
			cvConfidence: cv.confidence,
			cvThreshold: config.cvThreshold,
			top5Similarity: cv.top5Similarity,
			semanticMargin: cv.semanticMargin,
			reasons: [],
			message: "Aprovado automaticamente e publicado na galeria dos convidados!",
		});
		return;
	}

	const pending = savePendingMedia({
		album,
		mediaType: classified.mediaType,
		originalFilename: mediaFile.filename,
		buffer: mediaFile.buffer,
		ext: classified.ext,
		mimeType: mediaFile.mimeType,
		capturedAtIso,
		withinPartyHours,
		cvConfidence: cv.confidence,
		cvThreshold: config.cvThreshold,
		top5Similarity: cv.top5Similarity,
		semanticMargin: cv.semanticMargin,
		reasons,
	});

	sendJson(res, 202, {
		status: "pending",
		id: pending.id,
		album: pending.album,
		mediaType: pending.mediaType,
		originalFilename: pending.originalFilename,
		capturedAtIso,
		withinPartyHours,
		cvConfidence: cv.confidence,
		cvThreshold: config.cvThreshold,
		top5Similarity: cv.top5Similarity,
		semanticMargin: cv.semanticMargin,
		reasons,
		message: "Enviado para análise do administrador antes de aparecer na galeria.",
	});
}

function streamPendingMedia(req, res, record) {
	const stat = fs.statSync(record.absPath);
	const total = stat.size;
	const range = req.headers.range;

	res.setHeader("Content-Type", record.mimeType || "application/octet-stream");
	res.setHeader("Accept-Ranges", "bytes");
	res.setHeader("Cache-Control", "no-store");

	if (range) {
		const match = range.match(/bytes=(\d+)-(\d*)/);
		if (match) {
			const start = Number.parseInt(match[1], 10);
			const end = match[2] ? Math.min(total - 1, Number.parseInt(match[2], 10)) : total - 1;
			if (start <= end && start < total) {
				res.statusCode = 206;
				res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
				res.setHeader("Content-Length", end - start + 1);
				fs.createReadStream(record.absPath, { start, end }).pipe(res);
				return;
			}
		}
	}

	res.statusCode = 200;
	res.setHeader("Content-Length", total);
	fs.createReadStream(record.absPath).pipe(res);
}

const server = http.createServer(async (req, res) => {
	setCorsHeaders(req, res);

	if (req.method === "OPTIONS") {
		res.statusCode = 204;
		res.end();
		return;
	}

	const urlObj = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
	const pathname = urlObj.pathname;

	try {
		if (req.method === "GET" && pathname === "/api/health") {
			sendJson(res, 200, {
				ok: true,
				signatureReady: isSignatureAvailable(),
				cvThreshold: config.cvThreshold,
				partyStartIso: config.partyStartIso,
				partyEndIso: config.partyEndIso,
				googleAuthConfigured: Boolean(
					config.googleClientId && config.adminEmails.length > 0,
				),
				passwordAuthConfigured: Boolean(config.adminPassword),
				r2Configured: config.r2.enabled,
			});
			return;
		}

		if (req.method === "POST" && pathname === "/api/admin/login") {
			const body = await readJsonBody(req);
			const session = loginWithAdminPassword(body?.password, config);
			sendJson(res, 200, session);
			return;
		}

		if (req.method === "POST" && pathname === "/api/uploads") {
			await handleUpload(req, res);
			return;
		}

		if (req.method === "GET" && pathname === "/api/admin/me") {
			const admin = await verifyAdminRequest(req, config);
			sendJson(res, 200, { admin });
			return;
		}

		if (req.method === "GET" && pathname === "/api/admin/pending") {
			await verifyAdminRequest(req, config);
			sendJson(res, 200, { items: listPending() });
			return;
		}

		const mediaMatch = pathname.match(/^\/api\/admin\/pending\/([^/]+)\/media$/);
		if (req.method === "GET" && mediaMatch) {
			await verifyAdminRequest(req, config);
			const id = decodeURIComponent(mediaMatch[1]);
			const record = getPendingById(id);
			if (!record) {
				sendJson(res, 404, { error: "Item pendente não encontrado." });
				return;
			}
			streamPendingMedia(req, res, record);
			return;
		}

		const approveMatch = pathname.match(/^\/api\/admin\/pending\/([^/]+)\/approve$/);
		if (req.method === "POST" && approveMatch) {
			await verifyAdminRequest(req, config);
			const id = decodeURIComponent(approveMatch[1]);
			const approved = await approvePendingById(id, config.r2);
			if (!approved) {
				sendJson(res, 404, { error: "Item pendente não encontrado." });
				return;
			}
			sendJson(res, 200, { ok: true, approved });
			return;
		}

		const deleteMatch = pathname.match(/^\/api\/admin\/pending\/([^/]+)$/);
		if (req.method === "DELETE" && deleteMatch) {
			await verifyAdminRequest(req, config);
			const id = decodeURIComponent(deleteMatch[1]);
			const removed = rejectPendingById(id);
			if (!removed) {
				sendJson(res, 404, { error: "Item pendente não encontrado." });
				return;
			}
			sendJson(res, 200, { ok: true });
			return;
		}

		sendJson(res, 404, { error: "Rota não encontrada." });
	} catch (err) {
		const status = typeof err?.status === "number" ? err.status : 500;
		const message = err?.message || "Erro interno no servidor.";
		if (status >= 500) {
			console.error(`[API ${status}] ${pathname}:`, err);
		}
		sendJson(res, status, { error: message });
	}
});

server.listen(config.port, "localhost", () => {
	console.log(`Servidor de uploads e moderação rodando em http://localhost:${config.port}`);
	console.log(`  Janela da festa: ${config.partyStartIso} -> ${config.partyEndIso}`);
	console.log(`  Limiar CV: ${config.cvThreshold}%`);
	console.log(`  Assinatura visual pronta: ${isSignatureAvailable() ? "sim" : "não"}`);
	console.log(
		`  Google OAuth Admin: ${
			config.googleClientId && config.adminEmails.length > 0
				? `configurado (${config.adminEmails.length} admin(s))`
				: "aguardando .env (veja docs/GOOGLE_AUTH_SETUP.md)"
		}`,
	);
	console.log(
		`  Cloudflare R2: ${
			config.r2.enabled
				? `configurado (bucket: ${config.r2.bucketName})`
				: "não configurado (salvando localmente em public/)"
		}`,
	);
});
