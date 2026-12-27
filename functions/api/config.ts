export interface RuntimeEnv {
  PROXY_TIMEOUT_MS?: string;
  PROXY_MAX_BYTES?: string;
  PROXY_MAX_REDIRECTS?: string;
  LLM_TIMEOUT_MS?: string;
  LLM_MAX_REQUEST_BYTES?: string;
  LLM_MAX_REDIRECTS?: string;
}

export const BINDING_KEYS = [
  "PROXY_TIMEOUT_MS",
  "PROXY_MAX_BYTES",
  "PROXY_MAX_REDIRECTS",
  "LLM_TIMEOUT_MS",
  "LLM_MAX_REQUEST_BYTES",
  "LLM_MAX_REDIRECTS",
] as const satisfies readonly (keyof RuntimeEnv)[];

export interface ProxyLimits {
  timeoutMs: number;
  maxBytes: number;
  maxRedirects: number;
}

export interface LlmLimits {
  timeoutMs: number;
  maxRequestBytes: number;
  maxRedirects: number;
}

export const PROXY_DEFAULTS: ProxyLimits = {
  timeoutMs: 20_000,
  maxBytes: 25 * 1024 * 1024,
  maxRedirects: 3,
};

export const LLM_DEFAULTS: LlmLimits = {
  timeoutMs: 120_000,
  maxRequestBytes: 25 * 1024 * 1024,
  maxRedirects: 3,
};

const TIMEOUT_BOUNDS = { min: 1_000, max: 600_000 } as const;
const BYTE_BOUNDS = { min: 1_024, max: 100 * 1024 * 1024 } as const;
const REDIRECT_BOUNDS = { min: 0, max: 10 } as const;

// Env values arrive as strings. Anything unparsable or outside the allowed
// range falls back to the default, so a typo in an env file cannot silently
// disable a limit.
export function readIntEnv(
  env: RuntimeEnv | undefined,
  key: keyof RuntimeEnv,
  fallback: number,
  bounds: { min: number; max: number },
): number {
  const raw = env?.[key];
  if (raw === undefined) return fallback;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed)) return fallback;
  const value = Math.trunc(parsed);
  if (value < bounds.min || value > bounds.max) return fallback;
  return value;
}

export function proxyLimits(env?: RuntimeEnv): ProxyLimits {
  return {
    timeoutMs: readIntEnv(env, "PROXY_TIMEOUT_MS", PROXY_DEFAULTS.timeoutMs, TIMEOUT_BOUNDS),
    maxBytes: readIntEnv(env, "PROXY_MAX_BYTES", PROXY_DEFAULTS.maxBytes, BYTE_BOUNDS),
    maxRedirects: readIntEnv(env, "PROXY_MAX_REDIRECTS", PROXY_DEFAULTS.maxRedirects, REDIRECT_BOUNDS),
  };
}

export function llmLimits(env?: RuntimeEnv): LlmLimits {
  return {
    timeoutMs: readIntEnv(env, "LLM_TIMEOUT_MS", LLM_DEFAULTS.timeoutMs, TIMEOUT_BOUNDS),
    maxRequestBytes: readIntEnv(
      env,
      "LLM_MAX_REQUEST_BYTES",
      LLM_DEFAULTS.maxRequestBytes,
      BYTE_BOUNDS,
    ),
    maxRedirects: readIntEnv(env, "LLM_MAX_REDIRECTS", LLM_DEFAULTS.maxRedirects, REDIRECT_BOUNDS),
  };
}
