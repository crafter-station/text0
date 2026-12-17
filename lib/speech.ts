/**
 * Speech synthesis for the editor.
 *
 * ElevenLabs stays the default; MiniMax is used only when `MINIMAX_SPEECH_ENABLED` is set. Both
 * providers are called through the same seam (an injected `fetch`) so the request shape, the
 * timeout, the redirect policy and the size cap are visible in one place and testable without a
 * network.
 */

export const MAX_SPEECH_TEXT_LENGTH = 5000;
const MAX_AUDIO_BYTES = 8 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 20_000;

/**
 * MiniMax has one endpoint per region and nothing else.
 *
 * The endpoint used to be a free-form environment variable, which turned a pricing setting into a
 * way to point the server's provider key at an arbitrary host. A closed map keeps the destination
 * in the code.
 */
const MINIMAX_REGIONS = {
	global: "https://api.minimax.io/v1/t2a_v2",
	cn: "https://api.minimaxi.com/v1/t2a_v2",
} as const;

export type MiniMaxRegion = keyof typeof MINIMAX_REGIONS;

const DEFAULT_MINIMAX_MODEL = "speech-2.8-hd";
const DEFAULT_MINIMAX_VOICE = "English_expressive_narrator";

const DEFAULT_ELEVENLABS_VOICE = "21m00Tcm4TlvDq8ikWAM";
const DEFAULT_ELEVENLABS_MODEL = "eleven_multilingual_v2";

export type SpeechProvider = "elevenlabs" | "minimax";

/** Just the environment lookups this module makes, so tests can pass a literal. */
export type SpeechEnv = Readonly<Record<string, string | undefined>>;

export type SpeechResult =
	| { success: true; audioData: string; contentType: string }
	| { success: false; error: string };

export type SpeechDependencies = {
	/** The signed-in user, or null when the request is not authenticated. */
	userId: () => Promise<string | null>;
	/** One request from the user's budget. False means the budget is spent. */
	consumeQuota: (userId: string) => Promise<boolean>;
	fetch: typeof fetch;
};

export const SPEECH_FAILED = "Could not generate speech. Please try again.";
export const SPEECH_UNAUTHENTICATED = "Sign in to use text to speech.";
export const SPEECH_QUOTA_EXCEEDED =
	"Too many text-to-speech requests. Try again in a minute.";
export const SPEECH_INVALID_INPUT = `Text must contain between 1 and ${MAX_SPEECH_TEXT_LENGTH} characters.`;

export function resolveRegion(raw: string | undefined): MiniMaxRegion {
	return raw === "cn" ? "cn" : "global";
}

export function speechProvider(env: SpeechEnv = process.env): SpeechProvider {
	const enabled = (env.MINIMAX_SPEECH_ENABLED ?? "").toLowerCase();
	return enabled === "1" || enabled === "true" ? "minimax" : "elevenlabs";
}

/** Trimmed text, or null when the input is empty, not a string, or over the limit. */
export function normalizeSpeechText(text: unknown): string | null {
	if (typeof text !== "string") return null;
	const trimmed = text.trim();
	if (trimmed.length === 0 || trimmed.length > MAX_SPEECH_TEXT_LENGTH)
		return null;
	return trimmed;
}

export function getMiniMaxSpeechConfig(env: SpeechEnv = process.env) {
	const region = resolveRegion(env.MINIMAX_SPEECH_REGION);
	return {
		endpoint: MINIMAX_REGIONS[region],
		model: safeIdentifier(env.MINIMAX_SPEECH_MODEL) ?? DEFAULT_MINIMAX_MODEL,
		voiceId:
			safeIdentifier(env.MINIMAX_SPEECH_VOICE_ID) ?? DEFAULT_MINIMAX_VOICE,
	};
}

/** Provider ids end up in a URL or a JSON body, so keep them to a known alphabet. */
function safeIdentifier(value: string | undefined): string | null {
	if (!value) return null;
	return /^[A-Za-z0-9_.:-]{1,64}$/.test(value) ? value : null;
}

export function createMiniMaxSpeechRequest(
	text: string,
	model: string,
	voiceId: string,
) {
	return {
		model,
		text,
		stream: false,
		language_boost: "auto",
		output_format: "hex",
		voice_setting: {
			voice_id: voiceId,
			speed: 1,
			vol: 1,
			pitch: 0,
		},
		audio_setting: {
			sample_rate: 32_000,
			bitrate: 128_000,
			format: "mp3",
			channel: 1,
		},
	};
}

interface MiniMaxSpeechResponse {
	data?: {
		audio?: string;
		status?: number;
	} | null;
	base_resp?: {
		status_code?: number;
		status_msg?: string;
	};
}

