import type { LlmError, ModelInfo, Profile } from "@/types";
import { appConfig } from "@/config";
import { localAddressSpace, localBlockedMessage } from "@/utils/localEndpoint";
import { parseModelInfo } from "@/utils/modelCapabilities";
import { createTimeoutScope } from "@/utils/timeoutSignal";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string | ContentPart[];
}

export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

type ApiMode = NonNullable<Profile["apiMode"]>;

const RELAY_PATH = "/api/llm";
const MODELS_TIMEOUT_MS = appConfig.modelsTimeoutMs;
const CHAT_TIMEOUT_MS = appConfig.chatTimeoutMs;
const RESPONSE_FORMAT_RE =
  /response_format|json_object|json schema|structured.?output|text\.format|not supported.*format/i;
const VISION_UNSUPPORTED_RE =
  /(no vision|text[- ]only|image_url|input_image|multimodal|modalit(?:y|ies)|content.*must be a string|invalid content type|(?:does not support|not support|unsupported|cannot process).*(?:image|vision)|(?:image|vision).*(?:not supported|unsupported|not allowed|disabled|required))/i;

function apiModeOf(p: Profile): ApiMode {
  return p.apiMode === "responses" ? "responses" : "chat";
}

function isTemperatureUnsupported(message: string): boolean {
  return (
    /temperature/i.test(message) &&
    /(unsupported|not supported|does not support|not allowed|unrecognized|unknown)/i.test(message)
  );
}

function networkError(endpoint: string): LlmError {
  return {
    status: 0,
    code: "network",
    message: `Could not reach ${endpoint} — check the URL, CORS, and whether the endpoint is reachable from this origin.`,
  };
}

function timeoutError(endpoint: string, timeoutMs: number): LlmError {
  return {
    status: 504,
    code: "network",
    message: `Request to ${endpoint} timed out after ${Math.round(timeoutMs / 1000)}s.`,
  };
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

function extractDetailMessage(detail: unknown): string | null {
  if (typeof detail === "string" && detail.trim()) return detail.trim();
  if (Array.isArray(detail) && detail.length > 0) {
    const parts = detail
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && "msg" in item && typeof item.msg === "string") {
          return item.msg;
        }
        return "";
      })
      .filter(Boolean);
    if (parts.length > 0) return parts.join("; ");
  }
  return null;
}

export async function errorFromResponse(res: Response, context: "text" | "vision" | "models" = "text"): Promise<LlmError> {
  let rawText = "";
  try {
    rawText = await res.text();
  } catch {
    rawText = "";
  }

  let message = "";
  if (rawText.trim()) {
    try {
      const body = JSON.parse(rawText) as {
        error?: string | { message?: string; code?: string | number };
        message?: string;
        detail?: unknown;
      };
      if (typeof body.error === "string" && body.error.trim()) message = body.error.trim();
      else if (body.error && typeof body.error === "object" && typeof body.error.message === "string" && body.error.message.trim()) {
        message = body.error.message.trim();
      } else if (typeof body.message === "string" && body.message.trim()) {
        message = body.message.trim();
      } else {
        const detail = extractDetailMessage(body.detail);
        if (detail) message = detail;
      }
    } catch {
      const snippet = rawText.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
      if (snippet) message = snippet.slice(0, 280);
    }
  }

  if (!message) {
    message = res.statusText?.trim() || `HTTP ${res.status}`;
  }

  let code: LlmError["code"];
  if (res.status === 401 || res.status === 403) {
    code = "auth";
  } else if (res.status === 404) {
    code = "not_found";
  } else if (res.status === 413) {
    code = "payload_too_large";
    message = `${message} — try lowering "Vision max image size" in Settings.`;
  } else if (
    context === "vision" &&
    (res.status === 400 || res.status === 422 || res.status === 415) &&
    !RESPONSE_FORMAT_RE.test(message) &&
    VISION_UNSUPPORTED_RE.test(message)
  ) {
    code = "vision_unsupported";
    message = `${message} (The selected Vision/OCR model may not support image inputs. Choose a vision-capable model in Settings.)`;
  }

  return { status: res.status, message, ...(code ? { code } : {}) };
}

