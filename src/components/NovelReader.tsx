import type { Chapter } from "@/types";
import { useSettings } from "@/settingsContext";
import { useTranslateChapter } from "@/hooks/useTranslateChapter";

interface Props {
  chapter: Chapter;
  onChange: (chapter: Chapter) => void;
  onNavigate: (url: string) => void;
  onOpenGlossary: () => void;
}

export default function NovelReader({ chapter, onChange, onNavigate, onOpenGlossary }: Props) {
  const { settings, activeProfile } = useSettings();
  const { translating, error, translatedCount, total, retry, retranslate } = useTranslateChapter(
    chapter,
    settings,
    activeProfile,
    onChange,
  );

  const fontFamily =
    settings.fontFamily === "sarabun"
      ? "var(--font-sarabun)"
      : settings.fontFamily === "sans"
        ? "ui-sans-serif, system-ui, sans-serif"
        : "ui-serif, Georgia, serif";

  return (
    <article
      className="mx-auto w-full max-w-4xl px-4 pb-16 pt-4"
      style={{ fontSize: settings.fontSize, fontFamily }}
    >
      <header className="mb-4 flex flex-wrap items-center gap-2 border-b border-neutral-200 pb-3 dark:border-neutral-800">
        <h2 className="mr-auto text-xl font-semibold">{chapter.title}</h2>
        <span className="text-xs opacity-70">
          Translated {translatedCount}/{total} paragraphs
          {translating ? "…" : ""}
        </span>
        <button
          type="button"
          className="rounded border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800"
          onClick={onOpenGlossary}
        >
          Glossary
        </button>
        <button
          type="button"
          className="rounded border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"
          disabled={translating}
          onClick={retranslate}
        >
          Re-translate
        </button>
        <button
          type="button"
          className="rounded border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"
          disabled={!chapter.prevUrl}
          onClick={() => {
            if (!chapter.prevUrl) return;
            window.scrollTo({ top: 0 });
            onNavigate(chapter.prevUrl);
          }}
        >
          Previous
        </button>
        <button
          type="button"
          className="rounded border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"
          disabled={!chapter.nextUrl}
          onClick={() => {
            if (!chapter.nextUrl) return;
            window.scrollTo({ top: 0 });
            onNavigate(chapter.nextUrl);
          }}
        >
          Next
        </button>
        <button
          type="button"
          className="rounded border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800"
          onClick={() => window.scrollTo({ top: 0 })}
        >
          Top
        </button>
      </header>

      {error && (
        <div className="mb-4 flex items-center gap-3 rounded border border-red-400 bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">
          <span className="min-w-0 flex-1 break-words">{error}</span>
          <button
            type="button"
            className="rounded border border-red-400 px-2 py-1 text-xs hover:bg-red-100 dark:hover:bg-red-900"
            onClick={retry}
          >
            Retry
          </button>
        </div>
      )}

      <div className="space-y-4 leading-relaxed">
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
              <div key={p.id} className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-6">
                <p dir="auto" className="opacity-60">
                  {source}
                </p>
                <p dir="auto">{translation}</p>
              </div>
            );
          }
          return (
            <div key={p.id} className="space-y-1">
              <p dir="auto" className="opacity-60">
                {source}
              </p>
              <p dir="auto" className="min-h-[1em]">
                {translation}
              </p>
            </div>
          );
        })}
      </div>
    </article>
  );
}
