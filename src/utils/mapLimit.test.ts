import { describe, expect, test } from "bun:test";
import { mapLimit } from "./mapLimit";

describe("mapLimit", () => {
  test("preserves order across concurrent workers", async () => {
    const out = await mapLimit([10, 20, 30, 40], 2, async (n) => {
      await new Promise((r) => setTimeout(r, n === 10 ? 15 : 2));
      return n * 2;
    });
    expect(out).toEqual([20, 40, 60, 80]);
  });

  test("stops dequeuing new items once signal aborts", async () => {
    const controller = new AbortController();
    const seen: number[] = [];
    await mapLimit(
      [1, 2, 3, 4, 5],
      1,
      async (n) => {
        seen.push(n);
        if (n === 2) controller.abort();
        return n;
      },
      controller.signal,
    );
    expect(seen).toEqual([1, 2]);
  });
});
