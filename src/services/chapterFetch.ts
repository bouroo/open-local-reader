import type { LlmError } from "@/types";
import { createTimeoutScope } from "@/utils/timeoutSignal";
import { proxyFetchUrl } from "@/utils/proxyUrl";
import { BOT_CHALLENGE_RE, WAF_BLOCK_RE } from "@/utils/htmlChecks";
import { gatedHostMessage, isKnownGatedMangaHost } from "@/plugins";

export function formatProxyError(
  status: number,
  statusText: string,
  bodyText: string,
  targetUrl: string,
): string {
  let host = targetUrl;
  try {
    host = new URL(targetUrl).hostname;
  } catch {
    // keep raw targetUrl
  }

  let parsedError = "";
  const trimmed = bodyText.trim();
  if (trimmed) {
    try {
      const body = JSON.parse(trimmed) as { error?: unknown };
      if (typeof body.error === "string" && body.error.trim()) {
        parsedError = body.error.trim();
      }
    } catch {
      // Non-JSON upstream error page (e.g. openresty / Cloudflare HTML)
    }
  }

  const base = parsedError || statusText.trim() || `HTTP ${status}`;
  if (WAF_BLOCK_RE.test(bodyText)) {
    return `${host} blocked the proxy request with a Cloudflare firewall/WAF block (${base}, "Sorry, you have been blocked"), which Open Local Reader cannot bypass. Save the chapter locally as a CBZ or images and upload it instead, or use another source.`;
  }
  if (BOT_CHALLENGE_RE.test(bodyText)) {
    return `${host} returned a bot-verification challenge (${base}, e.g. Cloudflare "Just a moment..."), which Open Local Reader's proxy cannot bypass. Save the chapter locally as a CBZ or images and upload it instead, or use another source.`;
  }
  if (isKnownGatedMangaHost(targetUrl) && (status === 403 || status === 404 || status === 503)) {
    return `${host} returned ${base} to the proxy. ${gatedHostMessage(targetUrl)}`;
  }
  if (status === 403 || status === 404 || status === 429 || status === 503) {
    return `Failed to fetch ${host} (${base}). The site may block proxy/automated requests or require browser JavaScript — try uploading a CBZ/images or using another source.`;
  }
  return `Failed to fetch ${host} (${base}).`;
}

export async function fetchHtml(url: string, signal?: AbortSignal): Promise<string> {
  const scope = createTimeoutScope(25_000, signal);
  let res: Response;
  try {
    res = await fetch(proxyFetchUrl(url, url), { signal: scope.signal, cache: "no-store" });
  } catch (err) {
    if (scope.didTimeout()) {
      throw { status: 504, message: `Timed out fetching ${url}` } satisfies LlmError;
    }
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw { status: 0, message: err instanceof Error ? err.message : "Network error" } satisfies LlmError;
  } finally {
    scope.dispose();
  }
  if (!res.ok) {
    let bodyText = "";
    try {
      bodyText = await res.text();
    } catch {
      bodyText = "";
    }
    throw {
      status: res.status,
      message: formatProxyError(res.status, res.statusText, bodyText, url),
    } satisfies LlmError;
  }
  const contentType = res.headers.get("content-type") ?? "";
  if (!/text\/html|application\/xhtml/i.test(contentType)) {
    throw { status: res.status, message: "URL did not return HTML" } satisfies LlmError;
  }
  return res.text();
}
