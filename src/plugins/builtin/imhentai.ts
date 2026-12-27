import type { SiteChapter, SiteContext, SitePlugin } from "../types";
import { NOISE, SEQUENTIAL_FILE_RE, cachedExtraction, hostIn, imageSourceAttr } from "../shared";
import { extractGenericNav } from "./generic";

const GALLERY_EXT_MAP: Record<string, string> = {
  j: "jpg",
  p: "png",
  g: "gif",
  w: "webp",
  a: "avif",
};

const PARSE_JSON_RE = /(?:\$|jQuery)?\.?parseJSON\(\s*(['"])([\s\S]*?)\1\s*\)|JSON\.parse\(\s*(['"])([\s\S]*?)\3\s*\)/g;
const DIRECT_GTH_RE = /\bg_th\s*=\s*(\{[\s\S]*?\})\s*[;\n<]/g;
const GALLERY_THUMB_FILE_RE = /\/(?:cover|\d+t?)\.(jpe?g|png|webp|avif|gif)(?:\?|$)/i;
const GALLERY_META_VAL_RE = /^([jpgwa])(?:\s*,.*)?$/i;
const IMHENTAI_HOSTS = [
  "imhentai.xxx",
  "hentaiera.com",
  "hentairox.com",
  "hentaifox.com",
  "hentaienvy.com",
  "hentaizap.com",
];
function isImhentaiHost(pageUrl: string, options: { stripWww: boolean }): boolean {
  try {
    const host = new URL(pageUrl).hostname;
    return hostIn(options.stripWww ? host.replace(/^www\./i, "") : host, IMHENTAI_HOSTS);
  } catch {
    return false;
  }
}

const FALLBACK_EXTS = ["webp", "jpg", "png", "gif", "avif"];

function unescapeJsString(raw: string, quote: string): string {
  if (quote === "'") return raw.replace(/\\'/g, "'").replace(/\\\\/g, "\\");
  return raw.replace(/\\"/g, '"').replace(/\\\\/g, "\\");
}

function validateGalleryObject(parsed: unknown): Record<string, string> | null {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (/^\d+$/.test(k) && typeof v === "string" && GALLERY_META_VAL_RE.test(v.trim())) {
      out[k] = v.trim();
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

function parseGalleryMap(html: string): Record<string, string> | null {
  for (const match of html.matchAll(PARSE_JSON_RE)) {
    const quote = match[1] ?? match[3];
    const raw = match[2] ?? match[4];
    if (!quote || !raw) continue;
    const body = unescapeJsString(raw, quote);
    try {
      const valid = validateGalleryObject(JSON.parse(body));
      if (valid) return valid;
    } catch {
      continue;
    }
  }
  for (const match of html.matchAll(DIRECT_GTH_RE)) {
    try {
      const valid = validateGalleryObject(JSON.parse(match[1]));
      if (valid) return valid;
    } catch {
      continue;
    }
  }
  return null;
}

function findGalleryBaseUrl(html: string, pageUrl: string): { base: string; fallbackExt: string } | null {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const loadDir = doc.querySelector("#load_dir")?.getAttribute("value")?.trim() || "";
  const loadId = doc.querySelector("#load_id")?.getAttribute("value")?.trim() || "";
  const loadServer = doc.querySelector("#load_server")?.getAttribute("value")?.trim() || "";
  const expectedSegment = loadDir && loadId ? `/${loadDir}/${loadId}/` : "";

  const candidates = Array.from(
    doc.querySelectorAll(
      ".left_cover img, #append_thumbs img, .gthumb img, .gallery_thumb img, img[data-src], img[src]",
    ),
  );

  const normalizeCandidate = (img: Element): { abs: string; base: string; ext: string } | null => {
    const raw = imageSourceAttr(img);
    if (!raw || NOISE.test(raw)) return null;
    const extMatch = raw.match(GALLERY_THUMB_FILE_RE);
    if (!extMatch) return null;
    try {
      const parsed = new URL(raw, pageUrl);
      const abs = parsed.toString();
      const pathname = parsed.pathname;
      const lastSlash = pathname.lastIndexOf("/");
      if (lastSlash < 0) return null;
      const base = `${parsed.origin}${pathname.slice(0, lastSlash + 1)}`;
      return { abs, base, ext: extMatch[1].toLowerCase() === "jpeg" ? "jpg" : extMatch[1].toLowerCase() };
    } catch {
      return null;
    }
  };

  let firstMatch: { base: string; fallbackExt: string } | null = null;
  for (const img of candidates) {
    const info = normalizeCandidate(img);
    if (!info) continue;
    if (expectedSegment && info.base.includes(expectedSegment)) {
      return { base: info.base, fallbackExt: info.ext };
    }
    if (!firstMatch) {
      firstMatch = { base: info.base, fallbackExt: info.ext };
    }
  }

  // Synthesize base URL from hidden inputs if no gallery thumbnail was present in HTML.
  if (!firstMatch && loadServer && loadDir && loadId) {
    try {
      if (isImhentaiHost(pageUrl, { stripWww: true })) {
        const host = new URL(pageUrl).hostname.replace(/^www\./i, "");
        return { base: `https://m${loadServer}.${host}/${loadDir}/${loadId}/`, fallbackExt: "webp" };
      }
    } catch {
      // ignore invalid URL
    }
  }
  return firstMatch;
}

function parseGalleryPageCount(doc: Document): number {
  const fromInput = Number(doc.querySelector("#load_pages")?.getAttribute("value") ?? "");
  if (Number.isInteger(fromInput) && fromInput >= 1 && fromInput <= 2000) return fromInput;
  const infoText = doc.querySelector(".galleries_info, .gallery_info, ul.galleries_info")?.textContent ?? "";
  const pagesMatch = infoText.match(/\bpages?\s*:?\s*(\d{1,4})\b/i);
  if (pagesMatch) {
    const n = Number(pagesMatch[1]);
    if (Number.isInteger(n) && n >= 1 && n <= 2000) return n;
  }
  return 0;
}

/**
 * Extracts full-resolution page URLs from imhentai-family galleries (which store
 * the complete page map in inline `g_th` while the initial HTML DOM only renders
 * a subset of low-res preview thumbnails like `1t.jpg`, `cover.jpg`).
 */
function extractImhentaiImages(html: string, pageUrl: string): string[] {
  return cachedExtraction(`imhentai:${pageUrl}:${html}`, () => parseImhentaiImages(html, pageUrl));
}

function parseImhentaiImages(html: string, pageUrl: string): string[] {
  const galleryMap = parseGalleryMap(html);
  const baseInfo = findGalleryBaseUrl(html, pageUrl);
  if (!baseInfo) return [];

  if (galleryMap) {
    const pages = Object.keys(galleryMap)
      .map((k) => Number(k))
      .filter((n) => Number.isInteger(n) && n > 0)
      .sort((a, b) => a - b);
    const urls: string[] = [];
    for (const num of pages) {
      const code = galleryMap[String(num)]?.split(",")[0]?.toLowerCase() ?? "j";
      const ext = GALLERY_EXT_MAP[code] ?? baseInfo.fallbackExt ?? "jpg";
      urls.push(`${baseInfo.base}${num}.${ext}`);
    }
    if (urls.length > 0) return urls;
  }

  // Fallback if inline page map is absent: rebuild full sequence from #load_pages
  // (prefer .webp on modern imhentai mirrors; loadProxyImage falls back on 404).
  const doc = new DOMParser().parseFromString(html, "text/html");
  const count = parseGalleryPageCount(doc);
  const hasLoadIdentity = Boolean(
    doc.querySelector("#load_dir")?.getAttribute("value") &&
      doc.querySelector("#load_id")?.getAttribute("value"),
  );
  if (hasLoadIdentity && count >= 1) {
    let defaultExt = baseInfo.fallbackExt || "jpg";
    try {
      if (isImhentaiHost(pageUrl, { stripWww: true })) defaultExt = "webp";
    } catch {
      // keep fallbackExt
    }
    return Array.from({ length: count }, (_, i) => `${baseInfo.base}${i + 1}.${defaultExt}`);
  }

  return [];
}

export const imhentaiPlugin: SitePlugin = {
  id: "imhentai",
  title: "imhentai galleries",
  complete: true,

  kind() {
    return "manga";
  },

  matches(context: SiteContext): boolean {
    return extractImhentaiImages(context.html, context.url).length > 0;
  },

  resolve(context: SiteContext): SiteChapter | null {
    const images = extractImhentaiImages(context.html, context.url);
    if (images.length === 0) return null;
    return { images, ...extractGenericNav(context.html, context.url) };
  },

  /**
   * The imhentai CDN serves the same page under different extensions; when the
   * requested one 404s the reader retries the remaining extensions.
   */
  imageFallbacks(imageUrl: string): string[] {
    if (!isImhentaiHost(imageUrl, { stripWww: false })) return [];
    const match = imageUrl.match(SEQUENTIAL_FILE_RE);
    if (!match) return [];
    const [, prefix, pageNum, currentExt, query = ""] = match;
    const normalized = currentExt.toLowerCase() === "jpeg" ? "jpg" : currentExt.toLowerCase();
    return FALLBACK_EXTS.filter((ext) => ext !== normalized).map(
      (ext) => `${prefix}${pageNum}.${ext}${query}`,
    );
  },
};
