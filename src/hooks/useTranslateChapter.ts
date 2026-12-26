import { useCallback, useEffect, useRef, useState } from "react";
import type { Chapter, Paragraph, Profile, Settings } from "@/types";
import { chatText } from "@/services/llmClient";
import { buildNovelSystemPrompt, buildNovelUserPrompt, parseNovelResponse } from "@/prompts/novelPrompt";
import { loadGlossary, putChapter } from "@/services/storage";
import { errorMessage } from "@/utils/errorMessage";

const MAX_CHUNK_PARAGRAPHS = 25;
const MAX_CHUNK_CHARS = 6000;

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
  const chapterRef = useRef<Chapter | null>(chapter);
  const onChangeRef = useRef(onChange);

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
    forceRef.current = false;
    const startChapter: Chapter = force
      ? { ...initial, paragraphs: initial.paragraphs.map((p) => ({ ...p, translation: undefined })) }
      : initial;
    const pending = startChapter.paragraphs
      .map((paragraph, index) => ({ index, paragraph }))
      .filter((entry) => !entry.paragraph.translation);
    if (pending.length === 0 || !profile) return;

    const controller = new AbortController();
    let cancelled = false;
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
        for (const chunk of chunkPending(pending)) {
          if (controller.signal.aborted) return;
          const items = chunk.map((entry) => entry.paragraph);
          const raw = await chatText(
            profile,
            [
              { role: "system", content: system },
              { role: "user", content: buildNovelUserPrompt(items, 0) },
            ],
            { signal: controller.signal },
          );
          const translated = parseNovelResponse(raw, items);
          const byIndex = new Map(chunk.map((entry, i) => [entry.index, translated[i]]));
          working = {
            ...working,
            paragraphs: working.paragraphs.map((p, i) => {
              const t = byIndex.get(i);
              return t === undefined ? p : { ...p, translation: t };
            }),
          };
          onChangeRef.current(working);
        }
        if (!controller.signal.aborted) await putChapter(working);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(errorMessage(err));
      } finally {
        if (!controller.signal.aborted) setTranslating(false);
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
  ]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const retranslate = useCallback(() => {
    forceRef.current = true;
    setForceToken((n) => n + 1);
  }, []);
  const total = chapter?.paragraphs.length ?? 0;
  const translatedCount = chapter
    ? chapter.paragraphs.filter((p) => p.translation !== undefined).length
    : 0;
  const derivedError =
    error ?? (!profile && total > translatedCount ? "Add an API profile in Settings to translate this chapter." : null);

  return { translating, error: derivedError, translatedCount, total, retry, retranslate };
}
