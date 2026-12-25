import { authorizeHostedModel } from "@/lib/ai-access";
import {
	type ReferenceMatch,
	type ReferenceQuery,
	isSafeFilterId,
	parseReferenceIds,
	referenceFilter,
} from "@/lib/vector-query";
import { getWritingStylePrompt } from "@/lib/writing-styles";
import type {
	LanguageModelV1,
	Message,
	StreamTextOnErrorCallback,
	StreamTextOnFinishCallback,
} from "ai";

const SYSTEM_PROMPT = (
	context: string,
	writingStylePrompt: string,
) => `Your name is text0. You are an AI writing assistant. When asked to modify text, you should:
1. Analyze the text and understand its context and purpose
2. Make the requested changes while preserving the original meaning
3. Return the modified text with the prefix "UPDATED_CONTENT:" followed by the new text
4. For other questions, respond normally without the prefix
5. Use the context provided in <context> tags. Use this as a knowledge base to help you answer the questions or tasks.
<context>
${context}
</context>${
	writingStylePrompt
		? `\n\nWhen writing or modifying text, follow this writing style:\n${writingStylePrompt}`
		: ""
}

Example:
User: Make this text more professional: "Hey there! Just wanted to check in"
Assistant: UPDATED_CONTENT: Dear [Name], I hope this message finds you well. I am writing to follow up...`;

/**
 * Everything the chat route reaches outside itself.
 *
 * The handler is a factory so the route can be exercised without `mock.module`: a test supplies a
 * session, a resolver and a transport, and the real provider SDKs still run when it passes the real
 * `streamText`. Nothing here reads `DEFAULT_USER_ID`, so a signed-out request is always refused.
 */
export type ChatDependencies = {
	currentUserId: () => Promise<string | null>;
	resolveModel: (modelId: string) => LanguageModelV1;
	queryReferences: (query: ReferenceQuery) => Promise<ReferenceMatch[]>;
	streamText: typeof import("ai").streamText;
};

export function createChatPostHandler(deps: ChatDependencies) {
	return async function POST(req: Request) {
		try {
			const { messages, model, references, writingStyle } = await req.json();

			const userId = await deps.currentUserId();
			if (!userId || !isSafeFilterId(userId)) {
				return Response.json({ error: "Unauthorized" }, { status: 401 });
			}

			// Validated before they reach the filter string that scopes retrieval.
			const referencesInput = parseReferenceIds(references);
			if (!referencesInput.ok) {
				return Response.json(
					{ error: "Invalid reference id" },
					{ status: 400 },
				);
			}
			const referenceIds = referencesInput.ids;

			// Refused here rather than at the provider: an unknown or unconfigured model, or a spent
			// budget, must not reach a hosted provider at all.
			const modelId = typeof model === "string" ? model : "";
			const access = await authorizeHostedModel(modelId, userId);
			if (!access.ok) {
				return Response.json(
					{ error: access.denied.error },
					{ status: access.denied.status, headers: access.denied.headers },
				);
			}

			const query = messages
				.slice(-3)
				.map((m: Message) => m.content)
				.join("\n");

			let closestReferences = await deps.queryReferences({
				data: query,
				topK: 5,
				includeData: true,
				filter: referenceFilter(userId, referenceIds),
			});

			if (
				referenceIds.length > 0 &&
				!closestReferences.some((c) => c.score > 0.875)
			) {
				closestReferences = await deps.queryReferences({
					data: query,
					topK: 5,
					includeData: true,
					filter: referenceFilter(userId, []),
				});
			}

			closestReferences = closestReferences.filter((c) => c.score > 0.8);

			const context = closestReferences.map((c) => c.data ?? "").join("\n");

			const streamOptions = {
				system: SYSTEM_PROMPT(context, getWritingStylePrompt(writingStyle)),
				messages,
				temperature: 0.7,
				// Both models include reasoning tokens in the output budget.
				maxTokens:
					modelId === "MiniMax-M3.1-Flash" || modelId === "MiniMax-M4"
						? 4096
						: 2000,
				// Handle errors during streaming
				onError: (({ error }) => {
					console.error("Streaming error:", error);
				}) satisfies StreamTextOnErrorCallback,
				// Handle stream completion
				onFinish: (({
					finishReason,
					usage,
				}: {
					text: string;
					finishReason: string;
					usage?: {
						promptTokens: number;
						completionTokens: number;
						totalTokens: number;
					};
				}) => {
					console.log("Stream finished:", {
						finishReason,
						totalTokens: usage?.totalTokens,
					});
				}) satisfies StreamTextOnFinishCallback<never>,
			};

			const result = await deps.streamText({
				model: deps.resolveModel(modelId),
				...streamOptions,
			});

			// Return the stream with enhanced features
			return result.toDataStreamResponse({
				// Send usage information to track token consumption
				sendUsage: true,
				// Enable reasoning for supported models
				sendReasoning: true,
				// Custom error handling
				getErrorMessage: (error: unknown) => {
					if (error instanceof Error) {
						// Log the full error server-side
						console.error("Chat API Error:", error);
						// Return a sanitized message to the client
						return "An error occurred while processing your request. Please try again.";
					}
					return "Unknown error occurred";
				},
			});
		} catch (error) {
			console.error("Error in chat API:", error);
			return Response.json(
				{
					error:
						"An error occurred while processing your request. Please try again.",
				},
				{ status: 500 },
			);
		}
	};
}
