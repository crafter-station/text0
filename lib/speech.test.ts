import { describe, expect, test } from "bun:test";
import {
	MAX_SPEECH_TEXT_LENGTH,
	SPEECH_FAILED,
	SPEECH_INVALID_INPUT,
	SPEECH_QUOTA_EXCEEDED,
	SPEECH_UNAUTHENTICATED,
	type SpeechDependencies,
	getMiniMaxSpeechConfig,
	normalizeSpeechText,
	resolveRegion,
	speechProvider,
	synthesizeSpeech,
} from "./speech";

const AUDIO_HEX = Buffer.from("fake-mp3-bytes").toString("hex");

type Recorded = { url: string; init: RequestInit };

function harness(
	overrides: {
		response?: Response | (() => Response | Promise<Response>);
		userId?: string | null;
		remaining?: number;
	} = {},
) {
	const calls: Recorded[] = [];
	const deps: SpeechDependencies = {
		userId: async () =>
			overrides.userId === undefined ? "user-1" : overrides.userId,
		consumeQuota: async () => (overrides.remaining ?? 1) > 0,
		fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
			calls.push({ url: String(input), init: init ?? {} });
			if (overrides.response instanceof Response) return overrides.response;
			if (typeof overrides.response === "function") return overrides.response();
			return new Response(
				JSON.stringify({
					data: { audio: AUDIO_HEX, status: 2 },
					base_resp: { status_code: 0 },
				}),
				{ headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch,
	};

	return { deps, calls };
}

const minimaxEnv = {
	MINIMAX_SPEECH_ENABLED: "true",
	MINIMAX_API_KEY: "test-minimax-key",
	ELEVENLABS_API_KEY: "test-elevenlabs-key",
};

describe("input validation", () => {
	test("rejects anything that is not usable text", () => {
		expect(normalizeSpeechText("")).toBeNull();
		expect(normalizeSpeechText("   ")).toBeNull();
		expect(normalizeSpeechText(null)).toBeNull();
		expect(normalizeSpeechText(42)).toBeNull();
		expect(normalizeSpeechText(undefined)).toBeNull();
	});

	test("accepts text up to the limit and rejects one character more", () => {
		expect(normalizeSpeechText("hello")).toBe("hello");
		expect(normalizeSpeechText("  hello  ")).toBe("hello");
		expect(
			normalizeSpeechText("a".repeat(MAX_SPEECH_TEXT_LENGTH)),
		).toHaveLength(MAX_SPEECH_TEXT_LENGTH);
		expect(
			normalizeSpeechText("a".repeat(MAX_SPEECH_TEXT_LENGTH + 1)),
		).toBeNull();
	});
});

describe("provider selection", () => {
	test("ElevenLabs is the default", () => {
		expect(speechProvider({})).toBe("elevenlabs");
		expect(speechProvider({ MINIMAX_SPEECH_ENABLED: "" })).toBe("elevenlabs");
	});

	test("MiniMax has to be switched on explicitly", () => {
		expect(speechProvider({ MINIMAX_SPEECH_ENABLED: "true" })).toBe("minimax");
		expect(speechProvider({ MINIMAX_SPEECH_ENABLED: "1" })).toBe("minimax");
	});
});

describe("endpoint map", () => {
	test("only known regions are accepted", () => {
		expect(resolveRegion("cn")).toBe("cn");
		expect(resolveRegion("global")).toBe("global");
		expect(resolveRegion("evil.example")).toBe("global");
		expect(resolveRegion(undefined)).toBe("global");
	});

	test("the endpoint is fixed per region, ignore an arbitrary URL if one is set", () => {
		const env = {
			MINIMAX_SPEECH_REGION: "cn",
			MINIMAX_SPEECH_ENDPOINT: "https://attacker.example/v1/t2a_v2",
			MINIMAX_SPEECH_VOICE_ID: "voice id with spaces",
		};

		const config = getMiniMaxSpeechConfig(env);

		expect(config.endpoint).toBe("https://api.minimaxi.com/v1/t2a_v2");
		expect(config.voiceId).toBe("English_expressive_narrator");
	});
});

describe("synthesizeSpeech", () => {
	test("an unauthenticated request makes no provider call", async () => {
		const { deps, calls } = harness({ userId: null });

		const result = await synthesizeSpeech("hello", deps, minimaxEnv);

		expect(result).toEqual({ success: false, error: SPEECH_UNAUTHENTICATED });
		expect(calls).toHaveLength(0);
	});

	test("invalid input makes no provider call and spends no budget", async () => {
		let quotaChecks = 0;
		const { deps, calls } = harness();
		deps.consumeQuota = async () => {
			quotaChecks++;
			return true;
		};

		for (const input of [
			"",
			"   ",
			12,
			"a".repeat(MAX_SPEECH_TEXT_LENGTH + 1),
		]) {
			const result = await synthesizeSpeech(input, deps, minimaxEnv);
			expect(result).toEqual({ success: false, error: SPEECH_INVALID_INPUT });
		}

		expect(calls).toHaveLength(0);
		expect(quotaChecks).toBe(0);
	});

	test("a spent quota makes no provider call", async () => {
		const { deps, calls } = harness();
		deps.consumeQuota = async () => false;

		const result = await synthesizeSpeech("hello", deps, minimaxEnv);

		expect(result).toEqual({ success: false, error: SPEECH_QUOTA_EXCEEDED });
		expect(calls).toHaveLength(0);
	});

	test("a missing provider key makes no provider call and leaks nothing", async () => {
		const { deps, calls } = harness();

		for (const env of [{}, { MINIMAX_SPEECH_ENABLED: "true" }]) {
			const result = await synthesizeSpeech("hello", deps, env);
			expect(result).toEqual({ success: false, error: SPEECH_FAILED });
		}

		expect(calls).toHaveLength(0);
	});

	test("MiniMax returns base64 audio and forbids redirects", async () => {
		const { deps, calls } = harness();

		const result = await synthesizeSpeech("hello", deps, minimaxEnv);

		expect(result).toEqual({
			success: true,
			audioData: Buffer.from(AUDIO_HEX, "hex").toString("base64"),
			contentType: "audio/mpeg",
		});
		expect(calls).toHaveLength(1);
		expect(calls[0]?.url).toBe("https://api.minimax.io/v1/t2a_v2");
		expect(calls[0]?.init.redirect).toBe("error");
		expect(calls[0]?.init.signal).toBeDefined();
		expect(
			(calls[0]?.init.headers as Record<string, string>).Authorization,
		).toBe("Bearer test-minimax-key");
		expect(JSON.parse(String(calls[0]?.init.body)).text).toBe("hello");
	});

	test("ElevenLabs is used by default", async () => {
		const { deps, calls } = harness({
			response: new Response(new Uint8Array([1, 2, 3]), {
				headers: { "Content-Type": "audio/mpeg" },
			}),
		});

		const result = await synthesizeSpeech("hello", deps, {
			ELEVENLABS_API_KEY: "test-elevenlabs-key",
		});

		expect(result.success).toBe(true);
		expect(calls).toHaveLength(1);
		expect(calls[0]?.url).toContain(
			"https://api.elevenlabs.io/v1/text-to-speech/",
		);
		expect(calls[0]?.init.redirect).toBe("error");
		expect(
			(calls[0]?.init.headers as Record<string, string>)["xi-api-key"],
		).toBe("test-elevenlabs-key");
	});

	test("a redirected fetch is a failure, not a provider message", async () => {
		const { deps } = harness({
			response: () => {
				throw new TypeError("unexpected redirect");
			},
		});

		const result = await synthesizeSpeech("hello", deps, minimaxEnv);

		expect(result).toEqual({ success: false, error: SPEECH_FAILED });
	});

	test("an error response never echoes the provider's body", async () => {
		const { deps } = harness({
			response: new Response(
				JSON.stringify({ base_resp: { status_msg: "invalid api key sk-123" } }),
				{ status: 401 },
			),
		});

		const result = await synthesizeSpeech("hello", deps, minimaxEnv);

		expect(result).toEqual({ success: false, error: SPEECH_FAILED });
		expect(JSON.stringify(result)).not.toContain("sk-123");
	});

	test("an oversized stream is cancelled before it is fully read", async () => {
		let pulled = 0;
		let cancelled = false;
		const chunk = new Uint8Array(1024 * 1024);

		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulled += 1;
				controller.enqueue(chunk);
			},
			cancel() {
				cancelled = true;
			},
		});

		const { deps } = harness({ response: new Response(stream) });

		const result = await synthesizeSpeech("hello", deps, minimaxEnv);

		expect(result).toEqual({ success: false, error: SPEECH_FAILED });
		expect(cancelled).toBe(true);
		// 8 MiB cap over 1 MiB chunks, plus the stream's own prefetch: the read stops as soon as the
		// running total passes the cap instead of draining the body.
		expect(pulled).toBeLessThanOrEqual(10);
	});

	test("a declared oversize content-length is refused before reading", async () => {
		let pulled = 0;
		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulled += 1;
				controller.enqueue(new Uint8Array(1024));
			},
		});

		const { deps } = harness({
			response: new Response(stream, {
				headers: { "content-length": String(64 * 1024 * 1024) },
			}),
		});

		const result = await synthesizeSpeech("hello", deps, minimaxEnv);

		expect(result).toEqual({ success: false, error: SPEECH_FAILED });
		// Refused from the header alone; the one pull is the stream's prefetch, not a read.
		expect(pulled).toBeLessThanOrEqual(1);
	});
});
