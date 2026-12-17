/** One retrieval request against the reference index. */
export type ReferenceQuery = {
	data: string;
	topK: number;
	includeData: boolean;
	filter: string;
};

/**
 * One match.
 *
 * `data` is optional because the index only returns stored text when `includeData` is set.
 */
export type ReferenceMatch = {
	score: number;
	data?: string;
};

/** Upstash allows `IN ('a','b')` style filters; the ids themselves have to be plain. */
export const REFERENCE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/** A request cannot ask for an unbounded filter. */
export const MAX_REFERENCE_IDS = 50;

export type ReferenceIdsResult =
	| { ok: true; ids: string[] }
	| { ok: false; reason: string };

/**
 * Validate the reference ids a client sent.
 *
 * These values are interpolated into the vector query's filter string next to the tenant
 * predicate, so anything that can close the quote — `'`, a space, parentheses, `OR userId = …` —
 * would rewrite who the retrieval is allowed to see. Only ids that match the storage format are
 * accepted, and a request carrying anything else is refused rather than filtered down, because
 * dropping them silently would answer a different question than the one asked.
 */
export function parseReferenceIds(raw: unknown): ReferenceIdsResult {
	if (raw === undefined || raw === null) return { ok: true, ids: [] };
	if (!Array.isArray(raw))
		return { ok: false, reason: "references must be a list" };
	if (raw.length > MAX_REFERENCE_IDS) {
		return { ok: false, reason: "too many references" };
	}

	const ids: string[] = [];
	for (const value of raw) {
		if (typeof value !== "string" || !REFERENCE_ID_PATTERN.test(value)) {
			return { ok: false, reason: "invalid reference id" };
		}
		ids.push(value);
	}

	return { ok: true, ids };
}

/** The same alphabet the reference ids use; tenant ids are interpolated the same way. */
export function isSafeFilterId(value: string | null | undefined): boolean {
	return typeof value === "string" && REFERENCE_ID_PATTERN.test(value);
}

/** The tenant predicate plus the requested references, both already validated. */
export function referenceFilter(
	userId: string,
	ids: readonly string[],
): string {
	const tenant = `userId = '${userId}'`;
	if (ids.length === 0) return tenant;
	return `${tenant} AND referenceId IN ('${ids.join("','")}')`;
}
