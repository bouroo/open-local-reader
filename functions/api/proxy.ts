import { proxyLimits, type RuntimeEnv } from "./config";
import { createTimeoutSignal } from "./http";

const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
  "access-control-allow-headers": "content-type, x-referer",
};

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

function limitStream(body: ReadableStream<Uint8Array>, maxBytes: number): ReadableStream<Uint8Array> {
  let received = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        received += chunk.byteLength;
        if (received > maxBytes) {
          controller.error(new Error("Upstream body too large"));
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
}

function jsonError(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { ...CORS, "content-type": "application/json" },
  });
}

function isPrivateIpv4(host: string): boolean {
  const parts = host.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

// Expands an IPv6 literal into 8 16-bit groups; returns null if it is not a
// well-formed IPv6 address. Handles "::" compression and a trailing dotted quad.
function expandIpv6(raw: string): number[] | null {
  let text = raw;
  const lastColon = text.lastIndexOf(":");
  const tail = text.slice(lastColon + 1);
  if (tail.includes(".")) {
    const quads = tail.split(".").map((p) => Number(p));
    if (quads.length !== 4 || quads.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const hi = ((quads[0] << 8) | quads[1]).toString(16);
    const lo = ((quads[2] << 8) | quads[3]).toString(16);
    text = `${text.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - rest.length;
  const groups = halves.length === 2 ? [...head, ...Array(missing).fill("0"), ...rest] : head;
  if (groups.length !== 8) return null;
  const out: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
    out.push(parseInt(g, 16));
  }
  return out;
}

function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return true;
  }
  if (host.includes(":")) {
    const g = expandIpv6(host);
    if (!g) return true;
    // IPv4-mapped (::ffff:0:0/96) and IPv4-compatible (::/96) forms embed an IPv4
    // address; reject if that address is private, or always if it is mapped.
    const embeddedV4 = [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff].join(".");
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && (g[5] === 0xffff || g[5] === 0)) {
      return g[5] === 0xffff || isPrivateIpv4(embeddedV4) || embeddedV4 === "0.0.0.0" || embeddedV4 === "0.0.0.1";
    }
    // NAT64 well-known prefix (64:ff9b::/96) also embeds an IPv4 address.
    if (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
      return isPrivateIpv4(embeddedV4);
    }
    return (
      (g[0] & 0xffc0) === 0xfe80 || // link-local fe80::/10
      (g[0] & 0xffc0) === 0xfec0 || // site-local fec0::/10
      (g[0] & 0xfe00) === 0xfc00 || // unique local fc00::/7
      (g[0] & 0xff00) === 0xff00 || // multicast ff00::/8
      (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 && g[6] === 0 && (g[7] === 0 || g[7] === 1)) // ::  ::1
    );
  }
  return isPrivateIpv4(host);
}

export function validateUrl(raw: string): { url: URL } | { error: string; status: number } {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { error: "Invalid url", status: 400 };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { error: "Invalid url", status: 400 };
  }
  if (isBlockedHost(parsed.hostname)) {
    return { error: "Host not allowed", status: 403 };
  }
  return { url: parsed };
}

export const onRequestOptions: PagesFunction = () => new Response(null, { status: 204, headers: CORS });
export const onRequestHead: PagesFunction = () => jsonError(405, "Method not allowed");

function refererOrigin(referer: string): string {
  try {
    return new URL(referer).origin;
  } catch {
    return "";
  }
}

export const onRequestGet: PagesFunction<RuntimeEnv> = async ({ request, env }) => {
  const incoming = new URL(request.url);
  const target = incoming.searchParams.get("url");
  if (!target) return jsonError(400, "Invalid url");
  const first = validateUrl(target);
  if ("error" in first) return jsonError(first.status, first.error);

  const limits = proxyLimits(env);
  const referer = incoming.searchParams.get("referer") || first.url.origin;

  // The URL of the last hop that was actually fetched, so a retry can start
  // there instead of replaying the whole redirect chain.
  let lastUrl = first.url;

  const fetchUpstream = async (sendReferer: boolean, startUrl: URL = first.url): Promise<Response> => {
    let current = startUrl;
    let upstream: Response | null = null;

    for (let hop = 0; hop <= limits.maxRedirects; hop++) {
      const timer = createTimeoutSignal(limits.timeoutMs);
      try {
        upstream = await fetch(current.toString(), {
          redirect: "manual",
          signal: timer.signal,
          headers: {
            "user-agent": USER_AGENT,
            ...(sendReferer ? { referer } : {}),
            accept: "*/*",
          },
        });
        lastUrl = current;
      } catch (err) {
        const isTimeout = err instanceof DOMException && err.name === "AbortError";
        return jsonError(isTimeout ? 504 : 502, isTimeout ? "Upstream request timed out" : "Upstream fetch failed");
      } finally {
        timer.cancel();
      }
      if (upstream.status >= 520 && upstream.status <= 530) {
        return jsonError(502, "Upstream fetch failed");
      }
      if (upstream.status < 300 || upstream.status >= 400) break;
      const location = upstream.headers.get("location");
      if (!location || hop === limits.maxRedirects) return jsonError(502, "Too many redirects");
      const next = validateUrl(new URL(location, current).toString());
      if ("error" in next) return jsonError(next.status, next.error);
      current = next.url;
      upstream = null;
    }

    if (!upstream) return jsonError(502, "Upstream fetch failed");

    const length = Number(upstream.headers.get("content-length") ?? "0");
    if (length > limits.maxBytes) return jsonError(413, "Upstream body too large");

    const contentType = upstream.headers.get("content-type") ?? "application/octet-stream";
    if (upstream.status < 200 || upstream.status >= 300) {
      const body = await upstream.text();
      return new Response(body.slice(0, 256 * 1024), {
        status: upstream.status,
        headers: { ...CORS, "content-type": contentType },
      });
    }

    const safeBody = upstream.body ? limitStream(upstream.body, limits.maxBytes) : null;
    // Some APIs (e.g. comix.li) mark encrypted payloads with x-enc; the reader
    // needs that header to pick the matching decryption routine.
    const enc = upstream.headers.get("x-enc");
    // Chapter HTML and API JSON change when a site updates its layout or a
    // chapter's page list; never let the browser reuse a stale copy across a
    // reload. Binary assets (images) are immutable enough to cache.
    const isStaleable = /text\/html|application\/xhtml|application\/json|\+json/i.test(contentType);
    return new Response(safeBody, {
      status: upstream.status,
      headers: {
        ...CORS,
        "content-type": contentType,
        ...(enc ? { "x-enc": enc } : {}),
        "cache-control": isStaleable ? "no-store" : "public, max-age=86400",
      },
    });
  };

  const response = await fetchUpstream(true);
  // Some image CDNs reject any request that carries a Referer header, so a
  // blocked cross-origin upstream gets one retry without it — starting at the
  // URL that was rejected instead of replaying the whole redirect chain.
  if (response.status === 403 && refererOrigin(referer) !== lastUrl.origin) {
    return fetchUpstream(false, lastUrl);
  }
  return response;
};
