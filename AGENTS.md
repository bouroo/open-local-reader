# AGENTS.md

BYOK client-side reader for novel chapters and manga/webtoons. React 19 + Vite SPA, Cloudflare Pages Functions for CORS proxying, Bun as package manager / test runner. No server-side state — everything lives in the browser.

## Commands

```bash
bun install
bun run dev      # Vite :5173 + wrangler pages dev --proxy 5173 on :8788
bun run check    # tsc -b && eslint . && bun run check:layers   (run before claiming done)
bun run check:layers  # scripts/check-layers.ts layer gate only
bun test         # bun test <path> for one file; bun test -t "name" for one test
bun run build    # tsc -b && vite build -> dist/
bun run bench    # bench/bench.ts --bench (measurement harness; --replay for parity check)
```

- Open **http://localhost:8788**, not `:5173`. The app calls same-origin `/api/proxy` and `/api/llm`; those Pages Functions only exist under wrangler, so `:5173` alone 404s on every page and image.
- `scripts/dev-pages.ts` runs wrangler under a real Node binary because Miniflare Workers cannot forward under bun's `fetch` (503). If PATH `node` is a bun shim it fails — set `NODE_BIN=/path/to/node`.
- API keys and reader settings live in `localStorage` under `olt.*` keys; chapters, manga metadata and image blobs live in the `olt` IndexedDB. **Never put an API key in a `VITE_*` variable** — those are baked into the client bundle.

## Environment configuration

`example.env` is the committed template. `scripts/load-env.ts` (preloaded through `bunfig.toml`)
applies `example.env` → `.env` → `.env.local` to `process.env`; the real shell environment always
wins. `scripts/dev-pages.ts` forwards the same values to `wrangler pages dev` as `--binding`
arguments, so the Pages Functions read them from `context.env`.

| Variable | Consumer |
| --- | --- |
| `PROXY_TIMEOUT_MS`, `PROXY_MAX_BYTES`, `PROXY_MAX_REDIRECTS` | `functions/api/proxy.ts` via `functions/api/config.ts` |
| `LLM_TIMEOUT_MS`, `LLM_MAX_REQUEST_BYTES`, `LLM_MAX_REDIRECTS` | `functions/api/llm.ts` via `functions/api/config.ts` |
| `VITE_DEFAULT_BASE_URL`, `VITE_DEFAULT_TEXT_MODEL`, `VITE_DEFAULT_VISION_MODEL`, `VITE_CHAT_TIMEOUT_MS`, `VITE_MODELS_TIMEOUT_MS` | browser side via `src/config.ts` |

Defaults live in `functions/api/config.ts` and `src/config.ts`; `example.env` mirrors them, so the
shipped behaviour is unchanged when nothing is overridden.

## Layout

| Path | Owns |
| --- | --- |
| `src/plugins/` | **all site-specific knowledge** — `types.ts` contract, `registry.ts`, wiring in `index.ts`, `sequentialTail.ts`, `seriesKey.ts`, `diagnose.ts`, `shared.ts`, one file per site in `builtin/` (comix splits into `comixChunks.ts` + `comixSandbox.ts`) |
| `src/services/` | site-agnostic pipelines: `novelParser`, `mangaPipeline` (rendering facade + re-exports), `mangaLoad`, `visionPrep`, `bubbleStyle`, `textLayout`, `chapterFetch`, `llmClient`, `storage` |
| `src/prompts/` | prompt builders + response parsers |
| `src/utils/` | pure helpers |
| `src/components/` | React UI |
| `src/config.ts` | env-driven browser defaults (base URL, models, LLM timeouts) |
| `functions/api/` | Pages Functions: `proxy.ts` (HTML/images), `llm.ts` (LLM relay), `config.ts` (env limits), `http.ts` (timeout-signal helper) |
| `scripts/` | dev tooling: `load-env.ts` (env loader), `dev-pages.ts` (wrangler pages dev), `check-layers.ts` (layer gate) |
| `bench/` | measurement harness: `bench.ts` + committed `corpus.jsonl` / `heldout.jsonl` / `oracle.jsonl`; `bench/profile/` output is gitignored |

Never put site-specific extraction into `src/services/mangaPipeline.ts` or `novelParser.ts` — the plugin layer exists for exactly that.

### Adding a site

1. Add `src/plugins/builtin/<site>.ts` implementing `SitePlugin`. `matches()` must stay cheap and synchronous; `resolve()` returns `SiteChapter | null`.
2. Register it in `src/plugins/index.ts` **before** `genericPlugin`.
3. Add a test next to the plugin.

Registry invariants: `register()` throws on a duplicate id; `fallback: true` runs last; `blocked: true` plugins never extract and only supply `explain()` text; `complete: true` tells the reader not to probe for more pages. `owner()` stops at the first plugin that claims the page (the losers are never asked), and page extractions are cached in `src/plugins/shared.ts` because `matches()` and `resolve()` look at the same HTML.

