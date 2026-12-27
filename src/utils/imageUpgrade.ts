export interface ImageUpgradeCandidate {
  /** Stable rule id; reused to skip probing rules that failed for an origin. */
  rule: string;
  url: string;
}

const MAX_UPGRADE_CANDIDATES = 6;

const SIZE_QUERY_KEYS = new Set([
  "w",
  "width",
  "h",
  "height",
  "q",
  "quality",
  "dpr",
  "resize",
  "resizewidth",
  "resizeheight",
  "fit",
  "crop",
  "thumbnail",
  "thumb",
  "size",
  "maxw",
  "maxh",
  "maxwidth",
  "maxheight",
  "scale",
  "compress",
  "ar",
  "aspectratio",
]);

const THUMB_SEGMENT_RE = /^(?:thumbs?|thumbnails?|previews?|smalls?|tiny|mini|resized)$/i;
const SIZE_SEGMENT_RE = /^(?:[wh][_-]?\d{2,5}|\d{2,5}x\d{2,5}|\d{2,5}w)$/i;
const SIZE_SUFFIX_RE = /^(.+)[-_](\d{2,5})x(\d{2,5})(\.[a-z0-9]{2,5})$/i;
const THUMB_SUFFIX_RE = /^(.+?)[-_](?:thumbnail|thumb|small|preview|mini|tiny|low)(\.[a-z0-9]{2,5})$/i;
const THUMB_PREFIX_RE = /^(?:thumbnail|thumb|small|preview|mini|tiny)[-_](.+)$/i;
const T_SUFFIX_RE = /^(\d+)t(\.[a-z0-9]{2,5})$/i;

function normalizeQueryKey(param: string): string {
  const eq = param.indexOf("=");
  const key = eq === -1 ? param : param.slice(0, eq);
  return key.toLowerCase().replace(/[-_]/g, "");
}

function stripSizeQuery(url: URL): { search: string; removed: boolean } {
  if (!url.search) return { search: url.search, removed: false };
  const params = url.search.slice(1).split("&").filter(Boolean);
  const kept = params.filter((param) => !SIZE_QUERY_KEYS.has(normalizeQueryKey(param)));
  if (kept.length === params.length) return { search: url.search, removed: false };
  return { search: kept.length > 0 ? `?${kept.join("&")}` : "", removed: true };
}

function pathVariants(pathname: string): Array<{ rule: string; pathname: string }> {
  const segments = pathname.split("/");
  const variants: Array<{ rule: string; pathname: string }> = [{ rule: "", pathname }];
  const add = (rule: string, nextSegments: string[]) => {
    const nextPath = nextSegments.join("/");
    if (!variants.some((v) => v.pathname === nextPath)) variants.push({ rule, pathname: nextPath });
  };
  const withoutThumbs = segments.filter((s) => !s || !THUMB_SEGMENT_RE.test(s));
  const withoutSizes = segments.filter((s) => !s || !SIZE_SEGMENT_RE.test(s));
  const withoutBoth = segments.filter(
    (s) => !s || (!THUMB_SEGMENT_RE.test(s) && !SIZE_SEGMENT_RE.test(s)),
  );
  if (withoutThumbs.length !== segments.length) add("path-thumb-segment", withoutThumbs);
  if (withoutSizes.length !== segments.length) add("path-size-segment", withoutSizes);
  if (withoutBoth.length !== segments.length) {
    const rule =
      withoutThumbs.length !== segments.length && withoutSizes.length !== segments.length
        ? "path-thumb-segment+path-size-segment"
        : "";
    add(rule, withoutBoth);
  }
  return variants;
}

function filenameVariants(file: string): Array<{ rule: string; file: string }> {
  const variants: Array<{ rule: string; file: string }> = [{ rule: "", file }];
  const add = (rule: string, nextFile: string) => {
    if (!nextFile || nextFile === file || variants.some((v) => v.file === nextFile)) return;
    variants.push({ rule, file: nextFile });
  };
  const sizeMatch = file.match(SIZE_SUFFIX_RE);
  if (sizeMatch?.[1]) add("filename-size-suffix", `${sizeMatch[1]}${sizeMatch[4]}`);
  const thumbSuffix = file.match(THUMB_SUFFIX_RE);
  if (thumbSuffix?.[1]) add("filename-thumb-suffix", `${thumbSuffix[1]}${thumbSuffix[2]}`);
  const thumbPrefix = file.match(THUMB_PREFIX_RE);
  if (thumbPrefix?.[1] && !thumbPrefix[1].startsWith(".")) add("filename-thumb-prefix", thumbPrefix[1]);
  const tSuffix = file.match(T_SUFFIX_RE);
  if (tSuffix) add("filename-t-suffix", `${tSuffix[1]}${tSuffix[2]}`);
  return variants;
}

