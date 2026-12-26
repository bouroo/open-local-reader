import { validateUrl } from "./proxy";

const MAX_REQUEST_BYTES = 25 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const ALLOWED_HEADERS = ["authorization", "content-type", "accept"];
const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, accept, x-llm-target",
};

function jsonError(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { ...CORS, "content-type": "application/json" },
  });
}

export const onRequestOptions: PagesFunction = () => new Response(null, { status: 204, headers: CORS });

async function handle(request: Request): Promise<Response> {
  const target = request.headers.get("x-llm-target");
  if (!target) return jsonError(400, "Missing x-llm-target header");
  const first = validateUrl(target);
  if ("error" in first) return jsonError(first.status, first.error);

  const method = request.method;
  const body = method === "GET" || method === "HEAD" ? undefined : await request.arrayBuffer();
  if (body && body.byteLength > MAX_REQUEST_BYTES) return jsonError(413, "Request body too large");

  const forwarded = new Headers();
  for (const name of ALLOWED_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) forwarded.set(name, value);
  }

  let current = first.url;
  let upstream: Response | null = null;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    try {
      upstream = await fetch(current.toString(), { method, headers: forwarded, body, redirect: "manual" });
    } catch {
      return jsonError(
        502,
        `Could not reach ${current.origin} — check the URL and whether the endpoint is reachable`,
      );
    }
    if (upstream.status >= 520 && upstream.status <= 530) {
      return jsonError(
        502,
        `Could not reach ${current.origin} — check the URL and whether the endpoint is reachable`,
      );
    }
    if (upstream.status < 300 || upstream.status >= 400) break;
    const location = upstream.headers.get("location");
    if (!location || hop === MAX_REDIRECTS) return jsonError(502, "Too many redirects");
    const next = validateUrl(new URL(location, current).toString());
    if ("error" in next) return jsonError(next.status, next.error);
    current = next.url;
    upstream = null;
  }

  if (!upstream) return jsonError(502, "Upstream fetch failed");

  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      ...CORS,
      "content-type": upstream.headers.get("content-type") ?? "application/json",
    },
  });
}

export const onRequestGet: PagesFunction = ({ request }) => handle(request);
export const onRequestPost: PagesFunction = ({ request }) => handle(request);
