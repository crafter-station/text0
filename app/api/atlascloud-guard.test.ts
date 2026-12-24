import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { userIdFromSession } from "@/lib/auth/user";
import {
	resolveChatModel,
	resolveCompletionModel,
	resolveTextModificationModel,
} from "@/lib/model-routing";
import { resetInMemoryRateLimits } from "@/lib/rate-limit";
import { streamText } from "ai";
import {
	capturedRequests,
	installTransport,
	lastRequest,
	resetTransport,
	settle,
} from "./__tests__/route-test-mocks";
import { createChatPostHandler } from "./chat/handler";
import { createCompletionPostHandler } from "./completion/handler";
import { createTextModificationPostHandler } from "./text-modification/handler";

const restoreTransport = installTransport();
const originalAtlasKey = process.env.ATLASCLOUD_API_KEY;
const originalMartLLMKey = process.env.MARTLLM_API_KEY;
const originalDefaultUser = process.env.DEFAULT_USER_ID;

beforeAll(() => {
	// The routes must not treat this as a session; it exists for local single-user editors only.
	process.env.DEFAULT_USER_ID = "fallback-user";
});

afterAll(() => {
	restoreTransport();
	if (originalAtlasKey === undefined) {
		// biome-ignore lint/performance/noDelete: must truly unset so the SDK sees no key
		delete process.env.ATLASCLOUD_API_KEY;
	} else process.env.ATLASCLOUD_API_KEY = originalAtlasKey;
	if (originalMartLLMKey === undefined) {
		// biome-ignore lint/performance/noDelete: must truly unset so the SDK sees no key
		delete process.env.MARTLLM_API_KEY;
	} else process.env.MARTLLM_API_KEY = originalMartLLMKey;
	if (originalDefaultUser === undefined) {
		// biome-ignore lint/performance/noDelete: must truly unset so the SDK sees no key
		delete process.env.DEFAULT_USER_ID;
	} else process.env.DEFAULT_USER_ID = originalDefaultUser;
});

beforeEach(() => {
	resetTransport();
	resetInMemoryRateLimits();
	// biome-ignore lint/performance/noDelete: must truly unset so the SDK sees no key
	delete process.env.ATLASCLOUD_API_KEY;
	// biome-ignore lint/performance/noDelete: must truly unset so the SDK sees no key
	delete process.env.MARTLLM_API_KEY;
});

const routes = [
	{
		name: "chat",
		handler: (userId: string | null) =>
			createChatPostHandler({
				currentUserId: async () => userId,
				resolveModel: resolveChatModel,
				queryReferences: async () => [],
				streamText,
			}),
		request: (model: string) =>
			new Request("http://localhost/api/chat", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					model,
					messages: [{ role: "user", content: "hi" }],
					references: [],
				}),
			}),
	},
	{
		name: "completion",
		handler: (userId: string | null) =>
			createCompletionPostHandler({
				currentUserId: async () => userId,
				resolveModel: resolveCompletionModel,
				queryReferences: async () => [],
				streamText,
			}),
		request: (model: string) =>
			new Request(
				`http://localhost/api/completion?model=${encodeURIComponent(model)}`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ prompt: "hi", references: [] }),
				},
			),
	},
	{
		name: "text-modification",
		handler: (userId: string | null) =>
			createTextModificationPostHandler({
				currentUserId: async () => userId,
				resolveModel: resolveTextModificationModel,
				streamText,
			}),
		request: (model: string) =>
			new Request("http://localhost/api/text-modification", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ model, prompt: "hi" }),
			}),
	},
];

describe("the strict session used by every paid route", () => {
	test("ignores DEFAULT_USER_ID", () => {
		expect(process.env.DEFAULT_USER_ID).toBe("fallback-user");
		expect(userIdFromSession({ userId: null })).toBeNull();
		expect(userIdFromSession(null)).toBeNull();
		expect(userIdFromSession({ userId: "user-1" })).toBe("user-1");
	});
});

for (const route of routes) {
	describe(`${route.name} with Atlas Cloud`, () => {
		test("DEFAULT_USER_ID does not authenticate the request", async () => {
			process.env.ATLASCLOUD_API_KEY = "test-atlas-key";

			const response = await route.handler(null)(
				route.request("atlascloud/openai/gpt-5.4-mini"),
			);
			await settle(response);

			expect(response.status).toBe(401);
			expect(capturedRequests).toHaveLength(0);
		});

		test("an id outside the allowlist never reaches a provider", async () => {
			process.env.ATLASCLOUD_API_KEY = "test-atlas-key";

			const response = await route.handler("test-user")(
				route.request("atlascloud/openai/gpt-5"),
			);
			await settle(response);

			expect(response.status).toBe(400);
			expect(capturedRequests).toHaveLength(0);
		});

		test("a missing server key never reaches a provider", async () => {
			const response = await route.handler("test-user")(
				route.request("atlascloud/openai/gpt-5.4-mini"),
			);
			await settle(response);

			expect(response.status).toBe(400);
			expect(capturedRequests).toHaveLength(0);
		});

		test("the allowlisted model goes to Atlas when configured", async () => {
			process.env.ATLASCLOUD_API_KEY = "test-atlas-key";

			const response = await route.handler("test-user")(
				route.request("atlascloud/openai/gpt-5.4-mini"),
			);
			await settle(response);

			expect(capturedRequests).toHaveLength(1);
			expect(lastRequest().url).toBe(
				"https://api.atlascloud.ai/v1/chat/completions",
			);
			expect(lastRequest().body.model).toBe("openai/gpt-5.4-mini");
			expect(lastRequest().headers.authorization).toBe("Bearer test-atlas-key");
		});
	});
}

for (const route of routes) {
	describe(`${route.name} with MartLLM`, () => {
		const martModel = "martllm/anthropic/claude-haiku-4.5";

		test("refuses an unlisted id and a missing key before any provider", async () => {
			const unconfigured = await route.handler("test-user")(
				route.request(martModel),
			);
			await settle(unconfigured);
			expect(unconfigured.status).toBe(400);

			process.env.MARTLLM_API_KEY = "test-martllm-key";
			const unlisted = await route.handler("test-user")(
				route.request("martllm/anthropic/claude-opus-5.6"),
			);
			await settle(unlisted);
			expect(unlisted.status).toBe(400);

			expect(capturedRequests).toHaveLength(0);
		});

		test("sends the allowlisted model to MartLLM with the server key", async () => {
			process.env.MARTLLM_API_KEY = "test-martllm-key";

			const response = await route.handler("test-user")(
				route.request(martModel),
			);
			await settle(response);

			expect(capturedRequests).toHaveLength(1);
			const sent = lastRequest();
			expect(sent.url).toBe("https://api.martllm.com/v1/chat/completions");
			expect(sent.body.model).toBe("anthropic/claude-haiku-4.5");
			expect(sent.headers.authorization).toBe("Bearer test-martllm-key");
		});
	});
}

describe("in production without a rate-limit store", () => {
	const originalNodeEnv = process.env.NODE_ENV;

	afterEach(() => {
		Object.assign(process.env, { NODE_ENV: originalNodeEnv });
	});

	for (const route of routes) {
		test(`${route.name} refuses a paid call before dispatching`, async () => {
			Object.assign(process.env, { NODE_ENV: "production" });
			process.env.ATLASCLOUD_API_KEY = "test-atlas-key";

			const response = await route.handler("test-user")(
				route.request("atlascloud/openai/gpt-5.4-mini"),
			);
			await settle(response);

			expect(response.status).toBe(429);
			expect(capturedRequests).toHaveLength(0);
		});
	}
});
