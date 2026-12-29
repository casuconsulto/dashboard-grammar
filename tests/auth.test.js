// dashboard grammar v1, slice b tests: passkeys + token expiry.
// run: bun test tests/auth.test.js
// a synthetic authenticator (es256 + rs256, attestation none) drives the
// real ceremony endpoints. this proves the verification math and binding
// rules; oz enrolling on his phone remains the owed device check.

import { describe, test, expect, beforeAll } from "bun:test";
import { Store, provisionInstance } from "../src/store.js";
import { createApp } from "../src/server.js";
import { b64urlEncode, b64urlDecode, sha256Bytes } from "../src/passkey.js";
import { sha256Hex, randomBytes } from "../src/crypto.js";

const ORIGIN = "http://localhost";
const RP_ID = "localhost";

// ---------- minimal cbor encoder (test authenticator only) ----------
function cborHead(major, arg) {
  if (arg < 24) return [major << 5 | arg];
  if (arg < 256) return [major << 5 | 24, arg];
  return [major << 5 | 25, arg >> 8, arg & 0xff];
}
function cbor(value) {
  if (typeof value === "number") {
    return value >= 0 ? cborHead(0, value) : cborHead(1, -1 - value);
  }
  if (typeof value === "string") {
    const bytes = [...new TextEncoder().encode(value)];
    return [...cborHead(3, bytes.length), ...bytes];
  }
  if (value instanceof Uint8Array) return [...cborHead(2, value.length), ...value];
  if (value instanceof Map) {
    const out = cborHead(5, value.size);
    for (const [k, v] of value) out.push(...cbor(k), ...cbor(v));
    return out;
  }
  throw new Error("cbor encode: unsupported " + typeof value);
}

// ---------- synthetic authenticator ----------
class SyntheticAuthenticator {
  constructor(alg) {
    this.alg = alg; // -7 es256 | -257 rs256
    this.credentialId = randomBytes(32);
    this.signCount = 0;
  }
  async init() {
    if (this.alg === -7) {
      this.pair = await crypto.subtle.generateKey(
        { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"],
      );
      const jwk = await crypto.subtle.exportKey("jwk", this.pair.publicKey);
      this.coseKey = new Map([
        [1, 2], [3, -7], [-1, 1],
        [-2, b64urlDecode(jwk.x)], [-3, b64urlDecode(jwk.y)],
      ]);
    } else {
      this.pair = await crypto.subtle.generateKey(
        {
          name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256",
        },
        true, ["sign", "verify"],
      );
      const jwk = await crypto.subtle.exportKey("jwk", this.pair.publicKey);
      this.coseKey = new Map([
        [1, 3], [3, -257], [-1, b64urlDecode(jwk.n)], [-2, b64urlDecode(jwk.e)],
      ]);
    }
    return this;
  }
  clientData(type, challenge, origin) {
    return new TextEncoder().encode(JSON.stringify({
      type, challenge, origin, crossOrigin: false,
    }));
  }
  async authData({ rpId = RP_ID, flags = 0x01 | 0x04, attested = false } = {}) {
    const rpIdHash = await sha256Bytes(rpId);
    const head = new Uint8Array(37);
    head.set(rpIdHash, 0);
    head[32] = attested ? flags | 0x40 : flags;
    new DataView(head.buffer).setUint32(33, this.signCount);
    if (!attested) return head;
    const credIdLen = new Uint8Array(2);
    new DataView(credIdLen.buffer).setUint16(0, this.credentialId.length);
    const parts = [head, new Uint8Array(16), credIdLen, this.credentialId,
      new Uint8Array(cbor(this.coseKey))];
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let pos = 0;
    for (const part of parts) { out.set(part, pos); pos += part.length; }
    return out;
  }
  async create(challenge, { origin = ORIGIN, rpId = RP_ID, flags } = {}) {
    const authData = await this.authData({ rpId, flags, attested: true });
    const attestationObject = new Uint8Array(cbor(new Map([
      ["fmt", "none"], ["attStmt", new Map()], ["authData", authData],
    ])));
    return {
      id: b64urlEncode(this.credentialId),
      rawId: b64urlEncode(this.credentialId),
      type: "public-key",
      response: {
        clientDataJSON: b64urlEncode(this.clientData("webauthn.create", challenge, origin)),
        attestationObject: b64urlEncode(attestationObject),
        transports: ["internal", "hybrid"],
      },
    };
  }
  async get(challenge, { origin = ORIGIN, rpId = RP_ID, flags, userHandle = null, tamper = false } = {}) {
    this.signCount += 1;
    const authData = await this.authData({ rpId, flags });
    const clientDataJSON = this.clientData("webauthn.get", challenge, origin);
    const signed = new Uint8Array(authData.length + 32);
    signed.set(authData, 0);
    signed.set(await sha256Bytes(clientDataJSON), authData.length);
    let signature;
    if (this.alg === -7) {
      const raw = new Uint8Array(await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" }, this.pair.privateKey, signed,
      ));
      signature = rawToDer(raw);
    } else {
      signature = new Uint8Array(await crypto.subtle.sign(
        { name: "RSASSA-PKCS1-v1_5" }, this.pair.privateKey, signed,
      ));
    }
    if (tamper) signature[signature.length - 1] ^= 0xff;
    return {
      id: b64urlEncode(this.credentialId),
      rawId: b64urlEncode(this.credentialId),
      type: "public-key",
      response: {
        clientDataJSON: b64urlEncode(clientDataJSON),
        authenticatorData: b64urlEncode(authData),
        signature: b64urlEncode(signature),
        userHandle: userHandle ? b64urlEncode(new TextEncoder().encode(userHandle)) : null,
      },
    };
  }
}

