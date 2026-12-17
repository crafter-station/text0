import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { authorizeAtlasCloud } from "./ai-access";
import {
	ATLASCLOUD_ALLOWED_MODELS,
	atlasCloud,
	isAllowedAtlasCloudModel,
	isAtlasCloudConfigured,
	isAtlasCloudModel,
} from "./atlascloud";
import { resetInMemoryRateLimits } from "./rate-limit";

const originalKey = process.env.ATLASCLOUD_API_KEY;

beforeEach(() => {
	// biome-ignore lint/performance/noDelete: must truly unset so the SDK sees no key
	delete process.env.ATLASCLOUD_API_KEY;
	resetInMemoryRateLimits();
});

afterEach(() => {
	if (originalKey === undefined) {
		// biome-ignore lint/performance/noDelete: must truly unset so the SDK sees no key
		delete process.env.ATLASCLOUD_API_KEY;
	} else process.env.ATLASCLOUD_API_KEY = originalKey;
});

describe("the Atlas allowlist", () => {
	test("offers exactly one model", () => {
		expect([...ATLASCLOUD_ALLOWED_MODELS]).toEqual([
			"atlascloud/openai/gpt-5.4-mini",
		]);
	});

	test("routes only ids with the prefix", () => {
		expect(isAtlasCloudModel("atlascloud/openai/gpt-5.4-mini")).toBe(true);
		expect(isAtlasCloudModel("gpt-4o-mini")).toBe(false);
		expect(isAtlasCloudModel("")).toBe(false);
		expect(isAtlasCloudModel(null)).toBe(false);
		expect(isAtlasCloudModel(undefined)).toBe(false);
	});

	test("refuses every other Atlas id", () => {
		for (const model of [
			"atlascloud/openai/gpt-5",
			"atlascloud/anthropic/claude-sonnet-4",
			"atlascloud/openai",
			"atlascloud/",
			"atlascloud/openai/gpt-5.4-mini-extra",
		]) {
			expect(isAtlasCloudModel(model)).toBe(true);
			expect(isAllowedAtlasCloudModel(model)).toBe(false);
		}
	});
});

describe("configuration", () => {
	test("reports the server key", () => {
		expect(isAtlasCloudConfigured()).toBe(false);
		process.env.ATLASCLOUD_API_KEY = "test-atlas-key";
		expect(isAtlasCloudConfigured()).toBe(true);
	});

	test("building a model without a key fails instead of calling Atlas", () => {
		expect(() => atlasCloud("atlascloud/openai/gpt-5.4-mini")).toThrow(
			"not configured",
		);
	});

	test("building a model outside the allowlist fails even with a key", () => {
		process.env.ATLASCLOUD_API_KEY = "test-atlas-key";
		expect(() => atlasCloud("atlascloud/openai/gpt-5")).toThrow(
			"not available",
		);
	});
});

describe("authorizeAtlasCloud", () => {
	test("lets non-Atlas models through untouched", async () => {
		expect(await authorizeAtlasCloud("gpt-4o-mini", "user-1")).toEqual({
			ok: true,
		});
		expect(await authorizeAtlasCloud("", "user-1")).toEqual({ ok: true });
	});

	test("refuses an id outside the allowlist before dispatching", async () => {
		process.env.ATLASCLOUD_API_KEY = "test-atlas-key";

		const decision = await authorizeAtlasCloud(
			"atlascloud/openai/gpt-5",
			"user-1",
		);

		expect(decision.ok).toBe(false);
		if (decision.ok) throw new Error("expected refusal");
		expect(decision.denied.status).toBe(400);
	});

	test("refuses when the server has no Atlas key", async () => {
		const decision = await authorizeAtlasCloud(
			"atlascloud/openai/gpt-5.4-mini",
			"user-1",
		);

		expect(decision.ok).toBe(false);
		if (decision.ok) throw new Error("expected refusal");
		expect(decision.denied.status).toBe(400);
	});

	test("allows the one allowlisted model once a key is configured", async () => {
		process.env.ATLASCLOUD_API_KEY = "test-atlas-key";

		expect(
			await authorizeAtlasCloud("atlascloud/openai/gpt-5.4-mini", "user-1"),
		).toEqual({ ok: true });
	});

	test("stops a user who spends the minute's budget", async () => {
		process.env.ATLASCLOUD_API_KEY = "test-atlas-key";

		const decisions = [];
		for (let i = 0; i < 21; i++) {
			decisions.push(
				await authorizeAtlasCloud("atlascloud/openai/gpt-5.4-mini", "user-1"),
			);
		}

		expect(decisions.slice(0, 20).every((decision) => decision.ok)).toBe(true);
		const last = decisions.at(-1);
		expect(last?.ok).toBe(false);
		if (!last || last.ok) throw new Error("expected refusal");
		expect(last.denied.status).toBe(429);
		expect(last.denied.headers?.["Retry-After"]).toBeDefined();
	});

	test("budgets are per user", async () => {
		process.env.ATLASCLOUD_API_KEY = "test-atlas-key";

		for (let i = 0; i < 20; i++) {
			await authorizeAtlasCloud("atlascloud/openai/gpt-5.4-mini", "user-1");
		}

		expect(
			await authorizeAtlasCloud("atlascloud/openai/gpt-5.4-mini", "user-2"),
		).toEqual({ ok: true });
	});
});
