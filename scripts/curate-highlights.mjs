import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import exifr from "exifr";
import {
	AutoProcessor,
	AutoTokenizer,
	CLIPTextModelWithProjection,
	CLIPVisionModelWithProjection,
	RawImage,
} from "@huggingface/transformers";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const OUTPUT_PATH = path.join(ROOT_DIR, "gallery-highlights.json");

const MODEL_ID = "Xenova/clip-vit-base-patch32";
const IMAGE_EXT_RE = /\.(jpe?g|png|webp|avif)$/i;
const collator = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });

const ALBUMS = [
	{ id: "festa", label: "Festa", dirs: ["img/festa"] },
	{ id: "colacao", label: "Colação", dirs: ["img/colacao", "img/colação"] },
];

const POSITIVE_PROMPTS = [
	"a joyful sharp graduation party photo of smiling people celebrating together",
	"a well-composed festive portrait of happy friends and family at a formal celebration",
	"a vibrant memorable graduation celebration moment with smiling faces and warm lighting",
];

const NEGATIVE_PROMPTS = [
	"a blurry out of focus dark party photo",
	"people with eyes closed, awkward expression, crying, or looking away",
	"an empty room, laser lights on empty wall, floor, ceiling, table clutter, or backs of heads",
	"cropped headless body, close-up of hands clapping only, or motion blurred snapshot",
];

// CLI args
function parseArgs(argv) {
	const opts = {
		count: 36,
		contactSheet: null,
		clusterCosine: 0.85,
		burstCosine: 0.77,
		burstWindowSec: 45,
		dhashMaxDist: 10,
		diversityCeiling: 0.81,
		concurrency: 4,
	};

	for (const arg of argv) {
		if (arg.startsWith("--count=")) {
			const val = Number.parseInt(arg.slice("--count=".length), 10);
			if (Number.isFinite(val) && val > 0) opts.count = val;
		} else if (arg.startsWith("--contact-sheet=")) {
			opts.contactSheet = arg.slice("--contact-sheet=".length).trim() || null;
		} else if (arg.startsWith("--cluster-cosine=")) {
			const val = Number.parseFloat(arg.slice("--cluster-cosine=".length));
			if (Number.isFinite(val)) opts.clusterCosine = val;
		} else if (arg.startsWith("--burst-cosine=")) {
			const val = Number.parseFloat(arg.slice("--burst-cosine=".length));
			if (Number.isFinite(val)) opts.burstCosine = val;
		} else if (arg.startsWith("--diversity-ceiling=")) {
			const val = Number.parseFloat(arg.slice("--diversity-ceiling=".length));
			if (Number.isFinite(val)) opts.diversityCeiling = val;
		}
	}

	return opts;
}

function scanAlbumFiles(config) {
	const files = [];
	const seen = new Set();

	for (const relDir of config.dirs) {
		const absDir = path.join(PUBLIC_DIR, ...relDir.split("/"));
		if (!fs.existsSync(absDir)) continue;

		for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
			if (!entry.isFile()) continue;
			if (!IMAGE_EXT_RE.test(entry.name)) continue;
			if (seen.has(entry.name)) continue;
			seen.add(entry.name);
			files.push({
				filename: entry.name,
				relDir,
				absPath: path.join(absDir, entry.name),
			});
		}
	}

	files.sort((a, b) => collator.compare(a.filename, b.filename));
	return files;
}

