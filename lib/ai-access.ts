import {
	ATLASCLOUD_ALLOWED_MODELS,
	isAllowedAtlasCloudModel,
	isAtlasCloudConfigured,
	isAtlasCloudModel,
} from "@/lib/atlascloud";
import {
	MARTLLM_ALLOWED_MODELS,
	isAllowedMartLLMModel,
	isMartLLMConfigured,
	isMartLLMModel,
} from "@/lib/martllm";
import { consumeRateLimit, resolveLimit } from "@/lib/rate-limit";

/** Requests per user per minute against the server's Atlas key. */
const ATLAS_CLOUD_REQUESTS_PER_MINUTE = resolveLimit(
	process.env.ATLASCLOUD_REQUESTS_PER_MINUTE,
	20,
);

/** Requests per user per minute against the server's MartLLM key. */
const MARTLLM_REQUESTS_PER_MINUTE = resolveLimit(
	process.env.MARTLLM_REQUESTS_PER_MINUTE,
	20,
);

export type Denied = {
	status: number;
	error: string;
	headers?: Record<string, string>;
};

export type DispatchDecision = { ok: true } | { ok: false; denied: Denied };

const notAvailable: Denied = { status: 400, error: "Model is not available" };

/** A provider billed to this server's own key, which every route gates the same way. */
type HostedProvider = {
	name: string;
	budgetKey: string;
	requestsPerMinute: number;
	allowedModels: readonly string[];
	routes: (modelId: string) => boolean;
	isAllowed: (modelId: string) => boolean;
	isConfigured: () => boolean;
};

const atlasCloudProvider: HostedProvider = {
	name: "Atlas Cloud",
	budgetKey: "atlascloud",
	requestsPerMinute: ATLAS_CLOUD_REQUESTS_PER_MINUTE,
	allowedModels: ATLASCLOUD_ALLOWED_MODELS,
	routes: isAtlasCloudModel,
	isAllowed: isAllowedAtlasCloudModel,
	isConfigured: isAtlasCloudConfigured,
};

const martLLMProvider: HostedProvider = {
	name: "MartLLM",
	budgetKey: "martllm",
	requestsPerMinute: MARTLLM_REQUESTS_PER_MINUTE,
	allowedModels: MARTLLM_ALLOWED_MODELS,
	routes: isMartLLMModel,
	isAllowed: isAllowedMartLLMModel,
	isConfigured: isMartLLMConfigured,
};

/**
 * Decide whether a request may reach a hosted provider before anything is dispatched.
 *
 * Every caller runs the same three checks in the same order — allowlist, configuration, budget —
 * so no route can hand a request to the provider while the others would have refused it.
 */
async function authorizeHosted(
	provider: HostedProvider,
	modelId: string,
	userId: string,
): Promise<DispatchDecision> {
	if (!provider.routes(modelId)) return { ok: true };

	if (!provider.isAllowed(modelId)) {
		return {
			ok: false,
			denied: {
				...notAvailable,
				error: `Model is not available. ${provider.name} supports: ${provider.allowedModels.join(", ")}`,
			},
		};
	}

	if (!provider.isConfigured()) {
		return { ok: false, denied: notAvailable };
	}

	const budget = await consumeRateLimit({
		key: `${provider.budgetKey}:${userId}`,
		limit: provider.requestsPerMinute,
		windowSeconds: 60,
		// The provider is billed to this server's key, so an unreadable budget means no request.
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

export function authorizeAtlasCloud(
	modelId: string,
	userId: string,
): Promise<DispatchDecision> {
	return authorizeHosted(atlasCloudProvider, modelId, userId);
}

export function authorizeMartLLM(
	modelId: string,
	userId: string,
): Promise<DispatchDecision> {
	return authorizeHosted(martLLMProvider, modelId, userId);
}

/**
 * The gate every route runs: whichever hosted provider the id routes to decides, and an id that
 * routes to none passes untouched. Prefixes are distinct, so at most one provider applies.
 */
export async function authorizeHostedModel(
	modelId: string,
	userId: string,
): Promise<DispatchDecision> {
	for (const provider of [atlasCloudProvider, martLLMProvider]) {
		if (provider.routes(modelId)) {
			return authorizeHosted(provider, modelId, userId);
		}
	}
	return { ok: true };
}