export function isFatalLlmError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as Partial<LlmError>;
  if (
    e.code === "missing_model" ||
    e.code === "vision_unsupported" ||
    e.code === "auth" ||
    e.code === "not_found"
  ) {
    return true;
  }
  return e.status === 401 || e.status === 403 || e.status === 404;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    const id = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(id);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function contentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      if (part && typeof part === "object" && "text" in part && typeof part.text === "string") {
        return part.text;
      }
      return "";
    })
    .join("");
}

function stripReasoning(raw: string): string {
  return raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

interface ResponsesInputPart {
  type: "input_text" | "input_image";
  text?: string;
  image_url?: string;
}

interface ResponsesInputItem {
  role: "user" | "assistant";
  content: string | ResponsesInputPart[];
}

function toResponsesBody(
  model: string,
  messages: ChatMessage[],
  options: { temperature?: number; jsonMode?: boolean } = {},
): Record<string, unknown> {
  const instructions: string[] = [];
  const input: ResponsesInputItem[] = [];
  for (const message of messages) {
    if (message.role === "system") {
      const text = contentToText(message.content).trim();
      if (text) instructions.push(text);
      continue;
    }
    const content: string | ResponsesInputPart[] =
      typeof message.content === "string"
        ? message.content
        : message.content.map((part) =>
            part.type === "text"
              ? { type: "input_text", text: part.text }
              : { type: "input_image", image_url: part.image_url.url },
          );
    input.push({ role: message.role, content });
  }
  return {
    model,
    input,
    ...(instructions.length > 0 ? { instructions: instructions.join("\n\n") } : {}),
    ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
    store: false,
    ...(options.jsonMode ? { text: { format: { type: "json_object" } } } : {}),
  };
}

interface ResponsesContentPart {
  type?: string;
  text?: string;
  refusal?: string;
}

interface ResponsesOutputItem {
  type?: string;
  content?: unknown;
}

interface ResponsesBody {
  output?: unknown;
  output_text?: unknown;
}

function extractResponsesOutput(body: ResponsesBody): { text: string; refusal?: string } {
  let text = "";
  let refusal: string | undefined;
  if (Array.isArray(body.output)) {
    for (const item of body.output as ResponsesOutputItem[]) {
      if (!item || item.type !== "message" || !Array.isArray(item.content)) continue;
      for (const part of item.content as ResponsesContentPart[]) {
        if (!part || typeof part !== "object") continue;
        if (part.type === "output_text" && typeof part.text === "string") {
          text += part.text;
        } else if (part.type === "refusal" && typeof part.refusal === "string") {
          refusal = refusal ? `${refusal}\n${part.refusal}` : part.refusal;
        }
      }
    }
  }
  if (!text && typeof body.output_text === "string") text = body.output_text;
  return { text, refusal };
}

function parseJsonResponse<T>(raw: string, refusal?: string): T {
  if (!raw.trim()) {
    throw { status: 0, message: refusal ?? "Model returned an empty response" } satisfies LlmError;
  }
  const extracted = extractJsonPayload(raw);
  try {
    return JSON.parse(extracted) as T;
  } catch {
    throw {
      status: 0,
      message: `Model returned invalid JSON (${extracted.slice(0, 100)}${extracted.length > 100 ? "…" : ""})`,
    } satisfies LlmError;
  }
}

export function extractJsonPayload(raw: string): string {
  const cleaned = stripReasoning(raw);
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = (fenced ? fenced[1] : cleaned).trim();

  if (candidate.startsWith("{") || candidate.startsWith("[")) {
    return candidate;
  }

  const firstObj = candidate.indexOf("{");
  const lastObj = candidate.lastIndexOf("}");
  if (firstObj !== -1 && lastObj > firstObj) {
    return candidate.slice(firstObj, lastObj + 1);
  }
  const firstArr = candidate.indexOf("[");
  const lastArr = candidate.lastIndexOf("]");
  if (firstArr !== -1 && lastArr > firstArr) {
    return candidate.slice(firstArr, lastArr + 1);
  }
  return candidate;
}

// Calls the endpoint directly; if the browser blocks the request (CORS,
// mixed content, private network), retries through the same-origin relay
// Cloudflare Function, which forwards the same headers and body upstream.
type TargetAddressSpaceInit = RequestInit & { targetAddressSpace?: "local" | "loopback" };

function buildHeaders(apiKey: string, json: boolean): Record<string, string> {
  const headers: Record<string, string> = {};
  if (apiKey.trim()) headers.authorization = `Bearer ${apiKey.trim()}`;
  if (json) headers["content-type"] = "application/json";
  return headers;
}

async function request(
  endpoint: string,
  path: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const url = `${endpoint}${path}`;
  const space = localAddressSpace(endpoint);
  const scope = createTimeoutScope(timeoutMs, init.signal);
  try {
    const directInit: TargetAddressSpaceInit = space
      ? { ...init, signal: scope.signal, targetAddressSpace: space }
      : { ...init, signal: scope.signal };
    try {
      return await fetch(url, directInit);
    } catch (err) {
      if (scope.didTimeout()) throw timeoutError(endpoint, timeoutMs);
      if (isAbortError(err)) throw err;
      if (space) {
        throw { status: 0, code: "network", message: localBlockedMessage(endpoint, space) } satisfies LlmError;
      }
    }

    let res: Response;
    try {
      const headers = new Headers(init.headers);
      headers.set("x-llm-target", url);
      res = await fetch(RELAY_PATH, {
        method: init.method ?? "GET",
        headers,
        body: init.body,
        signal: scope.signal,
      });
    } catch (err) {
      if (scope.didTimeout()) throw timeoutError(endpoint, timeoutMs);
      if (isAbortError(err)) throw err;
      throw networkError(endpoint);
    }

    if (res.status === 403) {
      const clone = res.clone();
      let blocked = false;
      try {
        const body = (await clone.json()) as { error?: { message?: string } };
        blocked = body.error?.message === "Host not allowed";
      } catch {
        // Upstream 403 with a non-record body; pass it through.
      }
      if (blocked) throw networkError(endpoint);
    }
    return res;
  } finally {
    scope.dispose();
  }
}

async function requestWithRetry(
  endpoint: string,
  path: string,
  init: RequestInit,
  timeoutMs = CHAT_TIMEOUT_MS,
  maxRetries = 1,
): Promise<Response> {
  let attempt = 0;
  while (true) {
    const res = await request(endpoint, path, init, timeoutMs);
    if (!isRetryableStatus(res.status) || attempt >= maxRetries) {
      return res;
    }
    const retryAfter = Number(res.headers.get("retry-after"));
    const delayMs = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 5000) : 750 * (attempt + 1);
    await sleep(delayMs, init.signal ?? undefined);
    attempt++;
  }
}

