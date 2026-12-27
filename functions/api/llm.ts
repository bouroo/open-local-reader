import { validateUrl } from "./proxy";
import { llmLimits, type RuntimeEnv } from "./config";
import { createTimeoutSignal } from "./http";

const ALLOWED_HEADERS = ["authorization", "content-type", "accept"];

// Same-origin only: clients run on the same deployment origin and browsers
// attach `sec-fetch-site`. Requests from other sites are rejected so this
// endpoint cannot be used as a public egress relay.
function isCrossSite(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  return site !== null && site !== "same-origin";
}

function jsonError(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export const onRequestOptions: PagesFunction = () => new Response(null, { status: 204 });

async function handle(request: Request, env?: RuntimeEnv): Promise<Response> {
  if (isCrossSite(request)) return jsonError(403, "Cross-site requests are not allowed");

  const limits = llmLimits(env);

  const target = request.headers.get("x-llm-target");
  if (!target) return jsonError(400, "Missing x-llm-target header");
  const first = validateUrl(target);
  if ("error" in first) return jsonError(first.status, first.error);

  const method = request.method;
  const body = method === "GET" || method === "HEAD" ? undefined : await request.arrayBuffer();
  if (body && body.byteLength > limits.maxRequestBytes) return jsonError(413, "Request body too large");

  const forwarded = new Headers();
  for (const name of ALLOWED_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) forwarded.set(name, value);
  }

  let current = first.url;
  let upstream: Response | null = null;

  for (let hop = 0; hop <= limits.maxRedirects; hop++) {
    const timer = createTimeoutSignal(limits.timeoutMs);
    try {
      upstream = await fetch(current.toString(), {
        method,
        headers: forwarded,
        body,
        redirect: "manual",
        signal: timer.signal,
      });
    } catch (err) {
      const isTimeout = err instanceof DOMException && err.name === "AbortError";
      return jsonError(
        isTimeout ? 504 : 502,
        isTimeout
          ? `Request to ${current.origin} timed out`
          : `Could not reach ${current.origin} — check the URL and whether the endpoint is reachable`,
      );
    } finally {
      timer.cancel();
    }
    if (upstream.status >= 520 && upstream.status <= 530) {
      return jsonError(
        502,
        `Could not reach ${current.origin} — check the URL and whether the endpoint is reachable`,
      );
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

  return new Response(upstream.body, {
    status: upstream.status,
    headers: { "content-type": upstream.headers.get("content-type") ?? "application/json" },
  });
}

export const onRequestGet: PagesFunction<RuntimeEnv> = ({ request, env }) => handle(request, env);
export const onRequestPost: PagesFunction<RuntimeEnv> = ({ request, env }) => handle(request, env);
