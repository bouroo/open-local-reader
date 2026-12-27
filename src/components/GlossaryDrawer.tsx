import { useEffect, useRef, useState } from "react";
import type { GlossaryEntry } from "@/types";
import { loadGlossary, saveGlossary } from "@/services/storage";

interface Props {
  seriesKey: string;
  onClose: () => void;
}

export default function GlossaryDrawer({ seriesKey, onClose }: Props) {
  const [entries, setEntries] = useState<GlossaryEntry[]>(() => loadGlossary(seriesKey).entries);
  const listRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeBtnRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
      if (opener?.isConnected) opener.focus();
    };
  }, [onClose]);

  function commit(next: GlossaryEntry[]) {
    setEntries(next);
    saveGlossary({ seriesKey, entries: next });
  }

  function updateEntry(index: number, patch: Partial<GlossaryEntry>) {
    commit(entries.map((e, i) => (i === index ? { ...e, ...patch } : e)));
  }

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/40 backdrop-blur-[1px]" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-md flex-col border-l px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl"
        style={{ background: "var(--surface-card)", borderColor: "var(--surface-border)" }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Glossary"
      >
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-base font-semibold">Glossary</h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="themed-btn px-2.5 py-1 text-xs"
              onClick={() => listRef.current?.scrollTo({ top: 0, behavior: "smooth" })}
            >
              Top
            </button>
            <button ref={closeBtnRef} type="button" className="themed-btn px-2.5 py-1 text-xs" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
        <p className="mb-3 truncate text-xs" style={{ color: "var(--text-secondary)" }}>
          Series: <span className="font-mono">{seriesKey}</span> — applied on the next translation.
        </p>
        <div ref={listRef} className="flex-1 space-y-2.5 overflow-auto overscroll-contain pr-1">
          {entries.length === 0 && (
            <div
              className="rounded-lg border border-dashed p-4 text-center text-xs"
              style={{ borderColor: "var(--surface-border)", color: "var(--text-secondary)" }}
            >
              No glossary terms yet. Add character names, places, or honorifics to keep translations consistent across chapters.
            </div>
          )}
          {entries.map((entry, i) => (
            <div
              key={i}
              className="grid grid-cols-[1fr_1fr_auto] gap-2 rounded-lg border p-2.5"
              style={{ borderColor: "var(--surface-border)", background: "var(--surface-bg)" }}
            >
              <input
                aria-label="Source term"
                placeholder="Source"
                className="themed-input min-w-0 px-2 py-1.5 text-xs"
                value={entry.source}
                onChange={(e) => updateEntry(i, { source: e.target.value })}
              />
              <input
                aria-label="Target term"
                placeholder="Target"
                className="themed-input min-w-0 px-2 py-1.5 text-xs"
                value={entry.target}
                onChange={(e) => updateEntry(i, { target: e.target.value })}
              />
              <button
                type="button"
                aria-label="Delete entry"
                className="flex min-h-[34px] min-w-[34px] items-center justify-center rounded-md text-base transition hover:bg-[var(--danger-bg)] hover:opacity-90"
                style={{ color: "var(--danger-text)" }}
                onClick={() => commit(entries.filter((_, idx) => idx !== i))}
              >
                ×
              </button>
              <input
                aria-label="Note"
                placeholder="Note / gender / tone (optional)"
                className="themed-input col-span-3 px-2 py-1.5 text-[11px]"
                value={entry.note ?? ""}
                onChange={(e) => updateEntry(i, { note: e.target.value || undefined })}
              />
            </div>
          ))}
        </div>
        <button
          type="button"
          className="themed-btn-primary mt-3 py-2 text-sm"
          onClick={() => commit([...entries, { source: "", target: "" }])}
        >
          + Add term
        </button>
      </aside>
    </div>
  );
}
