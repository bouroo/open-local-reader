import { describe, expect, test } from "bun:test";
import {
  isLikelyThumbnailDimensions,
  isMeaningfullyLargerImage,
  thumbnailUpgradeCandidates,
} from "./imageUpgrade";

describe("thumbnailUpgradeCandidates", () => {
  test("strips WordPress-style dimension suffixes", () => {
    expect(
      thumbnailUpgradeCandidates("https://example.com/wp-content/uploads/2026/12/page-300x400.jpg"),
    ).toEqual([
      {
        rule: "filename-size-suffix",
        url: "https://example.com/wp-content/uploads/2026/12/page.jpg",
      },
    ]);
  });

  test("removes resize query params while keeping auth params", () => {
    expect(
      thumbnailUpgradeCandidates("https://cdn.example.com/img/1.jpg?w=300&quality=70&token=abc"),
    ).toEqual([
      {
        rule: "size-query",
        url: "https://cdn.example.com/img/1.jpg?token=abc",
      },
    ]);
  });

  test("derives original path from thumbnail directories and filename markers", () => {
    expect(
      thumbnailUpgradeCandidates("https://cdn.example.com/4395705/thumbnails/1.webp"),
    ).toEqual([
      {
        rule: "path-thumb-segment",
        url: "https://cdn.example.com/4395705/1.webp",
      },
    ]);
    const marked = thumbnailUpgradeCandidates("https://cdn.example.com/thumbs/photo_thumb.jpg");
    expect(marked.map((c) => c.url)).toContain("https://cdn.example.com/photo.jpg");
    expect(marked[0]?.rule).toBe("path-thumb-segment+filename-thumb-suffix");
    expect(thumbnailUpgradeCandidates("https://cdn.example.com/x/thumb_page2.jpg")).toEqual([
      { rule: "filename-thumb-prefix", url: "https://cdn.example.com/x/page2.jpg" },
    ]);
    expect(thumbnailUpgradeCandidates("https://cdn.example.com/x/1t.jpg")).toEqual([
      { rule: "filename-t-suffix", url: "https://cdn.example.com/x/1.jpg" },
    ]);
  });

  test("unwraps Next.js image optimizer URLs and ignores normal image URLs", () => {
    const nextImage =
      "https://site.example/_next/image?url=https%3A%2F%2Fcdn.example%2Ffull%2Fpage.jpg&w=384&q=75";
    expect(thumbnailUpgradeCandidates(nextImage)[0]).toEqual({
      rule: "next-image-url",
      url: "https://cdn.example/full/page.jpg",
    });
    expect(thumbnailUpgradeCandidates("https://cdn.example/uploads/page1.jpg")).toEqual([]);
  });
});

describe("thumbnail dimension heuristics", () => {
  test("flags small previews but keeps normal and tall webtoon pages", () => {
    expect(isLikelyThumbnailDimensions(220, 312)).toBe(true);
    expect(isLikelyThumbnailDimensions(700, 1000)).toBe(true);
    expect(isLikelyThumbnailDimensions(800, 14687)).toBe(false);
    expect(isLikelyThumbnailDimensions(0, 500)).toBe(false);
  });

  test("accepts only uncropped images with at least 1.5x pixels", () => {
    expect(isMeaningfullyLargerImage({ width: 1353, height: 1920 }, { width: 220, height: 312 })).toBe(
      true,
    );
    expect(isMeaningfullyLargerImage({ width: 300, height: 200 }, { width: 220, height: 312 })).toBe(
      false,
    );
    expect(isMeaningfullyLargerImage({ width: 400, height: 400 }, { width: 400, height: 400 })).toBe(
      false,
    );
  });
});
