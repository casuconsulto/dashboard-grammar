// dashboard grammar: theme definition format + visual layer.
// javascript/bun only, no dependencies. lowercase ui copy except
// proper nouns.
//
// visual style is part of the grammar contract (oz, 2026-12-29:
// promoted prod replicated content, not visual style, and style is
// important). a theme is a versioned, portable definition carried
// in the grammar doc at shell.theme — either a built-in name
// ("default" | "hub") or an inline definition object — so export /
// import / templates carry the look with the doc, and no tenant is
// locked into the host's token economy:
//
//   {
//     "version": 1,
//     "name": "joe-look",            // slug
//     "title": "joe look",           // optional display title
//     "structure": "default",        // "default" | "hub" layout chrome
//     "tokens": {
//       "paper":  { "type": "color", "value": "#101418" },
//       "joe:glow": { "type": "joe:soft-shadow", "value": "0 0 12px #00e5d0" }
//     },
//     "tokenTypes": {
//       "joe:soft-shadow": {
//         "valueType": "shadow",     // a primitive validator below
//         "default": "none", "fallback": "none",
//         "description": "glow under cards"
//       }
//     },
//     "typography": { "fontFamily": "font-mono", "baseSize": "15px",
//                     "lineHeight": 1.55, "buttonCase": "uppercase" },
//     "components": {
//       "unit": { "background": "card", "boxShadow": "joe:glow" },
//       "unitTitle": { "color": { "token": "joe:accent", "fallback": "#7dd3fc" } }
//     },
//     "layout": { "railUnits": ["for-you"], "wideUnits": ["projects"] },
//     "chrome": { "pet": false, "selector": false, "subtitle": "..." }
//   }
//
// rules:
// - base tokens (BASE_TOKENS) are defaults, not a cage: a definition
//   overrides any of them, and adds its own tokens in its own
//   namespace ("<tenant>:<name>"). a bare unknown token name fails
//   loud teaching the namespace form; nobody has to adopt the host's
//   names to have a look of their own.
// - custom token types are tenant-namespaced too ("joe:soft-shadow")
//   and declare {valueType, values?, min?, max?, default?,
//   fallback?, description?}. valueType is one of the primitive
//   validators (color, length, font-stack, enum, number, shadow,
//   string, duration); the type's constraints ride on top.
// - component bindings reference tokens by name and may reference
//   custom tokens. an unknown token or type fails loud, unless the
//   binding/token declares a fallback — then the fallback is used
//   and a warning is reported. never a silent substitution.
// - no arbitrary css/js injection: every value is validated against
//   its type before it can reach a stylesheet. url(), expression(),
//   braces, semicolons and markup never validate.
// - "hub" is a built-in definition instance of this same format
//   (the host dashboard's site language: halftone ground, hard
//   shadows, gohu). templates and new tenants start at "default";
//   nobody inherits oz's styling by accident.

export class ThemeError extends Error {
  constructor(message) {
    super(message);
    this.name = "ThemeError";
  }
}

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NAMESPACED = /^[a-z0-9]+(?:-[a-z0-9]+)*:[a-z0-9]+(?:-[a-z0-9]+)*$/;

function fail(path, problem, fix) {
  throw new ThemeError(`${path}: ${problem}${fix ? ` — fix: ${fix}` : ""}`);
}
function checkKeys(obj, allowed, path) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key))
      fail(path, `unknown key "${key}"`, `allowed keys are ${allowed.join(", ")}`);
  }
}

// ---------- primitive value validators ----------
// each returns true/false; messages are built by the caller so the
// teaching text can name the token, type, and expected shape.

const NAMED_COLORS = new Set([
  "transparent", "currentcolor", "black", "white", "red", "green",
  "blue", "yellow", "orange", "purple", "pink", "brown", "gray",
  "grey", "cyan", "magenta", "lime", "navy", "teal", "olive",
  "maroon", "aqua", "fuchsia", "silver", "gold", "beige", "ivory",
  "coral", "salmon", "khaki", "lavender", "turquoise", "violet",
  "indigo", "crimson", "tomato", "orchid", "plum", "slateblue",
  "darkgreen", "darkblue", "darkred", "lightblue", "lightgreen",
]);
const LENGTH_RE = /^-?\d+(?:\.\d+)?(?:px|rem|em|%|vw|vh|ch|pt)$/;
const NUMBER_RE = /^-?\d+(?:\.\d+)?$/;

