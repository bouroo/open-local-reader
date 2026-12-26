import { describe, expect, test } from "bun:test";
import { createTimeoutScope } from "./timeoutSignal";

describe("createTimeoutScope", () => {
  test("aborts and sets didTimeout when timer fires", async () => {
    const scope = createTimeoutScope(20);
    await new Promise((r) => setTimeout(r, 40));
    expect(scope.signal.aborted).toBe(true);
    expect(scope.didTimeout()).toBe(true);
    scope.dispose();
  });

  test("propagates parent abort without marking didTimeout", () => {
    const parent = new AbortController();
    const scope = createTimeoutScope(5_000, parent.signal);
    parent.abort(new DOMException("Cancelled", "AbortError"));
    expect(scope.signal.aborted).toBe(true);
    expect(scope.didTimeout()).toBe(false);
    scope.dispose();
  });

  test("propagates already-aborted parent signal immediately", () => {
    const parent = new AbortController();
    parent.abort();
    const scope = createTimeoutScope(5_000, parent.signal);
    expect(scope.signal.aborted).toBe(true);
    expect(scope.didTimeout()).toBe(false);
    scope.dispose();
  });

  test("dispose cancels pending timeout", async () => {
    const scope = createTimeoutScope(20);
    scope.dispose();
    await new Promise((r) => setTimeout(r, 40));
    expect(scope.signal.aborted).toBe(false);
    expect(scope.didTimeout()).toBe(false);
  });
});
