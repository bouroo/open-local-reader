import { unzipSync } from "fflate";
import type { Bubble, MangaPage, Profile, GlossaryEntry, SourceLanguage, TargetLanguage, LlmError } from "@/types";
import { chatJson } from "@/services/llmClient";
import {
  MANGA_SYSTEM_PROMPT,
  buildMangaUserPrompt,
  normalizeBubbles,
  type VlmBubble,
} from "@/prompts/mangaPrompt";
import { proxyFetchUrl } from "@/services/novelParser";

const IMAGE_EXT = /\.(jpe?g|png|webp|avif|gif)(\?|$)/i;
const NOISE = /logo|icon|banner|avatar|thumb/i;

function extractTsReaderImages(html: string): string[] {
  const match = html.match(/ts_reader\.run\(\s*(\{[\s\S]*?\})\s*\)/);
  if (!match) return [];
  let payload: unknown;
  try {
    payload = JSON.parse(match[1]);
  } catch {
    return [];
  }
  if (!payload || typeof payload !== "object" || !("sources" in payload)) return [];
  const sources = payload.sources;
  if (!Array.isArray(sources)) return [];
  const urls: string[] = [];
  for (const source of sources) {
    if (!source || typeof source !== "object" || !("images" in source)) continue;
    const images = source.images;
    if (!Array.isArray(images)) continue;
    for (const image of images) {
      if (typeof image === "string" && IMAGE_EXT.test(image) && !urls.includes(image)) urls.push(image);
    }
  }
  return urls;
}

const NAV_NEXT = /^(next|next chapter|下一章|次の話|次へ|→|»|>>?)$/;
const NAV_PREV = /^(prev|previous|previous chapter|上一章|前の話|前へ|<<|←)$/;

