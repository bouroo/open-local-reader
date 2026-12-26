import { describe, expect, test } from "bun:test";
import { onRequestGet, onRequestOptions, onRequestPost } from "./llm";

const base = "https://example.test/api/llm";

describe("llm relay", () => {
  test("OPTIONS returns 204 with CORS", async () => {
    const res = await onRequestOptions({} as unknown as Parameters<typeof onRequestOptions>[0]);
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });

  test("missing target header is 400", async () => {
    const request = new Request(base, { method: "POST", body: "{}" });
    const res = await onRequestPost({ request } as unknown as Parameters<typeof onRequestPost>[0]);
    expect(res.status).toBe(400);
  });

  test("blocks private target hosts", async () => {
    for (const target of [
      "http://127.0.0.1:1234/v1/models",
      "http://169.254.169.254/latest/meta-data",
      "http://[::ffff:127.0.0.1]/",
    ]) {
      const request = new Request(base, {
        method: "GET",
        headers: { "x-llm-target": target },
      });
      const res = await onRequestGet({ request } as unknown as Parameters<typeof onRequestGet>[0]);
      expect(res.status).toBe(403);
    }
  });

  test("rejects non-http target", async () => {
    const request = new Request(base, {
      method: "GET",
      headers: { "x-llm-target": "file:///etc/passwd" },
    });
    const res = await onRequestGet({ request } as unknown as Parameters<typeof onRequestGet>[0]);
    expect(res.status).toBe(400);
  });

  test("rejects oversized request body", async () => {
    const huge = new Uint8Array(25 * 1024 * 1024 + 1);
    const request = new Request(base, {
      method: "POST",
      headers: { "x-llm-target": "https://example.invalid/v1/chat/completions" },
      body: huge,
    });
    const res = await onRequestPost({ request } as unknown as Parameters<typeof onRequestPost>[0]);
    expect(res.status).toBe(413);
  });
});
