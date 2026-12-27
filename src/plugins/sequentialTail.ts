import type { SequentialTailSpec } from "./types";
import { SEQUENTIAL_FILE_RE } from "./shared";

const MANGA_HUB_CDN_RE = /(?:^|\.)mghcdn\.com$/i;
const MAX_PROBED_PAGES = 500;

export function formatSequentialPageUrl(spec: SequentialTailSpec, pageNum: number): string {
  const numStr = spec.padWidth > 0 ? String(pageNum).padStart(spec.padWidth, "0") : String(pageNum);
  return `${spec.prefix}${numStr}.${spec.ext}${spec.query}`;
}

/**
 * Detects chapters whose initial SSR HTML only includes a truncated 1..N
 * sequential image preview (e.g. MangaHub network pages emit pages 1..6 with
 * `data-reader-page="0..5"` and `<p>6/6</p>` while pages 7..N exist on the CDN).
 */
export function detectSequentialTail(
  images: string[],
  html: string,
  options: { manifestComplete?: boolean } = {},
): SequentialTailSpec | null {
  if (images.length < 2) return null;
  if (options.manifestComplete) return null;

  let prefix = "";
  let query = "";
  let ext = "";
  let padWidth = 0;
  let host = "";
  const nums: number[] = [];

  for (let i = 0; i < images.length; i++) {
    const m = images[i].match(SEQUENTIAL_FILE_RE);
    if (!m) return null;
    const [, p, rawNum, rawExt, rawQuery = ""] = m;
    const n = Number(rawNum);
    if (!Number.isInteger(n) || n <= 0) return null;
    if (i === 0) {
      prefix = p;
      query = rawQuery;
      padWidth = rawNum.length > 1 && rawNum.startsWith("0") ? rawNum.length : 0;
      try {
        host = new URL(images[i]).hostname;
      } catch {
        return null;
      }
    } else if (p !== prefix || rawQuery !== query) {
      return null;
    }
    ext = rawExt.toLowerCase();
    nums.push(n);
  }

  for (let i = 0; i < nums.length; i++) {
    if (nums[i] !== i + 1) return null;
  }

  const count = nums.length;
  const pageMarkerRe = new RegExp(`<p[^>]*>\\s*${count}\\s*/\\s*${count}\\s*</p>`, "i");
  const highConfidence =
    /data-reader-page=/i.test(html) ||
    MANGA_HUB_CDN_RE.test(host) ||
    pageMarkerRe.test(html);

  if (!highConfidence && count > 12) return null;

  return {
    prefix,
    start: count + 1,
    padWidth,
    ext,
    query,
    maxPages: MAX_PROBED_PAGES,
    highConfidence,
  };
}
