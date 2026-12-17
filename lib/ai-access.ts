import {
	ATLASCLOUD_ALLOWED_MODELS,
	isAllowedAtlasCloudModel,
	isAtlasCloudConfigured,
	isAtlasCloudModel,
} from "@/lib/atlascloud";
import { consumeRateLimit, resolveLimit } from "@/lib/rate-limit";

/** Requests per user per minute against the server's Atlas key. */
const ATLAS_CLOUD_REQUESTS_PER_MINUTE = resolveLimit(
	process.env.ATLASCLOUD_REQUESTS_PER_MINUTE,
	20,
);

export type Denied = {
	status: number;
	error: string;
	headers?: Record<string, string>;
};

export type DispatchDecision = { ok: true } | { ok: false; denied: Denied };

const notAvailable: Denied = { status: 400, error: "Model is not available" };

/**
 * Decide whether a request may reach Atlas before anything is dispatched.
 *
 * Every caller runs the same three checks in the same order — allowlist, configuration, budget —
 * so no route can hand a request to the provider while the others would have refused it.
 */
export async function authorizeAtlasCloud(
	modelId: string,
	userId: string,
): Promise<DispatchDecision> {
	if (!isAtlasCloudModel(modelId)) return { ok: true };

	if (!isAllowedAtlasCloudModel(modelId)) {
		return {
			ok: false,
			denied: {
				...notAvailable,
				error: `Model is not available. Atlas Cloud supports: ${ATLASCLOUD_ALLOWED_MODELS.join(", ")}`,
			},
		};
	}

	if (!isAtlasCloudConfigured()) {
		return { ok: false, denied: notAvailable };
	}

	const budget = await consumeRateLimit({
		key: `atlascloud:${userId}`,
		limit: ATLAS_CLOUD_REQUESTS_PER_MINUTE,
		windowSeconds: 60,
		// Atlas is billed to this server's key, so an unreadable budget means no request.
		failClosed: true,
	});

	if (!budget.allowed) {
		return {
			ok: false,
			denied: {
				status: 429,
				error: "Too many requests. Try again in a moment.",
				headers: { "Retry-After": String(budget.retryAfterSeconds) },
			},
		};
	}

	return { ok: true };
}
