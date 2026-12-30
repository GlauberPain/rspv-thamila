import crypto from "node:crypto";
import { OAuth2Client } from "google-auth-library";

const LOCAL_TOKEN_PREFIX = "admin-local.";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

let cachedClientId = "";
let cachedClient = null;

function getOAuthClient(clientId) {
	if (cachedClient && cachedClientId === clientId) {
		return cachedClient;
	}
	cachedClientId = clientId;
	cachedClient = new OAuth2Client(clientId);
	return cachedClient;
}

function sha256(value) {
	return crypto.createHash("sha256").update(value).digest();
}

function signPayload(payloadB64, secret) {
	return crypto.createHmac("sha256", secret).update(payloadB64).digest("hex");
}

function verifyLocalToken(token, config) {
	if (!config.adminPassword) {
		const error = new Error("Login por senha não está habilitado no servidor.");
		error.status = 401;
		throw error;
	}

	const raw = token.slice(LOCAL_TOKEN_PREFIX.length);
	const dotIdx = raw.indexOf(".");
	if (dotIdx === -1) {
		const error = new Error("Token administrativo inválido.");
		error.status = 401;
		throw error;
	}

	const payloadB64 = raw.slice(0, dotIdx);
	const signatureHex = raw.slice(dotIdx + 1);
	const expectedHex = signPayload(payloadB64, config.adminSessionSecret);

	const sigBuf = Buffer.from(signatureHex, "utf8");
	const expBuf = Buffer.from(expectedHex, "utf8");
	if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
		const error = new Error("Sessão inválida. Faça login novamente.");
		error.status = 401;
		throw error;
	}

	let parsed;
	try {
		parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
	} catch {
		const error = new Error("Sessão corrompida. Faça login novamente.");
		error.status = 401;
		throw error;
	}

	if (!parsed?.exp || Date.now() > parsed.exp) {
		const error = new Error("Sessão expirada. Faça login novamente.");
		error.status = 401;
		throw error;
	}

	return {
		email: "admin@formatura",
		name: "Administrador",
		picture: "",
	};
}

export function loginWithAdminPassword(password, config) {
	if (!config.adminPassword) {
		const error = new Error(
			"Login por senha não foi configurado. Defina ADMIN_PASSWORD no arquivo .env.",
		);
		error.status = 503;
		throw error;
	}

	const submitted = typeof password === "string" ? password : "";
	const match = crypto.timingSafeEqual(sha256(submitted), sha256(config.adminPassword));
	if (!match) {
		const error = new Error("Senha incorreta.");
		error.status = 401;
		throw error;
	}

	const payload = {
		role: "admin",
		exp: Date.now() + SESSION_TTL_MS,
	};
	const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
	const signatureHex = signPayload(payloadB64, config.adminSessionSecret);

	return {
		token: `${LOCAL_TOKEN_PREFIX}${payloadB64}.${signatureHex}`,
		admin: {
			email: "admin@formatura",
			name: "Administrador",
			picture: "",
		},
	};
}

export async function verifyAdminRequest(req, config) {
	const hasGoogleAuth = Boolean(config.googleClientId && config.adminEmails.length > 0);
	const hasPasswordAuth = Boolean(config.adminPassword);

	if (!hasGoogleAuth && !hasPasswordAuth) {
		const error = new Error(
			"Nenhum método de login de administrador configurado. Defina GOOGLE_CLIENT_ID + ADMIN_EMAILS ou ADMIN_PASSWORD no arquivo .env.",
		);
		error.status = 503;
		throw error;
	}

	const authHeader = req.headers.authorization ?? "";
	const match = authHeader.match(/^Bearer\s+(.+)$/i);
	if (!match) {
		const error = new Error("Faça login para acessar o painel administrativo.");
		error.status = 401;
		throw error;
	}

	const token = match[1].trim();
	if (token.startsWith(LOCAL_TOKEN_PREFIX)) {
		return verifyLocalToken(token, config);
	}

	if (!hasGoogleAuth) {
		const error = new Error("Login Google não está configurado neste servidor.");
		error.status = 401;
		throw error;
	}

	const client = getOAuthClient(config.googleClientId);

	let payload;
	try {
		const ticket = await client.verifyIdToken({
			idToken: token,
			audience: config.googleClientId,
		});
		payload = ticket.getPayload();
	} catch {
		const error = new Error("Token Google inválido ou expirado. Faça login novamente.");
		error.status = 401;
		throw error;
	}

	if (!payload?.email || !payload.email_verified) {
		const error = new Error("A conta Google precisa ter um e-mail verificado.");
		error.status = 403;
		throw error;
	}

	const email = payload.email.toLowerCase();
	if (!config.adminEmails.includes(email)) {
		const error = new Error("Esta conta Google não tem permissão de administrador.");
		error.status = 403;
		throw error;
	}

	return {
		email,
		name: payload.name ?? email,
		picture: payload.picture ?? "",
	};
}
