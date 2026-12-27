import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { extractNav } from "./shared";
import { detectSequentialTail, formatSequentialPageUrl } from "./sequentialTail";
import { mangaSeriesKey } from "./seriesKey";
import { extractGenericNav } from "./builtin/generic";

const win = new Window();
Object.defineProperty(globalThis, "DOMParser", {
  value: win.DOMParser,
  configurable: true,
  writable: true,
});

describe("moved helpers", () => {
  test("extractNav finds prev/next by label", () => {
    const html = `<html><body><a href="/chapter-2">Next</a><a href="/chapter-0">Previous</a></body></html>`;
    expect(extractNav(html, "https://example.com/chapter-1")).toEqual({
      nextUrl: "https://example.com/chapter-2",
      prevUrl: "https://example.com/chapter-0",
    });
  });

  test("extractGenericNav re-export matches extractNav", () => {
    const html = `<html><body><a href="/next">→</a></body></html>`;
    expect(extractGenericNav(html, "https://example.com/ch/1")).toEqual(
      extractNav(html, "https://example.com/ch/1"),
    );
  });

  test("sequentialTail and seriesKey behave as before", () => {
    const spec = detectSequentialTail(
      ["https://cdn.example.com/ch1/01.png", "https://cdn.example.com/ch1/02.png"],
      "<html></html>",
    );
    expect(spec?.padWidth).toBe(2);
    expect(spec && formatSequentialPageUrl(spec, 3)).toBe("https://cdn.example.com/ch1/03.png");
    expect(mangaSeriesKey("https://example.com/series-chapter-2/")).toBe("example.com/series");
  });
});
