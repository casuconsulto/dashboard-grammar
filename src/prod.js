// dashboard grammar: canonical (prod) tenant provisioning for oz.
// javascript/bun only.
//
// the parity doc + overlay come from demo/seed.js (same doc the parity
// tests prove); prod differs in exactly three declared ways:
// 1. check-ins axes carry the real battery taxonomy (glyph + label +
//    polarity per axis; tenant taxonomy is settings data, not code).
// 2. crossword unit is added so nothing the canonical dashboard
//    shows regresses in the flip. affect is tacitus-internal state
//    (oz 2026-12-29: "thats a thing about you") — producer may carry
//    the authed field, oz's dash never renders it.
// 3. visual parity: shell.theme "hub" (the site language — halftone,
//    hard shadows, gohu, pet, catalogue selector) and the dashboard
//    title oz's page carries. style is part of the grammar contract;
//    templates/demo stay default, Joe does not inherit this.
// 4. provider instance state + auth bridge config are installed:
//    dashboard-feed public/authed ready via server-env credential refs
//    (refs only, never values), auth bridge to the existing dashboard
//    api so oz's current passcode keeps working (no lockout).
// no synthetic task rows, no demo tenant, public view on.

import { ozOverlay, ozParityDoc } from "../demo/seed.js";
import { addUnit, setSettings, validateGrammarDoc } from "./grammar.js";
import { globalRegistry } from "./registry.js";
import { provisionInstance } from "./store.js";

export const OZ_AXES = [
  { key: "cravings", color: "#41ff70", label: "craving", glyph: "💉", polarity: "neg" },
  { key: "anxiety", color: "#ffb000", label: "anxiety", glyph: "😬", polarity: "neg" },
  { key: "depression", color: "#ff2e88", label: "depression", glyph: "😔", polarity: "neg" },
  { key: "discontent", color: "#00e5ff", label: "discontent", glyph: "⏭️", polarity: "neg" },
  { key: "satisfaction", color: "#a4e8b0", label: "satisfaction", glyph: "😌", polarity: "pos" },
  { key: "comfort", color: "#ffd08a", label: "comfort", glyph: "🫠", polarity: "pos" },
  { key: "inspiration", color: "#ffa4c8", label: "inspiration", glyph: "✨", polarity: "pos" },
  { key: "contentment", color: "#93e2f0", label: "contentment", glyph: "▶️", polarity: "pos" },
];

export function ozProdDoc() {
  let doc = ozParityDoc();
  doc.title = "oz's muse dash";
  doc.shell = { ...(doc.shell || {}), theme: "hub" };
  for (const pane of doc.panes || [])
    for (const unit of pane.units || [])
      if (unit.id === "checkins") unit.title = "the battery";
  doc = setSettings(doc, "checkins", { axes: OZ_AXES, max: 10, limit: 60, recent: 5 });
  doc = setSettings(doc, "streak-hero", { label: "days sober" });
  doc = addUnit(doc, "today", {
    id: "crossword", component: "crossword", title: "a small pause",
    binding: "crossword:today", settings: {},
  });
  return validateGrammarDoc(doc, { registry: globalRegistry, overlay: ozOverlay });
}

export function ozProviderState() {
  const feed = (scope) => ({
    state: "ready",
    credentialRef: { kind: "server-env", ref: "DASHBOARD_PRODUCER_TOKEN" },
    config: {
      feedUrl: "http://127.0.0.1:8145/api/dashboard/producer-feed",
      hostHeader: "dashboard.casuconsulto.click",
    },
    consentScope: scope,
    health: { ok: true, reason: "provisioned; first fetch pending" },
    cacheWatermark: null,
  });
  return {
    "dashboard-feed-public": feed("public"),
    "dashboard-feed-authed": feed("authed"),
  };
}

