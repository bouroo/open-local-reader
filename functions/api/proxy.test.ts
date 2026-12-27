import { describe, expect, test } from "bun:test";
import { onRequestGet, onRequestHead } from "./proxy";

async function statusFor(url: string): Promise<number> {
  const request = new Request(`https://example.test/api/proxy?url=${encodeURIComponent(url)}`);
  const ctx = { request } as unknown as Parameters<typeof onRequestGet>[0];
  const res = await onRequestGet(ctx);
  return res.status;
}

describe("proxy SSRF guard", () => {
  const blocked = [
    "http://127.0.0.1/",
    "http://localhost/",
    "http://10.0.0.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://172.16.0.1/",
    "http://192.168.1.1/",
    "http://100.64.0.1/",
    "http://198.18.0.1/",
    "http://0.0.0.0/",
    "http://[::1]/",
    "http://[::]/",
    "http://[fe80::1]/",
    "http://[fc00::1]/",
    "http://[fd12::1]/",
    "http://[ff02::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[::ffff:7f00:1]/",
    "http://[::ffff:169.254.169.254]/",
    "http://[::ffff:10.0.0.1]/",
    "http://[::ffff:7f00:2]/",
    "http://[::ffff:0:0]/",
    "http://[64:ff9b::7f00:1]/",
  ];

  for (const url of blocked) {
    test(`blocks ${url}`, async () => {
      expect(await statusFor(url)).toBe(403);
    });
  }

  test("rejects non-http protocols", async () => {
    expect(await statusFor("file:///etc/passwd")).toBe(400);
    expect(await statusFor("ftp://example.com/x")).toBe(400);
  });

  test("missing url is 400", async () => {
    const request = new Request("https://example.test/api/proxy");
    const res = await onRequestGet({ request } as unknown as Parameters<typeof onRequestGet>[0]);
    expect(res.status).toBe(400);
  });

  test("HEAD returns 405", async () => {
    const request = new Request("https://example.test/api/proxy?url=https://example.com/", { method: "HEAD" });
    const res = await onRequestHead({ request } as unknown as Parameters<typeof onRequestHead>[0]);
    expect(res.status).toBe(405);
  });

  test("rejects an upstream response over the configured limit", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(new Uint8Array(4096), {
        headers: { "content-length": "4096" },
      })) as unknown as typeof fetch;
    try {
      const request = new Request("https://example.test/api/proxy?url=https://example.com/");
      const res = await onRequestGet({
        request,
        env: { PROXY_MAX_BYTES: "1024" },
      } as unknown as Parameters<typeof onRequestGet>[0]);
      expect(res.status).toBe(413);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("proxy cache headers", () => {
  test("never caches chapter HTML across reloads", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response("<html><body>chapter</body></html>", {
        headers: { "content-type": "text/html; charset=utf-8" },
      })) as unknown as typeof fetch;
    try {
      const request = new Request("https://example.test/api/proxy?url=https://example.com/chapter-1");
      const res = await onRequestGet({ request } as unknown as Parameters<typeof onRequestGet>[0]);
      expect(res.headers.get("cache-control")).toBe("no-store");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("still caches immutable image bytes", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(new Uint8Array(16), {
        headers: { "content-type": "image/webp" },
      })) as unknown as typeof fetch;
    try {
      const request = new Request("https://example.test/api/proxy?url=https://example.com/00.webp");
      const res = await onRequestGet({ request } as unknown as Parameters<typeof onRequestGet>[0]);
      expect(res.headers.get("cache-control")).toBe("public, max-age=86400");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
