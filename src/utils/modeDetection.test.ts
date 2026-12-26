import { describe, expect, test } from "bun:test";
import { isMangaUrl } from "./modeDetection";

const DEFAULTS = ["manga", "toon"];

describe("isMangaUrl", () => {
  test("matches default manga/toon keywords anywhere in the URL", () => {
    expect(isMangaUrl("https://mangadex.org/chapter/abc", DEFAULTS)).toBe(true);
    expect(isMangaUrl("https://www.mangakimi.net/series-1-53/", DEFAULTS)).toBe(true);
    expect(isMangaUrl("https://webtoons.com/en/episode/1", DEFAULTS)).toBe(true);
  });

  test("does not treat generic chapter URLs as manga", () => {
    expect(isMangaUrl("https://example.com/novel/chapter/5", DEFAULTS)).toBe(false);
    expect(isMangaUrl("https://royalroad.com/fiction/123/book/chapter/456", DEFAULTS)).toBe(false);
  });

  test("matches direct image and archive URLs", () => {
    expect(isMangaUrl("https://cdn.example.com/page-01.jpg", DEFAULTS)).toBe(true);
    expect(isMangaUrl("https://cdn.example.com/page-01.png?size=large", DEFAULTS)).toBe(true);
    expect(isMangaUrl("https://cdn.example.com/chapter.cbz", DEFAULTS)).toBe(true);
    expect(isMangaUrl("https://cdn.example.com/page-01.jpg.weird", DEFAULTS)).toBe(false);
  });

  test("honours custom keywords and ignores blanks", () => {
    expect(isMangaUrl("https://comic.example.com/ch/1", ["comic", ""])).toBe(true);
    expect(isMangaUrl("https://mangadex.org/chapter/abc", ["comic"])).toBe(false);
  });
});