function combinePathVariants(pathname: string): Array<{ rule: string; pathname: string }> {
  const combined: Array<{ rule: string; pathname: string; steps: number }> = [];
  for (const pathVariant of pathVariants(pathname)) {
    const lastSlash = pathVariant.pathname.lastIndexOf("/");
    const dir = pathVariant.pathname.slice(0, lastSlash + 1);
    const file = pathVariant.pathname.slice(lastSlash + 1);
    for (const fileVariant of filenameVariants(file)) {
      if (!pathVariant.rule && !fileVariant.rule) continue;
      const rule = [pathVariant.rule, fileVariant.rule].filter(Boolean).join("+");
      const nextPath = `${dir}${fileVariant.file}`;
      if (!combined.some((v) => v.pathname === nextPath)) {
        combined.push({ rule, pathname: nextPath, steps: rule.split("+").length });
      }
    }
  }
  return combined.sort((a, b) => b.steps - a.steps);
}

/**
 * Derives likely original image URLs from common thumbnail CDN conventions:
 * WordPress size suffixes, resize query parameters, thumbnail directories/filenames.
 * Callers must verify a candidate returns a valid, larger image before using it.
 */
export function thumbnailUpgradeCandidates(imageUrl: string): ImageUpgradeCandidate[] {
  let url: URL;
  try {
    url = new URL(imageUrl);
  } catch {
    return [];
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return [];
  const original = url.toString();
  const candidates: ImageUpgradeCandidate[] = [];
  const seen = new Set<string>([original]);
  const add = (rule: string, next: URL) => {
    if (candidates.length >= MAX_UPGRADE_CANDIDATES) return;
    const value = next.toString();
    if (seen.has(value)) return;
    seen.add(value);
    candidates.push({ rule, url: value });
  };

  const nextImagePath = /\/_next\/image\/?$/i;
  if (nextImagePath.test(url.pathname)) {
    const upstream = url.searchParams.get("url");
    if (upstream && /^https?:\/\//i.test(upstream)) {
      try {
        add("next-image-url", new URL(upstream));
      } catch {
        // ignore malformed upstream URL
      }
    }
  }

  const strippedQuery = stripSizeQuery(url);
  const variants = combinePathVariants(url.pathname);
  if (strippedQuery.removed) {
    for (const variant of variants) {
      const next = new URL(url);
      next.pathname = variant.pathname;
      next.search = strippedQuery.search;
      add(`${variant.rule}+size-query`, next);
    }
    const queryOnly = new URL(url);
    queryOnly.search = strippedQuery.search;
    add("size-query", queryOnly);
  }
  for (const variant of variants) {
    const next = new URL(url);
    next.pathname = variant.pathname;
    add(variant.rule, next);
  }
  return candidates;
}

/** True when the loaded image is small enough to be a preview thumbnail. */
export function isLikelyThumbnailDimensions(width: number, height: number): boolean {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return false;
  return width < 800;
}

/** Accept an upgrade only when it is at least 1.5x the pixels and not cropped smaller. */
export function isMeaningfullyLargerImage(
  candidate: { width: number; height: number },
  current: { width: number; height: number },
): boolean {
  if (
    !Number.isFinite(candidate.width) ||
    !Number.isFinite(candidate.height) ||
    candidate.width <= 0 ||
    candidate.height <= 0 ||
    !Number.isFinite(current.width) ||
    !Number.isFinite(current.height) ||
    current.width <= 0 ||
    current.height <= 0
  ) {
    return false;
  }
  if (candidate.width < current.width || candidate.height < current.height) return false;
  return candidate.width * candidate.height >= current.width * current.height * 1.5;
}
