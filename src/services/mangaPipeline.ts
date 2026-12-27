import type { BubbleBgMode, BubbleShape, MangaPage, OverlayStyle } from "@/types";
import { hexToRgb, luminance, sampleBubbleStyle } from "./bubbleStyle";
import { THAI_RE, fitText } from "./textLayout";

export { unzipCbz, loadPageObjectUrl, loadProxyImage } from "./mangaLoad";
export { isNativeVisionImageType, detectBubbles } from "./visionPrep";
export { sampleBubbleStyle } from "./bubbleStyle";
export { fitText } from "./textLayout";

export function releaseCanvas(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

const MAX_RENDER_WIDTH = 2048;
const MAX_RENDER_HEIGHT = 16384;
const MAX_RENDER_PIXELS = 12_000_000;
const LOW_MEM_RENDER_WIDTH = 1024;
const LOW_MEM_RENDER_HEIGHT = 8192;
const LOW_MEM_RENDER_PIXELS = 4_000_000;

export function getRenderScale(width: number, height: number, lowMemory = false): number {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const maxW = lowMemory ? LOW_MEM_RENDER_WIDTH : MAX_RENDER_WIDTH;
  const maxH = lowMemory ? LOW_MEM_RENDER_HEIGHT : MAX_RENDER_HEIGHT;
  const maxPixels = lowMemory ? LOW_MEM_RENDER_PIXELS : MAX_RENDER_PIXELS;
  // Cap by width, height and total pixels instead of fitting the whole page
  // into a fixed box, so tall webtoon strips keep their full horizontal
  // resolution rather than being downscaled into preview-quality pixels.
  return Math.min(1, maxW / safeW, maxH / safeH, Math.sqrt(maxPixels / (safeW * safeH)));
}

function drawBubblePath(
  ctx: CanvasRenderingContext2D,
  shape: BubbleShape,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  if (shape === "ellipse") {
    ctx.beginPath();
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    ctx.closePath();
    return;
  }
  if (shape === "rect") {
    roundRect(ctx, x, y, w, h, Math.min(4, Math.min(w, h) * 0.06));
    return;
  }
  roundRect(ctx, x, y, w, h, Math.min(20, Math.min(w, h) * 0.28));
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function pickInkAndOutline(bgHex: string, explicitInk?: string): { ink: string; outline: string; needsOutline: boolean } {
  const bgLum = luminance(bgHex);
  const ink = explicitInk && /^#[0-9a-f]{6}$/i.test(explicitInk)
    ? explicitInk
    : bgLum < 0.52
      ? "#ffffff"
      : "#161616";
  const inkLum = luminance(ink);
  const contrast = (Math.max(bgLum, inkLum) + 0.05) / (Math.min(bgLum, inkLum) + 0.05);
  const outline = inkLum > 0.5 ? "rgba(18,16,24,0.92)" : "rgba(255,255,255,0.94)";
  return { ink, outline, needsOutline: contrast < 4.5 };
}

function rgbaFromHex(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function renderPage(
  canvas: HTMLCanvasElement,
  page: MangaPage,
  opts: { showOriginal: boolean; overlayStyle?: OverlayStyle; fontScale?: number; lowMemory?: boolean },
  image?: HTMLImageElement,
): void {
  const renderScale = getRenderScale(page.width, page.height, Boolean(opts.lowMemory));
  const targetW = Math.max(1, Math.round(page.width * renderScale));
  const targetH = Math.max(1, Math.round(page.height * renderScale));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.save();
  ctx.setTransform(renderScale, 0, 0, renderScale, 0, 0);
  if (image) {
    ctx.drawImage(image, 0, 0, page.width, page.height);
  }
  const style: OverlayStyle = opts.showOriginal ? "original" : opts.overlayStyle ?? "clean";
  if (style === "original") {
    ctx.restore();
    return;
  }

  const fontScale = Math.max(0.85, Math.min(1.5, opts.fontScale ?? 1));
  // Keep overlay text comfortably readable even when scaled down on ~375px phone screens.
  const readableFloor = Math.round(Math.max(14, page.width * 0.022) * Math.min(1.2, fontScale));

  for (const b of page.bubbles) {
    if (!b.translation || !b.translation.trim()) continue;
    const shape: BubbleShape = b.isSfx ? "sfx" : b.shape ?? "rounded";
    const sampled =
      b.userEdited
        ? {
            topColor: b.background,
            bottomColor: b.background,
            color: b.background,
            variance: 0,
            gradientDelta: 0,
            bgMode: b.bgMode ?? (shape === "sfx" ? "none" : "solid"),
          }
        : image
          ? sampleBubbleStyle(ctx, b, renderScale)
          : {
              topColor: b.sampledBg ?? b.background,
              bottomColor: b.sampledBg ?? b.background,
              color: b.sampledBg ?? b.background,
              variance: 0,
              gradientDelta: 0,
              bgMode: b.bgMode ?? (shape === "sfx" ? "none" : "solid"),
            };

    const bgMode: BubbleBgMode = b.bgMode ?? sampled.bgMode;
    const bleed = bgMode === "solid" ? 0.03 : 0.02;
    let rx = Math.max(0, b.box.x - b.box.w * bleed);
    let ry = Math.max(0, b.box.y - b.box.h * bleed);
    let rw = Math.min(page.width - rx, b.box.w * (1 + bleed * 2));
    let rh = Math.min(page.height - ry, b.box.h * (1 + bleed * 2));

    const { ink, outline, needsOutline } = pickInkAndOutline(sampled.color, b.textColor);
    const isThai = THAI_RE.test(b.translation);
    const fontFamily = shape === "sfx"
      ? (isThai ? '"Kanit", "Sarabun", sans-serif' : '"Comic Neue", cursive, sans-serif')
      : '"Sarabun", sans-serif';
    const maxW = shape === "ellipse" ? rw * 0.84 : rw * 0.92;
    const maxH = shape === "ellipse" ? rh * 0.82 : rh * 0.92;
    const autoCeiling = Math.min(
      52,
      Math.max(b.fontSize * (shape === "sfx" ? 1.35 : 1.25), Math.sqrt(Math.max(1, rw * rh)) * 0.18),
    );
    const startSize = Math.round(autoCeiling * fontScale);
    const minSize = shape === "sfx" ? Math.round(readableFloor * 1.1) : readableFloor;
    const { lines, size: fitted, lineHeight, fits } = fitText(
      ctx,
      b.translation,
      maxW,
      maxH,
      startSize,
      fontFamily,
      minSize,
    );

    const totalH = lines.length * lineHeight;
    // If text at the readable floor is slightly taller than a tiny bubble, expand
    // the backdrop softly instead of shrinking the text to an unreadable 8px.
    if (!fits && bgMode !== "none" && shape !== "sfx") {
      const neededH = totalH + fitted * 0.8;
      if (neededH > rh) {
        const extra = neededH - rh;
        ry = Math.max(0, ry - extra / 2);
        rh = Math.min(page.height - ry, neededH);
      }
      const paddedW = Math.max(rw, maxW + fitted * 0.6);
      if (paddedW > rw) {
        const extraW = paddedW - rw;
        rx = Math.max(0, rx - extraW / 2);
        rw = Math.min(page.width - rx, paddedW);
      }
    }

    if (bgMode !== "none" && shape !== "sfx") {
      ctx.save();
      if (bgMode === "frosted" || style === "subtle") {
        const alpha = style === "subtle" ? 0.78 : 0.84;
        const grad = ctx.createLinearGradient(rx, ry, rx, ry + rh);
        grad.addColorStop(0, rgbaFromHex(sampled.topColor, alpha));
        grad.addColorStop(1, rgbaFromHex(sampled.bottomColor, alpha));
        ctx.fillStyle = grad;
        ctx.shadowColor = rgbaFromHex(sampled.color, 0.55);
        ctx.shadowBlur = Math.max(6, Math.min(18, Math.min(rw, rh) * 0.14));
        drawBubblePath(ctx, shape, rx, ry, rw, rh);
        ctx.fill();
      } else {
        // Solid fill matching bubble perimeter (supports vertical gradients).
        if (sampled.gradientDelta > 18) {
          const grad = ctx.createLinearGradient(rx, ry, rx, ry + rh);
          grad.addColorStop(0, sampled.topColor);
          grad.addColorStop(1, sampled.bottomColor);
          ctx.fillStyle = grad;
        } else {
          ctx.fillStyle = sampled.color;
        }
        drawBubblePath(ctx, shape, rx, ry, rw, rh);
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.save();
    ctx.font = `bold ${fitted}px ${fontFamily}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;

    const cx = rx + rw / 2;
    const startY = ry + rh / 2 - totalH / 2 + lineHeight / 2;

    const shouldStroke = shape === "sfx" || bgMode === "frosted" || bgMode === "none" || style === "subtle" || needsOutline;
    if (shouldStroke) {
      ctx.strokeStyle = outline;
      ctx.lineWidth = Math.max(2.5, Math.min(8, fitted * (shape === "sfx" ? 0.24 : 0.18)));
      if (shape === "sfx" || bgMode === "none") {
        ctx.shadowColor = "rgba(0,0,0,0.35)";
        ctx.shadowBlur = 4;
        ctx.shadowOffsetY = 1;
      }
      lines.forEach((line, i) => {
        ctx.strokeText(line, cx, startY + i * lineHeight);
      });
    }

    ctx.shadowColor = "transparent";
    ctx.fillStyle = ink;
    lines.forEach((line, i) => {
      ctx.fillText(line, cx, startY + i * lineHeight);
    });
    ctx.restore();
  }

  ctx.restore();
}
