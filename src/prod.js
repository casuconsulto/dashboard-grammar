// dashboard grammar: canonical (prod) tenant provisioning for oz.
// javascript/bun only.
//
// the parity doc + overlay come from demo/seed.js (same doc the parity
// tests prove); prod differs in exactly three declared ways:
// 1. check-ins axes carry the real battery taxonomy (glyph + label +
//    polarity per axis; tenant taxonomy is settings data, not code).
// 2. affect (authed-only) + crossword units are added so nothing the
//    canonical dashboard shows regresses in the flip.
// 3. provider instance state + auth bridge config are installed:
//    dashboard-feed public/authed ready via server-env credential refs
//    (refs only, never values), auth bridge to the existing dashboard
//    api so oz's current passcode keeps working (no lockout).
// no synthetic task rows, no demo tenant, public view on.

import { ozOverlay, ozParityDoc } from "../demo/seed.js";
import { addUnit, setSettings, validateGrammarDoc } from "./grammar.js";
import { globalRegistry } from "./registry.js";
import { provisionInstance } from "./store.js";

export const OZ_AXES = [
  { key: "cravings", label: "craving", glyph: "💉", polarity: "neg" },
  { key: "anxiety", label: "anxiety", glyph: "😬", polarity: "neg" },
  { key: "depression", label: "depression", glyph: "😔", polarity: "neg" },
  { key: "discontent", label: "discontent", glyph: "⏭️", polarity: "neg" },
  { key: "satisfaction", label: "satisfaction", glyph: "😌", polarity: "pos" },
  { key: "comfort", label: "comfort", glyph: "🫠", polarity: "pos" },
  { key: "inspiration", label: "inspiration", glyph: "✨", polarity: "pos" },
  { key: "contentment", label: "contentment", glyph: "▶️", polarity: "pos" },
];

export function ozProdDoc() {
  let doc = ozParityDoc();
  doc = setSettings(doc, "checkins", { axes: OZ_AXES, max: 10, limit: 60, recent: 5 });
  doc = setSettings(doc, "streak-hero", { label: "days sober" });
  doc = addUnit(doc, "today", {
    id: "affect", component: "record-card", title: "affect (shadow)",
    binding: "affect:readout",
    settings: { fields: ["available", "mode", "stale", "generatedAt",
      "uncertainty", "friction", "staleness", "load", "momentum",
      "agreement", "crossings", "rules", "note", "detail"] },
  });
  doc = addUnit(doc, "today", {
    id: "crossword", component: "record-card", title: "crossword",
    binding: "crossword:today",
    settings: { fields: ["grid", "across", "down"] },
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

/** provision the canonical oz tenant into a fresh store. passcode is the
 * local bootstrap verifier (generated, held out of band); oz's existing
 * passcode also works through the auth bridge. */
export async function provisionOzProd(store, { passcode } = {}) {
  if (!passcode) throw new Error("bootstrap passcode is required");
  const { instance } = await provisionInstance(store, {
    username: "oz",
    passcode,
    encrypted: false,
    publicView: true,
    grammarDoc: ozProdDoc(),
    overlay: ozOverlay,
  });
  instance.providers = ozProviderState();
  instance.authBridge = ozAuthBridge();
  store.save();
  return instance;
}
