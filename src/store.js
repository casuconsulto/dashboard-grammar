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

import {
  existsSync, readFileSync, writeFileSync, mkdirSync, renameSync,
  openSync, fsyncSync, closeSync, copyFileSync, readdirSync, unlinkSync,
  statSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  generateInstanceKeyRaw,
  makePasscodeVerifier,
  wrapInstanceKeyForPasscode,
  wrapInstanceKeyForAgent,
  generateAgentKeyPair,
  randomId,
} from "./crypto.js";
import { normalizeOverlay } from "./overlay.js";

export class Store {
  // backup rotation: a throttled copy beside the store before overwrite,
  // keep newest `backupKeep`. restore = stop unit, copy a backup over
  // store.json, start unit (documented in README + docs/support.md).
  constructor({ path = null, backupKeep = 5, backupThrottleMs = 5 * 60 * 1000 } = {}) {
    this.path = path;
    this.backupKeep = backupKeep;
    this.backupThrottleMs = backupThrottleMs;
    this.lastBackupAt = 0;
    this.data = { version: 1, instances: {} };
    if (path && existsSync(path)) {
      const parsed = JSON.parse(readFileSync(path, "utf8"));
      if (parsed && typeof parsed === "object" && parsed.instances) this.data = parsed;
    }
  }

  backupDir() {
    return join(dirname(this.path), "backups");
  }

  rotateBackup(now = Date.now()) {
    if (!this.path || !existsSync(this.path)) return null;
    if (now - this.lastBackupAt < this.backupThrottleMs) return null;
    const dir = this.backupDir();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const stamp = new Date(now).toISOString().replaceAll(":", "-");
    const dest = join(dir, `${basename(this.path)}.${stamp}.bak`);
    copyFileSync(this.path, dest);
    this.lastBackupAt = now;
    const prefix = basename(this.path) + ".";
    const backups = readdirSync(dir)
      .filter((f) => f.startsWith(prefix) && f.endsWith(".bak"))
      .sort();
    for (const old of backups.slice(0, Math.max(0, backups.length - this.backupKeep))) {
      try { unlinkSync(join(dir, old)); } catch { /* already gone */ }
    }
    return dest;
  }

  // atomic write: tmp file in the same directory, fsync, rename, fsync dir.
  // a crash mid-save leaves either the old store or the new one, never a
  // torn file. mode 600: the store holds verifiers + token hashes.
  save() {
    if (!this.path) return;
    mkdirSync(dirname(this.path), { recursive: true });
    this.rotateBackup();
    const tmp = `${this.path}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    const fd = openSync(tmp, "r");
    try { fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(tmp, this.path);
    try {
      const dfd = openSync(dirname(this.path), "r");
      try { fsyncSync(dfd); } finally { closeSync(dfd); }
    } catch { /* directory fsync unsupported on some filesystems */ }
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

  // passkey credentials live on the tenant instance they were enrolled
  // under; lookup by credential id finds the owning tenant (or nobody).
  findCredentialById(credentialId) {
    for (const instance of this.listInstances()) {
      const credential = (instance.passkeys || []).find((c) => c.id === credentialId);
      if (credential) return { instance, credential };
    }
    return null;
  }
}

// ---------- token expiry ----------
// every newly minted task/wiring token carries expiresAt. the tenant picks
// the lifetime (expiresAt iso, or ttlDays / ttlSeconds) inside hard bounds;
// no choice means the default. legacy tokens minted before expiry existed
// have no expiresAt and keep working until revoked — new mints always set
// one, so the legacy set only shrinks.

export const TOKEN_DEFAULT_TTL_DAYS = 90;
export const TOKEN_MAX_TTL_DAYS = 365;

export function isTokenExpired(token, now = Date.now()) {
  return Boolean(token?.expiresAt) && Date.parse(token.expiresAt) <= now;
}

// resolves mint/rotate input to an expiresAt iso string, or throws with a
// tenant-readable reason. bounds: future, at most TOKEN_MAX_TTL_DAYS out.
export function resolveTokenExpiry(input = {}, now = Date.now()) {
  let expiresMs = null;
  if (input.expiresAt !== undefined && input.expiresAt !== null && input.expiresAt !== "") {
    expiresMs = Date.parse(input.expiresAt);
    if (!Number.isFinite(expiresMs)) throw new Error("expiresAt must be an iso date/time");
  } else if (input.ttlDays !== undefined && input.ttlDays !== null && input.ttlDays !== "") {
    const days = Number(input.ttlDays);
    if (!Number.isFinite(days) || days <= 0) throw new Error("ttlDays must be a positive number");
    expiresMs = now + days * 24 * 60 * 60 * 1000;
  } else if (input.ttlSeconds !== undefined && input.ttlSeconds !== null && input.ttlSeconds !== "") {
    const seconds = Number(input.ttlSeconds);
    if (!Number.isFinite(seconds) || seconds <= 0) throw new Error("ttlSeconds must be a positive number");
    expiresMs = now + seconds * 1000;
  } else {
    expiresMs = now + TOKEN_DEFAULT_TTL_DAYS * 24 * 60 * 60 * 1000;
  }
  if (expiresMs <= now) throw new Error("token expiry must be in the future");
  if (expiresMs > now + TOKEN_MAX_TTL_DAYS * 24 * 60 * 60 * 1000) {
    throw new Error(`token expiry is at most ${TOKEN_MAX_TTL_DAYS} days out`);
  }
  return new Date(expiresMs).toISOString();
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
  overlay = null,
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
    // per-instance overlay components, declarative stored form
    // (src/overlay.js); render functions hydrate from delegates.
    overlay: normalizeOverlay(overlay, username),
    tasks: [],
    tokens: [],
    passkeys: [], // enrolled webauthn credentials, public material only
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
