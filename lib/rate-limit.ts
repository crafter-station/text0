import { redis } from "@/lib/redis";

export type RateLimitResult = {
	allowed: boolean;
	remaining: number;
	retryAfterSeconds: number;
};

/** One counter read-and-increment. Injected so the failure path is testable without a network. */
export type RateLimitStore = {
	consume: (key: string, windowSeconds: number) => Promise<number>;
};

export type RateLimitOptions = {
	key: string;
	/** Requests allowed per window. Non-positive or unparsable values fall back to 1. */
	limit: number;
	windowSeconds: number;
	/**
	 * Whether a broken counter should deny the request.
	 *
	 * Paid providers pass `true`: if the count cannot be read, the budget cannot be trusted, and the
	 * safe answer is to refuse rather than spend a provider key unbounded.
	 */
	failClosed?: boolean;
};

type Bucket = { count: number; expiresAt: number };

/** Counters when Upstash is not configured (local dev, tests, preview builds without Redis). */
const memory = new Map<string, Bucket>();

/** `INCR` and the first-write `EXPIRE` in one round trip, so a window cannot be left without one. */
const CONSUME_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return count
`;

export const redisStore: RateLimitStore = {
	consume: async (key, windowSeconds) => {
		const count = await redis.eval(
			CONSUME_SCRIPT,
			[key],
			[String(windowSeconds)],
		);
		const value = Number(count);
		if (!Number.isFinite(value)) {
			throw new Error("rate limit counter was not a number");
		}
		return value;
	},
};

/**
 * A configured limit, or the caller's default.
 *
 * Empty means "not set" rather than zero: a blank line in `.env` must not silently disable the
 * quota, and a negative or unparsable value is a typo rather than an instruction.
 */
export function resolveLimit(
	raw: string | undefined,
	fallback: number,
): number {
	if (raw === undefined) return fallback;
	const trimmed = raw.trim();
	if (trimmed === "") return fallback;
	const value = Number(trimmed);
	if (!Number.isFinite(value) || value < 1) return fallback;
	return Math.floor(value);
}

/**
 * What to answer when the counter cannot be read.
 *
 * Kept separate so the paid-provider policy is a value, not a branch buried in a catch block.
 */
export function rateLimitFailure(
	failClosed: boolean,
	limit: number,
	windowSeconds: number,
): RateLimitResult {
	return failClosed
		? { allowed: false, remaining: 0, retryAfterSeconds: windowSeconds }
		: { allowed: true, remaining: limit, retryAfterSeconds: 0 };
}

function consumeInMemory(
	key: string,
	limit: number,
	windowSeconds: number,
): RateLimitResult {
	const now = Date.now();
	const bucket = memory.get(key);

	if (!bucket || bucket.expiresAt <= now) {
		memory.set(key, { count: 1, expiresAt: now + windowSeconds * 1000 });
		return { allowed: true, remaining: limit - 1, retryAfterSeconds: 0 };
	}

	if (bucket.count >= limit) {
		return {
			allowed: false,
			remaining: 0,
			retryAfterSeconds: Math.max(
				1,
				Math.ceil((bucket.expiresAt - now) / 1000),
			),
		};
	}

	bucket.count += 1;
	return {
		allowed: true,
		remaining: limit - bucket.count,
		retryAfterSeconds: 0,
	};
}

function isRedisConfigured(): boolean {
	return Boolean(
		process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN,
	);
}

/**
 * Consume one request from a fixed window budget.
 *
 * With Upstash, one Lua call increments and expires atomically. Without it there is no shared
 * counter at all: the per-process map is a brake for local development, so a paid caller that
 * asked to fail closed is denied in production rather than counting against a budget that only
 * exists inside one instance. If the Lua call itself fails, the same policy applies.
 */
export async function consumeRateLimit(
	options: RateLimitOptions,
	store: RateLimitStore | null = isRedisConfigured() ? redisStore : null,
): Promise<RateLimitResult> {
	const { key, windowSeconds, failClosed = false } = options;
	const limit =
		Number.isFinite(options.limit) && options.limit >= 1
			? Math.floor(options.limit)
			: 1;

	if (!store) {
		if (process.env.NODE_ENV === "production") {
			// A per-instance counter is not a quota; keep it out of production entirely.
			if (failClosed) {
				console.error(
					"Rate limit store is not configured; denying a fail-closed request",
				);
				return rateLimitFailure(true, limit, windowSeconds);
			}
			return { allowed: true, remaining: limit, retryAfterSeconds: 0 };
		}
		return consumeInMemory(key, limit, windowSeconds);
	}

	try {
		const count = await store.consume(key, windowSeconds);
		if (!Number.isFinite(count)) throw new Error("counter was not a number");

		return {
			allowed: count <= limit,
			remaining: Math.max(0, limit - count),
			retryAfterSeconds: count <= limit ? 0 : windowSeconds,
		};
	} catch (error) {
		console.error("Rate limit check failed", error);
		return rateLimitFailure(failClosed, limit, windowSeconds);
	}
}

export function resetInMemoryRateLimits(): void {
	memory.clear();
}
