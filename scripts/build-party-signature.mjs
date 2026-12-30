import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import {
	AutoProcessor,
	CLIPVisionModelWithProjection,
	RawImage,
} from "@huggingface/transformers";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const FESTA_DIR = path.join(ROOT_DIR, "public", "img", "festa");
const OUTPUT_PATH = path.join(ROOT_DIR, "server", "data", "party-signature.json");

const MODEL_ID = "Xenova/clip-vit-base-patch32";
const IMAGE_EXT_RE = /\.(jpe?g|png|webp|avif)$/i;
const collator = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });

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

function percentile(sorted, p) {
	if (sorted.length === 0) return 0;
	const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
	return sorted[idx];
}

async function loadVisionModel() {
	console.log(`Carregando modelo CLIP Vision (${MODEL_ID}, dtype=q8)...`);
	const processor = await AutoProcessor.from_pretrained(MODEL_ID);

	let visionModel;
	try {
		visionModel = await CLIPVisionModelWithProjection.from_pretrained(MODEL_ID, {
			dtype: "q8",
		});
	} catch (err) {
		console.warn("Falha no backend padrão, tentando WASM...", err?.message ?? err);
		visionModel = await CLIPVisionModelWithProjection.from_pretrained(MODEL_ID, {
			dtype: "q8",
			device: "wasm",
		});
	}

	return { processor, visionModel };
}

async function main() {
	if (!fs.existsSync(FESTA_DIR)) {
		throw new Error(`Pasta não encontrada: ${FESTA_DIR}`);
	}

	const filenames = fs
		.readdirSync(FESTA_DIR, { withFileTypes: true })
		.filter((entry) => entry.isFile() && IMAGE_EXT_RE.test(entry.name))
		.map((entry) => entry.name)
		.sort(collator.compare);

	if (filenames.length === 0) {
		throw new Error("Nenhuma foto oficial encontrada em public/img/festa");
	}

	const { processor, visionModel } = await loadVisionModel();
	console.log(`Extraindo embeddings CLIP de ${filenames.length} fotos oficiais...`);

	const items = [];
	for (let i = 0; i < filenames.length; i += 1) {
		const filename = filenames[i];
		const absPath = path.join(FESTA_DIR, filename);

		try {
			const fileBuffer = await fs.promises.readFile(absPath);
			const clipImg = await sharp(fileBuffer)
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
			const inputs = await processor(rawImage);
			const output = await visionModel(inputs);
			const tensor = output.image_embeds ?? Object.values(output)[0];
			const emb = l2Normalize(tensor.data);

			items.push({ filename, embedding: emb });
		} catch (err) {
			console.warn(`  Ignorando ${filename}:`, err?.message ?? err);
		}

		if ((i + 1) % 40 === 0 || i + 1 === filenames.length) {
			console.log(`  Progresso: ${i + 1}/${filenames.length}`);
		}
	}

	// Leave-one-out top-5 mean cosine similarity calibration across official photos
	const top5Means = [];
	for (let i = 0; i < items.length; i += 1) {
		const sims = [];
		const a = items[i].embedding;
		for (let j = 0; j < items.length; j += 1) {
			if (i === j) continue;
			sims.push(dotProduct(a, items[j].embedding));
		}
		sims.sort((x, y) => y - x);
		const k = Math.min(5, sims.length);
		const mean = k > 0 ? sims.slice(0, k).reduce((s, v) => s + v, 0) / k : 0;
		top5Means.push(mean);
	}

	top5Means.sort((a, b) => a - b);
	const stats = {
		p05: Number(percentile(top5Means, 0.05).toFixed(4)),
		p10: Number(percentile(top5Means, 0.1).toFixed(4)),
		p25: Number(percentile(top5Means, 0.25).toFixed(4)),
		p50: Number(percentile(top5Means, 0.5).toFixed(4)),
		p75: Number(percentile(top5Means, 0.75).toFixed(4)),
		p90: Number(percentile(top5Means, 0.9).toFixed(4)),
	};

	const serializedEmbeddings = items.map((item) => ({
		filename: item.filename,
		vector: Array.from(item.embedding, (v) => Math.round(v * 10000) / 10000),
	}));

	const payload = {
		generatedAt: new Date().toISOString(),
		model: MODEL_ID,
		album: "festa",
		totalPhotos: items.length,
		dimensions: items[0]?.embedding.length ?? 512,
		stats,
		embeddings: serializedEmbeddings,
	};

	fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
	fs.writeFileSync(OUTPUT_PATH, JSON.stringify(payload));

	const sizeKb = (fs.statSync(OUTPUT_PATH).size / 1024).toFixed(1);
	console.log(`\nAssinatura salva em: ${OUTPUT_PATH} (${sizeKb} KB)`);
	console.log("Percentis leave-one-out (top-5 mean):", stats);
}

main().catch((err) => {
	console.error("Erro ao gerar assinatura visual da festa:", err);
	process.exit(1);
});
