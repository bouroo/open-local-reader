import { describe, expect, test } from "bun:test";
import { LLM_DEFAULTS, PROXY_DEFAULTS, llmLimits, proxyLimits, readIntEnv } from "./config";

describe("readIntEnv", () => {
  const bounds = { min: 1, max: 10 };

  test("uses the fallback when the value is missing", () => {
    expect(readIntEnv(undefined, "PROXY_TIMEOUT_MS", 5, bounds)).toBe(5);
    expect(readIntEnv({}, "PROXY_TIMEOUT_MS", 5, bounds)).toBe(5);
  });

  test("parses integer strings", () => {
    expect(readIntEnv({ PROXY_TIMEOUT_MS: "7" }, "PROXY_TIMEOUT_MS", 5, bounds)).toBe(7);
    expect(readIntEnv({ PROXY_TIMEOUT_MS: " 7 " }, "PROXY_TIMEOUT_MS", 5, bounds)).toBe(7);
  });

  test("falls back on unparsable values", () => {
    expect(readIntEnv({ PROXY_TIMEOUT_MS: "abc" }, "PROXY_TIMEOUT_MS", 5, bounds)).toBe(5);
    expect(readIntEnv({ PROXY_TIMEOUT_MS: "" }, "PROXY_TIMEOUT_MS", 5, bounds)).toBe(5);
    expect(readIntEnv({ PROXY_TIMEOUT_MS: "Infinity" }, "PROXY_TIMEOUT_MS", 5, bounds)).toBe(5);
  });

  test("falls back on values outside the allowed range", () => {
    expect(readIntEnv({ PROXY_TIMEOUT_MS: "0" }, "PROXY_TIMEOUT_MS", 5, bounds)).toBe(5);
    expect(readIntEnv({ PROXY_TIMEOUT_MS: "11" }, "PROXY_TIMEOUT_MS", 5, bounds)).toBe(5);
  });
});

describe("limits", () => {
  test("proxy falls back to the shipped defaults", () => {
    expect(proxyLimits(undefined)).toEqual(PROXY_DEFAULTS);
    expect(proxyLimits({})).toEqual(PROXY_DEFAULTS);
  });

  test("proxy reads its overrides", () => {
    expect(
      proxyLimits({
        PROXY_TIMEOUT_MS: "5000",
        PROXY_MAX_BYTES: "1048576",
        PROXY_MAX_REDIRECTS: "1",
      }),
    ).toEqual({ timeoutMs: 5000, maxBytes: 1_048_576, maxRedirects: 1 });
  });

  test("llm falls back to the shipped defaults", () => {
    expect(llmLimits(undefined)).toEqual(LLM_DEFAULTS);
    expect(llmLimits({})).toEqual(LLM_DEFAULTS);
  });

  test("llm reads its overrides", () => {
    expect(
      llmLimits({
        LLM_TIMEOUT_MS: "30000",
        LLM_MAX_REQUEST_BYTES: "2048",
        LLM_MAX_REDIRECTS: "0",
      }),
    ).toEqual({ timeoutMs: 30_000, maxRequestBytes: 2048, maxRedirects: 0 });
  });

  test("an invalid override keeps the default", () => {
    expect(proxyLimits({ PROXY_TIMEOUT_MS: "soon" })).toEqual(PROXY_DEFAULTS);
    expect(llmLimits({ LLM_TIMEOUT_MS: "-1" })).toEqual(LLM_DEFAULTS);
  });
});
