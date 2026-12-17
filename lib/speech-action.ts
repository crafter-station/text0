import {
	type RateLimitResult,
	consumeRateLimit,
	resolveLimit,
} from "@/lib/rate-limit";
import { type SpeechResult, synthesizeSpeech } from "@/lib/speech";

/** Reads of a document's voice output, per user per minute. */
const SPEECH_REQUESTS_PER_MINUTE = resolveLimit(
	process.env.SPEECH_REQUESTS_PER_MINUTE,
	10,
);

export type TextToSpeechActionDependencies = {
	/** The signed-in user, straight from Clerk; `DEFAULT_USER_ID` is deliberately not consulted. */
	currentUserId: () => Promise<string | null>;
	fetch: typeof fetch;
};

/**
 * The action's wiring, separate from the `"use server"` module that exports it.
 *
 * A server-action module may only export async functions, so the factory lives here: tests build
 * one with their own session and transport instead of replacing modules process-wide.
 */
export function createTextToSpeechAction(deps: TextToSpeechActionDependencies) {
	return async function textToSpeech(text: unknown): Promise<SpeechResult> {
		return synthesizeSpeech(text, {
			userId: deps.currentUserId,
			consumeQuota: async (userId): Promise<boolean> => {
				const budget: RateLimitResult = await consumeRateLimit({
					key: `speech:${userId}`,
					limit: SPEECH_REQUESTS_PER_MINUTE,
					windowSeconds: 60,
					// Both providers are billed to this server's keys.
					failClosed: true,
				});
				return budget.allowed;
			},
			fetch: deps.fetch,
		});
	};
}
