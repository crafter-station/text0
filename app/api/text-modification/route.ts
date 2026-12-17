import { currentUserId } from "@/lib/auth/user";
import { resolveTextModificationModel } from "@/lib/model-routing";
import { streamText } from "ai";
import { createTextModificationPostHandler } from "./handler";

export const runtime = "edge";

export const POST = createTextModificationPostHandler({
	currentUserId,
	resolveModel: resolveTextModificationModel,
	streamText,
});
