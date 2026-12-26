export type SourceLanguage = "auto" | "ja" | "ko" | "zh" | "en";
export type TargetLanguage = "th" | "en" | "ja" | "ko" | "zh" | "es" | "fr" | "de";

export interface Profile {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  textModel: string;
  visionModel: string;
}

export interface Settings {
  activeProfileId: string | null;
  profiles: Profile[];
  sourceLanguage: SourceLanguage;
  targetLanguage: TargetLanguage;
  theme: "light" | "dark" | "sepia";
  fontSize: number;
  fontFamily: string;
  viewMode: "translated" | "bilingual" | "side-by-side";
  mangaUrlKeywords: string[];
}

export interface GlossaryEntry {
  source: string;
  target: string;
  note?: string;
}

export interface Glossary {
  seriesKey: string;
  entries: GlossaryEntry[];
}

export interface Paragraph {
  id: string;
  source: string;
  sourceHtml?: string;
  translation?: string;
}

export interface Chapter {
  id: string;
  url: string;
  title: string;
  seriesKey: string;
  paragraphs: Paragraph[];
  prevUrl?: string;
  nextUrl?: string;
  fetchedAt: number;
}

export interface Bubble {
  id: string;
  box: { x: number; y: number; w: number; h: number };
  source: string;
  translation?: string;
  background: string;
  fontSize: number;
  isSfx: boolean;
}

export interface MangaPage {
  id: string;
  index: number;
  imageBlob: Blob;
  imageUrl: string;
  width: number;
  height: number;
  bubbles: Bubble[];
}

export interface MangaChapter {
  id: string;
  url: string;
  title: string;
  pages: MangaPage[];
  prevUrl?: string;
  nextUrl?: string;
  fetchedAt: number;
}

export interface LlmError {
  status: number;
  message: string;
}
