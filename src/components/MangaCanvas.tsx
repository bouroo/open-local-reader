import { useEffect, useRef, useState } from "react";
import type { Bubble, MangaPage } from "@/types";
import { renderPage } from "@/services/mangaPipeline";
import MangaEditor from "./MangaEditor";

interface Props {
  page: MangaPage;
  onBubbleChange: (bubble: Bubble, pageId: string) => void;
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

export default function MangaCanvas({ page, onBubbleChange }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const movedRef = useRef(false);
  const [imageReady, setImageReady] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [draftBoxes, setDraftBoxes] = useState<Record<string, Bubble["box"]>>({});

  useEffect(() => {
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      imgRef.current = img;
      setImageReady(true);
    };
    img.src = page.imageUrl;
    return () => {
      cancelled = true;
    };
  }, [page.imageUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !imageReady) return;
    const previewPage: MangaPage = {
      ...page,
      bubbles: page.bubbles.map((b) => ({ ...b, box: draftBoxes[b.id] ?? b.box })),
    };
    renderPage(canvas, previewPage, { showOriginal }, imgRef.current ?? undefined);
  }, [page, showOriginal, draftBoxes, imageReady]);

  function handlePointerDown(e: React.PointerEvent, b: Bubble, mode: DragState["mode"]) {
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
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) movedRef.current = true;
    let box: Bubble["box"];
    if (drag.mode === "move") {
      const x = Math.max(0, Math.min(page.width - drag.origW, drag.origX + dx));
      const y = Math.max(0, Math.min(page.height - drag.origH, drag.origY + dy));
      box = { x, y, w: drag.origW, h: drag.origH };
    } else {
      const w = Math.max(16, Math.min(page.width - drag.origX, drag.origW + dx));
      const h = Math.max(16, Math.min(page.height - drag.origY, drag.origH + dy));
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

  const editing = editingId ? page.bubbles.find((b) => b.id === editingId) ?? null : null;

  return (
    <div className="mb-6">
      <div className="mb-1 flex items-center justify-between text-xs opacity-70">
        <span>Page {page.index + 1}</span>
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={showOriginal}
            onChange={(e) => setShowOriginal(e.target.checked)}
          />
          Show original
        </label>
      </div>
      <div ref={wrapperRef} className="relative w-full select-none">
        <canvas ref={canvasRef} className="block h-auto w-full" />
        {page.bubbles.map((b) => {
          const box = draftBoxes[b.id] ?? b.box;
          return (
            <div
              key={b.id}
              role="button"
              tabIndex={0}
              aria-label={`Edit bubble: ${b.source}`}
              className="absolute cursor-move border border-transparent hover:border-dashed hover:border-blue-500"
              style={{
                left: `${(box.x / page.width) * 100}%`,
                top: `${(box.y / page.height) * 100}%`,
                width: `${(box.w / page.width) * 100}%`,
                height: `${(box.h / page.height) * 100}%`,
              }}
              onPointerDown={(e) => handlePointerDown(e, b, "move")}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onClick={() => {
                if (!movedRef.current) setEditingId(b.id);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") setEditingId(b.id);
              }}
            >
              <span
                className="absolute -bottom-2 -right-2 h-4 w-4 cursor-se-resize rounded bg-blue-500 opacity-0 hover:opacity-100"
                onPointerDown={(e) => handlePointerDown(e, b, "resize")}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
              />
            </div>
          );
        })}
      </div>
      {editing && (
        <div className="mt-2 max-w-xl">
          <MangaEditor
            bubble={editing}
            onCancel={() => setEditingId(null)}
            onSave={(updated) => {
              if (updated) onBubbleChange(updated, page.id);
              setEditingId(null);
            }}
          />
        </div>
      )}
    </div>
  );
}
