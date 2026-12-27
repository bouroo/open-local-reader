export interface SandboxPayload {
  token: string;
  sources: string[];
  rootIndex: number;
  cfg: string;
  siteOrigin: string;
  chapterId: string;
}

/**
 * Runs inside a sandboxed iframe (opaque origin). It turns the prepared chunks
 * into modules, routes the site's API calls through the app proxy and hands the
 * resulting page URLs back to the app.
 */
const SANDBOX_SCRIPT = `
const PAYLOAD = __PAYLOAD__;
const host = window.parent;

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    clear: () => map.clear(),
    key: (i) => { const keys = Array.from(map.keys()); return i < keys.length ? keys[i] : null; },
    get length() { return map.size; },
  };
}

// An opaque origin has no storage and no cookies: give the script working
// stand-ins so it behaves like it does on a normal page.
try { void window.localStorage.length; } catch (err) {
  Object.defineProperty(window, "localStorage", { value: memoryStorage(), configurable: true });
}
try { void window.sessionStorage.length; } catch (err) {
  Object.defineProperty(window, "sessionStorage", { value: memoryStorage(), configurable: true });
}
let cookieBroken = false;
try { document.cookie = "olt-sandbox=1"; } catch (err) { cookieBroken = true; }
if (cookieBroken) {
  Object.defineProperty(Document.prototype, "cookie", {
    configurable: true,
    get() { return ""; },
    set() {},
  });
}
// The sandbox has no parent page: let the script treat itself as the top window.
try { Object.defineProperty(window, "top", { value: window, configurable: true }); } catch (err) {}
try { Object.defineProperty(window, "parent", { value: window, configurable: true }); } catch (err) {}

// The client configuration the site ships in the page head.
const cfgMeta = document.createElement("meta");
cfgMeta.setAttribute("name", "cfg");
cfgMeta.setAttribute("content", PAYLOAD.cfg);
document.head.appendChild(cfgMeta);

// The sandbox has no credentials and no CORS privileges, so the site's own API
// calls are performed by the app and handed back into the sandbox.
let requestCounter = 0;

function requestFromHost(method, url, headers, body) {
  const id = String(++requestCounter);
  return new Promise((resolve, reject) => {
    const handler = (event) => {
      const data = event.data;
      if (!data || data.type !== "response" || data.id !== id || data.token !== PAYLOAD.token) return;
      window.removeEventListener("message", handler);
      if (data.error) reject(new Error(data.error));
      else resolve(data);
    };
    window.addEventListener("message", handler);
    host.postMessage({ token: PAYLOAD.token, type: "request", id, method, url, headers, body }, "*");
  });
}

class SandboxXhr {
  constructor() {
    this.readyState = 0;
    this.status = 0;
    this.statusText = "";
    this.responseText = "";
    this.response = "";
    this.responseType = "";
    this.responseURL = "";
    this.withCredentials = false;
    this.timeout = 0;
    this.onload = null;
    this.onerror = null;
    this.onloadend = null;
    this.onreadystatechange = null;
    this.onprogress = null;
    this._headers = {};
    this._responseHeaders = "";
  }
  open(method, url) {
    this._method = String(method || "GET").toUpperCase();
    this._url = String(url);
    this.readyState = 1;
  }
  setRequestHeader(name, value) {
    this._headers[String(name)] = String(value);
  }
  getAllResponseHeaders() {
    return this._responseHeaders;
  }
  getResponseHeader(name) {
    const key = String(name).toLowerCase();
    const found = Object.keys(this._responseHeadersMap || {}).find((h) => h.toLowerCase() === key);
    return found ? this._responseHeadersMap[found] : null;
  }
  abort() {
    this._aborted = true;
  }
  send(body) {
    const payload = typeof body === "string" ? body : null;
    requestFromHost(this._method, this._url, this._headers, payload)
      .then((data) => {
        if (this._aborted) return;
        this.status = data.status || 0;
        this.statusText = data.statusText || "";
        this.responseText = data.body || "";
        this.response = this.responseText;
        this._responseHeaders = data.headersText || "";
        this._responseHeadersMap = data.headers || {};
        this.responseURL = this._url;
        this.readyState = 4;
        if (this.onreadystatechange) this.onreadystatechange();
        if (this.status >= 200 && this.status < 300) {
          if (this.onprogress) this.onprogress({ lengthComputable: false, loaded: this.responseText.length, total: this.responseText.length });
          if (this.onload) this.onload();
        } else if (this.onerror) {
          this.onerror();
        }
        if (this.onloadend) this.onloadend();
      })
      .catch(() => {
        if (this._aborted) return;
        this.readyState = 4;
        if (this.onreadystatechange) this.onreadystatechange();
        if (this.onerror) this.onerror();
        if (this.onloadend) this.onloadend();
      });
  }
}
window.XMLHttpRequest = SandboxXhr;

window.fetch = function (input, init) {
  const url = typeof input === "string" ? input : (input && input.url) || "";
  const method = (init && init.method) || "GET";
  const headers = (init && init.headers) || {};
  const body = init && typeof init.body === "string" ? init.body : null;
  return requestFromHost(method, url, headers, body).then((data) => {
    const responseHeaders = new Headers(data.headers || {});
    return new Response(data.body || "", { status: data.status || 200, statusText: data.statusText || "", headers: responseHeaders });
  });
};

// The chunks were prepared by the app; the sandbox turns them into modules.
const blobs = [];
for (let i = 0; i < PAYLOAD.sources.length; i++) {
  const source = PAYLOAD.sources[i].replace(/\\.\\/__comix_chunk_(\\d+)\\.js/g, (match, index) => blobs[Number(index)] || match);
  blobs[i] = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
}

let data;
try {
  const client = await import(blobs[PAYLOAD.rootIndex]);
  const api = client.i || {};
  const load = api.xw;
  if (!load) throw new Error("comix.li's client script no longer exposes its chapter API.");
  data = await load.call(api, PAYLOAD.chapterId);
  const pages = (data && data.P6) || [];
  const images = pages.map((page) => page && page.Bz).filter((url) => typeof url === "string" && url.startsWith("http"));
  host.postMessage({ token: PAYLOAD.token, images }, "*");
} catch (err) {
  host.postMessage({ token: PAYLOAD.token, error: String((err && err.message) || err) }, "*");
}
`;

export function buildSandboxHtml(payload: SandboxPayload): string {
  const json = JSON.stringify(payload).replace(/</g, "\\u003c");
  const script = SANDBOX_SCRIPT.replace("__PAYLOAD__", () => json);
  return `<!doctype html><html><head><meta charset="utf-8"></head><body><script type="module">${script}</script></body></html>`;
}
