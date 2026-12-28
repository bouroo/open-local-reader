import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Bubble,
  Chapter,
  MangaChapter,
  MangaLayout,
  MangaPage,
  OverlayStyle,
  Settings,
} from "@/types";
import {
  getChapter,
  getImage,
  getManga,
  loadGlossary,
  loadSettings,
  pushRecentUrl,
  putImage,
  pruneChapterCache,
  putManga,
  saveSettings,
} from "@/services/storage";
import { fetchHtml, parseChapter } from "@/services/novelParser";
import {
  diagnoseUnreadablePage,
  formatSequentialPageUrl,
  isMangaSite,
  mangaSeriesKey,
  resolveSiteChapter,
} from "@/plugins";
import {
  detectBubbles,
  loadPageObjectUrl,
  loadProxyImage,
  unzipCbz,
} from "@/services/mangaPipeline";
import { isFatalLlmError } from "@/services/llmClient";
import { SettingsContext, type SettingsContextValue } from "@/settingsContext";
import { errorMessage } from "@/utils/errorMessage";
import { mapLimit } from "@/utils/mapLimit";
import { isMangaUrl } from "@/utils/modeDetection";
import UrlInputBar from "@/components/UrlInputBar";
import SettingsModal from "@/components/SettingsModal";
import NovelReader from "@/components/NovelReader";
import MangaCanvas from "@/components/MangaCanvas";
import MangaSingleReader from "@/components/MangaSingleReader";
import GlossaryDrawer from "@/components/GlossaryDrawer";

type Mode = "novel" | "manga";