export function extractMangaNav(html: string, pageUrl: string): { prevUrl?: string; nextUrl?: string } {
  const match = html.match(/ts_reader\.run\(\s*(\{[\s\S]*?\})\s*\)/);
  if (match) {
    try {
      const payload = JSON.parse(match[1]) as { prevUrl?: unknown; nextUrl?: unknown };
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
    } catch {
      // fall through to anchor scan
    }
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
  const tsReaderUrls = extractTsReaderImages(html);
  if (tsReaderUrls.length > 0) return tsReaderUrls;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const urls: string[] = [];
  for (const img of Array.from(doc.querySelectorAll("img"))) {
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

export async function loadPageObjectUrl(
  src: string,
  referer?: string,
): Promise<{ blob: Blob; url: string; width: number; height: number }> {
  const res = await fetch(src, referer ? { headers: { referer } } : {});
  if (!res.ok) {
    throw { status: res.status, message: res.statusText || "Failed to fetch image" } satisfies LlmError;
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const dims = await imageDimensions(url);
  return { blob, url, ...dims };
}

export async function loadProxyImage(
  imageUrl: string,
  pageUrl: string,
): Promise<{ blob: Blob; url: string; width: number; height: number }> {
  return loadPageObjectUrl(proxyFetchUrl(imageUrl, pageUrl), pageUrl);
}

function imageDimensions(url: string): Promise<{ width: number; height: number }> {
  const { promise, resolve, reject } = Promise.withResolvers<{ width: number; height: number }>();
  const img = new Image();
  img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
  img.onerror = () => reject(new Error("Image failed to load"));
  img.src = url;
  return promise;
}

const NATIVE_VISION_TYPES = /^image\/(png|jpeg|jpg)$/i;

export function isNativeVisionImageType(type: string): boolean {
  return NATIVE_VISION_TYPES.test(type);
}

async function toVisionBlob(blob: Blob): Promise<Blob> {
  if (isNativeVisionImageType(blob.type)) return blob;
  const url = URL.createObjectURL(blob);
  try {
    const { promise: loaded, resolve, reject } = Promise.withResolvers<HTMLImageElement>();
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to decode image for vision request"));
    img.src = url;
    await loaded;
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is unavailable");
    ctx.drawImage(img, 0, 0);
    const { promise: converted, resolve: resolveBlob, reject: rejectBlob } = Promise.withResolvers<Blob>();
    canvas.toBlob((out) => {
      if (out) resolveBlob(out);
      else rejectBlob(new Error("Failed to convert image for vision request"));
    }, "image/png");
    return await converted;
  } finally {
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
): Promise<Bubble[]> {
  const dataUrl = await blobToDataUrl(await toVisionBlob(page.blob));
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
  return normalizeBubbles(result.bubbles ?? [], page.width, page.height);
}

export function sampleBackground(ctx: CanvasRenderingContext2D, b: Bubble): string {
  const x = Math.round(b.box.x + b.box.w * 0.2);
  const y = Math.round(b.box.y + b.box.h * 0.2);
  const w = Math.max(1, Math.round(b.box.w * 0.6));
  const h = Math.max(1, Math.round(b.box.h * 0.6));
  try {
    const data = ctx.getImageData(x, y, w, h).data;
    let r = 0;
    let g = 0;
    let bl = 0;
    const step = Math.max(4, Math.floor(data.length / 4 / 16) * 4);
    let count = 0;
    for (let i = 0; i < data.length; i += step) {
      r += data[i];
      g += data[i + 1];
      bl += data[i + 2];
      count++;
    }
    if (count === 0) return "#ffffff";
    const hex = (v: number) => Math.round(v / count).toString(16).padStart(2, "0");
    return `#${hex(r)}${hex(g)}${hex(bl)}`;
  } catch {
    return "#ffffff";
  }
}

function luminance(hex: string): number {
  const m = hex.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return 1;
  const r = parseInt(m[1], 16);
  const g = parseInt(m[2], 16);
  const b = parseInt(m[3], 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

export function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxHeight: number,
  startSize: number,
): { lines: string[]; size: number } {
  let size = Math.max(8, Math.round(startSize));
  for (; size >= 8; size -= 2) {
    ctx.font = `bold ${size}px Sarabun, sans-serif`;
    const lines = wrap(ctx, text, maxWidth);
    const lineHeight = size * 1.2;
    if (lines.length * lineHeight <= maxHeight) return { lines, size };
  }
  ctx.font = `bold 8px Sarabun, sans-serif`;
  return { lines: wrap(ctx, text, maxWidth), size: 8 };
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const paragraphs = text.split(/\n+/).filter((p) => p.trim().length > 0);
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.includes(" ") ? para.split(/\s+/) : Array.from(para);
    const joiner = para.includes(" ") ? " " : "";
    let current = "";
    for (const word of words) {
      const candidate = current ? current + joiner + word : word;
      if (ctx.measureText(candidate).width <= maxWidth || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines.length ? lines : [text];
}

export function renderPage(
  canvas: HTMLCanvasElement,
  page: MangaPage,
  opts: { showOriginal: boolean },
  image?: HTMLImageElement,
): void {
  canvas.width = page.width;
  canvas.height = page.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  if (image) {
    ctx.drawImage(image, 0, 0, page.width, page.height);
  }
  if (opts.showOriginal) return;

  for (const b of page.bubbles) {
    if (!b.translation) continue;
    const pad = 0.1;
    const rx = b.box.x + b.box.w * pad;
    const ry = b.box.y + b.box.h * pad;
    const rw = b.box.w * (1 - pad * 2);
    const rh = b.box.h * (1 - pad * 2);
    ctx.save();
    ctx.filter = "blur(2px)";
    ctx.fillStyle = b.background;
    roundRect(ctx, rx, ry, rw, rh, Math.min(12, rw / 3));
    ctx.fill();
    ctx.restore();

    const textColor = luminance(b.background) < 0.5 ? "#ffffff" : "#111111";
    const fontFamily = b.isSfx ? '"Comic Neue", cursive' : "Sarabun, sans-serif";
    const size = Math.round(b.fontSize * (b.isSfx ? 1.4 : 1));
    ctx.save();
    ctx.font = `bold ${size}px ${fontFamily}`;
    const { lines, size: fitted } = fitText(ctx, b.translation, rw * 0.9, rh * 0.9, size);
    ctx.font = `bold ${fitted}px ${fontFamily}`;
    ctx.fillStyle = textColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const lineHeight = fitted * 1.2;
    const total = lines.length * lineHeight;
    const startY = b.box.y + b.box.h / 2 - total / 2 + lineHeight / 2;
    lines.forEach((line, i) => {
      ctx.fillText(line, b.box.x + b.box.w / 2, startY + i * lineHeight);
    });
    ctx.restore();
  }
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
