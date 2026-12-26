import type { GlossaryEntry, Paragraph, SourceLanguage, TargetLanguage } from "@/types";

const SOURCE_NAMES: Record<SourceLanguage, string> = {
  auto: "the source language (auto-detect it)",
  ja: "Japanese",
  ko: "Korean",
  zh: "Chinese",
  en: "English",
};

const TARGET_NAMES: Record<TargetLanguage, string> = {
  th: "Thai",
  en: "English",
  ja: "Japanese",
  ko: "Korean",
  zh: "Chinese",
  es: "Spanish",
  fr: "French",
  de: "German",
};

export function buildNovelSystemPrompt(
  src: SourceLanguage,
  dst: TargetLanguage,
  glossary: GlossaryEntry[],
  seriesTitle: string,
): string {
  const glossaryLines =
    glossary.length > 0
      ? glossary
          .map((g) => `- ${g.source} => ${g.target}${g.note ? ` (${g.note})` : ""}`)
          .join("\n")
      : "(none)";
  return [
    `You are a professional literary translator. Translate the numbered paragraphs from ${SOURCE_NAMES[src]} into ${TARGET_NAMES[dst]}.`,
    "Rules: produce natural, culturally adapted, novel-grade prose — never stiff or literal; keep each paragraph's meaning, tone, pronouns, and honorifics; refer to characters by the glossary's target names; return ONLY the translations as a numbered list \"1. ...\" with exactly the same count and order, no commentary.",
    `Series: "${seriesTitle}".`,
    `Glossary:\n${glossaryLines}`,
  ].join("\n");
}

export function buildNovelUserPrompt(chunk: Paragraph[], startIndex: number): string {
  return chunk.map((p, i) => `${startIndex + i + 1}. ${p.source}`).join("\n\n");
}

const ITEM_PREFIX_RE = /^(?:\[(\d+)\]|(\d+)[.)])\s*(.*)$/;

export function parseNovelResponse(raw: string, chunk: Paragraph[]): string[] {
  const cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, "");
  const lines = cleaned
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const items: string[] = [];
  let current: string | null = null;
  for (const line of lines) {
    const m = line.match(ITEM_PREFIX_RE);
    if (m) {
      if (current !== null) items.push(current.trim());
      current = m[3];
    } else if (current !== null) {
      current += " " + line;
    }
  }
  if (current !== null) items.push(current.trim());
  if (items.length !== chunk.length) {
    throw new Error("Translation count mismatch");
  }
  return items;
}