/** Hex audio out of a MiniMax payload. Never echoes the provider's own message. */
export function parseMiniMaxSpeechResponse(payload: unknown): string {
	const response = payload as MiniMaxSpeechResponse;

	if (response?.base_resp?.status_code !== 0) {
		throw new Error("Speech synthesis failed");
	}

	const audio = response.data?.audio;
	if (
		response.data?.status !== 2 ||
		!audio ||
		audio.length % 2 !== 0 ||
		!/^[0-9a-f]+$/i.test(audio)
	) {
		throw new Error("Speech synthesis returned invalid audio");
	}

	return Buffer.from(audio, "hex").toString("base64");
}

/**
 * Read a response body while enforcing the size cap as it arrives.
 *
 * Buffering first and checking afterwards reads an unbounded body into memory before deciding it
 * was too big, which is the opposite of a cap. Bytes are counted per chunk, the reader is cancelled
 * the moment the running total passes the cap, and nothing further is read from the provider.
 */
async function readCappedBody(response: Response): Promise<Uint8Array> {
	const declared = Number(response.headers.get("content-length") ?? "0");
	if (Number.isFinite(declared) && declared > MAX_AUDIO_BYTES) {
		throw new Error("Speech response too large");
	}

	const body = response.body;
	if (!body) return new Uint8Array();

	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;

	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			total += value.byteLength;

			if (total > MAX_AUDIO_BYTES) {
				await reader.cancel();
				throw new Error("Speech response too large");
			}

			chunks.push(value);
		}
	} catch (error) {
		if (!reader.closed) {
			try {
				await reader.cancel();
			} catch {
				// Already errored or cancelled; nothing left to release.
			}
		}
		throw error;
	}

	const buffer = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		buffer.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return buffer;
}

async function synthesizeWithElevenLabs(
	text: string,
	fetchImpl: typeof fetch,
	env: SpeechEnv,
): Promise<string> {
	const apiKey = env.ELEVENLABS_API_KEY;
	if (!apiKey) throw new Error("ElevenLabs is not configured");

	const voiceId =
		safeIdentifier(env.ELEVENLABS_VOICE_ID) ?? DEFAULT_ELEVENLABS_VOICE;

	const response = await fetchImpl(
		`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`,
		{
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"xi-api-key": apiKey,
			},
			body: JSON.stringify({
				text,
				model_id: env.ELEVENLABS_MODEL_ID ?? DEFAULT_ELEVENLABS_MODEL,
			}),
			redirect: "error",
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		},
	);

	if (!response.ok) throw new Error("Speech synthesis failed");

	const bytes = await readCappedBody(response);
	return Buffer.from(bytes).toString("base64");
}

async function synthesizeWithMiniMax(
	text: string,
	fetchImpl: typeof fetch,
	env: SpeechEnv,
): Promise<string> {
	const apiKey = env.MINIMAX_API_KEY;
	if (!apiKey) throw new Error("MiniMax is not configured");

	const { endpoint, model, voiceId } = getMiniMaxSpeechConfig(env);

	const response = await fetchImpl(endpoint, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${apiKey}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify(createMiniMaxSpeechRequest(text, model, voiceId)),
		redirect: "error",
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	});

	if (!response.ok) throw new Error("Speech synthesis failed");

	const body = new TextDecoder().decode(await readCappedBody(response));
	return parseMiniMaxSpeechResponse(JSON.parse(body));
}

/**
 * Authenticate, budget and validate before any provider is called, and answer with a generic
 * message when they are not: the provider's own error text and headers stay server-side.
 */
export async function synthesizeSpeech(
	text: unknown,
	deps: SpeechDependencies,
	env: SpeechEnv = process.env,
): Promise<SpeechResult> {
	const userId = await deps.userId();
	if (!userId) return { success: false, error: SPEECH_UNAUTHENTICATED };

	// Checked before the budget so a rejected input costs the user nothing.
	const normalized = normalizeSpeechText(text);
	if (!normalized) return { success: false, error: SPEECH_INVALID_INPUT };

	const allowed = await deps.consumeQuota(userId);
	if (!allowed) return { success: false, error: SPEECH_QUOTA_EXCEEDED };

	try {
		const audioData =
			speechProvider(env) === "minimax"
				? await synthesizeWithMiniMax(normalized, deps.fetch, env)
				: await synthesizeWithElevenLabs(normalized, deps.fetch, env);

		return { success: true, audioData, contentType: "audio/mpeg" };
	} catch (error) {
		console.error("Text-to-speech error:", error);
		return { success: false, error: SPEECH_FAILED };
	}
}
