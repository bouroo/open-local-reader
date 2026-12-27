import { useEffect, useRef, useState } from "react";
import type { Bubble, MangaPage, OverlayStyle, ReadingDirection } from "@/types";
import MangaCanvas from "./MangaCanvas";

interface Props {
  pages: MangaPage[];
  pageIndex: number;
  onPageChange: (index: number) => void;
  readingDirection: ReadingDirection;
  onToggleDirection: () => void;
  overlayStyle: OverlayStyle;
  fontScale: number;
  lowMemory?: boolean;
  prevChapterUrl?: string;
  nextChapterUrl?: string;
  onNavigateChapter: (url: string) => void;
  onBubbleChange: (bubble: Bubble, pageId: string) => void;
  onBubbleRemove: (bubbleId: string, pageId: string) => void;
  onBubbleAdd: (bubble: Bubble, pageId: string) => void;
  onRetranslatePage?: (pageId: string) => void;
}

const SWIPE_THRESHOLD = 52;

export default function MangaSingleReader({
  pages,
  pageIndex,
  onPageChange,
  readingDirection,
  onToggleDirection,
  overlayStyle,
  fontScale,
  lowMemory = false,
  prevChapterUrl,
  nextChapterUrl,
  onNavigateChapter,
  onBubbleChange,
  onBubbleRemove,
  onBubbleAdd,
  onRetranslatePage,
}: Props) {
  const safeIndex = Math.max(0, Math.min(pages.length - 1, pageIndex));
  const current = pages[safeIndex];
  const touchStartRef = useRef<{ x: number; y: number; active: boolean } | null>(null);
  const [dragX, setDragX] = useState(0);

  const isRtl = readingDirection === "rtl";
  const goPrev = () => {
    if (safeIndex > 0) {
      onPageChange(safeIndex - 1);
      window.scrollTo({ top: 0 });
    }
  };
  const goNext = () => {
    if (safeIndex < pages.length - 1) {
      onPageChange(safeIndex + 1);
      window.scrollTo({ top: 0 });
    }
  };
  const goLeft = () => (isRtl ? goNext() : goPrev());
  const goRight = () => (isRtl ? goPrev() : goNext());

  // Warm adjacent images so page flips feel instant unless low-memory mode is on.
  useEffect(() => {
    if (lowMemory) return;
    const neighbors = [pages[safeIndex - 1], pages[safeIndex + 1]].filter((p): p is MangaPage => Boolean(p));
    const preloads = neighbors.map((p) => {
      const img = new Image();
      img.decoding = "async";
      img.src = p.imageUrl;
      return img;
    });
    return () => {
      for (const img of preloads) {
        img.src = "";
      }
    };
  }, [lowMemory, pages, safeIndex]);

  // ArrowLeft / ArrowRight flip pages in single-page mode.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (isRtl) {
          if (safeIndex < pages.length - 1) onPageChange(safeIndex + 1);
        } else if (safeIndex > 0) {
          onPageChange(safeIndex - 1);
        }
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        if (isRtl) {
          if (safeIndex > 0) onPageChange(safeIndex - 1);
        } else if (safeIndex < pages.length - 1) {
          onPageChange(safeIndex + 1);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isRtl, onPageChange, pages.length, safeIndex]);

  if (!current) return null;

  function onTouchStart(e: React.TouchEvent) {
    const target = e.target as HTMLElement | null;
    if (target?.closest("[data-bubble='true'], input, textarea, button, select")) {
      touchStartRef.current = null;
      return;
    }
    const touch = e.touches[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY, active: false };
    setDragX(0);
  }

  function onTouchMove(e: React.TouchEvent) {
    const start = touchStartRef.current;
    const touch = e.touches[0];
    if (!start || !touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (!start.active) {
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 12) {
        touchStartRef.current = null;
        setDragX(0);
        return;
      }
      if (Math.abs(dx) > 16 && Math.abs(dx) > Math.abs(dy) * 1.25) {
        start.active = true;
      }
    }
    if (start.active) {
      setDragX(Math.max(-110, Math.min(110, dx)));
    }
  }

  function onTouchEnd() {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (start?.active) {
      if (dragX <= -SWIPE_THRESHOLD) goRight();
      else if (dragX >= SWIPE_THRESHOLD) goLeft();
    }
    setDragX(0);
  }

  function onStageClick(e: React.MouseEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement | null;
    if (target?.closest("[data-bubble='true'], button, input, textarea, select, label")) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
    if (ratio < 0.25) goLeft();
    else if (ratio > 0.75) goRight();
  }

  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <div
        className="themed-card flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs sm:gap-2 sm:px-3"
        style={{ color: "var(--text-secondary)" }}
      >
        <button
          type="button"
          aria-label="Previous page"
          className="themed-btn shrink-0 px-2.5 py-1.5 text-xs font-medium"
          disabled={safeIndex === 0}
          onClick={goPrev}
        >
          <span className="sm:hidden">←</span>
          <span className="hidden sm:inline">← Prev</span>
        </button>

        <input
          type="range"
          aria-label="Page scrubber"
          min={1}
          max={Math.max(1, pages.length)}
          value={safeIndex + 1}
          onChange={(e) => {
            onPageChange(Number(e.target.value) - 1);
            window.scrollTo({ top: 0 });
          }}
          className="min-w-[60px] flex-1"
        />

        <span className="shrink-0 tabular-nums font-medium" style={{ color: "var(--text-primary)" }}>
          {safeIndex + 1} / {pages.length}
        </span>

        <button
          type="button"
          aria-label="Next page"
          className="themed-btn shrink-0 px-2.5 py-1.5 text-xs font-medium"
          disabled={safeIndex >= pages.length - 1}
          onClick={goNext}
        >
          <span className="sm:hidden">→</span>
          <span className="hidden sm:inline">Next →</span>
        </button>

        <button
          type="button"
          aria-label={`Reading direction: ${readingDirection.toUpperCase()}. Click to toggle`}
          className="themed-btn shrink-0 px-2 py-1.5 text-[11px] font-medium uppercase"
          title="Toggle swipe / arrow reading direction"
          onClick={onToggleDirection}
        >
          {readingDirection}
        </button>
      </div>

      <div
        className="relative overflow-hidden rounded-lg shadow-md"
        style={{
          touchAction: "pan-y pinch-zoom",
        }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
        onClick={onStageClick}
      >
        <div
          style={{
            transform: dragX ? `translate3d(${dragX}px, 0, 0)` : undefined,
            transition: dragX ? "none" : "transform 180ms ease-out",
          }}
        >
          <MangaCanvas
            key={current.id}
            page={current}
            layout="single"
            overlayStyle={overlayStyle}
            fontScale={fontScale}
            lowMemory={lowMemory}
            eager
            onBubbleChange={onBubbleChange}
            onBubbleRemove={onBubbleRemove}
            onBubbleAdd={onBubbleAdd}
            onRetranslatePage={onRetranslatePage}
          />
        </div>
      </div>

      {pages.length > 1 && (
        <div className="themed-card flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs sm:px-3">
          <button
            type="button"
            className="themed-btn px-3 py-1.5 font-medium"
            disabled={safeIndex === 0}
            onClick={goPrev}
          >
            ← Previous page
          </button>
          <span className="tabular-nums" style={{ color: "var(--text-secondary)" }}>
            {safeIndex + 1} / {pages.length}
          </span>
          <button
            type="button"
            className="themed-btn-primary px-3 py-1.5 font-medium"
            disabled={safeIndex >= pages.length - 1}
            onClick={goNext}
          >
            Next page →
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs" style={{ color: "var(--text-secondary)" }}>
        <span className="sm:hidden">Swipe or tap edges to turn pages.</span>
        <span className="hidden sm:inline">Swipe left/right, tap edges, or use ←/→ keys to turn pages.</span>
        <div className="flex items-center gap-2">
          {safeIndex === 0 && prevChapterUrl && (
            <button
              type="button"
              className="themed-btn px-3 py-1.5 text-xs"
              onClick={() => onNavigateChapter(prevChapterUrl)}
            >
              ← Previous chapter
            </button>
          )}
          {safeIndex >= pages.length - 1 && nextChapterUrl && (
            <button
              type="button"
              className="themed-btn-primary px-3 py-1.5 text-xs"
              onClick={() => onNavigateChapter(nextChapterUrl)}
            >
              Next chapter →
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