function isColor(value) {
  if (typeof value !== "string") return false;
  const v = value.trim().toLowerCase();
  if (/^#[0-9a-f]{3,8}$/.test(v) && [4, 5, 7, 9].includes(v.length)) return true;
  if (NAMED_COLORS.has(v)) return true;
  const fn = v.match(/^(rgb|rgba|hsl|hsla)\(([^()]*)\)$/);
  if (fn) {
    const parts = fn[2].split(/[\s,/]+/).filter(Boolean);
    return parts.length >= 3 && parts.length <= 4 &&
      parts.every((p) => /^-?(?:\d+(?:\.\d+)?|\.\d+)%?$/.test(p) || /^-?(?:\d+(?:\.\d+)?|\.\d+)deg$/.test(p));
  }
  return false;
}
function isLength(value) {
  return typeof value === "string" &&
    (value.trim() === "0" || LENGTH_RE.test(value.trim()));
}
function lengthNumber(value) {
  return Number.parseFloat(String(value));
}
function isFontStack(value) {
  if (typeof value !== "string" || value.length > 200) return false;
  return value.split(",").every((part) => {
    const family = part.trim();
    return /^'[A-Za-z0-9][A-Za-z0-9 -]*'$/.test(family) ||
      /^"[A-Za-z0-9][A-Za-z0-9 -]*"$/.test(family) ||
      /^[A-Za-z][A-Za-z0-9-]*(?: [A-Za-z][A-Za-z0-9-]*)*$/.test(family);
  });
}
function isShadow(value) {
  if (typeof value !== "string" || value.length > 300) return false;
  const v = value.trim().toLowerCase();
  if (v === "none") return true;
  // split layers on commas outside parentheses
  const layers = [];
  let depth = 0, current = "";
  for (const ch of v) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { layers.push(current); current = ""; }
    else current += ch;
  }
  layers.push(current);
  return layers.every((layer) => {
    // tokenize respecting rgb()/hsl() groups
    const tokens = layer.trim().match(/(?:rgb|rgba|hsl|hsla)\([^()]*\)|\S+/g) || [];
    let lengths = 0, colors = 0, insets = 0;
    for (const token of tokens) {
      if (isLength(token)) lengths++;
      else if (isColor(token)) colors++;
      else if (token === "inset") insets++;
      else return false;
    }
    return lengths >= 2 && lengths <= 4 && colors <= 1 && insets <= 1;
  });
}
function isSafeString(value) {
  return typeof value === "string" && value.length <= 60 &&
    !/[<>{};\\\n\r]/.test(value) && !/url\s*\(/i.test(value);
}

export const PRIMITIVE_TYPES = ["color", "length", "font-stack", "enum", "number", "shadow", "string", "duration"];

function validatePrimitive(type, value, constraints = {}) {
  switch (type) {
    case "color": return isColor(value);
    case "length": {
      if (!isLength(value)) return false;
      const n = lengthNumber(value);
      if (constraints.min !== undefined && n < constraints.min) return false;
      if (constraints.max !== undefined && n > constraints.max) return false;
      return true;
    }
    case "font-stack": return isFontStack(value);
    case "enum":
      return Array.isArray(constraints.values) && constraints.values.includes(value);
    case "number": {
      const n = typeof value === "number" ? value
        : typeof value === "string" && NUMBER_RE.test(value.trim()) ? Number(value)
        : NaN;
      if (!Number.isFinite(n)) return false;
      if (constraints.min !== undefined && n < constraints.min) return false;
      if (constraints.max !== undefined && n > constraints.max) return false;
      return true;
    }
    case "shadow": return isShadow(value);
    case "string": return isSafeString(value);
    case "duration":
      return typeof value === "string" && /^\d+(?:\.\d+)?(?:ms|s)$/.test(value.trim());
    default: return false;
  }
}

const PRIMITIVE_HINT = {
  color: "a color like #00ff66, rgb(0 255 102), or a named color",
  length: "a length like 3px, 1rem, or 0",
  "font-stack": "a font stack like 'GohuFont', ui-monospace, monospace",
  enum: "one of the declared values",
  number: "a number",
  shadow: "a shadow like 6px 6px 0 rgba(0,0,0,.9), or none",
  string: "a short plain string (no markup, braces, or semicolons)",
  duration: "a duration like 200ms or 1.1s",
};

// ---------- base token catalogue ----------
// defaults are the neutral default-structure look; hub values are
// the host dashboard's tokens (original index.html hub block).
// a definition may override any base token and add namespaced ones.

export const BASE_TOKENS = {
  paper:        { type: "color", default: "#111111", hub: "#050505", description: "page ground" },
  card:         { type: "color", default: "#181818", hub: "#0b0b0a", description: "card surface" },
  pause:        { type: "color", default: "#1c1c1c", hub: "#0e0e0c", description: "quiet/pause surface" },
  line:         { type: "color", default: "#444444", hub: "#33332a", description: "hairline separators" },
  "btn-line":   { type: "color", default: "#666666", hub: "#3d3d33", description: "control + card borders" },
  ink:          { type: "color", default: "#f2f2f2", hub: "#eceade", description: "primary text" },
  muted:        { type: "color", default: "#bbbbbb", hub: "#a3a294", description: "secondary text" },
  ok:           { type: "color", default: "#7dff9a", hub: "#00ff66", description: "ok / positive (glyph + text too, never color alone)" },
  warn:         { type: "color", default: "#ffd97d", hub: "#ffb000", description: "warning / attention" },
  yellow:       { type: "color", default: "#2a2408", hub: "#3a2c07", description: "attention banner ground" },
  "yellow-line":{ type: "color", default: "#8a6d1b", hub: "#e8a020", description: "attention banner border + selection" },
  blue:         { type: "color", default: "#7dd3fc", hub: "#00e5d0", description: "info / section titles / links" },
  bad:          { type: "color", default: "#ffb3b3", hub: "#ff5d5d", description: "bad / blocked" },
  "blue-soft":  { type: "color", default: "#16202a", hub: "#0d2b18", description: "info tint ground" },
  "green-soft": { type: "color", default: "#14240f", hub: "#0d2b18", description: "calm banner ground" },
  "on-yellow":  { type: "color", default: "#f2f2f2", hub: "#eceade", description: "text on the attention ground" },
  "radius-card":    { type: "length", default: "10px", hub: "3px", description: "card corner radius" },
  "radius-control": { type: "length", default: "8px", hub: "2px", description: "button/input corner radius" },
  "radius-pill":    { type: "length", default: "999px", hub: "2px", description: "pill/chip corner radius (hub squares them)" },
  "border-width":   { type: "length", default: "1px", hub: "2px", description: "card + control border width" },
  "shadow-card":    { type: "shadow", default: "none", hub: "6px 6px 0 rgba(0,0,0,.9)", description: "card shadow (hub: hard offset)" },
  "heading-shadow": { type: "shadow", default: "none", hub: "2px 0 rgba(232,160,32,.75), -2px 0 rgba(0,229,208,.75)", description: "heading text shadow (hub: chroma split)" },
  "card-padding":   { type: "length", default: "12px", hub: "18px", description: "card inner padding" },
  "wrap-width":     { type: "length", default: "720px", hub: "1240px", description: "page column max width" },
  "rail-width":     { type: "length", default: "270px", hub: "270px", description: "rail column width in hub structure" },
  "font-mono":    { type: "font-stack", default: "system-ui, sans-serif", hub: "'GohuFont', 'Symbols Nerd Font Mono', ui-monospace, Menlo, Consolas, monospace", description: "body font stack" },
  "font-display": { type: "font-stack", default: "system-ui, sans-serif", hub: "'GohuFont', 'Symbols Nerd Font Mono', ui-monospace, Menlo, Consolas, monospace", description: "display/heading font stack" },
  "marker-section": { type: "string", default: "", hub: "", description: "section title marker prefix" },
};

export const THEME_STRUCTURES = ["default", "hub"];

// component slots a definition may style, with the css property
// whitelist per slot and the primitive type each property accepts.
// bindings reference tokens; literal {value} bindings validate
// against the same primitive.
const COLOR_PROPS = { background: "color", color: "color", borderColor: "color" };
export const COMPONENT_SLOTS = {
  unit:        { selector: ".dg-unit", label: "unit card",
                 properties: { ...COLOR_PROPS, borderWidth: "length", borderRadius: "length", boxShadow: "shadow", padding: "length" } },
  unitTitle:   { selector: ".dg-unit-title", label: "unit title",
                 properties: { color: "color", fontFamily: "font-stack", fontSize: "length", letterSpacing: "length", textTransform: "enum" } },
  banner:      { selector: ".dg-banner", label: "banner",
                 properties: { ...COLOR_PROPS, borderWidth: "length", borderRadius: "length", boxShadow: "shadow", padding: "length" } },
  bannerAttn:  { selector: ".dg-banner-attn", label: "banner, needs attention",
                 properties: { ...COLOR_PROPS } },
  bannerCalm:  { selector: ".dg-banner-calm", label: "banner, calm",
                 properties: { ...COLOR_PROPS } },
  pill:        { selector: ".dg-pill", label: "filter/status pill",
                 properties: { ...COLOR_PROPS, borderRadius: "length", fontSize: "length" } },
  searchInput: { selector: ".dg-search", label: "search input",
                 properties: { ...COLOR_PROPS, borderRadius: "length" } },
  tab:         { selector: ".dg-tabbar button", label: "pane tab",
                 properties: { ...COLOR_PROPS, borderRadius: "length", textTransform: "enum" } },
  row:         { selector: ".dg-row", label: "list row",
                 properties: { borderColor: "color", padding: "length" } },
  rowTitle:    { selector: ".dg-row-title", label: "row title",
                 properties: { color: "color", fontSize: "length" } },
  rowMeta:     { selector: ".dg-row-meta", label: "row meta",
                 properties: { color: "color", fontSize: "length" } },
  heroValue:   { selector: ".dg-hero-value", label: "counter hero number",
                 properties: { color: "color", fontFamily: "font-stack", textShadow: "shadow" } },
  heroLabel:   { selector: ".dg-hero-label", label: "counter hero label",
                 properties: { color: "color" } },
  readoutCell: { selector: ".dg-readout-cell", label: "readout cell",
                 properties: { ...COLOR_PROPS, borderRadius: "length", boxShadow: "shadow", padding: "length" } },
  readoutValue:{ selector: ".dg-readout-value", label: "readout value",
                 properties: { color: "color", fontFamily: "font-stack" } },
  chip:        { selector: ".dg-chip-row .dg-pill", label: "glance chip",
                 properties: { ...COLOR_PROPS, borderRadius: "length" } },
  groupTitle:  { selector: ".dg-group-title", label: "group title",
                 properties: { color: "color", fontSize: "length" } },
  dispatchCard:{ selector: ".dispatch-card", label: "dispatch card (page chrome)",
                 properties: { ...COLOR_PROPS, borderRadius: "length", boxShadow: "shadow", padding: "length" } },
};
const ENUM_PROPERTY_VALUES = {
  textTransform: ["none", "uppercase", "lowercase", "capitalize"],
};
const CSS_PROPERTY = {
  background: "background", color: "color", borderColor: "border-color",
  borderWidth: "border-width", borderRadius: "border-radius",
  boxShadow: "box-shadow", textShadow: "text-shadow", padding: "padding",
  fontFamily: "font-family", fontSize: "font-size",
  letterSpacing: "letter-spacing", textTransform: "text-transform",
};

// ---------- built-in definitions ----------

function builtinTokens(which) {
  const tokens = {};
  for (const [name, spec] of Object.entries(BASE_TOKENS)) {
    tokens[name] = { type: spec.type, value: spec[which], description: spec.description };
  }
  return tokens;
}

export const DEFAULT_THEME = {
  version: 1,
  name: "default",
  title: "default",
  description: "neutral grammar look; every tenant starts here unless they choose otherwise",
  structure: "default",
  tokens: builtinTokens("default"),
  tokenTypes: {},
  typography: {
    fontFamily: "font-mono", headingFontFamily: "font-display",
    baseSize: "16px", lineHeight: 1.45, buttonCase: "none", headingCase: "none",
  },
  components: {
    unit: { background: "card", borderColor: "line", borderRadius: "radius-card", boxShadow: "shadow-card", padding: "card-padding" },
    pill: { borderRadius: "radius-pill" },
  },
  layout: { railUnits: [], wideUnits: [], bannerAfterUnits: [] },
  chrome: { pet: false, selector: false },
};

export const HUB_THEME = {
  version: 1,
  name: "hub",
  title: "hub",
  description: "the site language — halftone ground, hard shadows, gohu (oz's dashboard look)",
  structure: "hub",
  tokens: builtinTokens("hub"),
  tokenTypes: {},
  typography: {
    fontFamily: "font-mono", headingFontFamily: "font-display",
    baseSize: "14px", lineHeight: 1.5, buttonCase: "uppercase", headingCase: "none",
  },
  components: {
    unit: { background: "card", borderColor: "btn-line", borderWidth: "border-width",
            borderRadius: "radius-card", boxShadow: "shadow-card", padding: "card-padding" },
    unitTitle: { color: "blue" },
    bannerAttn: { background: "yellow", borderColor: "yellow-line", color: "on-yellow" },
    bannerCalm: { background: "green-soft", borderColor: "line" },
    pill: { background: "card", borderColor: "btn-line", borderRadius: "radius-pill" },
    heroValue: { color: "ok", textShadow: "heading-shadow" },
    readoutCell: { background: "card", borderColor: "line", borderRadius: "radius-card", boxShadow: "shadow-card" },
    dispatchCard: { background: "card", borderColor: "btn-line", borderRadius: "radius-card", boxShadow: "shadow-card" },
  },
  layout: {
    railUnits: ["for-you", "coming-up", "shared", "crossword"],
    wideUnits: ["travel", "projects", "repos", "digest", "digest-edition", "digest-stories", "digest-projects", "digest-archive"],
    bannerAfterUnits: ["streak-hero", "checkins"],
  },
  chrome: {
    pet: true,
    selector: true,
    subtitle: "everything your Muse is doing for you today",
    timezone: "America/Chicago",
  },
};

export const BUILTIN_THEMES = { default: DEFAULT_THEME, hub: HUB_THEME };
export const BUILTIN_THEME_NAMES = Object.keys(BUILTIN_THEMES);

// ---------- definition validation ----------

const DEFINITION_KEYS = ["version", "name", "title", "description", "structure",
  "tokens", "tokenTypes", "typography", "components", "layout", "chrome"];
const TOKEN_KEYS = ["type", "value", "ref", "fallback", "description"];
const TOKEN_TYPE_KEYS = ["valueType", "values", "min", "max", "default", "fallback", "description"];
const TYPOGRAPHY_KEYS = ["fontFamily", "headingFontFamily", "baseSize",
  "lineHeight", "headingLetterSpacing", "buttonCase", "headingCase"];
const LAYOUT_KEYS = ["railUnits", "wideUnits", "bannerAfterUnits"];
const CHROME_KEYS = ["pet", "selector", "subtitle", "timezone"];

function validateTokenTypeDef(name, def, path) {
  if (!NAMESPACED.test(name))
    fail(path, `custom token type "${name}" is not tenant-namespaced`,
      `name custom types "<tenant>:<name>", e.g. "joe:soft-shadow" — the namespace is whose economy it is`);
  if (!isPlainObject(def)) fail(path, "token type definition must be an object {valueType, ...}");
  checkKeys(def, TOKEN_TYPE_KEYS, path);
  if (!PRIMITIVE_TYPES.includes(def.valueType))
    fail(`${path}.valueType`, `unknown valueType "${def.valueType}"`,
      `valueType must be a primitive validator: ${PRIMITIVE_TYPES.join(", ")}`);
  if (def.valueType === "enum") {
    if (!Array.isArray(def.values) || !def.values.length ||
        !def.values.every((v) => typeof v === "string" && SLUG.test(v)))
      fail(`${path}.values`, "an enum token type needs values: a non-empty list of slugs",
        `e.g. "values": ["soft", "hard"]`);
  } else if (def.values !== undefined) {
    fail(`${path}.values`, "values only applies to enum token types", "remove values or set valueType to enum");
  }
  for (const bound of ["min", "max"]) {
    if (def[bound] !== undefined && !Number.isFinite(def[bound]))
      fail(`${path}.${bound}`, `${bound} must be a number`);
  }
  if (def.min !== undefined && def.max !== undefined && def.min > def.max)
    fail(path, `min ${def.min} is greater than max ${def.max}`, "swap or widen the bounds");
  for (const field of ["default", "fallback"]) {
    if (def[field] !== undefined && !validatePrimitive(def.valueType, def[field], def))
      fail(`${path}.${field}`, `${field} ${JSON.stringify(def[field])} is not a valid ${def.valueType}`,
        PRIMITIVE_HINT[def.valueType]);
  }
  if (def.description !== undefined && typeof def.description !== "string")
    fail(`${path}.description`, "description must be a string");
}

/** the primitive type + constraints a token type name resolves to,
 * or null when the type is unknown (caller decides fail vs fallback). */
function typeSpecOf(typeName, tokenTypes) {
  if (PRIMITIVE_TYPES.includes(typeName))
    return { primitive: typeName, constraints: {} };
  const def = tokenTypes?.[typeName];
  if (def) return { primitive: def.valueType, constraints: def, custom: def };
  return null;
}

function validateTokenEntry(name, entry, tokenTypes, warnings) {
  const path = `theme.tokens.${name}`;
  const isBase = Object.prototype.hasOwnProperty.call(BASE_TOKENS, name);
  if (!isBase && !NAMESPACED.test(name))
    fail(path, `unknown token "${name}"`,
      `base tokens are ${Object.keys(BASE_TOKENS).join(", ")}; your own tokens live in your namespace, e.g. "joe:${name}" — you are not locked into the base names`);
  // shorthand: a bare value for a base token takes the base type
  if (typeof entry === "string" || typeof entry === "number") {
    if (!isBase)
      fail(path, `custom token "${name}" needs an object entry declaring its type`,
        `e.g. { "type": "color", "value": "#00e5d0" }`);
    entry = { type: BASE_TOKENS[name].type, value: entry };
  }
  if (!isPlainObject(entry)) fail(path, "token entry must be an object {type, value} or a bare value for a base token");
  checkKeys(entry, TOKEN_KEYS, path);
  if (typeof entry.type !== "string" || !entry.type)
    fail(`${path}.type`, "token needs a type",
      `a primitive (${PRIMITIVE_TYPES.join(", ")}) or a custom type you declared in tokenTypes`);
  if (isBase && entry.type !== BASE_TOKENS[name].type && !NAMESPACED.test(entry.type))
    fail(`${path}.type`, `base token "${name}" is a ${BASE_TOKENS[name].type}, not "${entry.type}"`,
      `keep the base type, or put the differently-typed token in your namespace`);
  const spec = typeSpecOf(entry.type, tokenTypes);
  if (!spec) {
    if (entry.fallback !== undefined) {
      warnings.push(`${path}: unknown token type "${entry.type}"; declared fallback used`);
      return { ...entry, value: entry.fallback };
    }
    fail(`${path}.type`, `unknown token type "${entry.type}"`,
      `declare it in tokenTypes as { "valueType": <primitive>, ... }, use a primitive type, or declare a fallback on this token`);
  }
  if (entry.description !== undefined && typeof entry.description !== "string")
    fail(`${path}.description`, "description must be a string");
  if (entry.ref !== undefined) {
    if (typeof entry.ref !== "string" || !entry.ref)
      fail(`${path}.ref`, "ref must name another token");
    if (entry.value !== undefined)
      fail(path, "a token has a value or a ref, not both", "remove one");
  } else if (entry.value === undefined) {
    if (spec.custom?.default !== undefined) {
      entry = { ...entry, value: spec.custom.default };
    } else {
      fail(`${path}.value`, `token "${name}" has no value`,
        `give it a ${spec.primitive} value, a ref to another token, or a type with a default`);
    }
  }
  if (entry.value !== undefined &&
      !validatePrimitive(spec.primitive, entry.value, spec.constraints)) {
    if (entry.fallback !== undefined &&
        validatePrimitive(spec.primitive, entry.fallback, spec.constraints)) {
      warnings.push(`${path}: value ${JSON.stringify(entry.value)} is not a valid ${entry.type}; declared fallback used`);
      return { ...entry, value: entry.fallback };
    }
    const allowed = spec.primitive === "enum"
      ? `allowed values: ${(spec.constraints.values || []).join(", ")}`
      : PRIMITIVE_HINT[spec.primitive];
    fail(`${path}.value`, `${JSON.stringify(entry.value)} is not a valid ${entry.type} — ${allowed}`,
      "theme values are validated per type; arbitrary css never reaches a stylesheet");
  }
  if (entry.fallback !== undefined &&
      !validatePrimitive(spec.primitive, entry.fallback, spec.constraints))
    fail(`${path}.fallback`, `fallback ${JSON.stringify(entry.fallback)} is not a valid ${entry.type}`,
      PRIMITIVE_HINT[spec.primitive]);
  return entry;
}

function validateBinding(slot, property, binding, knownTokens, warnings) {
  const path = `theme.components.${slot}.${property}`;
  const primitive = COMPONENT_SLOTS[slot].properties[property];
  const constraints = primitive === "enum"
    ? { values: ENUM_PROPERTY_VALUES[property] || [] } : {};
  if (typeof binding === "string") binding = { token: binding };
  if (!isPlainObject(binding))
    fail(path, "a binding is a token name, {token, fallback?}, or {value}");
  checkKeys(binding, ["token", "value", "fallback"], path);
  if (binding.token !== undefined) {
    if (typeof binding.token !== "string" || !binding.token)
      fail(`${path}.token`, "token must name a token");
    if (!knownTokens.has(binding.token)) {
      if (binding.fallback !== undefined) {
        if (!validatePrimitive(primitive, binding.fallback, constraints))
          fail(`${path}.fallback`, `fallback ${JSON.stringify(binding.fallback)} is not a valid ${primitive}`,
            PRIMITIVE_HINT[primitive]);
        warnings.push(`${path}: unknown token "${binding.token}"; declared fallback used`);
        return { value: binding.fallback };
      }
      fail(`${path}.token`, `unknown token "${binding.token}"`,
        `known tokens: ${[...knownTokens].sort().join(", ")} — declare "${binding.token}" in tokens (namespaced if it is yours), or declare a fallback on this binding`);
    }
    return { token: binding.token };
  }
  if (binding.value !== undefined) {
    if (!validatePrimitive(primitive, binding.value, constraints))
      fail(`${path}.value`, `${JSON.stringify(binding.value)} is not a valid ${primitive} for ${property}`,
        PRIMITIVE_HINT[primitive]);
    return { value: binding.value };
  }
  fail(path, "a binding needs a token or a value");
}

function validateTypographyRef(field, value, knownTokens, warnings, primitive) {
  const path = `theme.typography.${field}`;
  if (typeof value === "string") {
    // a bare string is a token name when it names one, else a literal
    if (knownTokens.has(value)) return { token: value };
    if (validatePrimitive(primitive, value)) return { value };
    fail(path, `${JSON.stringify(value)} is neither a known token nor a valid ${primitive}`,
      `name a token (${[...knownTokens].sort().join(", ")}) or give a literal ${primitive}`);
  }
  if (isPlainObject(value)) {
    checkKeys(value, ["token", "value", "fallback"], path);
    if (value.token !== undefined) {
      if (!knownTokens.has(value.token)) {
        if (value.fallback !== undefined &&
            validatePrimitive(primitive, value.fallback)) {
          warnings.push(`${path}: unknown token "${value.token}"; declared fallback used`);
          return { value: value.fallback };
        }
        fail(`${path}.token`, `unknown token "${value.token}"`,
          "declare it in tokens, or declare a fallback");
      }
      return { token: value.token };
    }
    if (value.value !== undefined) {
      if (!validatePrimitive(primitive, value.value))
        fail(`${path}.value`, `${JSON.stringify(value.value)} is not a valid ${primitive}`,
          PRIMITIVE_HINT[primitive]);
      return { value: value.value };
    }
  }
  fail(path, `expected a token name or a literal ${primitive}`);
}

/** validate a theme definition. returns {definition, warnings} with
 * token entries normalized; throws ThemeError with a teaching
 * message on the first problem. unknown tokens/types fail loud
 * unless a fallback is declared, which resolves with a warning. */
export function validateThemeDefinition(input) {
  const warnings = [];
  if (!isPlainObject(input))
    fail("theme", "a theme definition must be an object {version, name, tokens, ...}",
      `or name a built-in: ${BUILTIN_THEME_NAMES.join(", ")}`);
  checkKeys(input, DEFINITION_KEYS, "theme");
  if (input.version !== 1)
    fail("theme.version", `unsupported theme version "${input.version}"`,
      "this format speaks version 1; set \"version\": 1");
  if (typeof input.name !== "string" || !SLUG.test(input.name))
    fail("theme.name", `theme name "${input.name}" is not a slug`,
      "use lowercase letters, digits, and single hyphens, e.g. \"joe-look\"");
  for (const field of ["title", "description"]) {
    if (input[field] !== undefined && typeof input[field] !== "string")
      fail(`theme.${field}`, `${field} must be a string`);
  }
  const structure = input.structure ?? "default";
  if (!THEME_STRUCTURES.includes(structure))
    fail("theme.structure", `unknown structure "${structure}"`,
      `structure is the layout chrome: ${THEME_STRUCTURES.join(" or ")}`);

  const tokenTypes = input.tokenTypes ?? {};
  if (!isPlainObject(tokenTypes)) fail("theme.tokenTypes", "tokenTypes must be an object map of name -> type definition");
  for (const [name, def] of Object.entries(tokenTypes))
    validateTokenTypeDef(name, def, `theme.tokenTypes.${name}`);

  const rawTokens = input.tokens ?? {};
  if (!isPlainObject(rawTokens)) fail("theme.tokens", "tokens must be an object map of name -> {type, value}");
  const tokens = {};
  for (const [name, entry] of Object.entries(rawTokens))
    tokens[name] = validateTokenEntry(name, entry, tokenTypes, warnings);

  // refs must resolve (base defaults count as known) and not cycle
  const knownTokens = new Set([...Object.keys(BASE_TOKENS), ...Object.keys(tokens)]);
  for (const [name, entry] of Object.entries(tokens)) {
    if (entry.ref === undefined) continue;
    if (!knownTokens.has(entry.ref)) {
      if (entry.fallback !== undefined) {
        warnings.push(`theme.tokens.${name}: ref to unknown token "${entry.ref}"; declared fallback used`);
        tokens[name] = { ...entry, value: entry.fallback };
        delete tokens[name].ref;
        continue;
      }
      fail(`theme.tokens.${name}.ref`, `unknown token "${entry.ref}"`,
        "declare it in tokens, or declare a fallback on this token");
    }
  }
  const resolveRef = (name, seen) => {
    const entry = tokens[name];
    if (!entry || entry.ref === undefined) return;
    if (seen.has(name))
      fail(`theme.tokens.${name}.ref`, `token ref cycle through "${name}"`,
        "break the cycle with a literal value");
    seen.add(name);
    resolveRef(entry.ref, seen);
  };
  for (const name of Object.keys(tokens)) resolveRef(name, new Set());

  const typography = {};
  const rawTypography = input.typography ?? {};
  if (!isPlainObject(rawTypography)) fail("theme.typography", "typography must be an object");
  checkKeys(rawTypography, TYPOGRAPHY_KEYS, "theme.typography");
  if (rawTypography.fontFamily !== undefined)
    typography.fontFamily = validateTypographyRef("fontFamily", rawTypography.fontFamily, knownTokens, warnings, "font-stack");
  if (rawTypography.headingFontFamily !== undefined)
    typography.headingFontFamily = validateTypographyRef("headingFontFamily", rawTypography.headingFontFamily, knownTokens, warnings, "font-stack");
  if (rawTypography.baseSize !== undefined)
    typography.baseSize = validateTypographyRef("baseSize", rawTypography.baseSize, knownTokens, warnings, "length");
  if (rawTypography.headingLetterSpacing !== undefined)
    typography.headingLetterSpacing = validateTypographyRef("headingLetterSpacing", rawTypography.headingLetterSpacing, knownTokens, warnings, "length");
  if (rawTypography.lineHeight !== undefined) {
    if (!validatePrimitive("number", rawTypography.lineHeight, { min: 0.8, max: 3 }))
      fail("theme.typography.lineHeight", `lineHeight ${JSON.stringify(rawTypography.lineHeight)} is not a number between 0.8 and 3`);
    typography.lineHeight = Number(rawTypography.lineHeight);
  }
  for (const field of ["buttonCase", "headingCase"]) {
    if (rawTypography[field] !== undefined) {
      if (!ENUM_PROPERTY_VALUES.textTransform.includes(rawTypography[field]))
        fail(`theme.typography.${field}`, `"${rawTypography[field]}" is not a text case`,
          `allowed: ${ENUM_PROPERTY_VALUES.textTransform.join(", ")}`);
      typography[field] = rawTypography[field];
    }
  }

  const components = {};
  const rawComponents = input.components ?? {};
  if (!isPlainObject(rawComponents)) fail("theme.components", "components must be an object map of slot -> property bindings");
  for (const [slot, bindings] of Object.entries(rawComponents)) {
    if (!COMPONENT_SLOTS[slot])
      fail(`theme.components.${slot}`, `unknown component slot "${slot}"`,
        `slots are: ${Object.keys(COMPONENT_SLOTS).join(", ")}`);
    if (!isPlainObject(bindings))
      fail(`theme.components.${slot}`, "slot bindings must be an object map of property -> token");
    components[slot] = {};
    for (const [property, binding] of Object.entries(bindings)) {
      if (!COMPONENT_SLOTS[slot].properties[property])
        fail(`theme.components.${slot}.${property}`, `slot "${slot}" has no styleable property "${property}"`,
          `its properties are: ${Object.keys(COMPONENT_SLOTS[slot].properties).join(", ")}`);
      components[slot][property] = validateBinding(slot, property, binding, knownTokens, warnings);
    }
  }

  const layout = { railUnits: [], wideUnits: [], bannerAfterUnits: [] };
  const rawLayout = input.layout ?? {};
  if (!isPlainObject(rawLayout)) fail("theme.layout", "layout must be an object {railUnits?, wideUnits?, bannerAfterUnits?}");
  checkKeys(rawLayout, LAYOUT_KEYS, "theme.layout");
  for (const field of LAYOUT_KEYS) {
    if (rawLayout[field] === undefined) continue;
    if (!Array.isArray(rawLayout[field]) ||
        !rawLayout[field].every((id) => typeof id === "string" && SLUG.test(id)))
      fail(`theme.layout.${field}`, `${field} must be a list of unit ids (slugs)`);
    layout[field] = [...rawLayout[field]];
  }
  const overlap = layout.railUnits.filter((id) => layout.wideUnits.includes(id));
  if (overlap.length)
    fail("theme.layout", `unit(s) ${overlap.join(", ")} are in both railUnits and wideUnits`,
      "a unit lives in one column; pick one");

  const chrome = { pet: false, selector: false };
  const rawChrome = input.chrome ?? {};
  if (!isPlainObject(rawChrome)) fail("theme.chrome", "chrome must be an object {pet?, selector?, subtitle?, timezone?}");
  checkKeys(rawChrome, CHROME_KEYS, "theme.chrome");
  for (const field of ["pet", "selector"]) {
    if (rawChrome[field] !== undefined) {
      if (typeof rawChrome[field] !== "boolean")
        fail(`theme.chrome.${field}`, `chrome.${field} must be true or false`);
      chrome[field] = rawChrome[field];
    }
  }
  if (rawChrome.subtitle !== undefined) {
    if (typeof rawChrome.subtitle !== "string" || rawChrome.subtitle.length > 160)
      fail("theme.chrome.subtitle", "subtitle must be a short string");
    chrome.subtitle = rawChrome.subtitle;
  }
  if (rawChrome.timezone !== undefined) {
    if (typeof rawChrome.timezone !== "string" ||
        !/^[A-Za-z]+\/[A-Za-z_]+(?:\/[A-Za-z_]+)?$/.test(rawChrome.timezone))
      fail("theme.chrome.timezone", `timezone "${rawChrome.timezone}" is not an iana zone name`,
        `e.g. "America/Chicago"`);
    chrome.timezone = rawChrome.timezone;
  }

  const definition = {
    version: 1,
    name: input.name,
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.description !== undefined ? { description: input.description } : {}),
    structure,
    tokens,
    tokenTypes: clone(tokenTypes),
    typography,
    components,
    layout,
    chrome,
  };
  return { definition, warnings };
}

