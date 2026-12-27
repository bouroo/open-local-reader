export const THAI_RE = /[\u0E00-\u0E7F]/;

function segmentTextTokens(text: string): string[] {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    try {
      const seg = new Intl.Segmenter(THAI_RE.test(text) ? "th" : undefined, { granularity: "word" });
      return Array.from(seg.segment(text), (s) => s.segment);
    } catch {
      // fall through
    }
  }
  return Array.from(text);
}

function splitLongToken(ctx: CanvasRenderingContext2D, token: string, maxWidth: number): string[] {
  const parts = Array.from(token);
  const out: string[] = [];
  let cur = "";
  for (const ch of parts) {
    const next = cur + ch;
    if (ctx.measureText(next).width <= maxWidth || !cur) {
      cur = next;
    } else {
      out.push(cur);
      cur = ch;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const paragraphs = text.split(/\n+/).filter((p) => p.trim().length > 0);
  const lines: string[] = [];
  for (const para of paragraphs) {
    const hasSpaces = para.includes(" ");
    const tokens = hasSpaces ? para.split(/(\s+)/).filter((t) => t.length > 0) : segmentTextTokens(para);
    let current = "";
    for (const token of tokens) {
      if (hasSpaces && /^\s+$/.test(token)) {
        if (current) current += " ";
        continue;
      }
      const trimmedCurrent = hasSpaces ? current.trimEnd() : current;
      const candidate = hasSpaces ? (trimmedCurrent ? `${trimmedCurrent} ${token}` : token) : current + token;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
        continue;
      }
      if (trimmedCurrent) {
        lines.push(trimmedCurrent);
      }
      if (ctx.measureText(token).width > maxWidth) {
        const pieces = splitLongToken(ctx, token, maxWidth);
        for (let i = 0; i < pieces.length - 1; i++) {
          lines.push(pieces[i]);
        }
        current = pieces[pieces.length - 1] ?? "";
      } else {
        current = token;
      }
    }
    const finalLine = hasSpaces ? current.trimEnd() : current;
    if (finalLine) lines.push(finalLine);
  }
  return lines.length ? lines : [text];
}

export function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxHeight: number,
  startSize: number,
  fontFamily = "Sarabun, sans-serif",
  minSize = 8,
): { lines: string[]; size: number; lineHeight: number; fits: boolean } {
  const lhRatio = THAI_RE.test(text) ? 1.32 : 1.2;
  const floor = Math.max(8, Math.round(minSize));
  let size = Math.max(floor, Math.round(startSize));
  const safeMaxW = Math.max(12, maxWidth);
  const safeMaxH = Math.max(12, maxHeight);
  while (size >= floor) {
    ctx.font = `bold ${size}px ${fontFamily}`;
    const lines = wrap(ctx, text, safeMaxW);
    const lineHeight = size * lhRatio;
    if (lines.length * lineHeight <= safeMaxH) {
      return { lines, size, lineHeight, fits: true };
    }
    size -= size > 20 ? 2 : 1;
  }
  ctx.font = `bold ${floor}px ${fontFamily}`;
  const lines = wrap(ctx, text, safeMaxW);
  return { lines, size: floor, lineHeight: floor * lhRatio, fits: lines.length * floor * lhRatio <= safeMaxH };
}
