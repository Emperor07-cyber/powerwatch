import { describe, expect, test } from "bun:test";
import { fromWATInput, toWATInput } from "../web/src/format";

describe("Lagos (WAT) form times", () => {
  test("renders a UTC instant as WAT wall clock", () => {
    expect(toWATInput(Date.UTC(2026, 10, 15, 20, 30))).toBe("2026-11-15T21:30");
  });

  test("reads a WAT wall clock as the matching UTC instant", () => {
    expect(fromWATInput("2026-11-15T21:30")).toBe(Date.UTC(2026, 10, 15, 20, 30));
  });

  test("rolls over midnight in both directions", () => {
    expect(toWATInput(Date.UTC(2026, 11, 4, 23, 30))).toBe("2026-12-05T00:30");
    expect(fromWATInput("2026-12-05T00:30")).toBe(Date.UTC(2026, 11, 4, 23, 30));
  });

  test("accepts values that include seconds", () => {
    expect(fromWATInput("2026-11-15T21:30:00")).toBe(Date.UTC(2026, 10, 15, 20, 30));
  });

  test("rejects an unparseable value", () => {
    expect(Number.isNaN(fromWATInput("not-a-date"))).toBe(true);
    expect(Number.isNaN(fromWATInput(""))).toBe(true);
  });

  test("round-trips the current minute", () => {
    const now = Date.UTC(2026, 11, 5, 8, 45, 0);
    expect(fromWATInput(toWATInput(now))).toBe(now);
  });
});