/** resolve shell.theme (undefined | built-in name | definition
 * object) to {definition, warnings, builtin}. unknown names fail
 * loud — a dashboard never silently renders in the wrong look. */
export function resolveTheme(shellTheme) {
  if (shellTheme === undefined || shellTheme === null || shellTheme === "default") {
    const { definition, warnings } = validateThemeDefinition(clone(DEFAULT_THEME));
    return { definition, warnings, builtin: "default" };
  }
  if (typeof shellTheme === "string") {
    const builtin = BUILTIN_THEMES[shellTheme];
    if (!builtin)
      fail("doc.shell.theme", `unknown theme "${shellTheme}"`,
        `built-in themes are ${BUILTIN_THEME_NAMES.join(", ")}; or carry a theme definition object in shell.theme`);
    const { definition, warnings } = validateThemeDefinition(clone(builtin));
    return { definition, warnings, builtin: shellTheme };
  }
  const { definition, warnings } = validateThemeDefinition(shellTheme);
  return { definition, warnings, builtin: null };
}

/** resolved token values: base defaults under the definition's
 * tokens, refs followed. returns a plain map name -> css value. */
export function resolvedTokenValues(definition) {
  const values = {};
  for (const [name, spec] of Object.entries(BASE_TOKENS)) values[name] = spec.default;
  const tokens = definition.tokens || {};
  const valueOf = (name, seen = new Set()) => {
    const entry = tokens[name];
    if (!entry) return values[name];
    if (entry.ref !== undefined) {
      if (seen.has(name)) return entry.fallback;
      seen.add(name);
      const refValue = valueOf(entry.ref, seen);
      return refValue !== undefined ? refValue : entry.fallback;
    }
    return entry.value;
  };
  for (const name of Object.keys(tokens)) {
    const value = valueOf(name);
    if (value !== undefined) values[name] = value;
  }
  return values;
}

