import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { resolveChatModel } from "@/lib/model-routing";
import type { ReferenceQuery } from "@/lib/vector-query";
import { streamText } from "ai";
import {
	type CapturedRequest,
	STREAM_TEXT,
	capturedRequests,
	installTransport,
	lastRequest,
	resetTransport,
	settle,
} from "../__tests__/route-test-mocks";
import { createChatPostHandler } from "./handler";

const restoreTransport = installTransport();

afterAll(() => {
	restoreTransport();
});

type Options = {
	userId?: string | null;
	references?: { score: number; data: string }[];
	onQuery?: (query: ReferenceQuery) => void;
};

function handlerFor(options: Options = {}) {
	const queries: ReferenceQuery[] = [];
	const handler = createChatPostHandler({
		currentUserId: async () => options.userId ?? "test-user",
		resolveModel: resolveChatModel,
		queryReferences: async (query) => {
			queries.push(query);
			options.onQuery?.(query);
			return options.references ?? [];
		},
		streamText,
	});
	return { handler, queries };
}

function chatRequest(body: Record<string, unknown>): Request {
	return new Request("http://localhost/api/chat", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
}

const baseMessages = [{ role: "user", content: "Write a short hello" }];

function request(model: string, extra: Record<string, unknown> = {}) {
	return chatRequest({
		messages: baseMessages,
		model,
		references: [],
		...extra,
	});
}

describe("POST /api/chat", () => {
	beforeEach(() => {
		resetTransport();
	});

	test("gpt-4o-mini goes to openai and streams back", async () => {
		const { handler } = handlerFor();

		const response = await handler(request("gpt-4o-mini"));

		expect(response.status).toBe(200);
		expect(await response.text()).toContain(STREAM_TEXT);
		expect(capturedRequests).toHaveLength(1);
		expect(lastRequest().url).toBe(
			"https://api.openai.com/v1/chat/completions",
		);
		expect(lastRequest().body.model).toBe("gpt-4o-mini");
		expect(lastRequest().body.stream).toBe(true);
		expect(lastRequest().body.max_tokens).toBe(2000);
		expect(lastRequest().headers.authorization).toBe(
			"Bearer test-openai_api_key",
		);
	});

	test("claude-* goes to anthropic", async () => {
		const { handler } = handlerFor();

		await settle(await handler(request("claude-3-5-sonnet-latest")));

		expect(lastRequest().url).toBe("https://api.anthropic.com/v1/messages");
		expect(lastRequest().body.model).toBe("claude-3-5-sonnet-latest");
	});

	test("gemini-* goes to google", async () => {
		const { handler } = handlerFor();

		await settle(await handler(request("gemini-2.0-flash-001")));

		expect(lastRequest().url).toContain(
			"generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-001",
		);
	});

	test("grok-* goes to xai", async () => {
		const { handler } = handlerFor();

		await settle(await handler(request("grok-3-fast-beta")));

		expect(lastRequest().url).toBe("https://api.x.ai/v1/chat/completions");
		expect(lastRequest().body.model).toBe("grok-3-fast-beta");
	});

	test("MiniMax-* goes to the MiniMax endpoint", async () => {
		const { handler } = handlerFor();

		await settle(await handler(request("MiniMax-M3")));

		expect(lastRequest().url).toBe(
			"https://api.minimax.io/anthropic/v1/messages",
		);
		expect(lastRequest().body.model).toBe("MiniMax-M3");
	});

	test("an unknown model falls back to openai gpt-4", async () => {
		const { handler } = handlerFor();

		await settle(await handler(request("definitely-not-a-model")));

		expect(lastRequest().url).toBe(
			"https://api.openai.com/v1/chat/completions",
		);
		expect(lastRequest().body.model).toBe("gpt-4");
	});

	test("scopes retrieval to the signed-in user", async () => {
		const { handler, queries } = handlerFor();

		await settle(await handler(request("gpt-4o-mini")));

		expect(queries).toHaveLength(1);
		expect(queries[0]?.filter).toBe("userId = 'test-user'");
	});

	test("follows the session rather than a fixed user id", async () => {
		const { handler, queries } = handlerFor({ userId: "someone-else" });

		await settle(await handler(request("gpt-4o-mini")));

		expect(queries[0]?.filter).toBe("userId = 'someone-else'");
	});

	test("narrows retrieval to the selected references", async () => {
		const { handler, queries } = handlerFor();

		await settle(
			await handler(request("gpt-4o-mini", { references: ["ref-1", "ref-2"] })),
		);

		expect(queries[0]?.filter).toBe(
			"userId = 'test-user' AND referenceId IN ('ref-1','ref-2')",
		);
	});

	test("refuses an injection-shaped reference id before querying", async () => {
		const { handler, queries } = handlerFor();

		for (const reference of [
			"' OR userId = 'victim",
			"ref-1' OR '1'='1",
			"1) OR (userId = 'victim",
			"ref 1",
		]) {
			const response = await handler(
				request("gpt-4o-mini", { references: [reference] }),
			);
			await settle(response);

			expect(response.status).toBe(400);
		}

		expect(queries).toHaveLength(0);
		expect(capturedRequests).toHaveLength(0);
	});

	test("keeps each user's retrieval scoped to their own tenant", async () => {
		const attacker = handlerFor({ userId: "user-a" });
		const victim = handlerFor({ userId: "user-b" });

		await settle(await attacker.handler(request("gpt-4o-mini")));
		await settle(
			await victim.handler(
				request("gpt-4o-mini", { references: ["ref-victim-1"] }),
			),
		);

		expect(attacker.queries[0]?.filter).toBe("userId = 'user-a'");
		expect(victim.queries[0]?.filter).toBe(
			"userId = 'user-b' AND referenceId IN ('ref-victim-1')",
		);
		// Nothing from the other tenant's request can appear in this one's filter.
		expect(attacker.queries[0]?.filter).not.toContain("ref-victim-1");
		expect(victim.queries[0]?.filter).not.toContain("user-a");
	});

	test("retries without the reference filter when nothing matches closely", async () => {
		const { handler, queries } = handlerFor({
			references: [{ score: 0.5, data: "weak" }],
		});

		await settle(
			await handler(request("gpt-4o-mini", { references: ["ref-1"] })),
		);

		expect(queries).toHaveLength(2);
		expect(queries[1]?.filter).toBe("userId = 'test-user'");
	});

	test("drops context below the relevance floor", async () => {
		const { handler } = handlerFor({
			references: [
				{ score: 0.81, data: "kept" },
				{ score: 0.2, data: "dropped" },
			],
		});

		await settle(await handler(request("gpt-4o-mini")));

		const serialized = JSON.stringify(lastRequest().body);
		expect(serialized).toContain("kept");
		expect(serialized).not.toContain("dropped");
	});

	test("keeps image attachments on the provider request", async () => {
		const { handler } = handlerFor();

		await settle(
			await handler(
				chatRequest({
					model: "gpt-4o-mini",
					references: [],
					messages: [
						{
							role: "user",
							content: "Describe this image",
							experimental_attachments: [
								{
									contentType: "image/png",
									url: "data:image/png;base64,aGVsbG8=",
								},
							],
						},
					],
				}),
			),
		);

		const body: CapturedRequest["body"] = lastRequest().body;
		const serialized = JSON.stringify(body.messages);
		expect(serialized).toContain("Describe this image");
		expect(serialized).toContain("aGVsbG8=");
	});
});
