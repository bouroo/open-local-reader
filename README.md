# Open Local Reader

A client-side web app that translates novel chapters and manga/webtoon pages using your own
OpenAI-compatible API key (BYOK). All settings, keys, glossaries, and cached chapters live in the
browser (`localStorage` / IndexedDB); the only server-side pieces are stateless CORS proxies for
fetching pages/images and relaying blocked LLM requests.

## Site plugins

Site knowledge lives in `src/plugins/`. One plugin = one strategy for reading a chapter page:

```ts
export interface SitePlugin {
  id: string;                       // stable id, e.g. "comix"
  title: string;                    // name used in diagnostics
  complete?: boolean;               // images are the whole chapter (no tail probing)
  fallback?: boolean;               // runs last, when nobody else claimed the page
  blocked?: boolean;                // never extracts; only explains why it cannot
  kind(ctx): "manga" | "novel";     // which reader the page belongs to
  matches(ctx): boolean;            // cheap, synchronous claim check
  resolve(ctx): SiteChapter | null | Promise<SiteChapter | null>;
  explain?(ctx): string | undefined; // why the page could not be read
  imageFallbacks?(imageUrl, pageUrl): string[]; // alternative image URLs
}
```

`SiteRegistry` (`src/plugins/registry.ts`) tries the registered plugins in order; the first one that
claims the page and resolves it wins, and the generic `<img>` scraper is the fallback. Matching stops
at the first hit, and page extractions are cached, so the plugins that lose never parse the document.
`src/plugins/index.ts` wires the built-ins (`comix`, `ts-reader`, `imhentai`, `article-gallery`,
`generic`, `gated-host`) and exposes `resolveSiteChapter`, `isMangaSite`,
`diagnoseUnreadablePage`, `detectSequentialTail` and `mangaSeriesKey` to the app. Helpers live
beside it: `src/plugins/sequentialTail.ts` (truncated-preview probing), `src/plugins/seriesKey.ts`
(series grouping), and `src/plugins/diagnose.ts` (unreadable-page errors).

**Adding a site**: drop a plugin in `src/plugins/builtin/`, register it in `src/plugins/index.ts`
(before the generic fallback), and add a test next to it. The reader pipeline
(`src/services/mangaPipeline.ts`) only renders, translates and caches — it never knows a site.

## Development (bun)

```bash
bun install
bun run dev     # Vite on :5173 + wrangler pages dev --proxy 5173 on :8788
bun run check   # tsc -b && eslint . && bun run check:layers
bun run check:layers  # layer gate: forbidden cross-layer imports in src/ + functions/
bun test        # bun test
bun run build   # tsc -b && vite build -> dist/
bun run bench   # bench/bench.ts measurement harness (see below)
```

Open `http://localhost:8788`.

Wrangler's Miniflare runtime cannot forward Workers under bun's `fetch` (503); it must run under
a real Node.js binary. `scripts/dev-pages.ts` locates one (override with `NODE_BIN`) and runs
`wrangler pages dev --proxy 5173 --port 8788`. Vite serves the SPA on 5173; wrangler fronts it on
8788 and executes `functions/api/proxy.ts` and `functions/api/llm.ts`.

## Configuration

API credentials are never read from the environment. Enter them in the **Settings** modal
(gear button in the header):

- **Profile**: Name, Base URL (default `https://api.openai.com/v1`), API Key.
- **Models**: Text translation model and Vision/OCR model are stored per provider profile and never
  switched automatically. Click **Fetch models** to list from `GET {baseUrl}/models` with inferred
  capability notes (vision/text-only, context length, JSON mode).
- **Reading & memory**: Languages, theme (dark / light / sepia), font, novel view mode, manga
  layout (`webtoon`, `paged`, `single` swipe reader with LTR/RTL), overlay style & text scale
  (`85%`–`150%`), and **Low memory mode** (tighter lazy canvas buffer, smaller upload caps, and
  sequential loading for mobile browsers).

### Environment variables

`example.env` is the committed template for the env configuration. It is loaded by `bun run dev`
and `bun test` (`bunfig.toml` preloads `scripts/load-env.ts`), and `scripts/dev-pages.ts` forwards
the same values to `wrangler pages dev` as Pages Function bindings. Copy it to `.env`
(gitignored) to override values locally.

Precedence, highest first: real shell environment → `.env.local` → `.env` → `example.env`.

