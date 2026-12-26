# Open Local Reader

A 100% client-side web app that translates novel chapters and manga pages using your own
OpenAI-compatible API key (BYOK). All settings, keys, glossaries, and cached translations live
in the browser (`localStorage` / IndexedDB); the only server-side piece is a stateless CORS
proxy.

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
8788 and executes `functions/api/proxy.ts`.

## Configuration

API credentials are never read from the environment. Enter them in the **Settings** modal
(gear button in the header):

- **Profile**: Name, Base URL (default `https://api.openai.com/v1`), API Key.
- **Models**: Text translation model and Vision/OCR model — type a model ID or click
  **Fetch models** to list from `GET {baseUrl}/models`.
- Languages, theme, font, and novel view mode.

### Endpoint requirements

The browser calls your Base URL directly, so:

- It must be reachable from the page origin. The deployed site is HTTPS, so an `http://localhost`
  endpoint is blocked by browser mixed-content / Private Network Access rules.
- It must allow CORS (the `Authorization` header triggers a preflight).
- For local servers accessed from a deployed origin, private-network access must be enabled too:
  - **LM Studio**: enable CORS and private-network access in Server settings.
  - **Ollama**: set `OLLAMA_ORIGINS=*` and `OLLAMA_ALLOW_PRIVATE_NETWORK=1`.

## Deployment

Cloudflare Pages project `openlocalreader`, linked to GitHub
`bouroo/open-local-reader` (`main` branch). Pushes to `main` build and deploy automatically
(`bun run build`, output `dist/`).

- Production: https://openlocalreader.pages.dev
- Custom domain: `openlocalreader.kawin.dev` — requires a proxied CNAME record
  `openlocalreader` → `openlocalreader.pages.dev` in the `kawin.dev` zone.

Manual deploy (not normally needed): `bun run build && npx wrangler pages deploy dist --project-name openlocalreader --branch main`.

## Project layout

- `functions/api/proxy.ts` — stateless CORS proxy for HTML and image blobs, with a hostname
  SSRF guard and a 25 MB cap.
- `src/components/` — `UrlInputBar`, `SettingsModal`, `NovelReader`, `MangaCanvas`,
  `MangaEditor`, `GlossaryDrawer`.
- `src/services/` — `llmClient`, `novelParser`, `mangaPipeline`, `storage`.
- `src/prompts/` — novel and manga prompt builders/parsers.
- `public/fonts/` — optional user-supplied fonts (bundled fonts come from `@fontsource`).
