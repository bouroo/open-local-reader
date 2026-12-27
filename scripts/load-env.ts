import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Applied in order; later files override earlier ones. `example.env` is the
// committed base layer, `.env` and `.env.local` are local overrides.
export const ENV_FILES = ["example.env", ".env", ".env.local"] as const;

export function parseEnvFile(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const withoutExport = line.startsWith("export ") ? line.slice("export ".length).trim() : line;
    const eq = withoutExport.indexOf("=");
    if (eq <= 0) continue;
    const key = withoutExport.slice(0, eq).trim();
    if (!key) continue;
    let value = withoutExport.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length > 1) ||
      (value.startsWith("'") && value.endsWith("'") && value.length > 1)
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

// Merges the env files and applies them to process.env. Values already present
// in the environment (the real shell) always win, so a local shell export
// overrides every file.
export function loadEnvFiles(
  files: readonly string[] = ENV_FILES,
  cwd: string = process.cwd(),
): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const file of files) {
    let content: string;
    try {
      content = readFileSync(resolve(cwd, file), "utf8");
    } catch {
      continue;
    }
    Object.assign(merged, parseEnvFile(content));
  }
  for (const [key, value] of Object.entries(merged)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
  return merged;
}

loadEnvFiles();