export const cssVarName = (tokenName) =>
  `--dg-${tokenName.replaceAll(":", "-")}`;

/** css custom properties for a definition, as a map var -> value. */
export function themeCssVars(definition) {
  const vars = {};
  for (const [name, value] of Object.entries(resolvedTokenValues(definition))) {
    const type = definition.tokens?.[name]?.type || BASE_TOKENS[name]?.type;
    // string tokens are css strings (content markers); quote them.
    // the value already validated as a safe string, so quoting is
    // the only escaping needed.
    vars[cssVarName(name)] = type === "string"
      ? `"${String(value).replaceAll('"', "")}"` : String(value);
  }
  const typo = definition.typography || {};
  const values = resolvedTokenValues(definition);
  const refValue = (ref) => ref?.token ? values[ref.token] : ref?.value;
  if (typo.baseSize) vars["--dg-base-size"] = String(refValue(typo.baseSize));
  if (typo.lineHeight !== undefined) vars["--dg-line-height"] = String(typo.lineHeight);
  return vars;
}

export function varsToCssText(vars) {
  return Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(";");
}

/** component binding rules scoped under `scope`. dispatchCard is
 * page chrome, so its selector is emitted unscoped-by-fragment
 * (still under the page scope the caller passes). */
export function componentBindingCss(definition, scope) {
  const rules = [];
  for (const [slot, bindings] of Object.entries(definition.components || {})) {
    const declarations = [];
    for (const [property, binding] of Object.entries(bindings)) {
      const value = binding.token ? `var(${cssVarName(binding.token)})` : String(binding.value);
      declarations.push(`${CSS_PROPERTY[property]}:${value}`);
    }
    if (declarations.length)
      rules.push(`${scope} ${COMPONENT_SLOTS[slot].selector}{${declarations.join(";")}}`);
  }
  const typo = definition.typography || {};
  const values = resolvedTokenValues(definition);
  const refCss = (ref) => ref?.token ? `var(${cssVarName(ref.token)})` : String(ref?.value ?? "");
  if (typo.fontFamily) rules.push(`${scope}{font-family:${refCss(typo.fontFamily)}}`);
  if (typo.headingFontFamily)
    rules.push(`${scope} .dg-unit-title,${scope} .dg-banner-title{font-family:${refCss(typo.headingFontFamily)}}`);
  if (typo.headingLetterSpacing)
    rules.push(`${scope} .dg-unit-title{letter-spacing:${refCss(typo.headingLetterSpacing)}}`);
  if (typo.headingCase && typo.headingCase !== "none")
    rules.push(`${scope} .dg-unit-title{text-transform:${typo.headingCase}}`);
  if (typo.buttonCase && typo.buttonCase !== "none")
    rules.push(`${scope} button{text-transform:${typo.buttonCase};letter-spacing:.04em}`);
  void values;
  return rules.join("\n");
}

