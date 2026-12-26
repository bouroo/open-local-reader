import type { LlmError, Profile } from "@/types";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string | ContentPart[];
}

export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

function networkError(endpoint: string): LlmError {
  return {
    status: 0,
    message: `Could not reach ${endpoint} — check the URL, CORS, and whether the endpoint is reachable from this origin`,
  };
}

async function errorFromResponse(res: Response): Promise<LlmError> {
  let message = res.statusText;
  try {
    const body = (await res.json()) as { error?: { message?: string } };
    if (body.error?.message) message = body.error.message;
  } catch {
    // body was not JSON; keep statusText
  }
  return { status: res.status, message };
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

export async function fetchModels(p: Profile): Promise<string[]> {
  const endpoint = p.baseUrl.replace(/\/+$/, "");
  let res: Response;
  try {
    res = await fetch(`${endpoint}/models`, {
      headers: { authorization: `Bearer ${p.apiKey}` },
    });
  } catch {
    throw networkError(endpoint);
  }
  if (!res.ok) throw await errorFromResponse(res);
  const body = (await res.json()) as { data?: { id?: string }[] };
  const ids = (body.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === "string");
  return ids.sort((a, b) => a.localeCompare(b));
}

export async function chatText(
  p: Profile,
  messages: ChatMessage[],
  opts: { temperature?: number; signal?: AbortSignal } = {},
): Promise<string> {
  const endpoint = p.baseUrl.replace(/\/+$/, "");
  let res: Response;
  try {
    res = await fetch(`${endpoint}/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${p.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: p.textModel,
        messages,
        temperature: opts.temperature ?? 0.3,
      }),
      signal: opts.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw networkError(endpoint);
  }
  if (!res.ok) throw await errorFromResponse(res);
  const body = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
  return contentToText(body.choices?.[0]?.message?.content);
}

function stripFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1] : trimmed;
}

export async function chatJson<T>(
  p: Profile,
  messages: ChatMessage[],
  opts: { signal?: AbortSignal } = {},
): Promise<T> {
  const endpoint = p.baseUrl.replace(/\/+$/, "");
  const call = async (jsonMode: boolean): Promise<Response> => {
    try {
      return await fetch(`${endpoint}/chat/completions`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${p.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: p.visionModel || p.textModel,
          messages,
          temperature: 0,
          ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
        }),
        signal: opts.signal,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") throw err;
      throw networkError(endpoint);
    }
  };

  let res = await call(true);
  if (res.status === 400) {
    const err = await errorFromResponse(res);
    if (/response_format/i.test(err.message)) {
      res = await call(false);
    } else {
      throw err;
    }
  }
  if (!res.ok) throw await errorFromResponse(res);

  const body = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
  const raw = contentToText(body.choices?.[0]?.message?.content);
  try {
    return JSON.parse(stripFence(raw)) as T;
  } catch {
    throw { status: 0, message: "Model returned invalid JSON" } satisfies LlmError;
  }
}
