import { Readability } from "@mozilla/readability";
import type { LlmError, Paragraph } from "@/types";
import { createTimeoutScope } from "@/utils/timeoutSignal";

const ALLOWED_TAGS: Record<string, true> = { em: true, i: true, b: true, strong: true };

function sanitizeInline(html: string): string {
  return html
    .split(/(<\/?[a-zA-Z][^>]*>)/g)
    .map((segment) => {
      if (!segment.startsWith("<")) return segment.replace(/</g, "&lt;");
      const match = segment.match(/^<(\/?)([a-zA-Z]+)/);
      const tag = match?.[2].toLowerCase();
      if (!match || !tag || !ALLOWED_TAGS[tag]) return "";
      return `${match[1] ? "</" : "<"}${tag}>`;
    })
    .join("");
}

const SITE_SELECTORS: Record<string, string> = {
  "syosetu.com": ".p-novel__body",
  "royalroad.com": ".chapter-content",
  "wuxiaworld.com": ".chapter-content",
};

const GENERIC_SELECTORS = [
  "#content",
  '[itemprop="articleBody"]',
  "article",
  ".chapter-content",
  ".entry-content",
  "main",
];

const NEXT_PATTERN = /^(next|next chapter|下一章|次の話|次へ|→|»|>>?)$/;
const PREV_PATTERN = /^(prev|previous|previous chapter|上一章|前の話|前へ|<<|←)$/;

export interface ParsedChapter {
  title: string;
  paragraphs: Paragraph[];
  prevUrl?: string;
  nextUrl?: string;
  seriesKey: string;
}

export function proxyFetchUrl(url: string, referer?: string): string {
  const params = new URLSearchParams({ url });
  if (referer) params.set("referer", referer);
  return `/api/proxy?${params.toString()}`;
}

const SPA_GATED_HOSTS = ["mangafire.to", "comix.li", "comix.st", "comix.ws", "comix.to"];
const BOT_CHALLENGE_RE =
  /challenges\.cloudflare\.com\/turnstile|\/cdn-cgi\/challenge-platform|_cf_chl_opt|cf-turnstile|<title>\s*just a moment\.\.\.\s*<\/title>/i;
const WAF_BLOCK_RE =
  /attention required!\s*\|\s*cloudflare|sorry,\s*you have been blocked/i;

export function isBotChallengeHtml(html: string): boolean {
  return BOT_CHALLENGE_RE.test(html) || WAF_BLOCK_RE.test(html);
}

export function isKnownGatedMangaHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return SPA_GATED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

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
    return `${host} returned ${base} to the proxy. This site renders chapters client-side and protects its API with token/anti-bot checks (e.g. Cloudflare Turnstile), so it cannot be fetched automatically. Upload a CBZ/images or use a static/ts_reader source instead.`;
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
    res = await fetch(proxyFetchUrl(url, url), { signal: scope.signal });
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

function seriesKeyFor(url: string): string {
  const parsed = new URL(url);
  const segments = parsed.pathname.split("/").slice(0, -1).join("/");
  return parsed.hostname + segments;
}

function paragraphsFromContainer(container: Element): Paragraph[] {
  const nodes = Array.from(container.querySelectorAll("p"));
  const out: Paragraph[] = [];
  nodes.forEach((p) => {
    const text = (p.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text.length < 2) return;
    const html = sanitizeInline(p.innerHTML);
    out.push({ id: `p${out.length}`, source: text, sourceHtml: html });
  });
  return out;
}

export function parseChapter(html: string, url: string): ParsedChapter {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const base = doc.createElement("base");
  base.href = url;
  doc.head.prepend(base);

  const title = doc.querySelector("h1")?.textContent?.trim() || doc.title?.trim() || "Untitled";
  const seriesKey = seriesKeyFor(url);

  let paragraphs: Paragraph[] = [];
  const hostname = new URL(url).hostname;
  const siteSelector = Object.entries(SITE_SELECTORS).find(([host]) =>
    hostname === host || hostname.endsWith("." + host),
  )?.[1];
  const candidates = siteSelector ? [siteSelector, ...GENERIC_SELECTORS] : GENERIC_SELECTORS;
  for (const selector of candidates) {
    const container = doc.querySelector(selector);
    if (!container) continue;
    const found = paragraphsFromContainer(container).filter((p) => p.source.length >= 20);
    if (found.length >= 2) {
      paragraphs = found;
      break;
    }
  }

  if (paragraphs.length === 0) {
    const readable = new Readability(doc.cloneNode(true) as Document).parse();
    if (readable?.textContent) {
      paragraphs = readable.textContent
        .split(/\n{2,}/)
        .map((t) => t.replace(/\s+/g, " ").trim())
        .filter((t) => t.length >= 20)
        .map((source, i) => ({ id: `p${i}`, source }));
    }
  }
  if (paragraphs.length === 0) {
    if (isBotChallengeHtml(html)) {
      throw new Error(
        `${hostname} returned a bot-verification challenge (e.g. Cloudflare "Just a moment..."), which Open Local Reader's proxy cannot bypass. Upload a CBZ/images or use another source.`,
      );
    }
    if (isKnownGatedMangaHost(url)) {
      throw new Error(
        `${hostname} renders chapters dynamically in JavaScript and protects its API with token/anti-bot checks (e.g. Cloudflare Turnstile), so Open Local Reader cannot extract content from it automatically. Upload a CBZ/images instead, or use a static/ts_reader source.`,
      );
    }
    const imgCount = doc.querySelectorAll("img").length;
    if (/\/gallery\/\d+/i.test(url) || imgCount >= 5) {
      throw new Error(
        "No novel text found — this page looks like an image gallery or manga. Switch to Manga mode (or add a matching keyword under Settings → Manga URL keywords) and try again.",
      );
    }
    throw new Error("No chapter content found");
  }

  let prevUrl: string | undefined;
  let nextUrl: string | undefined;
  for (const a of Array.from(doc.querySelectorAll("a[href]"))) {
    const label = (a.textContent ?? "").trim().toLowerCase();
    const href = a.getAttribute("href");
    if (!href) continue;
    try {
      const absolute = new URL(href, url).toString();
      if (!nextUrl && NEXT_PATTERN.test(label)) nextUrl = absolute;
      if (!prevUrl && PREV_PATTERN.test(label)) prevUrl = absolute;
    } catch {
      // ignore malformed href
    }
  }

  return { title, paragraphs, prevUrl, nextUrl, seriesKey };
}
