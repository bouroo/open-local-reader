# Open Local Reader

A client-side web app that translates novel chapters and manga/webtoon pages using your own
OpenAI-compatible API key (BYOK). All settings, keys, glossaries, and cached chapters live in the
browser (`localStorage` / IndexedDB); the only server-side pieces are stateless CORS proxies for
fetching pages/images and relaying blocked LLM requests.

## Development (bun)

```bash
bun install
bun run dev     # Vite on :5173 + wrangler pages dev --proxy 5173 on :8788
bun run check   # tsc -b && eslint .
bun test        # bun test
bun run build   # tsc -b && vite build -> dist/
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

### Endpoint requirements

The browser calls your Base URL directly first and falls back to `/api/llm` on CORS/network blocks:

- For local servers accessed from the HTTPS deployed origin, private-network access and CORS must
  be enabled:
  - **LM Studio**: enable CORS and private-network access in Server settings.
  - **Ollama**: set `OLLAMA_ORIGINS=*` and `OLLAMA_ALLOW_PRIVATE_NETWORK=1`.

## Deployment

Cloudflare Pages project `openlocalreader`, linked to GitHub `bouroo/open-local-reader` (`main`
branch). Pushes to `main` build and deploy automatically (`bun run build`, output `dist/`).

- Production: https://openlocalreader.pages.dev
- Custom domain: `openlocalreader.kawin.dev` — requires a proxied CNAME record
  `openlocalreader` → `openlocalreader.pages.dev` in the `kawin.dev` zone.

Manual deploy (not normally needed):
`bun run build && npx wrangler pages deploy dist --project-name openlocalreader --branch main`.

## Project layout

- `functions/api/proxy.ts` — stateless CORS proxy for HTML and images with hostname/IP SSRF guards,
  20s upstream timeout, `HEAD` rejection (`405`), and streaming 25 MB size enforcement.
- `functions/api/llm.ts` — stateless relay for BYOK OpenAI-compatible endpoints blocked by CORS,
  with SSRF guards and a 120s upstream timeout.
- `public/_headers` — security headers (`X-Content-Type-Options: nosniff`, `Permissions-Policy`).
- `src/components/` — `UrlInputBar` (combobox recent URLs), `SettingsModal`, `NovelReader`,
  `MangaCanvas` (lazy `IntersectionObserver` virtualization), `MangaSingleReader`, `MangaEditor`,
  `GlossaryDrawer`, `ErrorBoundary`.
- `src/services/` — `llmClient`, `novelParser`, `mangaPipeline` (`ts_reader`, gallery `g_th`,
  numbered article galleries, CBZ/image upload), `storage`.
- `src/prompts/` — novel and manga prompt builders/parsers.
- `src/utils/` — `timeoutSignal`, `mapLimit`, `modelCapabilities`, `modeDetection`,
  `localEndpoint`, `errorMessage`.
