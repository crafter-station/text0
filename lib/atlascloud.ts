import { ATLASCLOUD_MODEL_PREFIX, isAtlasCloudModel } from "@/lib/models";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModelV1 } from "ai";

const ATLASCLOUD_BASE_URL = "https://api.atlascloud.ai/v1";

export { isAtlasCloudModel };

/**
 * The models this deployment will send to Atlas.
 *
 * The picker is a suggestion, not a boundary: a request body can name any string, and the provider
 * it reaches is chosen on the server. An allowlist here is what stops one user's request from
 * spending the server's Atlas key on a model nobody chose to offer.
 */
export const ATLASCLOUD_ALLOWED_MODELS = [
	"atlascloud/openai/gpt-5.4-mini",
] as const;

export function isAllowedAtlasCloudModel(modelId: string): boolean {
	return (ATLASCLOUD_ALLOWED_MODELS as readonly string[]).includes(modelId);
}

export function isAtlasCloudConfigured(): boolean {
	return Boolean(process.env.ATLASCLOUD_API_KEY);
}

/** The provider for an allowlisted model. Callers check {@link isAtlasCloudConfigured} first. */
export function atlasCloud(modelId: string): LanguageModelV1 {
	if (!isAllowedAtlasCloudModel(modelId)) {
		throw new Error("Atlas Cloud model is not available");
	}

	const apiKey = process.env.ATLASCLOUD_API_KEY;
	if (!apiKey) {
		throw new Error("Atlas Cloud is not configured");
	}

	const provider = createOpenAI({
		apiKey,
		baseURL: ATLASCLOUD_BASE_URL,
	});

	return provider(modelId.slice(ATLASCLOUD_MODEL_PREFIX.length));
}
