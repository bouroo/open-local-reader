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
