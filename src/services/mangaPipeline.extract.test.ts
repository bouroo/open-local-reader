import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { extractImages } from "./mangaPipeline";

const win = new Window();
Object.defineProperty(globalThis, "DOMParser", {
  value: win.DOMParser,
  configurable: true,
  writable: true,
});
Object.defineProperty(globalThis, "document", {
  value: win.document,
  configurable: true,
  writable: true,
});

describe("extractImages", () => {
  test("extracts img tags with absolute resolution and skips noise", () => {
    const html = `<html><body>
      <img src="/wp-content/uploads/logo.png" alt="site logo">
      <img data-src="/uploads/001.jpg">
      <img src="/uploads/002.jpg">
      <img src="/uploads/banner.gif">
    </body></html>`;
    const urls = extractImages(html, "https://example.com/chapter/5/");
    expect(urls).toEqual([
      "https://example.com/uploads/001.jpg",
      "https://example.com/uploads/002.jpg",
    ]);
  });

  test("extracts ts_reader.run sources (MangaKimi-style)", () => {
    const payload = JSON.stringify({
      post_id: 1,
      sources: [
        { source: "server 1", images: ["https://img.example.com/2026/12/a.jpg", "https://img.example.com/2026/12/b.jpg"] },
      ],
    });
    const html = `<html><body><div id="readerarea"></div>
      <script>ts_reader.run(${payload});</script>
      <img src="/ad/banner.gif">
    </body></html>`;
    const urls = extractImages(html, "https://www.mangakimi.com/series-53/");
    expect(urls).toEqual([
      "https://img.example.com/2026/12/a.jpg",
      "https://img.example.com/2026/12/b.jpg",
    ]);
  });

  test("falls back to img extraction when ts_reader is malformed", () => {
    const html = `<html><body><script>ts_reader.run({not json});</script><img src="/uploads/001.jpg"></body></html>`;
    expect(extractImages(html, "https://example.com/chapter/5/")).toEqual([
      "https://example.com/uploads/001.jpg",
    ]);
  });
});
