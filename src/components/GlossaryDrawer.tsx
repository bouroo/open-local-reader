import { useRef, useState } from "react";
import type { GlossaryEntry } from "@/types";
import { loadGlossary, saveGlossary } from "@/services/storage";

interface Props {
  seriesKey: string;
  onClose: () => void;
}

export default function GlossaryDrawer({ seriesKey, onClose }: Props) {
  const [entries, setEntries] = useState<GlossaryEntry[]>(() => loadGlossary(seriesKey).entries);
  const listRef = useRef<HTMLDivElement>(null);

  function commit(next: GlossaryEntry[]) {
    setEntries(next);
    saveGlossary({ seriesKey, entries: next });
  }

  function updateEntry(index: number, patch: Partial<GlossaryEntry>) {
    commit(entries.map((e, i) => (i === index ? { ...e, ...patch } : e)));
  }

  return (
    <aside className="fixed right-0 top-0 z-40 flex h-full w-full max-w-md flex-col border-l border-neutral-300 bg-white p-4 shadow-xl dark:border-neutral-700 dark:bg-neutral-900">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-base font-semibold">Glossary</h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="rounded border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
            onClick={() => listRef.current?.scrollTo({ top: 0, behavior: "smooth" })}
          >
            Top
          </button>
          <button
            type="button"
            className="rounded px-2 py-1 text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </div>
      <p className="mb-3 text-xs opacity-70">
        Series: {seriesKey}. Names and terms are applied on the next translation.
      </p>
      <div ref={listRef} className="flex-1 space-y-2 overflow-auto">
        {entries.map((entry, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-1">
            <input
              aria-label="Source term"
              placeholder="Source"
              className="rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm"
              value={entry.source}
              onChange={(e) => updateEntry(i, { source: e.target.value })}
            />
            <input
              aria-label="Target term"
              placeholder="Target"
              className="rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm"
              value={entry.target}
              onChange={(e) => updateEntry(i, { target: e.target.value })}
            />
            <button
              type="button"
              aria-label="Delete entry"
              className="rounded px-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
              onClick={() => commit(entries.filter((_, idx) => idx !== i))}
            >
              ×
            </button>
            <input
              aria-label="Note"
              placeholder="Note (optional)"
              className="col-span-2 rounded border border-neutral-300 bg-transparent px-2 py-1 text-xs"
              value={entry.note ?? ""}
              onChange={(e) => updateEntry(i, { note: e.target.value || undefined })}
            />
          </div>
        ))}
      </div>
      <button
        type="button"
        className="mt-3 rounded bg-blue-600 px-3 py-1 text-sm text-white hover:bg-blue-500"
        onClick={() => commit([...entries, { source: "", target: "" }])}
      >
        Add entry
      </button>
    </aside>
  );
}
