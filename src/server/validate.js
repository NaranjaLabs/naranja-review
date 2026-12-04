// Input validation helpers. Rules mirror the original server, except that over-long
// text is rejected instead of silently truncated (a cut-off comment is worse than an error).

export const PROJECT_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
export const ID_RE = /^[\w-]{1,64}$/;
const HEX_RE = /^#[0-9a-f]{6}$/i;

/**
 * Trimmed string without NUL characters (Postgres refuses them).
 * @param {unknown} value
 * @param {number} max
 * @returns {{ value: string } | { error: "missing" | "too_long" }}
 */
export function strictText(value, max) {
  if (typeof value !== "string") return { error: "missing" };
  const clean = value.replaceAll("\u0000", "").trim();
  if (!clean) return { error: "missing" };
  if (clean.length > max) return { error: "too_long" };
  return { value: clean };
}

/** @param {unknown} value @returns {string | null} lower-case `#rrggbb`, or null. */
export const hex = (value) => (typeof value === "string" && HEX_RE.test(value) ? value.toLowerCase() : null);

/** @param {unknown} value @returns {number | null} finite and within ±1e7, else null. */
export const num = (value) => (typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1e7 ? value : null);

/**
 * Normalised page key: path only, trailing slash, no `index.html`. Null when invalid.
 * @param {unknown} value
 * @returns {string | null}
 */
export function pageKey(value) {
  let path = typeof value === "string" ? value.split(/[?#]/)[0] : "";
  if (!path.startsWith("/") || path.length > 300 || path.includes("\u0000")) return null;
  path = path.replace(/index\.html$/, "");
  return path.endsWith("/") ? path : `${path}/`;
}

/**
 * @param {unknown} data  Parsed JSON `anchor`.
 * @returns {import("./store.js").Anchor | null}
 */
export function parseAnchor(data) {
  const a = data && typeof data === "object" ? /** @type {Record<string, unknown>} */ (data) : {};
  const x = num(a.x);
  const y = num(a.y);
  if (x === null || y === null) return null;
  const vw = num(a.vw);
  const selector = typeof a.selector === "string" ? a.selector.replaceAll("\u0000", "").trim() : "";
  return {
    // A truncated selector would point somewhere else: drop it and fall back to x/y.
    selector: selector && selector.length <= 1000 ? selector : null,
    rx: num(a.rx),
    ry: num(a.ry),
    x,
    y,
    vw: vw === null ? null : Math.round(vw),
  };
}
