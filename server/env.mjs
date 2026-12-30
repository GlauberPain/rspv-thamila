import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, "..");

let envLoaded = false;

export function loadDotEnv() {
	if (envLoaded) return;
	envLoaded = true;

	const envPath = path.join(ROOT_DIR, ".env");
	if (!fs.existsSync(envPath)) return;

	const content = fs.readFileSync(envPath, "utf8");
	for (const rawLine of content.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line || line.startsWith("#")) continue;

		const eqIdx = line.indexOf("=");
		if (eqIdx === -1) continue;

		const key = line.slice(0, eqIdx).trim();
		let value = line.slice(eqIdx + 1).trim();

		if (
			(value.startsWith('"') && value.endsWith('"')) ||
			(value.startsWith("'") && value.endsWith("'"))
		) {
			value = value.slice(1, -1);
		}

		if (key && process.env[key] === undefined) {
			process.env[key] = value;
		}
	}
}

export function getConfig() {
	loadDotEnv();

	const port = Number.parseInt(process.env.PORT ?? "3001", 10) || 3001;
	const googleClientId = (
		process.env.GOOGLE_CLIENT_ID ||
		process.env.VITE_GOOGLE_CLIENT_ID ||
		""
	).trim();

	const adminEmails = (process.env.ADMIN_EMAILS ?? "")
		.split(",")
		.map((email) => email.trim().toLowerCase())
		.filter(Boolean);

	const adminPassword = (process.env.ADMIN_PASSWORD ?? "").trim();
	const adminSessionSecret = (
		process.env.ADMIN_SESSION_SECRET ||
		adminPassword ||
		"formatura-thamila-session"
	).trim();

	const partyStartIso = (
		process.env.PARTY_START_ISO || "2026-11-20T18:00:00-03:00"
	).trim();
	const partyEndIso = (
		process.env.PARTY_END_ISO || "2026-11-21T07:00:00-03:00"
	).trim();

	const allowedOrigins = (
		process.env.ALLOWED_ORIGINS ||
		"http://localhost:5173,https://formatura.thamilaoliveiradasilva.med.br"
	)
		.split(",")
		.map((origin) => origin.trim())
		.filter(Boolean);

	const r2AccountId = (process.env.R2_ACCOUNT_ID ?? "").trim();
	const r2AccessKeyId = (process.env.R2_ACCESS_KEY_ID ?? "").trim();
	const r2SecretAccessKey = (process.env.R2_SECRET_ACCESS_KEY ?? "").trim();
	const r2BucketName = (process.env.R2_BUCKET_NAME ?? "").trim();
	const r2PublicUrl = (
		process.env.R2_PUBLIC_URL ||
		process.env.VITE_MEDIA_BASE_URL ||
		""
	)
		.trim()
		.replace(/\/+$/, "");

	return {
		port,
		googleClientId,
		adminEmails,
		adminPassword,
		adminSessionSecret,
		partyStartIso,
		partyEndIso,
		cvThreshold: 80,
		allowedOrigins,
		r2: {
			accountId: r2AccountId,
			accessKeyId: r2AccessKeyId,
			secretAccessKey: r2SecretAccessKey,
			bucketName: r2BucketName,
			publicUrl: r2PublicUrl,
			enabled: Boolean(
				r2AccountId && r2AccessKeyId && r2SecretAccessKey && r2BucketName,
			),
		},
	};
}
