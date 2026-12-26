import type { ModelInfo } from "@/types";

interface RawModelRecord {
  id?: unknown;
  owned_by?: unknown;
  context_length?: unknown;
  max_input_tokens?: unknown;
  vision?: unknown;
  type?: unknown;
  modalities?: unknown;
  input_modalities?: unknown;
  supported_parameters?: unknown;
  architecture?: {
    modality?: unknown;
    input_modalities?: unknown;
  };
  capabilities?: {
    vision?: unknown;
    image?: unknown;
    image_input?: unknown;
    structured_outputs?: unknown;
    json?: unknown;
  };
}

// Conservative regexes for models when the provider's /models endpoint omits
// capability metadata. These are always labeled as "heuristic" so users know
// to verify with their provider.
const KNOWN_VISION_RE =
  /(gpt-4o|gpt-4\.1|gpt-4\.5|gpt-4-turbo|gpt-4-vision|gpt-5|o1(?!-mini)|o3|o4-mini|claude-3|claude-4|claude-sonnet|claude-opus|claude-haiku|gemini-|gemma-3|gemma-4|qwen[\d.]*-vl|qwen2\.5-vl|qwen3-vl|qvq|llava|pixtral|mistral-small-3|internvl|minicpm-v|minicpm-o|phi-3\.5-vision|phi-4-multimodal|molmo|llama-3\.2-.*vision|llama-4|vision|vl(?:-|$|\d)|multimodal|omni)/i;

const KNOWN_NON_VISION_RE =
  /(embedding|embed-|bge-|e5-|rerank|whisper|tts-|dall-e|imagen|flux|stable-diffusion|moderation|coder|deepseek-r1(?!.*vl)|deepseek-v3|deepseek-chat|qwen[\d.]*-(?:\d+b-)?instruct(?!.*vl)|llama-3\.[01]|mixtral|gemma-2|text-davinci|gpt-3\.5)/i;

function stringArrayIncludesImage(value: unknown): boolean | undefined {
  if (!Array.isArray(value)) return undefined;
  const lowered = value.filter((v): v is string => typeof v === "string").map((v) => v.toLowerCase());
  if (lowered.length === 0) return undefined;
  return lowered.some((m) => m.includes("image") || m.includes("vision") || m.includes("multimodal"));
}

function parseVisionFromApi(raw: RawModelRecord): boolean | undefined {
  if (typeof raw.vision === "boolean") return raw.vision;
  if (raw.capabilities) {
    if (typeof raw.capabilities.vision === "boolean") return raw.capabilities.vision;
    if (typeof raw.capabilities.image_input === "boolean") return raw.capabilities.image_input;
    if (typeof raw.capabilities.image === "boolean") return raw.capabilities.image;
  }
  const archInput = stringArrayIncludesImage(raw.architecture?.input_modalities);
  if (archInput !== undefined) return archInput;
  const directInput = stringArrayIncludesImage(raw.input_modalities);
  if (directInput !== undefined) return directInput;
  const mods = stringArrayIncludesImage(raw.modalities);
  if (mods !== undefined) return mods;
  if (typeof raw.architecture?.modality === "string") {
    const inputSide = raw.architecture.modality.split("->")[0]?.toLowerCase() ?? "";
    if (inputSide) return inputSide.includes("image");
  }
  if (typeof raw.type === "string") {
    if (raw.type.toLowerCase() === "vlm") return true;
    if (raw.type.toLowerCase() === "llm") return false;
  }
  return undefined;
}

function parseJsonSupport(raw: RawModelRecord): boolean | undefined {
  if (raw.capabilities) {
    if (typeof raw.capabilities.structured_outputs === "boolean") return raw.capabilities.structured_outputs;
    if (typeof raw.capabilities.json === "boolean") return raw.capabilities.json;
  }
  if (Array.isArray(raw.supported_parameters)) {
    const params = raw.supported_parameters.filter((v): v is string => typeof v === "string");
    if (params.length > 0) {
      return params.includes("response_format") || params.includes("structured_outputs");
    }
  }
  return undefined;
}

export function inferVisionHeuristic(modelId: string): boolean | undefined {
  if (!modelId.trim()) return undefined;
  if (KNOWN_VISION_RE.test(modelId)) return true;
  if (KNOWN_NON_VISION_RE.test(modelId)) return false;
  return undefined;
}

