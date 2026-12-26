import type { Bubble, BubbleShape, GlossaryEntry, SourceLanguage, TargetLanguage } from "@/types";

export interface VlmBubble {
  box: [number, number, number, number];
  text: string;
  translation: string;
  background: string;
  is_sfx: boolean;
  shape?: string;
  text_color?: string;
}

const VALID_SHAPES = new Set<BubbleShape>(["ellipse", "rounded", "rect", "sfx"]);

export const MANGA_SYSTEM_PROMPT = `You are a manga and webtoon localization expert. Inspect the image and return ONLY valid JSON:
{"bubbles":[{"box":[ymin,xmin,ymax,xmax],"text":"...","translation":"...","background":"#rrggbb","text_color":"#rrggbb","shape":"ellipse|rounded|rect|sfx","is_sfx":false}]}

Rules:
- "box" uses normalized 0-1000 coordinates [ymin,xmin,ymax,xmax] tightly enclosing the original text region INSIDE the bubble/frame (do NOT include outer ornate borders or tails).
- Order bubbles in natural reading order (top-to-bottom).
- "text" is the exact original text in the bubble.
- "translation" is natural, expressive, character-appropriate localization (not stiff or overly literal). Keep length concise so it fits the bubble cleanly.
- "background" is the dominant fill color behind the text as #rrggbb.
- "text_color" is the original text ink color as #rrggbb (e.g. #111111 for dark ink, #ffffff for light ink).
- "shape": use "ellipse" for round/oval speech or thought bubbles, "rect" for rectangular narration/caption boxes, "rounded" for soft rounded boxes or ornate frames, and "sfx" for floating sound effects/text over artwork.
- Include sound effects with "is_sfx": true and "shape": "sfx".
- Ignore pure artwork, watermarks, or empty bubbles. Return {"bubbles":[]} if there is no text.`;

export function buildMangaUserPrompt(
  src: SourceLanguage,
  dst: TargetLanguage,
  glossary: GlossaryEntry[],
  seriesTitle: string,
  width: number,
  height: number,
): string {
  const glossaryLines = glossary.length
    ? glossary.map((g) => `- ${g.source} => ${g.target}${g.note ? ` (${g.note})` : ""}`).join("\n")
    : "(none)";
  return [
    `Translate manga/webtoon text bubbles from ${src === "auto" ? "the detected source language" : src} into ${dst}.`,
    `Image size: ${width}x${height}. Series: "${seriesTitle}".`,
    `Glossary:\n${glossaryLines}`,
    "Return JSON only.",
  ].join("\n");
}

function normalizeHex(value: unknown, fallback: string): string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim() : fallback;
}

function inferShape(b: VlmBubble, w: number, h: number): BubbleShape {
  if (b.is_sfx) return "sfx";
  if (typeof b.shape === "string") {
    const s = b.shape.trim().toLowerCase() as BubbleShape;
    if (VALID_SHAPES.has(s)) return s;
  }
  const aspect = w / Math.max(1, h);
  if (aspect >= 0.55 && aspect <= 1.8) return "ellipse";
  return "rounded";
}

export function normalizeBubbles(raw: VlmBubble[], width: number, height: number): Bubble[] {
  const out: Bubble[] = [];
  raw.forEach((b, index) => {
    if (!b || !Array.isArray(b.box) || b.box.length !== 4) return;
    const [ymin, xmin, ymax, xmax] = b.box.map((v) => Number(v) || 0);
    const x = Math.max(0, Math.min(width, (xmin / 1000) * width));
    const y = Math.max(0, Math.min(height, (ymin / 1000) * height));
    const x2 = Math.max(0, Math.min(width, (xmax / 1000) * width));
    const y2 = Math.max(0, Math.min(height, (ymax / 1000) * height));
    const w = Math.abs(x2 - x);
    const h = Math.abs(y2 - y);
    if (w < 8 || h < 8) return;
    const background = normalizeHex(b.background, "#ffffff");
    const textColor = typeof b.text_color === "string" && /^#[0-9a-f]{6}$/i.test(b.text_color.trim())
      ? b.text_color.trim()
      : undefined;
    const isSfx = Boolean(b.is_sfx);
    const shape = inferShape(b, w, h);
    const areaEstimate = Math.sqrt(Math.max(1, w * h));
    const fontSize = Math.max(13, Math.min(34, Math.round(areaEstimate * 0.14)));
    out.push({
      id: `b${index}`,
      box: { x: Math.min(x, x2), y: Math.min(y, y2), w, h },
      source: typeof b.text === "string" ? b.text : "",
      translation: typeof b.translation === "string" ? b.translation : undefined,
      background,
      ...(textColor ? { textColor } : {}),
      shape,
      fontSize,
      isSfx,
    });
  });
  out.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  return out;
}
