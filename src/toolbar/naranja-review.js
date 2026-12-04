// naranja-review toolbar — a floating review/commenting bar for any website.
//
// Based on the review toolbar by Estúdio Vier (Vitor), ported to plain JS and made configurable.
// Everything lives in a shadow root, so the page's styles and the toolbar's never mix.
//
// - "Comment" (or C): click anywhere to pin a comment to the element underneath.
// - Pin: opens the thread; reply, resolve / reopen.
// - "Comments": threads on this page, and other pages with open threads.
// - Each author has a colour ("Color" button; saved on the server by name).
//
// Usage (classic script tag, configured with data-* attributes):
//   <script src="/api/review/toolbar.js" data-api="/api/review" data-project="my-site"></script>
// or manually:
//   NaranjaReview.init({ api: "/api/review", project: "my-site" })
//
// User text is only ever inserted as text nodes / textContent: never as HTML.

(function () {
  "use strict";

  const VERSION = "0.1.0";
  const NAME_KEY = "nrv-review-name";
  const COLOR_KEY = "nrv-review-color";
  const HOST_ID = "nrv-review-host";
  const DEFAULT_COLOR = "#fc7021"; // the original toolbar's orange
  const PROJECT_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
  const HEX_RE = /^#[0-9a-f]{6}$/i;

  const STYLES = `
:host { all: initial; }
* { box-sizing: border-box; }
.ui { font: 14px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; color: #f5f5f4; }
button { font: inherit; color: inherit; cursor: pointer; border: 0; background: none; }
.bar { position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); display: flex; gap: 4px; padding: 6px; background: #171717; border: 1px solid #333; border-radius: 999px; box-shadow: 0 8px 30px rgba(0,0,0,.35); z-index: 3; }
.bar button { display: flex; align-items: center; gap: 6px; padding: 8px 14px; border-radius: 999px; white-space: nowrap; }
.bar button:hover { background: #262626; }
.bar button.on { background: var(--me); color: var(--me-ink); }
.badge { min-width: 20px; padding: 0 6px; border-radius: 999px; background: #333; font-size: 12px; line-height: 20px; text-align: center; }
.on .badge { background: rgba(0,0,0,.2); }
.capture { position: fixed; inset: 0; cursor: crosshair; z-index: 1; }
.hint { position: fixed; top: 16px; left: 50%; transform: translateX(-50%); padding: 8px 14px; border-radius: 999px; background: var(--me); color: var(--me-ink); font-weight: 500; z-index: 3; pointer-events: none; }
.pins { position: absolute; top: 0; left: 0; z-index: 2; }
.pin { position: absolute; width: 30px; height: 30px; margin: -30px 0 0 0; border-radius: 15px 15px 15px 2px; font-weight: 600; font-size: 13px; box-shadow: 0 2px 10px rgba(0,0,0,.35); border: 2px solid #fff; }
.pin.resolved { background: #a3a3a3 !important; color: #171717 !important; }
.pin.active { outline: 3px solid rgba(255,255,255,.6); }
.pop { position: absolute; width: 380px; max-width: calc(100vw - 24px); background: #171717; border: 1px solid #333; border-radius: 12px; box-shadow: 0 12px 40px rgba(0,0,0,.45); z-index: 4; overflow: hidden; }
.pop header { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px; border-bottom: 1px solid #2a2a2a; font-size: 12px; color: #a3a3a3; }
.pop header button { padding: 4px 8px; border-radius: 6px; color: #f5f5f4; }
.pop header button:hover { background: #262626; }
.msgs { max-height: 380px; overflow: auto; }
.msg { padding: 10px 12px; border-bottom: 1px solid #222; }
.msg b { font-weight: 600; }
.msg time { margin-left: 6px; color: #8a8a8a; font-size: 12px; }
.msg p { margin: 4px 0 0; white-space: pre-wrap; word-wrap: break-word; }
form { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; }
input, textarea { width: 100%; padding: 8px 10px; border-radius: 8px; border: 1px solid #333; background: #0f0f0f; color: #f5f5f4; font: inherit; resize: vertical; }
input:focus, textarea:focus { outline: 2px solid var(--me); outline-offset: -1px; }
.row { display: flex; justify-content: flex-end; gap: 8px; }
.primary { padding: 7px 14px; border-radius: 8px; background: var(--me); color: var(--me-ink); font-weight: 600; }
.primary:disabled { opacity: .5; cursor: default; }
.ghost { padding: 7px 12px; border-radius: 8px; color: #d4d4d4; }
.ghost:hover { background: #262626; }
.panel { position: fixed; top: 16px; right: 16px; bottom: 84px; width: 360px; max-width: calc(100vw - 32px); display: flex; flex-direction: column; background: #171717; border: 1px solid #333; border-radius: 12px; box-shadow: 0 12px 40px rgba(0,0,0,.45); z-index: 3; overflow: hidden; }
.panel h2 { margin: 0; padding: 12px 14px; font-size: 14px; border-bottom: 1px solid #2a2a2a; display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.panel label { font-size: 12px; font-weight: 400; color: #a3a3a3; display: flex; gap: 6px; align-items: center; cursor: pointer; }
.filters { display: flex; gap: 12px; }
.list { overflow: auto; flex: 1; }
.item { display: block; width: 100%; text-align: left; padding: 10px 14px; border-bottom: 1px solid #222; }
.item:hover { background: #1f1f1f; }
.item .meta { font-size: 12px; color: #a3a3a3; }
.item p { margin: 3px 0 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.item.resolved { opacity: .55; }
.section { padding: 10px 14px 4px; font-size: 11px; letter-spacing: .06em; text-transform: uppercase; color: #8a8a8a; }
.empty { padding: 14px; color: #a3a3a3; }
.dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 6px; vertical-align: 1px; }
.swatch { position: relative; display: flex; align-items: center; gap: 6px; padding: 8px 12px; border-radius: 999px; cursor: pointer; white-space: nowrap; }
.swatch:hover { background: #262626; }
.swatch i { width: 16px; height: 16px; border-radius: 50%; border: 2px solid #fff; background: var(--me); }
.swatch input { position: absolute; inset: 0; opacity: 0; cursor: pointer; width: 100%; height: 100%; padding: 0; border: 0; }
.toast { position: fixed; left: 50%; bottom: 76px; transform: translateX(-50%); padding: 8px 14px; border-radius: 8px; background: #7f1d1d; color: #fff; z-index: 5; }
`;

  const STRINGS = {
    en: {
      comment: "💬 Comment",
      commentTitle: "Shortcut: C",
      comments: "Comments",
      color: "Color",
      colorTitle: "Your color on the pins",
      colorAria: "Choose your color",
      hint: "Click where you want to comment · Esc to exit",
      panelTitle: "Comments on this page",
      resolvedFilter: "Resolved",
      empty: "No open comments. Click “Comment” and then anywhere on the page.",
      otherPages: "Other pages",
      open: (n) => `${n} open`,
      replies: (n) => `${n} ${n === 1 ? "reply" : "replies"}`,
      resolvedTag: "resolved",
      newComment: "New comment",
      yourName: "Your name",
      writeComment: "Write your comment…",
      submit: "Comment",
      cancel: "Cancel",
      reply: "Reply…",
      replyButton: "Reply",
      resolve: "✓ Resolve",
      reopen: "Reopen",
      close: "Close",
      errLoad: "Could not load the comments.",
      errSave: "Could not save the comment.",
      errUpdate: "Could not update the comment.",
      errColor: "Could not save the color.",
      errUnauthorized: "Access key missing or not accepted.",
      errForbidden: "You are not allowed to do this.",
      errConflict: "This comment changed in the meantime. Reloaded.",
      errTooLarge: "That is too large to send.",
      errInvalid: "The server rejected this input (check name and text length).",
      errTooMany: "Too many requests. Try again in a moment.",
      errNetwork: "Could not reach the review server.",
    },
    "pt-BR": {
      comment: "💬 Comentar",
      commentTitle: "Atalho: C",
      comments: "Comentários",
      color: "Cor",
      colorTitle: "Sua cor nos pins",
      colorAria: "Escolher a sua cor",
      hint: "Clique onde quer comentar · Esc para sair",
      panelTitle: "Comentários nesta página",
      resolvedFilter: "Resolvidos",
      empty: "Nenhum comentário aberto. Clique em “Comentar” e depois em qualquer ponto da página.",
      otherPages: "Outras páginas",
      open: (n) => `${n} aberto(s)`,
      replies: (n) => `${n} resposta(s)`,
      resolvedTag: "resolvido",
      newComment: "Novo comentário",
      yourName: "Seu nome",
      writeComment: "Escreva o seu comentário…",
      submit: "Comentar",
      cancel: "Cancelar",
      reply: "Responder…",
      replyButton: "Responder",
      resolve: "✓ Resolver",
      reopen: "Reabrir",
      close: "Fechar",
      errLoad: "Não foi possível carregar os comentários.",
      errSave: "Não foi possível salvar o comentário.",
      errUpdate: "Não foi possível atualizar.",
      errColor: "Não foi possível salvar a cor.",
      errUnauthorized: "Chave de acesso ausente ou não aceita.",
      errForbidden: "Você não tem permissão para isso.",
      errConflict: "O comentário mudou nesse meio tempo. Recarregado.",
      errTooLarge: "O conteúdo é grande demais para enviar.",
      errInvalid: "O servidor recusou os dados (confira o nome e o tamanho do texto).",
      errTooMany: "Muitas requisições. Tente de novo em instantes.",
      errNetwork: "Não foi possível falar com o servidor de revisão.",
    },
  };

  /** HTTP failure from the review API. */
  class ApiError extends Error {
    constructor(status) {
      super(`HTTP ${status}`);
      this.status = status;
    }
  }

  // Attributes we ever set from code. Anything else (notably `on*` strings) is ignored.
  const SAFE_ATTRS = new Set(["class", "title", "type", "name", "placeholder", "value", "maxlength", "rows", "required", "checked", "disabled", "aria-label", "id", "role"]);

  /** Element builder. String children become text nodes, so user text can never turn into markup. */
  const el = (tag, props = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key.startsWith("on")) {
        if (typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (key === "class") node.className = String(value);
      else if (SAFE_ATTRS.has(key) && value !== undefined && value !== false && value !== null) node.setAttribute(key, String(value));
    }
    for (const child of children) if (child) node.append(child);
    return node;
  };

  const cssEscape = (value) =>
    typeof CSS !== "undefined" && CSS.escape
      ? CSS.escape(value)
      : String(value).replace(/^\d/, (d) => `\\3${d} `).replace(/[^a-zA-Z0-9_\u00A0-\uFFFF-]/g, (c) => `\\${c}`);

  /** Only `#rrggbb` ever reaches a style property. */
  const safeColor = (value, fallback = DEFAULT_COLOR) => (typeof value === "string" && HEX_RE.test(value) ? value.toLowerCase() : fallback);

  /** Readable text on top of a colour: dark on light colours, white on dark ones. */
  const ink = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55 ? "#171717" : "#ffffff";
  };

  /** Short CSS path: nearest ancestor with a unique id, then nth-of-type steps. */
  const selectorFor = (target) => {
    const steps = [];
    let node = target;
    while (node && node !== document.documentElement) {
      if (node.id && document.querySelectorAll(`#${cssEscape(node.id)}`).length === 1) {
        steps.unshift(`#${cssEscape(node.id)}`);
        return steps.join(" > ");
      }
      const tag = node.tagName.toLowerCase();
      const parent = node.parentElement;
      if (!parent) break;
      const same = Array.from(parent.children).filter((child) => child.tagName === node.tagName);
      steps.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(node) + 1})` : tag);
      node = parent;
    }
    return steps.join(" > ");
  };

  const defaultPage = () => {
    const path = location.pathname.replace(/index\.html$/, "");
    return path.endsWith("/") ? path : `${path}/`;
  };

  /** A same-origin path from the server ("/about/"), or null. Blocks `javascript:`, `//host` and `/\host`. */
  const safePath = (page) => {
    if (typeof page !== "string" || !page.startsWith("/") || page.startsWith("//") || page.includes("\\")) return null;
    try {
      const url = new URL(page, location.origin);
      return url.origin === location.origin ? url.pathname + url.search + url.hash : null;
    } catch {
      return null;
    }
  };

  /** @type {any} */
  let current = null;

  /**
   * Mounts the toolbar. Calling it again returns the instance that is already mounted.
   * @param {object} [config]
   * @param {string} [config.api]       Base URL of the review API. Default "/api/review".
   * @param {string} [config.project]   Project (site) id. Default "default".
   * @param {string} [config.key]       Access key, when the server requires one.
   * @param {string} [config.locale]    "en" (default) or "pt-BR".
   * @param {string} [config.color]     Default pin colour (`#rrggbb`).
   * @param {number} [config.poll]      Refresh every N seconds while the tab is visible. Default 0 (off).
   * @param {string | (() => string)} [config.page]  Page key override (SPAs). Default: the URL path.
   * @param {(url: string) => void} [config.navigate]  Navigation used by "Other pages" (default: location.assign).
   * @param {typeof fetch} [config.fetch]  fetch implementation (default: globalThis.fetch).
   * @returns {{ reload: () => Promise<void>, destroy: () => void } | null}
   */
  function init(config = {}) {
    if (current) return current;
    const project = config.project ?? "default";
    if (!PROJECT_RE.test(project)) {
      console.error(`naranja-review: invalid project "${project}" (letters, digits, ".", "_" and "-", up to 64 characters)`);
      return null;
    }
    const apiBase = String(config.api ?? "/api/review").replace(/\/+$/, "");
    const locale = String(config.locale ?? "en").toLowerCase().startsWith("pt") ? "pt-BR" : "en";
    const t = STRINGS[locale];
    const baseColor = safeColor(config.color);
    const getPage = typeof config.page === "function" ? config.page : () => (typeof config.page === "string" ? config.page : defaultPage());
    const navigate = config.navigate ?? ((url) => location.assign(url));
    const abort = new AbortController();
    const { signal } = abort;

    const dateFormat = (() => {
      try {
        return new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });
      } catch {
        return null;
      }
    })();
    const when = (iso) => {
      const date = new Date(iso);
      return dateFormat && !Number.isNaN(date.getTime()) ? dateFormat.format(date) : "";
    };

    const host = el("div", { id: HOST_ID });
    host.style.cssText = "position:absolute;top:0;left:0;width:0;height:0;z-index:2147483000;";
    document.documentElement.append(host);
    const root = host.attachShadow({ mode: "open" });
    root.append(el("style", {}, STYLES));
    const ui = el("div", { class: "ui" });
    root.append(ui);
    const pins = el("div", { class: "pins" });
    ui.append(pins);

    let threads = [];
    let summary = [];
    let commenting = false;
    let showResolved = false;
    let panelOpen = false;
    let activeId = null;
    /** @type {any} */ let pop = null;
    /** @type {any} */ let panel = null;
    /** @type {any} */ let capture = null;
    /** @type {any} */ let hint = null;
    let myColor = baseColor;
    try {
      myColor = safeColor(localStorage.getItem(COLOR_KEY), baseColor);
    } catch {
      /* storage blocked */
    }
    const applyColor = () => {
      ui.style.setProperty("--me", myColor);
      ui.style.setProperty("--me-ink", ink(myColor));
    };
    applyColor();

    const colorOf = (c) => safeColor(c.color, baseColor);
    const dot = (c) => {
      const node = el("span", { class: "dot" });
      node.style.background = colorOf(c);
      return node;
    };

    // ---- network ----
    const api = async (path, options = {}) => {
      const headers = { "Content-Type": "application/json", ...(config.key ? { Authorization: `Bearer ${config.key}` } : {}) };
      let response;
      try {
        response = await (config.fetch ?? globalThis.fetch)(`${apiBase}/${encodeURIComponent(project)}/${path}`, { ...options, headers });
      } catch {
        throw new ApiError(0);
      }
      if (!response.ok) throw new ApiError(response.status);
      try {
        return await response.json();
      } catch {
        throw new ApiError(502);
      }
    };

    /** The message for a failed call; the specific HTTP cases win over the generic fallback. */
    const errorText = (error, fallback) => {
      switch (error instanceof ApiError ? error.status : -1) {
        case 0: return t.errNetwork;
        case 401: return t.errUnauthorized;
        case 403: return t.errForbidden;
        case 409: return t.errConflict;
        case 413: return t.errTooLarge;
        case 400:
        case 422: return t.errInvalid;
        case 429: return t.errTooMany;
        default: return fallback;
      }
    };

    const toast = (message) => {
      const node = el("div", { class: "toast", role: "alert" }, message);
      ui.append(node);
      setTimeout(() => node.remove(), 3500);
    };

    // ---- data ----
    let loadSeq = 0;
    const load = async () => {
      const seq = ++loadSeq;
      const [{ comments }, { pages }] = await Promise.all([api(`comments?page=${encodeURIComponent(getPage())}`), api("comments?summary=1")]);
      if (seq !== loadSeq) return; // a newer load is already on its way: never show stale data over fresh
      const list = Array.isArray(comments) ? comments : [];
      const tops = list.filter((c) => !c.parent_id);
      threads = tops.map((c, index) => ({ ...c, number: index + 1, replies: list.filter((r) => r.parent_id === c.id) }));
      summary = Array.isArray(pages) ? pages : [];
      render();
    };
    const loadQuietly = () => load().catch(() => {});

    // ---- positions ----
    const position = (th) => {
      // Anchor to the element when it is still there and visible; otherwise fall back to the
      // recorded page coordinates (scaled by viewport width) instead of guessing.
      if (th.selector && typeof th.rx === "number" && typeof th.ry === "number") {
        try {
          const target = document.querySelector(th.selector);
          const rect = target?.getBoundingClientRect();
          if (rect && (rect.width || rect.height)) {
            return { x: rect.left + scrollX + th.rx * rect.width, y: rect.top + scrollY + th.ry * rect.height };
          }
        } catch {
          /* invalid selector */
        }
      }
      const scale = th.vw ? document.documentElement.clientWidth / th.vw : 1;
      return { x: (th.x ?? 0) * scale, y: th.y ?? 0 };
    };

    const placePop = (x, y) => {
      if (!pop) return;
      const width = Math.min(380, innerWidth - 24);
      const left = Math.max(scrollX + 12, Math.min(x + 18, scrollX + innerWidth - width - 12));
      pop.style.left = `${left}px`;
      pop.style.top = `${Math.max(scrollY + 12, y - 10)}px`;
    };

    let pinNodes = new Map();
    const layout = () => {
      for (const th of threads) {
        const node = pinNodes.get(th.id);
        if (!node) continue;
        const { x, y } = position(th);
        node.style.left = `${x}px`;
        node.style.top = `${y}px`;
        if (th.id === activeId) placePop(x, y);
      }
    };
    let frame = 0;
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(() => ((frame = 0), layout()));
    };
    addEventListener("scroll", schedule, { passive: true, signal });
    addEventListener("resize", schedule, { signal });
    // animations and late images move things; only worth doing while someone is looking
    const layoutTimer = setInterval(() => document.visibilityState === "visible" && layout(), 1000);

    // ---- render ----
    const visible = () => threads.filter((th) => showResolved || !th.resolved);

    const renderPins = () => {
      pins.replaceChildren();
      pinNodes = new Map();
      for (const th of visible()) {
        const node = el(
          "button",
          {
            class: `pin${th.resolved ? " resolved" : ""}${th.id === activeId ? " active" : ""}`,
            title: `${th.author}: ${String(th.body).slice(0, 90)}`,
            onclick: (event) => {
              event.stopPropagation();
              openThread(th.id);
            },
          },
          String(th.number),
        );
        node.style.background = colorOf(th);
        node.style.color = ink(colorOf(th));
        pins.append(node);
        pinNodes.set(th.id, node);
      }
      layout();
    };

    const changeColor = async (color) => {
      myColor = safeColor(color, myColor);
      applyColor();
      try {
        localStorage.setItem(COLOR_KEY, myColor);
      } catch {
        /* storage blocked */
      }
      let name = "";
      try {
        name = localStorage.getItem(NAME_KEY) ?? "";
      } catch {
        /* storage blocked */
      }
      if (!name) return; // goes along with the first comment
      try {
        await api("authors", { method: "PUT", body: JSON.stringify({ name, color: myColor }) });
        await load();
      } catch (error) {
        toast(errorText(error, t.errColor));
      }
    };

    const renderBar = () => {
      ui.querySelector(".bar")?.remove();
      const open = threads.filter((th) => !th.resolved).length;
      ui.append(
        el(
          "div",
          { class: "bar" },
          el("button", { class: commenting ? "on" : "", onclick: () => setCommenting(!commenting), title: t.commentTitle }, t.comment),
          el("button", { class: panelOpen ? "on" : "", onclick: () => ((panelOpen = !panelOpen), render()) }, t.comments, el("span", { class: "badge" }, String(open))),
          el(
            "label",
            { class: "swatch", title: t.colorTitle },
            el("i"),
            t.color,
            el("input", { type: "color", value: myColor, "aria-label": t.colorAria, onchange: (event) => changeColor(event.target.value) }),
          ),
        ),
      );
    };

    const toggle = (label, checked, onChange) =>
      el("label", {}, el("input", { type: "checkbox", checked, onchange: (event) => onChange(event.target.checked) }), label);

    const renderPanel = () => {
      panel?.remove();
      panel = null;
      if (!panelOpen) return;
      const here = visible();
      const others = summary.filter((s) => s.page !== getPage() && Number(s.open) > 0);
      panel = el(
        "div",
        { class: "panel" },
        el("h2", {}, t.panelTitle, el("span", { class: "filters" }, toggle(t.resolvedFilter, showResolved, (v) => ((showResolved = v), render())))),
        el(
          "div",
          { class: "list" },
          here.length ? null : el("div", { class: "empty" }, t.empty),
          ...here.map((th) =>
            el(
              "button",
              {
                class: `item${th.resolved ? " resolved" : ""}`,
                onclick: () => {
                  const { y } = position(th);
                  scrollTo({ top: Math.max(0, y - innerHeight / 3), behavior: "smooth" });
                  openThread(th.id);
                },
              },
              el(
                "div",
                { class: "meta" },
                dot(th),
                `#${th.number} · ${th.author} · ${when(th.created_at)}${th.replies.length ? ` · ${t.replies(th.replies.length)}` : ""}${th.resolved ? ` · ${t.resolvedTag}` : ""}`,
              ),
              el("p", {}, th.body),
            ),
          ),
          others.length ? el("div", { class: "section" }, t.otherPages) : null,
          ...others.map((s) =>
            el(
              "button",
              {
                class: "item",
                onclick: () => {
                  const path = safePath(s.page);
                  if (path) navigate(path);
                },
              },
              el("div", { class: "meta" }, t.open(Number(s.open))),
              el("p", {}, String(s.page)),
            ),
          ),
        ),
      );
      ui.append(panel);
    };

    const render = () => {
      renderPins();
      renderBar();
      renderPanel();
      if (activeId && !threads.some((th) => th.id === activeId)) closePop();
    };

    // ---- popovers ----
    const closePop = () => {
      pop?.remove();
      pop = null;
      if (activeId) {
        activeId = null;
        renderPins();
      }
    };

    const nameField = () => {
      let saved = "";
      try {
        saved = localStorage.getItem(NAME_KEY) ?? "";
      } catch {
        /* storage blocked */
      }
      return el("input", { name: "author", placeholder: t.yourName, required: true, maxlength: 80, value: saved });
    };
    const saveName = (name) => {
      try {
        localStorage.setItem(NAME_KEY, name);
      } catch {
        /* storage blocked */
      }
    };

    const commentForm = (placeholder, submitLabel, onSubmit, onCancel) => {
      const author = nameField();
      const body = el("textarea", { name: "body", placeholder, required: true, rows: 3, maxlength: 8000 });
      const submit = el("button", { class: "primary", type: "submit" }, submitLabel);
      const form = el(
        "form",
        {
          onsubmit: async (event) => {
            event.preventDefault();
            const a = author.value.trim();
            const b = body.value.trim();
            if (!a || !b) return;
            submit.setAttribute("disabled", "");
            saveName(a);
            try {
              await onSubmit(a, b);
            } catch (error) {
              toast(errorText(error, t.errSave));
              submit.removeAttribute("disabled");
            }
          },
        },
        author,
        body,
        el("div", { class: "row" }, onCancel ? el("button", { class: "ghost", type: "button", onclick: onCancel }, t.cancel) : null, submit),
      );
      body.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) form.requestSubmit();
      });
      queueMicrotask(() => (author.value ? body : author).focus());
      return form;
    };

    const openComposer = (anchor) => {
      closePop();
      pop = el(
        "div",
        { class: "pop" },
        el("header", {}, t.newComment),
        commentForm(
          t.writeComment,
          t.submit,
          async (author, body) => {
            const { comment } = await api("comments", { method: "POST", body: JSON.stringify({ page: getPage(), author, body, anchor, color: myColor }) });
            closePop();
            await load();
            openThread(comment.id);
          },
          closePop,
        ),
      );
      ui.append(pop);
      placePop(anchor.x, anchor.y);
    };

    const openThread = (id) => {
      const th = threads.find((x) => x.id === id);
      if (!th) return;
      pop?.remove();
      activeId = id;
      renderPins();
      const message = (c) => el("div", { class: "msg" }, dot(c), el("b", {}, c.author), el("time", {}, when(c.created_at)), el("p", {}, c.body));
      pop = el(
        "div",
        { class: "pop" },
        el(
          "header",
          {},
          `#${th.number}${th.resolved ? ` · ${t.resolvedTag}` : ""}`,
          el(
            "span",
            {},
            el(
              "button",
              {
                onclick: async () => {
                  try {
                    await api(`comments/${encodeURIComponent(th.id)}`, { method: "PATCH", body: JSON.stringify({ resolved: !th.resolved }) });
                    await load();
                    if (visible().some((x) => x.id === id)) openThread(id);
                    else closePop();
                  } catch (error) {
                    if (error instanceof ApiError && error.status === 409) loadQuietly();
                    toast(errorText(error, t.errUpdate));
                  }
                },
              },
              th.resolved ? t.reopen : t.resolve,
            ),
            el("button", { onclick: closePop, title: t.close }, "✕"),
          ),
        ),
        el("div", { class: "msgs" }, message(th), ...th.replies.map(message)),
        commentForm(t.reply, t.replyButton, async (author, body) => {
          await api("comments", { method: "POST", body: JSON.stringify({ parentId: th.id, author, body, color: myColor }) });
          await load();
          openThread(id);
        }),
      );
      ui.append(pop);
      const { x, y } = position(th);
      placePop(x, y);
    };

    // ---- comment mode ----
    const setCommenting = (on) => {
      commenting = on;
      capture?.remove();
      hint?.remove();
      capture = hint = null;
      if (on) {
        closePop();
        hint = el("div", { class: "hint" }, t.hint);
        capture = el("div", {
          class: "capture",
          onclick: (event) => {
            capture.style.pointerEvents = "none";
            host.style.display = "none";
            const target = document.elementFromPoint(event.clientX, event.clientY) ?? document.body;
            host.style.display = "";
            capture.style.pointerEvents = "";
            const rect = target.getBoundingClientRect();
            const anchor = {
              selector: selectorFor(target),
              rx: rect.width ? (event.clientX - rect.left) / rect.width : 0,
              ry: rect.height ? (event.clientY - rect.top) / rect.height : 0,
              x: event.clientX + scrollX,
              y: event.clientY + scrollY,
              vw: document.documentElement.clientWidth,
            };
            setCommenting(false);
            openComposer(anchor);
          },
        });
        ui.append(capture, hint);
      }
      renderBar();
    };

    addEventListener(
      "keydown",
      (event) => {
        const typing = event.composedPath().some((node) => node instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName) || node.isContentEditable));
        if (event.key === "Escape") {
          if (commenting) setCommenting(false);
          else closePop();
        } else if (!typing && !event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === "c") {
          setCommenting(!commenting);
        }
      },
      { signal },
    );

    // Reload when coming back from the bfcache or when the tab becomes visible again (replies arrive from elsewhere).
    addEventListener("pageshow", (event) => event.persisted && loadQuietly(), { signal });
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && loadQuietly(), { signal });

    // Optional polling: only while the tab is visible, never overlapping a request still in flight.
    /** @type {any} */ let pollTimer = 0;
    const pollSeconds = Number(config.poll);
    if (pollSeconds > 0) {
      let busy = false;
      pollTimer = setInterval(
        () => {
          if (busy || document.visibilityState !== "visible") return;
          busy = true;
          load().catch(() => {}).finally(() => (busy = false));
        },
        Math.max(5, pollSeconds) * 1000,
      );
    }

    render();
    load().catch((error) => toast(errorText(error, t.errLoad)));

    current = {
      reload: () => load(),
      destroy() {
        abort.abort();
        clearInterval(layoutTimer);
        clearInterval(pollTimer);
        if (frame) cancelAnimationFrame(frame);
        loadSeq++; // drop any response still in flight
        host.remove();
        current = null;
      },
    };
    return current;
  }

  globalThis.NaranjaReview = { init, version: VERSION };

  // Auto-init from the <script> tag's data-* attributes (classic scripts only).
  const script = document.currentScript;
  if (script instanceof HTMLScriptElement && script.dataset.manual === undefined) {
    const d = script.dataset;
    const run = () =>
      init({
        api: d.api,
        project: d.project,
        key: d.key,
        locale: d.locale,
        color: d.color,
        poll: d.poll ? Number(d.poll) : 0,
      });
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run, { once: true });
    else run();
  }
})();
