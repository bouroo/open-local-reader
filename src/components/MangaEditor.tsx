import { useEffect, useState } from "react";
import type { Bubble, BubbleBgMode, BubbleShape } from "@/types";

interface Props {
  bubble: Bubble;
  onSave: (bubble: Bubble | null) => void;
  onCancel: () => void;
}

export default function MangaEditor({ bubble, onSave, onCancel }: Props) {
  const [draft, setDraft] = useState<Bubble>(bubble);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onCancel}
    >
      <div
        className="themed-card flex max-h-[88dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl text-sm shadow-2xl sm:rounded-2xl"
        role="dialog"
        aria-modal="true"
        aria-label="Edit bubble"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b px-4 py-2.5"
          style={{ borderColor: "var(--surface-border)" }}
        >
          <h3 className="text-sm font-semibold">Edit bubble</h3>
          <button
            type="button"
            aria-label="Close editor"
            className="themed-btn px-2.5 py-1 text-xs"
            onClick={onCancel}
          >
            Close
          </button>
        </div>

        <div className="flex-1 overflow-auto overscroll-contain p-4">
          {draft.source && (
            <div
              className="mb-3 rounded-lg border px-2.5 py-1.5 text-xs"
              style={{
                background: "var(--surface-bg)",
                borderColor: "var(--surface-border)",
                color: "var(--text-secondary)",
              }}
            >
              <span className="font-medium uppercase tracking-wide opacity-70">Original: </span>
              <span style={{ color: "var(--text-primary)" }}>{draft.source}</span>
            </div>
          )}

          <label className="mb-3 block">
            <span className="text-xs font-medium" style={{ color: "var(--text-secondary)" }}>
              Translation
            </span>
            <textarea
              className="themed-input mt-1 w-full p-2 text-sm"
              rows={3}
              autoFocus
              value={draft.translation ?? ""}
              onChange={(e) => setDraft({ ...draft, translation: e.target.value })}
            />
          </label>

          <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <label className="block">
              <span className="text-[11px]" style={{ color: "var(--text-secondary)" }}>Shape</span>
              <select
                className="themed-input mt-1 w-full px-2 py-1.5 text-xs"
                value={draft.isSfx ? "sfx" : draft.shape ?? "rounded"}
                onChange={(e) => {
                  const shape = e.target.value as BubbleShape;
                  setDraft({ ...draft, shape, isSfx: shape === "sfx", userEdited: true });
                }}
              >
                <option value="ellipse">Ellipse (speech)</option>
                <option value="rounded">Rounded (ornate)</option>
                <option value="rect">Rectangle (narration)</option>
                <option value="sfx">SFX (no box)</option>
              </select>
            </label>

            <label className="block">
              <span className="text-[11px]" style={{ color: "var(--text-secondary)" }}>Backdrop</span>
              <select
                className="themed-input mt-1 w-full px-2 py-1.5 text-xs"
                value={draft.bgMode ?? "auto"}
                onChange={(e) => {
                  const val = e.target.value;
                  setDraft({
                    ...draft,
                    bgMode: val === "auto" ? undefined : (val as BubbleBgMode),
                    userEdited: val !== "auto",
                  });
                }}
              >
                <option value="auto">Auto (sampled)</option>
                <option value="solid">Solid fill</option>
                <option value="frosted">Soft frosted</option>
                <option value="none">None (outline only)</option>
              </select>
            </label>

            <label className="col-span-2 block sm:col-span-1">
              <span className="text-[11px]" style={{ color: "var(--text-secondary)" }}>Font size</span>
              <input
                type="number"
                min={8}
                max={96}
                className="themed-input mt-1 w-full px-2 py-1.5 text-xs"
                value={draft.fontSize}
                onChange={(e) => setDraft({ ...draft, fontSize: Math.max(8, Number(e.target.value) || 14) })}
              />
            </label>
          </div>

          <div className="mb-3 grid grid-cols-4 gap-2">
            {(["x", "y", "w", "h"] as const).map((key) => (
              <label key={key} className="block">
                <span className="text-[11px] uppercase" style={{ color: "var(--text-secondary)" }}>{key}</span>
                <input
                  type="number"
                  className="themed-input mt-1 w-full px-2 py-1.5 text-xs"
                  value={Math.round(draft.box[key])}
                  onChange={(e) =>
                    setDraft({ ...draft, box: { ...draft.box, [key]: Number(e.target.value) || 0 } })
                  }
                />
              </label>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="flex items-center gap-1.5">
              <span style={{ color: "var(--text-secondary)" }}>Fill</span>
              <input
                type="color"
                className="h-7 w-9 cursor-pointer rounded border-0 bg-transparent"
                value={draft.background}
                onChange={(e) => setDraft({ ...draft, background: e.target.value, userEdited: true })}
              />
            </label>
            <label className="flex items-center gap-1.5">
              <span style={{ color: "var(--text-secondary)" }}>Text</span>
              <input
                type="color"
                className="h-7 w-9 cursor-pointer rounded border-0 bg-transparent"
                value={draft.textColor ?? "#161616"}
                onChange={(e) => setDraft({ ...draft, textColor: e.target.value })}
              />
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={draft.isSfx}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    isSfx: e.target.checked,
                    shape: e.target.checked ? "sfx" : draft.shape === "sfx" ? "rounded" : draft.shape,
                  })
                }
              />
              SFX
            </label>
          </div>
        </div>

        <div
          className="flex items-center gap-2 border-t px-4 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))]"
          style={{ borderColor: "var(--surface-border)" }}
        >
          <button type="button" className="themed-btn-primary px-4 py-1.5 text-xs" onClick={() => onSave(draft)}>
            Save
          </button>
          <button type="button" className="themed-btn px-3 py-1.5 text-xs" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="ml-auto rounded-lg px-3 py-1.5 text-xs font-medium transition hover:opacity-80"
            style={{ color: "var(--danger-text)", background: "var(--danger-bg)" }}
            onClick={() => onSave(null)}
          >
            Remove
          </button>
        </div>
      </div>
    </div>
  );
}
