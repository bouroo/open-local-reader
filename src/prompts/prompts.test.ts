import { describe, expect, test } from "bun:test";
import { buildNovelSystemPrompt, parseNovelResponse } from "./novelPrompt";
import { normalizeBubbles, type VlmBubble } from "./mangaPrompt";
import type { Paragraph } from "@/types";

const chunk: Paragraph[] = [
  { id: "1", source: "alpha" },
  { id: "2", source: "beta" },
];

describe("parseNovelResponse", () => {
  test("parses numbered list", () => {
    expect(parseNovelResponse("1. one\n2. two", chunk)).toEqual(["one", "two"]);
  });

  test("handles multi-line items", () => {
    expect(parseNovelResponse("1. first\ncontinued\n2. second", chunk)).toEqual([
      "first continued",
      "second",
    ]);
  });

  test("throws on count mismatch", () => {
    expect(() => parseNovelResponse("1. only one", chunk)).toThrow("Translation count mismatch");
  });

  test("system prompt includes glossary and series", () => {
    const prompt = buildNovelSystemPrompt(
      "ja",
      "th",
      [{ source: "アリス", target: "Alice" }],
      "My Series",
    );
    expect(prompt).toContain("Japanese");
    expect(prompt).toContain("Thai");
    expect(prompt).toContain("- アリス => Alice");
    expect(prompt).toContain('Series: "My Series"');
  });
});

describe("normalizeBubbles", () => {
  test("converts normalized ymin,xmin,ymax,xmax to pixels", () => {
    const raw: VlmBubble[] = [
      { box: [100, 200, 300, 400], text: "hi", translation: "สวัสดี", background: "#ffffff", is_sfx: false },
    ];
    const [b] = normalizeBubbles(raw, 1000, 2000);
    expect(b.box).toEqual({ x: 200, y: 200, w: 200, h: 400 });
    expect(b.background).toBe("#ffffff");
    expect(b.translation).toBe("สวัสดี");
  });

  test("clamps to image bounds", () => {
    const raw: VlmBubble[] = [
      { box: [-100, -100, 1500, 1500], text: "x", translation: "y", background: "nope", is_sfx: false },
    ];
    const [b] = normalizeBubbles(raw, 800, 600);
    expect(b.box).toEqual({ x: 0, y: 0, w: 800, h: 600 });
    expect(b.background).toBe("#ffffff");
  });

  test("drops tiny boxes", () => {
    const raw: VlmBubble[] = [
      { box: [100, 100, 105, 105], text: "x", translation: "y", background: "#000000", is_sfx: false },
    ];
    expect(normalizeBubbles(raw, 1000, 1000)).toEqual([]);
  });
});
