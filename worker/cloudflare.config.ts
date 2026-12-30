import { bindings, defineConfig, triggers } from "@cloudflare/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "formatura-thamila-api",
		entrypoint,
		compatibilityDate: "2026-12-30",
		compatibilityFlags: ["nodejs_compat"],
		observability: {
			enabled: true,
			headSamplingRate: 1,
			traces: {
				enabled: true,
				headSamplingRate: 0.1,
			},
		},
		triggers: [
			triggers.scheduled({ schedule: "0 */6 * * *" }),
		],
		env: {
			BUCKET: bindings.r2({ name: "formatura-thamila" }),
			AI: bindings.ai({ dev: { remote: true } }),
			GOOGLE_CLIENT_ID: bindings.secret(),
			ADMIN_EMAILS: bindings.secret(),
			PARTY_START_ISO: bindings.text("2026-11-20T18:00:00-03:00"),
			PARTY_END_ISO: bindings.text("2026-11-21T07:00:00-03:00"),
			CV_THRESHOLD: bindings.text("80"),
			ALLOWED_ORIGINS: bindings.text("http://localhost:5173,https://formatura.thamilaoliveiradasilva.med.br"),
			R2_PUBLIC_URL: bindings.text("https://pub-fcdfcb6fc61d4f18a8a423dddb679fea.r2.dev"),
		},
	},
});
