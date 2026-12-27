import type { SiteChapter, SiteContext, SitePlugin } from "../types";
import { hostMatches, imageSourceAttr } from "../shared";
import { proxyFetchUrl } from "@/utils/proxyUrl";

/**
 * ezmanga.org renders chapter pages as `img.r-page-img` and exposes the full
 * chapter manifest through `vapi.ezmanga.org`. The chapter HTML also contains
 * the series cover and related-series thumbnails, so the generic scraper would
 * read those preview images as chapter pages (and, on premium chapters, read
 * nothing but those previews). This plugin prefers the chapter API and falls
 * back to the reader's own page images.
 */
const EZMANGA_HOSTS = ["ezmanga.org"];
const API_ORIGIN = "https://vapi.ezmanga.org";
const CHAPTER_PATH_RE = /^\/series\/([^/]+)\/([^/]+)\/?$/;

interface EzMangaChapterPayload {
  slug?: string;
  requiresPurchase?: boolean;
  requiresAuth?: boolean;
  images?: Array<{ url?: string; order?: number }>;
  navigation?: {
    prev?: { slug?: string } | null;
    next?: { slug?: string } | null;
  };
  series?: { slug?: string };
}

interface EzMangaRef {
  seriesSlug: string;
  chapterSlug: string;
}

export function parseEzmangaUrl(url: string): EzMangaRef | null {
  try {
    const parsed = new URL(url);
    if (!hostMatches(url, EZMANGA_HOSTS)) return null;
    const match = CHAPTER_PATH_RE.exec(parsed.pathname);
    if (!match) return null;
    return { seriesSlug: decodeURIComponent(match[1]), chapterSlug: decodeURIComponent(match[2]) };
  } catch {
    return null;
  }
}

/** Page images from the reader markup only, skipping covers and previews. */
export function extractEzmangaPages(html: string, pageUrl: string): string[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const urls: string[] = [];
  for (const img of Array.from(doc.querySelectorAll("img.r-page-img, img.r-paged-img"))) {
    const raw = imageSourceAttr(img);
    if (!raw) continue;
    try {
      const absolute = new URL(raw, pageUrl).toString();
      if (!urls.includes(absolute)) urls.push(absolute);
    } catch {
      // skip malformed
    }
  }
  return urls;
}

function chapterUrl(origin: string, seriesSlug: string, chapterSlug: string): string {
  return `${origin}/series/${seriesSlug}/${chapterSlug}`;
}

function fromPayload(
  payload: EzMangaChapterPayload,
  ref: EzMangaRef,
  pageUrl: string,
): SiteChapter | null {
  const images = (payload.images ?? [])
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((img) => img.url)
    .filter((url): url is string => typeof url === "string" && url.length > 0);
  if (images.length === 0) return null;

  let origin = "https://ezmanga.org";
  try {
    origin = new URL(pageUrl).origin;
  } catch {
    // keep default
  }
  const prevSlug = payload.navigation?.prev?.slug;
  const nextSlug = payload.navigation?.next?.slug;
  const seriesSlug = payload.series?.slug || ref.seriesSlug;
  return {
    images,
    prevUrl: prevSlug ? chapterUrl(origin, seriesSlug, prevSlug) : undefined,
    nextUrl: nextSlug ? chapterUrl(origin, seriesSlug, nextSlug) : undefined,
    seriesKey: `ezmanga.org/series/${seriesSlug}`,
  };
}

async function fetchChapterPayload(
  ref: EzMangaRef,
  pageUrl: string,
  signal?: AbortSignal,
): Promise<EzMangaChapterPayload | null> {
  const apiUrl = `${API_ORIGIN}/api/v1/series/${encodeURIComponent(ref.seriesSlug)}/chapters/${encodeURIComponent(ref.chapterSlug)}`;
  try {
    const res = await fetch(proxyFetchUrl(apiUrl, pageUrl), { signal, cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as EzMangaChapterPayload;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    return null;
  }
}

const PAYWALL_RE = /Premium Chapter|Purchase required|Unlock this chapter|Sign in to unlock/i;

export const ezmangaPlugin: SitePlugin = {
  id: "ezmanga",
  title: "ezmanga.org",
  complete: true,

  kind() {
    return "manga";
  },

  matches(context: SiteContext): boolean {
    return parseEzmangaUrl(context.url) !== null;
  },

  async resolve(context: SiteContext): Promise<SiteChapter | null> {
    const ref = parseEzmangaUrl(context.url);
    if (!ref) return null;
    const payload = await fetchChapterPayload(ref, context.url, context.signal);
    if (payload) {
      if (payload.requiresPurchase || payload.requiresAuth) return null;
      const fromApi = fromPayload(payload, ref, context.url);
      if (fromApi) return fromApi;
    }
    const images = extractEzmangaPages(context.html, context.url);
    if (images.length === 0) return null;
    return {
      images,
      seriesKey: `ezmanga.org/series/${ref.seriesSlug}`,
    };
  },

  explain(context: SiteContext): string {
    if (PAYWALL_RE.test(context.html)) {
      return "This ezmanga.org chapter is locked (premium or sign-in required), so its real pages are not in the public page. Unlock it on ezmanga.org first, or upload the chapter as a CBZ/images.";
    }
    return "ezmanga.org returned no readable chapter pages. The chapter may be locked or the site layout may have changed — unlock it on ezmanga.org, upload a CBZ/images, or try another source.";
  },
};
