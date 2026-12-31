// dashboard grammar auth tests: token expiry + removed doors.
// identity is the IdP (synthetic, tests/oidc-helper.js); the
// former passcode is only the encrypted-content unlock secret.
// per-host passkey ceremony tests retired with the cutover —
// passkeys live at the IdP now (deploy-budget auth module tests).
import { describe, test, expect, beforeAll } from "bun:test";
import { Store, provisionInstance } from "../src/store.js";
import { createApp } from "../src/server.js";
import { sha256Hex } from "../src/crypto.js";
import { makeSyntheticIdp, loginAs, TEST_CLIENT } from "./oidc-helper.js";

const ORIGIN = "http://localhost";
const csrfByCookie = new Map();
let store, app, alice, bob, idp;

function req(path, { method = "GET", body, cookie, token } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (cookie && csrfByCookie.has(cookie)) headers["x-csrf-token"] = csrfByCookie.get(cookie);
  if (token) headers.authorization = `Bearer ${token}`;
  return app.fetch(new Request(`${ORIGIN}${path}`, {
    method, headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }));
}

async function login(username, passcode) {
  idp.register(username, idp.memberScopes(store, username), ["member"]);
  const { cookie, csrf } = await loginAs(app, idp, username,
    { unlockSecret: passcode });
  csrfByCookie.set(cookie, csrf);
  return cookie;
}

beforeAll(async () => {
  store = new Store();
  alice = (await provisionInstance(store, {
    username: "alice", passcode: "alice-passcode-1", encrypted: true,
  })).instance;
  bob = (await provisionInstance(store, {
    username: "bob", passcode: "bob-passcode-1", encrypted: false,
  })).instance;
  idp = await makeSyntheticIdp();
  app = await createApp({ store, fetchImpl: idp.fetchImpl,
    oidc: { ...TEST_CLIENT } });
});

describe("removed doors", () => {
  test("passkey ceremony + passcode login are 410", async () => {
    for (const path of ["/api/passkey/options", "/api/passkey/enroll",
                        "/api/passkey/verify", "/api/passkeys"]) {
      expect((await req(path, { method: "POST", body: {} })).status).toBe(410);
    }
    expect((await req("/login", { method: "POST",
      body: { username: "alice", passcode: "alice-passcode-1" } })).status)
      .toBe(410);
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
