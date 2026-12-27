import { Readability } from "@mozilla/readability";
import type { Paragraph } from "@/types";
import { isBotChallengeHtml } from "@/utils/htmlChecks";
import { gatedHostMessage, isKnownGatedMangaHost } from "@/plugins";
import { extractNav, hostIn } from "@/plugins/shared";
export { fetchHtml, formatProxyError } from "./chapterFetch";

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

export interface ParsedChapter {
  title: string;
  paragraphs: Paragraph[];
  prevUrl?: string;
  nextUrl?: string;
  seriesKey: string;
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
  const siteSelector = Object.entries(SITE_SELECTORS).find(([host]) => hostIn(hostname, [host]))?.[1];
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
      throw new Error(gatedHostMessage(url));
    }
    const imgCount = doc.querySelectorAll("img").length;
    if (/\/gallery\/\d+/i.test(url) || imgCount >= 5) {
      throw new Error(
        "No novel text found — this page looks like an image gallery or manga. Switch to Manga mode (or add a matching keyword under Settings → Manga URL keywords) and try again.",
      );
    }
    throw new Error("No chapter content found");
  }

  const { prevUrl, nextUrl } = extractNav(html, url);

  return { title, paragraphs, prevUrl, nextUrl, seriesKey };
}
