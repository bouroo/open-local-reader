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
  readingDirection: "ltr",
  overlayStyle: "clean",
  overlayFontScale: 1,
  lowMemoryMode: false,
  autoTranslate: true,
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
    if (merged.mangaLayout !== "webtoon" && merged.mangaLayout !== "paged" && merged.mangaLayout !== "single") {
      merged.mangaLayout = DEFAULT_SETTINGS.mangaLayout;
    }
    if (merged.readingDirection !== "ltr" && merged.readingDirection !== "rtl") {
      merged.readingDirection = DEFAULT_SETTINGS.readingDirection;
    }
    if (
      merged.overlayStyle !== "clean" &&
      merged.overlayStyle !== "subtle" &&
      merged.overlayStyle !== "original"
    ) {
      merged.overlayStyle = DEFAULT_SETTINGS.overlayStyle;
    }
    if (typeof merged.overlayFontScale !== "number" || !Number.isFinite(merged.overlayFontScale)) {
      merged.overlayFontScale = DEFAULT_SETTINGS.overlayFontScale;
    } else {
      merged.overlayFontScale = Math.max(0.85, Math.min(1.5, Number(merged.overlayFontScale.toFixed(2))));
    }
    if (typeof merged.lowMemoryMode !== "boolean") {
      merged.lowMemoryMode = DEFAULT_SETTINGS.lowMemoryMode;
    }
    if (typeof merged.autoTranslate !== "boolean") {
      merged.autoTranslate = DEFAULT_SETTINGS.autoTranslate;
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
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Storage quota exceeded or blocked (e.g. private browsing); keep in-memory state working.
  }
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
  try {
    localStorage.setItem(GLOSSARY_PREFIX + glossary.seriesKey, JSON.stringify(glossary));
  } catch {
    // Storage quota exceeded or blocked.
  }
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
  try {
    const list = loadRecentUrls().filter((u) => u !== url);
    list.unshift(url);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, MAX_RECENT)));
  } catch {
    // Storage quota exceeded or blocked.
  }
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

// Strip binary blobs and transient blob: URLs when persisting manga metadata.
// Image blobs are stored once in the `images` object store, avoiding gigabytes
// of write amplification when updating bubble translations across 100+ pages.
export async function putManga(manga: MangaChapter): Promise<void> {
  const lightweight: MangaChapter = {
    ...manga,
    pages: manga.pages.map((p) => ({
      ...p,
      imageBlob: undefined,
      imageUrl: "",
    })),
  };
  await (await getDb()).put("manga", lightweight);
}

export async function getImage(id: string): Promise<Blob | undefined> {
  const rec = await (await getDb()).get("images", id);
  return rec?.blob;
}

/**
 * Drops cached pages and image blobs for a chapter that are no longer part of
 * its fresh page manifest (for example preview/cover images an older extractor
 * picked up). Keeps blobs that still match a current page id so translations
 * and re-reads stay cached.
 */
export async function pruneChapterCache(url: string, keepPageIds: Set<string>): Promise<void> {
  const db = await getDb();
  const prefix = `${url}#`;
  const keys = await db.getAllKeys("images");
  const staleImageIds = keys.filter(
    (key): key is string => typeof key === "string" && key.startsWith(prefix) && !keepPageIds.has(key),
  );
  const existing = await db.get("manga", url);
  const stalePageIds = new Set(
    existing?.pages.filter((p) => p.id.startsWith(prefix) && !keepPageIds.has(p.id)).map((p) => p.id) ?? [],
  );
  for (const id of staleImageIds) stalePageIds.add(id);
  if (stalePageIds.size === 0) return;

  const imageTx = db.transaction("images", "readwrite");
  await Promise.all(Array.from(stalePageIds).map((id) => imageTx.store.delete(id)));
  await imageTx.done;

  if (existing) {
    await db.put("manga", {
      ...existing,
      pages: existing.pages.filter((p) => !stalePageIds.has(p.id)),
    });
  }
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
