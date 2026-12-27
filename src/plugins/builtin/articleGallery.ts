import type { SiteChapter, SiteContext, SitePlugin } from "../types";
import { ARTICLE_PATH_RE, cachedExtraction, imageSourceAttr } from "../shared";
import { extractGenericNav } from "./generic";

/**
 * Handles Next.js/SSR gallery sites (e.g. hentai-one.com) whose article page
 * serves numbered pages under `/{articleId}/thumbnails/{num}.{ext}` (which the
 * generic noise filter containing `thumb` would otherwise strip completely).
 */
function extractArticleGalleryImages(html: string, pageUrl: string): string[] {
  return cachedExtraction(`article-gallery:${pageUrl}:${html}`, () =>
    parseArticleGalleryImages(html, pageUrl),
  );
}

function parseArticleGalleryImages(html: string, pageUrl: string): string[] {
  const articleMatch = pageUrl.match(ARTICLE_PATH_RE);
  if (!articleMatch) return [];
  const articleId = articleMatch[1];
  const doc = new DOMParser().parseFromString(html, "text/html");
  const numbered = new Map<number, string>();
  const pageFileRe = new RegExp(
    `/${articleId}/thumbnails/(\\d+)\\.(jpe?g|png|webp|avif|gif)(?:\\?|$)`,
    "i",
  );
  for (const img of Array.from(doc.querySelectorAll("img"))) {
    const raw = imageSourceAttr(img);
    if (!raw) continue;
    const m = raw.match(pageFileRe);
    if (!m) continue;
    const num = Number(m[1]);
    if (!Number.isInteger(num) || num <= 0 || numbered.has(num)) continue;
    try {
      numbered.set(num, new URL(raw, pageUrl).toString());
    } catch {
      // ignore malformed URL
    }
  }
  return Array.from(numbered.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, u]) => u);
}

export const articleGalleryPlugin: SitePlugin = {
  id: "article-gallery",
  title: "numbered article galleries",
  complete: true,

  kind() {
    return "manga";
  },

  matches(context: SiteContext): boolean {
    return extractArticleGalleryImages(context.html, context.url).length >= 2;
  },

  resolve(context: SiteContext): SiteChapter | null {
    const images = extractArticleGalleryImages(context.html, context.url);
    if (images.length === 0) return null;
    return { images, ...extractGenericNav(context.html, context.url) };
  },
};
