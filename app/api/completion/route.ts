import { currentUserId } from "@/lib/auth/user";
import { resolveCompletionModel } from "@/lib/model-routing";
import { vector } from "@/lib/vector";
import { streamText } from "ai";
import { createCompletionPostHandler } from "./handler";

export const maxDuration = 30;

export const POST = createCompletionPostHandler({
	currentUserId,
	resolveModel: resolveCompletionModel,
	queryReferences: (query) => vector.query(query),
	streamText,
});
