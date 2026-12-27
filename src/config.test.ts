import { describe, expect, test } from "bun:test";
import {
  DEFAULT_BASE_URL,
  DEFAULT_CHAT_TIMEOUT_MS,
  DEFAULT_MODELS_TIMEOUT_MS,
  resolveAppConfig,
} from "./config";

describe("resolveAppConfig", () => {
  test("falls back to the shipped defaults", () => {
    expect(resolveAppConfig({})).toEqual({
      defaultBaseUrl: DEFAULT_BASE_URL,
      defaultTextModel: "",
      defaultVisionModel: "",
      chatTimeoutMs: DEFAULT_CHAT_TIMEOUT_MS,
      modelsTimeoutMs: DEFAULT_MODELS_TIMEOUT_MS,
    });
  });

  test("reads the LLM configuration from the environment", () => {
    expect(
      resolveAppConfig({
        VITE_DEFAULT_BASE_URL: " http://localhost:11434/v1 ",
        VITE_DEFAULT_TEXT_MODEL: " qwen3:8b ",
        VITE_DEFAULT_VISION_MODEL: "qwen2.5vl:7b",
        VITE_CHAT_TIMEOUT_MS: "300000",
        VITE_MODELS_TIMEOUT_MS: "5000",
      }),
    ).toEqual({
      defaultBaseUrl: "http://localhost:11434/v1",
      defaultTextModel: "qwen3:8b",
      defaultVisionModel: "qwen2.5vl:7b",
      chatTimeoutMs: 300_000,
      modelsTimeoutMs: 5_000,
    });
  });

  test("ignores invalid timeouts", () => {
    expect(resolveAppConfig({ VITE_CHAT_TIMEOUT_MS: "soon" }).chatTimeoutMs).toBe(
      DEFAULT_CHAT_TIMEOUT_MS,
    );
    expect(resolveAppConfig({ VITE_CHAT_TIMEOUT_MS: "-1" }).chatTimeoutMs).toBe(
      DEFAULT_CHAT_TIMEOUT_MS,
    );
    expect(resolveAppConfig({ VITE_MODELS_TIMEOUT_MS: "0" }).modelsTimeoutMs).toBe(
      DEFAULT_MODELS_TIMEOUT_MS,
    );
  });

  test("an empty base url keeps the default", () => {
    expect(resolveAppConfig({ VITE_DEFAULT_BASE_URL: "  " }).defaultBaseUrl).toBe(
      DEFAULT_BASE_URL,
    );
  });
});
