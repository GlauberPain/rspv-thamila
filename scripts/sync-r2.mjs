import fs from "node:fs";
import path from "node:path";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { ROOT_DIR, getConfig } from "../server/env.mjs";
import {
	buildVariantKeys,
	configureR2Cors,
	createR2Client,
	listAllR2Keys,
	uploadMediaToR2,
} from "../server/r2Storage.mjs";

const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const IMAGE_EXT_RE = /\.(jpe?g|png|webp|avif|gif)$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|webm|m4v)$/i;

const SCAN_TARGETS = [
	{ relDir: "img/festa", mediaType: "image", extRe: IMAGE_EXT_RE },
	{ relDir: "img/colacao", mediaType: "image", extRe: IMAGE_EXT_RE },
	{ relDir: "img/colação", mediaType: "image", extRe: IMAGE_EXT_RE },
	{ relDir: "img/festa-convidados", mediaType: "image", extRe: IMAGE_EXT_RE },
	{ relDir: "img/colacao-convidados", mediaType: "image", extRe: IMAGE_EXT_RE },
	{ relDir: "img/colação-convidados", mediaType: "image", extRe: IMAGE_EXT_RE },
	{ relDir: "video/festa-convidados", mediaType: "video", extRe: VIDEO_EXT_RE },
	{ relDir: "video/colacao-convidados", mediaType: "video", extRe: VIDEO_EXT_RE },
	{ relDir: "video/colação-convidados", mediaType: "video", extRe: VIDEO_EXT_RE },
];

const forceUpload = process.argv.includes("--force");

function collectFiles() {
	const files = [];
	for (const target of SCAN_TARGETS) {
		const absDir = path.join(PUBLIC_DIR, ...target.relDir.split("/"));
		if (!fs.existsSync(absDir)) continue;

		for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
			if (!entry.isFile()) continue;
			if (!target.extRe.test(entry.name)) continue;
			files.push({
				relDir: target.relDir,
				filename: entry.name,
				mediaType: target.mediaType,
				absPath: path.join(absDir, entry.name),
			});
		}
	}
	return files;
}

async function mapWithConcurrency(items, concurrency, fn) {
	let nextIdx = 0;
	async function worker() {
		while (nextIdx < items.length) {
			const idx = nextIdx;
			nextIdx += 1;
			await fn(items[idx], idx);
		}
	}
	const workers = Array.from(
		{ length: Math.min(concurrency, items.length) },
		() => worker(),
	);
	await Promise.all(workers);
}

