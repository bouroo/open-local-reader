import { describe, expect, test } from "bun:test";
import {
  diagnoseEmptyMangaPage,
  fitText,
  getRenderScale,
  isMangaHtml,
  isNativeVisionImageType,
  mangaSeriesKey,
} from "./mangaPipeline";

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
    expect(result.lineHeight).toBeGreaterThan(result.size * 1.25);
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

describe("isMangaHtml & mangaSeriesKey", () => {
  test("detects ts_reader non-novel pages like kingofshojo", () => {
    const html = `<script>ts_reader.run({"is_novel":false,"sources":[{"source":"Server 1","images":["https://cdn.example.com/1.webp"]}]});</script>`;
    expect(isMangaHtml(html, "https://kingofshojo.com/this-is-how-revenge-is-done-chapter-40/")).toBe(true);
    const novelHtml = `<script>ts_reader.run({"is_novel":true,"sources":[{"source":"Server 1","images":["https://cdn.example.com/1.webp"]}]});</script>`;
    expect(isMangaHtml(novelHtml, "https://example.com/novel-chapter-1/")).toBe(false);
  });

  test("detects /gallery/<id>/ pages with multiple images", () => {
    const html = `<html><body><img src="https://cdn.example.com/1.jpg"><img src="https://cdn.example.com/2.jpg"></body></html>`;
    expect(isMangaHtml(html, "https://example.com/gallery/1796479/")).toBe(true);
    expect(isMangaHtml(html, "https://example.com/novel/chapter-1/")).toBe(false);
  });

  test("derives consistent series key across chapter numbers", () => {
    expect(mangaSeriesKey("https://kingofshojo.com/this-is-how-revenge-is-done-chapter-40/")).toBe(
      "kingofshojo.com/this-is-how-revenge-is-done",
    );
    expect(mangaSeriesKey("https://kingofshojo.com/this-is-how-revenge-is-done-chapter-41/")).toBe(
      "kingofshojo.com/this-is-how-revenge-is-done",
    );
  });
});

describe("diagnoseEmptyMangaPage", () => {
  test("identifies mangafire.to, Turnstile challenges, and generic SPA shells", () => {
    expect(
      diagnoseEmptyMangaPage(
        '<html><body><div id="root"></div></body></html>',
        "https://mangafire.to/title/9yowx-this-is-how-revenge-is-done/chapter/0wd97y5",
      ),
    ).toContain("Turnstile");
    expect(
      diagnoseEmptyMangaPage(
        '<html><script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script></html>',
        "https://example.com/chapter/1",
      ),
    ).toContain("challenge");
    expect(
      diagnoseEmptyMangaPage('<html><body><div id="app"></div></body></html>', "https://example.com/chapter/1"),
    ).toContain("client-side JavaScript app");
    expect(
      diagnoseEmptyMangaPage('<html><body><div id="app-root"></div></body></html>', "https://example.com/chapter/1"),
    ).toContain("client-side JavaScript app");
  });
});

describe("mobile readability & GPU limits", () => {
  test("fitText respects mobile minSize floor and reports fits=false on overflow", () => {
    const ctx = fakeCtx();
    const res = fitText(ctx, "word ".repeat(30), 60, 24, 32, "Sarabun, sans-serif", 18);
    expect(res.size).toBe(18);
    expect(res.fits).toBe(false);
  });

  test("getRenderScale clamps oversized scans safely", () => {
    expect(getRenderScale(800, 1500)).toBe(1);
    expect(getRenderScale(4096, 1500)).toBe(0.5);
    expect(getRenderScale(800, 8192)).toBe(0.5);
    expect(getRenderScale(2048, 1500, true)).toBe(0.5);
    expect(getRenderScale(800, 4096, true)).toBe(0.5);
  });
});



