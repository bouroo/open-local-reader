export { diagnoseUnreadablePage } from "./diagnose";
import { SiteRegistry } from "./registry";
import type { ResolvedSiteChapter, SiteContext } from "./types";
import { extractGenericImages, genericPlugin } from "./builtin/generic";
import { detectSequentialTail } from "./sequentialTail";
import { mangaSeriesKey } from "./seriesKey";
import { tsReaderPlugin } from "./builtin/tsReader";
import { imhentaiPlugin } from "./builtin/imhentai";
import { articleGalleryPlugin } from "./builtin/articleGallery";
import { comixPlugin } from "./builtin/comix";
import { ezmangaPlugin } from "./builtin/ezmanga";
import { gatedHostPlugin } from "./builtin/gated";
import { GALLERY_PATH_RE } from "./shared";

/**
 * Built-in site plugins, in priority order. Site-specific plugins come first so
 * they win over the generic HTML scraper.
 */
export const siteRegistry = new SiteRegistry()
  .register(comixPlugin)
  .register(tsReaderPlugin)
  .register(imhentaiPlugin)
  .register(articleGalleryPlugin)
  .register(ezmangaPlugin)
  .register(genericPlugin)
  .register(gatedHostPlugin);


/** True when the page should be read as a manga chapter. */
export function isMangaSite(context: SiteContext): boolean {
  const owner = siteRegistry.owner(context);
  if (owner) {
    return owner.kind(context) === "manga";
  }
  const images = extractGenericImages(context.html, context.url);
  if (images.length >= 2) {
    if (GALLERY_PATH_RE.test(context.url)) return true;
    const tail = detectSequentialTail(images, context.html);
    if (tail?.highConfidence) return true;
  }
  return false;
}

/** Reads a chapter with the plugin that owns the page. */
export async function resolveSiteChapter(context: SiteContext): Promise<ResolvedSiteChapter> {
  const resolved = await siteRegistry.resolve(context);
  const chapter = resolved?.chapter;
  const images = chapter?.images ?? [];
  const manifestComplete = Boolean(resolved?.plugin.complete);
  const tail = detectSequentialTail(images, context.html, { manifestComplete });

  return {
    images,
    prevUrl: chapter?.prevUrl,
    nextUrl: chapter?.nextUrl,
    seriesKey: chapter?.seriesKey ?? mangaSeriesKey(context.url),
    tail: tail ?? undefined,
  };
}

/** Alternative image URLs to try when a page image is missing. */
export function imageFallbacks(imageUrl: string, pageUrl: string): string[] {
  for (const plugin of siteRegistry.list()) {
    const fallbacks = plugin.imageFallbacks?.(imageUrl, pageUrl);
    if (fallbacks?.length) return fallbacks;
  }
  return [];
}

export { detectSequentialTail, formatSequentialPageUrl } from "./sequentialTail";
export { mangaSeriesKey } from "./seriesKey";
export { gatedHostMessage, isKnownGatedMangaHost } from "./builtin/gated";
export { NAV_NEXT, NAV_PREV } from "./shared";
export type { ResolvedSiteChapter, SiteContext, SitePlugin } from "./types";
