import type { SiteChapter, SiteContext, SitePlugin } from "../types";
import { hostMatches } from "../shared";
import { proxyFetchUrl } from "@/utils/proxyUrl";
import { prepareChunks } from "./comixChunks";
import { buildSandboxHtml, type SandboxPayload } from "./comixSandbox";
export { patchComixClientScript } from "./comixChunks";

/**
 * Comix (comix.li and its mirrors) is a client-rendered manga site: the chapter
 * HTML is an empty shell and the page list comes from a JSON API whose requests
 * are signed by the site's own client script. The script only signs when the
 * page runs on the site's host, so we load it here and point its sandboxed
 * `location`/`window` back at the host we fetched from.
 *
 * That script is third-party code from the site, so it never runs in the app's
 * origin: it executes inside a sandboxed iframe with an opaque origin, where it
 * cannot reach the reader's API key, settings or cached chapters. Only the
 * resulting image URLs travel back to the app.
 */
const COMIX_HOSTS = ["comix.li", "comix.st", "comix.ws", "comix.to"];

const CLIENT_CHUNK_RE = /\/assets\/build\/[^"'\s]+\/dist\/apicore-[^"'\s]+\.js/;

const CHAPTER_ID_RE = /\/(\d+)(?:-chapter-\d+|\/chapter\/)/;

const SANDBOX_TIMEOUT_MS = 60_000;

export function isComixUrl(url: string): boolean {
  return hostMatches(url, COMIX_HOSTS);
}

export function comixChapterId(url: string): string | null {
  return CHAPTER_ID_RE.exec(url)?.[1] ?? null;
}

/**
 * Performs a request the sandbox asked for. Site requests go through the app
 * proxy, the way the reader fetches every other asset.
 */
async function performSandboxRequest(
  request: { method?: string; url?: string; headers?: Record<string, string>; body?: string | null },
  siteOrigin: string,
): Promise<{ status?: number; statusText?: string; headers?: Record<string, string>; headersText?: string; body?: string; error?: string }> {
  const raw = request.url ?? "";
  const siteUrl = raw.startsWith("/") ? `${siteOrigin}${raw}` : raw;
  const target = siteUrl.startsWith(siteOrigin) ? proxyFetchUrl(siteUrl, `${siteOrigin}/`) : siteUrl;
  try {
    const res = await fetch(target, {
      method: request.method || "GET",
      headers: request.headers ?? {},
      body: request.body ?? undefined,
    });
    const body = await res.text();
    const headers: Record<string, string> = {};
    res.headers.forEach((value, key) => {
      headers[key] = value;
    });
    const headersText = Object.entries(headers)
      .map(([key, value]) => `${key}: ${value}`)
      .join("\r\n");
    return { status: res.status, statusText: res.statusText, headers, headersText, body };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/** Executes the client script in a sandboxed iframe and returns its page URLs. */
function runClientScriptInSandbox(
  payload: Omit<SandboxPayload, "token">,
  signal?: AbortSignal,
): Promise<string[]> {
  return new Promise((resolve, reject) => {
    if (typeof document === "undefined") {
      reject(new Error("The Comix client script needs a browser to run."));
      return;
    }
    const token = crypto.randomUUID();
    const iframe = document.createElement("iframe");
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.setAttribute("aria-hidden", "true");
    iframe.style.display = "none";

    const cleanup = (): void => {
      clearTimeout(timer);
      iframe.remove();
      window.removeEventListener("message", onMessage);
      signal?.removeEventListener("abort", onAbort);
    };
    const onMessage = (event: MessageEvent): void => {
      const data = event.data as
        | {
            token?: string;
            type?: string;
            id?: string;
            method?: string;
            url?: string;
            headers?: Record<string, string>;
            body?: string | null;
            images?: string[];
            error?: string;
          }
        | null;
      if (!data || data.token !== token) return;

      if (data.type === "request") {
        const source = event.source as Window | null;
        void performSandboxRequest(data, payload.siteOrigin).then((result) => {
          source?.postMessage({ token, type: "response", id: data.id, ...result }, "*");
        });
        return;
      }

      cleanup();
      if (data.error) reject(new Error(data.error));
      else resolve(data.images ?? []);
    };
    const onAbort = (): void => {
      cleanup();
      reject(new DOMException("Aborted", "AbortError"));
    };

    window.addEventListener("message", onMessage);
    signal?.addEventListener("abort", onAbort);
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("comix.li's client script did not answer in time."));
    }, SANDBOX_TIMEOUT_MS);

    iframe.srcdoc = buildSandboxHtml({ ...payload, token });
    document.body.appendChild(iframe);
  });
}

/**
 * Resolves the page images of a Comix chapter by running the site's own client
 * script, which signs the API request and decrypts the response.
 */
export async function fetchComixChapter(
  html: string,
  pageUrl: string,
  signal?: AbortSignal,
): Promise<SiteChapter> {
  const { origin, hostname } = new URL(pageUrl);

  const cfg = /<meta\s+name="cfg"\s+content="([^"]*)"/i.exec(html)?.[1];
  if (!cfg) {
    throw new Error(
      "comix.li did not return its client configuration, so the chapter cannot be unlocked.",
    );
  }

  const chunkPath = CLIENT_CHUNK_RE.exec(html)?.[0];
  if (!chunkPath) {
    throw new Error("comix.li's client script could not be located in the page HTML.");
  }

  const chapterId = comixChapterId(pageUrl);
  if (!chapterId) {
    throw new Error("This Comix URL does not point at a single chapter.");
  }

  const chunks = await prepareChunks(`${origin}${chunkPath}`, hostname, signal);
  const images = await runClientScriptInSandbox(
    {
      sources: chunks.sources,
      rootIndex: chunks.rootIndex,
      cfg,
      siteOrigin: origin,
      chapterId,
    },
    signal,
  );

  if (images.length === 0) {
    throw new Error("comix.li returned no readable pages for this chapter.");
  }
  return { images };
}

export const comixPlugin: SitePlugin = {
  id: "comix",
  title: "comix.li",
  complete: true,

  kind() {
    return "manga";
  },

  matches(context: SiteContext): boolean {
    return isComixUrl(context.url);
  },

  async resolve(context: SiteContext): Promise<SiteChapter | null> {
    return fetchComixChapter(context.html, context.url, context.signal);
  },

  explain(context: SiteContext): string {
    const host = new URL(context.url).hostname;
    return `${host} returned no readable pages for this chapter. Its client script may have changed — retry the chapter, or use another source.`;
  },
};
