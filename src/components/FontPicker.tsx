import { useEffect, useMemo, useRef, useState } from "react";
import { ensureFontLoaded } from "@/services/fontLoader";
import {
  SYSTEM_FONTS,
  filterGoogleFonts,
  findGoogleFont,
  resolveFontFamily,
  type GoogleFontMeta,
} from "@/utils/googleFonts";

interface Props {
  value: string;
  onChange: (value: string) => void;
}

const SCRIPT_LABELS: Record<string, string> = {
  thai: "Thai",
  japanese: "Japanese",
  korean: "Korean",
  chinese: "Chinese",
};

function labelForValue(value: string): string {
  const system = SYSTEM_FONTS.find((option) => option.value === value);
  if (system) return system.label;
  return findGoogleFont(value)?.family ?? "System Serif";
}

function scriptBadge(font: GoogleFontMeta): string {
  const extra = font.scripts.find((script) => script !== "latin");
  return extra ? SCRIPT_LABELS[extra] ?? extra : "Latin";
}

export default function FontPicker({ value, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const fonts = useMemo(() => filterGoogleFonts(query), [query]);
  const systemOptions = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return SYSTEM_FONTS;
    return SYSTEM_FONTS.filter((option) => option.label.toLowerCase().includes(needle));
  }, [query]);

  useEffect(() => {
    ensureFontLoaded(value);
  }, [value]);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => {
      dropdownRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function select(next: string) {
    ensureFontLoaded(next);
    onChange(next);
    setOpen(false);
    setQuery("");
  }

  return (
    <div ref={rootRef} className="relative mt-1">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        className="themed-input flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-sm"
        onClick={() => setOpen((next) => !next)}
      >
        <span className="truncate" style={{ fontFamily: resolveFontFamily(value) }}>
          {labelForValue(value)}
        </span>
        <span aria-hidden="true" className="text-[10px]" style={{ color: "var(--text-secondary)" }}>
          {open ? "▲" : "▼"}
        </span>
      </button>

      <div
        className="mt-1.5 truncate rounded-md px-2 py-1 text-base"
        style={{
          fontFamily: resolveFontFamily(value),
          background: "var(--surface-muted)",
          color: "var(--text-primary)",
        }}
      >
        Aa The quick brown fox · ตัวอย่างข้อความ
      </div>

      {open && (
        <div
          ref={dropdownRef}
          className="themed-card mt-1.5 rounded-lg shadow-lg"
          style={{ background: "var(--surface-elevated)" }}
        >
          <div className="p-2">
            <input
              autoFocus
              type="search"
              aria-label="Search fonts"
              placeholder="Search Google Fonts (e.g. Thai, serif, Inter)"
              className="themed-input w-full px-2.5 py-1.5 text-sm"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div
            role="listbox"
            aria-label="Font family"
            className="max-h-56 overflow-auto overscroll-contain px-1 pb-1 sm:max-h-64"
          >
            {systemOptions.length > 0 && (
              <div className="px-1.5 py-1 text-[10px] font-medium uppercase tracking-wide" style={{ color: "var(--text-secondary)" }}>
                System
              </div>
            )}
            {systemOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={value === option.value}
                className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-2 text-left text-sm transition hover:bg-[var(--surface-muted)] sm:py-1.5"
                style={{
                  background: value === option.value ? "var(--accent-soft)" : undefined,
                }}
                onClick={() => select(option.value)}
              >
                <span style={{ fontFamily: resolveFontFamily(option.value) }}>{option.label}</span>
                {value === option.value && (
                  <span className="text-[10px]" style={{ color: "var(--accent)" }}>
                    Selected
                  </span>
                )}
              </button>
            ))}

            <div className="px-1.5 pb-1 pt-2 text-[10px] font-medium uppercase tracking-wide" style={{ color: "var(--text-secondary)" }}>
              Google Fonts · loaded on demand from fonts.googleapis.com
            </div>
            {fonts.length === 0 ? (
              <p className="px-2 py-2 text-xs" style={{ color: "var(--text-secondary)" }}>
                No fonts match “{query}”.
              </p>
            ) : (
              fonts.map((font) => {
                const selected = findGoogleFont(value)?.family === font.family;
                return (
                  <button
                    key={font.family}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-2 text-left text-sm transition hover:bg-[var(--surface-muted)] sm:py-1.5"
                    style={{
                      background: selected ? "var(--accent-soft)" : undefined,
                      fontFamily: `"${font.family}", ${font.category}`,
                    }}
                    onMouseEnter={() => ensureFontLoaded(font.family)}
                    onFocus={() => ensureFontLoaded(font.family)}
                    onClick={() => select(font.family)}
                  >
                    <span className="truncate">{font.family}</span>
                    <span
                      className="shrink-0 rounded px-1.5 py-0.5 text-[10px]"
                      style={{
                        background: "var(--surface-muted)",
                        color: "var(--text-secondary)",
                        fontFamily: "ui-sans-serif, system-ui, sans-serif",
                      }}
                    >
                      {scriptBadge(font)}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