async function main() {
	const config = getConfig();
	if (!config.r2.enabled) {
		console.error(
			"Cloudflare R2 não configurado no .env!\n" +
				"Preencha R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY e R2_BUCKET_NAME.\n" +
				"Passo a passo completo em: docs/CLOUDFLARE_R2_SETUP.md",
		);
		process.exit(1);
	}

	const files = collectFiles();
	if (files.length === 0) {
		console.log("Nenhum arquivo encontrado em public/img ou public/video para sincronizar.");
		return;
	}

	console.log(`Conectando ao bucket R2 "${config.r2.bucketName}"...`);
	const client = createR2Client(config.r2);

	try {
		await configureR2Cors(config.r2, config.allowedOrigins);
		console.log("CORS do bucket configurado para downloads diretos.");
	} catch (err) {
		console.warn("Aviso ao configurar CORS (verifique permissões do token):", err?.message ?? err);
	}

	const existingKeys = forceUpload ? null : await listAllR2Keys(client, config.r2.bucketName);
	if (existingKeys) {
		console.log(`Objetos já existentes no R2: ${existingKeys.size} (sync incremental ativo).`);
	} else {
		console.log("Modo --force ativado: reenviando todos os objetos.");
	}

	let done = 0;
	let totalUploadedBytes = 0;
	let totalUploadedCount = 0;
	let totalSkippedCount = 0;
	let errors = 0;

	await mapWithConcurrency(files, 4, async (file) => {
		try {
			const buffer = await fs.promises.readFile(file.absPath);
			const result = await uploadMediaToR2(config.r2, {
				relDir: file.relDir,
				filename: file.filename,
				buffer,
				mediaType: file.mediaType,
				existingKeys,
				client,
			});
			totalUploadedBytes += result.uploadedBytes;
			totalUploadedCount += result.uploadedCount;
			totalSkippedCount += result.skippedCount;
		} catch (err) {
			errors += 1;
			console.error(`Erro ao enviar ${file.relDir}/${file.filename}:`, err?.message ?? err);
		} finally {
			done += 1;
			if (done % 25 === 0 || done === files.length) {
				console.log(`Progresso: ${done}/${files.length} arquivos processados...`);
			}
		}
	});

	console.log("\nSincronização concluída!");
	console.log(`  Objetos enviados: ${totalUploadedCount}`);
	console.log(`  Objetos ignorados (já no R2): ${totalSkippedCount}`);
	console.log(`  Total trafegado: ${(totalUploadedBytes / (1024 * 1024)).toFixed(2)} MB`);

	// Publish meta/official-gallery.json so Cloudflare Worker serves all official photos & highlights
	const collator = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });
	const highlightsPath = path.join(ROOT_DIR, "gallery-highlights.json");
	let highlightsJson = { albums: {} };
	if (fs.existsSync(highlightsPath)) {
		try {
			highlightsJson = JSON.parse(fs.readFileSync(highlightsPath, "utf8"));
		} catch {
			highlightsJson = { albums: {} };
		}
	}

	function encodePath(relPath) {
		return relPath
			.split("/")
			.filter(Boolean)
			.map((s) => encodeURIComponent(s))
			.join("/");
	}

	function buildOfficialList(albumId, dirs) {
		const list = [];
		const seen = new Set();
		for (const relDir of dirs) {
			const absDir = path.join(PUBLIC_DIR, ...relDir.split("/"));
			if (!fs.existsSync(absDir)) continue;
			for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
				if (!entry.isFile() || !IMAGE_EXT_RE.test(entry.name)) continue;
				if (seen.has(entry.name)) continue;
				seen.add(entry.name);
				const keys = buildVariantKeys(relDir, entry.name, "image");
				list.push({
					filename: entry.name,
					url: encodePath(keys.originalKey),
					thumbUrl: keys.thumbKey ? encodePath(keys.thumbKey) : undefined,
					displayUrl: keys.displayKey ? encodePath(keys.displayKey) : undefined,
					downloadUrl: encodePath(keys.originalKey),
					album: albumId,
					source: "official",
					mediaType: "image",
				});
			}
		}
		list.sort((a, b) => collator.compare(a.filename, b.filename));
		return list;
	}

	const officialManifest = {
		generatedAt: new Date().toISOString(),
		albums: {
			festa: {
				official: buildOfficialList("festa", ["img/festa"]),
				highlights: highlightsJson.albums?.festa?.highlights ?? [],
			},
			colacao: {
				official: buildOfficialList("colacao", ["img/colacao", "img/colação"]),
				highlights: highlightsJson.albums?.colacao?.highlights ?? [],
			},
		},
	};

	await client.send(
		new PutObjectCommand({
			Bucket: config.r2.bucketName,
			Key: "meta/official-gallery.json",
			Body: JSON.stringify(officialManifest),
			ContentType: "application/json; charset=utf-8",
			CacheControl: "no-store",
		}),
	);
	console.log(
		`  Manifesto meta/official-gallery.json publicado (${officialManifest.albums.festa.official.length} festa, ${officialManifest.albums.festa.highlights.length} destaques).`,
	);

	if (errors > 0) {
		console.warn(`  Erros: ${errors}`);
		process.exitCode = 1;
	}
	if (config.r2.publicUrl) {
		console.log(`  URL pública configurada: ${config.r2.publicUrl}`);
	}
}

main().catch((err) => {
	console.error("Falha na sincronização com Cloudflare R2:", err);
	process.exit(1);
});
