// dashboard grammar v1, slice b: grammar core.
//
// javascript/bun only, no dependencies. lowercase ui copy except
// proper nouns. this module is the shared contract for the builder,
// the api, and mcp: they all mutate docs through the pure unit
// operations below, never by hand-editing doc internals.
//
// the hybrid atom (ratified design):
//   unit = component id + declared data shape + source binding
//          + schema settings
//   layout = panes/tabs above units; banner/pills are shell chrome
//            (render.js), not units.
//   tenant overlay components merge at render time and can never
//   shadow a global component; promotion to global is a later,
//   deliberate act, not a merge side effect.
//   templates are named grammar docs with default bindings,
//   instantiated by deep copy, taxonomy-free.
//
// doc shape (portable json, version 1):
//   {
//     "version": 1,
//     "name": "today",               // slug, stable id of the doc
//     "title": "today",              // lowercase display title
//     "shell": { "banner": true, "search": true,
//                "theme": "hub" },   // optional; visual style is part
//                                   // of the contract: a built-in name
//                                   // ("default" | "hub") or an inline
//                                   // theme definition (src/theme.js)
//     "panes": [
//       { "id": "needs-you", "label": "needs you", "units": [
//         { "id": "needs-you-list",        // unique across the doc
//           "component": "task-list",      // registry id
//           "shape": "list-of-records",    // optional; if present
//                                          // must match the
//                                          // component's dataShape
//           "binding": "tasks:needs-you",  // source binding name;
//                                          // data arrives keyed by
//                                          // this string at render
//           "title": "needs you",          // optional unit title
//           "settings": { "limit": 20 } }  // validated against the
//                                          // component settings schema
//       ] }
//     ]
//   }
//
// server-slice api (exact export names):
//   SHAPES, DATA_SHAPES (alias), GrammarError, esc,
//   validateGrammarDoc(doc, registryOrOverlay),
//   instantiateTemplate(template, overrides?),
//   exportDoc(doc, registry?), importDoc(json, registry?),
//   addUnit, removeUnit, reorderUnit, setBinding, setSettings,
//   mergeRegistries(global, overlay)  // registry.js re-exports
//                                     // this as mergeOverlay
//
// registry arguments: pass the global registry map, or
// { registry, overlay }, or [global, overlay]. overlay entries are
// merged with shadow refusal before validation, so an unknown
// component error always lists the full known set.

import { resolveTheme, ThemeError } from "./theme.js";

/** primitive data shapes inside the contract. nothing else. */
export const SHAPES = ["list-of-records", "series", "count", "record"];
export const DATA_SHAPES = SHAPES;

/** validation failure with a teaching message: what is wrong,
 * where, what is allowed, and how to fix it. */
export class GrammarError extends Error {
  constructor(message) {
    super(message);
    this.name = "GrammarError";
  }
}

/** escape text for html rendering. data is never markup.
 * (same contract as casu src/components.js esc.) */
export function esc(value) {
  return String(value ?? "").replace(/[&<>\"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const BINDING = /^[a-z0-9][a-z0-9:_./-]*$/;
const DOC_KEYS = ["version", "name", "title", "shell", "panes"];
const PANE_KEYS = ["id", "label", "units"];
const UNIT_KEYS = ["id", "component", "shape", "binding", "title", "settings"];
const SHELL_KEYS = ["banner", "search", "theme"];
const SETTING_TYPES = ["string", "number", "boolean", "array", "object"];

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));

function fail(path, problem, fix) {
  throw new GrammarError(`${path}: ${problem}${fix ? ` — fix: ${fix}` : ""}`);
}

function checkKeys(obj, allowed, path) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key))
      fail(path, `unknown key "${key}"`, `allowed keys are ${allowed.join(", ")}; remove "${key}" or move it into settings`);
  }
}

/** merge a tenant overlay onto the global registry. overlay entries
 * may add components, never shadow a global id: a shadow attempt
 * fails loud, because silently replacing a global would change
 * every doc that references it. promotion is a later explicit act.
 * returns a new map; inputs are not mutated. */
export function mergeRegistries(global, overlay) {
  if (!isPlainObject(global)) fail("registry", "global registry must be an object map of id -> component entry");
  if (overlay === undefined || overlay === null) return { ...global };
  if (!isPlainObject(overlay)) fail("overlay", "tenant overlay must be an object map of id -> component entry");
  const merged = { ...global };
  for (const [id, entry] of Object.entries(overlay)) {
    if (Object.prototype.hasOwnProperty.call(global, id))
      fail(`overlay.${id}`, `tenant overlay component "${id}" shadows the global component of the same id`,
        `rename the overlay component (e.g. "tenant:${id}") — overlays add, they never replace globals; promotion to global is a separate deliberate step`);
    validateComponentEntry(id, entry, `overlay.${id}`);
    merged[id] = entry;
  }
  return merged;
}

