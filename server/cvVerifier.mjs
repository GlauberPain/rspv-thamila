import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import sharp from "sharp";
import {
	AutoProcessor,
	AutoTokenizer,
	CLIPTextModelWithProjection,
	CLIPVisionModelWithProjection,
	RawImage,
} from "@huggingface/transformers";
import { ROOT_DIR } from "./env.mjs";

const execFileAsync = promisify(execFile);
const SIGNATURE_PATH = path.join(ROOT_DIR, "server", "data", "party-signature.json");
const MODEL_ID = "Xenova/clip-vit-base-patch32";

const POSITIVE_PROMPTS = [
	"people celebrating at an evening indoor graduation party in formal attire",
	"friends and family smiling together at a festive night banquet with warm lighting",
	"a graduation party dinner, champagne toast, dance floor, or party decoration",
];

const NEGATIVE_PROMPTS = [
	"a phone screenshot, chat message, website interface, or text meme",
	"a random daytime outdoor landscape, beach, highway, car, or pet animal",
	"a blank white screen, document scan, receipt, barcode, or cartoon drawing",
];

let initPromise = null;
let cachedState = null;

function clamp(min, max, val) {
	return Math.min(max, Math.max(min, val));
}

function l2Normalize(vec) {
	let sq = 0;
	for (let i = 0; i < vec.length; i += 1) {
		sq += vec[i] * vec[i];
	}
	const norm = Math.sqrt(sq) || 1;
	const out = new Float32Array(vec.length);
	for (let i = 0; i < vec.length; i += 1) {
		out[i] = vec[i] / norm;
	}
	return out;
}

function dotProduct(a, b) {
	let sum = 0;
	for (let i = 0; i < a.length; i += 1) {
		sum += a[i] * b[i];
	}
	return sum;
}

export function isSignatureAvailable() {
	return fs.existsSync(SIGNATURE_PATH);
}

async function computeTextEmbeddings(tokenizer, textModel, prompts) {
	const inputs = tokenizer(prompts, { padding: true, truncation: true });
	const output = await textModel(inputs);
	const tensor = output.text_embeds ?? Object.values(output)[0];
	const dim = tensor.dims[tensor.dims.length - 1];
	const embeddings = [];

	for (let i = 0; i < prompts.length; i += 1) {
		const slice = tensor.data.subarray(i * dim, (i + 1) * dim);
		embeddings.push(l2Normalize(slice));
	}
	return embeddings;
}

async function ensureInitialized() {
	if (cachedState) return cachedState;
	if (initPromise) return initPromise;

	initPromise = (async () => {
		if (!fs.existsSync(SIGNATURE_PATH)) {
			throw new Error(`Assinatura visual não encontrada: ${SIGNATURE_PATH}`);
		}

		const raw = fs.readFileSync(SIGNATURE_PATH, "utf8");
		const signature = JSON.parse(raw);
		const refEmbeddings = (signature.embeddings ?? []).map((entry) =>
			l2Normalize(Float32Array.from(entry.vector)),
		);

		if (refEmbeddings.length === 0) {
			throw new Error("Assinatura visual está vazia.");
		}

		const [tokenizer, processor] = await Promise.all([
			AutoTokenizer.from_pretrained(MODEL_ID),
			AutoProcessor.from_pretrained(MODEL_ID),
		]);

		let visionModel;
		let textModel;
		try {
			[visionModel, textModel] = await Promise.all([
				CLIPVisionModelWithProjection.from_pretrained(MODEL_ID, { dtype: "q8" }),
				CLIPTextModelWithProjection.from_pretrained(MODEL_ID, { dtype: "q8" }),
			]);
		} catch {
			[visionModel, textModel] = await Promise.all([
				CLIPVisionModelWithProjection.from_pretrained(MODEL_ID, {
					dtype: "q8",
					device: "wasm",
				}),
				CLIPTextModelWithProjection.from_pretrained(MODEL_ID, {
					dtype: "q8",
					device: "wasm",
				}),
			]);
		}

		const [posEmbs, negEmbs] = await Promise.all([
			computeTextEmbeddings(tokenizer, textModel, POSITIVE_PROMPTS),
			computeTextEmbeddings(tokenizer, textModel, NEGATIVE_PROMPTS),
		]);

		cachedState = {
			signature,
			refEmbeddings,
			posEmbs,
			negEmbs,
			processor,
			visionModel,
		};
		return cachedState;
	})().finally(() => {
		initPromise = null;
	});

	return initPromise;
}

