import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { Chapter, Glossary, MangaChapter, Settings } from "@/types";

const SETTINGS_KEY = "olt.settings";
const GLOSSARY_PREFIX = "olt.glossary.";
const RECENT_KEY = "olt.recent";
const MAX_RECENT = 50;

export const DEFAULT_SETTINGS: Settings = {
  activeProfileId: null,
  profiles: [],
  sourceLanguage: "auto",
  targetLanguage: "th",
  theme: "dark",
  fontSize: 18,
  fontFamily: "serif",
  viewMode: "bilingual",
  mangaUrlKeywords: ["manga", "toon"],
  concurrency: 2,
  visionMaxDimension: 1600,
  mangaLayout: "webtoon",
  overlayStyle: "clean",
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS, mangaUrlKeywords: [...DEFAULT_SETTINGS.mangaUrlKeywords] };
    const parsed = JSON.parse(raw) as Partial<Settings>;
    const merged: Settings = { ...DEFAULT_SETTINGS, ...parsed };
    if (!Array.isArray(merged.mangaUrlKeywords)) {
      merged.mangaUrlKeywords = [...DEFAULT_SETTINGS.mangaUrlKeywords];
    }
    if (typeof merged.concurrency !== "number" || !Number.isFinite(merged.concurrency)) {
      merged.concurrency = DEFAULT_SETTINGS.concurrency;
    } else {
      merged.concurrency = Math.max(1, Math.min(4, Math.round(merged.concurrency)));
    }
    if (typeof merged.visionMaxDimension !== "number" || !Number.isFinite(merged.visionMaxDimension)) {
      merged.visionMaxDimension = DEFAULT_SETTINGS.visionMaxDimension;
    }
    if (merged.mangaLayout !== "webtoon" && merged.mangaLayout !== "paged") {
      merged.mangaLayout = DEFAULT_SETTINGS.mangaLayout;
    }
    if (
      merged.overlayStyle !== "clean" &&
      merged.overlayStyle !== "subtle" &&
      merged.overlayStyle !== "original"
    ) {
      merged.overlayStyle = DEFAULT_SETTINGS.overlayStyle;
    }
    if (!Array.isArray(merged.profiles)) {
      merged.profiles = [];
    }
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS, mangaUrlKeywords: [...DEFAULT_SETTINGS.mangaUrlKeywords] };
  }
}

export function saveSettings(settings: Settings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function loadGlossary(seriesKey: string): Glossary {
  try {
    const raw = localStorage.getItem(GLOSSARY_PREFIX + seriesKey);
    if (!raw) return { seriesKey, entries: [] };
    const parsed = JSON.parse(raw) as Partial<Glossary>;
    return { seriesKey, entries: Array.isArray(parsed.entries) ? parsed.entries : [] };
  } catch {
    return { seriesKey, entries: [] };
  }
}

export function saveGlossary(glossary: Glossary): void {
  localStorage.setItem(GLOSSARY_PREFIX + glossary.seriesKey, JSON.stringify(glossary));
}

export function loadRecentUrls(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function pushRecentUrl(url: string): void {
  const list = loadRecentUrls().filter((u) => u !== url);
  list.unshift(url);
  localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, MAX_RECENT)));
}

export interface OLTDB extends DBSchema {
  chapters: { key: string; value: Chapter };
  manga: { key: string; value: MangaChapter };
  images: { key: string; value: { id: string; blob: Blob } };
}

let dbPromise: Promise<IDBPDatabase<OLTDB>> | null = null;

function getDb(): Promise<IDBPDatabase<OLTDB>> {
  if (!dbPromise) {
    dbPromise = openDB<OLTDB>("olt", 1, {
      upgrade(db) {
        db.createObjectStore("chapters", { keyPath: "id" });
        db.createObjectStore("manga", { keyPath: "id" });
        db.createObjectStore("images", { keyPath: "id" });
      },
    });
  }
  return dbPromise;
}

export async function getChapter(id: string): Promise<Chapter | undefined> {
  return (await getDb()).get("chapters", id);
}

export async function putChapter(chapter: Chapter): Promise<void> {
  await (await getDb()).put("chapters", chapter);
}

export async function getManga(id: string): Promise<MangaChapter | undefined> {
  return (await getDb()).get("manga", id);
}

export async function putManga(manga: MangaChapter): Promise<void> {
  await (await getDb()).put("manga", manga);
}

export async function getImage(id: string): Promise<Blob | undefined> {
  const rec = await (await getDb()).get("images", id);
  return rec?.blob;
}

export async function putImage(id: string, blob: Blob): Promise<void> {
  await (await getDb()).put("images", { id, blob });
}

export async function clearAll(): Promise<void> {
  const db = await getDb();
  await Promise.all([
    db.clear("chapters"),
    db.clear("manga"),
    db.clear("images"),
  ]);
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const key = localStorage.key(i);
    if (key?.startsWith("olt.")) localStorage.removeItem(key);
  }
}
