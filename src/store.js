// dashboard grammar v1, slice c: the store.
//
// one host, many instances (tenants). an instance is bound to one username.
// manual provisioning only: provisionInstance() is called by an admin seed
// function / cli arg, never by a signup route (there is none).
//
// what the store holds for an encrypted instance:
// - passcode verifier (pbkdf2, own salt)
// - wrapped instance-key blobs (passcode copy, optional agent copy)
// - task rows: plaintext metadata + one aes-gcm content blob
// - token hashes (never token values), audit entries, grammar doc
// what it never holds: the instance key, task content plaintext, token values.
// an unencrypted instance (oz's config) uses the same code path with
// encrypted:false and content stored as plaintext fields.

import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  generateInstanceKeyRaw,
  makePasscodeVerifier,
  wrapInstanceKeyForPasscode,
  wrapInstanceKeyForAgent,
  generateAgentKeyPair,
  randomId,
} from "./crypto.js";

export class Store {
  constructor({ path = null } = {}) {
    this.path = path;
    this.data = { version: 1, instances: {} };
    if (path && existsSync(path)) {
      const parsed = JSON.parse(readFileSync(path, "utf8"));
      if (parsed && typeof parsed === "object" && parsed.instances) this.data = parsed;
    }
  }

  save() {
    if (!this.path) return;
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(this.data, null, 2));
  }

  // exact bytes the host holds; tests inspect this for plaintext/key leaks.
  serialize() {
    return JSON.stringify(this.data);
  }

  listInstances() {
    return Object.values(this.data.instances);
  }

  getInstance(instanceId) {
    return this.data.instances[instanceId] || null;
  }

  getByUsername(username) {
    const wanted = String(username || "").trim().toLowerCase();
    return this.listInstances().find((i) => i.username.toLowerCase() === wanted) || null;
  }

  putInstance(instance) {
    this.data.instances[instance.id] = instance;
    this.save();
    return instance;
  }

  findTokenByHash(hash) {
    for (const instance of this.listInstances()) {
      const token = (instance.tokens || []).find((t) => t.hash === hash && !t.revokedAt);
      if (token) return { instance, token };
    }
    return null;
  }
}

// admin-only provisioning. returns the instance plus shown-once material
// (agent private key jwk when generated here, raw instance key for tests /
// provisioning ceremony only — callers must not persist it).
export async function provisionInstance(store, {
  username,
  passcode,
  encrypted = true,
  publicView = false,
  agentPublicKeyJwk = null,
  generateAgentKey = false,
  grammarDoc = null,
} = {}) {
  if (!username || !passcode) throw new Error("username and passcode are required");
  if (store.getByUsername(username)) throw new Error(`username already provisioned: ${username}`);

  const instance = {
    id: randomId("inst_"),
    username: String(username).trim(),
    encrypted: Boolean(encrypted),
    publicView: Boolean(publicView), // per-instance opt-in, default off
    passcodeVerifier: await makePasscodeVerifier(passcode),
    wrappedKeys: { passphrase: null, agent: null },
    grammarDoc: grammarDoc || {
      version: 1,
      name: "dashboard",
      title: "dashboard",
      shell: { banner: true, search: true },
      panes: [{ id: "main", label: "main", units: [] }],
    },
    tasks: [],
    tokens: [],
    audit: [],
    createdAt: new Date().toISOString(),
  };

  let instanceKeyRaw = null;
  let agentPrivateKeyJwk = null;
  if (instance.encrypted) {
    instanceKeyRaw = generateInstanceKeyRaw();
    instance.wrappedKeys.passphrase = await wrapInstanceKeyForPasscode(instanceKeyRaw, passcode);
    let publicKeyJwk = agentPublicKeyJwk;
    if (!publicKeyJwk && generateAgentKey) {
      const pair = await generateAgentKeyPair();
      publicKeyJwk = pair.publicKeyJwk;
      agentPrivateKeyJwk = pair.privateKeyJwk;
    }
    if (publicKeyJwk) {
      instance.wrappedKeys.agent = await wrapInstanceKeyForAgent(instanceKeyRaw, publicKeyJwk);
    }
  }

  store.putInstance(instance);
  return { instance, instanceKeyRaw, agentPrivateKeyJwk };
}

export function audit(instance, actor, action, detail = {}) {
  const entry = {
    id: randomId("aud_"),
    ts: new Date().toISOString(),
    actor, // "session" | "token:task" | "token:wiring" | "public" | "system"
    action,
    // metadata only by contract: never put task content in here.
    detail,
  };
  instance.audit.push(entry);
  return entry;
}
