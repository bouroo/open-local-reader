import type { SitePlugin } from "../types";
import { hostMatches } from "../shared";

/**
 * Sites that render chapters client-side and protect their API with token /
 * anti-bot checks (e.g. Cloudflare Turnstile). They are listed as plugins so
 * the reader can explain the limitation instead of failing with a generic
 * "no images found" message.
 */
const GATED_HOSTS = ["mangafire.to"];

export function isKnownGatedMangaHost(url: string): boolean {
  return hostMatches(url, GATED_HOSTS);
}

export function gatedHostMessage(url: string): string {
  let host = "this site";
  try {
    host = new URL(url).hostname;
  } catch {
    // keep default
  }
  return `${host} renders chapters dynamically in JavaScript and protects its API with token/anti-bot checks (e.g. Cloudflare Turnstile), so Open Local Reader cannot extract content from it automatically. Upload a CBZ/images instead, or use a static/ts_reader source.`;
}

export const gatedHostPlugin: SitePlugin = {
  id: "gated-host",
  title: "client-rendered gated sites",
  blocked: true,

  kind() {
    return "manga";
  },

  matches(context) {
    return isKnownGatedMangaHost(context.url);
  },

  resolve() {
    return null;
  },

  explain(context) {
    return gatedHostMessage(context.url);
  },
};