function computeQualityMetrics(rawData, width, height, channels) {
	// Grayscale array + Hasler-Süsstrunk colorfulness + luminance stats
	const totalPixels = width * height;
	const gray = new Float32Array(totalPixels);

	let lumSum = 0;
	let lumSqSum = 0;
	let shadowClip = 0;
	let highlightClip = 0;

	let rgSum = 0;
	let rgSqSum = 0;
	let ybSum = 0;
	let ybSqSum = 0;

	for (let i = 0; i < totalPixels; i += 1) {
		const offset = i * channels;
		const r = rawData[offset];
		const g = rawData[offset + 1];
		const b = rawData[offset + 2];

		const l = 0.299 * r + 0.587 * g + 0.114 * b;
		gray[i] = l;
		lumSum += l;
		lumSqSum += l * l;
		if (l < 16) shadowClip += 1;
		if (l > 242) highlightClip += 1;

		const rg = r - g;
		const yb = 0.5 * (r + g) - b;
		rgSum += rg;
		rgSqSum += rg * rg;
		ybSum += yb;
		ybSqSum += yb * yb;
	}

	const meanLum = lumSum / totalPixels;
	const varLum = Math.max(0, lumSqSum / totalPixels - meanLum * meanLum);
	const stdLum = Math.sqrt(varLum);

	// Center-weighted 70% crop Laplacian variance for sharpness
	const x0 = Math.max(1, Math.floor(width * 0.15));
	const x1 = Math.min(width - 2, Math.floor(width * 0.85));
	const y0 = Math.max(1, Math.floor(height * 0.15));
	const y1 = Math.min(height - 2, Math.floor(height * 0.85));

	let lapSum = 0;
	let lapSqSum = 0;
	let lapCount = 0;

	for (let y = y0; y <= y1; y += 1) {
		const row = y * width;
		for (let x = x0; x <= x1; x += 1) {
			const idx = row + x;
			const lap =
				gray[idx - width] +
				gray[idx + width] +
				gray[idx - 1] +
				gray[idx + 1] -
				4 * gray[idx];
			lapSum += lap;
			lapSqSum += lap * lap;
			lapCount += 1;
		}
	}

	const lapMean = lapCount > 0 ? lapSum / lapCount : 0;
	const lapVar =
		lapCount > 0 ? Math.max(0, lapSqSum / lapCount - lapMean * lapMean) : 0;
	const sharpness = Math.log1p(lapVar);

	// Exposure score: reward healthy luminance (70..175), dynamic range, low clipping
	let lumPenalty = 0;
	if (meanLum < 45) lumPenalty = (45 - meanLum) / 45;
	else if (meanLum < 70) lumPenalty = ((70 - meanLum) / 25) * 0.3;
	else if (meanLum > 225) lumPenalty = (meanLum - 225) / 30;
	else if (meanLum > 180) lumPenalty = ((180 - meanLum) * -1) / 45 * 0.3;

	const clipPenalty =
		Math.min(0.6, (shadowClip / totalPixels) * 1.4) +
		Math.min(0.6, (highlightClip / totalPixels) * 1.8);
	const contrastBonus = Math.min(1, stdLum / 65);
	const exposure = Math.max(0, 1 - lumPenalty - clipPenalty * 0.7) * (0.6 + 0.4 * contrastBonus);

	// Hasler-Süsstrunk colorfulness metric
	const meanRg = rgSum / totalPixels;
	const meanYb = ybSum / totalPixels;
	const stdRg = Math.sqrt(Math.max(0, rgSqSum / totalPixels - meanRg * meanRg));
	const stdYb = Math.sqrt(Math.max(0, ybSqSum / totalPixels - meanYb * meanYb));
	const stdRoot = Math.sqrt(stdRg * stdRg + stdYb * stdYb);
	const meanRoot = Math.sqrt(meanRg * meanRg + meanYb * meanYb);
	const colorfulness = stdRoot + 0.3 * meanRoot;

	return { sharpness, exposure, colorfulness };
}

function computeDHash(raw9x8) {
	let hash = 0n;
	let bit = 0n;
	for (let y = 0; y < 8; y += 1) {
		const row = y * 9;
		for (let x = 0; x < 8; x += 1) {
			if (raw9x8[row + x] > raw9x8[row + x + 1]) {
				hash |= 1n << bit;
			}
			bit += 1n;
		}
	}
	return hash;
}

