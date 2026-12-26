import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import {
  extractImages,
  extractSequentialTailSpec,
  formatSequentialPageUrl,
  isMangaHtml,
} from "./mangaPipeline";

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

  test("extracts all full-res pages from imhentai g_th parseJSON instead of preview thumbnails", () => {
    const html = `<html><body>
      <input type="hidden" id="load_dir" value="028">
      <input type="hidden" id="load_id" value="abc123">
      <input type="hidden" id="load_pages" value="4">
      <img data-src="https://m1.imhentai.xxx/028/other/cover.jpg">
      <div class="left_cover"><img data-src="https://m7.imhentai.xxx/028/abc123/cover.jpg"></div>
      <div id="append_thumbs">
        <img data-src="https://m7.imhentai.xxx/028/abc123/1t.jpg">
        <img data-src="https://m7.imhentai.xxx/028/abc123/2t.png">
      </div>
      <script>
        var g_th = $.parseJSON('{"10":"w,1000,1500","2":"p,1000,1500","1":"j,1000,1500","3":"a,1000,1500"}');
      </script>
    </body></html>`;
    const urls = extractImages(html, "https://imhentai.xxx/gallery/1796479/");
    expect(urls).toEqual([
      "https://m7.imhentai.xxx/028/abc123/1.jpg",
      "https://m7.imhentai.xxx/028/abc123/2.png",
      "https://m7.imhentai.xxx/028/abc123/3.avif",
      "https://m7.imhentai.xxx/028/abc123/10.webp",
    ]);
  });

  test("rebuilds full gallery page list from #load_pages preferring webp on imhentai", () => {
    const html = `<html><body>
      <input type="hidden" id="load_server" value="11">
      <input type="hidden" id="load_dir" value="033">
      <input type="hidden" id="load_id" value="ql097scbua">
      <input type="hidden" id="load_pages" value="3">
      <div id="append_thumbs">
        <img data-src="https://m11.imhentai.xxx/033/ql097scbua/1t.jpg" src="https://imhentai.xxx/images/load_error.png">
      </div>
    </body></html>`;
    expect(extractImages(html, "https://imhentai.xxx/gallery/1796479/")).toEqual([
      "https://m11.imhentai.xxx/033/ql097scbua/1.webp",
      "https://m11.imhentai.xxx/033/ql097scbua/2.webp",
      "https://m11.imhentai.xxx/033/ql097scbua/3.webp",
    ]);
  });

  test("extracts direct g_th object literal and skips thumb_flag / load_error noise", () => {
    const html = `<html><body>
      <input type="hidden" id="load_server" value="11">
      <input type="hidden" id="load_dir" value="033">
      <input type="hidden" id="load_id" value="ql097scbua">
      <img class="thumb_flag" src="/images/jap.png">
      <script>
        var g_th = {"1":"w,1280,1800","2":"j,1280,1800,extra"};
      </script>
    </body></html>`;
    expect(extractImages(html, "https://imhentai.xxx/gallery/1796479/")).toEqual([
      "https://m11.imhentai.xxx/033/ql097scbua/1.webp",
      "https://m11.imhentai.xxx/033/ql097scbua/2.jpg",
    ]);
  });

  test("skips thumb_flag and load_error in generic img fallback", () => {
    const html = `<html><body>
      <img class="thumb_flag" src="/images/jap.png">
      <img src="/images/load_error.png">
      <img src="/uploads/001.jpg">
    </body></html>`;
    expect(extractImages(html, "https://example.com/ch/1/")).toEqual([
      "https://example.com/uploads/001.jpg",
    ]);
  });

  test("extracts numbered hentai-one article pages while skipping cover and other articles", () => {
    const html = `<html><body>
      <img src="https://cdn.imagedeliveries.com/4431428/thumbnails/cover.webp">
      <img src="https://cdn.imagedeliveries.com/4431428/thumbnails/10.webp">
      <img src="https://cdn.imagedeliveries.com/4431428/thumbnails/1.webp">
      <img src="https://cdn.imagedeliveries.com/4431428/thumbnails/2.webp">
      <img src="https://cdn.imagedeliveries.com/9999999/thumbnails/1.webp">
    </body></html>`;
    expect(extractImages(html, "https://en.hentai-one.com/articles/4431428")).toEqual([
      "https://cdn.imagedeliveries.com/4431428/thumbnails/1.webp",
      "https://cdn.imagedeliveries.com/4431428/thumbnails/2.webp",
      "https://cdn.imagedeliveries.com/4431428/thumbnails/10.webp",
    ]);
  });
});

