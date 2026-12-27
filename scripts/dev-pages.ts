import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadEnvFiles } from "./load-env";
import { BINDING_KEYS } from "../functions/api/config";

// Wrangler exposes env files through --env-file, but the Pages Functions read
// their limits from the env binding, so the values are forwarded explicitly.

function realNodeCandidates(): string[] {
  const list = new Set<string>();
  if (process.env.NODE_BIN) list.add(process.env.NODE_BIN);
  const which = spawnSync("sh", ["-c", "which -a node 2>/dev/null"], { encoding: "utf8" });
  for (const line of (which.stdout ?? "").split("\n")) {
    const p = line.trim();
    if (p) list.add(p);
  }
  list.add("/opt/homebrew/bin/node");
  list.add("/usr/local/bin/node");
  return [...list];
}

function isRealNode(bin: string): boolean {
  const res = spawnSync(bin, ["-v"], { encoding: "utf8" });
  return res.status === 0 && /^v\d+\./.test((res.stdout ?? "").trim());
}

const node = realNodeCandidates().find((bin) => existsSync(bin) && isRealNode(bin));
if (!node) {
  console.error(
    "No real Node.js binary found (PATH `node` may be a bun shim). Set NODE_BIN=/path/to/node to run wrangler.",
  );
  process.exit(1);
}

const wrangler = join(process.cwd(), "node_modules/wrangler/bin/wrangler.js");
const args = [wrangler, "pages", "dev", "--proxy", "5173", "--port", "8788"];
loadEnvFiles();
for (const key of BINDING_KEYS) {
  const value = process.env[key];
  if (value) args.push("--binding", `${key}=${value}`);
}
const res = spawnSync(node, args, {
  stdio: "inherit",
  env: { ...process.env, PATH: `${dirname(node)}:${process.env.PATH ?? ""}` },
});
process.exit(res.status ?? 1);