function hammingDistance(a, b) {
	let x = a ^ b;
	let count = 0;
	while (x !== 0n) {
		count += Number(x & 1n);
		x >>= 1n;
	}
	return count;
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

function percentileNormalize(values) {
	if (values.length === 0) return [];
	const sorted = [...values].sort((a, b) => a - b);
	const p5 = sorted[Math.floor((sorted.length - 1) * 0.05)];
	const p95 = sorted[Math.floor((sorted.length - 1) * 0.95)];
	const span = p95 - p5;
	if (span <= 1e-8) return values.map(() => 0.5);
	return values.map((v) => Math.max(0, Math.min(1, (v - p5) / span)));
}

class UnionFind {
	constructor(size) {
		this.parent = Int32Array.from({ length: size }, (_, i) => i);
		this.rank = new Uint8Array(size);
	}

	find(x) {
		while (this.parent[x] !== x) {
			this.parent[x] = this.parent[this.parent[x]];
			x = this.parent[x];
		}
		return x;
	}

	union(a, b) {
		const ra = this.find(a);
		const rb = this.find(b);
		if (ra === rb) return;
		if (this.rank[ra] < this.rank[rb]) {
			this.parent[ra] = rb;
		} else if (this.rank[ra] > this.rank[rb]) {
			this.parent[rb] = ra;
		} else {
			this.parent[rb] = ra;
			this.rank[ra] += 1;
		}
	}
}

async function mapWithConcurrency(items, concurrency, fn) {
	const results = new Array(items.length);
	let nextIndex = 0;

	async function worker() {
		while (nextIndex < items.length) {
			const idx = nextIndex;
			nextIndex += 1;
			results[idx] = await fn(items[idx], idx);
		}
	}

	const workers = Array.from(
		{ length: Math.min(concurrency, items.length) },
		() => worker(),
	);
	await Promise.all(workers);
	return results;
}

async function loadClipModels() {
	console.log(`Carregando modelo CLIP (${MODEL_ID}, dtype=q8)...`);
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
	} catch (err) {
		console.warn("Falha no backend padrão do onnxruntime, tentando WASM...", err?.message ?? err);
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

	return { tokenizer, processor, visionModel, textModel };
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

async function buildContactSheet(selectedPhotos, outputPath) {
	if (selectedPhotos.length === 0) return;

	const cols = 6;
	const rows = Math.ceil(selectedPhotos.length / cols);
	const tileW = 290;
	const tileH = 218;
	const gap = 8;
	const sheetW = cols * tileW + (cols + 1) * gap;
	const sheetH = rows * tileH + (rows + 1) * gap;

	const composites = [];
	for (let i = 0; i < selectedPhotos.length; i += 1) {
		const photo = selectedPhotos[i];
		const col = i % cols;
		const row = Math.floor(i / cols);
		const left = gap + col * (tileW + gap);
		const top = gap + row * (tileH + gap);

		const tileBuf = await sharp(photo.absPath)
			.rotate()
			.resize(tileW, tileH, { fit: "cover", position: "attention" })
			.jpeg({ quality: 82 })
			.toBuffer();

		const labelSvg = Buffer.from(
			`<svg width="${tileW}" height="28">
				<rect x="0" y="0" width="${tileW}" height="28" fill="rgba(18,8,11,0.72)" />
				<text x="8" y="19" fill="#FFFFFF" font-family="sans-serif" font-size="13" font-weight="600">#${String(i + 1).padStart(2, "0")} · ${photo.filename} · ${photo.quality.toFixed(2)}</text>
			</svg>`,
		);

		const labeledTile = await sharp(tileBuf)
			.composite([{ input: labelSvg, left: 0, top: tileH - 28 }])
			.jpeg({ quality: 82 })
			.toBuffer();

		composites.push({ input: labeledTile, left, top });
	}

	fs.mkdirSync(path.dirname(outputPath), { recursive: true });
	await sharp({
		create: {
			width: sheetW,
			height: sheetH,
			channels: 3,
			background: { r: 255, g: 245, b: 247 },
		},
	})
		.composite(composites)
		.jpeg({ quality: 85 })
		.toFile(outputPath);

	console.log(`Contact sheet salvo em: ${outputPath}`);
}

async function curateAlbum(albumConfig, clipBundle, posEmbs, negEmbs, opts) {
	const files = scanAlbumFiles(albumConfig);
	if (files.length === 0) {
		return {
			totalScanned: 0,
			uniqueClusters: 0,
			highlights: [],
			selectedItems: [],
		};
	}

	console.log(`\n[${albumConfig.label}] Analisando ${files.length} fotos (EXIF + qualidade + dHash)...`);

	// Stage 1: EXIF + sharp quality metrics + dHash + 224x224 RGB buffer for CLIP
	let analyzedCount = 0;
	const rawRecords = await mapWithConcurrency(files, opts.concurrency, async (file, idx) => {
		try {
			const fileBuffer = await fs.promises.readFile(file.absPath);
			const [exif, qualityImg, dhashImg, clipImg] = await Promise.all([
				exifr.parse(fileBuffer, ["DateTimeOriginal", "CreateDate"]).catch(() => null),
				sharp(fileBuffer)
					.rotate()
					.resize(384, 384, { fit: "inside", withoutEnlargement: true })
					.removeAlpha()
					.raw()
					.toBuffer({ resolveWithObject: true }),
				sharp(fileBuffer)
					.rotate()
					.resize(9, 8, { fit: "fill" })
					.grayscale()
					.raw()
					.toBuffer(),
				sharp(fileBuffer)
					.rotate()
					.resize(224, 224, { fit: "cover", position: "center" })
					.removeAlpha()
					.raw()
					.toBuffer({ resolveWithObject: true }),
			]);

			const qualityMetrics = computeQualityMetrics(
				qualityImg.data,
				qualityImg.info.width,
				qualityImg.info.height,
				qualityImg.info.channels,
			);
			const dHash = computeDHash(dhashImg);
			const dateVal = exif?.DateTimeOriginal ?? exif?.CreateDate ?? null;
			const timeSec =
				dateVal instanceof Date && !Number.isNaN(dateVal.getTime())
					? dateVal.getTime() / 1000
					: null;

			analyzedCount += 1;
			if (analyzedCount % 50 === 0 || analyzedCount === files.length) {
				console.log(`  Stage 1: ${analyzedCount}/${files.length}`);
			}

			return {
				index: idx,
				filename: file.filename,
				absPath: file.absPath,
				timeSec,
				dHash,
				sharpness: qualityMetrics.sharpness,
				exposure: qualityMetrics.exposure,
				colorfulness: qualityMetrics.colorfulness,
				clipRaw: clipImg.data,
			};
		} catch (err) {
			console.warn(`  Ignorando arquivo com erro (${file.filename}):`, err?.message ?? err);
			return null;
		}
	});

	const records = rawRecords.filter(Boolean);
	console.log(`[${albumConfig.label}] Gerando embeddings CLIP para ${records.length} fotos...`);

	// Stage 2: CLIP embeddings (sequential to keep RAM bounded and predictable)
	const { processor, visionModel } = clipBundle;
	for (let i = 0; i < records.length; i += 1) {
		const rec = records[i];
		const rawImage = new RawImage(new Uint8ClampedArray(rec.clipRaw), 224, 224, 3);
		const inputs = await processor(rawImage);
		const output = await visionModel(inputs);
		const tensor = output.image_embeds ?? Object.values(output)[0];
		const emb = l2Normalize(tensor.data);

		rec.embedding = emb;
		// Free raw 224x224 buffer immediately
		rec.clipRaw = null;

		const posMean =
			posEmbs.reduce((sum, p) => sum + dotProduct(emb, p), 0) / posEmbs.length;
		const negMean =
			negEmbs.reduce((sum, n) => sum + dotProduct(emb, n), 0) / negEmbs.length;
		rec.clipAesthetic = posMean - negMean;

		if ((i + 1) % 40 === 0 || i + 1 === records.length) {
			console.log(`  Stage 2 (CLIP): ${i + 1}/${records.length}`);
		}
	}

	// Normalize metrics across the album and compute composite quality
	const clipNorm = percentileNormalize(records.map((r) => r.clipAesthetic));
	const sharpNorm = percentileNormalize(records.map((r) => r.sharpness));
	const expNorm = percentileNormalize(records.map((r) => r.exposure));
	const colorNorm = percentileNormalize(records.map((r) => r.colorfulness));

	for (let i = 0; i < records.length; i += 1) {
		records[i].quality =
			0.46 * clipNorm[i] +
			0.32 * sharpNorm[i] +
			0.12 * expNorm[i] +
			0.1 * colorNorm[i];
	}

	// Stage 3: Union-Find clustering for same-scene / same-pose deduplication
	const uf = new UnionFind(records.length);
	let semanticMerges = 0;
	let burstMerges = 0;
	let dhashMerges = 0;

	for (let i = 0; i < records.length; i += 1) {
		const a = records[i];
		for (let j = i + 1; j < records.length; j += 1) {
			const b = records[j];
			const sim = dotProduct(a.embedding, b.embedding);

			if (sim >= opts.clusterCosine) {
				uf.union(i, j);
				semanticMerges += 1;
				continue;
			}

			if (
				a.timeSec !== null &&
				b.timeSec !== null &&
				Math.abs(a.timeSec - b.timeSec) <= opts.burstWindowSec &&
				sim >= opts.burstCosine
			) {
				uf.union(i, j);
				burstMerges += 1;
				continue;
			}

			if (hammingDistance(a.dHash, b.dHash) <= opts.dhashMaxDist) {
				uf.union(i, j);
				dhashMerges += 1;
			}
		}
	}

	const clusters = new Map();
	for (let i = 0; i < records.length; i += 1) {
		const root = uf.find(i);
		const existing = clusters.get(root);
		if (!existing || records[i].quality > existing.quality) {
			clusters.set(root, records[i]);
		}
	}

	const representatives = [...clusters.values()].sort((a, b) => {
		if (a.timeSec !== null && b.timeSec !== null && a.timeSec !== b.timeSec) {
			return a.timeSec - b.timeSec;
		}
		return collator.compare(a.filename, b.filename);
	});

	console.log(
		`[${albumConfig.label}] Clusters únicos: ${representatives.length} (de ${records.length} fotos; merges semântico=${semanticMerges}, burst=${burstMerges}, dHash=${dhashMerges})`,
	);

	// Keep only quality representatives above threshold when enough candidates exist
	const minQualityCandidates = representatives.filter((r) => r.quality >= 0.5);
	const pool =
		minQualityCandidates.length >= Math.min(opts.count, 20)
			? minQualityCandidates
			: representatives;

	// Chronological bucket + MMR diversity selection
	const targetCount = Math.min(opts.count, pool.length);
	const bucketCount = Math.min(10, Math.max(1, targetCount));
	const perBucketLimit = Math.ceil(targetCount / bucketCount);
	const selected = [];
	const selectedSet = new Set();

	function maxSimilarityToSelected(candidate) {
		let maxSim = -1;
		for (const sel of selected) {
			const sim = dotProduct(candidate.embedding, sel.embedding);
			if (sim > maxSim) maxSim = sim;
		}
		return maxSim;
	}

	// Pass 1: stratified chronological buckets
	for (let b = 0; b < bucketCount; b += 1) {
		const start = Math.floor((b * pool.length) / bucketCount);
		const end = Math.floor(((b + 1) * pool.length) / bucketCount);
		const bucketCandidates = pool.slice(start, end);

		let pickedInBucket = 0;
		while (pickedInBucket < perBucketLimit && selected.length < targetCount) {
			let best = null;
			let bestScore = -Infinity;

			for (const cand of bucketCandidates) {
				if (selectedSet.has(cand.index)) continue;
				const maxSim = maxSimilarityToSelected(cand);
				if (selected.length > 0 && maxSim >= opts.diversityCeiling) continue;
				const mmrScore =
					selected.length === 0
						? cand.quality
						: 0.7 * cand.quality - 0.3 * maxSim;
				if (mmrScore > bestScore) {
					bestScore = mmrScore;
					best = cand;
				}
			}

			if (!best) break;
			selected.push(best);
			selectedSet.add(best.index);
			pickedInBucket += 1;
		}
	}

	// Pass 2: fill any remaining slots globally while still respecting diversity ceiling
	while (selected.length < targetCount) {
		let best = null;
		let bestScore = -Infinity;

		for (const cand of pool) {
			if (selectedSet.has(cand.index)) continue;
			const maxSim = maxSimilarityToSelected(cand);
			if (selected.length > 0 && maxSim >= opts.diversityCeiling) continue;
			const mmrScore =
				selected.length === 0
					? cand.quality
					: 0.7 * cand.quality - 0.3 * maxSim;
			if (mmrScore > bestScore) {
				bestScore = mmrScore;
				best = cand;
			}
		}

		if (!best) break;
		selected.push(best);
		selectedSet.add(best.index);
	}

	// Sort final highlights chronologically to tell the story of the party
	selected.sort((a, b) => {
		if (a.timeSec !== null && b.timeSec !== null && a.timeSec !== b.timeSec) {
			return a.timeSec - b.timeSec;
		}
		return collator.compare(a.filename, b.filename);
	});

	console.log(`[${albumConfig.label}] Destaques selecionados: ${selected.length}`);

	return {
		totalScanned: records.length,
		uniqueClusters: representatives.length,
		highlights: selected.map((r) => r.filename),
		selectedItems: selected,
	};
}

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	const hasAnyPhotos = ALBUMS.some((album) => scanAlbumFiles(album).length > 0);

	const output = {
		generatedAt: new Date().toISOString(),
		method: "clip-vit-b32 + sharp-laplacian-exposure + exifr-burst-mmr",
		albums: {},
	};

	if (!hasAnyPhotos) {
		for (const album of ALBUMS) {
			output.albums[album.id] = {
				totalScanned: 0,
				uniqueClusters: 0,
				highlights: [],
			};
		}
		fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(output, null, "\t")}\n`);
		console.log(`Nenhuma foto encontrada. Manifesto salvo em ${OUTPUT_PATH}`);
		return;
	}

	const clipBundle = await loadClipModels();
	const posEmbs = await computeTextEmbeddings(
		clipBundle.tokenizer,
		clipBundle.textModel,
		POSITIVE_PROMPTS,
	);
	const negEmbs = await computeTextEmbeddings(
		clipBundle.tokenizer,
		clipBundle.textModel,
		NEGATIVE_PROMPTS,
	);

	let firstContactSheetItems = null;

	for (const album of ALBUMS) {
		const result = await curateAlbum(album, clipBundle, posEmbs, negEmbs, opts);
		output.albums[album.id] = {
			totalScanned: result.totalScanned,
			uniqueClusters: result.uniqueClusters,
			highlights: result.highlights,
		};
		if (!firstContactSheetItems && result.selectedItems.length > 0) {
			firstContactSheetItems = result.selectedItems;
		}
	}

	fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(output, null, "\t")}\n`);
	console.log(`\nManifesto salvo em: ${OUTPUT_PATH}`);

	if (opts.contactSheet && firstContactSheetItems) {
		await buildContactSheet(firstContactSheetItems, opts.contactSheet);
	}
}

main().catch((err) => {
	console.error("Erro na curadoria de destaques:", err);
	process.exit(1);
});