// ---------- structural css ----------
// the hub structure: layout chrome the token layer alone cannot say
// (main + rail columns, icon squares, readout cells, squared filter
// pills, blinking block cursor, halftone ground). scoped under the
// fragment root the caller passes; every colour/length reads the
// --dg-* vars, so a custom definition on hub structure restyles it
// and the casu catalogue selector (which sets --paper etc. on
// <html>) drives it through the alias layer in themeFragmentCss.

const HUB_FRAGMENT_CSS = `
§{font-family:var(--dg-font-mono);font-size:var(--dg-base-size,14px);line-height:var(--dg-line-height,1.5);color:var(--dg-ink)}
§ ::selection{background:var(--dg-yellow-line);color:var(--dg-paper)}
§ :focus-visible{outline:2px solid var(--dg-blue);outline-offset:2px}
§ button{font-family:inherit}
§ [hidden]{display:none!important}
§ .dg-banner{display:flex;align-items:center;gap:8px;flex-wrap:wrap;border:var(--dg-border-width) solid var(--dg-line);border-radius:var(--dg-radius-card);padding:14px 16px;margin:0 0 16px;background:var(--dg-card)}
§ .dg-banner-attn{background:var(--dg-yellow);border-color:var(--dg-yellow-line);color:var(--dg-on-yellow)}
§ .dg-banner-calm{background:var(--dg-green-soft)}
§ .dg-banner-title{display:none}
§ .dg-pill{display:inline-flex;align-items:center;gap:7px;min-height:36px;padding:0 13px;border:var(--dg-border-width) solid var(--dg-btn-line);border-radius:var(--dg-radius-pill);background:var(--dg-card);color:var(--dg-ink);font-size:12.5px;font-weight:600}
§ button.dg-pill{cursor:pointer}
§ button.dg-pill[aria-pressed="true"]{background:var(--dg-ink);color:var(--dg-paper);border-color:var(--dg-ink)}
§ .dg-searchrow{display:flex;gap:8px;align-items:stretch;margin:0 0 16px}
§ .dg-search{flex:1 1 auto;min-width:0;height:42px;border:var(--dg-border-width) solid var(--dg-btn-line);border-radius:var(--dg-radius-control);background:var(--dg-card);color:var(--dg-ink);padding:0 14px;font-size:14px;font-family:inherit;margin:0}
§ .dg-search-toggle{flex:none;width:44px;min-height:42px;border:var(--dg-border-width) solid var(--dg-btn-line);border-radius:var(--dg-radius-control);background:var(--dg-card);color:var(--dg-ink);cursor:pointer;font-size:16px}
§ .dg-tabbar{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 16px}
§ .dg-tabbar button{min-height:38px;padding:0 15px;border:var(--dg-border-width) solid var(--dg-btn-line);border-radius:var(--dg-radius-control);background:var(--dg-card);color:var(--dg-ink);font-weight:600;font-size:13px;cursor:pointer}
§ .dg-tabbar button[aria-selected="true"]{background:var(--dg-blue);color:var(--dg-paper);text-decoration:none}
§ .dg-layout{display:grid;grid-template-columns:minmax(0,1fr) var(--dg-rail-width,270px);gap:24px;align-items:start}
§ .dg-main-col{display:flex;flex-direction:column;gap:16px;min-width:0}
§ .dg-rail{display:flex;flex-direction:column;gap:16px;min-width:0}
§ .dg-wide{display:flex;flex-direction:column;gap:16px;margin-top:16px;min-width:0}
§ .dg-pane-plain{display:flex;flex-direction:column;gap:16px}
§ .dg-unit{background:var(--dg-card);border:var(--dg-border-width) solid var(--dg-btn-line);border-radius:var(--dg-radius-card);box-shadow:var(--dg-shadow-card);padding:var(--dg-card-padding);min-width:0;overflow:hidden}
§ .dg-rail .dg-unit{padding:16px}
§ .dg-unit-head{display:flex;align-items:center;gap:11px;margin:0 0 8px;min-height:34px}
§ .dg-isq{width:34px;height:34px;border-radius:calc(var(--dg-radius-card)*1.5);display:flex;align-items:center;justify-content:center;flex:none;font-size:17px;background:color-mix(in srgb,var(--dg-blue) 16%,var(--dg-card));color:var(--dg-blue)}
§ .dg-isq.tone-green{background:color-mix(in srgb,var(--dg-ok) 16%,var(--dg-card));color:var(--dg-ok)}
§ .dg-isq.tone-peach{background:color-mix(in srgb,var(--dg-warn) 18%,var(--dg-card));color:var(--dg-warn)}
§ .dg-isq.tone-purple{background:color-mix(in srgb,var(--dg-bad) 14%,var(--dg-card));color:var(--dg-bad)}
§ .dg-unit-title{font-size:18px;font-weight:600;color:var(--dg-blue);margin:0;text-shadow:none}
§ .dg-unit[data-component$="counter-hero"] .dg-unit-head{display:none}
§ .dg-unit-title::before{content:var(--dg-marker-section,"")}
§ .dg-rail .dg-unit-title{font-size:13px;font-weight:700;color:var(--dg-ink);text-transform:uppercase;letter-spacing:.1px}
§ .dg-rail .dg-isq{display:none}
§ .dg-unit-count{margin-left:auto;font-size:12px;color:var(--dg-muted);font-weight:700;white-space:nowrap;text-transform:uppercase}
§ .dg-row{display:flex;flex-wrap:wrap;gap:2px 8px;align-items:baseline;border-top:1px solid var(--dg-line);padding:11px 2px 10px}
§ .dg-list>.dg-row:first-child{border-top:none}
§ .dg-row-title{font-size:14px;font-weight:600;color:var(--dg-ink)}
§ a.dg-row-title{color:var(--dg-blue);text-decoration:none}
§ a.dg-row-title:hover{text-decoration:underline}
§ .dg-row-detail{flex:1 1 12rem;min-width:0;font-size:12.5px;color:var(--dg-muted);line-height:1.55}
§ .dg-row-meta{font-size:11px;color:var(--dg-muted)}
§ .dg-repo-row{display:block;border-top:1px solid var(--dg-line);padding:11px 2px 10px}
§ .dg-repo-list>.dg-repo-row:first-child{border-top:none}
§ .dg-repo-top{display:flex;align-items:baseline;gap:9px;flex-wrap:wrap}
§ .dg-repo-lang{font-size:10.5px;font-weight:700;color:var(--dg-muted);text-transform:uppercase;letter-spacing:.8px}
§ .dg-repo-date{margin-left:auto;font-size:11px;color:var(--dg-muted);white-space:nowrap}
§ .dg-repo-desc{font-size:12.5px;color:var(--dg-muted);margin-top:1px;line-height:1.55;overflow-wrap:break-word}
§ .dg-repo-meta{font-size:11px;color:var(--dg-muted);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
§ .dg-tv-row{border-top:1px solid var(--dg-line);padding:12px 2px 11px;list-style:none}
§ .dg-upcoming-list>.dg-tv-row:first-child{border-top:none}
§ .dg-tv-top{display:flex;align-items:baseline;gap:9px;flex-wrap:wrap}
§ .dg-tv-name{font-size:14.5px;font-weight:700;color:var(--dg-ink)}
§ .dg-tv-time{font-size:12px;font-weight:700;color:var(--dg-muted);white-space:nowrap}
§ .dg-tv-place{font-size:12.5px;color:var(--dg-muted);margin-top:1px;line-height:1.55;overflow-wrap:break-word}
§ .dg-tv-leg{display:flex;align-items:center;gap:8px;margin-top:8px;font-size:13px;flex-wrap:wrap;color:var(--dg-ink)}
§ .dg-tv-dir{font-size:10px;font-weight:700;padding:3px 8px;border-radius:5px;letter-spacing:.2px;background:var(--dg-card);color:var(--dg-blue);white-space:nowrap;flex:none;text-transform:uppercase}
§ .dg-tv-fallback{font-size:12.5px;color:var(--dg-muted);margin-top:8px}
§ .dg-task input[type="checkbox"]{accent-color:var(--dg-ok);width:16px;height:16px}
§ .dg-grouped{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}
§ .dg-digest-group{min-width:0}
§ .dg-grouped .dg-digest-group{border:1px solid var(--dg-line);border-radius:var(--dg-radius-card);padding:14px 16px 8px;background:var(--dg-card)}
§ .dg-group-title{font-size:16px;font-weight:600;color:var(--dg-blue);margin:0 0 4px;text-shadow:none}
§ .dg-group-title::before{content:var(--dg-marker-section,"")}
§ .dg-hero{display:flex;flex-wrap:wrap;align-items:center;gap:8px 28px;padding:2px 4px}
§ .dg-hero-value{font-size:clamp(56px,7vw,84px);line-height:.95;font-weight:700;letter-spacing:-2.5px;color:var(--dg-ok)}
§ .dg-hero-label{font-size:clamp(20px,2.4vw,28px);font-weight:600;letter-spacing:-.5px;line-height:1.1;color:var(--dg-ink)}
§ .dg-hero-secondary{margin-left:auto;border:none;padding:0;font-size:16px;font-weight:700;color:var(--dg-ink);white-space:normal}
§ .dg-hero .dg-row-detail{flex:1 1 100%;font-size:12.5px}
§ .dg-chip-row.dg-readout{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:14px 0}
§ .dg-readout-cell{display:block;border:var(--dg-border-width) solid var(--dg-line);background:var(--dg-card);border-radius:var(--dg-radius-card);box-shadow:var(--dg-shadow-card);padding:14px;min-height:0;font-weight:400}
§ .dg-readout-value{display:block;font-size:2.4rem;line-height:1;font-family:var(--dg-font-display);color:var(--dg-ok)}
§ .dg-readout-cell:nth-child(2) .dg-readout-value{color:var(--dg-warn)}
§ .dg-readout-cell:nth-child(3) .dg-readout-value{color:var(--dg-bad)}
§ .dg-readout-cell:nth-child(4) .dg-readout-value{color:var(--dg-blue)}
§ .dg-readout-cell:nth-child(5) .dg-readout-value{color:color-mix(in srgb,var(--dg-ok) 65%,var(--dg-ink))}
§ .dg-readout-cell:nth-child(6) .dg-readout-value{color:color-mix(in srgb,var(--dg-warn) 70%,var(--dg-ink))}
§ .dg-readout-cell:nth-child(7) .dg-readout-value{color:color-mix(in srgb,var(--dg-bad) 70%,var(--dg-ink))}
§ .dg-readout-cell:nth-child(8) .dg-readout-value{color:color-mix(in srgb,var(--dg-blue) 70%,var(--dg-ink))}
§ .dg-readout-label{display:block;font-size:.82rem;color:var(--dg-muted);text-transform:uppercase;letter-spacing:.08em;margin-top:4px}
§ .dg-multi-axis svg{color:var(--dg-muted)}
§ .dg-chip-row{display:flex;flex-wrap:wrap;gap:8px}
§ .dg-catalog-row{border-top:1px solid var(--dg-line);padding:11px 2px 10px;color:var(--dg-ink)}
§ .dg-field{border-bottom:1px dotted var(--dg-line);padding:6px 0}
§ .dg-field dt{color:var(--dg-muted);text-transform:uppercase;font-size:.78rem;letter-spacing:.08em}
§ .dg-count-value{font-size:2.4rem;color:var(--dg-ok)}
§ .dg-empty{color:var(--dg-muted)}
§ .dg-no-results{color:var(--dg-warn)}
§ .dg-group-head{display:flex;align-items:center;gap:11px;width:100%;background:none;border:0;color:inherit;font:inherit;cursor:pointer;text-align:left;padding:0;min-height:44px}
§ .dg-group-head .dg-group-title{font-size:18px}
§ .dg-grouped-board .dg-digest-group{border:0;border-top:1px solid var(--dg-line);border-radius:0;background:transparent;padding:6px 0 8px}
§ .dg-grouped-board .dg-digest-group:nth-child(-n+2){border-top:0}
§ .dg-status-pill{display:inline-flex;border:1px solid var(--dg-btn-line);border-radius:var(--dg-radius-pill);padding:1px 8px;font-size:11px;margin-right:6px;background:var(--dg-card);color:var(--dg-ink)}
§ .dg-row-pills{display:flex;flex-wrap:wrap;gap:4px;flex:1 1 100%}
§ .dg-clamp{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
§ .dg-swatch{display:inline-block;width:10px;height:10px;margin-right:6px;border:1px solid var(--dg-line)}
§ .dg-week-strip{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0}
§ .dg-week-day{flex:1 1 90px;min-width:0;border:1px solid var(--dg-line);border-radius:var(--dg-radius-card);padding:8px;color:var(--dg-ink);text-decoration:none;display:block;overflow-wrap:anywhere}
§ .dg-dep-bar{display:block;height:4px;background:var(--dg-bad);margin-top:6px;max-width:100%}
§ .dg-day-card{border-top:1px solid var(--dg-line);padding:6px 0}
§ .dg-day-head{display:flex;gap:12px;flex-wrap:wrap;align-items:baseline;width:100%;background:none;border:0;color:inherit;font:inherit;cursor:pointer;text-align:left;min-height:44px;padding:6px 0}
§ .dg-readout-fields{display:grid;grid-template-columns:1fr 1fr;gap:0 18px}
§ .dg-kicker{text-transform:uppercase;letter-spacing:.08em;font-size:.78rem;color:var(--dg-warn)}
§ .dg-xw-preview{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;max-width:150px}
§ .dg-xw-cell{aspect-ratio:1;border:1px solid var(--dg-line);background:var(--dg-paper)}
§ .dg-xw-grid{display:grid;grid-template-columns:repeat(4,52px);gap:5px;margin:14px 0}
§ .dg-xw-input{width:52px;height:52px;min-height:52px;text-align:center;text-transform:uppercase;font-size:20px;font-weight:700;border-radius:9px;background:var(--dg-paper);color:var(--dg-ink)}
§ .dg-xw-input.good{border-color:#7a8b59;background:#f0f4e9;color:#243014}
§ .dg-xw-input.bad{border-color:#c0392b;background:#fdecea;color:#c0392b}
§ .dg-xw-clues{display:grid;grid-template-columns:1fr 1fr;gap:16px}
§ .dg-digest-nav{align-items:center}
@media (max-width:700px){§ .dg-xw-grid{grid-template-columns:repeat(4,minmax(0,1fr))}§ .dg-xw-input{width:100%}§ .dg-xw-clues{grid-template-columns:1fr}§ .dg-readout-fields{grid-template-columns:1fr}}
@media (max-width:900px){
§ .dg-layout{grid-template-columns:minmax(0,1fr)}
§ .dg-rail{display:grid;grid-template-columns:1fr 1fr;align-items:start}
}
@media (max-width:700px){
§ .dg-grouped{grid-template-columns:minmax(0,1fr)}
§ .dg-chip-row.dg-readout{grid-template-columns:repeat(2,minmax(0,1fr))}
§ .dg-readout-value{font-size:1.8rem}
§ .dg-readout-label{overflow-wrap:anywhere;letter-spacing:.02em;font-size:.72rem}
§ .dg-banner{flex-direction:column;align-items:flex-start}
§ .dg-banner .dg-pill{width:auto}
§ .dg-hero-secondary{margin-left:0}
}
@media (max-width:480px){
§ .dg-rail{grid-template-columns:minmax(0,1fr)}
}
@media (prefers-reduced-motion:reduce){
§ *{animation:none!important;transition:none!important}
}
`.trim();

