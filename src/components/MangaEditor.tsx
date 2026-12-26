import { useState } from "react";
import type { Bubble } from "@/types";

interface Props {
  bubble: Bubble;
  onSave: (bubble: Bubble | null) => void;
  onCancel: () => void;
}

export default function MangaEditor({ bubble, onSave, onCancel }: Props) {
  const [draft, setDraft] = useState<Bubble>(bubble);

  return (
    <div className="rounded border border-neutral-300 bg-white p-3 text-sm text-neutral-900 shadow-lg dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100">
      <label className="mb-2 block">
        <span className="text-xs opacity-70">Translation</span>
        <textarea
          className="mt-1 w-full rounded border border-neutral-300 bg-transparent p-1 text-sm"
          rows={3}
          value={draft.translation ?? ""}
          onChange={(e) => setDraft({ ...draft, translation: e.target.value })}
        />
      </label>
      <div className="grid grid-cols-5 gap-2">
        {(["x", "y", "w", "h"] as const).map((key) => (
          <label key={key} className="block">
            <span className="text-xs opacity-70">{key}</span>
            <input
              type="number"
              className="mt-1 w-full rounded border border-neutral-300 bg-transparent p-1 text-xs"
              value={Math.round(draft.box[key])}
              onChange={(e) =>
                setDraft({ ...draft, box: { ...draft.box, [key]: Number(e.target.value) || 0 } })
              }
            />
          </label>
        ))}
        <label className="block">
          <span className="text-xs opacity-70">size</span>
          <input
            type="number"
            className="mt-1 w-full rounded border border-neutral-300 bg-transparent p-1 text-xs"
            value={draft.fontSize}
            onChange={(e) => setDraft({ ...draft, fontSize: Number(e.target.value) || 14 })}
          />
        </label>
      </div>
      <div className="mt-2 flex items-center gap-3">
        <label className="flex items-center gap-1">
          <span className="text-xs opacity-70">bg</span>
          <input
            type="color"
            value={draft.background}
            onChange={(e) => setDraft({ ...draft, background: e.target.value })}
          />
        </label>
        <label className="flex items-center gap-1 text-xs">
          <input
            type="checkbox"
            checked={draft.isSfx}
            onChange={(e) => setDraft({ ...draft, isSfx: e.target.checked })}
          />
          SFX
        </label>
      </div>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          className="rounded bg-blue-600 px-3 py-1 text-white hover:bg-blue-500"
          onClick={() => onSave(draft)}
        >
          Save
        </button>
        <button
          type="button"
          className="rounded border border-neutral-300 px-3 py-1 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className="ml-auto rounded px-3 py-1 text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
          onClick={() => onSave(null)}
        >
          Remove
        </button>
      </div>
    </div>
  );
}