| Variable | Default | Used by |
| --- | --- | --- |
| `NODE_BIN` | auto-detected | `scripts/dev-pages.ts` — path to a real Node binary for wrangler |
| `PROXY_TIMEOUT_MS` | `20000` | `/api/proxy` upstream timeout |
| `PROXY_MAX_BYTES` | `26214400` | `/api/proxy` maximum response size (25 MB) |
| `PROXY_MAX_REDIRECTS` | `3` | `/api/proxy` redirect hops |
| `LLM_TIMEOUT_MS` | `120000` | `/api/llm` upstream timeout |
| `LLM_MAX_REQUEST_BYTES` | `26214400` | `/api/llm` maximum request body (25 MB) |
| `LLM_MAX_REDIRECTS` | `3` | `/api/llm` redirect hops |
| `VITE_DEFAULT_BASE_URL` | `https://api.openai.com/v1` | default Base URL of new profiles |
| `VITE_DEFAULT_TEXT_MODEL` | empty | default text translation model of new profiles |
| `VITE_DEFAULT_VISION_MODEL` | empty | default vision/OCR model of new profiles |
| `VITE_CHAT_TIMEOUT_MS` | `120000` | browser → LLM request timeout |
| `VITE_MODELS_TIMEOUT_MS` | `20000` | browser → `GET {baseUrl}/models` timeout |

`VITE_*` variables are baked into the client bundle by Vite, so they may only hold defaults —
never API keys. Invalid or out-of-range values fall back to the defaults.

### Endpoint requirements

The browser calls your Base URL directly first and falls back to `/api/llm` on CORS/network blocks:

- For local servers accessed from the HTTPS deployed origin, private-network access and CORS must
  be enabled:
  - **LM Studio**: enable CORS and private-network access in Server settings.
  - **Ollama**: set `OLLAMA_ORIGINS=*` and `OLLAMA_ALLOW_PRIVATE_NETWORK=1`.

## Deployment

Cloudflare Pages project `openlocalreader`, linked to GitHub `bouroo/open-local-reader` (`main`
branch). Pushes to `main` build and deploy automatically (`bun run build`, output `dist/`).

- Example Production: https://openlocalreader.pages.dev
- Example Custom domain: `openlocalreader.kawin.dev` — requires a proxied CNAME record
  `openlocalreader` → `openlocalreader.pages.dev` in the `kawin.dev` zone.

Manual deploy (not normally needed):
`bun run build && npx wrangler pages deploy dist --project-name openlocalreader --branch main`.

## Project layout

- `functions/api/proxy.ts` — stateless CORS proxy for HTML and images with hostname/IP SSRF guards,
  20s upstream timeout, `HEAD` rejection (`405`), and streaming 25 MB size enforcement. It forwards
  the `x-enc` marker and retries cross-origin 403s without a `Referer` (some image CDNs reject one).
- `functions/api/llm.ts` — stateless relay for BYOK OpenAI-compatible endpoints blocked by CORS,
  with SSRF guards and a 120s upstream timeout.
- `functions/api/http.ts` — shared timeout-signal helper (`createTimeoutSignal`) for the proxies.
- `public/_headers` — security headers (`X-Content-Type-Options: nosniff`, `Permissions-Policy`).
- `src/components/` — `UrlInputBar` (combobox recent URLs), `SettingsModal`, `NovelReader`,
  `MangaCanvas` (lazy `IntersectionObserver` virtualization), `MangaSingleReader`, `MangaEditor`,
  `GlossaryDrawer`, `ErrorBoundary`.
- `src/plugins/` — site plugins: `types.ts` (the `SitePlugin` contract), `registry.ts`
  (`SiteRegistry`), `index.ts` (built-in registry + resolvers), `sequentialTail.ts` (truncated
  preview probing), `seriesKey.ts` (series grouping), `diagnose.ts` (unreadable-page errors),
  `shared.ts` (cached extraction + nav), `builtin/` (one file per site; `comix.ts` splits its
  client-script handling into `comixChunks.ts` and the sandboxed-iframe runner `comixSandbox.ts`).
- `src/services/` — `llmClient`, `novelParser`, `mangaPipeline` (rendering facade + re-exports),
  `mangaLoad` (image loading, CBZ upload), `visionPrep` (bubble detection), `bubbleStyle`
  (bubble background sampling), `textLayout` (text fitting), `chapterFetch` (chapter fetching
  + proxy errors), `storage`.
- `src/prompts/` — novel and manga prompt builders/parsers.
- `src/utils/` — `timeoutSignal`, `mapLimit`, `modelCapabilities`, `modeDetection`,
  `localEndpoint`, `errorMessage`.
- `scripts/check-layers.ts` — the layer gate run by `bun run check`; see `AGENTS.md` Tests.
- `bench/` — measurement harness: `bench.ts` replays `corpus.jsonl` / `heldout.jsonl` against the
  committed `oracle.jsonl` (`bun run bench/bench.ts --replay`, 0 mismatches expected) and times
  the workload (`--bench`); `--capture` regenerates the corpus/oracle. The oracle is never edited by hand.
