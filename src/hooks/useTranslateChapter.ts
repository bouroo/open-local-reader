import { useCallback, useEffect, useRef, useState } from "react";
import type { Chapter, Paragraph, Profile, Settings } from "@/types";
import { chatText, isFatalLlmError } from "@/services/llmClient";
import { buildNovelSystemPrompt, buildNovelUserPrompt, parseNovelResponse } from "@/prompts/novelPrompt";
import { loadGlossary, putChapter } from "@/services/storage";
import { errorMessage } from "@/utils/errorMessage";
import { mapLimit } from "@/utils/mapLimit";

const MAX_CHUNK_PARAGRAPHS = 20;
const MAX_CHUNK_CHARS = 5000;

interface PendingEntry {
  index: number;
  paragraph: Paragraph;
}

function chunkPending(entries: PendingEntry[]): PendingEntry[][] {
  const chunks: PendingEntry[][] = [];
  let current: PendingEntry[] = [];
  let chars = 0;
  for (const entry of entries) {
    if (
      current.length > 0 &&
      (current.length >= MAX_CHUNK_PARAGRAPHS || chars + entry.paragraph.source.length > MAX_CHUNK_CHARS)
    ) {
      chunks.push(current);
      current = [];
      chars = 0;
    }
    current.push(entry);
    chars += entry.paragraph.source.length;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

async function translateChunkWithFallback(
  profile: Profile,
  system: string,
  items: Paragraph[],
  signal: AbortSignal,
): Promise<string[]> {
  const raw = await chatText(
    profile,
    [
      { role: "system", content: system },
      { role: "user", content: buildNovelUserPrompt(items, 0) },
    ],
    { signal },
  );
  try {
    return parseNovelResponse(raw, items);
  } catch (err) {
    if (items.length <= 1 || !(err instanceof Error) || err.message !== "Translation count mismatch") {
      throw err;
    }
    // Split mismatched chunk in half and translate each side for reliable alignment.
    const mid = Math.ceil(items.length / 2);
    const left = await translateChunkWithFallback(profile, system, items.slice(0, mid), signal);
    const right = await translateChunkWithFallback(profile, system, items.slice(mid), signal);
    return [...left, ...right];
  }
}

export function useTranslateChapter(
  chapter: Chapter | null,
  settings: Settings,
  profile: Profile | undefined,
  onChange: (chapter: Chapter) => void,
) {
  const [translating, setTranslating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [forceToken, setForceToken] = useState(0);
  const forceRef = useRef(false);
  const manualRef = useRef(false);
  const chapterRef = useRef<Chapter | null>(chapter);
  const onChangeRef = useRef(onChange);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    chapterRef.current = chapter;
  }, [chapter]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    const initial = chapterRef.current;
    if (!initial) return;
    const force = forceRef.current;
    const manual = manualRef.current;
    forceRef.current = false;
    manualRef.current = false;
    if (!settings.autoTranslate && !force && !manual) return;
    const startChapter: Chapter = force
      ? { ...initial, paragraphs: initial.paragraphs.map((p) => ({ ...p, translation: undefined })) }
      : initial;
    const pending = startChapter.paragraphs
      .map((paragraph, index) => ({ index, paragraph }))
      .filter((entry) => !entry.paragraph.translation);
    if (pending.length === 0 || !profile) return;

    const controller = new AbortController();
    abortRef.current = controller;
    let cancelled = false;
    let fatalError: string | null = null;
    const glossary = loadGlossary(startChapter.seriesKey).entries;
    const system = buildNovelSystemPrompt(
      settings.sourceLanguage,
      settings.targetLanguage,
      glossary,
      startChapter.title,
    );
    let working = startChapter;

    const run = async () => {
      await Promise.resolve();
      if (cancelled) return;
      setError(null);
      setTranslating(true);
      if (force) onChangeRef.current(startChapter);
      try {
        const chunks = chunkPending(pending);
        const concurrency = Math.max(1, Math.min(4, settings.concurrency || 2));
        await mapLimit(chunks, concurrency, async (chunk) => {
          if (controller.signal.aborted || fatalError) return;
          const items = chunk.map((entry) => entry.paragraph);
          try {
            const translated = await translateChunkWithFallback(profile, system, items, controller.signal);
            if (controller.signal.aborted) return;
            const byIndex = new Map(chunk.map((entry, i) => [entry.index, translated[i]]));
            working = {
              ...working,
              paragraphs: working.paragraphs.map((p, i) => {
                const t = byIndex.get(i);
                return t === undefined ? p : { ...p, translation: t };
              }),
            };
            onChangeRef.current(working);
            void putChapter(working);
          } catch (err) {
            if (err instanceof DOMException && err.name === "AbortError") return;
            const msg = errorMessage(err);
            setError(msg);
            if (isFatalLlmError(err)) {
              fatalError = msg;
              controller.abort();
            }
          }
        });
        if (!controller.signal.aborted) await putChapter(working);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(errorMessage(err));
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        if (!cancelled) setTranslating(false);
      }
    };

    void run();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    chapter?.id,
    attempt,
    forceToken,
    profile,
    settings.sourceLanguage,
    settings.targetLanguage,
    settings.concurrency,
    settings.autoTranslate,
  ]);

  const retry = useCallback(() => {
    if (!profile) {
      setError("Add an API profile in Settings to translate this chapter.");
      return;
    }
    manualRef.current = true;
    setAttempt((n) => n + 1);
  }, [profile]);
  const cancel = useCallback(() => {
    abortRef.current?.abort();
    setTranslating(false);
  }, []);
  const retranslate = useCallback(() => {
    if (!profile) {
      setError("Add an API profile in Settings to translate this chapter.");
      return;
    }
    forceRef.current = true;
    setForceToken((n) => n + 1);
  }, [profile]);
  const total = chapter?.paragraphs.length ?? 0;
  const translatedCount = chapter
    ? chapter.paragraphs.filter((p) => p.translation !== undefined).length
    : 0;
  const derivedError =
    error ??
    (settings.autoTranslate && !profile && total > translatedCount
      ? "Add an API profile in Settings to translate this chapter."
      : null);

  return { translating, error: derivedError, translatedCount, total, retry, cancel, retranslate };
}
