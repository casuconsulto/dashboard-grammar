// dashboard grammar v1: per-instance overlay components, persisted.
//
// an overlay component is declarative data only — never code. the stored
// form is {id, purpose, when, how, shadow, dataShape, settings, delegate}
// where delegate names a global registry component whose render the
// overlay reuses with its own docs/settings. hydration attaches that
// render function in memory; the store never holds a function.
//
// rules, enforced on every write path (provision, rest, mcp, import):
// - id is namespaced to the tenant: "<username>:<name>" (or "/").
// - an overlay id can never shadow a global registry id.
// - delegate must be a global component with the same dataShape.
// - settings schema must validate like any registry entry.

import { GrammarError, validateComponentEntry } from "./grammar.js";
import { globalRegistry } from "./registry.js";

const OVERLAY_KEYS = ["id", "purpose", "when", "how", "shadow", "dataShape", "settings", "delegate"];
const OVERLAY_ID = /^([a-z0-9]+(?:-[a-z0-9]+)*)[:/]([a-z0-9]+(?:-[a-z0-9]+)*)$/;

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));

function fail(message) {
  throw new GrammarError(message);
}

/** validate one declarative overlay entry for a tenant. returns the
 * normalized stored form (plain json, no render function). */
export function validateOverlayEntry(entry, username, registryMap = globalRegistry) {
  if (!isPlainObject(entry)) fail("overlay component must be an object {id, purpose, when, how, shadow, dataShape, settings?, delegate}");
  for (const key of Object.keys(entry)) {
    if (key === "render") continue; // in-memory form; stripped, never stored
    if (!OVERLAY_KEYS.includes(key))
      fail(`overlay component "${entry.id ?? "?"}": unknown key "${key}" — allowed keys are ${OVERLAY_KEYS.join(", ")}; overlay components are declarative data, never code`);
  }
  const id = entry.id;
  const match = typeof id === "string" ? OVERLAY_ID.exec(id) : null;
  if (!match)
    fail(`overlay component id "${id}" is not namespaced — use "<username>:<name>", e.g. "${String(username || "tenant").toLowerCase()}:my-counter"`);
  const owner = String(username || "").trim().toLowerCase();
  if (match[1] !== owner)
    fail(`overlay component "${id}" is in namespace "${match[1]}", not this tenant's ("${owner}") — a tenant defines overlay components only in its own namespace`);
  if (Object.prototype.hasOwnProperty.call(registryMap, id))
    fail(`overlay component "${id}" shadows the global component of the same id — overlays add, they never replace globals`);
  const delegate = entry.delegate;
  if (typeof delegate !== "string" || !delegate)
    fail(`overlay component "${id}" needs a delegate: the global component whose render it reuses, e.g. "delegate": "counter-hero"`);
  const target = registryMap[delegate];
  if (!target)
    fail(`overlay component "${id}" delegates to unknown global component "${delegate}" — registered components: ${Object.keys(registryMap).sort().join(", ")}`);
  if (entry.dataShape !== target.dataShape)
    fail(`overlay component "${id}" declares dataShape "${entry.dataShape}" but delegate "${delegate}" consumes "${target.dataShape}" — they must match`);
  const stored = {
    id,
    purpose: entry.purpose,
    when: entry.when,
    how: entry.how,
    shadow: entry.shadow,
    dataShape: entry.dataShape,
    settings: entry.settings ? clone(entry.settings) : clone(target.settings ?? {}),
    delegate,
  };
  // full registry-entry contract (docs fields, shape, settings schema)
  // checked against the hydrated form.
  validateComponentEntry(id, { ...stored, render: target.render }, `overlay.${id}`);
  return stored;
}

/** normalize overlay input (map id->entry, array of entries, or
 * null/undefined) to the stored array form for a tenant. */
export function normalizeOverlay(overlay, username, registryMap = globalRegistry) {
  if (overlay === undefined || overlay === null) return [];
  const entries = Array.isArray(overlay) ? overlay : Object.values(overlay);
  const seen = new Set();
  return entries.map((entry) => {
    const stored = validateOverlayEntry(entry, username, registryMap);
    if (seen.has(stored.id)) fail(`duplicate overlay component "${stored.id}"`);
    seen.add(stored.id);
    return stored;
  });
}

/** stored overlay array -> in-memory component map with render
 * functions attached from each entry's delegate. entries that no
 * longer validate (e.g. delegate removed from the registry) fail
 * loud here rather than rendering a hole. */
export function hydrateOverlay(stored, username, registryMap = globalRegistry) {
  const map = {};
  for (const entry of normalizeOverlay(stored, username, registryMap)) {
    const target = registryMap[entry.delegate];
    map[entry.id] = { ...entry, render: (data, settings) => target.render(data, settings) };
  }
  return map;
}

/** merged registry for one instance: global + its overlay. */
export function registryForInstance(instance, registryMap = globalRegistry) {
  return { ...registryMap, ...hydrateOverlay(instance?.overlay || [], instance?.username, registryMap) };
}
