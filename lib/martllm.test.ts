import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { authorizeHostedModel, authorizeMartLLM } from "./ai-access";
import {
	MARTLLM_ALLOWED_MODELS,
	isAllowedMartLLMModel,
	isMartLLMConfigured,
	isMartLLMModel,
	martLLM,
} from "./martllm";
import { models } from "./models";
import { resetInMemoryRateLimits } from "./rate-limit";

const MODEL = "martllm/anthropic/claude-haiku-4.5";
const originalMartKey = process.env.MARTLLM_API_KEY;
const originalAtlasKey = process.env.ATLASCLOUD_API_KEY;

function restore(name: string, value: string | undefined) {
	if (value === undefined) {
		delete process.env[name];
	} else process.env[name] = value;
}

beforeEach(() => {
	// biome-ignore lint/performance/noDelete: must truly unset so the SDK sees no key
	delete process.env.MARTLLM_API_KEY;
	// biome-ignore lint/performance/noDelete: must truly unset so the SDK sees no key
	delete process.env.ATLASCLOUD_API_KEY;
	resetInMemoryRateLimits();
});

afterEach(() => {
	restore("MARTLLM_API_KEY", originalMartKey);
	restore("ATLASCLOUD_API_KEY", originalAtlasKey);
});

describe("the MartLLM allowlist", () => {
	test("is the one picker entry routed to MartLLM", () => {
		expect([...MARTLLM_ALLOWED_MODELS]).toEqual([MODEL]);
		expect(
			models.filter((entry) => isMartLLMModel(entry.id)).map((e) => e.id),
		).toEqual([MODEL]);
	});

	test("the prefix routes, the allowlist decides", () => {
		for (const id of [
			"martllm/",
			"martllm/anthropic",
			"martllm/anthropic/claude-opus-5.6",
			`${MODEL}-extra`,
		]) {
			expect(isMartLLMModel(id)).toBe(true);
			expect(isAllowedMartLLMModel(id)).toBe(false);
		}
		for (const id of ["claude-3-5-haiku-latest", "", null, undefined]) {
			expect(isMartLLMModel(id)).toBe(false);
		}
	});

	test("the key is what turns it on", () => {
		expect(isMartLLMConfigured()).toBe(false);
		process.env.MARTLLM_API_KEY = "test-martllm-key";
		expect(isMartLLMConfigured()).toBe(true);
	});

	test("no model is built without a key or outside the allowlist", () => {
		expect(() => martLLM(MODEL)).toThrow("MartLLM is not configured");
		process.env.MARTLLM_API_KEY = "test-martllm-key";
		expect(() => martLLM("martllm/anthropic/claude-opus-5.6")).toThrow(
			"MartLLM model is not available",
		);
		expect(martLLM(MODEL).modelId).toBe("anthropic/claude-haiku-4.5");
	});
});

describe("authorizeMartLLM", () => {
	test("names the supported model when another martllm id is asked", async () => {
		process.env.MARTLLM_API_KEY = "test-martllm-key";
		const decision = await authorizeMartLLM(
			"martllm/anthropic/claude-opus-5.6",
			"user-1",
		);
		if (decision.ok) throw new Error("expected refusal");
		expect(decision.denied.status).toBe(400);
		expect(decision.denied.error).toContain(`MartLLM supports: ${MODEL}`);
	});

	test("refuses without a server key", async () => {
		const decision = await authorizeMartLLM(MODEL, "user-1");
		if (decision.ok) throw new Error("expected refusal");
		expect(decision.denied.status).toBe(400);
	});

	test("the minute's budget is per user and its own", async () => {
		process.env.MARTLLM_API_KEY = "test-martllm-key";
		process.env.ATLASCLOUD_API_KEY = "test-atlas-key";

		for (let i = 0; i < 20; i++) {
			expect((await authorizeMartLLM(MODEL, "user-1")).ok).toBe(true);
		}
		const spent = await authorizeMartLLM(MODEL, "user-1");
		if (spent.ok) throw new Error("expected refusal");
		expect(spent.denied.status).toBe(429);
		expect(spent.denied.headers?.["Retry-After"]).toBeDefined();

		// Another user, and the same user's Atlas budget, are untouched.
		expect((await authorizeMartLLM(MODEL, "user-2")).ok).toBe(true);
		expect(
			(await authorizeHostedModel("atlascloud/openai/gpt-5.4-mini", "user-1"))
				.ok,
		).toBe(true);
	});
});

describe("authorizeHostedModel", () => {
	test("passes ids no hosted provider routes", async () => {
		expect(await authorizeHostedModel("gpt-4o-mini", "user-1")).toEqual({
			ok: true,
		});
		expect(await authorizeHostedModel("", "user-1")).toEqual({ ok: true });
	});

	test("sends each prefix to its own provider's checks", async () => {
		process.env.MARTLLM_API_KEY = "test-martllm-key";

		expect(await authorizeHostedModel(MODEL, "user-1")).toEqual({ ok: true });
		// Atlas has no key here, so its allowlisted id is still refused.
		const atlas = await authorizeHostedModel(
			"atlascloud/openai/gpt-5.4-mini",
			"user-1",
		);
		expect(atlas.ok).toBe(false);
	});
});
