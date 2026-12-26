import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { parseChapter } from "./novelParser";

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
