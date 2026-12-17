import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { resolveCompletionModel } from "@/lib/model-routing";
import type { ReferenceQuery } from "@/lib/vector-query";
import { streamText } from "ai";
import {
	STREAM_TEXT,
	capturedRequests,
	installTransport,
	lastRequest,
	resetTransport,
	settle,
} from "../__tests__/route-test-mocks";
import { createCompletionPostHandler } from "./handler";

const restoreTransport = installTransport();

afterAll(() => {
	restoreTransport();
});

function handlerFor(userId: string | null = "test-user") {
	const queries: ReferenceQuery[] = [];
	const handler = createCompletionPostHandler({
		currentUserId: async () => userId,
		resolveModel: resolveCompletionModel,
		queryReferences: async (query) => {
			queries.push(query);
			return [];
		},
		streamText,
	});
	return { handler, queries };
}

function completionRequest(model: string, body?: Record<string, unknown>) {
	return new Request(
		`http://localhost/api/completion?model=${encodeURIComponent(model)}`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				prompt: "Math Academy teaches",
				references: [],
				...body,
			}),
		},
	);
}

describe("POST /api/completion", () => {
	beforeEach(() => {
		resetTransport();
	});

	test("gpt-4o-mini goes to openai and streams back", async () => {
		const { handler, queries } = handlerFor();

		const response = await handler(completionRequest("gpt-4o-mini"));

		expect(response.status).toBe(200);
		expect(await response.text()).toContain(STREAM_TEXT);
		expect(capturedRequests).toHaveLength(1);
		expect(lastRequest().url).toBe(
			"https://api.openai.com/v1/chat/completions",
		);
		expect(lastRequest().body.model).toBe("gpt-4o-mini");
		expect(lastRequest().body.max_tokens).toBe(50);
		expect(queries[0]?.filter).toBe("userId = 'test-user'");
	});

	test("claude-3-5-sonnet-latest goes to anthropic", async () => {
		const { handler } = handlerFor();

		await settle(await handler(completionRequest("claude-3-5-sonnet-latest")));

		expect(lastRequest().url).toBe("https://api.anthropic.com/v1/messages");
		expect(lastRequest().body.model).toBe("claude-3-5-sonnet-latest");
	});

	test("claude-3-5-haiku-latest goes to anthropic", async () => {
		const { handler } = handlerFor();

		await settle(await handler(completionRequest("claude-3-5-haiku-latest")));

		expect(lastRequest().body.model).toBe("claude-3-5-haiku-latest");
	});

	test("grok-3-fast-beta goes to xai", async () => {
		const { handler } = handlerFor();

		await settle(await handler(completionRequest("grok-3-fast-beta")));

		expect(lastRequest().url).toBe("https://api.x.ai/v1/chat/completions");
		expect(lastRequest().body.model).toBe("grok-3-fast-beta");
	});

	test("llama-3.1-8b-instant goes to groq", async () => {
		const { handler } = handlerFor();

		await settle(await handler(completionRequest("llama-3.1-8b-instant")));

		expect(lastRequest().url).toBe(
			"https://api.groq.com/openai/v1/chat/completions",
		);
		expect(lastRequest().body.model).toBe("llama-3.1-8b-instant");
	});

	test("gemini-2.0-flash-001 goes to google", async () => {
		const { handler } = handlerFor();

		await settle(await handler(completionRequest("gemini-2.0-flash-001")));

		expect(lastRequest().url).toContain(
			"generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-001",
		);
	});

	test("MiniMax-* goes to the MiniMax endpoint", async () => {
		const { handler } = handlerFor();

		await settle(await handler(completionRequest("MiniMax-Text-01")));

		expect(lastRequest().url).toBe(
			"https://api.minimax.io/anthropic/v1/messages",
		);
		expect(lastRequest().body.model).toBe("MiniMax-Text-01");
	});

	test("an unknown model falls back to openai gpt-4o-mini", async () => {
		const { handler } = handlerFor();

		await settle(await handler(completionRequest("definitely-not-a-model")));

		expect(lastRequest().url).toBe(
			"https://api.openai.com/v1/chat/completions",
		);
		expect(lastRequest().body.model).toBe("gpt-4o-mini");
	});

	test("refuses an injection-shaped reference id before querying", async () => {
		const { handler, queries } = handlerFor();

		for (const reference of [
			"' OR userId = 'victim",
			"ref-1' OR '1'='1",
			"ref 1",
		]) {
			const response = await handler(
				completionRequest("gpt-4o-mini", { references: [reference] }),
			);
			await settle(response);

			expect(response.status).toBe(400);
		}

		expect(queries).toHaveLength(0);
		expect(capturedRequests).toHaveLength(0);
	});

	test("scopes retrieval to the caller and their chosen references", async () => {
		const { handler, queries } = handlerFor("user-b");

		await settle(
			await handler(
				completionRequest("gpt-4o-mini", { references: ["ref-1"] }),
			),
		);

		expect(queries[0]?.filter).toBe(
			"userId = 'user-b' AND referenceId IN ('ref-1')",
		);
	});

	test("an omitted model keeps the gpt-4o-mini default", async () => {
		const { handler } = handlerFor();

		await settle(await handler(completionRequest("")));

		expect(lastRequest().url).toBe(
			"https://api.openai.com/v1/chat/completions",
		);
		expect(lastRequest().body.model).toBe("gpt-4o-mini");
	});

	test("a signed-out request is 401 and calls no provider", async () => {
		const { handler } = handlerFor(null);

		const response = await handler(completionRequest("gpt-4o-mini"));
		await settle(response);

		expect(response.status).toBe(401);
		expect(capturedRequests).toHaveLength(0);
	});
});
