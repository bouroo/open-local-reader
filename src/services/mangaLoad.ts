import { unzipSync } from "fflate";
import type { LlmError } from "@/types";
import { proxyFetchUrl } from "@/utils/proxyUrl";
import { imageFallbacks } from "@/plugins";
import { IMAGE_EXT } from "@/utils/imageFiles";
import { createTimeoutScope } from "@/utils/timeoutSignal";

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
    if (status !== 404) throw err;
    // Some CDNs serve the same page under different file extensions.
    for (const fallback of imageFallbacks(imageUrl, pageUrl)) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      try {
        return await loadPageObjectUrl(proxyFetchUrl(fallback, pageUrl), signal);
      } catch (nextErr) {
        if (nextErr instanceof DOMException && nextErr.name === "AbortError") throw nextErr;
        const nextStatus =
          nextErr && typeof nextErr === "object" && "status" in nextErr ? Number(nextErr.status) : 0;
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
