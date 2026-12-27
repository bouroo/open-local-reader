import type { SiteChapter, SiteContext, SitePlugin } from "../types";
import { NOISE, extractNav, imageSourceAttr } from "../shared";
import { mangaSeriesKey } from "../seriesKey";
import { IMAGE_EXT } from "@/utils/imageFiles";

export { extractNav as extractGenericNav } from "../shared";

/** Scrapes every plausible `<img>` on the page, in natural page order. */
export function extractGenericImages(html: string, pageUrl: string): string[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const urls: string[] = [];
  for (const img of Array.from(doc.querySelectorAll("img"))) {
    if (img.classList.contains("thumb_flag")) continue;
    const raw = imageSourceAttr(img);
    if (!raw) continue;
    if (NOISE.test(raw) || NOISE.test(img.getAttribute("alt") ?? "")) continue;
    const hasLazyAttr = Boolean(img.getAttribute("data-src") || img.getAttribute("data-lazy-src"));
    if (!IMAGE_EXT.test(raw) && !hasLazyAttr) continue;
    try {
      const absolute = new URL(raw, pageUrl);
      if (!urls.includes(absolute.toString())) urls.push(absolute.toString());
    } catch {
      // skip malformed
    }
  }
  const naturalOrder = urls.map((u, i) => ({
    u,
    i,
    num: Number(u.match(/(\d+)\.[a-z]+(?:\?|$)/i)?.[1]),
  }));
  if (naturalOrder.every((entry) => Number.isFinite(entry.num))) {
    naturalOrder.sort((a, b) => a.num - b.num);
  }
  return naturalOrder.map((e) => e.u);
}

export const genericPlugin: SitePlugin = {
  id: "generic",
  title: "generic pages",
  fallback: true,

  kind() {
    return "manga";
  },

  matches(): boolean {
    return true;
  },

  resolve(context: SiteContext): SiteChapter {
    const images = extractGenericImages(context.html, context.url);
    return {
      images,
      ...extractNav(context.html, context.url),
      seriesKey: mangaSeriesKey(context.url),
    };
  },
};
