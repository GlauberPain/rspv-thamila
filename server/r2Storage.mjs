import path from "node:path";
import {
	ListObjectsV2Command,
	PutBucketCorsCommand,
	PutObjectCommand,
	S3Client,
} from "@aws-sdk/client-s3";
import sharp from "sharp";

const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

export function createR2Client(r2Config) {
	return new S3Client({
		region: "auto",
		endpoint: `https://${r2Config.accountId}.r2.cloudflarestorage.com`,
		credentials: {
			accessKeyId: r2Config.accessKeyId,
			secretAccessKey: r2Config.secretAccessKey,
		},
	});
}

export function buildVariantKeys(relDir, filename, mediaType = "image") {
	const cleanDir = relDir.replace(/^\/+|\/+$/g, "");
	const originalKey = `${cleanDir}/${filename}`;

	if (mediaType === "video") {
		return {
			originalKey,
			thumbKey: null,
			displayKey: null,
		};
	}

	const folderAfterImg = cleanDir.replace(/^img\//, "");
	const stem = path.basename(filename, path.extname(filename));
	return {
		originalKey,
		thumbKey: `thumb/${folderAfterImg}/${stem}.webp`,
		displayKey: `display/${folderAfterImg}/${stem}.webp`,
	};
}

export function getMimeTypeForFilename(filename) {
	const ext = path.extname(filename || "").toLowerCase();
	switch (ext) {
		case ".jpg":
		case ".jpeg":
			return "image/jpeg";
		case ".png":
			return "image/png";
		case ".webp":
			return "image/webp";
		case ".avif":
			return "image/avif";
		case ".gif":
			return "image/gif";
		case ".mp4":
		case ".m4v":
			return "video/mp4";
		case ".mov":
			return "video/quicktime";
		case ".webm":
			return "video/webm";
		default:
			return "application/octet-stream";
	}
}

export async function generatePhotoVariants(buffer) {
	const [thumbBuf, displayBuf] = await Promise.all([
		sharp(buffer)
			.rotate()
			.resize(600, 600, { fit: "inside", withoutEnlargement: true })
			.webp({ quality: 80 })
			.toBuffer(),
		sharp(buffer)
			.rotate()
			.resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
			.webp({ quality: 84 })
			.toBuffer(),
	]);

	return { thumbBuf, displayBuf };
}

export async function listAllR2Keys(client, bucketName) {
	const keys = new Set();
	let continuationToken;

	do {
		const res = await client.send(
			new ListObjectsV2Command({
				Bucket: bucketName,
				ContinuationToken: continuationToken,
			}),
		);
		for (const obj of res.Contents ?? []) {
			if (obj.Key) keys.add(obj.Key);
		}
		continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
	} while (continuationToken);

	return keys;
}

export async function configureR2Cors(r2Config, allowedOrigins = []) {
	const client = createR2Client(r2Config);
	const origins = Array.from(
		new Set([
			"http://localhost:5173",
			"https://formatura.thamilaoliveiradasilva.med.br",
			...allowedOrigins,
		]),
	);

	await client.send(
		new PutBucketCorsCommand({
			Bucket: r2Config.bucketName,
			CORSConfiguration: {
				CORSRules: [
					{
						AllowedOrigins: origins,
						AllowedMethods: ["GET", "HEAD"],
						AllowedHeaders: ["*"],
						ExposeHeaders: ["ETag", "Content-Length", "Content-Type"],
						MaxAgeSeconds: 86400,
					},
				],
			},
		}),
	);
}

export async function uploadMediaToR2(
	r2Config,
	{ relDir, filename, buffer, mediaType = "image", contentType, existingKeys = null, client = null },
) {
	if (!r2Config?.enabled) {
		return { uploadedBytes: 0, uploadedCount: 0, skippedCount: 0 };
	}

	const s3 = client ?? createR2Client(r2Config);
	const { originalKey, thumbKey, displayKey } = buildVariantKeys(relDir, filename, mediaType);
	const resolvedContentType = contentType || getMimeTypeForFilename(filename);

	let uploadedBytes = 0;
	let uploadedCount = 0;
	let skippedCount = 0;

	async function putIfMissing(key, body, mime) {
		if (existingKeys?.has(key)) {
			skippedCount += 1;
			return;
		}
		await s3.send(
			new PutObjectCommand({
				Bucket: r2Config.bucketName,
				Key: key,
				Body: body,
				ContentType: mime,
				CacheControl: IMMUTABLE_CACHE_CONTROL,
			}),
		);
		existingKeys?.add(key);
		uploadedBytes += body.length;
		uploadedCount += 1;
	}

	await putIfMissing(originalKey, buffer, resolvedContentType);

	if (mediaType === "image" && thumbKey && displayKey) {
		const needThumb = !existingKeys?.has(thumbKey);
		const needDisplay = !existingKeys?.has(displayKey);

		if (needThumb || needDisplay) {
			const { thumbBuf, displayBuf } = await generatePhotoVariants(buffer);
			if (needThumb) await putIfMissing(thumbKey, thumbBuf, "image/webp");
			else skippedCount += 1;
			if (needDisplay) await putIfMissing(displayKey, displayBuf, "image/webp");
			else skippedCount += 1;
		} else {
			skippedCount += 2;
		}
	}

	return { uploadedBytes, uploadedCount, skippedCount };
}