export function ozAuthBridge() {
  return {
    enabled: true,
    // existing dashboard api auth, loopback via host-router; the passcode
    // is verified server-side there, never stored here.
    url: "http://127.0.0.1:8145/api/dashboard/auth",
    hostHeader: "dashboard.casuconsulto.click",
  };
}

/** provision the oz tenant into a fresh store. passcode is the local
 * bootstrap verifier (generated, held out of band); oz's existing
 * passcode also works through the auth bridge. */
export async function provisionOz(store, { passcode, publicView } = {}) {
  if (!passcode) throw new Error("bootstrap passcode is required");
  const { instance } = await provisionInstance(store, {
    username: "oz",
    passcode,
    encrypted: false,
    publicView: Boolean(publicView),
    grammarDoc: ozProdDoc(),
    overlay: ozOverlay,
  });
  instance.providers = ozProviderState();
  instance.authBridge = ozAuthBridge();
  store.save();
  return instance;
}

export async function provisionOzProd(store, { passcode } = {}) {
  return provisionOz(store, { passcode, publicView: true });
}

/** preview-host oz tenant for parity signoff against live data
 * (2026-12-29): same doc/providers/auth bridge as canonical, public
 * view OFF — live data on preview is login-only. */
export async function provisionOzPreview(store, { passcode } = {}) {
  return provisionOz(store, { passcode, publicView: false });
}

/** apply the prod visual style to an already-provisioned oz tenant
 * (provisioning no-ops on an existing store, so the live doc needs
 * this explicit, idempotent update). sets shell.theme "hub" and the
 * page title, validates the whole doc, audits, saves. returns what
 * changed; running it twice changes nothing the second time.
 * rollback: set shell.theme back to "default" (builder theme
 * editor or PUT /api/theme) — content is untouched either way. */
export function applyOzProdStyle(store) {
  const instance = store.getByUsername("oz");
  if (!instance) throw new Error("oz tenant is not provisioned in this store");
  const doc = structuredClone(instance.grammarDoc);
  const before = { theme: doc.shell?.theme ?? null, title: doc.title };
  doc.title = "oz's muse dash";
  doc.shell = { ...(doc.shell || {}), theme: "hub" };
  let renamed = false;
  let removedAffect = false;
  for (const pane of doc.panes || []) {
    const beforeUnits = (pane.units || []).length;
    pane.units = (pane.units || []).filter((unit) => unit.id !== "affect");
    if (pane.units.length !== beforeUnits) removedAffect = true;
    for (const unit of pane.units || []) {
      if (unit.id === "repos" && unit.settings?.layout !== "repo") {
        unit.settings = { ...(unit.settings || {}), layout: "repo" }; renamed = true;
      }
      if (unit.id === "checkins" && unit.title !== "the battery") {
        unit.title = "the battery"; renamed = true;
      }
    }
  }
  let addedDailies = false;
  const allUnits = (doc.panes || []).flatMap((p) => p.units || []);
  if (!allUnits.some((u) => u.id === "dailies")) {
    const pane = (doc.panes || [])[0];
    if (pane) {
      pane.units = pane.units || [];
      pane.units.push({ id: "dailies", component: "digest-list", title: "dailies",
        binding: "blog:dailies", settings: { groupBySource: false, limit: 7 } });
      addedDailies = true;
    }
  }
  validateGrammarDoc(doc, { registry: globalRegistry, overlay: ozOverlay });
  const changed = before.theme !== "hub" || before.title !== doc.title || renamed || removedAffect || addedDailies;
  if (changed) {
    instance.grammarDoc = doc;
    instance.audit = instance.audit || [];
    instance.audit.push({
      id: `aud_style_${Date.now().toString(36)}`,
      ts: new Date().toISOString(),
      actor: "system",
      action: "theme.apply_prod_style",
      detail: { from: before, to: { theme: "hub", title: doc.title } },
    });
    store.save();
  }
  return { changed, before, after: { theme: "hub", title: doc.title } };
}
