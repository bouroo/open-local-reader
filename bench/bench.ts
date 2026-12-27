import { Window } from "happy-dom";
import { readFileSync, writeFileSync } from "node:fs";

const win = new Window();
Object.defineProperty(globalThis, "DOMParser", { value: win.DOMParser, configurable: true, writable: true });
Object.defineProperty(globalThis, "document", { value: win.document, configurable: true, writable: true });
Object.defineProperty(globalThis, "window", { value: win, configurable: true, writable: true });

const { parseChapter, formatProxyError } = await import("../src/services/novelParser.ts");
const { fitText, renderPage, sampleBubbleStyle } = await import("../src/services/mangaPipeline.ts");
const { extractGenericImages, extractGenericNav } = await import("../src/plugins/builtin/generic.ts");
const { detectSequentialTail } = await import("../src/plugins/sequentialTail.ts");
const { mangaSeriesKey } = await import("../src/plugins/seriesKey.ts");
const { extractJsonPayload } = await import("../src/services/llmClient.ts");
const { normalizeBubbles } = await import("../src/prompts/mangaPrompt.ts");
const { parseNovelResponse, buildNovelUserPrompt } = await import("../src/prompts/novelPrompt.ts");

type AnyRecord = { i: number; fn: string; args: unknown[]; kwargs: Record<string, unknown>; result: unknown; error: unknown };

function median(values: number[]): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function fakeMeasureCtx(): Record<string, unknown> {
  const ctx: Record<string, unknown> = { font: "" };
  ctx.measureText = (text: string) => {
    const size = Number(String(ctx.font).match(/(\d+)px/)?.[1] ?? 10);
    return { width: text.length * size * 0.5 };
  };
  return ctx;
}

type BenchCanvas = Record<string, unknown> & { width: number; height: number };
function makeCanvas(desc: { width: number; height: number; seed: number }): BenchCanvas {
  const canvas: BenchCanvas = { width: desc.width, height: desc.height };
  const ctx: Record<string, unknown> = { canvas };
  for (const m of [
    "save", "restore", "setTransform", "drawImage", "beginPath", "ellipse",
    "moveTo", "arcTo", "closePath", "fill", "strokeText", "fillText", "fillRect", "stroke",
  ]) {
    ctx[m] = () => {};
  }
  ctx.createLinearGradient = () => ({ addColorStop: () => {} });
  ctx.measureText = (text: string) => {
    const size = Number(String(ctx.font ?? "").match(/(\d+)px/)?.[1] ?? 10);
    return { width: text.length * size * 0.5 };
  };
  ctx.getImageData = (_x: number, _y: number, w: number, h: number) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const idx = (j * w + i) * 4;
        data[idx] = (i * 3 + j * 5 + desc.seed * 7) % 256;
        data[idx + 1] = (i * 7 + j * 11 + desc.seed * 13 + 40) % 256;
        data[idx + 2] = (i * 13 + j * 29 + desc.seed * 17 + 90) % 256;
        data[idx + 3] = 255;
      }
    }
    return { data, width: w, height: h };
  };
  canvas.getContext = () => ctx as unknown as CanvasRenderingContext2D;
  return canvas;
}

function resolveArg(arg: unknown): unknown {
  if (arg && typeof arg === "object" && "$file" in (arg as Record<string, unknown>)) {
    return readFileSync(new URL(`../${(arg as { $file: string }).$file}`, import.meta.url), "utf8");
  }
  return arg;
}

function runFn(fn: string, args: unknown[], kwargs: Record<string, unknown>): unknown {
  const a = args.map(resolveArg);
  switch (fn) {
    case "fitText":
      return fitText(fakeMeasureCtx() as unknown as CanvasRenderingContext2D, a[0] as string, a[1] as number, a[2] as number, a[3] as number, a[4] as string | undefined, a[5] as number | undefined);
    case "renderPage": {
      renderPage(makeCanvas(a[0] as { width: number; height: number; seed: number }) as unknown as HTMLCanvasElement, a[1] as Parameters<typeof renderPage>[1], a[2] as Parameters<typeof renderPage>[2]);
      return "ok";
    }
    case "sampleBubbleStyle": {
      const canvas = makeCanvas(a[0] as { width: number; height: number; seed: number });
      return sampleBubbleStyle(canvas.getContext() as CanvasRenderingContext2D, a[1] as Parameters<typeof sampleBubbleStyle>[1], a[2] as number | undefined);
    }
    case "extractGenericImages":
      return extractGenericImages(a[0] as string, a[1] as string);
    case "extractGenericNav":
      return extractGenericNav(a[0] as string, a[1] as string);
    case "detectSequentialTail":
      return detectSequentialTail(a[0] as string[], a[1] as string, kwargs as Parameters<typeof detectSequentialTail>[2]);
    case "parseChapter":
      return parseChapter(a[0] as string, a[1] as string);
    case "extractJsonPayload":
      return extractJsonPayload(a[0] as string);
    case "normalizeBubbles":
      return normalizeBubbles(a[0] as Parameters<typeof normalizeBubbles>[0], a[1] as number, a[2] as number);
    case "mangaSeriesKey":
      return mangaSeriesKey(a[0] as string);
    case "formatProxyError":
      return formatProxyError(a[0] as number, a[1] as string, a[2] as string, a[3] as string);
    case "parseNovelResponse":
      return parseNovelResponse(a[0] as string, a[1] as Parameters<typeof parseNovelResponse>[1]);
    case "buildNovelUserPrompt":
      return buildNovelUserPrompt(a[0] as Parameters<typeof buildNovelUserPrompt>[0], a[1] as number);
    default:
      throw new Error(`unknown fn ${fn}`);
  }
}

