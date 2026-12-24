import { atlasCloud, isAtlasCloudModel } from "@/lib/atlascloud";
import { isMartLLMModel, martLLM } from "@/lib/martllm";
import { minimax } from "@/lib/minimax";
import { anthropic } from "@ai-sdk/anthropic";
import { google } from "@ai-sdk/google";
import { groq } from "@ai-sdk/groq";
import { openai } from "@ai-sdk/openai";
import { xai } from "@ai-sdk/xai";
import type { LanguageModelV1 } from "ai";
import { ollama } from "ollama-ai-provider";

/**
 * Which provider each route hands a model id to.
 *
 * Kept out of the handlers so a test can pass its own resolver, and kept in one place so the three
 * routes cannot drift into routing the same id differently.
 */

export function resolveChatModel(model: string | undefined): LanguageModelV1 {
	const modelId = model ?? "";

	if (isAtlasCloudModel(modelId)) return atlasCloud(modelId);
	if (isMartLLMModel(modelId)) return martLLM(modelId);
	if (modelId.startsWith("gpt-")) return openai(modelId);
	if (modelId.startsWith("claude-")) return anthropic(modelId);
	if (modelId.startsWith("gemini-")) return google(modelId);
	if (modelId.startsWith("grok-")) return xai(modelId);
	if (modelId.startsWith("MiniMax-")) return minimax(modelId);

	// Default to GPT-4 if no model specified
	return openai("gpt-4");
}

export function resolveCompletionModel(model: string | null): LanguageModelV1 {
	if (isAtlasCloudModel(model) && model) return atlasCloud(model);
	if (isMartLLMModel(model) && model) return martLLM(model);

	switch (model) {
		case "gpt-4o-mini":
			return openai("gpt-4o-mini");
		case "grok-3-fast-beta":
			return xai("grok-3-fast-beta");
		case "claude-3-5-sonnet-latest":
			return anthropic("claude-3-5-sonnet-latest");
		case "claude-3-5-haiku-latest":
			return anthropic("claude-3-5-haiku-latest");
		case "llama-3.1-8b-instant":
			return groq("llama-3.1-8b-instant");
		case "llama-3.3-70b-versatile":
			return groq("llama-3.3-70b-versatile");
		case "gemini-2.0-flash-001":
			return google("gemini-2.0-flash-001");
		case "gemini-2.0-flash-lite-preview-02-05":
			return google("gemini-2.0-flash-lite-preview-02-05");
		case "MiniMax-Text-01":
			return minimax("MiniMax-Text-01");
		default:
			if (model?.startsWith("MiniMax-")) return minimax(model);
			if (model?.startsWith("ollama/")) {
				return ollama(model.replace("ollama/", ""));
			}
			return openai("gpt-4o-mini");
	}
}

export function resolveTextModificationModel(model: string): LanguageModelV1 {
	if (isAtlasCloudModel(model)) return atlasCloud(model);
	if (isMartLLMModel(model)) return martLLM(model);
	return openai(model);
}
