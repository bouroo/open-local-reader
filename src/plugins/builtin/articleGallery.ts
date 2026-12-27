import type { SiteChapter, SiteContext, SitePlugin } from "../types";
import { ARTICLE_PATH_RE, cachedExtraction, hostMatches, imageSourceAttr } from "../shared";
import { proxyFetchUrl } from "@/utils/proxyUrl";
import { extractGenericNav } from "./generic";

const HENTAI_ONE_HOSTS = ["hentai-one.com"];
const PAGE_EXT = "(?:jpe?g|png|webp|avif|gif)";

/**
 * Handles Next.js/SSR gallery sites (e.g. hentai-one.com) whose article page
 * serves numbered preview thumbnails under `/{articleId}/thumbnails/{num}.{ext}`
 * (which the generic noise filter containing `thumb` would otherwise strip
 * completely). The article page only embeds those low-res thumbnails; the full
 * resolution pages are listed on the viewer page as `/{articleId}/{hash}/{num}.{ext}`.
 */
function extractArticleGalleryImages(html: string, pageUrl: string): string[] {
  return cachedExtraction(`article-gallery:${pageUrl}:${html}`, () =>
    parseArticleGalleryImages(html, pageUrl),
  );
}

function extractArticleViewerImages(html: string, pageUrl: string, articleId: string): string[] {
  return cachedExtraction(`article-viewer:${articleId}:${pageUrl}:${html}`, () =>
    parseArticleViewerImages(html, pageUrl, articleId),
  );
}

function articleIdFromUrl(pageUrl: string): string | null {
  const articleMatch = pageUrl.match(ARTICLE_PATH_RE);
  if (articleMatch) return articleMatch[1];
  try {
    const parsed = new URL(pageUrl);
    if (/\/viewer\/?$/i.test(parsed.pathname)) {
      const id = parsed.searchParams.get("articleId");
      if (id && /^\d+$/.test(id)) return id;
    }
  } catch {
    // ignore malformed URL
  }
  return null;
}

function perPageNumber(urls: string[]): Map<number, string> {
  const numbered = new Map<number, string>();
  const pageFileRe = new RegExp(`/(\\d+)\\.${PAGE_EXT}(?:[?#]|$)`, "i");
  for (const url of urls) {
    const m = url.match(pageFileRe);
    if (!m) continue;
    const num = Number(m[1]);
    if (!Number.isInteger(num) || num <= 0 || numbered.has(num)) continue;
    numbered.set(num, url);
  }
  return numbered;
}

function parseArticleGalleryImages(html: string, pageUrl: string): string[] {
  const articleMatch = pageUrl.match(ARTICLE_PATH_RE);
  if (!articleMatch) return [];
  const articleId = articleMatch[1];
  const doc = new DOMParser().parseFromString(html, "text/html");
  const numbered = new Map<number, string>();
  const pageFileRe = new RegExp(
    `/${articleId}/thumbnails/(\\d+)\\.${PAGE_EXT}(?:\\?|$)`,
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

function parseArticleViewerImages(html: string, pageUrl: string, articleId: string): string[] {
  // The viewer page is a Next.js RSC payload with escaped quotes around the
  // `slides` array; normalize escaped slashes, then read the full-size URLs.
  const normalized = html.replace(/\\\//g, "/");
  const fullPageRe = new RegExp(
    `https?://[^"'\\\\\\s<>]+/${articleId}/(?!thumbnails/)[\\w-]{8,}/(\\d+)\\.${PAGE_EXT}(?=[?"'\\\\\\s<>]|$)`,
    "gi",
  );
  const numbered = new Map<number, string>();
  for (const match of normalized.matchAll(fullPageRe)) {
    const num = Number(match[1]);
    if (!Number.isInteger(num) || num <= 0 || numbered.has(num)) continue;
    try {
      numbered.set(num, new URL(match[0], pageUrl).toString());
    } catch {
      // ignore malformed URL
    }
  }
  return Array.from(numbered.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, u]) => u);
}

function mergeGalleryImages(full: string[], fallback: string[]): string[] {
  if (full.length === 0) return fallback;
  if (fallback.length === 0) return full;
  const merged = perPageNumber(fallback);
  for (const [num, url] of perPageNumber(full)) merged.set(num, url);
  return Array.from(merged.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, u]) => u);
}

async function fetchViewerImages(
  articleId: string,
  pageUrl: string,
  signal?: AbortSignal,
): Promise<string[]> {
  if (!hostMatches(pageUrl, HENTAI_ONE_HOSTS)) return [];
  let viewerUrl: string;
  try {
    viewerUrl = new URL(`/viewer?articleId=${articleId}&page=1`, pageUrl).toString();
  } catch {
    return [];
  }
  try {
    const res = await fetch(proxyFetchUrl(viewerUrl, pageUrl), { signal });
    if (!res.ok) return [];
    const html = await res.text();
    return extractArticleViewerImages(html, pageUrl, articleId);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    return [];
  }
}

export const articleGalleryPlugin: SitePlugin = {
  id: "article-gallery",
  title: "numbered article galleries",
  complete: true,

  kind() {
    return "manga";
  },

  matches(context: SiteContext): boolean {
    const articleId = articleIdFromUrl(context.url);
    if (!articleId) return false;
    if (extractArticleGalleryImages(context.html, context.url).length >= 2) return true;
    return (
      hostMatches(context.url, HENTAI_ONE_HOSTS) &&
      extractArticleViewerImages(context.html, context.url, articleId).length >= 2
    );
  },

  async resolve(context: SiteContext): Promise<SiteChapter | null> {
    const articleId = articleIdFromUrl(context.url);
    if (!articleId) return null;
    const thumbnails = extractArticleGalleryImages(context.html, context.url);
    const currentFull = extractArticleViewerImages(context.html, context.url, articleId);
    const full =
      currentFull.length > 0
        ? currentFull
        : await fetchViewerImages(articleId, context.url, context.signal);
    const images = mergeGalleryImages(full, thumbnails);
    if (images.length === 0) return null;
    return { images, ...extractGenericNav(context.html, context.url) };
  },
};