export async function fetchModels(p: Profile): Promise<ModelInfo[]> {
  const endpoint = p.baseUrl.replace(/\/+$/, "");
  const res = await request(
    endpoint,
    "/models",
    {
      headers: buildHeaders(p.apiKey, false),
    },
    MODELS_TIMEOUT_MS,
  );
  if (!res.ok) throw await errorFromResponse(res, "models");
  const body = (await res.json()) as { data?: unknown[]; models?: unknown[] };
  const rawList = Array.isArray(body.data) ? body.data : Array.isArray(body.models) ? body.models : [];
  const seen = new Set<string>();
  const models: ModelInfo[] = [];
  for (const item of rawList) {
    const info = parseModelInfo(item);
    if (!info || seen.has(info.id)) continue;
    seen.add(info.id);
    models.push(info);
  }
  return models.sort((a, b) => a.id.localeCompare(b.id));
}

export async function chatText(
  p: Profile,
  messages: ChatMessage[],
  opts: { temperature?: number; signal?: AbortSignal } = {},
): Promise<string> {
  const model = p.textModel.trim();
  if (!model) {
    throw {
      status: 0,
      code: "missing_model",
      message: "No Text translation model is set for this profile. Open Settings and choose a text model.",
    } satisfies LlmError;
  }
  const endpoint = p.baseUrl.replace(/\/+$/, "");
  if (apiModeOf(p) === "responses") {
    const call = (temperature?: number) =>
      requestWithRetry(endpoint, "/responses", {
        method: "POST",
        headers: buildHeaders(p.apiKey, true),
        body: JSON.stringify(toResponsesBody(model, messages, { temperature })),
        signal: opts.signal,
      });
    const startTemperature = opts.temperature ?? 0.3;
    let res = await call(startTemperature);
    if (res.status === 400 || res.status === 422) {
      const err = await errorFromResponse(res, "text");
      if (!isTemperatureUnsupported(err.message)) throw err;
      res = await call(undefined);
    }
    if (!res.ok) throw await errorFromResponse(res, "text");
    const body = (await res.json()) as ResponsesBody;
    const { text, refusal } = extractResponsesOutput(body);
    if (!text.trim() && refusal) {
      throw { status: 0, message: refusal } satisfies LlmError;
    }
    return text;
  }
  const res = await requestWithRetry(endpoint, "/chat/completions", {
    method: "POST",
    headers: buildHeaders(p.apiKey, true),
    body: JSON.stringify({
      model,
      messages,
      temperature: opts.temperature ?? 0.3,
    }),
    signal: opts.signal,
  });
  if (!res.ok) throw await errorFromResponse(res, "text");
  const body = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
  return contentToText(body.choices?.[0]?.message?.content);
}

