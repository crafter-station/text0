/**
 * Transport stub shared by the route tests.
 *
 * Provider SDKs are never mocked: `mock.module` cannot be undone for a module another test file
 * already imported, so the tests replace `fetch` instead. The real SDKs build the request and these
 * assertions read what reached the wire; session, retrieval and stream are injected through the
 * handler factories, which is also how the same code runs in production.
 */

export type CapturedRequest = {
	url: string;
	body: Record<string, unknown>;
	headers: Record<string, string>;
};

export const STREAM_TEXT = "Test completion";

export const capturedRequests: CapturedRequest[] = [];

const PROVIDER_KEYS = [
	"OPENAI_API_KEY",
	"ANTHROPIC_API_KEY",
	"GOOGLE_GENERATIVE_AI_API_KEY",
	"XAI_API_KEY",
	"GROQ_API_KEY",
	"MINIMAX_API_KEY",
] as const;

const originalKeys = new Map<string, string | undefined>();

export function resetTransport(): void {
	capturedRequests.length = 0;
}

function openAiStream(model: string): Response {
	const chunks = [
		{
			id: "chat-test",
			object: "chat.completion.chunk",
			created: 1,
			model,
			choices: [
				{ index: 0, delta: { content: STREAM_TEXT }, finish_reason: null },
			],
		},
		{
			id: "chat-test",
			object: "chat.completion.chunk",
			created: 1,
			model,
			choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
			usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
		},
	];

	return new Response(
		`${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n`,
		{ headers: { "Content-Type": "text/event-stream" } },
	);
}

function anthropicStream(model: string): Response {
	const events = [
		{
			type: "message_start",
			message: {
				id: "message-test",
				type: "message",
				role: "assistant",
				model,
				content: [],
				usage: { input_tokens: 10, output_tokens: 0 },
			},
		},
		{
			type: "content_block_start",
			index: 0,
			content_block: { type: "text", text: "" },
		},
		{
			type: "content_block_delta",
			index: 0,
			delta: { type: "text_delta", text: STREAM_TEXT },
		},
		{ type: "content_block_stop", index: 0 },
		{
			type: "message_delta",
			delta: { stop_reason: "end_turn", stop_sequence: null },
			usage: { output_tokens: 2 },
		},
		{ type: "message_stop" },
	];

	return new Response(
		events
			.map(
				(event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
			)
			.join(""),
		{ headers: { "Content-Type": "text/event-stream" } },
	);
}

/** Replace `fetch` with a recorder that answers with a provider-shaped stream. */
export function installTransport(): () => void {
	const originalFetch = globalThis.fetch;

	for (const key of PROVIDER_KEYS) {
		originalKeys.set(key, process.env[key]);
		process.env[key] = `test-${key.toLowerCase()}`;
	}

	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		const rawBody = typeof init?.body === "string" ? init.body : "{}";
		const body = JSON.parse(rawBody) as Record<string, unknown>;
		const headers: Record<string, string> = {};
		for (const [key, value] of Object.entries(init?.headers ?? {})) {
			headers[key.toLowerCase()] = String(value);
		}

		capturedRequests.push({ url, body, headers });

		const model = String(body.model ?? "");
		return url.endsWith("/messages")
			? anthropicStream(model)
			: openAiStream(model);
	}) as typeof fetch;

	return () => {
		globalThis.fetch = originalFetch;
		for (const [key, value] of originalKeys) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	};
}

/** The stream is built lazily: consume it so the provider call is actually made. */
export async function settle(response: Response): Promise<void> {
	try {
		await response.text();
	} catch {
		// Provider-specific framing we do not assert on; the request is what matters here.
	}
}

export function lastRequest(): CapturedRequest {
	const request = capturedRequests.at(-1);
	if (!request) throw new Error("no provider request was made");
	return request;
}