function rawToDer(raw) {
  const int = (bytes) => {
    let value = [...bytes];
    while (value.length > 1 && value[0] === 0) value = value.slice(1);
    if (value[0] & 0x80) value = [0, ...value];
    return [0x02, value.length, ...value];
  };
  const body = [...int(raw.slice(0, 32)), ...int(raw.slice(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}

// ---------- app fixture ----------
let store;
let app;
let alice;
let bob;
let aliceAuth; // es256, enrolled for alice
let bobAuth; // rs256, enrolled for bob

function req(path, { method = "GET", body, cookie, token } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (token) headers.authorization = `Bearer ${token}`;
  return app.fetch(new Request(`${ORIGIN}${path}`, {
    method, headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }));
}

async function login(username, passcode) {
  const res = await req("/login", { method: "POST", body: { username, passcode } });
  expect(res.status).toBe(200);
  return (res.headers.get("set-cookie") || "").split(";")[0];
}

async function enroll(cookie, authenticator, opts) {
  const options = await (await req("/api/passkey/enroll/options", {
    method: "POST", cookie, body: {},
  })).json();
  const credential = await authenticator.create(options.challenge, opts);
  return req("/api/passkey/enroll", { method: "POST", cookie, body: { credential } });
}

async function passkeyLogin(authenticator, { username, ...opts } = {}) {
  const options = await (await req("/api/passkey/options", {
    method: "POST", body: { username },
  })).json();
  const credential = await authenticator.get(options.challenge, opts);
  const res = await req("/api/passkey/verify", {
    method: "POST", body: { username, credential },
  });
  return { res, options, credential };
}

beforeAll(async () => {
  store = new Store();
  alice = (await provisionInstance(store, {
    username: "alice", passcode: "alice-passcode-1", encrypted: true,
  })).instance;
  bob = (await provisionInstance(store, {
    username: "bob", passcode: "bob-passcode-1", encrypted: false,
  })).instance;
  app = await createApp({ store });
  aliceAuth = await new SyntheticAuthenticator(-7).init();
  bobAuth = await new SyntheticAuthenticator(-257).init();
});

describe("passkey enroll + verify (synthetic authenticator)", () => {
  test("enrollment is session-only: anonymous 401, token 403", async () => {
    expect((await req("/api/passkey/enroll/options", { method: "POST", body: {} })).status).toBe(401);
    expect((await req("/api/passkey/enroll", { method: "POST", body: {} })).status).toBe(401);
    const cookie = await login("alice", "alice-passcode-1");
    const { token } = await (await req("/api/tokens", {
      method: "POST", cookie, body: { class: "wiring", label: "no-enroll" },
    })).json();
    expect((await req("/api/passkey/enroll/options", { method: "POST", token, body: {} })).status).toBe(403);
  });

  test("options follow conventions: per-host rp, residentKey required, uv required, internal+hybrid", async () => {
    const cookie = await login("alice", "alice-passcode-1");
    const options = await (await req("/api/passkey/enroll/options", {
      method: "POST", cookie, body: {},
    })).json();
    expect(options.rp.id).toBe("localhost");
    expect(options.authenticatorSelection.residentKey).toBe("required");
    expect(options.authenticatorSelection.userVerification).toBe("required");
    expect(options.attestation).toBe("none");
    expect(options.pubKeyCredParams.map((p) => p.alg)).toEqual([-7, -257]);
  });

  test("es256 enroll then login; session bound to alice, key stays locked", async () => {
    const cookie = await login("alice", "alice-passcode-1");
    await req("/api/tasks", {
      method: "POST", cookie, body: { title: "locked-secret-title", group: "tasks" },
    });
    const enrolled = await enroll(cookie, aliceAuth);
    expect(enrolled.status).toBe(201);
    expect(alice.passkeys).toHaveLength(1);
    expect(alice.passkeys[0].alg).toBe(-7);
    expect(alice.passkeys[0].transports).toEqual(["internal", "hybrid"]);
    // public material only in the store
    expect(store.serialize()).not.toContain("locked-secret-title");

    const loginOptions = await (await req("/api/passkey/options", {
      method: "POST", body: { username: "alice" },
    })).json();
    expect(loginOptions.allowCredentials).toHaveLength(1);
    expect(loginOptions.allowCredentials[0].transports).toEqual(["internal", "hybrid"]);
    expect(loginOptions.userVerification).toBe("required");

    const { res } = await passkeyLogin(aliceAuth, { username: "alice", userHandle: alice.id });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.instanceId).toBe(alice.id);
    expect(body.keyLocked).toBe(true); // no prf yet: passcode unlocks content
    const passkeyCookie = (res.headers.get("set-cookie") || "").split(";")[0];
    const me = await (await req("/api/me", { cookie: passkeyCookie })).json();
    expect(me.instanceId).toBe(alice.id);
    const { tasks } = await (await req("/api/tasks", { cookie: passkeyCookie })).json();
    expect(JSON.stringify(tasks)).not.toContain("locked-secret-title");
    expect(tasks.some((t) => t.contentCipher)).toBe(true);

    const actions = alice.audit.map((a) => a.action);
    expect(actions).toContain("passkey.enroll");
    expect(actions).toContain("login.passkey.success");
  });

  test("discoverable login (no username) resolves the tenant from the credential", async () => {
    const { res } = await passkeyLogin(aliceAuth, { userHandle: alice.id });
    expect(res.status).toBe(200);
    expect((await res.json()).username).toBe("alice");
  });

  test("rs256 enroll + login for bob (unencrypted: not key-locked)", async () => {
    const cookie = await login("bob", "bob-passcode-1");
    expect((await enroll(cookie, bobAuth)).status).toBe(201);
    expect(bob.passkeys[0].alg).toBe(-257);
    const { res } = await passkeyLogin(bobAuth, { username: "bob", userHandle: bob.id });
    expect(res.status).toBe(200);
    expect((await res.json()).keyLocked).toBe(false);
  });

  test("bad signature refused", async () => {
    const { res } = await passkeyLogin(aliceAuth, { username: "alice", tamper: true });
    expect(res.status).toBe(401);
    expect(alice.audit.map((a) => a.action)).toContain("login.passkey.failed");
  });

  test("wrong origin refused (enroll and login)", async () => {
    const { res } = await passkeyLogin(aliceAuth, {
      username: "alice", origin: "https://evil.example",
    });
    expect(res.status).toBe(401);
    const cookie = await login("alice", "alice-passcode-1");
    const other = await new SyntheticAuthenticator(-7).init();
    const enrollRes = await enroll(cookie, other, { origin: "https://evil.example" });
    expect(enrollRes.status).toBe(401);
    expect(alice.passkeys).toHaveLength(1);
  });

  test("wrong rp id and missing user verification refused", async () => {
    expect((await passkeyLogin(aliceAuth, { username: "alice", rpId: "evil.example" })).res.status).toBe(401);
    expect((await passkeyLogin(aliceAuth, { username: "alice", flags: 0x01 })).res.status).toBe(401);
  });

  test("cross-tenant credential refused: alice's passkey cannot log in as bob", async () => {
    const { res } = await passkeyLogin(aliceAuth, { username: "bob" });
    expect(res.status).toBe(403);
    // and bob cannot enroll alice's credential under his own session
    const bobCookie = await login("bob", "bob-passcode-1");
    const dup = await enroll(bobCookie, aliceAuth);
    expect(dup.status).toBe(409);
    expect(bob.passkeys).toHaveLength(1);
  });

  test("challenge replay refused: same assertion twice, second is dead", async () => {
    const options = await (await req("/api/passkey/options", {
      method: "POST", body: { username: "alice" },
    })).json();
    const credential = await aliceAuth.get(options.challenge, { userHandle: alice.id });
    const first = await req("/api/passkey/verify", {
      method: "POST", body: { username: "alice", credential },
    });
    expect(first.status).toBe(200);
    const replay = await req("/api/passkey/verify", {
      method: "POST", body: { username: "alice", credential },
    });
    expect(replay.status).toBe(401);
  });

  test("enroll challenge is session-bound: alice's challenge under bob's session refused", async () => {
    const aliceCookie = await login("alice", "alice-passcode-1");
    const options = await (await req("/api/passkey/enroll/options", {
      method: "POST", cookie: aliceCookie, body: {},
    })).json();
    const other = await new SyntheticAuthenticator(-7).init();
    const credential = await other.create(options.challenge);
    const bobCookie = await login("bob", "bob-passcode-1");
    const res = await req("/api/passkey/enroll", {
      method: "POST", cookie: bobCookie, body: { credential },
    });
    expect(res.status).toBe(403);
    expect(bob.passkeys).toHaveLength(1);
  });

  test("revoked passkey no longer logs in", async () => {
    const cookie = await login("bob", "bob-passcode-1");
    const { passkeys } = await (await req("/api/passkeys", { cookie })).json();
    expect(passkeys).toHaveLength(1);
    expect(JSON.stringify(passkeys)).not.toContain("publicKeyJwk");
    const res = await req(`/api/passkeys/${encodeURIComponent(passkeys[0].id)}`, {
      method: "DELETE", cookie,
    });
    expect(res.status).toBe(200);
    expect((await passkeyLogin(bobAuth, { username: "bob" })).res.status).toBe(401);
    expect(bob.audit.map((a) => a.action)).toContain("passkey.revoke");
  });
});

describe("token expiry", () => {
  async function mint(cookie, body) {
    const res = await req("/api/tokens", { method: "POST", cookie, body });
    return { res, body: await res.json() };
  }

  test("default expiry is bounded (~90 days) and listed", async () => {
    const cookie = await login("alice", "alice-passcode-1");
    const { res, body } = await mint(cookie, { class: "task", label: "default-ttl" });
    expect(res.status).toBe(201);
    const days = (Date.parse(body.expiresAt) - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(89);
    expect(days).toBeLessThan(91);
    const { tokens } = await (await req("/api/tokens", { cookie })).json();
    const listed = tokens.find((t) => t.id === body.id);
    expect(listed.expiresAt).toBe(body.expiresAt);
    expect(listed.expired).toBe(false);
    const mintAudit = alice.audit.filter((a) => a.action === "token.mint").at(-1);
    expect(mintAudit.detail.expiresAt).toBe(body.expiresAt);
  });

  test("tenant-chosen expiry honored; past and over-max refused", async () => {
    const cookie = await login("alice", "alice-passcode-1");
    const week = await mint(cookie, { class: "wiring", label: "week", ttlDays: 7 });
    expect(week.res.status).toBe(201);
    const days = (Date.parse(week.body.expiresAt) - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.1);

    const explicit = await mint(cookie, {
      class: "task", label: "explicit",
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
    });
    expect(explicit.res.status).toBe(201);

    expect((await mint(cookie, {
      class: "task", expiresAt: new Date(Date.now() - 1000).toISOString(),
    })).res.status).toBe(400);
    expect((await mint(cookie, { class: "task", ttlDays: 366 })).res.status).toBe(400);
    expect((await mint(cookie, { class: "task", ttlDays: -1 })).res.status).toBe(400);
  });

  test("expired token refused on rest and mcp, refusal audited once", async () => {
    const cookie = await login("alice", "alice-passcode-1");
    const { body: minted } = await mint(cookie, { class: "task", label: "short-lived", ttlSeconds: 60 });
    expect((await req("/api/tasks", { token: minted.token })).status).toBe(200);

    // time passes
    const stored = alice.tokens.find((t) => t.id === minted.id);
    stored.expiresAt = new Date(Date.now() - 1000).toISOString();

    const rest = await req("/api/tasks", { token: minted.token });
    expect(rest.status).toBe(401);
    expect((await rest.json()).error).toContain("expired");

    const mcp = await req("/mcp", {
      method: "POST", token: minted.token,
      body: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
    expect(mcp.status).toBe(401);

    const expiredAudits = alice.audit.filter(
      (a) => a.action === "token.expired" && a.detail.tokenId === minted.id,
    );
    expect(expiredAudits).toHaveLength(1);
    expect(expiredAudits[0].actor).toBe("token:task");

    const { tokens } = await (await req("/api/tokens", { cookie })).json();
    expect(tokens.find((t) => t.id === minted.id).expired).toBe(true);
  });

  test("rotate: old value dead, new value works, hash-only, audited", async () => {
    const cookie = await login("alice", "alice-passcode-1");
    const { body: minted } = await mint(cookie, { class: "task", label: "rotate-me", ttlDays: 30 });
    const res = await req(`/api/tokens/${minted.id}/rotate`, {
      method: "POST", cookie, body: {},
    });
    expect(res.status).toBe(201);
    const rotated = await res.json();
    expect(rotated.token).not.toBe(minted.token);
    expect(rotated.class).toBe("task");
    expect(rotated.expiresAt).toBe(minted.expiresAt); // kept while still ahead
    expect((await req("/api/tasks", { token: minted.token })).status).toBe(401);
    expect((await req("/api/tasks", { token: rotated.token })).status).toBe(200);
    expect(store.serialize()).not.toContain(rotated.token);
    expect(store.serialize()).toContain(await sha256Hex(rotated.token));
    expect(alice.audit.map((a) => a.action)).toContain("token.rotate");
    // rotating a revoked token is refused; tokens cannot rotate
    expect((await req(`/api/tokens/${minted.id}/rotate`, {
      method: "POST", cookie, body: {},
    })).status).toBe(409);
    expect((await req(`/api/tokens/${rotated.id}/rotate`, {
      method: "POST", token: rotated.token, body: {},
    })).status).toBe(403);
  });

  test("legacy token without expiresAt still works until revoked", async () => {
    const value = "dg_legacy-token-value-for-test";
    alice.tokens.push({
      id: "tok_legacy", class: "task", label: "legacy",
      hash: await sha256Hex(value),
      createdAt: new Date().toISOString(), revokedAt: null,
    });
    expect((await req("/api/tasks", { token: value })).status).toBe(200);
  });
});
