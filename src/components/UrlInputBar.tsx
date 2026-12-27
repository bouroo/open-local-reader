import { useId, useState } from "react";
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
  const [activeIndex, setActiveIndex] = useState(-1);
  const listboxId = useId();
  const showRecent = focused && value === "" && recent.length > 0;

  function selectUrl(target: string) {
    const trimmed = target.trim();
    if (!trimmed) return;
    setValue("");
    setFocused(false);
    setActiveIndex(-1);
    onUrl(trimmed);
  }

  function submit() {
    selectUrl(value);
  }

  return (
    <div
      className="mx-auto w-full max-w-5xl px-3 py-2.5 sm:px-4 sm:py-3"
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
        className={`flex flex-col gap-2 rounded-xl border p-2 shadow-sm transition sm:flex-row sm:items-center ${
          dragging ? "ring-2" : ""
        }`}
        style={{
          background: dragging ? "var(--accent-soft)" : "var(--surface-card)",
          borderColor: dragging ? "var(--accent)" : "var(--surface-border)",
          ...(dragging ? { "--tw-ring-color": "var(--accent)" } as React.CSSProperties : {}),
        }}
      >
        <div className="relative w-full min-w-0 sm:flex-1">
          <input
            type="url"
            inputMode="url"
            enterKeyHint="go"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={showRecent}
            aria-controls={showRecent ? listboxId : undefined}
            aria-activedescendant={
              showRecent && activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined
            }
            aria-label="Chapter or page URL"
            placeholder="Paste a novel chapter or manga/webtoon URL…"
            className="themed-input w-full py-2 pl-3 pr-9 text-sm"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setActiveIndex(-1);
            }}
            onFocus={() => {
              setFocused(true);
              setActiveIndex(-1);
              setRecent(loadRecentUrls());
            }}
            onBlur={() => {
              setFocused(false);
              setActiveIndex(-1);
            }}
            onKeyDown={(e) => {
              if (showRecent) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActiveIndex((i) => (i < recent.length - 1 ? i + 1 : 0));
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActiveIndex((i) => (i > 0 ? i - 1 : recent.length - 1));
                  return;
                }
                if (e.key === "Home") {
                  e.preventDefault();
                  setActiveIndex(0);
                  return;
                }
                if (e.key === "End") {
                  e.preventDefault();
                  setActiveIndex(recent.length - 1);
                  return;
                }
                if (e.key === "Enter" && activeIndex >= 0 && recent[activeIndex]) {
                  e.preventDefault();
                  selectUrl(recent[activeIndex]);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setFocused(false);
                  setActiveIndex(-1);
                  return;
                }
              } else if (e.key === "ArrowDown" && value === "") {
                const loaded = loadRecentUrls();
                if (loaded.length > 0) {
                  e.preventDefault();
                  setRecent(loaded);
                  setFocused(true);
                  setActiveIndex(0);
                  return;
                }
              }
              if (e.key === "Enter") submit();
              if (e.key === "Escape") {
                setFocused(false);
                setActiveIndex(-1);
              }
            }}
          />
          {value && (
            <button
              type="button"
              aria-label="Clear URL"
              className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-sm opacity-65 transition hover:bg-[var(--surface-muted)] hover:opacity-100"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setValue("");
                setActiveIndex(-1);
              }}
            >
              ×
            </button>
          )}
          {showRecent && (
            <div className="themed-card absolute left-0 top-full z-30 mt-1.5 max-h-64 w-full overflow-auto overscroll-contain rounded-lg py-1 text-sm shadow-xl">
              <div
                className="px-3 py-1 text-[11px] font-medium uppercase tracking-wide"
                style={{ color: "var(--text-secondary)" }}
              >
                Recent
              </div>
              <ul id={listboxId} role="listbox" aria-label="Recent URLs">
                {recent.map((u, idx) => {
                  const isActive = idx === activeIndex;
                  return (
                    <li
                      key={u}
                      id={`${listboxId}-opt-${idx}`}
                      role="option"
                      aria-selected={isActive}
                      className={`block w-full cursor-pointer truncate px-3 py-2.5 text-left text-xs transition sm:py-1.5 ${
                        isActive ? "bg-[var(--surface-muted)]" : "hover:bg-[var(--surface-muted)]"
                      }`}
                      style={isActive ? { color: "var(--accent)" } : undefined}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => selectUrl(u)}
                    >
                      {u}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
        <div className="flex w-full shrink-0 gap-2 sm:w-auto">
          <button
            type="button"
            className="themed-btn-primary flex-1 whitespace-nowrap px-4 py-2 text-center text-sm sm:flex-none"
            disabled={!value.trim() && !loading}
            onClick={submit}
          >
            {loading ? "Loading…" : "Read & Translate"}
          </button>
          <label className="themed-btn flex flex-1 cursor-pointer items-center justify-center whitespace-nowrap px-3 py-2 text-center text-sm sm:flex-none">
            <span className="sm:hidden">Upload CBZ</span>
            <span className="hidden sm:inline">Upload CBZ / images</span>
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
      {dragging && (
        <p className="mt-1.5 text-center text-xs font-medium" style={{ color: "var(--accent)" }}>
          Drop CBZ, ZIP, or image files to open locally
        </p>
      )}
    </div>
  );
}