const CATALOGUE_ALIASES = {
  paper: "--paper", card: "--card", pause: "--pause", line: "--line",
  "btn-line": "--btn-line", ink: "--ink", muted: "--muted", ok: "--ok",
  warn: "--warn", yellow: "--yellow", "yellow-line": "--yellow-line",
  blue: "--blue", bad: "--bad", "blue-soft": "--blue-soft",
  "green-soft": "--green-soft", "on-yellow": "--on-yellow",
  "radius-card": "--radius", "radius-control": "--radius-control",
  "border-width": "--border-width", "shadow-card": "--shadow",
  "heading-shadow": "--heading-text-shadow",
  "font-mono": "--font-mono", "font-display": "--font-display",
};

/** fragment css for a definition under `scope` (a selector for the
 * dashboard root). when the casu catalogue selector is enabled the
 * --dg-* vars alias the catalogue vars the selector drives on
 * <html>, with the definition's values as fallbacks — picking a
 * catalogue theme reskins the fragment, the pet morphs with it.
 * otherwise the definition's resolved token values are emitted. */
export function themeFragmentCss(definition, scope) {
  const vars = themeCssVars(definition);
  let varDeclarations;
  if (definition.chrome?.selector) {
    const values = resolvedTokenValues(definition);
    varDeclarations = Object.entries(vars).map(([varName, value]) => {
      const tokenName = varName.replace(/^--dg-/, "");
      const alias = CATALOGUE_ALIASES[tokenName];
      return alias ? `${varName}:var(${alias},${value})` : `${varName}:${value}`;
    }).join(";");
    void values;
  } else {
    varDeclarations = varsToCssText(vars);
  }
  const parts = [`${scope}{${varDeclarations}}`];
  if (definition.structure === "hub")
    parts.push(HUB_FRAGMENT_CSS.replaceAll("§", scope));
  parts.push(componentBindingCss(definition, scope));
  return parts.filter(Boolean).join("\n");
}

