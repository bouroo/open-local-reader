import { unzipSync } from "fflate";
import type {
  Bubble,
  BubbleBgMode,
  BubbleShape,
  GlossaryEntry,
  LlmError,
  MangaPage,
  OverlayStyle,
  Profile,
  SourceLanguage,
  TargetLanguage,
} from "@/types";
import { chatJson } from "@/services/llmClient";
import {
  MANGA_SYSTEM_PROMPT,
  buildMangaUserPrompt,
  normalizeBubbles,
  type VlmBubble,
} from "@/prompts/mangaPrompt";
import { isBotChallengeHtml, isKnownGatedMangaHost, proxyFetchUrl } from "@/services/novelParser";
import { createTimeoutScope } from "@/utils/timeoutSignal";

const IMAGE_EXT = /\.(jpe?g|png|webp|avif|gif)(\?|$)/i;
const NOISE = /logo|icon|banner|avatar|thumb|load_error|sharethis/i;
const THAI_RE = /[\u0E00-\u0E7F]/;
const SPA_MOUNT_RE = /<div[^>]+id=["'](?:root|app|app-root|__next|__nuxt)["'][^>]*>\s*<\/div>/i;
const GALLERY_PATH_RE = /\/gallery\/\d+/i;

export function diagnoseEmptyMangaPage(html: string, pageUrl: string): string {
  let host = "this site";
  try {
    host = new URL(pageUrl).hostname;
  } catch {
    // keep default
  }
  if (isKnownGatedMangaHost(pageUrl)) {
    return `${host} renders chapters dynamically in JavaScript and protects its API with token/anti-bot checks (e.g. Cloudflare Turnstile), so Open Local Reader cannot extract images from it automatically. Upload a CBZ/images instead, or use a static/ts_reader source.`;
  }
  if (isBotChallengeHtml(html)) {
    return `${host} returned a bot-verification or JavaScript challenge page, so images could not be extracted automatically. Upload a CBZ/images or try another source.`;
  }
  if (SPA_MOUNT_RE.test(html)) {
    return `${host} appears to be a client-side JavaScript app (no static image URLs or ts_reader data in the HTML). Upload a CBZ/images or use a static/ts_reader source instead.`;
  }
  return "No images found on this page; upload a CBZ/images instead.";
}

interface TsReaderPayload {
  defaultSource?: unknown;
  is_novel?: unknown;
  prevUrl?: unknown;
  nextUrl?: unknown;
  sources?: unknown;
}

function parseTsReaderPayload(html: string): TsReaderPayload | null {
  const match = html.match(/ts_reader\.run\(\s*(\{[\s\S]*?\})\s*\)/);
  if (!match) return null;
  try {
    const parsed: unknown = JSON.parse(match[1]);
    return parsed && typeof parsed === "object" ? (parsed as TsReaderPayload) : null;
  } catch {
    return null;
  }
}

function extractTsReaderImages(html: string, pageUrl: string): string[] {
  const payload = parseTsReaderPayload(html);
  if (!payload || !Array.isArray(payload.sources)) return [];
  const sources = payload.sources as Array<{ source?: unknown; images?: unknown }>;
  const ordered = [...sources];
  if (typeof payload.defaultSource === "string") {
    const preferred = ordered.findIndex((s) => s && s.source === payload.defaultSource);
    if (preferred > 0) {
      const [item] = ordered.splice(preferred, 1);
      ordered.unshift(item);
    }
  }
  const urls: string[] = [];
  for (const source of ordered) {
    if (!source || typeof source !== "object" || !Array.isArray(source.images)) continue;
    for (const image of source.images) {
      if (typeof image !== "string" || !IMAGE_EXT.test(image)) continue;
      try {
        const abs = new URL(image, pageUrl).toString();
        if (!urls.includes(abs)) urls.push(abs);
      } catch {
        // ignore malformed image URL
      }
    }
    if (urls.length > 0) break;
  }
  return urls;
}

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
const IMHENTAI_HOSTS_RE = /(?:imhentai\.xxx|hentaiera\.com|hentairox\.com|hentaifox\.com|hentaienvy\.com|hentaizap\.com)$/i;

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
    const raw =
      img.getAttribute("data-src") ||
      img.getAttribute("data-lazy-src") ||
      img.getAttribute("src") ||
      "";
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
      const host = new URL(pageUrl).hostname.replace(/^www\./i, "");
      if (IMHENTAI_HOSTS_RE.test(host)) {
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

// Extracts full-resolution page URLs from imhentai-family galleries (which store
// the complete page map in inline `g_th` while the initial HTML DOM only renders
// a subset of low-res preview thumbnails like `1t.jpg`, `cover.jpg`).
function extractImhentaiImages(html: string, pageUrl: string): string[] {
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
      const host = new URL(pageUrl).hostname.replace(/^www\./i, "");
      if (IMHENTAI_HOSTS_RE.test(host)) defaultExt = "webp";
    } catch {
      // keep fallbackExt
    }
    return Array.from({ length: count }, (_, i) => `${baseInfo.base}${i + 1}.${defaultExt}`);
  }

  return [];
}

