import { currentUserId } from "@/lib/auth/user";
import { resolveChatModel } from "@/lib/model-routing";
import { vector } from "@/lib/vector";
import { streamText } from "ai";
import { createChatPostHandler } from "./handler";

// Set the runtime to edge for better performance
export const runtime = "edge";
// Allow streaming responses up to 30 seconds
export const maxDuration = 30;

/**
 * The chat route.
 *
 * Session, providers, retrieval and the SDK are wired here and injected into the handler, which is
 * what lets tests run the same code without replacing modules process-wide.
 */
export const POST = createChatPostHandler({
	currentUserId,
	resolveModel: resolveChatModel,
	queryReferences: (query) => vector.query(query),
	streamText,
});
