import type { WorkerEnv } from "./types.ts";

const VISION_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";

export interface CvVerificationResult {
	confidence: number;
	threshold: number;
	passed: boolean;
	qualityScore: number;
	sceneSummary: string;
	reason: string;
}

function bytesToBase64(bytes: Uint8Array): string {
	let binary = "";
	const chunkSize = 0x8000;
	for (let i = 0; i < bytes.length; i += chunkSize) {
		const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
		binary += String.fromCharCode(...chunk);
	}
	return btoa(binary);
}

function clampScore(val: unknown, fallback = 0): number {
	const num = typeof val === "number" ? val : Number.parseFloat(String(val ?? ""));
	if (!Number.isFinite(num)) return fallback;
	return Math.round(Math.min(100, Math.max(0, num)));
}

function parseJsonResponse(rawText: string): Record<string, unknown> | null {
	const trimmed = rawText.trim();
	const start = trimmed.indexOf("{");
	const end = trimmed.lastIndexOf("}");
	if (start === -1 || end === -1 || end <= start) return null;

	try {
		return JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>;
	} catch {
		return null;
	}
}

export async function verifyMediaWithWorkersAI(
	env: WorkerEnv,
	imageBytes: Uint8Array,
	mimeType: string,
	threshold: number,
): Promise<CvVerificationResult> {
	if (imageBytes.length === 0) {
		return {
			confidence: 0,
			threshold,
			passed: false,
			qualityScore: 0,
			sceneSummary: "",
			reason: "Quadro de imagem ausente para análise visual.",
		};
	}

	const safeMime = mimeType.startsWith("image/") ? mimeType : "image/jpeg";
	const dataUri = `data:${safeMime};base64,${bytesToBase64(imageBytes)}`;

	const systemPrompt =
		"You are a strict image moderation classifier. First describe literally what is visible in the image without assuming anything. Never guess or invent elements that are not clearly visible. Respond ONLY with a valid JSON object.";

	const userPrompt = `Inspect this image carefully and return ONLY this JSON object (in this exact field order):
{
  "sceneSummary": "<short literal description in Portuguese of what is actually visible>",
  "isRealEventPhoto": <true or false: is this a real photograph of people, decor, food/drinks, or celebration at an indoor/evening party or formal graduation event?>,
  "confidence": <integer 0 to 100>,
  "qualityScore": <integer 0 to 100>,
  "reason": "<short justification in Portuguese>"
}

Scoring rules for "confidence" (probability that this photo was taken at an evening graduation celebration/dinner/party):
- 0 to 20: solid colors, blank/blurry frames, screenshots, text/documents, memes, random unrelated objects, daytime outdoor landscapes, beaches, pets, cars, or anything without real party/event photography.
- 25 to 70: ambiguous photos, dimly lit unrecognizable scenes, or casual photos with no clear social celebration/event context.
- 82 to 98: clearly a real photo from an evening party, banquet, dinner, or graduation celebration (e.g. dressed-up guests, group portraits, toasts, dance floor, DJ/band, decorated tables, champagne/drinks, floral/greenery photo wall or 'Formei' sign).

If isRealEventPhoto is false, confidence MUST be <= 30.`;

	try {
		const aiResponse = (await env.AI.run(VISION_MODEL as keyof AiModels, {
			messages: [
				{ role: "system", content: systemPrompt },
				{
					role: "user",
					content: [
						{ type: "text", text: userPrompt },
						{ type: "image_url", image_url: { url: dataUri } },
					],
				},
			],
			temperature: 0.1,
			max_tokens: 256,
		} as never)) as
			| {
				response?: unknown;
				result?: { response?: unknown };
				choices?: Array<{ message?: { content?: unknown } }>;
			}
			| string;

		let parsed: Record<string, unknown> | null = null;
		const choiceContent =
			aiResponse && typeof aiResponse === "object"
				? aiResponse.choices?.[0]?.message?.content
				: undefined;

		if (
			aiResponse &&
			typeof aiResponse === "object" &&
			aiResponse.response &&
			typeof aiResponse.response === "object" &&
			!Array.isArray(aiResponse.response)
		) {
			parsed = aiResponse.response as Record<string, unknown>;
		} else if (
			aiResponse &&
			typeof aiResponse === "object" &&
			aiResponse.result &&
			typeof aiResponse.result === "object" &&
			aiResponse.result.response &&
			typeof aiResponse.result.response === "object" &&
			!Array.isArray(aiResponse.result.response)
		) {
			parsed = aiResponse.result.response as Record<string, unknown>;
		} else if (choiceContent && typeof choiceContent === "object" && !Array.isArray(choiceContent)) {
			parsed = choiceContent as Record<string, unknown>;
		} else {
			const rawText =
				typeof aiResponse === "string"
					? aiResponse
					: typeof aiResponse?.response === "string"
						? aiResponse.response
						: typeof choiceContent === "string"
							? choiceContent
							: typeof aiResponse?.result?.response === "string"
								? aiResponse.result.response
								: JSON.stringify(aiResponse);
			parsed = parseJsonResponse(rawText);
			if (!parsed) {
				console.warn(
					JSON.stringify({
						message: "workers_ai_unparseable_response",
						rawPreview: rawText.slice(0, 240),
					}),
				);
			}
		}

		if (!parsed) {
			return {
				confidence: 0,
				threshold,
				passed: false,
				qualityScore: 0,
				sceneSummary: "",
				reason: "Resposta da análise visual não pôde ser interpretada.",
			};
		}

		let confidence = clampScore(parsed.confidence, 0);
		if (parsed.isRealEventPhoto === false) {
			confidence = Math.min(confidence, 30);
		}
		const qualityScore = clampScore(parsed.qualityScore, confidence);
		const sceneSummary =
			typeof parsed.sceneSummary === "string"
				? parsed.sceneSummary.trim().slice(0, 180)
				: "";
		const reason =
			typeof parsed.reason === "string"
				? parsed.reason.trim().slice(0, 220)
				: "";

		return {
			confidence,
			threshold,
			passed: confidence >= threshold,
			qualityScore,
			sceneSummary,
			reason,
		};
	} catch (err) {
		console.error(
			JSON.stringify({
				message: "workers_ai_error",
				error: err instanceof Error ? err.message : String(err),
			}),
		);
		return {
			confidence: 0,
			threshold,
			passed: false,
			qualityScore: 0,
			sceneSummary: "",
			reason: "Análise visual temporariamente indisponível.",
		};
	}
}
