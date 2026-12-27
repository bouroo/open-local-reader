import { useEffect, useRef, useState } from "react";
import type { Bubble, MangaLayout, MangaPage, OverlayStyle } from "@/types";
import { releaseCanvas, renderPage } from "@/services/mangaPipeline";
import { getImage } from "@/services/storage";
import MangaEditor from "./MangaEditor";

interface Props {
  page: MangaPage;
  layout: MangaLayout;
  overlayStyle: OverlayStyle;
  fontScale?: number;
  lowMemory?: boolean;
  eager?: boolean;
  onBubbleChange: (bubble: Bubble, pageId: string) => void;
  onBubbleRemove: (bubbleId: string, pageId: string) => void;
  onBubbleAdd: (bubble: Bubble, pageId: string) => void;
  onRetranslatePage?: (pageId: string) => void;
}

interface DragState {
  bubbleId: string;
  startX: number;
  startY: number;
  origX: number;
  origY: number;
  origW: number;
  origH: number;
  mode: "move" | "resize";
}

interface LoadedImageState {
  url: string;
  img: HTMLImageElement;
}

// Keep canvases mounted only when near the viewport so 100+ page webtoons stay
// light instead of exhausting mobile GPU/tab memory.
const LAZY_ROOT_MARGIN = "1200px 0px";
const LOW_MEM_ROOT_MARGIN = "450px 0px";

