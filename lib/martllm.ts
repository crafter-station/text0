import { MARTLLM_MODEL_PREFIX, isMartLLMModel } from "@/lib/models";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModelV1 } from "ai";

const MARTLLM_BASE_URL = "https://api.martllm.com/v1";

export { isMartLLMModel };

/**
 * The models this deployment will send to MartLLM.
 *
 * Same boundary as Atlas Cloud: the picker is a suggestion, and the request body can name any
 * string, so only the ids listed here may spend the server's MartLLM key.
 */
export const MARTLLM_ALLOWED_MODELS = [
	"martllm/deepseek/deepseek-v4.1-flash",
] as const;

export function isAllowedMartLLMModel(modelId: string): boolean {
	return (MARTLLM_ALLOWED_MODELS as readonly string[]).includes(modelId);
}

export function isMartLLMConfigured(): boolean {
	return Boolean(process.env.MARTLLM_API_KEY);
}

/** The provider for an allowlisted model. Callers check {@link isMartLLMConfigured} first. */
export function martLLM(modelId: string): LanguageModelV1 {
	if (!isAllowedMartLLMModel(modelId)) {
		throw new Error("MartLLM model is not available");
	}

	const apiKey = process.env.MARTLLM_API_KEY;
	if (!apiKey) {
		throw new Error("MartLLM is not configured");
	}

	const provider = createOpenAI({
		apiKey,
		baseURL: MARTLLM_BASE_URL,
	});

	return provider(modelId.slice(MARTLLM_MODEL_PREFIX.length));
}
