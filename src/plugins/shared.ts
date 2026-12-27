import { IMAGE_EXT } from "@/utils/imageFiles";

export const NOISE = /logo|icon|banner|avatar|thumb|load_error|sharethis/i;

/** Chapter links whose label marks them as the previous/next chapter. */
export const NAV_NEXT = /^(next|next chapter|下一章|次の話|次へ|→|»|>>?)$/;
export const NAV_PREV = /^(prev|previous|previous chapter|上一章|前の話|前へ|<<|←)$/;

/** Sequential page files such as `.../12.jpg` used for tail probing and fallbacks. */
export const SEQUENTIAL_FILE_RE = /^(.*\/)(\d+)\.(jpe?g|png|webp|avif|gif)(\?.*)?$/i;

/** URL paths of gallery (`/gallery/12`) and article (`/articles/12`) chapters. */
export const GALLERY_PATH_RE = /\/gallery\/\d+/i;
export const ARTICLE_PATH_RE = /\/articles\/(\d+)/i;

/** True when the host is one of `hosts` (or a subdomain of one). */
export function hostMatches(url: string, hosts: string[]): boolean {
  try {
    return hostIn(new URL(url).hostname.toLowerCase(), hosts);
  } catch {
    return false;
  }
}

/** True when the bare host matches one of `hosts` (or is a subdomain of one). */
export function hostIn(host: string, hosts: string[]): boolean {
  const normalized = host.toLowerCase();
  return hosts.some((h) => normalized === h || normalized.endsWith(`.${h}`));
}

const ORIGINAL_SRC_ATTRS = [
  "data-full",
  "data-full-src",
  "data-original",
  "data-original-src",
  "data-original-image",
  "data-large",
  "data-large-src",
  "data-highres",
  "data-high-res",
  "data-hi-res",
  "data-zoom-image",
  "data-zoom",
  "data-src-large",
];

const LAZY_SRC_ATTRS = ["data-src", "data-lazy-src", "data-lazy", "data-url", "data-image"];
const SRCSET_ATTRS = ["srcset", "data-srcset", "data-lazy-srcset"];

function usableAttrValue(img: Element, names: string[]): string {
  for (const name of names) {
    const value = img.getAttribute(name)?.trim();
    if (value && !/^(?:data|javascript):/i.test(value)) return value;
  }
  return "";
}

function pickLargestSrcset(srcset: string | null): string {
  if (!srcset) return "";
  let bestWidth: { url: string; score: number } | null = null;
  let bestDensity: { url: string; score: number } | null = null;
  let first = "";
  for (const rawEntry of srcset.split(",")) {
    const entry = rawEntry.trim();
    if (!entry) continue;
    const parts = entry.split(/\s+/);
    const url = parts[0]?.trim();
    if (!url || /^(?:data|javascript):/i.test(url)) continue;
    if (!first) first = url;
    const descriptor = parts[1]?.toLowerCase() ?? "";
    const widthMatch = descriptor.match(/^(\d+)w$/);
    if (widthMatch) {
      const score = Number(widthMatch[1]);
      if (!bestWidth || score > bestWidth.score) bestWidth = { url, score };
      continue;
    }
    const densityMatch = descriptor.match(/^(\d+(?:\.\d+)?)x$/);
    if (densityMatch) {
      const score = Number(densityMatch[1]);
      if (!bestDensity || score > bestDensity.score) bestDensity = { url, score };
    }
  }
  return bestWidth?.url ?? bestDensity?.url ?? first;
}

function pictureSrcset(img: Element): string {
  const picture = img.closest("picture");
  if (!picture) return "";
  const parts: string[] = [];
  for (const source of Array.from(picture.querySelectorAll("source"))) {
    const value =
      source.getAttribute("srcset") ||
      source.getAttribute("data-srcset") ||
      source.getAttribute("data-lazy-srcset");
    if (value) parts.push(value);
  }
  return parts.join(", ");
}

/** True when the image exposes a lazy/full/source-set attribute beyond `src`. */
export function hasLazyImageSource(img: Element): boolean {
  return [...ORIGINAL_SRC_ATTRS, ...LAZY_SRC_ATTRS, ...SRCSET_ATTRS].some((name) =>
    img.hasAttribute(name),
  );
}

/**
 * Reads the highest-resolution source the markup offers: explicit full/original
 * attributes first, then lazy-load attributes, then the largest `srcset`
 * candidate, a wrapping full-size gallery link, and finally `src`.
 */
export function imageSourceAttr(img: Element): string {
  const original = usableAttrValue(img, ORIGINAL_SRC_ATTRS);
  if (original) return original;
  const lazy = usableAttrValue(img, LAZY_SRC_ATTRS);
  if (lazy) return lazy;
  const ownSrcset = pickLargestSrcset(usableAttrValue(img, SRCSET_ATTRS));
  if (ownSrcset) return ownSrcset;
  const fromPicture = pickLargestSrcset(pictureSrcset(img));
  if (fromPicture) return fromPicture;
  const anchorHref = img.closest("a[href]")?.getAttribute("href")?.trim() ?? "";
  if (anchorHref && IMAGE_EXT.test(anchorHref) && !/^(?:data|javascript):/i.test(anchorHref)) {
    return anchorHref;
  }
  return usableAttrValue(img, ["src"]);
}

/**
 * Caches expensive page extractions. The same HTML is inspected by `matches()`,
 * `resolve()` and the mode detection, so the result is reused instead of
 * parsing the document again. The cache keeps only the last few pages.
 */
const extractionCache = new Map<string, unknown>();
const CACHE_LIMIT = 6;

export function cachedExtraction<T>(key: string, compute: () => T): T {
  const hit = extractionCache.get(key);
  if (hit !== undefined) return hit as T;
  const value = compute();
  extractionCache.set(key, value);
  if (extractionCache.size > CACHE_LIMIT) {
    const oldest = extractionCache.keys().next().value;
    if (oldest !== undefined) extractionCache.delete(oldest);
  }
  return value;
}

/** Finds prev/next chapter links by their label. */
export function extractNav(
  html: string,
  pageUrl: string,
): { prevUrl?: string; nextUrl?: string } {
  const doc = new DOMParser().parseFromString(html, "text/html");
  let prevUrl: string | undefined;
  let nextUrl: string | undefined;
  for (const a of Array.from(doc.querySelectorAll("a[href]"))) {
    const label = (a.textContent ?? "").trim().toLowerCase();
    const href = a.getAttribute("href");
    if (!href) continue;
    try {
      const absolute = new URL(href, pageUrl).toString();
      if (!nextUrl && NAV_NEXT.test(label)) nextUrl = absolute;
      if (!prevUrl && NAV_PREV.test(label)) prevUrl = absolute;
    } catch {
      // ignore malformed href
    }
  }
  return { prevUrl, nextUrl };
}
