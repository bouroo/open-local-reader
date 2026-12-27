import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { SiteRegistry } from "./registry";
import {
  detectSequentialTail,
  diagnoseUnreadablePage,
  formatSequentialPageUrl,
  isMangaSite,
  mangaSeriesKey,
  resolveSiteChapter,
} from "./index";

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

async function images(html: string, url: string): Promise<string[]> {
  const chapter = await resolveSiteChapter({ url, html });
  return chapter.images;
}

function stubFetch(handler: (url: string) => Response | Promise<Response>): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    return handler(url);
  }) as unknown as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

describe("site plugin resolution", () => {
  test("reads ts_reader.run sources (MangaKimi-style)", async () => {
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
    expect(await images(html, "https://www.mangakimi.com/series-53/")).toEqual([
      "https://img.example.com/2026/12/a.jpg",
      "https://img.example.com/2026/12/b.jpg",
    ]);
  });

  test("falls back to img extraction when ts_reader is malformed", async () => {
    const html = `<html><body><script>ts_reader.run({not json});</script><img src="/uploads/001.jpg"></body></html>`;
    expect(await images(html, "https://example.com/chapter/5/")).toEqual([
      "https://example.com/uploads/001.jpg",
    ]);
  });

  test("extracts img tags with absolute resolution and skips noise", async () => {
    const html = `<html><body>
      <img src="/wp-content/uploads/logo.png" alt="site logo">
      <img data-src="/uploads/001.jpg">
      <img src="/uploads/002.jpg">
      <img src="/uploads/banner.gif">
    </body></html>`;
    expect(await images(html, "https://example.com/chapter/5/")).toEqual([
      "https://example.com/uploads/001.jpg",
      "https://example.com/uploads/002.jpg",
    ]);
  });

  test("prefers full-size srcset, original attrs, picture sources, and gallery links", async () => {
    const html = `<html><body>
      <img src="/uploads/a-small.jpg" srcset="/uploads/a-small.jpg 300w, /uploads/a-big.jpg 1200w">
      <img src="/uploads/placeholder.gif" data-original="/uploads/b.jpg">
      <a href="/uploads/c.jpg"><img src="/uploads/c-thumb.jpg"></a>
      <picture>
        <source srcset="/uploads/d-small.jpg 400w, /uploads/d-big.jpg 1600w">
        <img src="/uploads/d-small.jpg">
      </picture>
    </body></html>`;
    expect(await images(html, "https://example.com/chapter/5/")).toEqual([
      "https://example.com/uploads/a-big.jpg",
      "https://example.com/uploads/b.jpg",
      "https://example.com/uploads/c.jpg",
      "https://example.com/uploads/d-big.jpg",
    ]);
  });

  test("extracts all full-res pages from imhentai g_th parseJSON instead of preview thumbnails", async () => {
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
    expect(await images(html, "https://imhentai.xxx/gallery/1796479/")).toEqual([
      "https://m7.imhentai.xxx/028/abc123/1.jpg",
      "https://m7.imhentai.xxx/028/abc123/2.png",
      "https://m7.imhentai.xxx/028/abc123/3.avif",
      "https://m7.imhentai.xxx/028/abc123/10.webp",
    ]);
  });

  test("rebuilds full gallery page list from #load_pages preferring webp on imhentai", async () => {
    const html = `<html><body>
      <input type="hidden" id="load_server" value="11">
      <input type="hidden" id="load_dir" value="033">
      <input type="hidden" id="load_id" value="ql097scbua">
      <input type="hidden" id="load_pages" value="3">
      <div id="append_thumbs">
        <img data-src="https://m11.imhentai.xxx/033/ql097scbua/1t.jpg" src="https://imhentai.xxx/images/load_error.png">
      </div>
    </body></html>`;
    expect(await images(html, "https://imhentai.xxx/gallery/1796479/")).toEqual([
      "https://m11.imhentai.xxx/033/ql097scbua/1.webp",
      "https://m11.imhentai.xxx/033/ql097scbua/2.webp",
      "https://m11.imhentai.xxx/033/ql097scbua/3.webp",
    ]);
  });

  test("extracts direct g_th object literal and skips thumb_flag / load_error noise", async () => {
    const html = `<html><body>
      <input type="hidden" id="load_server" value="11">
      <input type="hidden" id="load_dir" value="033">
      <input type="hidden" id="load_id" value="ql097scbua">
      <img class="thumb_flag" src="/images/jap.png">
      <script>
        var g_th = {"1":"w,1280,1800","2":"j,1280,1800,extra"};
      </script>
    </body></html>`;
    expect(await images(html, "https://imhentai.xxx/gallery/1796479/")).toEqual([
      "https://m11.imhentai.xxx/033/ql097scbua/1.webp",
      "https://m11.imhentai.xxx/033/ql097scbua/2.jpg",
    ]);
  });

  test("skips thumb_flag and load_error in generic img fallback", async () => {
    const html = `<html><body>
      <img class="thumb_flag" src="/images/jap.png">
      <img src="/images/load_error.png">
      <img src="/uploads/001.jpg">
    </body></html>`;
    expect(await images(html, "https://example.com/ch/1/")).toEqual([
      "https://example.com/uploads/001.jpg",
    ]);
  });

  test("upgrades hentai-one article thumbnails to full-resolution viewer pages", async () => {
    const html = `<html><body>
      <img src="https://cdn.imagedeliveries.com/4431428/thumbnails/cover.webp">
      <img src="https://cdn.imagedeliveries.com/4431428/thumbnails/10.webp">
      <img src="https://cdn.imagedeliveries.com/4431428/thumbnails/1.webp">
      <img src="https://cdn.imagedeliveries.com/4431428/thumbnails/2.webp">
      <img src="https://cdn.imagedeliveries.com/9999999/thumbnails/1.webp">
    </body></html>`;
    const viewerHtml = `<html><script>self.__next_f.push([1,"{\\"slides\\":[{\\"src\\":\\"https://cdn.imagedeliveries.com/4431428/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/1.webp\\"},{\\"src\\":\\"https://cdn.imagedeliveries.com/4431428/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/2.webp\\"},{\\"src\\":\\"https://cdn.imagedeliveries.com/4431428/cccccccccccccccccccccccccccccccccccccccc/10.webp\\"}]}"])</script></html>`;
    let requested = "";
    const restore = stubFetch((url) => {
      requested = url;
      return new Response(viewerHtml, { status: 200 });
    });
    try {
      expect(await images(html, "https://en.hentai-one.com/articles/4431428")).toEqual([
        "https://cdn.imagedeliveries.com/4431428/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/1.webp",
        "https://cdn.imagedeliveries.com/4431428/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/2.webp",
        "https://cdn.imagedeliveries.com/4431428/cccccccccccccccccccccccccccccccccccccccc/10.webp",
      ]);
      expect(requested).toContain(
        encodeURIComponent("https://en.hentai-one.com/viewer?articleId=4431428&page=1"),
      );
    } finally {
      restore();
    }
  });

  test("keeps hentai-one article thumbnails ordered when the viewer page is unavailable", async () => {
    const html = `<html><body>
      <img src="https://cdn.imagedeliveries.com/4431428/thumbnails/cover.webp">
      <img src="https://cdn.imagedeliveries.com/4431428/thumbnails/10.webp">
      <img src="https://cdn.imagedeliveries.com/4431428/thumbnails/1.webp">
      <img src="https://cdn.imagedeliveries.com/4431428/thumbnails/2.webp">
      <img src="https://cdn.imagedeliveries.com/9999999/thumbnails/1.webp">
    </body></html>`;
    const restore = stubFetch(() => new Response("", { status: 404 }));
    try {
      expect(await images(html, "https://en.hentai-one.com/articles/4431428")).toEqual([
        "https://cdn.imagedeliveries.com/4431428/thumbnails/1.webp",
        "https://cdn.imagedeliveries.com/4431428/thumbnails/2.webp",
        "https://cdn.imagedeliveries.com/4431428/thumbnails/10.webp",
      ]);
    } finally {
      restore();
    }
  });

  test("reads full-resolution hentai-one viewer pages directly", async () => {
    const html = `<html><script>self.__next_f.push([1,"{\\"slides\\":[{\\"src\\":\\"https://cdn.imagedeliveries.com/4431428/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/1.webp\\"},{\\"src\\":\\"https://cdn.imagedeliveries.com/4431428/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/2.webp\\"}]}"])</script></html>`;
    const restore = stubFetch(() => {
      throw new Error("should not fetch the viewer page again");
    });
    try {
      expect(await images(html, "https://en.hentai-one.com/viewer?articleId=4431428&page=1")).toEqual([
        "https://cdn.imagedeliveries.com/4431428/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/1.webp",
        "https://cdn.imagedeliveries.com/4431428/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/2.webp",
      ]);
    } finally {
      restore();
    }
  });
});

