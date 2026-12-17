import { models } from "@/lib/models";
import { useQueryState } from "nuqs";
import { useEffect } from "react";

export const MODEL_STORAGE_KEY = "selected-model";
export const DEFAULT_MODEL = "gpt-4o-mini";

export type ModelStorage = Pick<Storage, "getItem" | "setItem">;

export function isSupportedModel(model: string) {
	// Keep explicit MiniMax IDs usable even when they leave the ordinary picker.
	return (
		models.some((entry) => entry.id === model) || model.startsWith("MiniMax-")
	);
}

/**
 * The model a fresh editor opens with.
 *
 * Storage is user-writable, so a value that is no longer offered falls back to the default rather
 * than being handed to a provider.
 */
export function initialModel(storage: ModelStorage | null): string {
	if (!storage) return DEFAULT_MODEL;

	try {
		const stored = storage.getItem(MODEL_STORAGE_KEY);
		return stored && isSupportedModel(stored) ? stored : DEFAULT_MODEL;
	} catch (error) {
		console.error("Failed to read from localStorage", error);
		return DEFAULT_MODEL;
	}
}

/** Remember an explicit selection, ignoring anything the picker does not offer. */
export function persistModel(
	model: string,
	storage: ModelStorage | null,
): void {
	if (!model || !isSupportedModel(model) || !storage) return;

	try {
		storage.setItem(MODEL_STORAGE_KEY, model);
	} catch (error) {
		console.error("Failed to write to localStorage", error);
	}
}

function browserStorage(): ModelStorage | null {
	try {
		return typeof window === "undefined" ? null : window.localStorage;
	} catch {
		return null;
	}
}

export function useModel() {
	const [model, setModel] = useQueryState("model", {
		defaultValue: initialModel(browserStorage()),
	});

	useEffect(() => {
		persistModel(model, browserStorage());
	}, [model]);

	return [model, setModel] as const;
}