/** page-level css (body chrome) for a definition. scope is the body
 * selector the server stamps, e.g. body.theme-hub. hub structure
 * gets the wrap/topbar/intro/pet/sheet/dispatch chrome; default
 * structure gets token-driven surfaces only, so a tenant's own
 * tokens still restyle their page without oz's layout. */
export function themePageCss(definition, scope) {
  const vars = themeCssVars(definition);
  let varDeclarations;
  if (definition.chrome?.selector) {
    varDeclarations = Object.entries(vars).map(([varName, value]) => {
      const tokenName = varName.replace(/^--dg-/, "");
      const alias = CATALOGUE_ALIASES[tokenName];
      return alias ? `${varName}:var(${alias},${value})` : `${varName}:${value}`;
    }).join(";");
  } else {
    varDeclarations = varsToCssText(vars);
  }
  const parts = [`${scope}{${varDeclarations}}`];
  if (definition.structure !== "hub") {
    parts.push(`
${scope}{background:var(--dg-paper);color:var(--dg-ink);font-family:var(--dg-font-mono)}
${scope} main{max-width:var(--dg-wrap-width,720px)}
${scope} .card{background:var(--dg-card);border-color:var(--dg-line);border-radius:var(--dg-radius-card)}
${scope} .chip{border-color:var(--dg-btn-line);border-radius:var(--dg-radius-pill)}
${scope} input,${scope} select,${scope} textarea,${scope} button{border-color:var(--dg-btn-line);border-radius:var(--dg-radius-control);background:var(--dg-pause);color:var(--dg-ink)}
${scope} .muted{color:var(--dg-muted)}
`.trim());
    return parts.join("\n");
  }
  parts.push(`
html,body{overflow-x:clip;max-width:100%}
${scope}{margin:0;background:var(--dg-paper);color:var(--dg-ink);font-family:var(--dg-font-mono);font-size:var(--dg-base-size,14px);line-height:var(--dg-line-height,1.5);-webkit-font-smoothing:antialiased;background-image:var(--texture-image,none);background-size:var(--texture-size,auto)}
html[data-theme="hub"] ${scope}{background-image:radial-gradient(rgba(236,234,222,.055) 1px,transparent 1.5px);background-size:8px 8px}
${scope} ::selection{background:var(--dg-yellow-line);color:var(--dg-paper)}
${scope} :focus-visible{outline:2px solid var(--dg-blue);outline-offset:2px}
${scope} main{max-width:min(var(--dg-wrap-width,1240px),100%);margin:0 auto;padding:0 20px 28px;width:100%}
${scope} a{color:var(--dg-blue)}
${scope} .topbar{display:flex;justify-content:flex-end;gap:8px;padding:14px 0 4px;flex-wrap:wrap}
${scope} .btn{display:inline-flex;align-items:center;gap:8px;text-transform:uppercase;letter-spacing:.04em;min-height:40px;padding:0 16px;border:var(--dg-border-width) solid var(--dg-btn-line);border-radius:var(--dg-radius-control);background:var(--dg-card);color:var(--dg-ink);font-size:13px;font-weight:600;text-decoration:none;cursor:pointer;font-family:inherit;width:auto}
${scope} .btn.primary{background:var(--dg-blue);border-color:var(--dg-blue);color:var(--dg-paper)}
${scope} .btn:active{transform:translateY(1px)}
${scope} svg.ic{width:24px;height:24px;flex:none;stroke:currentColor;fill:none;stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round}
${scope} svg.ic.sm{width:14px;height:14px}
${scope} .intro{display:flex;gap:24px;align-items:flex-start;padding:10px 0 20px;flex-wrap:wrap}
${scope} .intro-copy{min-width:0;flex:1 1 280px}
${scope} .eyebrow{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1.7px;color:var(--dg-muted);margin:0 0 8px}
${scope} h1{font-size:clamp(30px,3.1vw,45px);font-weight:500;letter-spacing:-1.9px;line-height:1.08;margin:0;color:var(--dg-ok);text-shadow:var(--dg-heading-shadow);overflow-wrap:break-word}
${scope} h1::after{content:" \\258a";color:var(--dg-ok);animation:dgblink 1.1s steps(1) infinite}
@keyframes dgblink{50%{opacity:0}}
@media (prefers-reduced-motion:reduce){${scope} h1::after{animation:none}}
${scope} .intro .sub{font-size:15px;color:var(--dg-muted);margin:8px 0 0}
${scope} .updated{display:flex;align-items:center;gap:7px;color:var(--dg-muted);font-size:12.5px;margin-top:10px;flex-wrap:wrap}
${scope} .updated svg{width:16px;height:16px}
${scope} .dash-pet{margin:0 0 0 auto;width:132px;flex:none;text-align:center}
${scope} .dash-pet canvas{width:132px;height:132px;max-width:100%;display:block;background:#000}
${scope} .dash-pet figcaption{font-size:11px;color:var(--dg-muted);margin-top:6px;line-height:1.5}
${scope} h2{font-size:24px;font-weight:500;letter-spacing:-.4px;color:var(--dg-blue);margin:28px 0 8px}
${scope} h2::before{content:var(--dg-marker-section,"")}
${scope} h3{font-size:16px;font-weight:600;color:var(--dg-blue)}
${scope} .card{background:var(--dg-card);border:var(--dg-border-width) solid var(--dg-btn-line);border-radius:var(--dg-radius-card);box-shadow:var(--dg-shadow-card);padding:var(--dg-card-padding);margin:10px 0}
${scope} .chip{display:inline-flex;align-items:center;gap:7px;border:var(--dg-border-width) solid var(--dg-btn-line);border-radius:var(--dg-radius-pill);background:var(--dg-card);color:var(--dg-ink);padding:1px 10px;margin-right:6px;font-size:.85rem;text-decoration:none}
${scope} label{display:block;margin:12px 0 4px}
${scope} input,${scope} select,${scope} textarea{text-transform:none;font:inherit;font-size:16px;width:100%;min-height:44px;padding:10px;border:var(--dg-border-width) solid var(--dg-btn-line);border-radius:var(--dg-radius-control);background:var(--dg-card);color:var(--dg-ink)}
${scope} button{font:inherit;min-height:44px;padding:10px 16px;border:var(--dg-border-width) solid var(--dg-btn-line);border-radius:var(--dg-radius-control);background:var(--dg-card);color:var(--dg-ink);cursor:pointer;width:auto}
${scope} button.primary{background:var(--dg-blue);border-color:var(--dg-blue);color:var(--dg-paper);font-weight:600}
${scope} .muted{color:var(--dg-muted)}
${scope} .error{color:var(--dg-bad)}
${scope} .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
${scope} .row>*{flex:1 1 220px;min-width:0;max-width:100%}
${scope} input,${scope} select,${scope} textarea{min-width:0;max-width:100%}
${scope} p,${scope} .card{overflow-wrap:anywhere;min-width:0}
${scope} .builder-nav{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}
${scope} .builder-preview{border:2px dashed var(--dg-btn-line);padding:12px;margin:16px 0;overflow:hidden}
${scope} .account-card{border:2px solid var(--dg-btn-line);background:var(--dg-card);padding:16px;margin:16px 0}
${scope} .token-row>input{flex:1 1 0;min-width:0;width:auto}
${scope} footer{display:flex;align-items:center;gap:8px;flex-wrap:wrap;color:var(--dg-muted);font-size:12.5px;padding:26px 0 6px}
${scope} #dispatch{margin-top:16px}
${scope} .dispatch-card{background:var(--dg-card);border:var(--dg-border-width) solid var(--dg-btn-line);border-radius:var(--dg-radius-card);box-shadow:var(--dg-shadow-card);padding:var(--dg-card-padding);margin:10px 0}
${scope} .dispatch-card form label{margin-top:8px}
${scope} .dispatch-msg{font-size:12.5px;margin-top:8px}
${scope} .overlay{position:fixed;inset:0;background:rgba(5,5,5,.72);display:none;align-items:flex-end;justify-content:center;z-index:50;padding:0}
${scope} .overlay.open{display:flex}
${scope} .sheet{background:var(--dg-card);color:var(--dg-ink);width:100%;max-width:560px;max-height:88vh;overflow:auto;border:var(--dg-border-width) solid var(--dg-btn-line);border-radius:var(--dg-radius-card) var(--dg-radius-card) 0 0;box-shadow:var(--dg-shadow-card);padding:22px 22px 26px}
@media(min-width:700px){${scope} .overlay{align-items:center;padding:20px}${scope} .sheet{border-radius:var(--dg-radius-card)}}
${scope} .sheetwrap{position:relative}
${scope} .kicker{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1.7px;color:var(--dg-muted);margin:0 0 6px}
${scope} .sheet h2{font-size:22px;margin:0;padding-right:36px}
${scope} .sheet h2::before{content:""}
${scope} .xbtn{position:absolute;top:0;right:0;width:38px;height:38px;min-height:38px;padding:0;border-radius:var(--dg-radius-control);display:flex;align-items:center;justify-content:center}
${scope} .casu-unavailable{color:var(--dg-muted);font-size:13.5px;margin:8px 0}
${scope}{--theme-background:var(--dg-paper);--theme-surface:var(--dg-card);--theme-surface-raised:var(--dg-pause);--theme-border:var(--dg-line);--theme-border-strong:var(--dg-btn-line);--theme-text:var(--dg-ink);--theme-muted:var(--dg-muted);--theme-positive:var(--dg-ok)}
${scope} #casuMount{margin-top:4px}
@media (max-width:640px){
${scope} main{padding:0 12px 22px}
${scope} .topbar{gap:6px;justify-content:stretch;flex-wrap:wrap}
${scope} .topbar .btn{flex:1 1 30%;padding:0 8px;font-size:12px;gap:5px;justify-content:center;white-space:normal;overflow:visible;text-overflow:clip;min-height:44px;text-align:center}
${scope} .intro{flex-wrap:nowrap;gap:12px}
${scope} .intro-copy{flex:1 1 0}
${scope} h1{font-size:27px}
${scope} .dash-pet{width:min(104px,28vw);margin-left:0}
${scope} .dash-pet canvas{width:min(104px,28vw);height:min(104px,28vw)}
}
`.trim());
  parts.push(componentBindingCss(definition, scope));
  return parts.join("\n");
}