A plugin that reads a chapter must return `prevUrl`/`nextUrl` when the page offers them — use `extractGenericNav` (`src/plugins/builtin/generic.ts`) as the fallback for sites whose payload omits the links.

### Sequential page probing

Some manga hosts SSR only a truncated 1..N preview. `detectSequentialTail` (`src/plugins/sequentialTail.ts`) detects the pattern and the reader probes the CDN for the rest. A plugin that already returns the full manifest must set `complete: true`, or the reader wastes requests probing.

`src/plugins/builtin/comix.ts` is the unusual one: comix.li's page list comes from a signed, encrypted API, so the plugin downloads the site's own client script, patches its sandboxed `location`/`window` back to the real host, and runs it — **inside a sandboxed iframe with an opaque origin**, never in the app's origin, so the remote script cannot reach the API key or the cached chapters. The sandbox split: `comixChunks.ts` downloads and patches the client chunks (`prepareChunks`, `patchComixClientScript`), `comixSandbox.ts` builds the iframe HTML (`buildSandboxHtml`) that runs the script in the opaque-origin iframe, and `comix.ts` wires them together. The sandbox has no credentials of its own: it asks the app to perform its requests, and the app routes them through `/api/proxy`. The plugin is regex-driven and breaks whenever the site changes (the site's client script currently no longer exposes the `xw` method it expects).

## Conventions

- `verbatimModuleSyntax` is on — type-only imports need `import type`.
- `react-refresh` eslint rule: a `.tsx` file may only export components.
- `@/*` maps to `src/*` (set in `vite.config.ts` and both tsconfigs).
- `tsconfig.app.json` covers `src`; `tsconfig.node.json` covers `vite.config.ts` + `functions` with `@cloudflare/workers-types`. `tsc -b` builds both.
- Theming uses CSS custom properties defined in `src/index.css` (`--surface-bg`, `--text-primary`, `--accent`, `--danger-bg`, …) consumed via inline `style={{ … }}`, not Tailwind color classes. Tailwind is v4 via `@tailwindcss/vite`.

## Tests

- `bun:test`, colocated `*.test.ts` next to the source. No vitest/jest, no global DOM preload. `bunfig.toml` only preloads the env loader (`scripts/load-env.ts`).
- DOM tests construct a `happy-dom` `Window` and assign `DOMParser`/`document` onto `globalThis` themselves — copy that pattern from `src/plugins/plugins.test.ts`.
- `functions/api/*.test.ts` invoke the exported `onRequestGet`/`onRequestPost` directly with a fake `Request` and a cast context.
- Layer gate (`bun run check:layers`, part of `bun run check`): `scripts/check-layers.ts` parses the TS import graph of `src/**` and `functions/**` and forbids cross-layer imports — `utils` must not import `services`/`plugins`/`components`/`hooks`/`prompts`; `plugins` must not import `services`/`components`/`hooks`/`prompts`; `prompts` must not import `services`/`plugins`/`components`/`hooks`/`utils`; `functions` imports nothing internal; `config`/`types` import nothing internal. Test files (`*.test.ts`/`*.spec.*`) and `*.d.ts` are exempt. Exits 1 on any violation, 0 with `check-layers: 0 violation(s)`.
- Bench parity: `bun run bench/bench.ts --replay` replays the corpus against the committed `bench/oracle.jsonl` and must report 0 mismatches. The oracle is never edited by hand — regenerate only via `--capture` when inputs intentionally change, and treat any mismatch as a behavior change to investigate, not to overwrite.

## Security invariants (do not regress)

- `functions/api/proxy.ts` owns `validateUrl()` and the host blocklist; `functions/api/llm.ts` imports it. Both stay SSRF-guarded: private IPv4, IPv6 (incl. mapped/NAT64 embedded v4), loopback, link-local, site-local, multicast, and every redirect hop is re-validated.
- `src/utils/localEndpoint.ts` is **not** an SSRF filter. It detects loopback/private hosts so the UI can explain the browser's Local-network-access block.
- `/api/llm` forwards only `authorization`, `content-type`, `accept`, and rejects cross-site requests via `sec-fetch-site`.
- The browser calls the user's Base URL directly first and falls back to the `/api/llm` relay only on a network/CORS failure (`src/services/llmClient.ts`).
- API keys never come from the environment: `VITE_*` variables are baked into the client bundle and may only carry defaults.
- `putManga()` strips image blobs and `blob:` URLs; blobs live once in the `images` store. Keeping blobs on the chapter record causes gigabyte-scale write amplification.

## Deploy

Cloudflare Pages project `openlocalreader`, output `dist/`. **Pushes to `main` build and deploy to production automatically** — work on a branch and open a PR rather than committing to `main`. Manual deploy: `bun run build && npx wrangler pages deploy dist --project-name openlocalreader --branch main`.

## Scratch files (untracked, not app entrypoints)

`hone-article.html` and `hone-viewer.html` are scraped-article debug dumps, `.playwright-mcp/` holds MCP logs and page snapshots. None are fixtures or entrypoints — don't wire them into the app or tests.