const ARTICLE = { $file: "hone-article.html" };
const VIEWER = { $file: "hone-viewer.html" };
const ARTICLE_URL = "https://en.hentai-one.com/articles/4395705";
const VIEWER_URL = "https://en.hentai-one.com/articles/4395705/viewer";

function chapterHtml(paragraphs: string[], extra = ""): string {
  return `<html><head><title>Ch</title></head><body><h1>Chapter 1</h1><article>${paragraphs
    .map((p) => `<p>${p}</p>`)
    .join("")}</article>${extra}</body></html>`;
}

function bubble(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "b0",
    box: { x: 100, y: 100, w: 200, h: 100 },
    source: "original",
    translation: "Hello world, this is a translation.",
    background: "#ffffff",
    shape: "ellipse",
    fontSize: 20,
    isSfx: false,
    ...over,
  };
}

function buildInputs(): { fn: string; args: unknown[]; kwargs: Record<string, unknown> }[] {
  const R = (fn: string, args: unknown[], kwargs: Record<string, unknown> = {}) => ({ fn, args, kwargs });
  const out: { fn: string; args: unknown[]; kwargs: Record<string, unknown> }[] = [];

  const thaiLong =
    "สวัสดีครับยินดีต้อนรับสู่โลกใหม่ของเราในวันนี้เราจะพูดคุยกันเรื่องราวมากมายที่น่าสนใจสำหรับทุกคน";
  const thaiPara =
    "ในตอนเช้าตรู่แสงแดดแรกส่องผ่านหน้าต่างห้องนอนของเธอ เธอลืมตาขึ้นมาพร้อมกับเสียงนกร้องไห้เบาๆ " +
    "วันนี้เป็นวันที่สำคัญที่สุดของชีวิตของเธอ เธอต้องทำตามแผนที่วางไว้ตั้งแต่เมื่อวาน";
  const englishLong =
    "The quick brown fox jumps over the lazy dog. Pack my box with five dozen liquor jugs. " +
    "How vexingly quick daft zebras jump! The five boxing wizards jump quickly. Sphinx of black quartz, judge my vow.";
  const japanese = "こんにちは世界、今日はとても良い天気です。";
  const korean = "안녕하세요, 오늘 날씨가 정말 좋네요.";

  const fitTexts: [string, number, number, number, string?, number?][] = [
    ["hello world this is a test", 80, 200, 16],
    ["สวัสดีครับยินดีต้อนรับสู่โลกใหม่", 100, 200, 16],
    ["word ".repeat(40), 60, 20, 20],
    ["word ".repeat(30), 60, 24, 32, "Sarabun, sans-serif", 18],
    ["", 100, 100, 16],
    ["x", 100, 100, 16],
    ["🎉🎉🎉🎉🎉", 100, 100, 16],
    ["Hello 🎉 world 🎉 again", 80, 120, 16],
    [thaiLong, 120, 120, 18],
    [thaiLong, 60, 60, 20],
    [thaiPara, 200, 300, 16],
    [thaiPara, 90, 90, 20],
    [englishLong, 150, 200, 16],
    [englishLong, 60, 40, 20],
    [japanese, 120, 120, 16],
    [korean, 120, 120, 16],
    ["a".repeat(500), 100, 100, 16],
    ["word ".repeat(200), 120, 400, 18],
    ["Line one\nLine two\nLine three", 100, 200, 16],
    ["Supercalifragilisticexpialidocious", 50, 100, 16],
    ["Hello, world!", 10, 10, 16],
    ["Hello, world!", 12, 12, 8, "Sarabun, sans-serif", 8],
    ["สวัสดี", 12, 12, 8],
    ["Mixed ไทย and English text here", 100, 100, 16],
    ["\n\n\n", 100, 100, 16],
    ["   ", 100, 100, 16],
    ["word", 200, 200, 52],
    ["word", 200, 200, 8],
    ["word", 200, 200, 4],
    ["word", 200, 200, 16, "Sarabun, sans-serif", 30],
  ];
  for (const [text, w, h, size, font, min] of fitTexts) {
    out.push(R("fitText", font !== undefined ? [text, w, h, size, font, min] : [text, w, h, size]));
  }

  const pageWith = (bubbles: unknown[], width = 800, height = 1200) => ({
    id: "p1",
    index: 0,
    imageUrl: "https://cdn.example.com/1.webp",
    width,
    height,
    bubbles,
  });
  out.push(R("renderPage", [{ width: 800, height: 1200, seed: 1 }, pageWith([]), { showOriginal: false, overlayStyle: "clean", fontScale: 1 }]));
  out.push(R("renderPage", [{ width: 800, height: 1200, seed: 1 }, pageWith([bubble()]), { showOriginal: false, overlayStyle: "clean", fontScale: 1 }]));
  out.push(R("renderPage", [
    { width: 800, height: 1200, seed: 2 },
    pageWith([
      bubble({ id: "b1", box: { x: 100, y: 100, w: 200, h: 100 }, translation: "Hello world" }),
      bubble({ id: "b2", box: { x: 300, y: 300, w: 180, h: 90 }, translation: thaiLong, shape: "rounded" }),
      bubble({ id: "b3", box: { x: 100, y: 500, w: 240, h: 60 }, translation: "BOOM!", shape: "sfx", isSfx: true }),
      bubble({ id: "b4", box: { x: 200, y: 700, w: 160, h: 120 }, translation: "Narration box text here.", shape: "rect", bgMode: "frosted" }),
      bubble({ id: "b5", box: { x: 100, y: 900, w: 200, h: 100 }, translation: "", shape: "ellipse" }),
      bubble({ id: "b6", box: { x: 100, y: 1000, w: 200, h: 100 }, translation: "Edited", userEdited: true }),
    ]),
    { showOriginal: false, overlayStyle: "clean", fontScale: 1 },
  ]));
  out.push(R("renderPage", [{ width: 2048, height: 4096, seed: 3 }, pageWith(Array.from({ length: 12 }, (_, i) => bubble({ id: `b${i}`, box: { x: 100 + (i % 3) * 200, y: 100 + i * 200, w: 200, h: 100 }, translation: `Bubble ${i}: ${thaiPara}` })), 2048, 4096), { showOriginal: false, overlayStyle: "subtle", fontScale: 1.2 }]));
  out.push(R("renderPage", [{ width: 800, height: 1200, seed: 1 }, pageWith([bubble()]), { showOriginal: true }]));
  out.push(R("renderPage", [{ width: 375, height: 667, seed: 4 }, pageWith([bubble({ box: { x: 20, y: 20, w: 300, h: 80 }, translation: "Small phone bubble" })], 375, 667), { showOriginal: false, overlayStyle: "clean", fontScale: 0.85, lowMemory: true }]));

  for (let i = 0; i < 12; i++) {
    out.push(R("sampleBubbleStyle", [
      { width: 800, height: 1200, seed: i + 1 },
      bubble({ box: { x: 100 + i * 10, y: 100 + i * 15, w: 200, h: 100 }, background: i % 2 ? "#123456" : "#ffffff" }),
      i % 3 === 0 ? 0.5 : i % 3 === 1 ? 1 : 2,
    ]));
  }
  out.push(R("sampleBubbleStyle", [{ width: 800, height: 1200, seed: 9 }, bubble({ isSfx: true, shape: "sfx" }), 1]));
  out.push(R("sampleBubbleStyle", [{ width: 800, height: 1200, seed: 9 }, bubble({ box: { x: 0, y: 0, w: 1, h: 1 } }), 1]));
  out.push(R("sampleBubbleStyle", [{ width: 800, height: 1200, seed: 9 }, bubble({ box: { x: 900, y: 900, w: 200, h: 200 } }), 1]));

  out.push(R("extractGenericImages", [ARTICLE, ARTICLE_URL]));
  out.push(R("extractGenericImages", [VIEWER, VIEWER_URL]));
  out.push(R("extractGenericImages", [
    `<html><body><img src="/wp-content/uploads/logo.png" alt="site logo"><img data-src="/uploads/001.jpg"><img src="/uploads/002.jpg"><img src="/uploads/banner.gif"></body></html>`,
    "https://example.com/chapter/5/",
  ]));
  out.push(R("extractGenericImages", [`<html><body><img class="thumb_flag" src="/images/jap.png"><img src="/images/load_error.png"><img src="/uploads/001.jpg"></body></html>`, "https://example.com/ch/1/"]));
  out.push(R("extractGenericImages", [
    `<html><body><img src="https://cdn.imagedeliveries.com/4431428/thumbnails/cover.webp"><img src="https://cdn.imagedeliveries.com/4431428/thumbnails/10.webp"><img src="https://cdn.imagedeliveries.com/4431428/thumbnails/1.webp"><img src="https://cdn.imagedeliveries.com/4431428/thumbnails/2.webp"><img src="https://cdn.imagedeliveries.com/9999999/thumbnails/1.webp"></body></html>`,
    "https://en.hentai-one.com/articles/4431428",
  ]));
  out.push(R("extractGenericImages", [`<html><body><script>ts_reader.run({not json});</script><img src="/uploads/001.jpg"></body></html>`, "https://example.com/chapter/5/"]));
  out.push(R("extractGenericImages", [``, "https://example.com/"]));
  out.push(R("extractGenericImages", [`<html><body><p>no images here</p></body></html>`, "https://example.com/"]));
  out.push(R("extractGenericImages", [`<html><body>${Array.from({ length: 60 }, (_, i) => `<img src="/uploads/${String(i + 1).padStart(3, "0")}.jpg">`).join("")}</body></html>`, "https://example.com/ch/9/"]));
  out.push(R("extractGenericImages", [`<html><body><img src="not a url"><img src="/ok.jpg"></body></html>`, "https://example.com/ch/1/"]));
  out.push(R("extractGenericImages", [`<html><body><img data-lazy-src="/lazy/1.webp"><img data-src="/lazy/2.webp"><img src="/lazy/3.webp"></body></html>`, "https://example.com/ch/1/"]));

  out.push(R("extractGenericNav", [ARTICLE, ARTICLE_URL]));
  out.push(R("extractGenericNav", [VIEWER, VIEWER_URL]));
  out.push(R("extractGenericNav", [`<html><body><a href="/book/chapter-0">Previous Chapter</a><a href="/book/chapter-2">Next Chapter</a></body></html>`, "https://example.com/book/chapter-1"]));
  out.push(R("extractGenericNav", [`<html><body><a href="/gallery/1796479/2/">Next</a><a href="/gallery/1796478/">Previous</a></body></html>`, "https://imhentai.xxx/gallery/1796479/"]));
  out.push(R("extractGenericNav", [`<html><body><a href="/chapter-2">Next</a></body></html>`, "https://www.mangakimi.com/series-53/"]));
  out.push(R("extractGenericNav", [`<html><body><a href="/x">Random</a></body></html>`, "https://example.com/"]));
  out.push(R("extractGenericNav", [``, "https://example.com/"]));
  out.push(R("extractGenericNav", [`<html><body><a href="/next">→</a><a href="/prev">←</a></body></html>`, "https://example.com/ch/1"]));

  const seq = (n: number, ext = "jpg", pad = false) =>
    Array.from({ length: n }, (_, i) => `https://cdn.example.com/ch1/${pad ? String(i + 1).padStart(2, "0") : i + 1}.${ext}`);
  out.push(R("detectSequentialTail", [seq(6), `<html><body><img src="https://imgx.mghcdn.com/the-villainess-starts-from-scratch/27/1.jpg" data-reader-page="0"/><p>1/6</p></body></html>`]));
  out.push(R("detectSequentialTail", [seq(3, "png", true), `<html><body></body></html>`]));
  out.push(R("detectSequentialTail", [["https://cdn.example.com/ch1/1.jpg", "https://cdn.example.com/ch1/3.jpg"], `<html></html>`]));
  out.push(R("detectSequentialTail", [["https://cdn.example.com/a/1.jpg", "https://cdn.example.com/b/2.jpg"], `<html></html>`]));
  out.push(R("detectSequentialTail", [seq(15), `<html></html>`]));
  out.push(R("detectSequentialTail", [seq(2), `<html></html>`]));
  out.push(R("detectSequentialTail", [seq(1), `<html></html>`]));
  out.push(R("detectSequentialTail", [[], `<html></html>`]));
  out.push(R("detectSequentialTail", [seq(20, "webp"), `<html><body><img data-reader-page="0"></body></html>`]));
  out.push(R("detectSequentialTail", [seq(4), `<html></html>`], { manifestComplete: true }));
  out.push(R("detectSequentialTail", [seq(6), `<html><body><p>6/6</p></body></html>`]));
  out.push(R("detectSequentialTail", [["https://cdn.example.com/ch1/01.jpg?x=1", "https://cdn.example.com/ch1/02.jpg?x=1"], `<html></html>`]));
  out.push(R("detectSequentialTail", [["https://cdn.example.com/ch1/1.jpg", "https://cdn.example.com/ch1/2.png"], `<html></html>`]));
  out.push(R("detectSequentialTail", [seq(12), `<html><body><img data-reader-page="0"></body></html>`]));

  const novelGood = chapterHtml([
    "This is the first paragraph of the chapter, long enough to count.",
    "This is the second paragraph with some <em>emphasis</em> and more text.",
    "This is the third paragraph and it also has enough characters.",
  ], `<a href="/book/chapter-0">Previous Chapter</a><a href="/book/chapter-2">Next Chapter</a>`);
  out.push(R("parseChapter", [novelGood, "https://example.com/book/chapter-1"]));
  out.push(R("parseChapter", [ARTICLE, ARTICLE_URL]));
  out.push(R("parseChapter", [VIEWER, VIEWER_URL]));
  out.push(R("parseChapter", [`<html><body><div>hello</div></body></html>`, "https://example.com/x"]));
  out.push(R("parseChapter", [`<!DOCTYPE html><html><head><title>Just a moment...</title></head><body><script>window._cf_chl_opt = {};</script></body></html>`, "https://imhentai.xxx/gallery/1796479/"]));
  out.push(R("parseChapter", [`<html><body><img src="/1.jpg"><img src="/2.jpg"></body></html>`, "https://imhentai.xxx/gallery/1796479/"]));
  out.push(R("parseChapter", [``, "https://example.com/"]));
  out.push(R("parseChapter", [chapterHtml(Array.from({ length: 60 }, (_, i) => `Paragraph ${i + 1}: the hero walked through the forest and saw many strange things in the distance, wondering what lay beyond the hill.`)), "https://royalroad.com/fiction/123/chapter/1"]));
  out.push(R("parseChapter", [chapterHtml([thaiPara, thaiPara, thaiPara], `<a href="/book/chapter-2">Next</a>`), "https://example.com/book/chapter-1"]));
  out.push(R("parseChapter", [`<html><head><title>T</title></head><body><h1>Head</h1><div class="p-novel__body"><p>Long enough paragraph one for syosetu site selector testing here.</p><p>Long enough paragraph two for syosetu site selector testing here.</p></div></body></html>`, "https://ncode.syosetu.com/n1234/1/"]));
  out.push(R("parseChapter", [`<html><body><article><p>Short</p><p>Also short</p></article></body></html>`, "https://example.com/x"]));
  out.push(R("parseChapter", [`<html><body><article><p>Text with <script>alert(1)</script> and <b>bold</b> and <a href="https://evil.example">link</a> and <unknown>tag</unknown> here for sanitization testing.</p><p>Second long enough paragraph for the sanitization test case here.</p></article></body></html>`, "https://example.com/x"]));

  const jsonCases: string[] = [
    '{"bubbles":[]}',
    '```json\n{"bubbles":[{"box":[1,2,3,4],"text":"hi","translation":"สวัสดี","background":"#ffffff","is_sfx":false}]}\n```',
    '<think>reasoning here</think>{"bubbles":[]}',
    'Here is the JSON: {"bubbles":[{"box":[0,0,100,100],"text":"a","translation":"b","background":"#000000","is_sfx":false}]} hope that helps',
    '[{"a":1},{"a":2}]',
    'plain text no json',
    '',
    '   ',
    '{"unclosed": true',
    '```json\n[1,2,3]\n```',
    'prefix { "a": 1 } suffix',
    '{"bubbles":[{"box":[1,2,3,4],"text":"🎉","translation":"🎉","background":"#ffffff","is_sfx":false}]}',
  ];
  for (const raw of jsonCases) out.push(R("extractJsonPayload", [raw]));

  const bubbleRaw = (over: Record<string, unknown> = {}) => ({
    box: [100, 100, 200, 300],
    text: "hello",
    translation: "สวัสดี",
    background: "#ffffff",
    is_sfx: false,
    ...over,
  });
  out.push(R("normalizeBubbles", [[], 800, 1200]));
  out.push(R("normalizeBubbles", [[bubbleRaw()], 800, 1200]));
  out.push(R("normalizeBubbles", [[bubbleRaw({ box: [0, 0, 5, 5] })], 800, 1200]));
  out.push(R("normalizeBubbles", [[bubbleRaw({ box: [-100, -100, 1200, 1200] })], 800, 1200]));
  out.push(R("normalizeBubbles", [[bubbleRaw({ box: [10, 20, 30] })], 800, 1200]));
  out.push(R("normalizeBubbles", [[bubbleRaw({ box: "nope" })], 800, 1200]));
  out.push(R("normalizeBubbles", [[bubbleRaw({ is_sfx: true, shape: "sfx" })], 800, 1200]));
  out.push(R("normalizeBubbles", [[bubbleRaw({ shape: "ellipse" }), bubbleRaw({ box: [50, 50, 60, 60], shape: "rect" }), bubbleRaw({ box: [900, 900, 950, 950], shape: "bogus" })], 800, 1200]));
  out.push(R("normalizeBubbles", [Array.from({ length: 20 }, (_, i) => bubbleRaw({ box: [i * 40, i * 40, i * 40 + 100, i * 40 + 150], translation: `T${i} ${thaiLong}` })), 800, 1200]));
  out.push(R("normalizeBubbles", [[bubbleRaw({ background: "not-a-color" }), bubbleRaw({ background: "#AABBCC" })], 800, 1200]));

  for (const url of [
    "https://kingofshojo.com/this-is-how-revenge-is-done-chapter-40/",
    "https://kingofshojo.com/this-is-how-revenge-is-done-chapter-41/",
    "https://example.com/gallery/1796479/",
    "https://en.hentai-one.com/articles/4431428",
    "https://example.com/chapter-1",
    "https://example.com/series/episode-12",
    "https://example.com/series/ch.3",
    "https://example.com/",
    "not a url",
    "",
  ]) out.push(R("mangaSeriesKey", [url]));

  out.push(R("formatProxyError", [404, "", "<html><head><title>404 Not Found</title></head></html>", "https://mangafire.to/title/9yowx-this-is-how-revenge-is-done/chapter/0wd97y5"]));
  out.push(R("formatProxyError", [404, "", "<html><head><title>404 Not Found</title></head><body><center>openresty</center></body></html>", "https://comix.li/title/d1rr0-the-villainess-starts-from-scratch/12076516-chapter-28"]));
  out.push(R("formatProxyError", [403, "", '<!DOCTYPE html><html><head><title>Just a moment...</title></head><body><script>window._cf_chl_opt = {};</script></body></html>', "https://imhentai.xxx/gallery/1796479/"]));
  out.push(R("formatProxyError", [403, "", "<html><head><title>Attention Required! | Cloudflare</title></head><body><h1>Sorry, you have been blocked</h1></body></html>", "https://en.hentai-one.com/articles/4431428"]));
  out.push(R("formatProxyError", [403, "", "Forbidden", "https://example.com/chapter-1"]));
  out.push(R("formatProxyError", [404, "Not Found", '{"error":"upstream gone"}', "https://example.com/chapter-1"]));
  out.push(R("formatProxyError", [429, "Too Many Requests", "", "https://example.com/chapter-1"]));
  out.push(R("formatProxyError", [503, "", "", "https://example.com/chapter-1"]));
  out.push(R("formatProxyError", [200, "OK", "", "https://example.com/chapter-1"]));
  out.push(R("formatProxyError", [500, "Server Error", "not json body", "https://example.com/chapter-1"]));
  out.push(R("formatProxyError", [403, "", "", "not a url"]));
  out.push(R("formatProxyError", [0, "", "", "https://example.com/chapter-1"]));

  const chunk2 = [{ id: "p0", source: "First paragraph." }, { id: "p1", source: "Second paragraph." }];
  const chunk3 = [...chunk2, { id: "p2", source: "Third paragraph." }];
  out.push(R("parseNovelResponse", ["1. First translated.\n2. Second translated.", chunk2]));
  out.push(R("parseNovelResponse", ["[1] First\n[2] Second", chunk2]));
  out.push(R("parseNovelResponse", ["<think>thinking</think>\n1. First\n   continuation line\n2. Second", chunk2]));
  out.push(R("parseNovelResponse", ["1) First\n2) Second\n3) Third", chunk3]));
  out.push(R("parseNovelResponse", ["1. Only one", chunk2]));
  out.push(R("parseNovelResponse", ["", chunk2]));
  out.push(R("parseNovelResponse", ["1. First\n2. Second\n3. Third", chunk2]));
  out.push(R("parseNovelResponse", ["1. First 🎉\n2. Second 🎉", chunk2]));
  out.push(R("buildNovelUserPrompt", [chunk2, 0]));
  out.push(R("buildNovelUserPrompt", [chunk2, 10]));
  out.push(R("buildNovelUserPrompt", [chunk3, 5]));
  out.push(R("buildNovelUserPrompt", [[], 0]));
  out.push(R("buildNovelUserPrompt", [Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, source: `Paragraph ${i} with ${thaiPara}` })), 0]));

  return out;
}

