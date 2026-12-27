import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { loadProxyImage, resetImageUpgradeState } from "./mangaLoad";

const DIMS: Record<number, { width: number; height: number }> = {
  1: { width: 220, height: 312 },
  13: { width: 1353, height: 1920 },
};

class FakeImage {
  naturalWidth = 0;
  naturalHeight = 0;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private source = "";

  get src(): string {
    return this.source;
  }

  set src(value: string) {
    this.source = value;
    if (!value) return;
    const size = Number(value.split("/").pop());
    const dims = DIMS[size];
    if (!dims) return;
    queueMicrotask(() => {
      if (!this.onload) return;
      this.naturalWidth = dims.width;
      this.naturalHeight = dims.height;
      this.onload();
    });
  }
}

let originalFetch: typeof fetch;
let originalImage: typeof Image;
let originalCreateObjectURL: typeof URL.createObjectURL;
let originalRevokeObjectURL: typeof URL.revokeObjectURL;

beforeEach(() => {
  resetImageUpgradeState();
  originalFetch = globalThis.fetch;
  originalImage = globalThis.Image;
  originalCreateObjectURL = URL.createObjectURL;
  originalRevokeObjectURL = URL.revokeObjectURL;
  globalThis.Image = FakeImage as unknown as typeof Image;
  URL.createObjectURL = ((blob: Blob) => `blob:mock/${blob.size}`) as typeof URL.createObjectURL;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.Image = originalImage;
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
  resetImageUpgradeState();
});

function installFetch(responseFor: (targetUrl: string) => Response): string[] {
  const requested: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const parsed = new URL(raw, "http://localhost");
    const target = parsed.searchParams.get("url") ?? raw;
    requested.push(target);
    return responseFor(target);
  }) as unknown as typeof fetch;
  return requested;
}

describe("loadProxyImage thumbnail upgrade", () => {
  test("replaces a thumbnail with a verified larger original and reuses the rule", async () => {
    const revoked: string[] = [];
    URL.revokeObjectURL = ((url: string) => {
      revoked.push(url);
    }) as typeof URL.revokeObjectURL;
    const requested = installFetch((targetUrl) => {
      const isCandidate = !targetUrl.includes("/thumbs/");
      return new Response(isCandidate ? "full-body-123" : "t", {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    });
    const first = await loadProxyImage(
      "https://cdn.example/thumbs/page1.jpg",
      "https://site.example/chapter/1",
    );
    expect({ width: first.width, height: first.height }).toEqual({ width: 1353, height: 1920 });
    expect(requested).toEqual([
      "https://cdn.example/thumbs/page1.jpg",
      "https://cdn.example/page1.jpg",
    ]);
    expect(revoked).toContain("blob:mock/1");
    expect(revoked).not.toContain("blob:mock/13");

    const second = await loadProxyImage(
      "https://cdn.example/thumbs/page2.jpg",
      "https://site.example/chapter/1",
    );
    expect({ width: second.width, height: second.height }).toEqual({ width: 1353, height: 1920 });
    expect(requested.slice(2)).toEqual([
      "https://cdn.example/thumbs/page2.jpg",
      "https://cdn.example/page2.jpg",
    ]);
  });

  test("stops probing an origin after candidates fail", async () => {
    const requested = installFetch((targetUrl) => {
      if (!targetUrl.includes("/thumbs/")) return new Response("", { status: 404 });
      return new Response("t", { status: 200, headers: { "content-type": "image/jpeg" } });
    });
    await loadProxyImage("https://noup.example/thumbs/page1.jpg", "https://site.example/ch/1");
    expect(requested).toEqual([
      "https://noup.example/thumbs/page1.jpg",
      "https://noup.example/page1.jpg",
    ]);
    const second = await loadProxyImage(
      "https://noup.example/thumbs/page2.jpg",
      "https://site.example/ch/1",
    );
    expect({ width: second.width, height: second.height }).toEqual({ width: 220, height: 312 });
    expect(requested.slice(2)).toEqual(["https://noup.example/thumbs/page2.jpg"]);
  });

  test("does not probe when the primary image is already full-size", async () => {
    const requested = installFetch(() => new Response("t", { status: 200 }));
    URL.createObjectURL = (() => "blob:mock/13") as typeof URL.createObjectURL;
    await loadProxyImage("https://normal.example/thumbs/page1.jpg", "https://site.example/ch/1");
    expect(requested).toEqual(["https://normal.example/thumbs/page1.jpg"]);
  });
});
