import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { formatProxyError, isKnownGatedMangaHost, parseChapter } from "./novelParser";
import { errorMessage } from "@/utils/errorMessage";

const win = new Window({ url: "https://example.com/book/chapter-1" });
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
Object.defineProperty(globalThis, "window", {
  value: win,
  configurable: true,
  writable: true,
});

const html = `
<!doctype html>
<html>
  <head><title>Chapter 1</title></head>
  <body>
    <h1>Chapter 1: The <em>Beginning</em></h1>
    <article>
      <p>This is the first paragraph of the chapter, long enough to count.</p>
      <p>This is the second paragraph with some <em>emphasis</em> and more text.</p>
      <p>This is the third paragraph and it also has enough characters.</p>
    </article>
    <a href="/book/chapter-0">Previous Chapter</a>
    <a href="/book/chapter-2">Next Chapter</a>
  </body>
</html>
`;

describe("parseChapter", () => {
  test("extracts title, paragraphs, nav links and series key", () => {
    const chapter = parseChapter(html, "https://example.com/book/chapter-1");
    expect(chapter.title).toBe("Chapter 1: The Beginning");
    expect(chapter.paragraphs.length).toBe(3);
    expect(chapter.paragraphs[0].source).toContain("first paragraph");
    expect(chapter.paragraphs[1].sourceHtml).toContain("<em>emphasis</em>");
    expect(chapter.nextUrl).toBe("https://example.com/book/chapter-2");
    expect(chapter.prevUrl).toBe("https://example.com/book/chapter-0");
    expect(chapter.seriesKey).toBe("example.com/book");
  });

  test("throws when no content is found", () => {
    expect(() => parseChapter("<html><body><div>hello</div></body></html>", "https://example.com/x")).toThrow(
      "No chapter content found",
    );
  });
});

describe("formatProxyError & errorMessage", () => {
  test("explains mangafire.to 404/403 openresty HTML response clearly", () => {
    const url = "https://mangafire.to/title/9yowx-this-is-how-revenge-is-done/chapter/0wd97y5";
    expect(isKnownGatedMangaHost(url)).toBe(true);
    const msg = formatProxyError(404, "", "<html><head><title>404 Not Found</title></head></html>", url);
    expect(msg).toContain("mangafire.to");
    expect(msg).toContain("HTTP 404");
    expect(msg).toContain("Turnstile");
    expect(msg).toContain("CBZ");
  });

  test("explains comix.li (and mirrors) openresty 404 and app-root SPA shell clearly", () => {
    const url = "https://comix.li/title/d1rr0-the-villainess-starts-from-scratch/12076516-chapter-28";
    expect(isKnownGatedMangaHost(url)).toBe(true);
    expect(isKnownGatedMangaHost("https://comix.st/title/abc")).toBe(true);
    expect(isKnownGatedMangaHost("https://comix.ws/title/abc")).toBe(true);
    expect(isKnownGatedMangaHost("https://comix.to/title/abc")).toBe(true);

    const proxyMsg = formatProxyError(
      404,
      "",
      "<html><head><title>404 Not Found</title></head><body><center>openresty</center></body></html>",
      url,
    );
    expect(proxyMsg).toContain("comix.li");
    expect(proxyMsg).toContain("Turnstile");
    expect(proxyMsg).toContain("CBZ");

    const spaHtml = `<html><body class="rpage-body"><div id="app-root"></div></body></html>`;
    expect(() => parseChapter(spaHtml, url)).toThrow("Turnstile");
  });

  test("explains Cloudflare bot-verification challenge on imhentai.xxx clearly", () => {
    const url = "https://imhentai.xxx/gallery/1796479/";
    const challengeHtml =
      '<!DOCTYPE html><html><head><title>Just a moment...</title></head><body><script>window._cf_chl_opt = {};</script></body></html>';
    const msg = formatProxyError(403, "", challengeHtml, url);
    expect(msg).toContain("imhentai.xxx");
    expect(msg).toContain("bot-verification challenge");
    expect(msg).toContain("HTTP 403");
    expect(msg).toContain("CBZ");

    expect(() => parseChapter(challengeHtml, url)).toThrow("bot-verification challenge");
    expect(() =>
      parseChapter('<html><body><img src="/1.jpg"><img src="/2.jpg"></body></html>', url),
    ).toThrow("image gallery or manga");
  });

  test("explains Cloudflare WAF block on en.hentai-one.com clearly", () => {
    const url = "https://en.hentai-one.com/articles/4431428";
    const wafHtml =
      "<html><head><title>Attention Required! | Cloudflare</title></head><body><h1>Sorry, you have been blocked</h1></body></html>";
    const msg = formatProxyError(403, "", wafHtml, url);
    expect(msg).toContain("en.hentai-one.com");
    expect(msg).toContain("firewall/WAF block");
    expect(msg).toContain("HTTP 403");
    expect(msg).toContain("CBZ");
  });

  test("falls back to HTTP status for non-JSON responses on generic hosts", () => {
    const msg = formatProxyError(403, "", "Forbidden", "https://example.com/chapter-1");
    expect(msg).toContain("example.com");
    expect(msg).toContain("HTTP 403");
  });

  test("errorMessage never returns a blank string", () => {
    expect(errorMessage({ status: 404, message: "" })).toBe("HTTP 404");
    expect(errorMessage({ status: 0, message: "   " })).toBe("Unexpected error");
  });
});

