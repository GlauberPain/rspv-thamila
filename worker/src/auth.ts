import type { AdminUser, WorkerEnv } from "./types.ts";

const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const LOCAL_TOKEN_PREFIX = "admin-local.";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

interface GoogleJwk extends JsonWebKey {
	kid?: string;
	alg?: string;
}

let cachedJwks: { keys: GoogleJwk[]; expiresAt: number } | null = null;

function base64UrlToUint8Array(input: string): Uint8Array {
	const padded = input.replace(/-/g, "+").replace(/_/g, "/").padEnd(
		input.length + ((4 - (input.length % 4)) % 4),
		"=",
	);
	const binary = atob(padded);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i += 1) {
		bytes[i] = binary.charCodeAt(i);
	}
	return bytes;
}

function uint8ArrayToBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (let i = 0; i < bytes.length; i += 1) {
		binary += String.fromCharCode(bytes[i]);
	}
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function toHex(buffer: ArrayBuffer): string {
	const bytes = new Uint8Array(buffer);
	return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function timingSafeEqualText(a: string, b: string): Promise<boolean> {
	const encoder = new TextEncoder();
	const [hashA, hashB] = await Promise.all([
		crypto.subtle.digest("SHA-256", encoder.encode(a)),
		crypto.subtle.digest("SHA-256", encoder.encode(b)),
	]);
	const bytesA = new Uint8Array(hashA);
	const bytesB = new Uint8Array(hashB);
	if (bytesA.length !== bytesB.length) return false;
	let diff = 0;
	for (let i = 0; i < bytesA.length; i += 1) {
		diff |= bytesA[i] ^ bytesB[i];
	}
	return diff === 0;
}

async function signHmac(data: string, secret: string): Promise<string> {
	const encoder = new TextEncoder();
	const key = await crypto.subtle.importKey(
		"raw",
		encoder.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
	return toHex(sig);
}

export function getAdminEmails(env: WorkerEnv): string[] {
	return (env.ADMIN_EMAILS ?? "")
		.split(",")
		.map((email) => email.trim().toLowerCase())
		.filter(Boolean);
}

export function hasGoogleAuth(env: WorkerEnv): boolean {
	return Boolean((env.GOOGLE_CLIENT_ID ?? "").trim() && getAdminEmails(env).length > 0);
}

export function hasPasswordAuth(env: WorkerEnv): boolean {
	return Boolean((env.ADMIN_PASSWORD ?? "").trim());
}

async function getGoogleJwks(): Promise<GoogleJwk[]> {
	if (cachedJwks && Date.now() < cachedJwks.expiresAt) {
		return cachedJwks.keys;
	}

	const res = await fetch(GOOGLE_JWKS_URL);
	if (!res.ok) {
		throw new Error("Falha ao buscar chaves públicas do Google.");
	}

	const data = (await res.json()) as { keys?: GoogleJwk[] };
	const cacheControl = res.headers.get("cache-control") ?? "";
	const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
	const maxAgeMs = maxAgeMatch ? Number.parseInt(maxAgeMatch[1], 10) * 1000 : 3600 * 1000;

	const keys = Array.isArray(data.keys) ? data.keys : [];
	cachedJwks = {
		keys,
		expiresAt: Date.now() + Math.min(Math.max(maxAgeMs, 60_000), 6 * 3600_000),
	};
	return keys;
}

async function verifyGoogleIdToken(token: string, expectedClientId: string): Promise<AdminUser> {
	const parts = token.split(".");
	if (parts.length !== 3) {
		throw Object.assign(new Error("Token Google inválido."), { status: 401 });
	}

	const [headerB64, payloadB64, sigB64] = parts;
	const header = JSON.parse(
		new TextDecoder().decode(base64UrlToUint8Array(headerB64)),
	) as { kid?: string; alg?: string };

	if (header.alg !== "RS256" || !header.kid) {
		throw Object.assign(new Error("Algoritmo de token inválido."), { status: 401 });
	}

	const jwks = await getGoogleJwks();
	const jwk = jwks.find((k) => k.kid === header.kid);
	if (!jwk) {
		cachedJwks = null;
		const refreshed = await getGoogleJwks();
		const retryJwk = refreshed.find((k) => k.kid === header.kid);
		if (!retryJwk) {
			throw Object.assign(new Error("Chave pública do Google não encontrada."), { status: 401 });
		}
		return finishGoogleVerify(retryJwk, headerB64, payloadB64, sigB64, expectedClientId);
	}

	return finishGoogleVerify(jwk, headerB64, payloadB64, sigB64, expectedClientId);
}

async function finishGoogleVerify(
	jwk: GoogleJwk,
	headerB64: string,
	payloadB64: string,
	sigB64: string,
	expectedClientId: string,
): Promise<AdminUser> {
	const cryptoKey = await crypto.subtle.importKey(
		"jwk",
		jwk,
		{ name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
		false,
		["verify"],
	);

	const dataBytes = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
	const sigBytes = base64UrlToUint8Array(sigB64);

	const valid = await crypto.subtle.verify(
		"RSASSA-PKCS1-v1_5",
		cryptoKey,
		sigBytes,
		dataBytes,
	);
	if (!valid) {
		throw Object.assign(new Error("Assinatura do token Google inválida."), { status: 401 });
	}

	const payload = JSON.parse(
		new TextDecoder().decode(base64UrlToUint8Array(payloadB64)),
	) as {
		iss?: string;
		aud?: string;
		exp?: number;
		email?: string;
		email_verified?: boolean;
		name?: string;
		picture?: string;
	};

	const validIss =
		payload.iss === "https://accounts.google.com" || payload.iss === "accounts.google.com";
	if (!validIss || payload.aud !== expectedClientId) {
		throw Object.assign(new Error("Token Google não pertence a este aplicativo."), { status: 401 });
	}

	if (!payload.exp || Date.now() >= payload.exp * 1000) {
		throw Object.assign(new Error("Token Google expirado. Faça login novamente."), { status: 401 });
	}

	if (!payload.email || !payload.email_verified) {
		throw Object.assign(new Error("Conta Google sem e-mail verificado."), { status: 403 });
	}

	return {
		email: payload.email.toLowerCase(),
		name: payload.name ?? payload.email,
		picture: payload.picture ?? "",
	};
}

export async function loginWithAdminPassword(
	password: string,
	env: WorkerEnv,
): Promise<{ token: string; admin: AdminUser }> {
	const configured = (env.ADMIN_PASSWORD ?? "").trim();
	if (!configured) {
		throw Object.assign(
			new Error("Login por senha não está configurado."),
			{ status: 503 },
		);
	}

	const match = await timingSafeEqualText(password, configured);
	if (!match) {
		throw Object.assign(new Error("Senha incorreta."), { status: 401 });
	}

	const payload = { role: "admin", exp: Date.now() + SESSION_TTL_MS };
	const payloadB64 = uint8ArrayToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
	const sigHex = await signHmac(payloadB64, configured);

	return {
		token: `${LOCAL_TOKEN_PREFIX}${payloadB64}.${sigHex}`,
		admin: {
			email: "admin@formatura",
			name: "Administrador",
			picture: "",
		},
	};
}

export async function verifyAdminRequest(
	request: Request,
	env: WorkerEnv,
): Promise<AdminUser> {
	const googleEnabled = hasGoogleAuth(env);
	const passwordEnabled = hasPasswordAuth(env);

	if (!googleEnabled && !passwordEnabled) {
		throw Object.assign(
			new Error("Nenhum método de login de administrador configurado."),
			{ status: 503 },
		);
	}

	const authHeader = request.headers.get("authorization") ?? "";
	const match = authHeader.match(/^Bearer\s+(.+)$/i);
	if (!match) {
		throw Object.assign(new Error("Faça login para acessar."), { status: 401 });
	}

	const token = match[1].trim();
	if (token.startsWith(LOCAL_TOKEN_PREFIX)) {
		const configured = (env.ADMIN_PASSWORD ?? "").trim();
		if (!configured) {
			throw Object.assign(new Error("Login por senha desabilitado."), { status: 401 });
		}
		const raw = token.slice(LOCAL_TOKEN_PREFIX.length);
		const dotIdx = raw.indexOf(".");
		if (dotIdx === -1) {
			throw Object.assign(new Error("Token inválido."), { status: 401 });
		}
		const payloadB64 = raw.slice(0, dotIdx);
		const sigHex = raw.slice(dotIdx + 1);
		const expectedHex = await signHmac(payloadB64, configured);
		if (!(await timingSafeEqualText(sigHex, expectedHex))) {
			throw Object.assign(new Error("Sessão inválida."), { status: 401 });
		}
		const parsed = JSON.parse(
			new TextDecoder().decode(base64UrlToUint8Array(payloadB64)),
		) as { exp?: number };
		if (!parsed.exp || Date.now() > parsed.exp) {
			throw Object.assign(new Error("Sessão expirada."), { status: 401 });
		}
		return { email: "admin@formatura", name: "Administrador", picture: "" };
	}

	if (!googleEnabled) {
		throw Object.assign(new Error("Login Google não configurado."), { status: 401 });
	}

	const user = await verifyGoogleIdToken(token, (env.GOOGLE_CLIENT_ID ?? "").trim());
	if (!getAdminEmails(env).includes(user.email)) {
		throw Object.assign(
			new Error("Esta conta Google não tem permissão de administrador."),
			{ status: 403 },
		);
	}

	return user;
}
