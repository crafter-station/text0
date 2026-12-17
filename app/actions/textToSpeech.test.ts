import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { resetInMemoryRateLimits } from "@/lib/rate-limit";
import { SPEECH_QUOTA_EXCEEDED, SPEECH_UNAUTHENTICATED } from "@/lib/speech";
import { createTextToSpeechAction } from "@/lib/speech-action";

const originalFetch = globalThis.fetch;
const originalEnv = {
	MINIMAX_SPEECH_ENABLED: process.env.MINIMAX_SPEECH_ENABLED,
	MINIMAX_API_KEY: process.env.MINIMAX_API_KEY,
	EMPTY_TEST_KEY: process.env.EMPTY_TEST_KEY,
};

const calls: string[] = [];
const audioHex = Buffer.from("fake-mp3-bytes").toString("hex");

globalThis.fetch = (async (input: RequestInfo | URL) => {
	calls.push(String(input));
	return new Response(
		JSON.stringify({
			data: { audio: audioHex, status: 2 },
			base_resp: { status_code: 0 },
		}),
		{ headers: { "Content-Type": "application/json" } },
	);
}) as typeof fetch;

afterAll(() => {
	globalThis.fetch = originalFetch;
	for (const [key, value] of Object.entries(originalEnv)) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
});

beforeEach(() => {
	resetInMemoryRateLimits();
	calls.length = 0;
	process.env.MINIMAX_SPEECH_ENABLED = "true";
	process.env.MINIMAX_API_KEY = "test-minimax-key";
});

/** The action's wiring, built the way the `"use server"` module builds it. */
function actionFor(
	userId: string | null,
	fetchImpl: typeof fetch = globalThis.fetch,
) {
	return createTextToSpeechAction({
		currentUserId: async () => userId,
		fetch: fetchImpl,
	});
}

describe("textToSpeech as a server action", () => {
	test("an unauthenticated request calls no provider", async () => {
		const result = await actionFor(null)("hello");

		expect(result).toEqual({ success: false, error: SPEECH_UNAUTHENTICATED });
		expect(calls).toHaveLength(0);
	});

	test("a signed-in request reaches the provider once", async () => {
		const result = await actionFor("user-1")("hello");

		expect(result.success).toBe(true);
		expect(calls).toEqual(["https://api.minimax.io/v1/t2a_v2"]);
	});

	test("the per-user budget stops the eleventh request in a minute", async () => {
		const textToSpeech = actionFor("user-1");

		const results = [];
		for (let i = 0; i < 11; i++) {
			results.push(await textToSpeech("hello"));
		}

		expect(results.slice(0, 10).every((result) => result.success)).toBe(true);
		expect(results.at(-1)).toEqual({
			success: false,
			error: SPEECH_QUOTA_EXCEEDED,
		});
		expect(calls).toHaveLength(10);
	});

	test("budgets are per user", async () => {
		for (let i = 0; i < 10; i++) {
			await actionFor("user-1")("hello");
		}

		const result = await actionFor("user-2")("hello");

		expect(result.success).toBe(true);
	});
});
