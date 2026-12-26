import { describe, expect, test } from "bun:test";
import {
  describeModelCapability,
  formatContextLength,
  inferVisionHeuristic,
  parseModelInfo,
} from "./modelCapabilities";

describe("parseModelInfo", () => {
  test("reads OpenRouter-style architecture input_modalities and context_length", () => {
    const info = parseModelInfo({
      id: "vendor/custom-model",
      context_length: 131072,
      architecture: { input_modalities: ["text", "image"] },
      supported_parameters: ["temperature", "response_format"],
    });
    expect(info).toEqual({
      id: "vendor/custom-model",
      supportsVision: true,
      visionSource: "api",
      contextLength: 131072,
      supportsJson: true,
      ownedBy: undefined,
    });
  });

  test("marks llm type as non-vision from API metadata", () => {
    const info = parseModelInfo({ id: "local/my-model", type: "llm" });
    expect(info?.supportsVision).toBe(false);
    expect(info?.visionSource).toBe("api");
  });

  test("falls back to conservative heuristic when metadata omits vision", () => {
    const vl = parseModelInfo({ id: "qwen2.5-vl-7b-instruct" });
    expect(vl?.supportsVision).toBe(true);
    expect(vl?.visionSource).toBe("heuristic");

    const text = parseModelInfo({ id: "deepseek-chat" });
    expect(text?.supportsVision).toBe(false);
    expect(text?.visionSource).toBe("heuristic");

    const unknown = parseModelInfo({ id: "my-custom-finetune" });
    expect(unknown?.supportsVision).toBeUndefined();
    expect(unknown?.visionSource).toBeUndefined();
  });
});

describe("inferVisionHeuristic & formatContextLength", () => {
  test("formats context lengths concisely", () => {
    expect(formatContextLength(128000)).toBe("128K ctx");
    expect(formatContextLength(1000000)).toBe("1M ctx");
    expect(formatContextLength(undefined)).toBeNull();
  });

  test("distinguishes known vision vs text-only families", () => {
    expect(inferVisionHeuristic("gpt-4o-mini")).toBe(true);
    expect(inferVisionHeuristic("gemini-2.5-flash")).toBe(true);
    expect(inferVisionHeuristic("text-embedding-3-small")).toBe(false);
  });
});

describe("describeModelCapability", () => {
  test("warns when vision model is unset and notes no fallback", () => {
    const summary = describeModelCapability("", [], "vision");
    expect(summary.status).toBe("unset");
    expect(summary.note.toLowerCase()).toContain("not fall back");
  });

  test("warns when text-only model is chosen for vision", () => {
    const summary = describeModelCapability("deepseek-chat", [], "vision");
    expect(summary.status).toBe("text-only");
    expect(summary.badge).toBe("Likely text-only");
  });

  test("reports API metadata accurately", () => {
    const summary = describeModelCapability(
      "custom/vlm-1",
      [{ id: "custom/vlm-1", supportsVision: true, visionSource: "api", contextLength: 64000, supportsJson: false }],
      "vision",
    );
    expect(summary.status).toBe("vision");
    expect(summary.source).toBe("api");
    expect(summary.contextLabel).toBe("64K ctx");
    expect(summary.jsonLabel).toBe("No JSON mode (auto-fallback)");
  });
});