describe("chapter navigation", () => {
  test("keeps the imhentai chapter links", async () => {
    const html = `<html><body>
      <input type="hidden" id="load_dir" value="028">
      <input type="hidden" id="load_id" value="abc123">
      <input type="hidden" id="load_pages" value="2">
      <div id="append_thumbs">
        <img data-src="https://m7.imhentai.xxx/028/abc123/1t.jpg">
      </div>
      <a href="/gallery/1796479/2/">Next</a>
      <a href="/gallery/1796478/">Previous</a>
    </body></html>`;
    const chapter = await resolveSiteChapter({ url: "https://imhentai.xxx/gallery/1796479/", html });
    expect(chapter.nextUrl).toBe("https://imhentai.xxx/gallery/1796479/2/");
    expect(chapter.prevUrl).toBe("https://imhentai.xxx/gallery/1796478/");
  });

  test("keeps the article gallery chapter links", async () => {
    const html = `<html><body>
      <img src="https://cdn.imagedeliveries.com/4431428/thumbnails/1.webp">
      <img src="https://cdn.imagedeliveries.com/4431428/thumbnails/2.webp">
      <a href="/articles/4431429">Next</a>
    </body></html>`;
    const restore = stubFetch(() => new Response("", { status: 404 }));
    try {
      const chapter = await resolveSiteChapter({ url: "https://en.hentai-one.com/articles/4431428", html });
      expect(chapter.nextUrl).toBe("https://en.hentai-one.com/articles/4431429");
    } finally {
      restore();
    }
  });

  test("falls back to the page labels when the ts_reader payload has no links", async () => {
    const payload = JSON.stringify({
      sources: [
        { source: "server 1", images: ["https://img.example.com/a.jpg", "https://img.example.com/b.jpg"] },
      ],
    });
    const html = `<html><body><script>ts_reader.run(${payload});</script>
      <a href="/chapter-2">Next</a>
    </body></html>`;
    const chapter = await resolveSiteChapter({ url: "https://www.mangakimi.com/series-53/", html });
    expect(chapter.nextUrl).toBe("https://www.mangakimi.com/chapter-2");
  });
});