const ARTICLE_PATH_RE = /\/articles\/(\d+)/i;

// Handles Next.js/SSR gallery sites (e.g. hentai-one.com) whose article page
// serves numbered pages under `/{articleId}/thumbnails/{num}.{ext}` (which the
// generic `NOISE` regex containing `thumb` would otherwise strip completely).
function extractArticleGalleryImages(html: string, pageUrl: string): string[] {
  const articleMatch = pageUrl.match(ARTICLE_PATH_RE);
  if (!articleMatch) return [];
  const articleId = articleMatch[1];
  const doc = new DOMParser().parseFromString(html, "text/html");
  const numbered = new Map<number, string>();
  const pageFileRe = new RegExp(`/${articleId}/thumbnails/(\\d+)\\.(jpe?g|png|webp|avif|gif)(?:\\?|$)`, "i");
  for (const img of Array.from(doc.querySelectorAll("img"))) {
    const raw =
      img.getAttribute("data-src") ||
      img.getAttribute("data-lazy-src") ||
      img.getAttribute("src") ||
      "";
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

const MANGA_HUB_CDN_RE = /(?:^|\.)mghcdn\.com$/i;
const SEQUENTIAL_FILE_RE = /^(.*\/)(\d+)\.(jpe?g|png|webp|avif|gif)(\?.*)?$/i;
const MAX_PROBED_PAGES = 500;

export interface SequentialTailSpec {
  prefix: string;
  start: number;
  padWidth: number;
  ext: string;
  query: string;
  maxPages: number;
  highConfidence: boolean;
}

export function formatSequentialPageUrl(spec: SequentialTailSpec, pageNum: number): string {
  const numStr = spec.padWidth > 0 ? String(pageNum).padStart(spec.padWidth, "0") : String(pageNum);
  return `${spec.prefix}${numStr}.${spec.ext}${spec.query}`;
}

function isCompleteManifestHtml(html: string, pageUrl: string): boolean {
  if (extractTsReaderImages(html, pageUrl).length > 0) return true;
  if (extractImhentaiImages(html, pageUrl).length > 0) return true;
  return false;
}

// Detects chapters whose initial SSR HTML only includes a truncated 1..N
// sequential image preview (e.g. MangaHub network pages emit pages 1..6 with
// `data-reader-page="0..5"` and `<p>6/6</p>` while pages 7..N exist on the CDN).
export function extractSequentialTailSpec(
  images: string[],
  html: string,
  pageUrl: string,
): SequentialTailSpec | null {
  if (images.length < 2) return null;
  if (isCompleteManifestHtml(html, pageUrl)) return null;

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

export function isMangaHtml(html: string, pageUrl: string): boolean {
  const payload = parseTsReaderPayload(html);
  if (payload) {
    if (payload.is_novel === true) return false;
    if (extractTsReaderImages(html, pageUrl).length > 0) return true;
  }
  if (extractImhentaiImages(html, pageUrl).length > 0) {
    return true;
  }
  if (extractArticleGalleryImages(html, pageUrl).length >= 2) {
    return true;
  }
  const images = extractImages(html, pageUrl);
  if (images.length >= 2) {
    if (GALLERY_PATH_RE.test(pageUrl)) return true;
    const tail = extractSequentialTailSpec(images, html, pageUrl);
    if (tail?.highConfidence) return true;
  }
  return false;
}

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

const NAV_NEXT = /^(next|next chapter|下一章|次の話|次へ|→|»|>>?)$/;
const NAV_PREV = /^(prev|previous|previous chapter|上一章|前の話|前へ|<<|←)$/;

export function extractMangaNav(html: string, pageUrl: string): { prevUrl?: string; nextUrl?: string } {
  const payload = parseTsReaderPayload(html);
  if (payload) {
    const resolve = (value: unknown): string | undefined => {
      if (typeof value !== "string" || !value) return undefined;
      try {
        return new URL(value, pageUrl).toString();
      } catch {
        return undefined;
      }
    };
    const prevUrl = resolve(payload.prevUrl);
    const nextUrl = resolve(payload.nextUrl);
    if (prevUrl || nextUrl) return { prevUrl, nextUrl };
  }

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

export function extractImages(html: string, pageUrl: string): string[] {
  const tsReaderUrls = extractTsReaderImages(html, pageUrl);
  if (tsReaderUrls.length > 0) return tsReaderUrls;
  const imhentaiUrls = extractImhentaiImages(html, pageUrl);
  if (imhentaiUrls.length > 0) return imhentaiUrls;
  const articleGalleryUrls = extractArticleGalleryImages(html, pageUrl);
  if (articleGalleryUrls.length > 0) return articleGalleryUrls;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const urls: string[] = [];
  for (const img of Array.from(doc.querySelectorAll("img"))) {
    if (img.classList.contains("thumb_flag")) continue;
    const raw =
      img.getAttribute("data-src") ||
      img.getAttribute("data-lazy-src") ||
      img.getAttribute("src") ||
      "";
    if (!raw) continue;
    if (NOISE.test(raw) || NOISE.test(img.getAttribute("alt") ?? "")) continue;
    const hasLazyAttr = Boolean(img.getAttribute("data-src") || img.getAttribute("data-lazy-src"));
    if (!IMAGE_EXT.test(raw) && !hasLazyAttr) continue;
    try {
      const absolute = new URL(raw, pageUrl);
      if (!urls.includes(absolute.toString())) urls.push(absolute.toString());
    } catch {
      // skip malformed
    }
  }
  const naturalOrder = urls.map((u, i) => ({ u, i, num: Number(u.match(/(\d+)\.[a-z]+(?:\?|$)/i)?.[1]) }));
  if (naturalOrder.every((entry) => Number.isFinite(entry.num))) {
    naturalOrder.sort((a, b) => a.num - b.num);
  }
  return naturalOrder.map((e) => e.u);
}

export async function unzipCbz(file: File): Promise<File[]> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const entries = unzipSync(buf);
  const files: File[] = [];
  for (const [name, data] of Object.entries(entries)) {
    if (!IMAGE_EXT.test(name)) continue;
    const slice = data.buffer instanceof ArrayBuffer ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data;
    files.push(new File([slice as BlobPart], name.split("/").pop() ?? name, { type: "image/*" }));
  }
  files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return files;
}

const IMAGE_TIMEOUT_MS = 25_000;

export async function loadPageObjectUrl(
  src: string,
  signal?: AbortSignal,
): Promise<{ blob: Blob; url: string; width: number; height: number }> {
  const scope = createTimeoutScope(IMAGE_TIMEOUT_MS, signal);
  let res: Response;
  try {
    res = await fetch(src, { signal: scope.signal });
  } catch (err) {
    if (scope.didTimeout()) {
      throw { status: 504, message: "Image download timed out" } satisfies LlmError;
    }
    throw err;
  } finally {
    scope.dispose();
  }
  if (!res.ok) {
    throw { status: res.status, message: res.statusText || `HTTP ${res.status}` } satisfies LlmError;
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  try {
    const dims = await imageDimensions(url);
    return { blob, url, ...dims };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

const FALLBACK_EXTS = ["webp", "jpg", "png", "gif", "avif"];

export async function loadProxyImage(
  imageUrl: string,
  pageUrl: string,
  signal?: AbortSignal,
): Promise<{ blob: Blob; url: string; width: number; height: number }> {
  try {
    return await loadPageObjectUrl(proxyFetchUrl(imageUrl, pageUrl), signal);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    const status = err && typeof err === "object" && "status" in err ? Number(err.status) : 0;
    const match = imageUrl.match(/^(.*\/)(\d+)\.(webp|jpe?g|png|gif|avif)(\?.*)?$/i);
    let host = "";
    try {
      host = new URL(imageUrl).hostname;
    } catch {
      throw err;
    }
    if (status !== 404 || !match || !IMHENTAI_HOSTS_RE.test(host)) {
      throw err;
    }
    const [, prefix, pageNum, currentExt, query = ""] = match;
    const normalizedCurrent = currentExt.toLowerCase() === "jpeg" ? "jpg" : currentExt.toLowerCase();
    for (const ext of FALLBACK_EXTS) {
      if (ext === normalizedCurrent) continue;
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      try {
        return await loadPageObjectUrl(proxyFetchUrl(`${prefix}${pageNum}.${ext}${query}`, pageUrl), signal);
      } catch (nextErr) {
        if (nextErr instanceof DOMException && nextErr.name === "AbortError") throw nextErr;
        const nextStatus = nextErr && typeof nextErr === "object" && "status" in nextErr ? Number(nextErr.status) : 0;
        if (nextStatus !== 404) throw nextErr;
      }
    }
    throw err;
  }
}

function imageDimensions(url: string): Promise<{ width: number; height: number }> {
  const { promise, resolve, reject } = Promise.withResolvers<{ width: number; height: number }>();
  const img = new Image();
  const cleanup = () => {
    img.onload = null;
    img.onerror = null;
    img.src = "";
  };
  img.onload = () => {
    const dims = { width: img.naturalWidth, height: img.naturalHeight };
    cleanup();
    resolve(dims);
  };
  img.onerror = () => {
    cleanup();
    reject(new Error("Image failed to load"));
  };
  img.src = url;
  return promise;
}

const NATIVE_VISION_TYPES = /^image\/(png|jpeg|jpg)$/i;

export function isNativeVisionImageType(type: string): boolean {
  return NATIVE_VISION_TYPES.test(type);
}

const LARGE_PNG_BYTES = 1_200_000;

// Converts WebP/AVIF/GIF/untyped blobs (and oversized images) to crisp JPEG
// so vision payloads are 5-7x smaller than lossless PNG and avoid 413/timeouts.
async function toVisionBlob(
  blob: Blob,
  dims?: { width: number; height: number },
  maxDimension = 1600,
): Promise<Blob> {
  const isNative = isNativeVisionImageType(blob.type);
  const needsResize =
    maxDimension > 0 && dims !== undefined && Math.max(dims.width, dims.height) > maxDimension;
  const isHeavyPng = /^image\/png$/i.test(blob.type) && blob.size > LARGE_PNG_BYTES;

  if (isNative && !needsResize && !isHeavyPng) {
    return blob;
  }

  let canvas: HTMLCanvasElement | null = null;
  const url = URL.createObjectURL(blob);
  try {
    const { promise: loaded, resolve, reject } = Promise.withResolvers<HTMLImageElement>();
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to decode image for vision request"));
    img.src = url;
    await loaded;

    let targetW = img.naturalWidth;
    let targetH = img.naturalHeight;
    if (maxDimension > 0 && Math.max(targetW, targetH) > maxDimension) {
      const scale = maxDimension / Math.max(targetW, targetH);
      targetW = Math.max(1, Math.round(targetW * scale));
      targetH = Math.max(1, Math.round(targetH * scale));
    }

    canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is unavailable");
    // Fill white before drawing so transparent WebP/PNG assets never turn black in JPEG.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const { promise: converted, resolve: resolveBlob, reject: rejectBlob } = Promise.withResolvers<Blob>();
    canvas.toBlob(
      (out) => {
        if (out) resolveBlob(out);
        else rejectBlob(new Error("Failed to encode image for vision request"));
      },
      "image/jpeg",
      0.86,
    );
    return await converted;
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    URL.revokeObjectURL(url);
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(new Error("Failed to read image"));
  reader.readAsDataURL(blob);
  return promise;
}

export async function detectBubbles(
  p: Profile,
  page: { width: number; height: number; blob: Blob },
  src: SourceLanguage,
  dst: TargetLanguage,
  glossary: GlossaryEntry[],
  title: string,
  signal?: AbortSignal,
  maxDimension = 1600,
): Promise<Bubble[]> {
  const prepared = await toVisionBlob(page.blob, { width: page.width, height: page.height }, maxDimension);
  const dataUrl = await blobToDataUrl(prepared);
  const result = await chatJson<{ bubbles?: VlmBubble[] }>(
    p,
    [
      { role: "system", content: MANGA_SYSTEM_PROMPT },
      {
        role: "user",
        content: [
          { type: "text", text: buildMangaUserPrompt(src, dst, glossary, title, page.width, page.height) },
          { type: "image_url", image_url: { url: dataUrl } },
        ],
      },
    ],
    { signal },
  );
  return normalizeBubbles(Array.isArray(result.bubbles) ? result.bubbles : [], page.width, page.height);
}

interface SampledStyle {
  topColor: string;
  bottomColor: string;
  color: string;
  variance: number;
  gradientDelta: number;
  bgMode: BubbleBgMode;
}

function toHex(r: number, g: number, b: number): string {
  const h = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

function median(values: number[]): number {
  if (values.length === 0) return 255;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function rgbDistance(a: [number, number, number], b: [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function hexToRgb(hex: string): [number, number, number] {
  const m = hex.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return [255, 255, 255];
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}

// Samples the perimeter ring of a bubble (avoiding dark ink strokes in the
// center) to accurately capture solid fills, top-to-bottom gradients (common on
// manhwa/webtoon narration boxes), and ornate/translucent art backgrounds.
export function sampleBubbleStyle(ctx: CanvasRenderingContext2D, b: Bubble, scale = 1): SampledStyle {
  const fallback: SampledStyle = {
    topColor: b.background,
    bottomColor: b.background,
    color: b.background,
    variance: 0,
    gradientDelta: 0,
    bgMode: b.isSfx ? "none" : "solid",
  };
  if (b.isSfx || b.shape === "sfx") {
    return { ...fallback, bgMode: "none" };
  }

  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
  const x0 = Math.max(0, Math.min(cw - 1, Math.floor(b.box.x * scale)));
  const y0 = Math.max(0, Math.min(ch - 1, Math.floor(b.box.y * scale)));
  const x1 = Math.max(x0 + 1, Math.min(cw, Math.ceil((b.box.x + b.box.w) * scale)));
  const y1 = Math.max(y0 + 1, Math.min(ch, Math.ceil((b.box.y + b.box.h) * scale)));
  const w = x1 - x0;
  const h = y1 - y0;

  try {
    const data = ctx.getImageData(x0, y0, w, h).data;
    const topR: number[] = [];
    const topG: number[] = [];
    const topB: number[] = [];
    const botR: number[] = [];
    const botG: number[] = [];
    const botB: number[] = [];
    const allR: number[] = [];
    const allG: number[] = [];
    const allB: number[] = [];

    const bandX = Math.max(2, Math.floor(w * 0.12));
    const bandY = Math.max(2, Math.floor(h * 0.12));
    const stride = Math.max(1, Math.floor(Math.sqrt((w * h) / 400)));

    for (let y = 0; y < h; y += stride) {
      for (let x = 0; x < w; x += stride) {
        const onRing = x < bandX || x >= w - bandX || y < bandY || y >= h - bandY;
        if (!onRing) continue;
        const idx = (y * w + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const bl = data[idx + 2];
        allR.push(r);
        allG.push(g);
        allB.push(bl);
        if (y < h * 0.38) {
          topR.push(r);
          topG.push(g);
          topB.push(bl);
        } else if (y > h * 0.62) {
          botR.push(r);
          botG.push(g);
          botB.push(bl);
        }
      }
    }

    if (allR.length < 4) return fallback;

    const mr = median(allR);
    const mg = median(allG);
    const mb = median(allB);
    const color = toHex(mr, mg, mb);

    const tr = topR.length >= 2 ? median(topR) : mr;
    const tg = topG.length >= 2 ? median(topG) : mg;
    const tb = topB.length >= 2 ? median(topB) : mb;
    const br = botR.length >= 2 ? median(botR) : mr;
    const bg = botG.length >= 2 ? median(botG) : mg;
    const bb = botB.length >= 2 ? median(botB) : mb;

    const topColor = toHex(tr, tg, tb);
    const bottomColor = toHex(br, bg, bb);

    let sumDist = 0;
    for (let i = 0; i < allR.length; i++) {
      sumDist += rgbDistance([allR[i], allG[i], allB[i]], [mr, mg, mb]);
    }
    const variance = sumDist / allR.length;
    const gradientDelta = rgbDistance([tr, tg, tb], [br, bg, bb]);

    // Ornate/busy translucent frames show high variance on the perimeter ring.
    // Smooth gradients have high top-to-bottom delta, so draw a gradient solid fill.
    const bgMode: BubbleBgMode =
      variance > 38 && gradientDelta < variance * 1.45 ? "frosted" : "solid";

    return { topColor, bottomColor, color, variance, gradientDelta, bgMode };
  } catch {
    return fallback;
  }
}

export function sampleBackground(ctx: CanvasRenderingContext2D, b: Bubble): string {
  return sampleBubbleStyle(ctx, b).color;
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

function segmentTextTokens(text: string): string[] {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    try {
      const seg = new Intl.Segmenter(THAI_RE.test(text) ? "th" : undefined, { granularity: "word" });
      return Array.from(seg.segment(text), (s) => s.segment);
    } catch {
      // fall through
    }
  }
  return Array.from(text);
}

function splitLongToken(ctx: CanvasRenderingContext2D, token: string, maxWidth: number): string[] {
  const parts = Array.from(token);
  const out: string[] = [];
  let cur = "";
  for (const ch of parts) {
    const next = cur + ch;
    if (ctx.measureText(next).width <= maxWidth || !cur) {
      cur = next;
    } else {
      out.push(cur);
      cur = ch;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const paragraphs = text.split(/\n+/).filter((p) => p.trim().length > 0);
  const lines: string[] = [];
  for (const para of paragraphs) {
    const hasSpaces = para.includes(" ");
    const tokens = hasSpaces ? para.split(/(\s+)/).filter((t) => t.length > 0) : segmentTextTokens(para);
    let current = "";
    for (const token of tokens) {
      if (hasSpaces && /^\s+$/.test(token)) {
        if (current) current += " ";
        continue;
      }
      const trimmedCurrent = hasSpaces ? current.trimEnd() : current;
      const candidate = hasSpaces ? (trimmedCurrent ? `${trimmedCurrent} ${token}` : token) : current + token;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
        continue;
      }
      if (trimmedCurrent) {
        lines.push(trimmedCurrent);
      }
      if (ctx.measureText(token).width > maxWidth) {
        const pieces = splitLongToken(ctx, token, maxWidth);
        for (let i = 0; i < pieces.length - 1; i++) {
          lines.push(pieces[i]);
        }
        current = pieces[pieces.length - 1] ?? "";
      } else {
        current = token;
      }
    }
    const finalLine = hasSpaces ? current.trimEnd() : current;
    if (finalLine) lines.push(finalLine);
  }
  return lines.length ? lines : [text];
}

export function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxHeight: number,
  startSize: number,
  fontFamily = "Sarabun, sans-serif",
  minSize = 8,
): { lines: string[]; size: number; lineHeight: number; fits: boolean } {
  const lhRatio = THAI_RE.test(text) ? 1.32 : 1.2;
  const floor = Math.max(8, Math.round(minSize));
  let size = Math.max(floor, Math.round(startSize));
  const safeMaxW = Math.max(12, maxWidth);
  const safeMaxH = Math.max(12, maxHeight);
  while (size >= floor) {
    ctx.font = `bold ${size}px ${fontFamily}`;
    const lines = wrap(ctx, text, safeMaxW);
    const lineHeight = size * lhRatio;
    if (lines.length * lineHeight <= safeMaxH) {
      return { lines, size, lineHeight, fits: true };
    }
    size -= size > 20 ? 2 : 1;
  }
  ctx.font = `bold ${floor}px ${fontFamily}`;
  const lines = wrap(ctx, text, safeMaxW);
  return { lines, size: floor, lineHeight: floor * lhRatio, fits: lines.length * floor * lhRatio <= safeMaxH };
}

export function releaseCanvas(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

const MAX_RENDER_WIDTH = 2048;
const MAX_RENDER_HEIGHT = 4096;
const LOW_MEM_RENDER_WIDTH = 1024;
const LOW_MEM_RENDER_HEIGHT = 2048;

export function getRenderScale(width: number, height: number, lowMemory = false): number {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const maxW = lowMemory ? LOW_MEM_RENDER_WIDTH : MAX_RENDER_WIDTH;
  const maxH = lowMemory ? LOW_MEM_RENDER_HEIGHT : MAX_RENDER_HEIGHT;
  return Math.min(1, maxW / safeW, maxH / safeH);
}

function drawBubblePath(
  ctx: CanvasRenderingContext2D,
  shape: BubbleShape,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  if (shape === "ellipse") {
    ctx.beginPath();
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    ctx.closePath();
    return;
  }
  if (shape === "rect") {
    roundRect(ctx, x, y, w, h, Math.min(4, Math.min(w, h) * 0.06));
    return;
  }
  roundRect(ctx, x, y, w, h, Math.min(20, Math.min(w, h) * 0.28));
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function pickInkAndOutline(bgHex: string, explicitInk?: string): { ink: string; outline: string; needsOutline: boolean } {
  const bgLum = luminance(bgHex);
  const ink = explicitInk && /^#[0-9a-f]{6}$/i.test(explicitInk)
    ? explicitInk
    : bgLum < 0.52
      ? "#ffffff"
      : "#161616";
  const inkLum = luminance(ink);
  const contrast = (Math.max(bgLum, inkLum) + 0.05) / (Math.min(bgLum, inkLum) + 0.05);
  const outline = inkLum > 0.5 ? "rgba(18,16,24,0.92)" : "rgba(255,255,255,0.94)";
  return { ink, outline, needsOutline: contrast < 4.5 };
}

function rgbaFromHex(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function renderPage(
  canvas: HTMLCanvasElement,
  page: MangaPage,
  opts: { showOriginal: boolean; overlayStyle?: OverlayStyle; fontScale?: number; lowMemory?: boolean },
  image?: HTMLImageElement,
): void {
  const renderScale = getRenderScale(page.width, page.height, Boolean(opts.lowMemory));
  const targetW = Math.max(1, Math.round(page.width * renderScale));
  const targetH = Math.max(1, Math.round(page.height * renderScale));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.save();
  ctx.setTransform(renderScale, 0, 0, renderScale, 0, 0);
  if (image) {
    ctx.drawImage(image, 0, 0, page.width, page.height);
  }
  const style: OverlayStyle = opts.showOriginal ? "original" : opts.overlayStyle ?? "clean";
  if (style === "original") {
    ctx.restore();
    return;
  }

  const fontScale = Math.max(0.85, Math.min(1.5, opts.fontScale ?? 1));
  // Keep overlay text comfortably readable even when scaled down on ~375px phone screens.
  const readableFloor = Math.round(Math.max(14, page.width * 0.022) * Math.min(1.2, fontScale));

  for (const b of page.bubbles) {
    if (!b.translation || !b.translation.trim()) continue;
    const shape: BubbleShape = b.isSfx ? "sfx" : b.shape ?? "rounded";
    const sampled =
      b.userEdited
        ? {
            topColor: b.background,
            bottomColor: b.background,
            color: b.background,
            variance: 0,
            gradientDelta: 0,
            bgMode: b.bgMode ?? (shape === "sfx" ? "none" : "solid"),
          }
        : image
          ? sampleBubbleStyle(ctx, b, renderScale)
          : {
              topColor: b.sampledBg ?? b.background,
              bottomColor: b.sampledBg ?? b.background,
              color: b.sampledBg ?? b.background,
              variance: 0,
              gradientDelta: 0,
              bgMode: b.bgMode ?? (shape === "sfx" ? "none" : "solid"),
            };

    const bgMode: BubbleBgMode = b.bgMode ?? sampled.bgMode;
    const bleed = bgMode === "solid" ? 0.03 : 0.02;
    let rx = Math.max(0, b.box.x - b.box.w * bleed);
    let ry = Math.max(0, b.box.y - b.box.h * bleed);
    let rw = Math.min(page.width - rx, b.box.w * (1 + bleed * 2));
    let rh = Math.min(page.height - ry, b.box.h * (1 + bleed * 2));

    const { ink, outline, needsOutline } = pickInkAndOutline(sampled.color, b.textColor);
    const isThai = THAI_RE.test(b.translation);
    const fontFamily = shape === "sfx"
      ? (isThai ? '"Kanit", "Sarabun", sans-serif' : '"Comic Neue", cursive, sans-serif')
      : '"Sarabun", sans-serif';
    const maxW = shape === "ellipse" ? rw * 0.84 : rw * 0.92;
    const maxH = shape === "ellipse" ? rh * 0.82 : rh * 0.92;
    const autoCeiling = Math.min(
      52,
      Math.max(b.fontSize * (shape === "sfx" ? 1.35 : 1.25), Math.sqrt(Math.max(1, rw * rh)) * 0.18),
    );
    const startSize = Math.round(autoCeiling * fontScale);
    const minSize = shape === "sfx" ? Math.round(readableFloor * 1.1) : readableFloor;
    const { lines, size: fitted, lineHeight, fits } = fitText(
      ctx,
      b.translation,
      maxW,
      maxH,
      startSize,
      fontFamily,
      minSize,
    );

    const totalH = lines.length * lineHeight;
    // If text at the readable floor is slightly taller than a tiny bubble, expand
    // the backdrop softly instead of shrinking the text to an unreadable 8px.
    if (!fits && bgMode !== "none" && shape !== "sfx") {
      const neededH = totalH + fitted * 0.8;
      if (neededH > rh) {
        const extra = neededH - rh;
        ry = Math.max(0, ry - extra / 2);
        rh = Math.min(page.height - ry, neededH);
      }
      const paddedW = Math.max(rw, maxW + fitted * 0.6);
      if (paddedW > rw) {
        const extraW = paddedW - rw;
        rx = Math.max(0, rx - extraW / 2);
        rw = Math.min(page.width - rx, paddedW);
      }
    }

    if (bgMode !== "none" && shape !== "sfx") {
      ctx.save();
      if (bgMode === "frosted" || style === "subtle") {
        const alpha = style === "subtle" ? 0.78 : 0.84;
        const grad = ctx.createLinearGradient(rx, ry, rx, ry + rh);
        grad.addColorStop(0, rgbaFromHex(sampled.topColor, alpha));
        grad.addColorStop(1, rgbaFromHex(sampled.bottomColor, alpha));
        ctx.fillStyle = grad;
        ctx.shadowColor = rgbaFromHex(sampled.color, 0.55);
        ctx.shadowBlur = Math.max(6, Math.min(18, Math.min(rw, rh) * 0.14));
        drawBubblePath(ctx, shape, rx, ry, rw, rh);
        ctx.fill();
      } else {
        // Solid fill matching bubble perimeter (supports vertical gradients).
        if (sampled.gradientDelta > 18) {
          const grad = ctx.createLinearGradient(rx, ry, rx, ry + rh);
          grad.addColorStop(0, sampled.topColor);
          grad.addColorStop(1, sampled.bottomColor);
          ctx.fillStyle = grad;
        } else {
          ctx.fillStyle = sampled.color;
        }
        drawBubblePath(ctx, shape, rx, ry, rw, rh);
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.save();
    ctx.font = `bold ${fitted}px ${fontFamily}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;

    const cx = rx + rw / 2;
    const startY = ry + rh / 2 - totalH / 2 + lineHeight / 2;

    const shouldStroke = shape === "sfx" || bgMode === "frosted" || bgMode === "none" || style === "subtle" || needsOutline;
    if (shouldStroke) {
      ctx.strokeStyle = outline;
      ctx.lineWidth = Math.max(2.5, Math.min(8, fitted * (shape === "sfx" ? 0.24 : 0.18)));
      if (shape === "sfx" || bgMode === "none") {
        ctx.shadowColor = "rgba(0,0,0,0.35)";
        ctx.shadowBlur = 4;
        ctx.shadowOffsetY = 1;
      }
      lines.forEach((line, i) => {
        ctx.strokeText(line, cx, startY + i * lineHeight);
      });
    }

    ctx.shadowColor = "transparent";
    ctx.fillStyle = ink;
    lines.forEach((line, i) => {
      ctx.fillText(line, cx, startY + i * lineHeight);
    });
    ctx.restore();
  }

  ctx.restore();
}
