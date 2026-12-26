const IMAGE_OR_ARCHIVE = /\.(jpe?g|png|webp|avif|gif|cbz)(\?|#|$)/i;

// Manga is only inferred from the URL when it matches a configurable keyword
// (default: "manga", "toon") or points directly at an image / archive file.
// Everything else keeps the mode the user selected.
export function isMangaUrl(url: string, keywords: string[]): boolean {
  const lower = url.toLowerCase();
  if (keywords.some((k) => k.trim() && lower.includes(k.trim().toLowerCase()))) return true;
  return IMAGE_OR_ARCHIVE.test(url);
}
