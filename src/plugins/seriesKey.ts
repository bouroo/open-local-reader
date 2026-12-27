import { ARTICLE_PATH_RE, GALLERY_PATH_RE } from "./shared";

/** Groups every chapter of the same series under one key. */
export function mangaSeriesKey(url: string): string {
  try {
    const parsed = new URL(url);
    const trimmed = parsed.pathname.replace(/\/+$/, "");
    if (GALLERY_PATH_RE.test(trimmed) || ARTICLE_PATH_RE.test(trimmed)) {
      return parsed.hostname + trimmed;
    }
    const cleaned = trimmed
      .replace(/[-/_](?:chapter|ch|ep|episode)[-_]?\d+(?:[.-]\d+)?$/i, "")
      .replace(/\/\d+(?:[.-]\d+)?$/, "");
    return parsed.hostname + (cleaned || "/");
  } catch {
    return url;
  }
}
