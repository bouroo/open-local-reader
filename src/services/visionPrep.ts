import type { Bubble, GlossaryEntry, Profile, SourceLanguage, TargetLanguage } from "@/types";
import { chatJson } from "@/services/llmClient";
import {
  MANGA_SYSTEM_PROMPT,
  buildMangaUserPrompt,
  normalizeBubbles,
  type VlmBubble,
} from "@/prompts/mangaPrompt";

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