// ---------- casu catalogue selector + pet chrome ----------
// hub chrome only: the shared selector component (hosted at
// themes.casuconsulto.click, contract in ozmos343/themes) and the
// pet (vendored byte-identical at src/pet.js, served at /pet.js by
// the grammar server — /assets/* belongs to the old stack).
// selector mounts on the authed dashboard only; the public view
// gets the pet and no selector. login stays default.

export const CASU_FONTS = ["gohu", "mononoki", "bigblueterm", "3270", "hack",
  "departuremono", "daddytimemono", "lekton", "profont", "proggyclean",
  "fantasquesansm", "shuretechmono", "hurmit", "monofur", "monoid",
  "mplus", "iosevkatermslab", "opendyslexic", "terminess", "heavydata", "system"];

/** head assets for a selector page: vendored catalogue css (first
 * paint), hosted selector css/js. boot snippet is inlined by the
 * server from src/theme-boot.html before these. */
export function selectorHeadHtml() {
  return `<link rel="stylesheet" href="/theme-catalogue.css">
<link rel="stylesheet" href="https://themes.casuconsulto.click/selector.css">
<script src="https://themes.casuconsulto.click/selector.js" defer></script>`;
}

export function petHtml() {
  return `<figure class="dash-pet"><canvas data-casu-pet data-cols="44" width="264" height="264" data-pet-battery tabindex="0" role="img" aria-label="tacitus, the pet — a sentient ascii smudge"></canvas><figcaption data-pet-caption>tacitus. he changes with the theme.</figcaption></figure>
<script src="/pet.js" defer></script><script>(function(){function pin(){for(var kv of [["chaseMode","off"],["scrollFollow",false]])document.dispatchEvent(new CustomEvent("casu:component-setting",{detail:{component:"pet",key:kv[0],value:kv[1]}}));if(matchMedia("(max-width:640px)").matches){var c=document.querySelector("[data-casu-pet]");if(c&&c.style.position==="fixed"){c.style.setProperty("position","static","important");c.style.removeProperty("left");c.style.removeProperty("top");c.style.removeProperty("transform");c.style.removeProperty("z-index")}}}addEventListener("load",pin);setInterval(pin,1500)})()</script>`;
}

export function selectorSheetHtml() {
  return `<div class="overlay" id="themeOverlay" role="dialog" aria-modal="true" aria-label="theme settings">
<div class="sheet"><div class="sheetwrap">
<button class="xbtn" id="themeClose" type="button" aria-label="close">✕</button>
<p class="kicker">settings</p><h2>theme</h2>
<div id="casuMount"></div>
</div></div></div>`;
}

/** mount + open/close wiring. persist-on-select: the component
 * writes the casu-theme cookie on each pick; closing reverts
 * nothing. legacy muse-dash-prefs adoption runs on load through a
 * throwaway mount, same as the original dashboard. */
export function selectorScript({ readonly = false } = {}) {
  return `
(function(){
  var mount=null;
  function mountSelector(el, mode){
    if(!window.CasuThemes){
      el.innerHTML='<p class="casu-unavailable">theme selector unavailable right now — your current theme still applies.</p>';
      return null;
    }
    return window.CasuThemes.mount(el, {
      host:'dashboard', defaultTheme:'hub', fonts:${JSON.stringify(CASU_FONTS)},
      mode:mode, readonly:${readonly ? 'true' : 'false'}, onApply:null, onCancel:null
    });
  }
  function adoptLegacy(){
    if(!window.CasuThemes || mount) return;
    var tmp=document.createElement('div');
    var m=mountSelector(tmp,'themes');
    if(m) m.destroy();
  }
  window.addEventListener('load', adoptLegacy);
  var overlay=document.getElementById('themeOverlay');
  var btn=document.getElementById('themeBtn');
  function close(){
    if(mount){ mount.destroy(); mount=null; }
    if(overlay) overlay.classList.remove('open');
  }
  if(btn && overlay) btn.addEventListener('click', function(){
    overlay.classList.add('open');
    if(!mount) mount=mountSelector(document.getElementById('casuMount'),'both');
  });
  var closeBtn=document.getElementById('themeClose');
  if(closeBtn) closeBtn.addEventListener('click', close);
  if(overlay) overlay.addEventListener('click', function(e){ if(e.target===overlay) close(); });
  document.addEventListener('keydown', function(e){ if(e.key==='Escape') close(); });
})();
`.trim();
}

/** editor catalogue payload: everything the builder theme editor
 * needs to generate controls without hardcoding the format. */
export function themeEditorCatalogue() {
  return {
    builtinThemes: BUILTIN_THEME_NAMES,
    structures: THEME_STRUCTURES,
    primitiveTypes: PRIMITIVE_TYPES,
    baseTokens: Object.fromEntries(Object.entries(BASE_TOKENS).map(
      ([name, spec]) => [name, { type: spec.type, default: spec.default, description: spec.description }])),
    componentSlots: Object.fromEntries(Object.entries(COMPONENT_SLOTS).map(
      ([slot, spec]) => [slot, { label: spec.label, properties: spec.properties }])),
    enumPropertyValues: ENUM_PROPERTY_VALUES,
  };
}
