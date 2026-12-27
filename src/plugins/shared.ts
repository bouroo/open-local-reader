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

/** Reads the first attribute that holds the real image source. */
export function imageSourceAttr(img: Element): string {
  return (
    img.getAttribute("data-src") ||
    img.getAttribute("data-lazy-src") ||
    img.getAttribute("src") ||
    ""
  );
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
