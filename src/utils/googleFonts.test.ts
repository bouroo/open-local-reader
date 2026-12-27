import { describe, expect, test } from "bun:test";
import {
  filterGoogleFonts,
  findGoogleFont,
  googleFontCssUrl,
  resolveFontFamily,
} from "./googleFonts";

describe("googleFonts", () => {
  test("finds catalog fonts case-insensitively", () => {
    expect(findGoogleFont("noto sans thai")?.family).toBe("Noto Sans Thai");
    expect(findGoogleFont("Sarabun")?.family).toBe("Sarabun");
    expect(findGoogleFont("nope")).toBeUndefined();
  });

  test("resolves system, legacy and Google font stacks", () => {
    expect(resolveFontFamily("sans")).toContain("ui-sans-serif");
    expect(resolveFontFamily("serif")).toContain("ui-serif");
    expect(resolveFontFamily("sarabun")).toBe('"Sarabun", sans-serif');
    expect(resolveFontFamily("Lora")).toBe('"Lora", serif');
    expect(resolveFontFamily("JetBrains Mono")).toBe('"JetBrains Mono", monospace');
    expect(resolveFontFamily("unknown-font")).toContain("ui-serif");
  });

  test("builds a Google Fonts CSS2 URL", () => {
    const font = findGoogleFont("Noto Serif Thai");
    expect(font).toBeDefined();
    expect(googleFontCssUrl(font!)).toBe(
      "https://fonts.googleapis.com/css2?family=Noto+Serif+Thai:wght@400;700&display=swap",
    );
  });

  test("filters by name, category and script", () => {
    expect(filterGoogleFonts("thai").every((font) => font.scripts.includes("thai"))).toBe(true);
    expect(filterGoogleFonts("monospace").map((font) => font.family)).toEqual(["JetBrains Mono"]);
    expect(filterGoogleFonts("lora").map((font) => font.family)).toEqual(["Lora"]);
    expect(filterGoogleFonts("   ").length).toBeGreaterThan(30);
  });
});
