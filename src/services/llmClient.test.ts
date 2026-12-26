import { afterEach, describe, expect, test } from "bun:test";
import type { Profile } from "@/types";
import { chatJson, errorFromResponse, extractJsonPayload, isFatalLlmError } from "./llmClient";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

const baseProfile: Profile = {
  id: "p1",
  name: "Test",
  baseUrl: "https://api.example.com/v1",
  apiKey: "sk-test",
  textModel: "deepseek-chat",
  visionModel: "gpt-4o",
};

describe("extractJsonPayload", () => {
  test("strips <think> blocks and markdown fences", () => {
    const raw = `<think>let me inspect the bubbles</think>\n\`\`\`json\n{"bubbles":[]}\n\`\`\``;
    expect(extractJsonPayload(raw)).toBe('{"bubbles":[]}');
  });

  test("extracts JSON object from surrounding commentary", () => {
    const raw = 'Here is the result:\n{"bubbles":[{"text":"hi"}]}\nHope that helps!';
    expect(extractJsonPayload(raw)).toBe('{"bubbles":[{"text":"hi"}]}');
  });
});

describe("errorFromResponse", () => {
  test("parses FastAPI detail array and falls back to HTTP status when statusText is empty", async () => {
    const res = new Response(JSON.stringify({ detail: [{ msg: "field required" }] }), { status: 422 });
    const err = await errorFromResponse(res, "vision");
    expect(err.status).toBe(422);
    expect(err.message).toBe("field required");

    const empty = new Response("", { status: 500 });
    const err2 = await errorFromResponse(empty, "vision");
    expect(err2.message).toBe("HTTP 500");
  });

  test("tags vision_unsupported errors with helpful guidance", async () => {
    const res = new Response(JSON.stringify({ error: { message: "Model does not support image inputs" } }), {
      status: 400,
    });
    const err = await errorFromResponse(res, "vision");
    expect(err.code).toBe("vision_unsupported");
    expect(isFatalLlmError(err)).toBe(true);
  });

  test("tags 413 payload_too_large with resize hint", async () => {
    const res = new Response("Request Entity Too Large", { status: 413 });
    const err = await errorFromResponse(res, "vision");
    expect(err.code).toBe("payload_too_large");
    expect(err.message).toContain("Vision max image size");
  });
});

describe("chatJson", () => {
  test("refuses to fall back to textModel when visionModel is empty", async () => {
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return new Response("{}");
    }) as unknown as typeof fetch;

    const p: Profile = { ...baseProfile, visionModel: "" };
    await expect(chatJson(p, [{ role: "user", content: "hi" }])).rejects.toMatchObject({
      code: "missing_model",
    });
    expect(called).toBe(false);
  });

  test("retries without response_format when provider rejects json_object with 422", async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = String(init?.body ?? "");
      calls.push(body);
      if (calls.length === 1) {
        return new Response(
          JSON.stringify({ error: { message: "Unsupported parameter: response_format json_object" } }),
          { status: 422 },
        );
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Sure!\n{"bubbles":[]}' } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const res = await chatJson<{ bubbles: unknown[] }>(baseProfile, [{ role: "user", content: "ocr" }]);
    expect(res).toEqual({ bubbles: [] });
    expect(calls.length).toBe(2);
    expect(JSON.parse(calls[0]).response_format).toEqual({ type: "json_object" });
    expect(JSON.parse(calls[1]).response_format).toBeUndefined();
    expect(JSON.parse(calls[1]).model).toBe("gpt-4o");
  });

  test("does not retry when provider reports model lacks vision support", async () => {
    let count = 0;
    globalThis.fetch = (async () => {
      count++;
      return new Response(
        JSON.stringify({ error: { message: "This model is text-only and does not support images" } }),
        { status: 400 },
      );
    }) as unknown as typeof fetch;

    await expect(chatJson(baseProfile, [{ role: "user", content: "ocr" }])).rejects.toMatchObject({
      code: "vision_unsupported",
    });
    expect(count).toBe(1);
  });
});