function calibrateConfidence(top5Mean, semanticMargin, stats) {
	const p10 = typeof stats?.p10 === "number" ? stats.p10 : 0.72;
	const p50 = typeof stats?.p50 === "number" ? stats.p50 : 0.84;

	const low = Math.min(0.6, p10 - 0.14);
	const mid = p10 - 0.03;
	const high = Math.max(mid + 0.04, p50);

	let partyScore;
	if (top5Mean <= low) {
		partyScore = 5;
	} else if (top5Mean < mid) {
		const ratio = (top5Mean - low) / Math.max(0.01, mid - low);
		partyScore = 5 + ratio * 73; // 5..78
	} else if (top5Mean < high) {
		const ratio = (top5Mean - mid) / Math.max(0.01, high - mid);
		partyScore = 78 + ratio * 16; // 78..94
	} else {
		const extra = Math.min(1, (top5Mean - high) / 0.1);
		partyScore = 94 + extra * 5; // 94..99
	}

	// Semantic margin maps roughly [-0.05..+0.06] -> [0..100]
	const semanticScore = clamp(0, 100, ((semanticMargin + 0.04) / 0.1) * 100);

	let combined = 0.78 * partyScore + 0.22 * semanticScore;
	// Extra penalty for clearly unrelated scenes (screenshots, memes, random landscapes)
	if (semanticMargin < -0.025) {
		combined *= 0.65;
	}

	return Math.round(clamp(0, 100, combined));
}

export async function verifyImageBuffers(buffers, threshold = 80) {
	if (!Array.isArray(buffers) || buffers.length === 0) {
		return {
			confidence: 0,
			threshold,
			passed: false,
			top5Similarity: 0,
			semanticMargin: 0,
		};
	}

	let state;
	try {
		state = await ensureInitialized();
	} catch (err) {
		console.error("Falha ao inicializar verificador CV:", err?.message ?? err);
		return {
			confidence: 0,
			threshold,
			passed: false,
			top5Similarity: 0,
			semanticMargin: 0,
		};
	}

	const frameScores = [];

	for (const buffer of buffers) {
		try {
			const clipImg = await sharp(buffer)
				.rotate()
				.resize(224, 224, { fit: "cover", position: "center" })
				.removeAlpha()
				.raw()
				.toBuffer({ resolveWithObject: true });

			const rawImage = new RawImage(
				new Uint8ClampedArray(clipImg.data),
				clipImg.info.width,
				clipImg.info.height,
				3,
			);
			const inputs = await state.processor(rawImage);
			const output = await state.visionModel(inputs);
			const tensor = output.image_embeds ?? Object.values(output)[0];
			const emb = l2Normalize(tensor.data);

			const sims = [];
			for (let i = 0; i < state.refEmbeddings.length; i += 1) {
				sims.push(dotProduct(emb, state.refEmbeddings[i]));
			}
			sims.sort((a, b) => b - a);
			const k = Math.min(5, sims.length);
			const top5Mean = sims.slice(0, k).reduce((s, v) => s + v, 0) / k;

			const posMean =
				state.posEmbs.reduce((s, p) => s + dotProduct(emb, p), 0) /
				state.posEmbs.length;
			const negMean =
				state.negEmbs.reduce((s, n) => s + dotProduct(emb, n), 0) /
				state.negEmbs.length;
			const semanticMargin = posMean - negMean;

			const confidence = calibrateConfidence(
				top5Mean,
				semanticMargin,
				state.signature.stats,
			);

			frameScores.push({ confidence, top5Mean, semanticMargin });
		} catch (err) {
			console.warn("Erro ao avaliar frame via CV:", err?.message ?? err);
		}
	}

	if (frameScores.length === 0) {
		return {
			confidence: 0,
			threshold,
			passed: false,
			top5Similarity: 0,
			semanticMargin: 0,
		};
	}

	frameScores.sort((a, b) => b.confidence - a.confidence);
	const topFrames = frameScores.slice(0, Math.min(3, frameScores.length));
	const avgConfidence = Math.round(
		topFrames.reduce((s, f) => s + f.confidence, 0) / topFrames.length,
	);
	const avgTop5 =
		topFrames.reduce((s, f) => s + f.top5Mean, 0) / topFrames.length;
	const avgMargin =
		topFrames.reduce((s, f) => s + f.semanticMargin, 0) / topFrames.length;

	return {
		confidence: avgConfidence,
		threshold,
		passed: avgConfidence >= threshold,
		top5Similarity: Number(avgTop5.toFixed(4)),
		semanticMargin: Number(avgMargin.toFixed(4)),
	};
}

export async function extractServerVideoFrame(videoBuffer, ext = ".mp4") {
	const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "festa-vid-"));
	const safeExt = /^\.[a-z0-9]{2,5}$/i.test(ext) ? ext : ".mp4";
	const videoPath = path.join(tmpDir, `input${safeExt}`);
	const framePath = path.join(tmpDir, "frame.jpg");

	try {
		await fs.promises.writeFile(videoPath, videoBuffer);
		await execFileAsync(
			"ffmpeg",
			["-y", "-ss", "00:00:01", "-i", videoPath, "-frames:v", "1", "-q:v", "3", framePath],
			{ timeout: 15000 },
		);

		if (fs.existsSync(framePath)) {
			return await fs.promises.readFile(framePath);
		}
		return null;
	} catch {
		return null;
	} finally {
		await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
	}
}
