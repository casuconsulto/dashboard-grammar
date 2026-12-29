// dashboard grammar: demo-tenant trial readiness (host-side cli only).
//
// the Patch trial gate (specs/dashboard-mcp-usability.md): the demo tenant
// is reset to a blank doc, synthetic data only, public view off, and trial
// wiring+task tokens are minted for the run. demo is a host tenant, so the
// host mints demo-only trial tokens; a real tenant's tokens remain
// tenant-granted only, no exception — this module refuses every username
// except "demo".
//
// run with the server unit stopped (the store file is rewritten):
//   STORE_PATH=data/store.json bun src/server.js demo-trial [--ttl-days 3]
//   STORE_PATH=data/store.json bun src/server.js demo-trial --reset-only
// token values print once, for the operator to relay out of band; only
// hashes are stored. trial tokens expire and prior trial tokens are
// revoked on reset.

import { audit, ensureRevisions, resolveTokenExpiry } from "./store.js";
import { sha256Hex, randomToken, randomId } from "./crypto.js";

export const TRIAL_LABEL_PREFIX = "trial-";

export function blankTrialDoc() {
  return {
    version: 1,
    name: "dashboard",
    title: "dashboard",
    shell: { banner: true, search: true, theme: "default" },
    panes: [{ id: "main", label: "main", units: [] }],
  };
}

// reset the demo tenant to trial starting state. synthetic only: tasks are
// cleared (the trial creates its own), provider state cleared so a
// non-ready provider is honestly non-ready, public view off.
export function resetDemoTrial(store, { username = "demo" } = {}) {
  if (username !== "demo") {
    throw new Error(`demo-trial refuses username "${username}": trial reset/mint is demo-tenant only; real tenants grant their own tokens`);
  }
  const instance = store.getByUsername("demo");
  if (!instance) {
    throw new Error("no demo tenant in this store; seed it first (seed-demo) with the unit stopped");
  }
  if (!instance.encrypted) {
    throw new Error("demo tenant is unencrypted; the trial proves the encryption boundary, so reseed demo as encrypted before resetting");
  }
  const now = new Date().toISOString();
  let revoked = 0;
  for (const token of instance.tokens || []) {
    if (!token.revokedAt && String(token.label || "").startsWith(TRIAL_LABEL_PREFIX)) {
      token.revokedAt = now;
      revoked += 1;
    }
  }
  instance.grammarDoc = blankTrialDoc();
  instance.overlay = [];
  instance.savedTemplates = [];
  instance.tasks = [];
  instance.providers = {};
  instance.supportProposals = [];
  instance.publicView = false;
  instance.revisions = null;
  ensureRevisions(instance, "system");
  audit(instance, "system", "demo.trial.reset", {
    publicView: false, revokedTrialTokens: revoked,
    revision: instance.revisions.current, hash: instance.revisions.hash,
  });
  store.save();
  return {
    instanceId: instance.id, username: instance.username,
    encrypted: instance.encrypted, publicView: instance.publicView,
    revision: instance.revisions.current, hash: instance.revisions.hash,
    revokedTrialTokens: revoked,
  };
}

// mint expiring trial wiring+task tokens for the demo tenant. values are
// returned once to the operator; hash-only at rest.
export async function mintDemoTrialTokens(store, { ttlDays = 3 } = {}) {
  const instance = store.getByUsername("demo");
  if (!instance) throw new Error("no demo tenant in this store; seed + reset first");
  const expiresAt = resolveTokenExpiry({ ttlDays });
  const minted = {};
  for (const cls of ["wiring", "task"]) {
    const value = randomToken();
    const token = {
      id: randomId("tok_"),
      class: cls,
      label: `${TRIAL_LABEL_PREFIX}${cls}`,
      hash: await sha256Hex(value),
      createdAt: new Date().toISOString(),
      expiresAt,
      revokedAt: null,
    };
    instance.tokens.push(token);
    audit(instance, "system", "demo.trial.token.mint", {
      tokenId: token.id, class: cls, label: token.label, expiresAt,
    });
    minted[cls] = { tokenId: token.id, class: cls, label: token.label, expiresAt, token: value };
  }
  store.save();
  return minted;
}