export default function MangaCanvas({
  page,
  layout,
  overlayStyle,
  fontScale = 1,
  lowMemory = false,
  eager = false,
  onBubbleChange,
  onBubbleRemove,
  onBubbleAdd,
  onRetranslatePage,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const movedRef = useRef(false);
  const [inView, setInView] = useState(eager);
  const [loaded, setLoaded] = useState<LoadedImageState | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [fallbackUrl, setFallbackUrl] = useState<{ pageId: string; url: string } | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [draftBoxes, setDraftBoxes] = useState<Record<string, Bubble["box"]>>({});
  const [pageShowOriginal, setPageShowOriginal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const effectiveUrl = fallbackUrl?.pageId === page.id ? fallbackUrl.url : page.imageUrl;
  const shouldRender = eager || inView || editingId !== null;
  const activeImg = shouldRender && loaded?.url === effectiveUrl ? loaded.img : null;
  const imageReady = activeImg !== null;

  useEffect(() => {
    const owned = fallbackUrl?.url;
    return () => {
      if (owned) URL.revokeObjectURL(owned);
    };
  }, [fallbackUrl?.url]);

  useEffect(() => {
    if (eager) return;
    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      const id = requestAnimationFrame(() => setInView(true));
      return () => cancelAnimationFrame(id);
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setInView(entry.isIntersecting);
        if (!entry.isIntersecting) {
          // Clear loaded image state together with visibility so re-entering
          // view always waits for the fresh HTMLImageElement before drawing.
          setLoaded(null);
          setLoadFailed(false);
        }
      },
      { rootMargin: lowMemory ? LOW_MEM_ROOT_MARGIN : LAZY_ROOT_MARGIN },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [eager, lowMemory]);

  useEffect(() => {
    if (!shouldRender) {
      releaseCanvas(canvasRef.current);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      if (cancelled) return;
      setLoadFailed(false);
      setLoaded({ url: effectiveUrl, img });
    };
    img.onerror = () => {
      if (cancelled) return;
      // If the original blob URL was invalidated, try re-hydrating from IndexedDB once.
      if (!fallbackUrl || fallbackUrl.pageId !== page.id) {
        void getImage(page.id).then((blob) => {
          if (cancelled) return;
          if (blob) {
            const restored = URL.createObjectURL(blob);
            setFallbackUrl({ pageId: page.id, url: restored });
            setLoadFailed(false);
          } else {
            setLoaded(null);
            setLoadFailed(true);
          }
        });
      } else {
        setLoaded(null);
        setLoadFailed(true);
      }
    };
    img.src = effectiveUrl;
    const canvas = canvasRef.current;
    return () => {
      cancelled = true;
      img.onload = null;
      img.onerror = null;
      img.src = "";
      releaseCanvas(canvas);
    };
  }, [effectiveUrl, fallbackUrl, page.id, reloadNonce, shouldRender]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !activeImg) return;
    const previewPage: MangaPage = {
      ...page,
      bubbles: page.bubbles.map((b) => ({ ...b, box: draftBoxes[b.id] ?? b.box })),
    };
    renderPage(
      canvas,
      previewPage,
      { showOriginal: pageShowOriginal, overlayStyle, fontScale, lowMemory },
      activeImg,
    );
  }, [page, pageShowOriginal, overlayStyle, fontScale, lowMemory, draftBoxes, activeImg]);

  function handlePointerDown(e: React.PointerEvent, b: Bubble, mode: DragState["mode"]) {
    // On touch screens, avoid hijacking vertical webtoon scrolling with move drags
    // unless this bubble is already selected. Tapping still opens the editor via onClick.
    if (e.pointerType === "touch" && mode === "move" && editingId !== b.id) {
      return;
    }
    e.stopPropagation();
    e.preventDefault();
    (e.target as Element).setPointerCapture(e.pointerId);
    movedRef.current = false;
    setDrag({
      bubbleId: b.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: b.box.x,
      origY: b.box.y,
      origW: b.box.w,
      origH: b.box.h,
      mode,
    });
  }

  function handlePointerMove(e: React.PointerEvent) {
    if (!drag || !wrapperRef.current) return;
    const rect = wrapperRef.current.getBoundingClientRect();
    const scale = page.width / rect.width;
    const dx = (e.clientX - drag.startX) * scale;
    const dy = (e.clientY - drag.startY) * scale;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) movedRef.current = true;
    let box: Bubble["box"];
    if (drag.mode === "move") {
      const x = Math.max(0, Math.min(page.width - drag.origW, drag.origX + dx));
      const y = Math.max(0, Math.min(page.height - drag.origH, drag.origY + dy));
      box = { x, y, w: drag.origW, h: drag.origH };
    } else {
      const w = Math.max(20, Math.min(page.width - drag.origX, drag.origW + dx));
      const h = Math.max(20, Math.min(page.height - drag.origY, drag.origH + dy));
      box = { x: drag.origX, y: drag.origY, w, h };
    }
    setDraftBoxes((prev) => ({ ...prev, [drag.bubbleId]: box }));
  }

  function handlePointerUp() {
    if (!drag) return;
    const box = draftBoxes[drag.bubbleId];
    const bubble = page.bubbles.find((b) => b.id === drag.bubbleId);
    if (box && bubble) onBubbleChange({ ...bubble, box }, page.id);
    setDraftBoxes({});
    setDrag(null);
  }

  function addNewBubble() {
    const id = `b-manual-${Date.now()}`;
    const w = Math.round(page.width * 0.34);
    const h = Math.round(Math.min(page.height * 0.14, 160));
    const bubble: Bubble = {
      id,
      box: {
        x: Math.round((page.width - w) / 2),
        y: Math.round(page.height * 0.18),
        w,
        h,
      },
      source: "",
      translation: "New text",
      background: "#ffffff",
      shape: "ellipse",
      fontSize: Math.max(20, Math.round(page.width * 0.03)),
      isSfx: false,
    };
    onBubbleAdd(bubble, page.id);
    setEditingId(id);
  }

  const editing = editingId ? page.bubbles.find((b) => b.id === editingId) ?? null : null;
  const isWebtoon = layout === "webtoon";
  const isSingle = layout === "single";
  const statusLabel =
    page.status === "translating"
      ? "Translating…"
      : page.status === "error"
        ? page.error || "Failed"
        : null;

  return (
    <div
      ref={containerRef}
      className={`group relative ${isWebtoon || isSingle ? "mb-0" : "mb-6"}`}
    >
      {!isWebtoon && (
        <div
          className="mb-1.5 flex flex-wrap items-center gap-2 text-xs"
          style={{ color: "var(--text-secondary)" }}
        >
          <span className="font-medium">Page {page.index + 1}</span>
          {page.bubbles.length > 0 && (
            <span className="rounded px-1.5 py-0.5 text-[11px]" style={{ background: "var(--surface-muted)" }}>
              {page.bubbles.length} {page.bubbles.length === 1 ? "bubble" : "bubbles"}
            </span>
          )}
          {statusLabel && (
            <span
              className="rounded px-1.5 py-0.5 text-[11px]"
              style={{
                background: page.status === "error" ? "var(--danger-bg)" : "var(--accent-soft)",
                color: page.status === "error" ? "var(--danger-text)" : "var(--accent)",
              }}
            >
              {statusLabel}
            </span>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <button type="button" className="themed-btn px-2.5 py-1 text-[11px]" onClick={addNewBubble}>
              + Bubble
            </button>
            {onRetranslatePage && (
              <button
                type="button"
                className="themed-btn px-2.5 py-1 text-[11px]"
                disabled={page.status === "translating"}
                onClick={() => onRetranslatePage(page.id)}
              >
                ↻ Re-translate
              </button>
            )}
            <label className="flex min-h-[28px] cursor-pointer items-center gap-1.5 px-1 text-[11px]">
              <input
                type="checkbox"
                checked={pageShowOriginal}
                onChange={(e) => setPageShowOriginal(e.target.checked)}
              />
              Orig
            </label>
          </div>
        </div>
      )}

      <div
        ref={wrapperRef}
        className="relative w-full select-none overflow-hidden"
        style={{
          aspectRatio: `${page.width} / ${page.height}`,
          background: imageReady ? undefined : "var(--surface-muted)",
        }}
      >
        {shouldRender ? (
          <>
            <canvas
              ref={canvasRef}
              className="block h-full w-full"
              style={{ opacity: imageReady ? 1 : 0, transition: "opacity 160ms ease" }}
            />
            {loadFailed && (
              <div
                className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-4 text-center text-xs"
                style={{ color: "var(--text-secondary)" }}
              >
                <span>Could not display page {page.index + 1}.</span>
                <button
                  type="button"
                  className="themed-btn px-3 py-1.5 text-xs"
                  onClick={() => {
                    setLoadFailed(false);
                    setFallbackUrl(null);
                    setLoaded(null);
                    setReloadNonce((n) => n + 1);
                  }}
                >
                  Retry image
                </button>
              </div>
            )}
          </>
        ) : (
          <div
            className="flex h-full w-full items-center justify-center text-xs"
            style={{ color: "var(--text-secondary)" }}
            aria-hidden="true"
          >
            Page {page.index + 1}
          </div>
        )}

        {isWebtoon && (
          <div className="hover-reveal pointer-events-none absolute left-2 top-2 z-10 flex items-center gap-1.5">
            <span className="pointer-events-auto rounded-md bg-black/65 px-2 py-1 text-[11px] font-medium text-white backdrop-blur-sm sm:py-0.5">
              #{page.index + 1}
              {page.bubbles.length > 0 ? ` · ${page.bubbles.length}` : ""}
            </span>
            <button
              type="button"
              className="pointer-events-auto rounded-md bg-black/65 px-2.5 py-1 text-[11px] text-white backdrop-blur-sm hover:bg-black/85 sm:px-2 sm:py-0.5"
              onClick={() => setPageShowOriginal((v) => !v)}
            >
              {pageShowOriginal ? "Translated" : "Orig"}
            </button>
            <button
              type="button"
              aria-label={`Add bubble to page ${page.index + 1}`}
              title="Add bubble"
              className="pointer-events-auto rounded-md bg-black/65 px-2.5 py-1 text-[11px] text-white backdrop-blur-sm hover:bg-black/85 sm:px-2 sm:py-0.5"
              onClick={addNewBubble}
            >
              +
            </button>
            {onRetranslatePage && (
              <button
                type="button"
                aria-label={`Re-translate page ${page.index + 1}`}
                title="Re-translate page"
                className="pointer-events-auto rounded-md bg-black/65 px-2.5 py-1 text-[11px] text-white backdrop-blur-sm hover:bg-black/85 disabled:opacity-50 sm:px-2 sm:py-0.5"
                disabled={page.status === "translating"}
                onClick={() => onRetranslatePage(page.id)}
              >
                ↻
              </button>
            )}
          </div>
        )}

        {isWebtoon && statusLabel && (
          <div className="absolute right-2 top-2 z-10 flex items-center gap-1.5">
            <span
              className="max-w-[60vw] truncate rounded-md px-2 py-1 text-[11px] font-medium shadow backdrop-blur-sm sm:py-0.5"
              style={{
                background: page.status === "error" ? "rgba(153,27,27,0.88)" : "rgba(15,23,42,0.72)",
                color: "#ffffff",
              }}
            >
              {statusLabel}
            </span>
            {page.status === "error" && onRetranslatePage && (
              <button
                type="button"
                className="rounded-md bg-white/90 px-2.5 py-1 text-[11px] font-medium text-neutral-900 shadow hover:bg-white sm:px-2 sm:py-0.5"
                onClick={() => onRetranslatePage(page.id)}
              >
                Retry
              </button>
            )}
          </div>
        )}

        {imageReady &&
          page.bubbles.map((b) => {
            const box = draftBoxes[b.id] ?? b.box;
            const isSelected = editingId === b.id;
            return (
              <div
                key={b.id}
                role="button"
                tabIndex={0}
                title={b.source ? `${b.source}\n(Click to edit, drag to move)` : "Click to edit, drag to move"}
                aria-label={`Edit bubble: ${b.source || b.translation || b.id}`}
                data-bubble="true"
                className={`group/bubble absolute cursor-move rounded transition ${
                  isSelected
                    ? "border-2 border-blue-500 bg-blue-500/5"
                    : "border border-transparent hover:border-dashed hover:border-blue-400"
                }`}
                style={{
                  left: `${(box.x / page.width) * 100}%`,
                  top: `${(box.y / page.height) * 100}%`,
                  width: `${(box.w / page.width) * 100}%`,
                  height: `${(box.h / page.height) * 100}%`,
                  touchAction: isSelected ? "none" : undefined,
                }}
                onPointerDown={(e) => handlePointerDown(e, b, "move")}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!movedRef.current) setEditingId(b.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setEditingId(b.id);
                  }
                }}
              >
                <span
                  aria-hidden="true"
                  className={`absolute -bottom-2 -right-2 h-6 w-6 cursor-se-resize rounded-sm bg-blue-500 shadow transition sm:-bottom-1.5 sm:-right-1.5 sm:h-4 sm:w-4 ${
                    isSelected ? "opacity-100" : "opacity-0 group-hover/bubble:opacity-90"
                  }`}
                  onPointerDown={(e) => handlePointerDown(e, b, "resize")}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                />
              </div>
            );
          })}
      </div>

      {editing && (
        <MangaEditor
          key={editing.id}
          bubble={editing}
          onCancel={() => setEditingId(null)}
          onSave={(updated) => {
            if (updated) onBubbleChange(updated, page.id);
            else onBubbleRemove(editing.id, page.id);
            setEditingId(null);
          }}
        />
      )}
    </div>
  );
}
