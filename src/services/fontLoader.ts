import { findGoogleFont, googleFontCssUrl } from "@/utils/googleFonts";

const loaded = new Set<string>();

function head(): HTMLElement | null {
  return typeof document !== "undefined" ? document.head : null;
}

export function ensureFontLoaded(value: string): void {
  if (value.trim().toLowerCase() === "sarabun") return;
  const font = findGoogleFont(value);
  if (!font) return;
  const root = head();
  if (!root) return;
  if (loaded.has(font.family)) return;
  const existing = Array.from(root.querySelectorAll("link[data-olt-font]")).some(
    (link) => link.getAttribute("data-olt-font") === font.family,
  );
  if (existing) {
    loaded.add(font.family);
    return;
  }
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = googleFontCssUrl(font);
  link.dataset.oltFont = font.family;
  root.appendChild(link);
  loaded.add(font.family);
}

export function resetLoadedFontsForTests(): void {
  loaded.clear();
}