/** a registry entry must carry the full documentation contract
 * (purpose/when/how/shadow, caps-style, as in casu components.js)
 * plus dataShape, settings schema, and render. */
export function validateComponentEntry(id, entry, path = `registry.${id}`) {
  if (!isPlainObject(entry)) fail(path, "component entry must be an object");
  if (entry.id !== undefined && entry.id !== id)
    fail(path, `entry id "${entry.id}" does not match registry key "${id}"`, "make them identical");
  for (const field of ["purpose", "when", "how", "shadow"]) {
    if (typeof entry[field] !== "string" || !entry[field].trim())
      fail(path, `component "${id}" is missing documentation field "${field}"`,
        "every component declares purpose, when, how, and shadow (what it must not become)");
  }
  if (!SHAPES.includes(entry.dataShape))
    fail(path, `component "${id}" declares dataShape "${entry.dataShape}"`,
      `dataShape must be one of ${SHAPES.join(", ")}`);
  if (entry.settings !== undefined && !isPlainObject(entry.settings))
    fail(path, `component "${id}" settings schema must be an object map of name -> {type, default?, label?}`);
  for (const [name, schema] of Object.entries(entry.settings ?? {})) {
    if (!isPlainObject(schema) || !SETTING_TYPES.includes(schema.type))
      fail(`${path}.settings.${name}`, `setting "${name}" needs a type`,
        `type must be one of ${SETTING_TYPES.join(", ")}`);
  }
  if (typeof entry.render !== "function")
    fail(path, `component "${id}" has no render(data, settings) function`);
  return entry;
}

/** accept a registry map, {registry, overlay}, or [global, overlay];
 * return the merged map, or null when no registry was supplied
 * (structural validation only — unknown components cannot be
 * checked without a registry, so server code should always pass one). */
function resolveRegistry(arg) {
  if (arg === undefined || arg === null) return null;
  if (Array.isArray(arg)) return mergeRegistries(arg[0], arg[1]);
  if (isPlainObject(arg) && ("registry" in arg || "overlay" in arg || "global" in arg))
    return mergeRegistries(arg.registry ?? arg.global ?? {}, arg.overlay);
  if (isPlainObject(arg)) {
    for (const [id, entry] of Object.entries(arg)) validateComponentEntry(id, entry);
    return arg;
  }
  fail("registry", "registry argument must be a component map, {registry, overlay}, or [global, overlay]");
}

function checkSettingValue(path, name, schema, value) {
  const ok =
    schema.type === "string" ? typeof value === "string" :
    schema.type === "number" ? typeof value === "number" && Number.isFinite(value) :
    schema.type === "boolean" ? typeof value === "boolean" :
    schema.type === "array" ? Array.isArray(value) :
    isPlainObject(value);
  if (!ok)
    fail(path, `setting "${name}" must be a ${schema.type}, got ${Array.isArray(value) ? "array" : typeof value}`,
      schema.default !== undefined ? `e.g. ${JSON.stringify(schema.default)}` : `pass a ${schema.type}`);
  if (schema.enum && !schema.enum.includes(value))
    fail(path, `setting "${name}" is "${value}"`, `allowed values: ${schema.enum.join(", ")}`);
}

function validateUnit(unit, path, registry, seenUnitIds) {
  if (!isPlainObject(unit)) fail(path, "unit must be an object {id, component, binding, settings?}");
  checkKeys(unit, UNIT_KEYS, path);
  if (typeof unit.id !== "string" || !SLUG.test(unit.id))
    fail(`${path}.id`, `unit id "${unit.id}" is not a slug`, "use lowercase letters, digits, and single hyphens, e.g. \"needs-you-list\"");
  if (seenUnitIds.has(unit.id))
    fail(`${path}.id`, `duplicate unit id "${unit.id}"`, "unit ids are unique across the whole doc; rename one");
  seenUnitIds.add(unit.id);
  if (typeof unit.component !== "string" || !unit.component)
    fail(`${path}.component`, "unit has no component id", "name a registered component, e.g. \"task-list\"");
  let entry = null;
  if (registry) {
    entry = registry[unit.component];
    if (!entry)
      fail(`${path}.component`, `unknown component "${unit.component}"`,
        `registered components: ${Object.keys(registry).sort().join(", ")} — use one of those, or register "${unit.component}" in the tenant overlay first`);
  }
  if (unit.shape !== undefined) {
    if (!SHAPES.includes(unit.shape))
      fail(`${path}.shape`, `unknown data shape "${unit.shape}"`, `shapes are ${SHAPES.join(", ")}`);
    if (entry && unit.shape !== entry.dataShape)
      fail(`${path}.shape`, `unit declares shape "${unit.shape}" but component "${unit.component}" consumes "${entry.dataShape}"`,
        `bind a ${entry.dataShape} source, or pick a component that consumes ${unit.shape}`);
  }
  if (typeof unit.binding !== "string" || !BINDING.test(unit.binding))
    fail(`${path}.binding`, `binding "${unit.binding}" is not a valid source name`,
      "bindings are lowercase source names like \"tasks:needs-you\"; data is supplied keyed by this string at render");
  if (unit.title !== undefined && typeof unit.title !== "string")
    fail(`${path}.title`, "unit title must be a string");
  if (unit.settings !== undefined) {
    if (!isPlainObject(unit.settings))
      fail(`${path}.settings`, "settings must be an object matching the component settings schema");
    if (entry) {
      const schema = entry.settings ?? {};
      for (const [name, value] of Object.entries(unit.settings)) {
        if (!schema[name])
          fail(`${path}.settings.${name}`, `component "${unit.component}" has no setting "${name}"`,
            Object.keys(schema).length
              ? `its settings are: ${Object.keys(schema).join(", ")}`
              : "it takes no settings; remove the settings object");
        checkSettingValue(`${path}.settings.${name}`, name, schema[name], value);
      }
    }
  }
}

