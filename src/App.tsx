import { useCallback, useEffect, useRef, useState } from "react";
import type { Chapter, MangaChapter, MangaPage, Settings } from "@/types";
import { loadSettings, saveSettings, pushRecentUrl, getChapter, getManga, putManga, putImage } from "@/services/storage";
import { fetchHtml, parseChapter } from "@/services/novelParser";
import {
  extractImages,
  extractMangaNav,
  unzipCbz,
  loadPageObjectUrl,
  loadProxyImage,
  detectBubbles,
} from "@/services/mangaPipeline";
import { loadGlossary } from "@/services/storage";
import { SettingsContext, type SettingsContextValue } from "@/settingsContext";
import { errorMessage } from "@/utils/errorMessage";
import { mapLimit } from "@/utils/mapLimit";
import { isMangaUrl } from "@/utils/modeDetection";
import UrlInputBar from "@/components/UrlInputBar";
import SettingsModal from "@/components/SettingsModal";
import NovelReader from "@/components/NovelReader";
import MangaCanvas from "@/components/MangaCanvas";
import GlossaryDrawer from "@/components/GlossaryDrawer";

type Mode = "novel" | "manga";

export default function App() {
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [mode, setMode] = useState<Mode>("novel");
  const [chapter, setChapter] = useState<Chapter | null>(null);
  const [manga, setManga] = useState<MangaChapter | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [glossaryFor, setGlossaryFor] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const runIdRef = useRef(0);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 400);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const update = useCallback((patch: Partial<Settings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", settings.theme === "dark");
    root.dataset.theme = settings.theme;
  }, [settings.theme]);

  const activeProfile = settings.profiles.find((p) => p.id === settings.activeProfileId) ?? settings.profiles[0];

  const loadNovel = useCallback(async (url: string, runId: number) => {
    setError(null);
    setLoading("Fetching chapter…");
    try {
      const html = await fetchHtml(url);
      if (runId !== runIdRef.current) return;
      const parsed = parseChapter(html, url);
      const cached = await getChapter(url);
      if (runId !== runIdRef.current) return;
      const fresh: Chapter = {
        id: url,
        url,
        title: parsed.title,
        seriesKey: parsed.seriesKey,
        paragraphs: parsed.paragraphs,
        prevUrl: parsed.prevUrl,
        nextUrl: parsed.nextUrl,
        fetchedAt: Date.now(),
      };
      const hasAllTranslations =
        cached && cached.paragraphs.length === fresh.paragraphs.length && cached.paragraphs.every((p) => p.translation);
      setChapter(hasAllTranslations ? cached : fresh);
      pushRecentUrl(url);
    } catch (err) {
      if (runId === runIdRef.current) setError(errorMessage(err));
    } finally {
      if (runId === runIdRef.current) setLoading(null);
    }
  }, []);

  const loadMangaPages = useCallback(
    async (
      pages: MangaPage[],
      base: { url: string; title: string; prevUrl?: string; nextUrl?: string },
      runId: number,
    ) => {
      const profile = settings.profiles.find((p) => p.id === settings.activeProfileId) ?? settings.profiles[0];
      const built: MangaPage[] = [];
      const existing = await getManga(base.url);
      const prevUrl = base.prevUrl ?? existing?.prevUrl;
      const nextUrl = base.nextUrl ?? existing?.nextUrl;
      for (const page of pages) {
        if (runId !== runIdRef.current) return;
        let bubbles = page.bubbles;
        if (profile) {
          setLoading(`Reading speech bubbles on page ${page.index + 1}/${pages.length}…`);
          try {
            bubbles = await detectBubbles(
              profile,
              { width: page.width, height: page.height, blob: page.imageBlob },
              settings.sourceLanguage,
              settings.targetLanguage,
              loadGlossary(base.url).entries,
              base.title,
            );
          } catch (err) {
            if (runId !== runIdRef.current) return;
            setError(errorMessage(err));
          }
        }
        const updated: MangaPage = { ...page, bubbles };
        built.push(updated);
        setManga({
          id: base.url,
          url: base.url,
          title: base.title,
          pages: [...built],
          prevUrl,
          nextUrl,
          fetchedAt: Date.now(),
        });
      }
      if (runId !== runIdRef.current) return;
      await putManga({
        id: base.url,
        url: base.url,
        title: base.title,
        pages: built,
        prevUrl,
        nextUrl,
        fetchedAt: Date.now(),
      });
    },
    [settings],
  );

  const loadMangaUrl = useCallback(
    async (url: string, runId: number) => {
      setError(null);
      setLoading("Fetching manga page…");
      try {
        const html = await fetchHtml(url);
        const images = extractImages(html, url);
        if (images.length === 0) {
          throw new Error("No images found on this page; upload a CBZ instead.");
        }
        const doc = new DOMParser().parseFromString(html, "text/html");
        const title = doc.querySelector("h1")?.textContent?.trim() || doc.title || url;
        const nav = extractMangaNav(html, url);
        pushRecentUrl(url);
        const loaded = await mapLimit(images, 3, async (imageUrl, index) => {
          const res = await loadProxyImage(imageUrl, url);
          await putImage(`${url}#${index}`, res.blob);
          const effect: MangaPage = {
            id: `${url}#${index}`,
            index,
            imageBlob: res.blob,
            imageUrl: res.url,
            width: res.width,
            height: res.height,
            bubbles: [],
          };
          return effect;
        });
        if (runId !== runIdRef.current) return;
        setManga({
          id: url,
          url,
          title,
          pages: loaded,
          prevUrl: nav.prevUrl,
          nextUrl: nav.nextUrl,
          fetchedAt: Date.now(),
        });
        await loadMangaPages(loaded, { url, title, prevUrl: nav.prevUrl, nextUrl: nav.nextUrl }, runId);
      } catch (err) {
        if (runId === runIdRef.current) setError(errorMessage(err));
      } finally {
        if (runId === runIdRef.current) setLoading(null);
      }
    },
    [loadMangaPages],
  );

  const loadFiles = useCallback(
    async (files: File[], runId: number) => {
      setError(null);
      setLoading("Reading pages…");
      try {
        const imageFiles =
          files.length === 1 && /\.(cbz|zip)$/i.test(files[0].name) ? await unzipCbz(files[0]) : files;
        if (imageFiles.length === 0) throw new Error("No images found in the uploaded files.");
        const base = { url: `local://${files[0].name}`, title: files[0].name.replace(/\.(cbz|zip)$/i, "") };
        const loaded: MangaPage[] = [];
        for (let i = 0; i < imageFiles.length; i++) {
          const blobUrl = URL.createObjectURL(imageFiles[i]);
          const res = await loadPageObjectUrl(blobUrl).catch(() => null);
          URL.revokeObjectURL(blobUrl);
          if (!res) continue;
          loaded.push({
            id: `${base.url}#${i}`,
            index: loaded.length,
            imageBlob: res.blob,
            imageUrl: res.url,
            width: res.width,
            height: res.height,
            bubbles: [],
          });
        }
        if (loaded.length === 0) throw new Error("Uploaded files could not be read as images.");
        if (runId !== runIdRef.current) return;
        setManga({ id: base.url, url: base.url, title: base.title, pages: loaded, fetchedAt: Date.now() });
        await loadMangaPages(loaded, base, runId);
      } catch (err) {
        if (runId === runIdRef.current) setError(errorMessage(err));
      } finally {
        if (runId === runIdRef.current) setLoading(null);
      }
    },
    [loadMangaPages],
  );

  const handleUrl = useCallback(
    (url: string, forcedMode?: Mode) => {
      const runId = ++runIdRef.current;
      const nextMode =
        forcedMode ?? (isMangaUrl(url, settings.mangaUrlKeywords) ? "manga" : mode);
      setMode(nextMode);
      setChapter(null);
      setManga(null);
      if (nextMode === "manga") {
        void loadMangaUrl(url, runId);
      } else {
        void loadNovel(url, runId);
      }
    },
    [loadMangaUrl, loadNovel, mode, settings.mangaUrlKeywords],
  );

  const handleFiles = useCallback(
    (files: File[]) => {
      const runId = ++runIdRef.current;
      setMode("manga");
      setChapter(null);
      setManga(null);
      void loadFiles(files, runId);
    },
    [loadFiles],
  );

  const handleBubbleChange = useCallback((bubble: MangaPage["bubbles"][number], pageId: string) => {
    setManga((prev) => {
      if (!prev) return prev;
      const pages = prev.pages.map((page) =>
        page.id === pageId
          ? { ...page, bubbles: page.bubbles.map((b) => (b.id === bubble.id ? bubble : b)) }
          : page,
      );
      const next = { ...prev, pages };
      void putManga(next);
      return next;
    });
  }, []);

  const ctx: SettingsContextValue = { settings, update, activeProfile };

  return (
    <SettingsContext.Provider value={ctx}>
      <div className="min-h-screen bg-white text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
        <header className="sticky top-0 z-20 border-b border-neutral-200 bg-white/90 backdrop-blur dark:border-neutral-800 dark:bg-neutral-950/90">
          <div className="mx-auto flex max-w-4xl items-center gap-3 px-4 py-2">
            <h1 className="mr-auto text-sm font-semibold tracking-tight">Open Local Reader</h1>
            <div className="flex rounded border border-neutral-300 text-xs dark:border-neutral-700">
              {(["novel", "manga"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`px-3 py-1 capitalize ${
                    mode === m ? "bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900" : ""
                  }`}
                  onClick={() => {
                    setMode(m);
                    window.scrollTo({ top: 0 });
                  }}
                >
                  {m}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="rounded border border-neutral-300 px-2 py-1 text-xs capitalize hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
              onClick={() => {
                const next = settings.theme === "dark" ? "light" : settings.theme === "light" ? "sepia" : "dark";
                update({ theme: next });
              }}
            >
              {settings.theme}
            </button>
            <button
              type="button"
              aria-label="Open settings"
              className="rounded border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
              onClick={() => setSettingsOpen(true)}
            >
              ⚙ Settings
            </button>
          </div>
        </header>

        <UrlInputBar onUrl={handleUrl} onFiles={handleFiles} />

        {error && (
          <div className="mx-auto max-w-4xl px-4">
            <div className="mb-3 flex items-center gap-3 rounded border border-red-400 bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">
              <span className="min-w-0 flex-1 break-words">{error}</span>
              <button
                type="button"
                className="rounded border border-red-400 px-2 py-1 text-xs"
                onClick={() => setError(null)}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {loading && (
          <div className="mx-auto max-w-4xl px-4">
            <p className="mb-3 text-xs opacity-70">{loading}</p>
          </div>
        )}

        <main>
          {mode === "novel" && chapter && (
            <NovelReader
              chapter={chapter}
              onChange={setChapter}
              onNavigate={(url) => handleUrl(url, "novel")}
              onOpenGlossary={() => setGlossaryFor(chapter.seriesKey)}
            />
          )}
          {mode === "novel" && !chapter && !loading && (
            <p className="mx-auto max-w-4xl px-4 py-8 text-sm opacity-60">
              Paste a novel chapter URL above. Configure an API profile in Settings first.
            </p>
          )}
          {mode === "manga" && manga && (
            <div className="mx-auto max-w-4xl px-4 py-4">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <h2 className="mr-auto text-lg font-semibold">{manga.title}</h2>
                <button
                  type="button"
                  className="rounded border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"
                  disabled={!manga.prevUrl}
                  onClick={() => {
                    if (!manga.prevUrl) return;
                    window.scrollTo({ top: 0 });
                    handleUrl(manga.prevUrl, "manga");
                  }}
                >
                  Previous chapter
                </button>
                <button
                  type="button"
                  className="rounded border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"
                  disabled={!manga.nextUrl}
                  onClick={() => {
                    if (!manga.nextUrl) return;
                    window.scrollTo({ top: 0 });
                    handleUrl(manga.nextUrl, "manga");
                  }}
                >
                  Next chapter
                </button>
                <button
                  type="button"
                  className="rounded border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  onClick={() => window.scrollTo({ top: 0 })}
                >
                  Top
                </button>
              </div>
              {manga.pages.map((page) => (
                <MangaCanvas key={page.id} page={page} onBubbleChange={handleBubbleChange} />
              ))}
            </div>
          )}
          {mode === "manga" && !manga && !loading && (
            <p className="mx-auto max-w-4xl px-4 py-8 text-sm opacity-60">
              Paste a manga page URL or upload a CBZ / image files above.
            </p>
          )}
        </main>

        {scrolled && (
          <button
            type="button"
            aria-label="Go to top"
            className="fixed bottom-4 right-4 z-30 rounded-full border border-neutral-300 bg-white px-3 py-2 text-xs shadow-lg hover:bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-900 dark:hover:bg-neutral-800"
            onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          >
            ↑ Top
          </button>
        )}
        {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
        {glossaryFor && <GlossaryDrawer seriesKey={glossaryFor} onClose={() => setGlossaryFor(null)} />}
      </div>
    </SettingsContext.Provider>
  );
}
