export type GoogleFontCategory = "sans-serif" | "serif" | "monospace";
export type GoogleFontScript = "latin" | "thai" | "japanese" | "korean" | "chinese";

export interface GoogleFontMeta {
  family: string;
  category: GoogleFontCategory;
  weights: string;
  scripts: GoogleFontScript[];
}

export const SYSTEM_FONT_VALUES = ["serif", "sans"] as const;

export const SYSTEM_FONTS: { value: string; label: string }[] = [
  { value: "serif", label: "System Serif" },
  { value: "sans", label: "System Sans" },
];

export const GOOGLE_FONTS: GoogleFontMeta[] = [
  { family: "Sarabun", category: "sans-serif", weights: "400;700", scripts: ["latin", "thai"] },
  { family: "Kanit", category: "sans-serif", weights: "400;700", scripts: ["latin", "thai"] },
  { family: "Noto Sans Thai", category: "sans-serif", weights: "400;700", scripts: ["latin", "thai"] },
  { family: "Noto Serif Thai", category: "serif", weights: "400;700", scripts: ["latin", "thai"] },
  { family: "Prompt", category: "sans-serif", weights: "400;700", scripts: ["latin", "thai"] },
  { family: "Mitr", category: "sans-serif", weights: "400;700", scripts: ["latin", "thai"] },
  { family: "Mali", category: "sans-serif", weights: "400;700", scripts: ["latin", "thai"] },
  { family: "KoHo", category: "sans-serif", weights: "400;700", scripts: ["latin", "thai"] },
  { family: "IBM Plex Sans Thai", category: "sans-serif", weights: "400;700", scripts: ["latin", "thai"] },
  { family: "Trirong", category: "serif", weights: "400;700", scripts: ["latin", "thai"] },
  { family: "Taviraj", category: "serif", weights: "400;700", scripts: ["latin", "thai"] },
  { family: "Chakra Petch", category: "sans-serif", weights: "400;700", scripts: ["latin", "thai"] },
  { family: "Bai Jamjuree", category: "sans-serif", weights: "400;700", scripts: ["latin", "thai"] },
  { family: "Noto Sans JP", category: "sans-serif", weights: "400;700", scripts: ["japanese"] },
  { family: "Noto Serif JP", category: "serif", weights: "400;700", scripts: ["japanese"] },
  { family: "Noto Sans KR", category: "sans-serif", weights: "400;700", scripts: ["korean"] },
  { family: "Noto Serif KR", category: "serif", weights: "400;700", scripts: ["korean"] },
  { family: "Noto Sans SC", category: "sans-serif", weights: "400;700", scripts: ["chinese"] },
  { family: "Noto Serif SC", category: "serif", weights: "400;700", scripts: ["chinese"] },
  { family: "Inter", category: "sans-serif", weights: "400;700", scripts: ["latin"] },
  { family: "Roboto", category: "sans-serif", weights: "400;700", scripts: ["latin"] },
  { family: "Open Sans", category: "sans-serif", weights: "400;700", scripts: ["latin"] },
  { family: "Lato", category: "sans-serif", weights: "400;700", scripts: ["latin"] },
  { family: "Poppins", category: "sans-serif", weights: "400;700", scripts: ["latin"] },
  { family: "Montserrat", category: "sans-serif", weights: "400;700", scripts: ["latin"] },
  { family: "Nunito", category: "sans-serif", weights: "400;700", scripts: ["latin"] },
  { family: "Source Sans 3", category: "sans-serif", weights: "400;700", scripts: ["latin"] },
  { family: "Work Sans", category: "sans-serif", weights: "400;700", scripts: ["latin"] },
  { family: "DM Sans", category: "sans-serif", weights: "400;700", scripts: ["latin"] },
  { family: "Fira Sans", category: "sans-serif", weights: "400;700", scripts: ["latin"] },
  { family: "Noto Sans", category: "sans-serif", weights: "400;700", scripts: ["latin"] },
  { family: "Noto Serif", category: "serif", weights: "400;700", scripts: ["latin"] },
  { family: "Lora", category: "serif", weights: "400;700", scripts: ["latin"] },
  { family: "Merriweather", category: "serif", weights: "400;700", scripts: ["latin"] },
  { family: "Playfair Display", category: "serif", weights: "400;700", scripts: ["latin"] },
  { family: "Libre Baskerville", category: "serif", weights: "400;700", scripts: ["latin"] },
  { family: "Crimson Pro", category: "serif", weights: "400;700", scripts: ["latin"] },
  { family: "EB Garamond", category: "serif", weights: "400;700", scripts: ["latin"] },
  { family: "Source Serif 4", category: "serif", weights: "400;700", scripts: ["latin"] },
  { family: "Roboto Slab", category: "serif", weights: "400;700", scripts: ["latin"] },
  { family: "Bitter", category: "serif", weights: "400;700", scripts: ["latin"] },
  { family: "JetBrains Mono", category: "monospace", weights: "400;700", scripts: ["latin"] },
];

const BY_LOWER_FAMILY = new Map(GOOGLE_FONTS.map((font) => [font.family.toLowerCase(), font]));

export function findGoogleFont(value: string): GoogleFontMeta | undefined {
  return BY_LOWER_FAMILY.get(value.trim().toLowerCase());
}

export function googleFontCssUrl(font: GoogleFontMeta): string {
  const family = encodeURIComponent(font.family).replace(/%20/g, "+");
  return `https://fonts.googleapis.com/css2?family=${family}:wght@${font.weights}&display=swap`;
}

export function isSystemFont(value: string): boolean {
  return value === "serif" || value === "sans";
}

export function resolveFontFamily(value: string): string {
  if (value === "sans") return 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
  if (value === "serif") return 'ui-serif, Georgia, "Times New Roman", serif';
  const font = findGoogleFont(value);
  if (font) return `"${font.family}", ${font.category}`;
  return 'ui-serif, Georgia, "Times New Roman", serif';
}

export function filterGoogleFonts(query: string): GoogleFontMeta[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return GOOGLE_FONTS;
  return GOOGLE_FONTS.filter(
    (font) =>
      font.family.toLowerCase().includes(needle) ||
      font.category.includes(needle) ||
      font.scripts.some((script) => script.includes(needle)),
  );
}