describe("isMangaSite & mangaSeriesKey", () => {
  test("detects ts_reader non-novel pages like kingofshojo", () => {
    const html = `<script>ts_reader.run({"is_novel":false,"sources":[{"source":"Server 1","images":["https://cdn.example.com/1.webp"]}]});</script>`;
    expect(isMangaSite({ html, url: "https://kingofshojo.com/this-is-how-revenge-is-done-chapter-40/" })).toBe(true);
    const novelHtml = `<script>ts_reader.run({"is_novel":true,"sources":[{"source":"Server 1","images":["https://cdn.example.com/1.webp"]}]});</script>`;
    expect(isMangaSite({ html: novelHtml, url: "https://example.com/novel-chapter-1/" })).toBe(false);
  });

  test("detects /gallery/<id>/ pages with multiple images", () => {
    const html = `<html><body><img src="https://cdn.example.com/1.jpg"><img src="https://cdn.example.com/2.jpg"></body></html>`;
    expect(isMangaSite({ html, url: "https://example.com/gallery/1796479/" })).toBe(true);
    expect(isMangaSite({ html, url: "https://example.com/novel/chapter-1/" })).toBe(false);
  });

  test("treats comix.li chapter pages as manga", () => {
    const html = `<html><body><div id="app-root"></div></body></html>`;
    expect(isMangaSite({ html, url: "https://comix.li/title/80d0m-x/10464694-chapter-1" })).toBe(true);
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

describe("detectSequentialTail & formatSequentialPageUrl", () => {
  test("detects MangaHub-style 6-page truncated SSR preview and sets highConfidence", async () => {
    const pageUrl = "https://mangahub.io/chapter/the-villainess-starts-from-scratch/chapter-27";
    const imgs = [1, 2, 3, 4, 5, 6]
      .map(
        (n) =>
          `<img src="https://imgx.mghcdn.com/the-villainess-starts-from-scratch/27/${n}.jpg" data-reader-page="${n - 1}"/><p class="_3w1ww">${n}/6</p>`,
      )
      .join("");
    const html = `<html><body><div id="mangareader">${imgs}</div></body></html>`;
    const urls = await images(html, pageUrl);
    expect(urls.length).toBe(6);
    expect(isMangaSite({ html, url: pageUrl })).toBe(true);

    const spec = detectSequentialTail(urls, html);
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
    const spec = detectSequentialTail(urls, "<html><body></body></html>");
    expect(spec).not.toBeNull();
    expect(spec?.padWidth).toBe(2);
    expect(spec?.highConfidence).toBe(false);
    expect(formatSequentialPageUrl(spec!, 4)).toBe("https://cdn.example.com/ch1/04.png");
  });

  test("skips probing when ts_reader.run already supplies a complete manifest", async () => {
    const urls = [
      "https://cdn.example.com/ch1/1.jpg",
      "https://cdn.example.com/ch1/2.jpg",
    ];
    const payload = JSON.stringify({ sources: [{ source: "s1", images: urls }] });
    const html = `<script>ts_reader.run(${payload});</script>`;
    const chapter = await resolveSiteChapter({ html, url: "https://example.com/ch1" });
    expect(chapter.tail).toBeUndefined();
  });

  test("rejects gaps, mixed prefixes, and large generic lists", () => {
    const gapped = ["https://cdn.example.com/ch1/1.jpg", "https://cdn.example.com/ch1/3.jpg"];
    expect(detectSequentialTail(gapped, "<html></html>")).toBeNull();

    const mixed = ["https://cdn.example.com/a/1.jpg", "https://cdn.example.com/b/2.jpg"];
    expect(detectSequentialTail(mixed, "<html></html>")).toBeNull();

    const many = Array.from({ length: 15 }, (_, i) => `https://cdn.example.com/ch1/${i + 1}.jpg`);
    expect(detectSequentialTail(many, "<html></html>")).toBeNull();
  });
});

describe("SiteRegistry", () => {
  test("asks only the first plugin that claims the page", () => {
    let secondAsked = 0;
    const registry = new SiteRegistry()
      .register({
        id: "first",
        title: "first",
        kind: () => "manga",
        matches: () => true,
        resolve: () => ({ images: [] }),
      })
      .register({
        id: "second",
        title: "second",
        kind: () => "manga",
        matches: () => {
          secondAsked++;
          return true;
        },
        resolve: () => ({ images: [] }),
      });
    expect(registry.owner({ url: "https://example.com/", html: "" })?.id).toBe("first");
    expect(secondAsked).toBe(0);
  });

  test("rejects a duplicate plugin id", () => {
    const registry = new SiteRegistry().register({
      id: "same",
      title: "same",
      kind: () => "manga",
      matches: () => false,
      resolve: () => null,
    });
    expect(() =>
      registry.register({ id: "same", title: "same", kind: () => "manga", matches: () => false, resolve: () => null }),
    ).toThrow("already registered");
  });
});

describe("diagnoseUnreadablePage", () => {
  test("identifies mangafire.to, Turnstile challenges, and generic SPA shells", () => {    expect(
      diagnoseUnreadablePage({
        html: '<html><body><div id="root"></div></body></html>',
        url: "https://mangafire.to/title/9yowx-this-is-how-revenge-is-done/chapter/0wd97y5",
      }),
    ).toContain("Turnstile");
    expect(
      diagnoseUnreadablePage({
        html: '<html><script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script></html>',
        url: "https://example.com/chapter/1",
      }),
    ).toContain("challenge");
    expect(
      diagnoseUnreadablePage({
        html: '<html><body><div id="app"></div></body></html>',
        url: "https://example.com/chapter/1",
      }),
    ).toContain("client-side JavaScript app");
    expect(
      diagnoseUnreadablePage({
        html: '<html><body><div id="app-root"></div></body></html>',
        url: "https://example.com/chapter/1",
      }),
    ).toContain("client-side JavaScript app");
  });
});

describe("ezmanga.org plugin", () => {
  const pageUrl = "https://ezmanga.org/series/the-troublemaker-daughter-of-the-grand-duke-wants-to-live-alone/chapter-1";
  const pageHtml = `<html><body>
    <img class="r-page-img" src="https://media.ezmanga.org/file/x/upload/series/s/f6/V0/00.webp" alt="Page 1">
    <img class="r-page-img" src="https://media.ezmanga.org/file/x/upload/series/s/cC/qV/01.webp" alt="Page 2">
    <img class="rsi-cover-img" src="https://media.ezmanga.org/file/x/upload/2026/12/23/cover.webp">
    <img class="ss-img" src="https://media.ezmanga.org/file/13VSBnk1m/preview.webp">
  </body></html>`;

  function stubApi(payload: unknown, status = 200): () => void {
    const original = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    return () => {
      globalThis.fetch = original;
    };
  }

  test("uses the chapter API and never includes sidebar preview covers", async () => {
    const restore = stubApi({
      slug: "chapter-1",
      requiresPurchase: false,
      images: [
        { url: "https://media.ezmanga.org/file/x/upload/series/s/f6/V0/00.webp", order: 0 },
        { url: "https://media.ezmanga.org/file/x/upload/series/s/cC/qV/01.webp", order: 1 },
      ],
      navigation: { prev: null, next: { slug: "chapter-2" } },
      series: { slug: "the-troublemaker-daughter-of-the-grand-duke-wants-to-live-alone" },
    });
    try {
      const chapter = await resolveSiteChapter({ html: pageHtml, url: pageUrl });
      expect(chapter.images).toEqual([
        "https://media.ezmanga.org/file/x/upload/series/s/f6/V0/00.webp",
        "https://media.ezmanga.org/file/x/upload/series/s/cC/qV/01.webp",
      ]);
      expect(chapter.nextUrl).toBe(
        "https://ezmanga.org/series/the-troublemaker-daughter-of-the-grand-duke-wants-to-live-alone/chapter-2",
      );
      expect(chapter.seriesKey).toBe(
        "ezmanga.org/series/the-troublemaker-daughter-of-the-grand-duke-wants-to-live-alone",
      );
      expect(chapter.tail).toBeUndefined();
    } finally {
      restore();
    }
  });

  test("refuses locked chapters instead of showing preview images", async () => {
    const restore = stubApi({ requiresPurchase: true, images: [] });
    try {
      const chapter = await resolveSiteChapter({
        html: `${pageHtml}<p>Premium Chapter</p>`,
        url: pageUrl,
      });
      expect(chapter.images).toEqual([]);
      expect(
        diagnoseUnreadablePage({ html: `${pageHtml}<p>Premium Chapter</p>`, url: pageUrl }),
      ).toContain("locked");
    } finally {
      restore();
    }
  });

  test("falls back to reader page images when the API is unavailable", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    try {
      const chapter = await resolveSiteChapter({ html: pageHtml, url: pageUrl });
      expect(chapter.images).toEqual([
        "https://media.ezmanga.org/file/x/upload/series/s/f6/V0/00.webp",
        "https://media.ezmanga.org/file/x/upload/series/s/cC/qV/01.webp",
      ]);
    } finally {
      globalThis.fetch = original;
    }
  });

  test("only claims ezmanga chapter URLs", () => {
    expect(isMangaSite({ html: "", url: pageUrl })).toBe(true);
    expect(isMangaSite({ html: "", url: "https://ezmanga.org/series/only-series" })).toBe(false);
    expect(isMangaSite({ html: "", url: "https://example.com/series/a/chapter-1" })).toBe(false);
  });
});
