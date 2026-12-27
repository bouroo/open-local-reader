import { proxyFetchUrl } from "@/utils/proxyUrl";

const IMPORT_RE = /(\bfrom\s*|\bimport\(\s*)(["'])(\.\/[^"']+)\2/g;
const LOCATION_GETTER_RE =
  /(,\s*"location"\s*,\s*\{\s*"get"\s*:\s*function\s*\(\)\s*\{\s*return\s+)location(\s*\})/;
const WINDOW_GETTER_RE =
  /(,\s*"window"\s*,\s*\{\s*"get"\s*:\s*function\s*\(\)\s*\{\s*return\s+)window(\s*\})/;
const CHUNK_PLACEHOLDER_PREFIX = "./__comix_chunk_";

/**
 * Rewrites the client script's sandboxed globals so it believes it runs on the
 * Comix host instead of the reader app's origin.
 */
export function patchComixClientScript(source: string, host: string): string {
  if (!LOCATION_GETTER_RE.test(source) || !WINDOW_GETTER_RE.test(source)) {
    throw new Error(
      "comix.li's client script no longer matches the expected shape; Comix support needs an update.",
    );
  }
  const preamble =
    `var __comixLoc={hostname:${JSON.stringify(host)},host:${JSON.stringify(host)},` +
    `origin:${JSON.stringify(`https://${host}`)},href:${JSON.stringify(`https://${host}/`)},` +
    `protocol:"https:",pathname:"/",search:"",hash:""};` +
    `function __comixWindow(t){return new Proxy(t,{get:function(x,p){` +
    `if(p==="location")return __comixLoc;var v=Reflect.get(x,p,x);` +
    `return typeof v==="function"?v.bind(x):v;}});}`;

  return (
    preamble +
    "\n" +
    source
      .replace(LOCATION_GETTER_RE, "$1__comixLoc$2")
      .replace(WINDOW_GETTER_RE, "$1__comixWindow(window)$2")
  );
}

async function fetchClientScript(url: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch(proxyFetchUrl(url, url), { signal });
  if (!res.ok) {
    throw new Error(`comix.li's client script could not be downloaded (HTTP ${res.status}).`);
  }
  return res.text();
}

interface ChunkNode {
  url: string;
  source: string;
  children: ChunkNode[];
}

interface PreparedChunks {
  /** Chunk sources in dependency order: a chunk comes after the chunks it imports. */
  sources: string[];
  /** Index of the entry chunk inside `sources`. */
  rootIndex: number;
}

const chunkCache = new Map<string, Promise<PreparedChunks>>();

/**
 * Downloads the client script and everything it imports, and rewrites the
 * relative imports into placeholders the sandbox resolves to its own modules.
 */
export async function prepareChunks(rootUrl: string, host: string, signal?: AbortSignal): Promise<PreparedChunks> {
  const cached = chunkCache.get(rootUrl);
  if (cached) return cached;

  const pending = buildChunkTree(rootUrl, host, signal);
  chunkCache.set(rootUrl, pending);
  pending.catch(() => chunkCache.delete(rootUrl));
  return pending;
}

async function buildChunkTree(rootUrl: string, host: string, signal?: AbortSignal): Promise<PreparedChunks> {
  const nodes = new Map<string, ChunkNode>();

  const load = async (url: string): Promise<ChunkNode> => {
    const known = nodes.get(url);
    if (known) return known;
    const raw = await fetchClientScript(url, signal);
    const patched = /secure-[^/]*\.js$/.test(url) ? patchComixClientScript(raw, host) : raw;
    const node: ChunkNode = { url, source: patched, children: [] };
    nodes.set(url, node);
    const specs = Array.from(patched.matchAll(IMPORT_RE), (m) => m[3]);
    // Sibling chunks are independent, so they are fetched in parallel.
    node.children = await Promise.all(specs.map((spec) => load(new URL(spec, url).toString())));
    return node;
  };

  const root = await load(rootUrl);

  const ordered: ChunkNode[] = [];
  const indexOf = new Map<ChunkNode, number>();
  const order = (node: ChunkNode): void => {
    if (indexOf.has(node)) return;
    for (const child of node.children) order(child);
    indexOf.set(node, ordered.length);
    ordered.push(node);
  };
  order(root);

  const sources = ordered.map((node) => {
    let childIndex = 0;
    return node.source.replace(IMPORT_RE, (_match, prefix: string, quote: string) => {
      const child = node.children[childIndex++];
      const target = child ? indexOf.get(child) : undefined;
      if (target === undefined) return `${prefix}${quote}./${quote}`;
      return `${prefix}${quote}${CHUNK_PLACEHOLDER_PREFIX}${target}.js${quote}`;
    });
  });

  return { sources, rootIndex: indexOf.get(root) ?? 0 };
}
