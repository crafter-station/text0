export const ATLASCLOUD_MODEL_PREFIX = "atlascloud/";

/** Whether a model id is routed to Atlas Cloud. Pure, so client and server can both ask. */
export function isAtlasCloudModel(modelId: string | null | undefined): boolean {
	return (
		typeof modelId === "string" && modelId.startsWith(ATLASCLOUD_MODEL_PREFIX)
	);
}

export const MARTLLM_MODEL_PREFIX = "martllm/";

/** Whether a model id is routed to MartLLM. Pure, so client and server can both ask. */
export function isMartLLMModel(modelId: string | null | undefined): boolean {
	return (
		typeof modelId === "string" && modelId.startsWith(MARTLLM_MODEL_PREFIX)
	);
}

export const models = [
	{
		id: "ollama/llama3.2",
		name: "Llama 3.2 (Ollama)",
		description: "Run locally with Ollama - no API key needed",
		component: "ollama",
	},
	{
		id: "gpt-4o-mini",
		name: "GPT-4o Mini",
		description: "Fast and efficient model for quick completions",
		component: "openai",
	},
	{
		id: "atlascloud/openai/gpt-5.4-mini",
		name: "GPT-5.4 Mini (Atlas Cloud)",
		description: "OpenAI-compatible access through Atlas Cloud",
		component: "openai",
	},
	{
		id: "martllm/deepseek/deepseek-v4.1-flash",
		name: "DeepSeek V4.1 Flash (MartLLM)",
		description: "OpenAI-compatible access through MartLLM",
		component: "deepseek",
	},
	{
		id: "grok-3-fast-beta",
		name: "Grok 3 Fast Beta",
		description: "High-speed model with balanced performance",
		component: "xai",
	},
	{
		id: "MiniMax-M3.1-Flash",
		name: "MiniMax M3.1 Flash",
		description: "Fast reasoning model for writing and autocomplete",
		component: "minimax",
	},
	{
		id: "MiniMax-M4",
		name: "MiniMax M4",
		description: "Reasoning model for writing and autocomplete",
		component: "minimax",
	},
	{
		id: "MiniMax-M3",
		name: "MiniMax M3",
		description: "Long-context model for writing and autocomplete",
		component: "minimax",
	},
	{
		id: "claude-3-5-sonnet-latest",
		name: "Claude 3.5 Sonnet",
		description: "Advanced model for nuanced and detailed writing",
		component: "anthropic",
	},
	{
		id: "claude-3-5-haiku-latest",
		name: "Claude 3.5 Haiku",
		description: "Lightweight model for quick and creative writing",
		component: "anthropic",
	},
	{
		id: "llama-3.1-8b-instant",
		name: "Llama 3.1 8B",
		description: "Fast and efficient model for instant completions",
		component: "llama",
	},
	{
		id: "llama-3.3-70b-versatile",
		name: "Llama 3.3 70B",
		description: "Powerful model for complex and versatile writing",
		component: "llama",
	},
	{
		id: "gemini-2.0-flash-001",
		name: "Gemini 2.0 Flash",
		description: "Quick and accurate model for fast responses",
		component: "google",
	},
	{
		id: "gemini-2.0-flash-lite-preview-02-05",
		name: "Gemini 2.0 Flash Lite",
		description: "Lightweight version for efficient completions",
		component: "google",
	},
];
