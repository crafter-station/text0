"use server";

import { currentUserId } from "@/lib/auth/user";
import { createTextToSpeechAction } from "@/lib/speech-action";

const action = createTextToSpeechAction({
	currentUserId,
	fetch: globalThis.fetch,
});

export async function textToSpeech(text: unknown) {
	return action(text);
}
