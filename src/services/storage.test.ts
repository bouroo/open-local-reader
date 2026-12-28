import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import {
  DEFAULT_SETTINGS,
  loadGlossary,
  loadRecentUrls,
  loadSettings,
  pushRecentUrl,
  saveGlossary,
  saveSettings,
} from "./storage";

const win = new Window();
Object.defineProperty(globalThis, "localStorage", {
  value: win.localStorage,
  configurable: true,
  writable: true,
});

describe("storage localStorage round-trips", () => {
  test("settings survive save/load", () => {
    const s = {
      ...DEFAULT_SETTINGS,
      activeProfileId: "p1",
      profiles: [
        {
          id: "p1",
          name: "Test",
          baseUrl: "https://api.openai.com/v1",
          apiKey: "sk-test",
          textModel: "gpt-4o-mini",
          visionModel: "gpt-4o",
        },
      ],
      targetLanguage: "en" as const,
      fontSize: 20,
    };
    saveSettings(s);
    expect(loadSettings()).toEqual(s);
  });

  test("invalid settings JSON falls back to defaults", () => {
    localStorage.setItem("olt.settings", "{not json");
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  test("old saved settings without mangaUrlKeywords get default keywords", () => {
    localStorage.setItem("olt.settings", JSON.stringify({ theme: "light" }));
    expect(loadSettings().mangaUrlKeywords).toEqual(["manga", "toon"]);
  });

  test("glossary round-trips per series", () => {
    saveGlossary({
      seriesKey: "example.com/book",
      entries: [{ source: "アリス", target: "Alice" }],
    });
    expect(loadGlossary("example.com/book").entries).toEqual([
      { source: "アリス", target: "Alice" },
    ]);
    expect(loadGlossary("example.com/other").entries).toEqual([]);
  });

  test("recent urls dedupe and cap", () => {
    localStorage.removeItem("olt.recent");
    for (let i = 0; i < 60; i++) pushRecentUrl(`https://example.com/${i}`);
    pushRecentUrl("https://example.com/10");
    const recent = loadRecentUrls();
    expect(recent.length).toBe(50);
    expect(recent[0]).toBe("https://example.com/10");
  });

  test("validates single layout, readingDirection, overlayFontScale, lowMemoryMode, and autoTranslate", () => {
    localStorage.setItem(
      "olt.settings",
      JSON.stringify({
        mangaLayout: "single",
        readingDirection: "rtl",
        overlayFontScale: 9,
        lowMemoryMode: true,
        autoTranslate: false,
      }),
    );
    const loaded = loadSettings();
    expect(loaded.mangaLayout).toBe("single");
    expect(loaded.readingDirection).toBe("rtl");
    expect(loaded.overlayFontScale).toBe(1.5);
    expect(loaded.lowMemoryMode).toBe(true);
    expect(loaded.autoTranslate).toBe(false);

    localStorage.setItem("olt.settings", JSON.stringify({ autoTranslate: "yes" }));
    expect(loadSettings().autoTranslate).toBe(true);
  });

  test("write helpers do not throw when localStorage.setItem fails", () => {
    const original = globalThis.localStorage.setItem;
    globalThis.localStorage.setItem = () => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    };
    try {
      expect(() => saveSettings(DEFAULT_SETTINGS)).not.toThrow();
      expect(() => saveGlossary({ seriesKey: "s", entries: [] })).not.toThrow();
      expect(() => pushRecentUrl("https://example.com/chapter-1")).not.toThrow();
    } finally {
      globalThis.localStorage.setItem = original;
    }
  });
});

