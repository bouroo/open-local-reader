import { useEffect } from "react";
import type { Chapter } from "@/types";
import { useSettings } from "@/settingsContext";
import { useTranslateChapter } from "@/hooks/useTranslateChapter";
import { ensureFontLoaded } from "@/services/fontLoader";
import { resolveFontFamily } from "@/utils/googleFonts";

interface Props {
  chapter: Chapter;
  onChange: (chapter: Chapter) => void;
  onNavigate: (url: string) => void;
  onOpenGlossary: () => void;
}

export default function NovelReader({ chapter, onChange, onNavigate, onOpenGlossary }: Props) {
  const { settings, activeProfile } = useSettings();
  const { translating, error, translatedCount, total, retry, cancel, retranslate } = useTranslateChapter(
    chapter,
    settings,
    activeProfile,
    onChange,
  );

  const fontFamily = resolveFontFamily(settings.fontFamily);

  useEffect(() => {
    ensureFontLoaded(settings.fontFamily);
  }, [settings.fontFamily]);

  const pct = total > 0 ? Math.round((translatedCount / total) * 100) : 0;

  return (
    <article
      className="mx-auto w-full max-w-4xl px-4 pb-20 pt-4"
      style={{ fontSize: settings.fontSize, fontFamily }}
    >
      <header
        className="mb-5 space-y-3 border-b pb-4"
        style={{ borderColor: "var(--surface-border)" }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-xl font-semibold tracking-tight">{chapter.title}</h2>
          <button type="button" className="themed-btn px-2.5 py-1 text-xs" onClick={onOpenGlossary}>
            Glossary
          </button>
          {translating ? (
            <button type="button" className="themed-btn px-2.5 py-1 text-xs" onClick={cancel}>
              Stop
            </button>
          ) : (
            <button
              type="button"
              className="themed-btn px-2.5 py-1 text-xs"
              onClick={retranslate}
            >
              Re-translate
            </button>
          )}
          <button
            type="button"
            className="themed-btn px-2.5 py-1 text-xs"
            disabled={!chapter.prevUrl}
            onClick={() => {
              if (!chapter.prevUrl) return;
              window.scrollTo({ top: 0 });
              onNavigate(chapter.prevUrl);
            }}
          >
            ← Prev
          </button>
          <button
            type="button"
            className="themed-btn px-2.5 py-1 text-xs"
            disabled={!chapter.nextUrl}
            onClick={() => {
              if (!chapter.nextUrl) return;
              window.scrollTo({ top: 0 });
              onNavigate(chapter.nextUrl);
            }}
          >
            Next →
          </button>
        </div>

        <div className="flex items-center gap-3 text-xs" style={{ color: "var(--text-secondary)" }}>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full" style={{ background: "var(--surface-muted)" }}>
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{ width: `${pct}%`, background: "var(--accent)" }}
            />
          </div>
          <span className="shrink-0 tabular-nums">
            {translatedCount}/{total} paragraphs ({pct}%){translating ? "…" : ""}
          </span>
        </div>
      </header>

      {error && (
        <div
          className="mb-5 flex items-center gap-3 rounded-lg border px-3.5 py-2.5 text-sm"
          style={{
            background: "var(--danger-bg)",
            borderColor: "var(--danger-border)",
            color: "var(--danger-text)",
          }}
        >
          <span className="min-w-0 flex-1 break-words">{error}</span>
          <button type="button" className="themed-btn shrink-0 px-2.5 py-1 text-xs" onClick={retry}>
            Retry
          </button>
        </div>
      )}

      <div className="space-y-5 leading-[1.8]">
        {chapter.paragraphs.map((p) => {
          const source = p.sourceHtml ? (
            <span dangerouslySetInnerHTML={{ __html: p.sourceHtml }} />
          ) : (
            <span>{p.source}</span>
          );
          const translation = p.translation ?? (translating ? "…" : "");
          if (settings.viewMode === "translated") {
            return (
              <p key={p.id} dir="auto" className="min-h-[1em]">
                {translation}
              </p>
            );
          }
          if (settings.viewMode === "side-by-side") {
            return (
              <div
                key={p.id}
                className="grid grid-cols-1 gap-3 rounded-lg px-2 py-1 transition hover:bg-[var(--surface-muted)]/60 sm:grid-cols-2 sm:gap-6"
              >
                <p
                  dir="auto"
                  className="text-[0.9em] sm:border-r sm:pr-5"
                  style={{ color: "var(--text-secondary)", borderColor: "var(--surface-border)" }}
                >
                  {source}
                </p>
                <p dir="auto">{translation}</p>
              </div>
            );
          }
          return (
            <div key={p.id} className="space-y-1.5 rounded-lg px-2 py-1 transition hover:bg-[var(--surface-muted)]/50">
              <p dir="auto" className="text-[0.86em]" style={{ color: "var(--text-secondary)" }}>
                {source}
              </p>
              <p dir="auto" className="min-h-[1em]">
                {translation}
              </p>
            </div>
          );
        })}
      </div>

      {(chapter.prevUrl || chapter.nextUrl) && (
        <div
          className="mt-10 flex items-center justify-between border-t pt-5"
          style={{ borderColor: "var(--surface-border)" }}
        >
          <button
            type="button"
            className="themed-btn px-4 py-2 text-sm"
            disabled={!chapter.prevUrl}
            onClick={() => {
              if (!chapter.prevUrl) return;
              window.scrollTo({ top: 0 });
              onNavigate(chapter.prevUrl);
            }}
          >
            ← Previous chapter
          </button>
          <button
            type="button"
            className="themed-btn-primary px-4 py-2 text-sm"
            disabled={!chapter.nextUrl}
            onClick={() => {
              if (!chapter.nextUrl) return;
              window.scrollTo({ top: 0 });
              onNavigate(chapter.nextUrl);
            }}
          >
            Next chapter →
          </button>
        </div>
      )}
    </article>
  );
}
