import { describe, expect, test } from "bun:test";
import {
	DEFAULT_MODEL,
	MODEL_STORAGE_KEY,
	type ModelStorage,
	initialModel,
	isSupportedModel,
	persistModel,
} from "./use-model";

function memoryStorage(initial: Record<string, string> = {}) {
	const store = new Map(Object.entries(initial));
	const storage: ModelStorage = {
		getItem: (key) => store.get(key) ?? null,
		setItem: (key, value) => {
			store.set(key, value);
		},
	};
	return { storage, store };
}

describe("selection survives a reload", () => {
	for (const savedModel of [
		"MiniMax-M3.1-Flash",
		"MiniMax-M4",
		"MiniMax-M3",
		"MiniMax-M2.7",
		"MiniMax-custom-saved-model",
		"gpt-4o-mini",
	]) {
		test(`${savedModel} is kept when it is still offered`, () => {
			const { storage, store } = memoryStorage();

			persistModel(savedModel, storage);

			expect(store.get(MODEL_STORAGE_KEY)).toBe(savedModel);
			expect(initialModel(storage)).toBe(savedModel);
		});
	}

	test("an unknown stored value falls back to the application default", () => {
		const { storage } = memoryStorage({ [MODEL_STORAGE_KEY]: "not-a-model" });

		expect(initialModel(storage)).toBe(DEFAULT_MODEL);
	});

	test("no storage and no stored value both mean the default", () => {
		expect(initialModel(null)).toBe(DEFAULT_MODEL);
		expect(initialModel(memoryStorage().storage)).toBe(DEFAULT_MODEL);
	});

	test("unreadable storage does not break the editor", () => {
		const broken: ModelStorage = {
			getItem: () => {
				throw new Error("blocked");
			},
			setItem: () => {
				throw new Error("blocked");
			},
		};

		expect(initialModel(broken)).toBe(DEFAULT_MODEL);
		expect(() => persistModel(DEFAULT_MODEL, broken)).not.toThrow();
	});
});

describe("isSupportedModel", () => {
	test("accepts every model the picker offers", () => {
		for (const model of [
			"gpt-4o-mini",
			"claude-3-5-sonnet-latest",
			"gemini-2.0-flash-001",
			"MiniMax-M3.1-Flash",
		]) {
			expect(isSupportedModel(model)).toBe(true);
		}
	});

	test("accepts saved MiniMax ids that have left the picker", () => {
		expect(isSupportedModel("MiniMax-M2.7")).toBe(true);
		expect(isSupportedModel("MiniMax-custom-saved-model")).toBe(true);
	});

	test("rejects anything else, and never persists it", () => {
		const { storage, store } = memoryStorage();

		expect(isSupportedModel("")).toBe(false);
		expect(isSupportedModel("gpt-5")).toBe(false);
		expect(isSupportedModel("minimax-m3")).toBe(false);

		persistModel("gpt-5", storage);
		expect(store.has(MODEL_STORAGE_KEY)).toBe(false);
	});
});
