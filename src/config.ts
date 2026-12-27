export interface AppConfig {
  defaultBaseUrl: string;
  defaultTextModel: string;
  defaultVisionModel: string;
  chatTimeoutMs: number;
  modelsTimeoutMs: number;
}

export const DEFAULT_BASE_URL = "https://api.openai.com/v1";
export const DEFAULT_CHAT_TIMEOUT_MS = 120_000;
export const DEFAULT_MODELS_TIMEOUT_MS = 20_000;

export type EnvSource = Record<string, string | undefined>;

function readText(env: EnvSource, key: string): string {
  return (env[key] ?? "").trim();
}

function readTimeout(env: EnvSource, key: string, fallback: number): number {
  const parsed = Number(readText(env, key));
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.trunc(parsed);
}

// Vite exposes VITE_-prefixed variables to the client bundle; bun exposes the
// same variables through import.meta.env. An empty or invalid value falls back
// to the shipped default.
export function resolveAppConfig(env: EnvSource): AppConfig {
  return {
    defaultBaseUrl: readText(env, "VITE_DEFAULT_BASE_URL") || DEFAULT_BASE_URL,
    defaultTextModel: readText(env, "VITE_DEFAULT_TEXT_MODEL"),
    defaultVisionModel: readText(env, "VITE_DEFAULT_VISION_MODEL"),
    chatTimeoutMs: readTimeout(env, "VITE_CHAT_TIMEOUT_MS", DEFAULT_CHAT_TIMEOUT_MS),
    modelsTimeoutMs: readTimeout(env, "VITE_MODELS_TIMEOUT_MS", DEFAULT_MODELS_TIMEOUT_MS),
  };
}

// Read one variable at a time: referencing `import.meta.env` as a whole makes
// Vite inline the complete env object into the bundle, which would ship every
// VITE_* variable that happens to exist at build time.
export const appConfig = resolveAppConfig({
  VITE_DEFAULT_BASE_URL: import.meta.env.VITE_DEFAULT_BASE_URL,
  VITE_DEFAULT_TEXT_MODEL: import.meta.env.VITE_DEFAULT_TEXT_MODEL,
  VITE_DEFAULT_VISION_MODEL: import.meta.env.VITE_DEFAULT_VISION_MODEL,
  VITE_CHAT_TIMEOUT_MS: import.meta.env.VITE_CHAT_TIMEOUT_MS,
  VITE_MODELS_TIMEOUT_MS: import.meta.env.VITE_MODELS_TIMEOUT_MS,
});
