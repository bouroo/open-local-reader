export type SourceLanguage = "auto" | "ja" | "ko" | "zh" | "en";
export type TargetLanguage = "th" | "en" | "ja" | "ko" | "zh" | "es" | "fr" | "de";
export type MangaLayout = "webtoon" | "paged" | "single";
export type ReadingDirection = "ltr" | "rtl";
export type OverlayStyle = "clean" | "subtle" | "original";
export type BubbleShape = "ellipse" | "rounded" | "rect" | "sfx";
export type BubbleBgMode = "solid" | "frosted" | "none";

export interface ModelInfo {
  id: string;
  supportsVision?: boolean;
  visionSource?: "api" | "heuristic";
  contextLength?: number;
  supportsJson?: boolean;
  ownedBy?: string;
}

export interface Profile {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  apiMode?: "chat" | "responses";
  textModel: string;
  visionModel: string;
  modelNote?: string;
  cachedModels?: ModelInfo[];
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
  concurrency: number;
  visionMaxDimension: number;
  mangaLayout: MangaLayout;
  readingDirection: ReadingDirection;
  overlayStyle: OverlayStyle;
  overlayFontScale: number;
  lowMemoryMode: boolean;
  autoTranslate: boolean;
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
  sampledBg?: string;
  textColor?: string;
  shape?: BubbleShape;
  bgMode?: BubbleBgMode;
  fontSize: number;
  isSfx: boolean;
  userEdited?: boolean;
}

export interface MangaPage {
  id: string;
  index: number;
  sourceUrl?: string;
  imageBlob?: Blob;
  imageUrl: string;
  width: number;
  height: number;
  bubbles: Bubble[];
  status?: "pending" | "translating" | "done" | "error";
  error?: string;
}

export interface MangaChapter {
  id: string;
  url: string;
  title: string;
  seriesKey?: string;
  pages: MangaPage[];
  prevUrl?: string;
  nextUrl?: string;
  fetchedAt: number;
}

export interface LlmError {
  status: number;
  message: string;
  code?: "missing_model" | "vision_unsupported" | "auth" | "not_found" | "payload_too_large" | "network";
}
