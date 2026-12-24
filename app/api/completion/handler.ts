import { authorizeHostedModel } from "@/lib/ai-access";
import {
	type ReferenceMatch,
	type ReferenceQuery,
	isSafeFilterId,
	parseReferenceIds,
	referenceFilter,
} from "@/lib/vector-query";
import type { LanguageModelV1 } from "ai";

export type CompletionDependencies = {
	currentUserId: () => Promise<string | null>;
	resolveModel: (modelId: string | null) => LanguageModelV1;
	queryReferences: (query: ReferenceQuery) => Promise<ReferenceMatch[]>;
	streamText: typeof import("ai").streamText;
};

export function createCompletionPostHandler(deps: CompletionDependencies) {
	return async function POST(request: Request) {
		try {
			const body = await request.json();
			const _model = new URL(request.url).searchParams.get("model");

			const userId = await deps.currentUserId();
			if (!userId || !isSafeFilterId(userId)) {
				return Response.json({ error: "Unauthorized" }, { status: 401 });
			}

			// Validated before they reach the filter string that scopes retrieval.
			const referencesInput = parseReferenceIds(body.references);
			if (!referencesInput.ok) {
				return Response.json(
					{ error: "Invalid reference id" },
					{ status: 400 },
				);
			}
			const referenceIds = referencesInput.ids;

			// Refused before any provider work: an unknown or unconfigured model, or a spent budget,
			// must not reach a hosted provider.
			const access = await authorizeHostedModel(_model ?? "", userId);
			if (!access.ok) {
				return Response.json(
					{ error: access.denied.error },
					{ status: access.denied.status, headers: access.denied.headers },
				);
			}

			let context = await deps.queryReferences({
				data: body.prompt,
				topK: 5,
				includeData: true,
				filter: referenceFilter(userId, referenceIds),
			});

			if (referenceIds.length > 0 && !context.some((c) => c.score > 0.875)) {
				context = await deps.queryReferences({
					data: body.prompt,
					topK: 5,
					includeData: true,
					filter: referenceFilter(userId, []),
				});
			}

			context = context.filter((c) => c.score > 0.8);

			const contextData = context.map((c) => c.data ?? "").join("\n");

			const result = await deps.streamText({
				model: deps.resolveModel(_model),
				prompt: `
      <task>
      You are an autocompletion system that suggests text completions.
      Your name is text0.
      
      Rules:
      - USE the provided context in <context> tags
      - Read CAREFULLY the input text in <input> tags
      - Suggest up to 10 words maximum
      - Ensure suggestions maintain semantic meaning
      - Wrap completion in <completion> tags
      - Return only the completion text
      - Periods at the end of the completion are OPTIONAL, not fully required
      </task>
      
      <example>
      <context>Math Academy is a challenging but rewarding platform for learning math.</context>
      <input>Math Academy teaches</input>
      <completion> math in a fun and engaging way.</completion>
      </example>

      <context>
      ${contextData}
      </context>
      <input>
      ${body.prompt}
      </input>

      Your completion:
    `,
				temperature: 0.75,
				// Both models include reasoning tokens in the output budget.
				maxTokens:
					_model === "MiniMax-M3.1-Flash" || _model === "MiniMax-M4"
						? 4096
						: 50,
			});

			return result.toDataStreamResponse();
		} catch (error) {
			console.error("Error in completion API:", error);
			return new Response("Internal Server Error", { status: 500 });
		}
	};
}