export function parseModelInfo(raw: unknown): ModelInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as RawModelRecord;
  if (typeof rec.id !== "string" || !rec.id.trim()) return null;
  const id = rec.id.trim();
  const apiVision = parseVisionFromApi(rec);
  const heuristicVision = apiVision === undefined ? inferVisionHeuristic(id) : undefined;
  const supportsVision = apiVision ?? heuristicVision;
  const visionSource: ModelInfo["visionSource"] =
    apiVision !== undefined ? "api" : heuristicVision !== undefined ? "heuristic" : undefined;

  const ctx =
    typeof rec.context_length === "number" && rec.context_length > 0
      ? rec.context_length
      : typeof rec.max_input_tokens === "number" && rec.max_input_tokens > 0
        ? rec.max_input_tokens
        : undefined;

  return {
    id,
    supportsVision,
    visionSource,
    contextLength: ctx,
    supportsJson: parseJsonSupport(rec),
    ownedBy: typeof rec.owned_by === "string" ? rec.owned_by : undefined,
  };
}

export function formatContextLength(tokens?: number): string | null {
  if (!tokens || tokens <= 0) return null;
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}M ctx`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K ctx`;
  return `${tokens} ctx`;
}

export interface ModelCapabilitySummary {
  status: "unset" | "vision" | "text-only" | "unknown";
  source: "api" | "heuristic" | "none";
  badge: string;
  note: string;
  contextLabel: string | null;
  jsonLabel: string | null;
}

export function describeModelCapability(
  modelId: string,
  cachedModels: ModelInfo[] | undefined,
  role: "text" | "vision",
): ModelCapabilitySummary {
  const trimmed = modelId.trim();
  if (!trimmed) {
    return {
      status: "unset",
      source: "none",
      badge: "Not set",
      note:
        role === "vision"
          ? "Required for manga OCR/translation. Vision requests will not fall back to the text model."
          : "Required for novel chapter translation.",
      contextLabel: null,
      jsonLabel: null,
    };
  }

  const found = cachedModels?.find((m) => m.id === trimmed);
  const supportsVision = found?.supportsVision ?? inferVisionHeuristic(trimmed);
  const source: "api" | "heuristic" | "none" = found?.visionSource ?? (supportsVision !== undefined ? "heuristic" : "none");
  const contextLabel = formatContextLength(found?.contextLength);
  const jsonLabel =
    found?.supportsJson === true
      ? "JSON mode"
      : found?.supportsJson === false
        ? "No JSON mode (auto-fallback)"
        : null;

  const sourceSuffix = source === "api" ? " (from provider metadata)" : source === "heuristic" ? " (name heuristic)" : "";

  if (role === "vision") {
    if (supportsVision === true) {
      return {
        status: "vision",
        source,
        badge: "Vision capable",
        note: `Supports image input${sourceSuffix}. Accepts JPEG/PNG; WebP/AVIF strips are auto-compressed to JPEG.`,
        contextLabel,
        jsonLabel,
      };
    }
    if (supportsVision === false) {
      return {
        status: "text-only",
        source,
        badge: "Likely text-only",
        note: `Appears text-only${sourceSuffix}. Sending manga pages to this model may fail — choose a vision/VLM model instead.`,
        contextLabel,
        jsonLabel,
      };
    }
    return {
      status: "unknown",
      source: "none",
      badge: "Capability unknown",
      note: "Provider did not report vision capability for this model. Verify it supports image_url inputs.",
      contextLabel,
      jsonLabel,
    };
  }

  // role === "text"
  if (supportsVision === true) {
    return {
      status: "vision",
      source,
      badge: "Text + Vision",
      note: `Multimodal model${sourceSuffix}. Works for novel translation and can also be selected as Vision/OCR if desired.`,
      contextLabel,
      jsonLabel,
    };
  }
  if (supportsVision === false) {
    return {
      status: "text-only",
      source,
      badge: "Text model",
      note: `Text-only model${sourceSuffix}. Great for novel translation; pick a separate vision model for manga.`,
      contextLabel,
      jsonLabel,
    };
  }
  return {
    status: "unknown",
    source: "none",
    badge: "Text (unverified)",
    note: "Verify context length and language quality (e.g. Thai/Japanese) with your provider.",
    contextLabel,
    jsonLabel,
  };
}
