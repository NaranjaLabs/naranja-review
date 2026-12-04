import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { createReview, createStore } from "../../src/server/index.js";

export const TOOLBAR_SRC = readFileSync(new URL("../../src/toolbar/naranja-review.js", import.meta.url), "utf8");

export const PAGE = `<!doctype html><html><body>
  <main id="app"><h1>Hello</h1><p>Some text</p><input id="field"></main>
</body></html>`;

/** Resolves when `fn()` is truthy (polls up to ~1.5 s). */
export async function waitFor(fn, message = "condition") {
  for (let i = 0; i < 150; i++) {
    const value = fn();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out waiting for ${message}`);
}

/**
 * A jsdom window with the toolbar script evaluated (not yet initialised).
 * `fetch` is the page's fetch; `intervals` records timers so tests can fire them by hand.
 * @param {{ fetch?: any, url?: string, html?: string, beforeParse?: (w: any) => void }} [options]
 */
export function createWindow({ fetch, url = "http://site.test/about/", html = PAGE, beforeParse } = {}) {
  const intervals = [];
  const navigations = [];
  const errors = [];
  const dom = new JSDOM(html, {
    url,
    runScripts: "outside-only",
    pretendToBeVisual: true,
    beforeParse(window) {
      if (fetch) window.fetch = fetch;
      window.scrollTo = () => {};
      window.setInterval = (fn, ms) => intervals.push({ fn, ms }) && intervals.length; // 1-based id
      window.clearInterval = (id) => {
        if (intervals[id - 1]) intervals[id - 1].cleared = true;
      };
      window.console.error = (...args) => errors.push(args.join(" "));
      beforeParse?.(window);
    },
  });
  const { window } = dom;
  const load = () => window.eval(TOOLBAR_SRC);
  return {
    window,
    document: window.document,
    intervals,
    navigations,
    errors,
    load,
    /** Evaluates the script and mounts with `config`. */
    mount(config = {}) {
      load();
      return window.NaranjaReview.init({ navigate: (u) => navigations.push(u), ...config });
    },
    /** The toolbar's shadow root (the page never sees inside it). */
    get shadow() {
      return window.document.getElementById("nrv-review-host")?.shadowRoot ?? null;
    },
    $: (selector) => window.document.getElementById("nrv-review-host")?.shadowRoot?.querySelector(selector) ?? null,
    $$: (selector) => [...(window.document.getElementById("nrv-review-host")?.shadowRoot?.querySelectorAll(selector) ?? [])],
    key(key, target = window.document.body, init = {}) {
      target.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, composed: true, ...init }));
    },
    setVisibility(state) {
      Object.defineProperty(window.document, "visibilityState", { value: state, configurable: true });
    },
    close: () => window.close(),
  };
}

/** A real review API over an in-memory SQLite store, exposed as a browser-style `fetch`. */
export async function createBackend(options = {}) {
  const store = await createStore({ driver: "sqlite", path: ":memory:" });
  const review = createReview({ store, onError: () => {}, ...options });
  const requests = [];
  /** @type {(url: string, init?: any) => Promise<Response>} */
  const fetch = async (url, init = {}) => {
    const absolute = new URL(url, "http://site.test");
    requests.push({ url: absolute.pathname + absolute.search, method: init.method ?? "GET", headers: init.headers ?? {}, body: init.body });
    const response = await review.fetch(new Request(absolute, init));
    return response ?? new Response("not found", { status: 404 });
  };
  return { store, review, fetch, requests, close: () => store.close() };
}

/** A fetch that answers every call with this status/JSON (for error and hostile-data cases). */
export const stubFetch = (handler) => async (url, init = {}) => {
  const result = typeof handler === "function" ? await handler(String(url), init) : handler;
  if (result instanceof Error) throw result;
  return new Response(JSON.stringify(result.json ?? {}), { status: result.status ?? 200, headers: { "Content-Type": "application/json" } });
};