function captureRecord(input: { fn: string; args: unknown[]; kwargs: Record<string, unknown> }, i: number): AnyRecord {
  try {
    return { i, fn: input.fn, args: input.args, kwargs: input.kwargs, result: runFn(input.fn, input.args, input.kwargs), error: null };
  } catch (err: unknown) {
    const e = err as { name?: string; message?: string } | null;
    return { i, fn: input.fn, args: input.args, kwargs: input.kwargs, result: null, error: { name: e?.name ?? "Error", message: e?.message ?? String(err) } };
  }
}

function writeJsonl(path: string, records: AnyRecord[]): void {
  writeFileSync(path, records.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

function readJsonl(path: string): AnyRecord[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as AnyRecord);
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function runWorkload(): string {
  const novel = chapterHtml(
    Array.from({ length: 30 }, (_, i) => `Paragraph ${i + 1}: the hero walked through the forest and saw many strange things in the distance, wondering what lay beyond the hill.`),
    `<a href="/book/chapter-0">Previous Chapter</a><a href="/book/chapter-2">Next Chapter</a>`,
  );
  const articleHtml = readFileSync(new URL("../hone-article.html", import.meta.url), "utf8");
  const viewerHtml = readFileSync(new URL("../hone-viewer.html", import.meta.url), "utf8");
  let digest = "";
  try {
    digest += parseChapter(novel, "https://example.com/book/chapter-1").paragraphs.length + ",";
  } catch {
    digest += "err,";
  }
  const images = extractGenericImages(articleHtml, ARTICLE_URL);
  digest += images.length + ",";
  digest += extractGenericImages(viewerHtml, VIEWER_URL).length + ",";
  digest += JSON.stringify(extractGenericNav(articleHtml, ARTICLE_URL)) + ",";
  digest += JSON.stringify(detectSequentialTail(images, articleHtml)) + ",";
  const bubbles = normalizeBubbles(
    Array.from({ length: 8 }, (_, i) => ({
      box: [i * 120, i * 100, i * 120 + 100, i * 100 + 140],
      text: `source ${i}`,
      translation: `translation ${i} ${"สวัสดีครับยินดีต้อนรับสู่โลกใหม่"}`,
      background: "#ffffff",
      is_sfx: false,
    })),
    800,
    1200,
  );
  digest += bubbles.length + ",";
  const ctx = fakeMeasureCtx() as unknown as CanvasRenderingContext2D;
  for (const b of bubbles) {
    digest += fitText(ctx, b.translation, 200, 100, 20).size + ",";
  }
  const canvas = makeCanvas({ width: 800, height: 1200, seed: 1 });
  for (const b of bubbles) {
    digest += sampleBubbleStyle(canvas.getContext() as CanvasRenderingContext2D, b, 1).bgMode + ",";
  }
  renderPage(makeCanvas({ width: 800, height: 1200, seed: 1 }) as unknown as HTMLCanvasElement, { id: "p", index: 0, imageUrl: "", width: 800, height: 1200, bubbles }, { showOriginal: false, overlayStyle: "clean", fontScale: 1 });
  digest += extractJsonPayload('```json\n{"bubbles":[]}\n```') + ",";
  digest += parseNovelResponse("1. One\n2. Two", [{ id: "p0", source: "a" }, { id: "p1", source: "b" }]).length + ",";
  return digest;
}

const args = process.argv.slice(2);
const mode = args.includes("--capture")
  ? "capture"
  : args.includes("--replay")
    ? "replay"
    : args.includes("--bench")
      ? "bench"
      : args.includes("--profile")
        ? "profile"
        : args.includes("--workload")
          ? "workload"
          : "help";
const runs = Number(args[args.indexOf("--runs") + 1] ?? 5);
const warmup = Number(args[args.indexOf("--warmup") + 1] ?? 2);

if (mode === "capture") {
  const inputs = buildInputs();
  const records = inputs.map((input, i) => captureRecord(input, i));
  const train = records.filter((r) => r.i % 5 !== 0);
  const heldout = records.filter((r) => r.i % 5 === 0);
  writeJsonl("bench/corpus.jsonl", train);
  writeJsonl("bench/heldout.jsonl", heldout);
  console.log(`captured ${records.length} records: ${train.length} train -> bench/corpus.jsonl, ${heldout.length} heldout -> bench/heldout.jsonl`);
} else if (mode === "replay") {
  const all = [...readJsonl("bench/corpus.jsonl"), ...readJsonl("bench/heldout.jsonl")].sort((a, b) => a.i - b.i);
  const oracle = all.map((rec) => captureRecord({ fn: rec.fn, args: rec.args, kwargs: rec.kwargs }, rec.i));
  writeJsonl("bench/oracle.jsonl", oracle);
  let mismatches = 0;
  for (let k = 0; k < all.length; k++) {
    const rec = all[k];
    const replayed = oracle[k];
    if (!same(replayed.result, rec.result) || !same(replayed.error, rec.error)) {
      mismatches++;
      if (mismatches <= 5) console.log(`MISMATCH i=${rec.i} fn=${rec.fn}\n  stored: ${JSON.stringify(rec.result ?? rec.error).slice(0, 200)}\n  replay: ${JSON.stringify(replayed.result ?? replayed.error).slice(0, 200)}`);
    }
  }
  console.log(`replayed ${all.length} records -> bench/oracle.jsonl; mismatches: ${mismatches}`);
  process.exit(mismatches === 0 ? 0 : 1);
} else if (mode === "bench") {
  const train = readJsonl("bench/corpus.jsonl");
  const safeRun = (rec: { fn: string; args: unknown[]; kwargs: Record<string, unknown> }) => {
    try { runFn(rec.fn, rec.args, rec.kwargs); } catch { /* error-path records */ }
  };
  for (let w = 0; w < warmup; w++) {
    for (const rec of train) safeRun(rec);
  }
  const runMedians: number[] = [];
  const e2e: number[] = [];
  const shareDurations = new Map<string, number>();
  for (let r = 0; r < runs; r++) {
    const durations: number[] = [];
    const t0 = process.hrtime.bigint();
    for (const rec of train) {
      const s = process.hrtime.bigint();
      safeRun(rec);
      const d = Number(process.hrtime.bigint() - s) / 1e6;
      durations.push(d);
      if (r === 0) shareDurations.set(rec.fn, (shareDurations.get(rec.fn) ?? 0) + d);
    }
    e2e.push(Number(process.hrtime.bigint() - t0) / 1e6);
    runMedians.push(median(durations));
  }
  const totalShare = [...shareDurations.values()].reduce((a, b) => a + b, 0);
  console.log(`A/A control: ${runs} runs, warmup ${warmup}, train records ${train.length}`);
  console.log("end-to-end replay (ms):", e2e.map((v) => v.toFixed(2)).join(", "));
  console.log(`end-to-end median: ${median(e2e).toFixed(2)} ms, spread: ${(Math.max(...e2e) - Math.min(...e2e)).toFixed(2)} ms (${((Math.max(...e2e) - Math.min(...e2e)) / median(e2e) * 100).toFixed(1)}%)`);
  console.log("per-call run-medians (ms):", runMedians.map((v) => v.toFixed(4)).join(", "));
  console.log(`per-call median of medians: ${median(runMedians).toFixed(4)} ms, spread: ${(Math.max(...runMedians) - Math.min(...runMedians)).toFixed(4)} ms`);
  console.log("");
  console.log("fn | records | wall share % (run 1) | median ms (extra run)");
  const byFn = new Map<string, number[]>();
  for (const rec of train) {
    const s = process.hrtime.bigint();
    safeRun(rec);
    const d = Number(process.hrtime.bigint() - s) / 1e6;
    byFn.set(rec.fn, [...(byFn.get(rec.fn) ?? []), d]);
  }
  const rows = [...byFn.entries()].map(([fn, ds]) => ({
    fn,
    n: ds.length,
    share: ((shareDurations.get(fn) ?? 0) / totalShare) * 100,
    med: median(ds),
  }));
  rows.sort((a, b) => b.share - a.share);
  for (const row of rows) {
    console.log(`${row.fn} | ${row.n} | ${row.share.toFixed(2)}% | ${row.med.toFixed(4)}`);
  }
  const workloadRuns: number[] = [];
  for (let w = 0; w < warmup; w++) runWorkload();
  for (let r = 0; r < runs; r++) {
    const t0 = process.hrtime.bigint();
    runWorkload();
    workloadRuns.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  console.log("");
  console.log("simulated workload (ms):", workloadRuns.map((v) => v.toFixed(2)).join(", "));
  console.log(`workload median: ${median(workloadRuns).toFixed(2)} ms, spread: ${(Math.max(...workloadRuns) - Math.min(...workloadRuns)).toFixed(2)} ms`);
} else if (mode === "profile") {
  const n = Number(args[args.indexOf("--iters") + 1] ?? 200);
  for (let i = 0; i < n; i++) runWorkload();
  console.log(`profile workload: ${n} iterations`);
} else if (mode === "workload") {
  console.log(runWorkload());
} else {
  console.log("usage: bun run bench/bench.ts --capture | --replay | --bench [--runs N] [--warmup N] | --profile [--iters N] | --workload");
}
