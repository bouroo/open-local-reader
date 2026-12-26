import { describe, expect, test } from "bun:test";
import { fitText, isNativeVisionImageType } from "./mangaPipeline";

function fakeCtx(): CanvasRenderingContext2D {
  const ctx = {
    font: "",
    measureText(text: string) {
      const size = Number(ctx.font.match(/(\d+)px/)?.[1] ?? 10);
      return { width: text.length * size * 0.5 };
    },
  };
  return ctx as unknown as CanvasRenderingContext2D;
}

describe("isNativeVisionImageType", () => {
  test("accepts png and jpeg, rejects webp/avif/gif", () => {
    expect(isNativeVisionImageType("image/png")).toBe(true);
    expect(isNativeVisionImageType("image/jpeg")).toBe(true);
    expect(isNativeVisionImageType("image/webp")).toBe(false);
    expect(isNativeVisionImageType("image/avif")).toBe(false);
    expect(isNativeVisionImageType("image/gif")).toBe(false);
  });
});

describe("fitText", () => {
  test("wraps Thai text without spaces at character boundaries", () => {
    const ctx = fakeCtx();
    const result = fitText(ctx, "สวัสดีครับยินดีต้อนรับสู่โลกใหม่", 100, 200, 16);
    expect(result.lines.length).toBeGreaterThan(1);
    expect(result.lines.join("")).toBe("สวัสดีครับยินดีต้อนรับสู่โลกใหม่");
    expect(result.size).toBeLessThanOrEqual(16);
  });

  test("wraps space-separated words", () => {
    const ctx = fakeCtx();
    const result = fitText(ctx, "hello world this is a test", 80, 200, 16);
    expect(result.lines.length).toBeGreaterThan(1);
    expect(result.lines.join(" ")).toBe("hello world this is a test");
  });

  test("shrinks to fit height", () => {
    const ctx = fakeCtx();
    const result = fitText(ctx, "word ".repeat(40), 60, 20, 20);
    expect(result.size).toBeLessThan(20);
    expect(result.size).toBeGreaterThanOrEqual(8);
  });
});