describe("extractSequentialTailSpec & formatSequentialPageUrl", () => {
  test("detects MangaHub-style 6-page truncated SSR preview and sets highConfidence", () => {
    const pageUrl = "https://mangahub.io/chapter/the-villainess-starts-from-scratch/chapter-27";
    const imgs = [1, 2, 3, 4, 5, 6]
      .map(
        (n) =>
          `<img src="https://imgx.mghcdn.com/the-villainess-starts-from-scratch/27/${n}.jpg" data-reader-page="${n - 1}"/><p class="_3w1ww">${n}/6</p>`,
      )
      .join("");
    const html = `<html><body><div id="mangareader">${imgs}</div></body></html>`;
    const urls = extractImages(html, pageUrl);
    expect(urls.length).toBe(6);
    expect(isMangaHtml(html, pageUrl)).toBe(true);

    const spec = extractSequentialTailSpec(urls, html, pageUrl);
    expect(spec).not.toBeNull();
    expect(spec?.start).toBe(7);
    expect(spec?.padWidth).toBe(0);
    expect(spec?.ext).toBe("jpg");
    expect(spec?.highConfidence).toBe(true);
    expect(formatSequentialPageUrl(spec!, 7)).toBe(
      "https://imgx.mghcdn.com/the-villainess-starts-from-scratch/27/7.jpg",
    );
  });

  test("preserves zero-padding for short generic sequential previews", () => {
    const urls = [
      "https://cdn.example.com/ch1/01.png",
      "https://cdn.example.com/ch1/02.png",
      "https://cdn.example.com/ch1/03.png",
    ];
    const spec = extractSequentialTailSpec(urls, "<html><body></body></html>", "https://example.com/ch1");
    expect(spec).not.toBeNull();
    expect(spec?.padWidth).toBe(2);
    expect(spec?.highConfidence).toBe(false);
    expect(formatSequentialPageUrl(spec!, 4)).toBe("https://cdn.example.com/ch1/04.png");
  });

  test("skips probing when ts_reader.run already supplies a complete manifest", () => {
    const urls = [
      "https://cdn.example.com/ch1/1.jpg",
      "https://cdn.example.com/ch1/2.jpg",
    ];
    const payload = JSON.stringify({ sources: [{ source: "s1", images: urls }] });
    const html = `<script>ts_reader.run(${payload});</script>`;
    expect(extractSequentialTailSpec(urls, html, "https://example.com/ch1")).toBeNull();
  });

  test("rejects gaps, mixed prefixes, and large generic lists", () => {
    const gapped = ["https://cdn.example.com/ch1/1.jpg", "https://cdn.example.com/ch1/3.jpg"];
    expect(extractSequentialTailSpec(gapped, "<html></html>", "https://example.com/ch1")).toBeNull();

    const mixed = ["https://cdn.example.com/a/1.jpg", "https://cdn.example.com/b/2.jpg"];
    expect(extractSequentialTailSpec(mixed, "<html></html>", "https://example.com/ch1")).toBeNull();

    const many = Array.from({ length: 15 }, (_, i) => `https://cdn.example.com/ch1/${i + 1}.jpg`);
    expect(extractSequentialTailSpec(many, "<html></html>", "https://example.com/ch1")).toBeNull();
  });
});
