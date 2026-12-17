import { describe, expect, test } from "bun:test";
import {
	MAX_REFERENCE_IDS,
	isSafeFilterId,
	parseReferenceIds,
	referenceFilter,
} from "./vector-query";

describe("parseReferenceIds", () => {
	test("accepts the ids storage produces", () => {
		expect(parseReferenceIds(["ref-1", "A_b-9", "x".repeat(128)])).toEqual({
			ok: true,
			ids: ["ref-1", "A_b-9", "x".repeat(128)],
		});
	});

	test("absent or empty means no reference filter", () => {
		expect(parseReferenceIds(undefined)).toEqual({ ok: true, ids: [] });
		expect(parseReferenceIds(null)).toEqual({ ok: true, ids: [] });
		expect(parseReferenceIds([])).toEqual({ ok: true, ids: [] });
	});

	test("rejects quote and operator shaped ids", () => {
		for (const value of [
			"' OR userId = 'victim",
			"ref-1' OR '1'='1",
			"ref'1",
			"1) OR (userId = 'victim",
			"ref 1",
			"ref(1)",
			"ref,1",
			"ref-1\n",
			"",
			"x".repeat(129),
		]) {
			expect(parseReferenceIds([value]).ok).toBe(false);
		}
	});

	test("rejects non-strings, a non-list and an unbounded list", () => {
		expect(parseReferenceIds("ref-1").ok).toBe(false);
		expect(parseReferenceIds([1]).ok).toBe(false);
		expect(parseReferenceIds([null]).ok).toBe(false);
		expect(
			parseReferenceIds(
				Array.from({ length: MAX_REFERENCE_IDS + 1 }, (_, i) => `ref-${i}`),
			).ok,
		).toBe(false);
		expect(
			parseReferenceIds(
				Array.from({ length: MAX_REFERENCE_IDS }, (_, i) => `ref-${i}`),
			).ok,
		).toBe(true);
	});
});

describe("referenceFilter", () => {
	test("keeps the tenant predicate first", () => {
		expect(referenceFilter("user-a", ["ref-1", "ref-2"])).toBe(
			"userId = 'user-a' AND referenceId IN ('ref-1','ref-2')",
		);
	});

	test("a request without references still scopes to the user", () => {
		expect(referenceFilter("user-a", [])).toBe("userId = 'user-a'");
	});
});

describe("isSafeFilterId", () => {
	test("only accepts the storage alphabet", () => {
		expect(isSafeFilterId("user_2abcDEF")).toBe(true);
		expect(isSafeFilterId("' OR userId = 'victim")).toBe(false);
		expect(isSafeFilterId("user a")).toBe(false);
		expect(isSafeFilterId(null)).toBe(false);
		expect(isSafeFilterId(undefined)).toBe(false);
	});
});
