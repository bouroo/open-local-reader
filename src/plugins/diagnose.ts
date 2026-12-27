import type { SiteContext } from "./types";
import { siteRegistry } from "./index";
import { isBotChallengeHtml } from "@/utils/htmlChecks";

const SPA_MOUNT_RE = /<div[^>]+id=["'](?:root|app|app-root|__next|__nuxt)["'][^>]*>\s*<\/div>/i;

/** Explains why a page could not be read. */
export function diagnoseUnreadablePage(context: SiteContext): string {
  let host = "this site";
  try {
    host = new URL(context.url).hostname;
  } catch {
    // keep default
  }
  const owner = siteRegistry.owner(context);
  const pluginMessage = siteRegistry.explain(context, owner);
  if (pluginMessage) return pluginMessage;
  if (isBotChallengeHtml(context.html)) {
    return `${host} returned a bot-verification or JavaScript challenge page, so images could not be extracted automatically. Upload a CBZ/images or try another source.`;
  }
  if (SPA_MOUNT_RE.test(context.html)) {
    return `${host} appears to be a client-side JavaScript app (no static image URLs or ts_reader data in the HTML). Upload a CBZ/images or use a static/ts_reader source instead.`;
  }
  if (owner) {
    return `The ${owner.title} reader found no images on ${host}. Upload a CBZ/images or try another source.`;
  }
  return "No images found on this page; upload a CBZ/images instead.";
}

