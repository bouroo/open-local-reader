import type { Bubble, GlossaryEntry, SourceLanguage, TargetLanguage } from "@/types";

export interface VlmBubble {
  box: [number, number, number, number];
  text: string;
  translation: string;
  background: string;
  is_sfx: boolean;
}

export const MANGA_SYSTEM_PROMPT = `You are a manga localization expert. Inspect the image and return ONLY JSON: {"bubbles":[{"box":[ymin,xmin,ymax,xmax],"text":"...","translation":"...","background":"#rrggbb","is_sfx":false}]}. box uses normalized 0-1000 coordinates relative to image height and width. "text" is the exact original text in the bubble, "translation" is a natural translation matching speaker tone, "background" is the dominant bubble fill color. Include sound effects with is_sfx true. Return [] if there is no text.`;

export function buildMangaUserPrompt(
  src: SourceLanguage,
  dst: TargetLanguage,
  glossary: GlossaryEntry[],
  seriesTitle: string,
  width: number,
  height: number,
): string {
  const glossaryLines = glossary.length
    ? glossary.map((g) => `- ${g.source} => ${g.target}`).join("\n")
    : "(none)";
  return [
    `Translate manga speech bubbles from ${src === "auto" ? "the detected source language" : src} into ${dst}.`,
    `Image size: ${width}x${height}. Series: "${seriesTitle}".`,
    `Glossary:\n${glossaryLines}`,
    "Return JSON only.",
  ].join("\n");
}

export function normalizeBubbles(raw: VlmBubble[], width: number, height: number): Bubble[] {
  const out: Bubble[] = [];
  raw.forEach((b, index) => {
    if (!Array.isArray(b.box) || b.box.length !== 4) return;
    const [ymin, xmin, ymax, xmax] = b.box.map((v) => Number(v) || 0);
    const x = Math.max(0, Math.min(width, (xmin / 1000) * width));
    const y = Math.max(0, Math.min(height, (ymin / 1000) * height));
    const x2 = Math.max(0, Math.min(width, (xmax / 1000) * width));
    const y2 = Math.max(0, Math.min(height, (ymax / 1000) * height));
    const w = Math.abs(x2 - x);
    const h = Math.abs(y2 - y);
    if (w < 8 || h < 8) return;
    const background = /^#[0-9a-f]{6}$/i.test(b.background) ? b.background : "#ffffff";
    out.push({
      id: `b${index}`,
      box: { x: Math.min(x, x2), y: Math.min(y, y2), w, h },
      source: typeof b.text === "string" ? b.text : "",
      translation: typeof b.translation === "string" ? b.translation : undefined,
      background,
      fontSize: Math.max(14, Math.round(h * 0.22)),
      isSfx: Boolean(b.is_sfx),
    });
  });
  return out;
}
