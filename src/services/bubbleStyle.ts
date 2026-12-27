import type { Bubble, BubbleBgMode } from "@/types";

interface SampledStyle {
  topColor: string;
  bottomColor: string;
  color: string;
  variance: number;
  gradientDelta: number;
  bgMode: BubbleBgMode;
}

function toHex(r: number, g: number, b: number): string {
  const h = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

function median(values: number[]): number {
  if (values.length === 0) return 255;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function rgbDistance(a: [number, number, number], b: [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function hexToRgb(hex: string): [number, number, number] {
  const m = hex.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return [255, 255, 255];
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}

// Samples the perimeter ring of a bubble (avoiding dark ink strokes in the
// center) to accurately capture solid fills, top-to-bottom gradients (common on
// manhwa/webtoon narration boxes), and ornate/translucent art backgrounds.
export function sampleBubbleStyle(ctx: CanvasRenderingContext2D, b: Bubble, scale = 1): SampledStyle {
  const fallback: SampledStyle = {
    topColor: b.background,
    bottomColor: b.background,
    color: b.background,
    variance: 0,
    gradientDelta: 0,
    bgMode: b.isSfx ? "none" : "solid",
  };
  if (b.isSfx || b.shape === "sfx") {
    return { ...fallback, bgMode: "none" };
  }

  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
  const x0 = Math.max(0, Math.min(cw - 1, Math.floor(b.box.x * scale)));
  const y0 = Math.max(0, Math.min(ch - 1, Math.floor(b.box.y * scale)));
  const x1 = Math.max(x0 + 1, Math.min(cw, Math.ceil((b.box.x + b.box.w) * scale)));
  const y1 = Math.max(y0 + 1, Math.min(ch, Math.ceil((b.box.y + b.box.h) * scale)));
  const w = x1 - x0;
  const h = y1 - y0;

  try {
    const data = ctx.getImageData(x0, y0, w, h).data;
    const topR: number[] = [];
    const topG: number[] = [];
    const topB: number[] = [];
    const botR: number[] = [];
    const botG: number[] = [];
    const botB: number[] = [];
    const allR: number[] = [];
    const allG: number[] = [];
    const allB: number[] = [];

    const bandX = Math.max(2, Math.floor(w * 0.12));
    const bandY = Math.max(2, Math.floor(h * 0.12));
    const stride = Math.max(1, Math.floor(Math.sqrt((w * h) / 400)));

    for (let y = 0; y < h; y += stride) {
      for (let x = 0; x < w; x += stride) {
        const onRing = x < bandX || x >= w - bandX || y < bandY || y >= h - bandY;
        if (!onRing) continue;
        const idx = (y * w + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const bl = data[idx + 2];
        allR.push(r);
        allG.push(g);
        allB.push(bl);
        if (y < h * 0.38) {
          topR.push(r);
          topG.push(g);
          topB.push(bl);
        } else if (y > h * 0.62) {
          botR.push(r);
          botG.push(g);
          botB.push(bl);
        }
      }
    }

    if (allR.length < 4) return fallback;

    const mr = median(allR);
    const mg = median(allG);
    const mb = median(allB);
    const color = toHex(mr, mg, mb);

    const tr = topR.length >= 2 ? median(topR) : mr;
    const tg = topG.length >= 2 ? median(topG) : mg;
    const tb = topB.length >= 2 ? median(topB) : mb;
    const br = botR.length >= 2 ? median(botR) : mr;
    const bg = botG.length >= 2 ? median(botG) : mg;
    const bb = botB.length >= 2 ? median(botB) : mb;

    const topColor = toHex(tr, tg, tb);
    const bottomColor = toHex(br, bg, bb);

    let sumDist = 0;
    for (let i = 0; i < allR.length; i++) {
      sumDist += rgbDistance([allR[i], allG[i], allB[i]], [mr, mg, mb]);
    }
    const variance = sumDist / allR.length;
    const gradientDelta = rgbDistance([tr, tg, tb], [br, bg, bb]);

    // Ornate/busy translucent frames show high variance on the perimeter ring.
    // Smooth gradients have high top-to-bottom delta, so draw a gradient solid fill.
    const bgMode: BubbleBgMode =
      variance > 38 && gradientDelta < variance * 1.45 ? "frosted" : "solid";

    return { topColor, bottomColor, color, variance, gradientDelta, bgMode };
  } catch {
    return fallback;
  }
}

export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}