/** validate a grammar doc against a registry (+ optional overlay).
 * returns the doc unchanged on success; throws GrammarError with a
 * teaching message on the first problem. unknown components fail
 * loud — a doc that references a missing component is never
 * silently rendered with a hole in it. */
export function validateGrammarDoc(doc, registryArg) {
  const registry = resolveRegistry(registryArg);
  if (!isPlainObject(doc)) fail("doc", "grammar doc must be an object {version, name, title, panes}");
  checkKeys(doc, DOC_KEYS, "doc");
  if (doc.version !== 1)
    fail("doc.version", `unsupported grammar version "${doc.version}"`, "this grammar speaks version 1; set \"version\": 1");
  if (typeof doc.name !== "string" || !SLUG.test(doc.name))
    fail("doc.name", `doc name "${doc.name}" is not a slug`, "use lowercase letters, digits, and single hyphens, e.g. \"today\"");
  if (typeof doc.title !== "string" || !doc.title.trim())
    fail("doc.title", "doc needs a lowercase display title", "e.g. \"title\": \"today\"");
  if (doc.shell !== undefined) {
    if (!isPlainObject(doc.shell)) fail("doc.shell", "shell must be an object {banner?, search?, theme?}");
    checkKeys(doc.shell, SHELL_KEYS, "doc.shell");
    for (const key of ["banner", "search"])
      if (doc.shell[key] !== undefined && typeof doc.shell[key] !== "boolean")
        fail(`doc.shell.${key}`, `shell.${key} must be true or false`);
    if (doc.shell.theme !== undefined) {
      // visual style is grammar: a built-in name or a versioned
      // theme definition, validated by src/theme.js. unknown theme
      // names, tokens, and types fail loud (or resolve through a
      // declared fallback with a warning at render).
      try {
        resolveTheme(doc.shell.theme);
      } catch (err) {
        if (err instanceof ThemeError) throw new GrammarError(err.message);
        throw err;
      }
    }
  }
  if (!Array.isArray(doc.panes))
    fail("doc.panes", "panes must be an array (possibly one empty pane, as in the blank template)");
  const seenPaneIds = new Set();
  const seenUnitIds = new Set();
  doc.panes.forEach((pane, i) => {
    const path = `doc.panes[${i}]`;
    if (!isPlainObject(pane)) fail(path, "pane must be an object {id, label, units}");
    checkKeys(pane, PANE_KEYS, path);
    if (typeof pane.id !== "string" || !SLUG.test(pane.id))
      fail(`${path}.id`, `pane id "${pane.id}" is not a slug`, "use lowercase letters, digits, and single hyphens");
    if (seenPaneIds.has(pane.id))
      fail(`${path}.id`, `duplicate pane id "${pane.id}"`, "pane ids are unique across the doc; rename one");
    seenPaneIds.add(pane.id);
    if (typeof pane.label !== "string" || !pane.label.trim())
      fail(`${path}.label`, "pane needs a lowercase tab label", "e.g. \"label\": \"needs you\"");
    if (!Array.isArray(pane.units))
      fail(`${path}.units`, "units must be an array (empty is fine)");
    pane.units.forEach((unit, j) => validateUnit(unit, `${path}.units[${j}]`, registry, seenUnitIds));
  });
  return doc;
}

/** instantiate a template: deep copy, so editing the instance can
 * never mutate the template or another instance. overrides may set
 * name/title; pass overrides.registry to validate the copy. */
