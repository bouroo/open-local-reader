/**
 * A site plugin is one strategy for reading a chapter page.
 *
 * Adding support for a new site means writing one plugin that says which pages
 * it owns (`matches`), how to read them (`resolve`), and — when the site cannot
 * be read — why (`explain`). The reader pipeline stays site agnostic.
 */
export interface SiteContext {
  /** Chapter URL the page was fetched from. */
  url: string;
  /** Raw HTML of the chapter page. */
  html: string;
  signal?: AbortSignal;
}

export type SiteKind = "manga" | "novel";

/**
 * Describes pages that exist beyond the ones present in the initial HTML.
 * Chapters that only SSR a truncated preview (e.g. pages 1..6 of 40) are
 * completed by probing `start`, `start + 1`, ... until the CDN 404s.
 */
export interface SequentialTailSpec {
  prefix: string;
  start: number;
  padWidth: number;
  ext: string;
  query: string;
  maxPages: number;
  highConfidence: boolean;
}

export interface SiteChapter {
  /** Page image URLs in reading order. */
  images: string[];
  prevUrl?: string;
  nextUrl?: string;
  /** Stable key that groups every chapter of the same series. */
  seriesKey?: string;
}

export interface SitePlugin {
  /** Stable identifier, e.g. "comix". */
  id: string;
  /** Human readable name used in diagnostics. */
  title: string;
  /**
   * True when the plugin's image list is the complete chapter, so the reader
   * must not probe for extra pages.
   */
  complete?: boolean;
  /**
   * Fallback plugins run last and only when no other plugin claimed the page.
   */
  fallback?: boolean;
  /**
   * Blocked plugins never extract anything; they only explain why the site
   * cannot be read (client-rendered pages behind token/anti-bot checks).
   */
  blocked?: boolean;
  /** Whether the page is a manga or a novel page. */
  kind(context: SiteContext): SiteKind;
  /** Whether this plugin owns the page. Must stay cheap and synchronous. */
  matches(context: SiteContext): boolean;
  /** Reads the chapter, or returns null when the page cannot be read. */
  resolve(context: SiteContext): SiteChapter | null | Promise<SiteChapter | null>;
  /** Explains why the page could not be read. */
  explain?(context: SiteContext): string | undefined;
  /**
   * Alternative image URLs to try when the primary one is missing, e.g. the
   * imhentai CDN serves the same page under several file extensions.
   */
  imageFallbacks?(imageUrl: string, pageUrl: string): string[];
}

export interface ResolvedSiteChapter {
  images: string[];
  prevUrl?: string;
  nextUrl?: string;
  seriesKey: string;
  tail?: SequentialTailSpec;
}
