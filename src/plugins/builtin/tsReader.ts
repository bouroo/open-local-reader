import type { SiteChapter, SiteContext, SitePlugin } from "../types";
import { cachedExtraction } from "../shared";
import { extractGenericNav } from "./generic";
import { IMAGE_EXT } from "@/utils/imageFiles";

interface TsReaderPayload {
  defaultSource?: unknown;
  is_novel?: unknown;
  prevUrl?: unknown;
  nextUrl?: unknown;
  sources?: unknown;
}

export function parseTsReaderPayload(html: string): TsReaderPayload | null {
  return cachedExtraction(`ts-reader:${html}`, () => parseTsReaderPayloadOnce(html));
}

function parseTsReaderPayloadOnce(html: string): TsReaderPayload | null {
  const match = html.match(/ts_reader\.run\(\s*(\{[\s\S]*?\})\s*\)/);
  if (!match) return null;
  try {
    const parsed: unknown = JSON.parse(match[1]);
    return parsed && typeof parsed === "object" ? (parsed as TsReaderPayload) : null;
  } catch {
    return null;
  }
}

function extractTsReaderImages(payload: TsReaderPayload, pageUrl: string): string[] {
  if (!Array.isArray(payload.sources)) return [];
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

function resolveUrl(value: unknown, pageUrl: string): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  try {
    return new URL(value, pageUrl).toString();
  } catch {
    return undefined;
  }
}

/**
 * Sites that ship a `ts_reader.run({...})` payload with the full page list.
 * The family spans many hosts, so it is matched on the payload, not on a domain.
 */
export const tsReaderPlugin: SitePlugin = {
  id: "ts-reader",
  title: "ts_reader sites",
  complete: true,

  kind(context: SiteContext) {
    return parseTsReaderPayload(context.html)?.is_novel === true ? "novel" : "manga";
  },

  matches(context: SiteContext): boolean {
    const payload = parseTsReaderPayload(context.html);
    if (!payload) return false;
    if (payload.is_novel === true) return true;
    return extractTsReaderImages(payload, context.url).length > 0;
  },

  resolve(context: SiteContext): SiteChapter | null {
    const payload = parseTsReaderPayload(context.html);
    if (!payload) return null;
    const images = extractTsReaderImages(payload, context.url);
    if (images.length === 0) return null;
    const prevUrl = resolveUrl(payload.prevUrl, context.url);
    const nextUrl = resolveUrl(payload.nextUrl, context.url);
    // The payload often omits the chapter links; fall back to the page labels.
    const nav =
      prevUrl || nextUrl ? { prevUrl, nextUrl } : extractGenericNav(context.html, context.url);
    return { images, ...nav };
  },
};