export function instantiateTemplate(template, overrides = {}) {
  if (!isPlainObject(template)) fail("template", "template must be a grammar doc object");
  const doc = clone(template);
  if (overrides.name !== undefined) doc.name = overrides.name;
  if (overrides.title !== undefined) doc.title = overrides.title;
  if (overrides.registry !== undefined)
    validateGrammarDoc(doc, overrides.overlay !== undefined
      ? { registry: overrides.registry, overlay: overrides.overlay }
      : overrides.registry);
  else validateGrammarDoc(doc);
  return doc;
}

/** export a doc as portable json (a string). validated first when a
 * registry is passed; server code should always pass one. */
export function exportDoc(doc, registryArg) {
  validateGrammarDoc(doc, registryArg);
  return JSON.stringify(doc, null, 2) + "\n";
}

/** import portable json (string or already-parsed object) and
 * validate it. unknown components fail loud when a registry is
 * passed — importing a doc from elsewhere never renders holes. */
export function importDoc(json, registryArg) {
  let doc = json;
  if (typeof json === "string") {
    try { doc = JSON.parse(json); }
    catch (e) { fail("import", `not valid json (${e.message})`, "export with exportDoc() and import that string unchanged"); }
  }
  validateGrammarDoc(doc, registryArg);
  return clone(doc);
}

// ---- unit operations -------------------------------------------------
// pure functions: each returns a new doc, the input is never
// mutated. builder ui, api, and mcp share these exact operations,
// so every surface edits docs the same way. structural checks run
// here; full component/settings validation is validateGrammarDoc's
// job (operations do not take a registry).

function findUnit(doc, unitId) {
  for (const pane of doc.panes ?? []) {
    const index = pane.units.findIndex((u) => u.id === unitId);
    if (index !== -1) return { pane, index, unit: pane.units[index] };
  }
  const known = (doc.panes ?? []).flatMap((p) => p.units.map((u) => u.id));
  fail("unit", `no unit with id "${unitId}"`,
    known.length ? `units in this doc: ${known.join(", ")}` : "this doc has no units yet; addUnit first");
}

/** add a unit to a pane (at index, default end). returns new doc. */
export function addUnit(doc, paneId, unit, index) {
  const next = clone(doc);
  const pane = next.panes?.find((p) => p.id === paneId);
  if (!pane) {
    const known = (next.panes ?? []).map((p) => p.id);
    fail("pane", `no pane with id "${paneId}"`, known.length ? `panes in this doc: ${known.join(", ")}` : "this doc has no panes");
  }
  const seen = new Set(next.panes.flatMap((p) => p.units.map((u) => u.id)));
  validateUnit(unit, "unit", null, seen);
  const at = index === undefined ? pane.units.length : Math.max(0, Math.min(index, pane.units.length));
  pane.units.splice(at, 0, clone(unit));
  return next;
}

/** remove a unit by id. returns new doc. */
export function removeUnit(doc, unitId) {
  const next = clone(doc);
  const { pane, index } = findUnit(next, unitId);
  pane.units.splice(index, 1);
  return next;
}

/** move a unit to a new index within its own pane. returns new doc. */
export function reorderUnit(doc, unitId, toIndex) {
  const next = clone(doc);
  const { pane, index } = findUnit(next, unitId);
  if (!Number.isInteger(toIndex))
    fail("reorder", `target index "${toIndex}" is not an integer`, "pass the unit's new position within its pane, e.g. 0 for first");
  const [unit] = pane.units.splice(index, 1);
  const at = Math.max(0, Math.min(toIndex, pane.units.length));
  pane.units.splice(at, 0, unit);
  return next;
}

/** point a unit at a different source binding. returns new doc. */
export function setBinding(doc, unitId, binding) {
  if (typeof binding !== "string" || !BINDING.test(binding))
    fail("binding", `binding "${binding}" is not a valid source name`,
      "bindings are lowercase source names like \"tasks:needs-you\"");
  const next = clone(doc);
  findUnit(next, unitId).unit.binding = binding;
  return next;
}

/** merge a settings patch into a unit (a null value deletes that
 * setting, restoring the component default). returns new doc. */
export function setSettings(doc, unitId, patch) {
  if (!isPlainObject(patch)) fail("settings", "settings patch must be an object, e.g. {\"limit\": 10}");
  const next = clone(doc);
  const { unit } = findUnit(next, unitId);
  unit.settings = { ...(unit.settings ?? {}) };
  for (const [name, value] of Object.entries(patch)) {
    if (value === null) delete unit.settings[name];
    else unit.settings[name] = clone(value);
  }
  if (!Object.keys(unit.settings).length) delete unit.settings;
  return next;
}
