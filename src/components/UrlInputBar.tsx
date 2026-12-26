import { useState } from "react";
import { loadRecentUrls } from "@/services/storage";

interface Props {
  onUrl: (url: string) => void;
  onFiles: (files: File[]) => void;
  loading?: boolean;
}

export default function UrlInputBar({ onUrl, onFiles, loading }: Props) {
  const [value, setValue] = useState("");
  const [focused, setFocused] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);

  function submit() {
    const trimmed = value.trim();
    if (!trimmed) return;
    setValue("");
    setFocused(false);
    onUrl(trimmed);
  }

  return (
    <div
      className="mx-auto w-full max-w-5xl px-4 py-3"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const files = Array.from(e.dataTransfer.files ?? []);
        if (files.length > 0) onFiles(files);
      }}
    >
      <div
        className={`flex flex-wrap items-center gap-2 rounded-xl border p-2 shadow-sm transition ${
          dragging ? "ring-2" : ""
        }`}
        style={{
          background: "var(--surface-card)",
          borderColor: dragging ? "var(--accent)" : "var(--surface-border)",
        }}
      >
        <div className="relative min-w-[200px] flex-1">
          <input
            type="url"
            aria-label="Chapter or page URL"
            placeholder="Paste a novel chapter or manga/webtoon URL…"
            className="themed-input w-full py-2 pl-3 pr-8 text-sm"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onFocus={() => {
              setFocused(true);
              setRecent(loadRecentUrls());
            }}
            onBlur={() => setFocused(false)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
              if (e.key === "Escape") setFocused(false);
            }}
          />
          {value && (
            <button
              type="button"
              aria-label="Clear URL"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-1 text-xs opacity-60 hover:opacity-100"
              onClick={() => setValue("")}
            >
              ×
            </button>
          )}
          {focused && value === "" && recent.length > 0 && (
            <ul
              className="themed-card absolute left-0 top-full z-30 mt-1.5 max-h-64 w-full overflow-auto rounded-lg py-1 text-sm shadow-xl"
              role="listbox"
              aria-label="Recent URLs"
            >
              <li className="px-3 py-1 text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--text-secondary)" }}>
                Recent
              </li>
              {recent.map((u) => (
                <li key={u}>
                  <button
                    type="button"
                    className="block w-full truncate px-3 py-1.5 text-left text-xs transition hover:bg-[var(--surface-muted)]"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setValue("");
                      setFocused(false);
                      onUrl(u);
                    }}
                  >
                    {u}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <button
          type="button"
          className="themed-btn-primary px-4 py-2 text-sm"
          disabled={!value.trim() && !loading}
          onClick={submit}
        >
          {loading ? "Loading…" : "Read & Translate"}
        </button>
        <label className="themed-btn cursor-pointer px-3 py-2 text-sm">
          Upload CBZ / images
          <input
            type="file"
            className="hidden"
            accept=".cbz,.zip,.jpg,.jpeg,.png,.webp,.avif"
            multiple
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (files.length > 0) onFiles(files);
            }}
          />
        </label>
      </div>
    </div>
  );
}