export async function chatJson<T>(
  p: Profile,
  messages: ChatMessage[],
  opts: { signal?: AbortSignal } = {},
): Promise<T> {
  const model = p.visionModel.trim();
  if (!model) {
    throw {
      status: 0,
      code: "missing_model",
      message:
        "No Vision / OCR model is set for this profile. Vision requests will not fall back to the text model — select a vision-capable model in Settings.",
    } satisfies LlmError;
  }
  const endpoint = p.baseUrl.replace(/\/+$/, "");
  const cached = p.cachedModels?.find((m) => m.id === model);
  const startWithJsonMode = cached?.supportsJson !== false;

  if (apiModeOf(p) === "responses") {
    let useJsonFormat = startWithJsonMode;
    let temperature: number | undefined = 0;
    let body: ResponsesBody | null = null;
    for (let attempt = 0; attempt < 3 && !body; attempt++) {
      const res = await requestWithRetry(endpoint, "/responses", {
        method: "POST",
        headers: buildHeaders(p.apiKey, true),
        body: JSON.stringify(toResponsesBody(model, messages, { temperature, jsonMode: useJsonFormat })),
        signal: opts.signal,
      });
      if (res.ok) {
        body = (await res.json()) as ResponsesBody;
        break;
      }
      const err = await errorFromResponse(res, "vision");
      const retryableStatus = res.status === 400 || res.status === 422;
      if (
        retryableStatus &&
        useJsonFormat &&
        err.code !== "vision_unsupported" &&
        RESPONSE_FORMAT_RE.test(err.message)
      ) {
        useJsonFormat = false;
        continue;
      }
      if (retryableStatus && temperature !== undefined && isTemperatureUnsupported(err.message)) {
        temperature = undefined;
        continue;
      }
      throw err;
    }
    if (!body) {
      throw { status: 0, message: "Model returned an empty response" } satisfies LlmError;
    }
    const { text: raw, refusal } = extractResponsesOutput(body);
    return parseJsonResponse<T>(raw, refusal);
  }

  const call = (jsonMode: boolean): Promise<Response> =>
    requestWithRetry(endpoint, "/chat/completions", {
      method: "POST",
      headers: buildHeaders(p.apiKey, true),
      body: JSON.stringify({
        model,
        messages,
        temperature: 0,
        ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
      }),
      signal: opts.signal,
    });

  let res = await call(startWithJsonMode);
  if (startWithJsonMode && (res.status === 400 || res.status === 422)) {
    const err = await errorFromResponse(res, "vision");
    if (err.code !== "vision_unsupported" && RESPONSE_FORMAT_RE.test(err.message)) {
      res = await call(false);
    } else {
      throw err;
    }
  }
  if (!res.ok) throw await errorFromResponse(res, "vision");

  const body = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
  const raw = contentToText(body.choices?.[0]?.message?.content);
  return parseJsonResponse<T>(raw);
}
