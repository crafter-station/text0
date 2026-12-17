import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	type RateLimitStore,
	consumeRateLimit,
	rateLimitFailure,
	resetInMemoryRateLimits,
	resolveLimit,
} from "./rate-limit";

const originalNodeEnv = process.env.NODE_ENV;

beforeEach(() => {
	resetInMemoryRateLimits();
});

afterEach(() => {
	Object.assign(process.env, { NODE_ENV: originalNodeEnv });
});

describe("resolveLimit", () => {
	test("an unset or blank variable keeps the default", () => {
		expect(resolveLimit(undefined, 20)).toBe(20);
		expect(resolveLimit("", 20)).toBe(20);
		expect(resolveLimit("   ", 20)).toBe(20);
		expect(resolveLimit("\t", 20)).toBe(20);
	});

	test("negative, zero and unparsable values fall back instead of disabling the quota", () => {
		for (const value of ["0", "-1", "-0.5", "abc", "1e", "NaN", "Infinity"]) {
			expect(resolveLimit(value, 20)).toBe(20);
		}
	});

	test("a positive value is used, floored", () => {
		expect(resolveLimit("5", 20)).toBe(5);
		expect(resolveLimit(" 7 ", 20)).toBe(7);
		expect(resolveLimit("3.9", 20)).toBe(3);
	});
});

describe("consumeRateLimit without Redis", () => {
	test("allows up to the limit and then refuses", async () => {
		const options = { key: "k", limit: 2, windowSeconds: 60 };

		expect((await consumeRateLimit(options, null)).allowed).toBe(true);
		expect((await consumeRateLimit(options, null)).allowed).toBe(true);
		const third = await consumeRateLimit(options, null);

		expect(third.allowed).toBe(false);
		expect(third.retryAfterSeconds).toBeGreaterThan(0);
	});

	test("counters are per key", async () => {
		await consumeRateLimit({ key: "a", limit: 1, windowSeconds: 60 }, null);
		await consumeRateLimit({ key: "a", limit: 1, windowSeconds: 60 }, null);

		const other = await consumeRateLimit(
			{ key: "b", limit: 1, windowSeconds: 60 },
			null,
		);

		expect(other.allowed).toBe(true);
	});
});

describe("consumeRateLimit with a store", () => {
	function countingStore(count: number): RateLimitStore {
		return { consume: async () => count };
	}

	test("uses the store's count for the decision", async () => {
		const all = await consumeRateLimit(
			{ key: "k", limit: 3, windowSeconds: 60 },
			countingStore(3),
		);
		const over = await consumeRateLimit(
			{ key: "k", limit: 3, windowSeconds: 60 },
			countingStore(4),
		);

		expect(all.allowed).toBe(true);
		expect(over.allowed).toBe(false);
	});

	test("a grammar-less count is treated as a failure", async () => {
		const store: RateLimitStore = {
			consume: async () => Number.NaN,
		};

		const result = await consumeRateLimit(
			{ key: "k", limit: 3, windowSeconds: 60, failClosed: true },
			store,
		);

		expect(result.allowed).toBe(false);
	});

	test("paid callers fail closed when the store errors", async () => {
		const store: RateLimitStore = {
			consume: async () => {
				throw new Error("redis down");
			},
		};

		const result = await consumeRateLimit(
			{ key: "k", limit: 5, windowSeconds: 60, failClosed: true },
			store,
		);

		expect(result.allowed).toBe(false);
		expect(result.retryAfterSeconds).toBe(60);
	});

	test("non-paid callers fail open when the store errors", async () => {
		const store: RateLimitStore = {
			consume: async () => {
				throw new Error("redis down");
			},
		};

		const result = await consumeRateLimit(
			{ key: "k", limit: 5, windowSeconds: 60 },
			store,
		);

		expect(result.allowed).toBe(true);
	});
});

describe("rateLimitFailure", () => {
	test("closed means refused, open means allowed", () => {
		expect(rateLimitFailure(true, 5, 60)).toEqual({
			allowed: false,
			remaining: 0,
			retryAfterSeconds: 60,
		});
		expect(rateLimitFailure(false, 5, 60)).toEqual({
			allowed: true,
			remaining: 5,
			retryAfterSeconds: 0,
		});
	});
});

describe("in production without Redis", () => {
	const paid = {
		key: "atlascloud:user-1",
		limit: 20,
		windowSeconds: 60,
		failClosed: true,
	};

	test("a fail-closed request is denied instead of counting in memory", async () => {
		Object.assign(process.env, { NODE_ENV: "production" });

		const result = await consumeRateLimit(paid, null);

		expect(result.allowed).toBe(false);
		expect(result.retryAfterSeconds).toBe(60);

		// Repeated attempts stay denied: nothing is being counted anywhere.
		for (let i = 0; i < 3; i++) {
			expect((await consumeRateLimit(paid, null)).allowed).toBe(false);
		}
	});

	test("a limit that does not fail closed is left alone in production", async () => {
		Object.assign(process.env, { NODE_ENV: "production" });

		const result = await consumeRateLimit(
			{ key: "cheap", limit: 5, windowSeconds: 60 },
			null,
		);

		expect(result.allowed).toBe(true);
	});

	test("the in-memory counter is only used off production", async () => {
		Object.assign(process.env, { NODE_ENV: "test" });

		const once = await consumeRateLimit(
			{ key: "local", limit: 1, windowSeconds: 60 },
			null,
		);
		const twice = await consumeRateLimit(
			{ key: "local", limit: 1, windowSeconds: 60 },
			null,
		);

		expect(once.allowed).toBe(true);
		expect(twice.allowed).toBe(false);
	});
});