export default function App() {
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [mode, setMode] = useState<Mode>("novel");
  const [chapter, setChapter] = useState<Chapter | null>(null);
  const [manga, setManga] = useState<MangaChapter | null>(null);
  const [singlePageIndex, setSinglePageIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [translatingManga, setTranslatingManga] = useState(false);
  const [mangaProgress, setMangaProgress] = useState<{ downloaded: number; translated: number; failed: number; total: number } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [glossaryFor, setGlossaryFor] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const runIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const mangaRef = useRef<MangaChapter | null>(null);
  const settingsRef = useRef(settings);
  const activeObjectUrlsRef = useRef<string[]>([]);

  const revokeObjectUrls = useCallback(() => {
    for (const url of activeObjectUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    activeObjectUrlsRef.current = [];
  }, []);

  useEffect(() => () => revokeObjectUrls(), [revokeObjectUrls]);

  useEffect(() => {
    mangaRef.current = manga;
  }, [manga]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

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
    const themeColor =
      settings.theme === "dark" ? "#0f1115" : settings.theme === "sepia" ? "#f4ecd8" : "#f8f9fb";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", themeColor);
  }, [settings.theme]);

  const activeProfile =
    settings.profiles.find((p) => p.id === settings.activeProfileId) ?? settings.profiles[0];

  const stopMangaWork = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setTranslatingManga(false);
    setLoading(null);
  }, []);

  const translatePagesQueue = useCallback(
    async (
      targetIds: string[],
      base: { url: string; title: string; seriesKey: string; prevUrl?: string; nextUrl?: string },
      runId: number,
      force = false,
    ) => {
      const curSettings = settingsRef.current;
      const profile =
        curSettings.profiles.find((p) => p.id === curSettings.activeProfileId) ??
        curSettings.profiles[0];
      if (!profile) {
        setError("Add an API profile with a Vision/OCR model in Settings to translate manga pages.");
        return;
      }

      if (!profile.visionModel.trim()) {
        setError(
          "No Vision / OCR model is set for the active profile. Open Settings and select a vision-capable model (vision requests will not fall back to the text model).",
        );
        return;
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setTranslatingManga(true);
      const glossary = loadGlossary(base.seriesKey).entries;
      const lowMem = Boolean(curSettings.lowMemoryMode);
      const concurrency = lowMem ? 1 : Math.max(1, Math.min(4, curSettings.concurrency || 2));
      const configuredMaxDim = curSettings.visionMaxDimension ?? 1600;
      const maxDim = lowMem ? (configuredMaxDim === 0 ? 1200 : Math.min(1200, configuredMaxDim)) : configuredMaxDim;
      let fatalMessage: string | null = null;

      try {
        const snapshot = mangaRef.current;
        if (!snapshot) return;
        const pageMap = new Map(snapshot.pages.map((p) => [p.id, p]));
        const queue = targetIds
          .map((id) => pageMap.get(id))
          .filter((p): p is MangaPage => Boolean(p))
          .filter((p) => force || p.status !== "done");

        if (queue.length === 0) return;

        await mapLimit(
          queue,
          concurrency,
          async (page) => {
            if (runId !== runIdRef.current || controller.signal.aborted || fatalMessage) return;

            setManga((prev) => {
              if (!prev || prev.id !== base.url) return prev;
              return {
                ...prev,
                pages: prev.pages.map((p) =>
                  p.id === page.id ? { ...p, status: "translating", error: undefined } : p,
                ),
              };
            });

            try {
              const pageBlob = page.imageBlob ?? (await getImage(page.id));
              if (!pageBlob) throw new Error(`Image data for page ${page.index + 1} is unavailable.`);
              const bubbles = await detectBubbles(
                profile,
                { width: page.width, height: page.height, blob: pageBlob },
                curSettings.sourceLanguage,
                curSettings.targetLanguage,
                glossary,
                base.title,
                controller.signal,
                maxDim,
              );
              if (runId !== runIdRef.current || controller.signal.aborted) return;

              setManga((prev) => {
                if (!prev || prev.id !== base.url) return prev;
                const next: MangaChapter = {
                  ...prev,
                  pages: prev.pages.map((p) =>
                    p.id === page.id ? { ...p, bubbles, status: "done", error: undefined } : p,
                  ),
                };
                mangaRef.current = next;
                void putManga(next);
                const done = next.pages.filter((p) => p.status === "done").length;
                const failed = next.pages.filter((p) => p.status === "error").length;
                setMangaProgress((mp) =>
                  mp ? { ...mp, translated: done, failed } : { downloaded: next.pages.length, translated: done, failed, total: next.pages.length },
                );
                return next;
              });
            } catch (err) {
              if (err instanceof DOMException && err.name === "AbortError") return;
              if (runId !== runIdRef.current) return;
              const msg = errorMessage(err);
              setError(msg);
              setManga((prev) => {
                if (!prev || prev.id !== base.url) return prev;
                const next: MangaChapter = {
                  ...prev,
                  pages: prev.pages.map((p) =>
                    p.id === page.id ? { ...p, status: "error", error: msg } : p,
                  ),
                };
                mangaRef.current = next;
                const done = next.pages.filter((p) => p.status === "done").length;
                const failed = next.pages.filter((p) => p.status === "error").length;
                setMangaProgress((mp) =>
                  mp ? { ...mp, translated: done, failed } : { downloaded: next.pages.length, translated: done, failed, total: next.pages.length },
                );
                return next;
              });
              if (isFatalLlmError(err)) {
                fatalMessage = msg;
                controller.abort();
              }
            }
          },
          controller.signal,
        );
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        if (runId === runIdRef.current) {
          setTranslatingManga(false);
          setLoading(null);
        }
      }
    },
    [],
  );

  const loadMangaFromHtml = useCallback(
    async (url: string, html: string, runId: number, signal?: AbortSignal) => {
      setError(null);
      setLoading("Extracting manga pages…");
      try {
        const chapter = await resolveSiteChapter({ url, html, signal });
        const images = chapter.images;
        if (images.length === 0) {
          throw new Error(diagnoseUnreadablePage({ url, html }));
        }
        const doc = new DOMParser().parseFromString(html, "text/html");
        const title = doc.querySelector("h1")?.textContent?.trim() || doc.title || url;
        const nav = { prevUrl: chapter.prevUrl, nextUrl: chapter.nextUrl };
        const seriesKey = chapter.seriesKey;
        const cached = await getManga(url);
        if (runId !== runIdRef.current || signal?.aborted) return;

        // Purge cached preview/extra pages left by older extractors so they
        // cannot survive a reload.
        const keepPageIds = new Set(images.map((_, index) => `${url}#${index}`));
        await pruneChapterCache(url, keepPageIds);
        if (runId !== runIdRef.current || signal?.aborted) return;

        pushRecentUrl(url);
        setMangaProgress({ downloaded: 0, translated: 0, failed: 0, total: images.length });

        const loaded: MangaPage[] = new Array<MangaPage>(images.length);
        let downloaded = 0;
        const initial: MangaChapter = {
          id: url,
          url,
          title,
          seriesKey,
          pages: [],
          prevUrl: nav.prevUrl ?? cached?.prevUrl,
          nextUrl: nav.nextUrl ?? cached?.nextUrl,
          fetchedAt: Date.now(),
        };
        mangaRef.current = initial;
        setManga(initial);

        const downloadConcurrency = settingsRef.current.lowMemoryMode ? 1 : 3;
        let downloadFailed = 0;
        let lastDownloadError: unknown = null;

        const commitLoadedPage = (
          index: number,
          imageUrl: string,
          objectUrl: string,
          width: number,
          height: number,
          cachedPage: MangaPage | undefined,
          totalHint: number,
          statusText: string | null,
        ) => {
          activeObjectUrlsRef.current.push(objectUrl);
          const isSameSource = cachedPage?.sourceUrl === imageUrl;
          const page: MangaPage = {
            id: `${url}#${index}`,
            index,
            sourceUrl: imageUrl,
            imageUrl: objectUrl,
            width,
            height,
            bubbles: isSameSource ? (cachedPage?.bubbles ?? []) : [],
            status: isSameSource && cachedPage?.status === "done" ? "done" : "pending",
          };
          loaded[index] = page;
          downloaded++;

          const compact = loaded.filter((p): p is MangaPage => Boolean(p));
          const done = compact.filter((p) => p.status === "done").length;
          const failed = compact.filter((p) => p.status === "error").length;
          const nextChapter: MangaChapter = {
            ...initial,
            pages: compact,
            fetchedAt: Date.now(),
          };
          mangaRef.current = nextChapter;
          setManga(nextChapter);
          setMangaProgress({ downloaded, translated: done, failed, total: totalHint });
          setLoading(statusText);
        };

        await mapLimit(
          images,
          downloadConcurrency,
          async (imageUrl, index) => {
            if (runId !== runIdRef.current || signal?.aborted) return;
            const pageId = `${url}#${index}`;
            const cachedPage = cached?.pages.find((p) => p.id === pageId);
            let objectUrl: string;
            let width: number;
            let height: number;

            try {
              const cachedBlob = await getImage(pageId);
              if (cachedBlob && cachedPage && cachedPage.sourceUrl === imageUrl) {
                objectUrl = URL.createObjectURL(cachedBlob);
                width = cachedPage.width;
                height = cachedPage.height;
              } else {
                const res = await loadProxyImage(imageUrl, url, signal);
                objectUrl = res.url;
                width = res.width;
                height = res.height;
                await putImage(pageId, res.blob);
              }
            } catch (err) {
              if (err instanceof DOMException && err.name === "AbortError") return;
              if (signal?.aborted || runId !== runIdRef.current) return;
              downloadFailed++;
              lastDownloadError = err;
              return;
            }

            if (runId !== runIdRef.current || signal?.aborted) {
              URL.revokeObjectURL(objectUrl);
              return;
            }
            const nextCount = downloaded + 1;
            commitLoadedPage(
              index,
              imageUrl,
              objectUrl,
              width,
              height,
              cachedPage,
              images.length,
              nextCount < images.length ? `Downloading pages ${nextCount}/${images.length}…` : null,
            );
          },
          signal,
        );

        if (runId !== runIdRef.current || signal?.aborted) return;

        // Probe sequential tail pages when HTML only SSR'd a truncated 1..N preview
        // (e.g. MangaHub network pages emit pages 1..6 while 7..N exist on CDN).
        const tail = downloadFailed === 0 ? chapter.tail ?? null : null;
        if (tail) {
          let cursor = tail.start;
          let confirmedMore = false;
          let stopped = false;

          // Restore contiguous cached tail pages first before hitting the network.
          while (cursor <= tail.maxPages) {
            if (runId !== runIdRef.current || signal?.aborted) return;
            const idx = cursor - 1;
            const candidateUrl = formatSequentialPageUrl(tail, cursor);
            const pageId = `${url}#${idx}`;
            const cachedPage = cached?.pages.find((p) => p.id === pageId);
            if (!cachedPage || cachedPage.sourceUrl !== candidateUrl) break;
            const cachedBlob = await getImage(pageId);
            if (!cachedBlob) break;
            if (runId !== runIdRef.current || signal?.aborted) return;
            const objectUrl = URL.createObjectURL(cachedBlob);
            commitLoadedPage(
              idx,
              candidateUrl,
              objectUrl,
              cachedPage.width,
              cachedPage.height,
              cachedPage,
              idx + 1,
              `Checking more pages… (${downloaded + 1} loaded)`,
            );
            confirmedMore = true;
            cursor++;
          }

          while (!stopped && cursor <= tail.maxPages) {
            if (runId !== runIdRef.current || signal?.aborted) return;
            const step = confirmedMore ? downloadConcurrency : 1;
            const batchNums: number[] = [];
            for (let k = 0; k < step && cursor + k <= tail.maxPages; k++) {
              batchNums.push(cursor + k);
            }

            const settled = await Promise.allSettled(
              batchNums.map(async (pageNum) => {
                const candidateUrl = formatSequentialPageUrl(tail, pageNum);
                const res = await loadProxyImage(candidateUrl, url, signal);
                return { pageNum, candidateUrl, res };
              }),
            );

            for (let i = 0; i < settled.length; i++) {
              const outcome = settled[i];
              if (outcome.status === "fulfilled") {
                const { pageNum, candidateUrl, res } = outcome.value;
                if (stopped || runId !== runIdRef.current || signal?.aborted) {
                  URL.revokeObjectURL(res.url);
                  continue;
                }
                const idx = pageNum - 1;
                const pageId = `${url}#${idx}`;
                await putImage(pageId, res.blob);
                if (runId !== runIdRef.current || signal?.aborted) {
                  URL.revokeObjectURL(res.url);
                  return;
                }
                const cachedPage = cached?.pages.find((p) => p.id === pageId);
                commitLoadedPage(
                  idx,
                  candidateUrl,
                  res.url,
                  res.width,
                  res.height,
                  cachedPage,
                  idx + 1,
                  `Checking more pages… (${downloaded + 1} loaded)`,
                );
                confirmedMore = true;
                cursor = pageNum + 1;
              } else {
                const reason: unknown = outcome.reason;
                if (reason instanceof DOMException && reason.name === "AbortError") {
                  for (let j = i + 1; j < settled.length; j++) {
                    const later = settled[j];
                    if (later.status === "fulfilled") URL.revokeObjectURL(later.value.res.url);
                  }
                  return;
                }
                stopped = true;
              }
            }
          }
          if (runId === runIdRef.current) setLoading(null);
        }

        if (runId !== runIdRef.current || signal?.aborted) return;
        const ordered = loaded.filter((p): p is MangaPage => Boolean(p));
        if (ordered.length === 0) {
          throw lastDownloadError ?? new Error("Failed to load chapter images.");
        }
        const doneCount = ordered.filter((p) => p.status === "done").length;
        const errCount = ordered.filter((p) => p.status === "error").length;
        setMangaProgress({ downloaded: ordered.length, translated: doneCount, failed: errCount, total: ordered.length });
        if (downloadFailed > 0) {
          setError(`Loaded ${ordered.length}/${images.length} pages (${downloadFailed} failed to download).`);
        }
        const pendingIds = ordered.filter((p) => p.status !== "done").map((p) => p.id);
        await putManga({
          ...initial,
          pages: ordered,
          fetchedAt: Date.now(),
        });
        if (pendingIds.length > 0 && settingsRef.current.autoTranslate) {
          await translatePagesQueue(
            pendingIds,
            { url, title, seriesKey, prevUrl: initial.prevUrl, nextUrl: initial.nextUrl },
            runId,
          );
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (runId === runIdRef.current && !signal?.aborted) setError(errorMessage(err));
      } finally {
        if (runId === runIdRef.current) setLoading(null);
      }
    },
    [translatePagesQueue],
  );

  const loadNovelFromHtml = useCallback(async (url: string, html: string, runId: number) => {
    setError(null);
    setLoading("Parsing chapter…");
    try {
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
        cached &&
        cached.paragraphs.length === fresh.paragraphs.length &&
        cached.paragraphs.every((p) => p.translation);
      setChapter(hasAllTranslations ? cached : fresh);
      pushRecentUrl(url);
    } catch (err) {
      if (runId === runIdRef.current) setError(errorMessage(err));
    } finally {
      if (runId === runIdRef.current) setLoading(null);
    }
  }, []);

  const loadUrl = useCallback(
    async (url: string, runId: number, forcedMode?: Mode) => {
      const controller = new AbortController();
      abortRef.current = controller;
      setError(null);
      setLoading("Fetching page…");
      try {
        const html = await fetchHtml(url, controller.signal);
        if (runId !== runIdRef.current || controller.signal.aborted) return;
        const detectedManga = isMangaSite({ url, html });
        const nextMode: Mode =
          forcedMode ?? (detectedManga || isMangaUrl(url, settingsRef.current.mangaUrlKeywords) ? "manga" : mode);
        setMode(nextMode);
        if (nextMode === "manga") {
          await loadMangaFromHtml(url, html, runId, controller.signal);
        } else {
          await loadNovelFromHtml(url, html, runId);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (runId === runIdRef.current) setError(errorMessage(err));
        if (runId === runIdRef.current) setLoading(null);
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [loadMangaFromHtml, loadNovelFromHtml, mode],
  );

  const loadFiles = useCallback(
    async (files: File[], runId: number) => {
      setError(null);
      setLoading("Reading pages…");
      try {
        const imageFiles =
          files.length === 1 && /\.(cbz|zip)$/i.test(files[0].name) ? await unzipCbz(files[0]) : files;
        if (imageFiles.length === 0) throw new Error("No images found in the uploaded files.");
        const title = files[0].name.replace(/\.(cbz|zip)$/i, "");
        const url = `local://${files[0].name}`;
        const seriesKey = url;
        const loaded: MangaPage[] = [];
        for (let i = 0; i < imageFiles.length; i++) {
          const blobUrl = URL.createObjectURL(imageFiles[i]);
          const res = await loadPageObjectUrl(blobUrl).catch(() => null);
          URL.revokeObjectURL(blobUrl);
          if (!res) continue;
          const pageId = `${url}#${i}`;
          await putImage(pageId, res.blob);
          if (runId !== runIdRef.current) {
            URL.revokeObjectURL(res.url);
            return;
          }
          activeObjectUrlsRef.current.push(res.url);
          loaded.push({
            id: pageId,
            index: loaded.length,
            imageUrl: res.url,
            width: res.width,
            height: res.height,
            bubbles: [],
            status: "pending",
          });
        }
        if (loaded.length === 0) throw new Error("Uploaded files could not be read as images.");
        if (runId !== runIdRef.current) return;
        const nextChapter: MangaChapter = {
          id: url,
          url,
          title,
          seriesKey,
          pages: loaded,
          fetchedAt: Date.now(),
        };
        mangaRef.current = nextChapter;
        setManga(nextChapter);
        setMangaProgress({ downloaded: loaded.length, translated: 0, failed: 0, total: loaded.length });
        if (settingsRef.current.autoTranslate) {
          await translatePagesQueue(
            loaded.map((p) => p.id),
            { url, title, seriesKey },
            runId,
          );
        }
      } catch (err) {
        if (runId === runIdRef.current) setError(errorMessage(err));
      } finally {
        if (runId === runIdRef.current) setLoading(null);
      }
    },
    [translatePagesQueue],
  );

  const handleUrl = useCallback(
    (url: string, forcedMode?: Mode) => {
      abortRef.current?.abort();
      revokeObjectUrls();
      const runId = ++runIdRef.current;
      const inferred =
        forcedMode ?? (isMangaUrl(url, settingsRef.current.mangaUrlKeywords) ? "manga" : mode);
      setMode(inferred);
      setChapter(null);
      setManga(null);
      setSinglePageIndex(0);
      setMangaProgress(null);
      setTranslatingManga(false);
      void loadUrl(url, runId, forcedMode);
    },
    [loadUrl, mode, revokeObjectUrls],
  );

  const handleFiles = useCallback(
    (files: File[]) => {
      abortRef.current?.abort();
      revokeObjectUrls();
      const runId = ++runIdRef.current;
      setMode("manga");
      setChapter(null);
      setManga(null);
      setSinglePageIndex(0);
      setMangaProgress(null);
      setTranslatingManga(false);
      void loadFiles(files, runId);
    },
    [loadFiles, revokeObjectUrls],
  );

  // Keyboard shortcuts: [ / ] to jump prev/next chapter when not typing in inputs.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (settingsOpen || glossaryFor) return;
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const prevUrl = mode === "manga" ? manga?.prevUrl : chapter?.prevUrl;
      const nextUrl = mode === "manga" ? manga?.nextUrl : chapter?.nextUrl;
      if (e.key === "[" && prevUrl) {
        window.scrollTo({ top: 0 });
        handleUrl(prevUrl, mode);
      } else if (e.key === "]" && nextUrl) {
        window.scrollTo({ top: 0 });
        handleUrl(nextUrl, mode);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chapter?.nextUrl, chapter?.prevUrl, glossaryFor, handleUrl, manga?.nextUrl, manga?.prevUrl, mode, settingsOpen]);

  const handleBubbleChange = useCallback((bubble: Bubble, pageId: string) => {
    setManga((prev) => {
      if (!prev) return prev;
      const pages = prev.pages.map((page) =>
        page.id === pageId
          ? { ...page, bubbles: page.bubbles.map((b) => (b.id === bubble.id ? bubble : b)) }
          : page,
      );
      const next = { ...prev, pages };
      mangaRef.current = next;
      void putManga(next);
      return next;
    });
  }, []);

  const handleBubbleRemove = useCallback((bubbleId: string, pageId: string) => {
    setManga((prev) => {
      if (!prev) return prev;
      const pages = prev.pages.map((page) =>
        page.id === pageId
          ? { ...page, bubbles: page.bubbles.filter((b) => b.id !== bubbleId) }
          : page,
      );
      const next = { ...prev, pages };
      mangaRef.current = next;
      void putManga(next);
      return next;
    });
  }, []);

  const handleBubbleAdd = useCallback((bubble: Bubble, pageId: string) => {
    setManga((prev) => {
      if (!prev) return prev;
      const pages = prev.pages.map((page) =>
        page.id === pageId ? { ...page, bubbles: [...page.bubbles, bubble] } : page,
      );
      const next = { ...prev, pages };
      mangaRef.current = next;
      void putManga(next);
      return next;
    });
  }, []);

  const handleRetranslatePage = useCallback(
    (pageId: string) => {
      const cur = mangaRef.current;
      if (!cur) return;
      setError(null);
      const runId = runIdRef.current;
      void translatePagesQueue(
        [pageId],
        {
          url: cur.url,
          title: cur.title,
          seriesKey: cur.seriesKey ?? mangaSeriesKey(cur.url),
          prevUrl: cur.prevUrl,
          nextUrl: cur.nextUrl,
        },
        runId,
        true,
      );
    },
    [translatePagesQueue],
  );

  const handleRetryFailedPages = useCallback(() => {
    const cur = mangaRef.current;
    if (!cur) return;
    setError(null);
    const ids = cur.pages.filter((p) => p.status !== "done").map((p) => p.id);
    if (ids.length === 0) return;
    void translatePagesQueue(
      ids,
      {
        url: cur.url,
        title: cur.title,
        seriesKey: cur.seriesKey ?? mangaSeriesKey(cur.url),
        prevUrl: cur.prevUrl,
        nextUrl: cur.nextUrl,
      },
      runIdRef.current,
    );
  }, [translatePagesQueue]);

  const handleRetranslateChapter = useCallback(() => {
    const cur = mangaRef.current;
    if (!cur) return;
    setError(null);
    void translatePagesQueue(
      cur.pages.map((p) => p.id),
      {
        url: cur.url,
        title: cur.title,
        seriesKey: cur.seriesKey ?? mangaSeriesKey(cur.url),
        prevUrl: cur.prevUrl,
        nextUrl: cur.nextUrl,
      },
      runIdRef.current,
      true,
    );
  }, [translatePagesQueue]);

  const ctx: SettingsContextValue = { settings, update, activeProfile };
  const progressPct =
    mangaProgress && mangaProgress.total > 0
      ? Math.round((mangaProgress.translated / mangaProgress.total) * 100)
      : 0;
  const activeReady = Boolean(
    activeProfile && (mode === "manga" ? activeProfile.visionModel.trim() : activeProfile.textModel.trim()),
  );

  return (
    <SettingsContext.Provider value={ctx}>
      <div className="min-h-dvh" style={{ background: "var(--surface-bg)", color: "var(--text-primary)" }}>
        <header className="themed-header sticky top-0 z-20">
          <div className="mx-auto flex max-w-5xl items-center gap-1.5 px-3 py-2 sm:gap-2.5 sm:px-4 sm:py-2.5">
            <h1 className="mr-auto flex min-w-0 items-center gap-2 text-sm font-semibold tracking-tight">
              <img
                src="/favicon.svg"
                alt=""
                aria-hidden="true"
                className="h-5 w-5 shrink-0 rounded"
              />
              <span className="truncate sm:hidden">Local Reader</span>
              <span className="hidden truncate sm:inline">Open Local Reader</span>
            </h1>

            <div
              role="group"
              aria-label="Reader mode"
              className="flex shrink-0 overflow-hidden rounded-lg border text-xs"
              style={{ borderColor: "var(--surface-border)", background: "var(--surface-bg)" }}
            >
              {(["novel", "manga"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={mode === m}
                  className="px-2.5 py-1.5 font-medium capitalize transition sm:px-3 sm:py-1"
                  style={
                    mode === m
                      ? { background: "var(--accent)", color: "#ffffff" }
                      : { color: "var(--text-secondary)" }
                  }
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
              aria-label={`Theme: ${settings.theme}. Click to cycle`}
              title="Cycle theme (dark / light / sepia)"
              className="themed-btn flex shrink-0 items-center gap-1.5 px-2 py-1.5 text-xs capitalize sm:px-2.5 sm:py-1"
              onClick={() => {
                const next =
                  settings.theme === "dark" ? "light" : settings.theme === "light" ? "sepia" : "dark";
                update({ theme: next });
              }}
            >
              {settings.theme === "dark" ? (
                <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                </svg>
              ) : settings.theme === "sepia" ? (
                <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
                  <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
                </svg>
              ) : (
                <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="5" />
                  <line x1="12" y1="1" x2="12" y2="3" />
                  <line x1="12" y1="21" x2="12" y2="23" />
                  <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                  <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                  <line x1="1" y1="12" x2="3" y2="12" />
                  <line x1="21" y1="12" x2="23" y2="12" />
                  <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
                  <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
                </svg>
              )}
              <span className="hidden sm:inline">{settings.theme}</span>
            </button>

            <button
              type="button"
              aria-label="Open settings"
              className="themed-btn flex shrink-0 items-center gap-1.5 px-2 py-1.5 text-xs sm:px-2.5 sm:py-1"
              onClick={() => setSettingsOpen(true)}
            >
              <span
                className="inline-block h-2 w-2 shrink-0 rounded-full"
                style={{ background: activeReady ? "#10b981" : "#f59e0b" }}
                aria-hidden="true"
              />
              <span className="hidden max-w-[120px] truncate sm:inline">
                {activeProfile ? activeProfile.name : "Setup API"}
              </span>
              <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </button>
          </div>
        </header>

        <UrlInputBar onUrl={handleUrl} onFiles={handleFiles} loading={Boolean(loading)} />

        {error && (
          <div className="mx-auto max-w-5xl px-3 sm:px-4">
            <div
              role="alert"
              className="mb-3 flex flex-wrap items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm sm:gap-3"
              style={{
                background: "var(--danger-bg)",
                borderColor: "var(--danger-border)",
                color: "var(--danger-text)",
              }}
            >
              <span className="min-w-0 flex-1 break-words">{error}</span>
              <div className="flex flex-wrap items-center gap-2">
                {mode === "manga" && manga && !translatingManga && manga.pages.some((p) => p.status !== "done") && (
                  <button
                    type="button"
                    className="themed-btn px-2.5 py-1 text-xs"
                    onClick={handleRetryFailedPages}
                  >
                    Retry failed
                  </button>
                )}
                <button
                  type="button"
                  className="themed-btn px-2.5 py-1 text-xs"
                  onClick={() => setSettingsOpen(true)}
                >
                  Settings
                </button>
                <button
                  type="button"
                  className="themed-btn px-2.5 py-1 text-xs"
                  onClick={() => setError(null)}
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        )}

        {loading && !manga && (
          <div className="mx-auto max-w-5xl px-3 sm:px-4">
            <p aria-live="polite" className="mb-3 text-xs" style={{ color: "var(--text-secondary)" }}>
              {loading}
            </p>
          </div>
        )}

        <main className="pb-[env(safe-area-inset-bottom)]">
          {mode === "novel" && chapter && (
            <NovelReader
              chapter={chapter}
              onChange={setChapter}
              onNavigate={(url) => handleUrl(url, "novel")}
              onOpenGlossary={() => setGlossaryFor(chapter.seriesKey)}
            />
          )}
          {mode === "novel" && !chapter && !loading && (
            <div className="mx-auto max-w-2xl px-3 py-8 sm:px-4 sm:py-12">
              <div className="themed-card space-y-5 rounded-2xl p-5 shadow-sm sm:p-7">
                <div className="space-y-2 text-center">
                  <h2 className="text-lg font-semibold tracking-tight sm:text-xl">Ready to read novels</h2>
                  <p className="text-sm leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                    Paste any novel chapter URL above for bilingual, side-by-side, or translated-only reading with your own LLM endpoint.
                  </p>
                </div>
                <ol
                  className="grid grid-cols-1 gap-2.5 text-left text-xs sm:grid-cols-3"
                  style={{ color: "var(--text-secondary)" }}
                >
                  <li className="rounded-xl border p-3" style={{ borderColor: "var(--surface-border)", background: "var(--surface-bg)" }}>
                    <span className="font-semibold" style={{ color: "var(--text-primary)" }}>1. Connect API</span>
                    <p className="mt-1">Add OpenAI, OpenRouter, Gemini, Ollama, or LM Studio in Settings.</p>
                  </li>
                  <li className="rounded-xl border p-3" style={{ borderColor: "var(--surface-border)", background: "var(--surface-bg)" }}>
                    <span className="font-semibold" style={{ color: "var(--text-primary)" }}>2. Paste chapter URL</span>
                    <p className="mt-1">Translations run locally in your browser and cache for offline re-reading.</p>
                  </li>
                  <li className="rounded-xl border p-3" style={{ borderColor: "var(--surface-border)", background: "var(--surface-bg)" }}>
                    <span className="font-semibold" style={{ color: "var(--text-primary)" }}>3. Tailor your view</span>
                    <p className="mt-1">Switch layouts, fonts, themes, and series glossary terms anytime.</p>
                  </li>
                </ol>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {!activeProfile && (
                    <button
                      type="button"
                      className="themed-btn-primary px-4 py-2 text-sm"
                      onClick={() => setSettingsOpen(true)}
                    >
                      Configure API profile
                    </button>
                  )}
                  <button
                    type="button"
                    className="themed-btn px-4 py-2 text-sm"
                    onClick={() => setMode("manga")}
                  >
                    Switch to Manga
                  </button>
                </div>
                <p className="hidden text-center text-[11px] sm:block" style={{ color: "var(--text-secondary)" }}>
                  Shortcuts: press <kbd className="rounded border px-1 font-mono" style={{ borderColor: "var(--surface-border)" }}>[</kbd> /{" "}
                  <kbd className="rounded border px-1 font-mono" style={{ borderColor: "var(--surface-border)" }}>]</kbd> for previous / next chapter
                </p>
              </div>
            </div>
          )}

          {mode === "manga" && manga && (
            <div
              className={`mx-auto max-w-4xl pb-20 pt-1 sm:pt-2 ${
                settings.mangaLayout === "webtoon" ? "px-0 sm:px-4" : "px-2 sm:px-4"
              }`}
            >
              <div
                className={`mb-2 sm:mb-3 sm:px-0 ${settings.mangaLayout === "webtoon" ? "px-2" : "px-0"}`}
              >
                <div className="themed-card space-y-2.5 rounded-xl p-2.5 shadow-sm sm:p-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                    <h2 className="mr-auto min-w-0 break-words text-sm font-semibold tracking-tight sm:text-lg">
                      {manga.title}
                    </h2>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:gap-2">
                      <button
                        type="button"
                        className="themed-btn px-2.5 py-1 text-xs"
                        onClick={() => setGlossaryFor(manga.seriesKey ?? mangaSeriesKey(manga.url))}
                      >
                        Glossary
                      </button>
                      <button
                        type="button"
                        className="themed-btn px-2.5 py-1 text-xs"
                        disabled={!manga.prevUrl}
                        onClick={() => {
                          if (!manga.prevUrl) return;
                          window.scrollTo({ top: 0 });
                          handleUrl(manga.prevUrl, "manga");
                        }}
                      >
                        ← Prev
                      </button>
                      <button
                        type="button"
                        className="themed-btn px-2.5 py-1 text-xs"
                        disabled={!manga.nextUrl}
                        onClick={() => {
                          if (!manga.nextUrl) return;
                          window.scrollTo({ top: 0 });
                          handleUrl(manga.nextUrl, "manga");
                        }}
                      >
                        Next →
                      </button>
                    </div>
                  </div>

                  <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-0.5 text-xs sm:flex-wrap sm:overflow-visible sm:pb-0">
                    <div
                      role="group"
                      aria-label="Manga layout"
                      className="flex shrink-0 overflow-hidden rounded-lg border"
                      style={{ borderColor: "var(--surface-border)" }}
                    >
                      {(["webtoon", "paged", "single"] as MangaLayout[]).map((l) => (
                        <button
                          key={l}
                          type="button"
                          aria-pressed={settings.mangaLayout === l}
                          className="whitespace-nowrap px-2.5 py-1 capitalize transition"
                          style={
                            settings.mangaLayout === l
                              ? { background: "var(--accent)", color: "#fff" }
                              : { color: "var(--text-secondary)" }
                          }
                          onClick={() => update({ mangaLayout: l })}
                        >
                          {l}
                        </button>
                      ))}
                    </div>

                    <div
                      role="group"
                      aria-label="Overlay style"
                      className="flex shrink-0 overflow-hidden rounded-lg border"
                      style={{ borderColor: "var(--surface-border)" }}
                    >
                      {(
                        [
                          { id: "clean", label: "Clean" },
                          { id: "subtle", label: "Subtle" },
                          { id: "original", label: "Original" },
                        ] as { id: OverlayStyle; label: string }[]
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={settings.overlayStyle === opt.id}
                          className="whitespace-nowrap px-2.5 py-1 transition"
                          style={
                            settings.overlayStyle === opt.id
                              ? { background: "var(--accent)", color: "#fff" }
                              : { color: "var(--text-secondary)" }
                          }
                          onClick={() => update({ overlayStyle: opt.id })}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    <div
                      className="flex shrink-0 items-center overflow-hidden rounded-lg border"
                      style={{ borderColor: "var(--surface-border)" }}
                      title="Overlay text size scale"
                    >
                      <button
                        type="button"
                        aria-label="Decrease overlay text size"
                        className="px-2 py-1 transition hover:bg-[var(--surface-muted)] disabled:opacity-40"
                        disabled={settings.overlayFontScale <= 0.85}
                        onClick={() =>
                          update({
                            overlayFontScale: Math.max(0.85, Number((settings.overlayFontScale - 0.1).toFixed(2))),
                          })
                        }
                      >
                        A−
                      </button>
                      <span
                        className="px-1.5 text-[11px] tabular-nums"
                        style={{ color: "var(--text-secondary)" }}
                      >
                        {Math.round(settings.overlayFontScale * 100)}%
                      </span>
                      <button
                        type="button"
                        aria-label="Increase overlay text size"
                        className="px-2 py-1 transition hover:bg-[var(--surface-muted)] disabled:opacity-40"
                        disabled={settings.overlayFontScale >= 1.5}
                        onClick={() =>
                          update({
                            overlayFontScale: Math.min(1.5, Number((settings.overlayFontScale + 0.1).toFixed(2))),
                          })
                        }
                      >
                        A+
                      </button>
                    </div>

                    <button
                      type="button"
                      aria-pressed={settings.lowMemoryMode}
                      title="Low memory mode: smaller canvas/upload caps, tight lazy buffer, sequential loading"
                      className="shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs transition"
                      style={
                        settings.lowMemoryMode
                          ? { background: "var(--accent)", borderColor: "var(--accent)", color: "#fff" }
                          : { borderColor: "var(--surface-border)", color: "var(--text-secondary)" }
                      }
                      onClick={() => update({ lowMemoryMode: !settings.lowMemoryMode })}
                    >
                      Low mem
                    </button>

                    <button
                      type="button"
                      aria-pressed={settings.autoTranslate}
                      title="Auto-translate on load: click to switch between automatic and manual translation"
                      className="shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs transition"
                      style={
                        settings.autoTranslate
                          ? { background: "var(--accent)", borderColor: "var(--accent)", color: "#fff" }
                          : { borderColor: "var(--surface-border)", color: "var(--text-secondary)" }
                      }
                      onClick={() => update({ autoTranslate: !settings.autoTranslate })}
                    >
                      Auto
                    </button>

                    <div className="flex shrink-0 items-center gap-2 sm:ml-auto">
                      {translatingManga ? (
                        <button type="button" className="themed-btn whitespace-nowrap px-2.5 py-1 text-xs" onClick={stopMangaWork}>
                          Stop
                        </button>
                      ) : (
                        <>
                          {manga.pages.some((p) => p.status !== "done") && (
                            <button
                              type="button"
                              className="themed-btn-primary whitespace-nowrap px-2.5 py-1 text-xs"
                              onClick={handleRetryFailedPages}
                            >
                              {manga.pages.every((p) => p.status !== "done")
                                ? "Translate"
                                : "Translate remaining"}
                            </button>
                          )}
                          {manga.pages.some((p) => p.status === "done") && (
                            <button
                              type="button"
                              className="themed-btn whitespace-nowrap px-2.5 py-1 text-xs"
                              onClick={handleRetranslateChapter}
                            >
                              ↻ Re-translate
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {mangaProgress && (
                    <div className="flex items-center gap-3 text-[11px]" style={{ color: "var(--text-secondary)" }}>
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full" style={{ background: "var(--surface-muted)" }}>
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{ width: `${progressPct}%`, background: "var(--accent)" }}
                        />
                      </div>
                      <span className="shrink-0 tabular-nums">
                        {mangaProgress.translated}/{mangaProgress.total} done
                        <span className="hidden sm:inline">
                          {" "}· Loaded {mangaProgress.downloaded}/{mangaProgress.total}
                        </span>
                        {mangaProgress.failed > 0 ? ` · ${mangaProgress.failed} failed` : ""}
                        {translatingManga ? "…" : ""}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {settings.mangaLayout === "single" ? (
                <MangaSingleReader
                  pages={manga.pages}
                  pageIndex={singlePageIndex}
                  onPageChange={setSinglePageIndex}
                  readingDirection={settings.readingDirection}
                  onToggleDirection={() =>
                    update({ readingDirection: settings.readingDirection === "ltr" ? "rtl" : "ltr" })
                  }
                  overlayStyle={settings.overlayStyle}
                  fontScale={settings.overlayFontScale}
                  lowMemory={settings.lowMemoryMode}
                  prevChapterUrl={manga.prevUrl}
                  nextChapterUrl={manga.nextUrl}
                  onNavigateChapter={(target) => {
                    window.scrollTo({ top: 0 });
                    handleUrl(target, "manga");
                  }}
                  onBubbleChange={handleBubbleChange}
                  onBubbleRemove={handleBubbleRemove}
                  onBubbleAdd={handleBubbleAdd}
                  onRetranslatePage={handleRetranslatePage}
                />
              ) : (
                <div className={settings.mangaLayout === "webtoon" ? "mx-auto max-w-[820px] overflow-hidden shadow-md sm:rounded-lg" : ""}>
                  {manga.pages.map((page) => (
                    <MangaCanvas
                      key={page.id}
                      page={page}
                      layout={settings.mangaLayout}
                      overlayStyle={settings.overlayStyle}
                      fontScale={settings.overlayFontScale}
                      lowMemory={settings.lowMemoryMode}
                      onBubbleChange={handleBubbleChange}
                      onBubbleRemove={handleBubbleRemove}
                      onBubbleAdd={handleBubbleAdd}
                      onRetranslatePage={handleRetranslatePage}
                    />
                  ))}
                </div>
              )}

              {(manga.prevUrl || manga.nextUrl) && (
                <div className="mt-6 flex flex-wrap items-center justify-between gap-3 px-3 sm:px-1">
                  <button
                    type="button"
                    className="themed-btn px-4 py-2 text-sm"
                    disabled={!manga.prevUrl}
                    onClick={() => {
                      if (!manga.prevUrl) return;
                      window.scrollTo({ top: 0 });
                      handleUrl(manga.prevUrl, "manga");
                    }}
                  >
                    <span className="sm:hidden">← Prev</span>
                    <span className="hidden sm:inline">← Previous chapter</span>
                  </button>
                  <button
                    type="button"
                    className="themed-btn-primary px-4 py-2 text-sm"
                    disabled={!manga.nextUrl}
                    onClick={() => {
                      if (!manga.nextUrl) return;
                      window.scrollTo({ top: 0 });
                      handleUrl(manga.nextUrl, "manga");
                    }}
                  >
                    <span className="sm:hidden">Next →</span>
                    <span className="hidden sm:inline">Next chapter →</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {mode === "manga" && !manga && !loading && (
            <div className="mx-auto max-w-2xl px-3 py-8 sm:px-4 sm:py-12">
              <div className="themed-card space-y-5 rounded-2xl p-5 shadow-sm sm:p-7">
                <div className="space-y-2 text-center">
                  <h2 className="text-lg font-semibold tracking-tight sm:text-xl">
                    Ready to translate manga &amp; webtoons
                  </h2>
                  <p className="text-sm leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                    Paste a chapter URL (including <code>ts_reader</code> sites) or upload a CBZ archive or image files above.
                  </p>
                </div>
                <ol
                  className="grid grid-cols-1 gap-2.5 text-left text-xs sm:grid-cols-3"
                  style={{ color: "var(--text-secondary)" }}
                >
                  <li className="rounded-xl border p-3" style={{ borderColor: "var(--surface-border)", background: "var(--surface-bg)" }}>
                    <span className="font-semibold" style={{ color: "var(--text-primary)" }}>1. Vision model</span>
                    <p className="mt-1">Choose a vision-capable model (e.g. Gemini Flash, GPT-4o, Qwen-VL).</p>
                  </li>
                  <li className="rounded-xl border p-3" style={{ borderColor: "var(--surface-border)", background: "var(--surface-bg)" }}>
                    <span className="font-semibold" style={{ color: "var(--text-primary)" }}>2. Load pages</span>
                    <p className="mt-1">Open via URL, drag &amp; drop a CBZ/ZIP, or select images from your device.</p>
                  </li>
                  <li className="rounded-xl border p-3" style={{ borderColor: "var(--surface-border)", background: "var(--surface-bg)" }}>
                    <span className="font-semibold" style={{ color: "var(--text-primary)" }}>3. Tap to edit</span>
                    <p className="mt-1">Use Webtoon, Paged, or Single mode. Tap any bubble to adjust text or box.</p>
                  </li>
                </ol>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {!activeProfile?.visionModel?.trim() && (
                    <button
                      type="button"
                      className="themed-btn-primary px-4 py-2 text-sm"
                      onClick={() => setSettingsOpen(true)}
                    >
                      Select a Vision / OCR model
                    </button>
                  )}
                  <button
                    type="button"
                    className="themed-btn px-4 py-2 text-sm"
                    onClick={() => setMode("novel")}
                  >
                    Switch to Novel
                  </button>
                </div>
                <p className="hidden text-center text-[11px] sm:block" style={{ color: "var(--text-secondary)" }}>
                  Shortcuts: <kbd className="rounded border px-1 font-mono" style={{ borderColor: "var(--surface-border)" }}>←</kbd> /{" "}
                  <kbd className="rounded border px-1 font-mono" style={{ borderColor: "var(--surface-border)" }}>→</kbd> pages in Single mode ·{" "}
                  <kbd className="rounded border px-1 font-mono" style={{ borderColor: "var(--surface-border)" }}>[</kbd> /{" "}
                  <kbd className="rounded border px-1 font-mono" style={{ borderColor: "var(--surface-border)" }}>]</kbd> chapters
                </p>
              </div>
            </div>
          )}
        </main>

        {scrolled && (
          <button
            type="button"
            aria-label="Go to top"
            className="themed-card fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] right-[max(1rem,env(safe-area-inset-right))] z-30 rounded-full px-3.5 py-2 text-xs font-medium shadow-lg transition hover:bg-[var(--surface-muted)] sm:hover:scale-105"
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
