import { useEffect } from "react";
import type { Chapter, Settings } from "@/types";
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

const VIEW_MODES: { id: Settings["viewMode"]; label: string; shortLabel: string }[] = [
  { id: "bilingual", label: "Bilingual", shortLabel: "Bilingual" },
  { id: "translated", label: "Translated", shortLabel: "Target" },
  { id: "side-by-side", label: "Side by side", shortLabel: "Split" },
];

export default function NovelReader({ chapter, onChange, onNavigate, onOpenGlossary }: Props) {
  const { settings, update, activeProfile } = useSettings();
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
  const maxWidthClass = settings.viewMode === "side-by-side" ? "max-w-5xl" : "max-w-3xl";

  return (
    <article
      className={`mx-auto w-full px-4 pb-20 pt-3 sm:px-6 sm:pt-4 ${maxWidthClass}`}
      style={{ fontSize: settings.fontSize, fontFamily }}
    >
      <header
        className="mb-5 space-y-3 border-b pb-4"
        style={{ borderColor: "var(--surface-border)" }}
      >
        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
          <h2 className="mr-auto min-w-0 break-words text-lg font-semibold leading-snug tracking-tight sm:text-xl">
            {chapter.title}
          </h2>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:gap-2">
            <button type="button" className="themed-btn px-2.5 py-1 text-xs" onClick={onOpenGlossary}>
              Glossary
            </button>
            <button
              type="button"
              aria-pressed={settings.autoTranslate}
              title="Auto-translate on load: click to switch between automatic and manual translation"
              className="whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs transition"
              style={
                settings.autoTranslate
                  ? { background: "var(--accent)", borderColor: "var(--accent)", color: "#fff" }
                  : { borderColor: "var(--surface-border)", color: "var(--text-secondary)" }
              }
              onClick={() => update({ autoTranslate: !settings.autoTranslate })}
            >
              Auto
            </button>
            {translating ? (
              <button type="button" className="themed-btn px-2.5 py-1 text-xs" onClick={cancel}>
                Stop
              </button>
            ) : (
              <>
                {translatedCount < total && (
                  <button
                    type="button"
                    className="themed-btn-primary whitespace-nowrap px-2.5 py-1 text-xs"
                    onClick={retry}
                  >
                    {translatedCount === 0 ? "Translate" : "Translate remaining"}
                  </button>
                )}
                {translatedCount > 0 && (
                  <button
                    type="button"
                    className="themed-btn whitespace-nowrap px-2.5 py-1 text-xs"
                    onClick={retranslate}
                  >
                    Re-translate
                  </button>
                )}
              </>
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
        </div>

        <div
          className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-0.5 text-xs sm:flex-wrap sm:overflow-visible sm:pb-0"
          style={{ fontFamily: "ui-sans-serif, system-ui, sans-serif" }}
        >
          <div
            role="group"
            aria-label="Novel view mode"
            className="flex shrink-0 overflow-hidden rounded-lg border"
            style={{ borderColor: "var(--surface-border)", background: "var(--surface-card)" }}
          >
            {VIEW_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                aria-pressed={settings.viewMode === m.id}
                className="whitespace-nowrap px-2.5 py-1 transition"
                style={
                  settings.viewMode === m.id
                    ? { background: "var(--accent)", color: "#ffffff" }
                    : { color: "var(--text-secondary)" }
                }
                onClick={() => update({ viewMode: m.id })}
              >
                <span className="sm:hidden">{m.shortLabel}</span>
                <span className="hidden sm:inline">{m.label}</span>
              </button>
            ))}
          </div>

          <div
            className="flex shrink-0 items-center overflow-hidden rounded-lg border"
            style={{ borderColor: "var(--surface-border)", background: "var(--surface-card)" }}
            title="Novel font size"
          >
            <button
              type="button"
              aria-label="Decrease font size"
              className="px-2.5 py-1 transition hover:bg-[var(--surface-muted)] disabled:opacity-40"
              disabled={settings.fontSize <= 14}
              onClick={() => update({ fontSize: Math.max(14, settings.fontSize - 1) })}
            >
              A−
            </button>
            <span
              className="px-1.5 text-[11px] tabular-nums"
              style={{ color: "var(--text-secondary)" }}
            >
              {settings.fontSize}px
            </span>
            <button
              type="button"
              aria-label="Increase font size"
              className="px-2.5 py-1 transition hover:bg-[var(--surface-muted)] disabled:opacity-40"
              disabled={settings.fontSize >= 28}
              onClick={() => update({ fontSize: Math.min(28, settings.fontSize + 1) })}
            >
              A+
            </button>
          </div>

          <div
            className="ml-auto flex min-w-[140px] flex-1 items-center gap-2.5 text-[11px]"
            style={{ color: "var(--text-secondary)" }}
          >
            <div className="h-1.5 flex-1 overflow-hidden rounded-full" style={{ background: "var(--surface-muted)" }}>
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{ width: `${pct}%`, background: "var(--accent)" }}
              />
            </div>
            <span className="shrink-0 tabular-nums">
              {translatedCount}/{total} ({pct}%){translating ? "…" : ""}
            </span>
          </div>
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="mb-5 flex flex-wrap items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-sm"
          style={{
            background: "var(--danger-bg)",
            borderColor: "var(--danger-border)",
            color: "var(--danger-text)",
            fontFamily: "ui-sans-serif, system-ui, sans-serif",
          }}
        >
          <span className="min-w-0 flex-1 break-words">{error}</span>
          <button type="button" className="themed-btn shrink-0 px-2.5 py-1 text-xs" onClick={retry}>
            Retry
          </button>
        </div>
      )}

      <div className="space-y-5 leading-[1.8] sm:space-y-6">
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
                className="grid grid-cols-1 gap-3 rounded-lg px-2 py-1.5 transition hover:bg-[var(--surface-muted)]/60 md:grid-cols-2 md:gap-6"
              >
                <p
                  dir="auto"
                  className="text-[0.9em] md:border-r md:pr-5"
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
          className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t pt-5"
          style={{ borderColor: "var(--surface-border)", fontFamily: "ui-sans-serif, system-ui, sans-serif" }}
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
            <span className="sm:hidden">← Prev</span>
            <span className="hidden sm:inline">← Previous chapter</span>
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
            <span className="sm:hidden">Next →</span>
            <span className="hidden sm:inline">Next chapter →</span>
          </button>
        </div>
      )}
    </article>
  );
}
