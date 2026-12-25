import { authorizeHostedModel } from "@/lib/ai-access";
import type { LanguageModelV1 } from "ai";

export type TextModificationDependencies = {
	currentUserId: () => Promise<string | null>;
	resolveModel: (modelId: string) => LanguageModelV1;
	streamText: typeof import("ai").streamText;
};

export function createTextModificationPostHandler(
	deps: TextModificationDependencies,
) {
	return async function POST(req: Request) {
		try {
			const { prompt, model } = await req.json();

			if (!prompt || !model) {
				return Response.json(
					{ error: "Missing required fields: prompt or model" },
					{ status: 400 },
				);
			}

			const userId = await deps.currentUserId();
			if (!userId) {
				return Response.json({ error: "Unauthorized" }, { status: 401 });
			}

			// Refused before any provider work: an unknown or unconfigured model, or a spent budget,
			// must not reach a hosted provider.
			const access = await authorizeHostedModel(model, userId);
			if (!access.ok) {
				return Response.json(
					{ error: access.denied.error },
					{ status: access.denied.status, headers: access.denied.headers },
				);
			}

			const result = await deps.streamText({
				model: deps.resolveModel(model),
				system: `You are a highly skilled writing assistant focused on precise text modifications. Follow these guidelines strictly:

1. ONLY return the modified text - no explanations, no prefixes, no comments
2. Maintain the original meaning and intent while improving the text
3. Keep the same tone and style unless explicitly asked to change it
4. Preserve important technical terms and proper nouns
5. Ensure modifications are contextually appropriate
6. When improving clarity:
   - Remove redundancies
   - Use active voice
   - Make sentences more concise
   - Improve flow between ideas
7. When fixing grammar:
   - Correct spelling errors
   - Fix punctuation
   - Ensure proper sentence structure
8. Format output exactly as received (e.g., if input has line breaks, preserve them)

Remember: Your output should contain ONLY the modified text, exactly as it should appear.`,
				prompt,
				// Lower temperature for more precise output
				temperature: 0.3,
			});

			return result.toDataStreamResponse();
		} catch (error) {
			console.error("Error in text modification API:", error);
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
