// dashboard grammar v1, slice c tests. run: bun test tests/server.test.js
// covers: IdP login + unlock, cross-tenant refused, token class
// filtering (rest + mcp tools/list + tools/call), audit written, host store
// holds no plaintext content and no instance key, public view default off,
// token shown once / hash-only, agent key unwrap, unencrypted same-path.

import { describe, test, expect, beforeAll } from "bun:test";
import { Store, provisionInstance } from "../src/store.js";
import { createApp } from "../src/server.js";
import {
  encryptContent,
  decryptContent,
  unwrapInstanceKeyWithAgentKey,
  b64encode,
  sha256Hex,
} from "../src/crypto.js";
import { seedDemo } from "../demo/seed.js";
import { makeSyntheticIdp, loginAs, TEST_CLIENT } from "./oidc-helper.js";
const csrfByCookie = new Map();
let idp;


const SECRET_TITLE = "unique-secret-title-7f3a";
const SECRET_BODY = "unique-secret-body-9c1e";

let store;
let app;
let alice; // encrypted tenant
let bob; // second encrypted tenant
let aliceKeyRaw;
let aliceAgentPrivateKeyJwk;

function req(path, { method = "GET", body, cookie, token } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (cookie && csrfByCookie.has(cookie)) headers["x-csrf-token"] = csrfByCookie.get(cookie);
  if (token) headers.authorization = `Bearer ${token}`;
  return app.fetch(new Request(`http://localhost${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }));
}

// IdP login (synthetic) + unlock with the former passcode, which
// is now only the encrypted-content unlock secret.
async function login(username, passcode) {
  idp.register(username, idp.memberScopes(store, username), ["member"]);
  const { cookie, csrf, callback } = await loginAs(app, idp, username,
    { unlockSecret: passcode });
  csrfByCookie.set(cookie, csrf);
  return { res: callback, cookie };
}

async function mint(cookie, cls, label = "test") {
  const res = await req("/api/tokens", { method: "POST", cookie, body: { class: cls, label } });
  expect(res.status).toBe(201);
  return res.json();
}

beforeAll(async () => {
  store = new Store();
  const a = await provisionInstance(store, {
    username: "alice",
    passcode: "alice-passcode-1",
    encrypted: true,
    generateAgentKey: true,
  });
  alice = a.instance;
  aliceKeyRaw = a.instanceKeyRaw;
  aliceAgentPrivateKeyJwk = a.agentPrivateKeyJwk;
  const b = await provisionInstance(store, {
    username: "bob",
    passcode: "bob-passcode-1",
    encrypted: true,
  });
  bob = b.instance;
  idp = await makeSyntheticIdp();
  app = await createApp({ store, fetchImpl: idp.fetchImpl, oidc: { ...TEST_CLIENT } });
});

describe("login", () => {
  test("passcode login door is gone (410), /login redirects to IdP", async () => {
    const post = await req("/login", { method: "POST",
      body: { username: "alice", passcode: "alice-passcode-1" } });
    expect(post.status).toBe(410);
    const res = await req("/login");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain("/authorize?");
    expect(res.headers.get("location")).toContain("code_challenge_method=S256");
  });

  test("wrong unlock secret is 401 after IdP login", async () => {
    idp.register("alice", idp.memberScopes(store, "alice"), ["member"]);
    const { cookie, csrf } = await loginAs(app, idp, "alice");
    const res = await req("/unlock", { method: "POST", cookie,
      body: { secret: "not-the-passcode", csrf } });
    expect(res.status).toBe(401);
  });

  test("IdP login binds the session to one instance", async () => {
    const { cookie } = await login("alice", "alice-passcode-1");
    const me = await (await req("/api/me", { cookie })).json();
    expect(me.instanceId).toBe(alice.id);
    expect(me.encrypted).toBe(true);
    expect(me.principalUsername).toBe("alice");
  });
});

describe("cross-tenant refused", () => {
  test("session naming another instance gets 403", async () => {
    const { cookie } = await login("alice", "alice-passcode-1");
    const res = await req(`/api/tasks?instanceId=${bob.id}`, { cookie });
    expect(res.status).toBe(403);
    const res2 = await req("/api/tasks", {
      method: "POST", cookie,
      body: { instanceId: bob.id, title: "intrusion" },
    });
    expect(res2.status).toBe(403);
  });

  test("token naming another instance gets 403, rest and mcp", async () => {
    const { cookie } = await login("alice", "alice-passcode-1");
    const { token } = await mint(cookie, "task");
    const res = await req(`/api/tasks?instanceId=${bob.id}`, { token });
    expect(res.status).toBe(403);
    const mcp = await req("/mcp", {
      method: "POST", token,
      body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "diagnostics", arguments: { instanceId: bob.id } } },
    });
    expect(mcp.status).toBe(403);
  });

  test("bob's session cannot see alice's tasks", async () => {
    const { cookie: aliceCookie } = await login("alice", "alice-passcode-1");
    await req("/api/tasks", {
      method: "POST", cookie: aliceCookie,
      body: { title: SECRET_TITLE, body: SECRET_BODY, group: "tasks", status: "open" },
    });
    const { cookie: bobCookie } = await login("bob", "bob-passcode-1");
    const { tasks } = await (await req("/api/tasks", { cookie: bobCookie })).json();
    expect(JSON.stringify(tasks)).not.toContain(SECRET_TITLE);
  });
});

describe("host store cannot decrypt", () => {
  test("store holds no plaintext content and no instance key", async () => {
    const serialized = store.serialize();
    expect(serialized).not.toContain(SECRET_TITLE);
    expect(serialized).not.toContain(SECRET_BODY);
    expect(serialized).not.toContain(b64encode(aliceKeyRaw));
    // wrapped blobs are present; the raw key is not.
    expect(alice.wrappedKeys.passphrase.ct).toBeTruthy();
    expect(alice.wrappedKeys.agent.ct).toBeTruthy();
    const row = alice.tasks.find((t) => t.contentCipher);
    expect(row).toBeTruthy();
    expect(row.content).toBeUndefined();
    // metadata is plaintext by design
    expect(row.status).toBe("open");
    expect(row.group).toBe("tasks");
  });

  test("ciphertext does not decrypt under a wrong key", async () => {
    const row = alice.tasks.find((t) => t.contentCipher);
    const wrongKey = new Uint8Array(32).fill(7);
    await expect(decryptContent(wrongKey, row.contentCipher)).rejects.toThrow();
    const content = await decryptContent(aliceKeyRaw, row.contentCipher);
    expect(content.title).toBe(SECRET_TITLE);
  });

  test("agent private key unwraps the same instance key", async () => {
    const unwrapped = await unwrapInstanceKeyWithAgentKey(alice.wrappedKeys.agent, aliceAgentPrivateKeyJwk);
    expect(b64encode(unwrapped)).toBe(b64encode(aliceKeyRaw));
  });

  test("session reads decrypted content; task token gets ciphertext + metadata", async () => {
    const { cookie } = await login("alice", "alice-passcode-1");
    const { tasks: sessionTasks } = await (await req("/api/tasks", { cookie })).json();
    expect(sessionTasks.some((t) => t.content?.title === SECRET_TITLE)).toBe(true);

    const { token } = await mint(cookie, "task");
    const { tasks: tokenTasks } = await (await req("/api/tasks", { token })).json();
    const row = tokenTasks.find((t) => t.contentCipher);
    expect(row).toBeTruthy();
    expect(row.content).toBeUndefined();
    expect(JSON.stringify(tokenTasks)).not.toContain(SECRET_TITLE);
  });

  test("task token cannot create plaintext content on an encrypted instance, ciphertext works", async () => {
    const { cookie } = await login("alice", "alice-passcode-1");
    const { token } = await mint(cookie, "task");
    const plain = await req("/api/tasks", {
      method: "POST", token,
      body: { title: "plaintext via token", group: "tasks" },
    });
    expect(plain.status).toBe(400);

    const contentCipher = await encryptContent(aliceKeyRaw, { title: "agent-written", body: "", notes: "" });
    const ciphered = await req("/api/tasks", {
      method: "POST", token,
      body: { contentCipher, group: "tasks", status: "open" },
    });
    expect(ciphered.status).toBe(201);
    expect(store.serialize()).not.toContain("agent-written");
  });
});

describe("tokens: shown once, hash-only, class-filtered", () => {
  test("minted token value is not in the store, only its hash", async () => {
    const { cookie } = await login("alice", "alice-passcode-1");
    const minted = await mint(cookie, "wiring", "digest-check");
    expect(store.serialize()).not.toContain(minted.token);
    expect(store.serialize()).toContain(await sha256Hex(minted.token));
    const { tokens } = await (await req("/api/tokens", { cookie })).json();
    expect(JSON.stringify(tokens)).not.toContain(minted.token);
    expect(JSON.stringify(tokens)).not.toContain("hash");
  });

  test("task token cannot use wiring routes and vice versa", async () => {
    const { cookie } = await login("alice", "alice-passcode-1");
    const task = await mint(cookie, "task");
    const wiring = await mint(cookie, "wiring");
    expect((await req("/api/units", { token: task.token })).status).toBe(403);
    expect((await req("/api/tasks", { token: wiring.token })).status).toBe(403);
    expect((await req("/api/units", { token: wiring.token })).status).toBe(200);
    expect((await req("/api/tasks", { token: task.token })).status).toBe(200);
    // tokens cannot mint tokens or read audit: session only
    expect((await req("/api/tokens", { method: "POST", token: wiring.token, body: { class: "task" } })).status).toBe(403);
    expect((await req("/api/audit", { token: task.token })).status).toBe(403);
  });

  test("revoked token stops working", async () => {
    const { cookie } = await login("alice", "alice-passcode-1");
    const minted = await mint(cookie, "task", "revoke-me");
    expect((await req("/api/tasks", { token: minted.token })).status).toBe(200);
    await req(`/api/tokens/${minted.id}`, { method: "DELETE", cookie });
    expect((await req("/api/tasks", { token: minted.token })).status).toBe(401);
  });
});

describe("mcp", () => {
  async function mcp(token, method, params) {
    const res = await req("/mcp", {
      method: "POST", token,
      body: { jsonrpc: "2.0", id: 1, method, params },
    });
    return { res, body: await res.json() };
  }

  test("tools/list is filtered by token class", async () => {
    const { cookie } = await login("alice", "alice-passcode-1");
    const task = await mint(cookie, "task");
    const wiring = await mint(cookie, "wiring");

    const taskTools = (await mcp(task.token, "tools/list")).body.result.tools.map((t) => t.name);
    expect(taskTools).toContain("task_create");
    expect(taskTools).toContain("task_filter");
    expect(taskTools).toContain("docs_search");
    expect(taskTools).toContain("diagnostics");
    expect(taskTools).not.toContain("add_unit");
    expect(taskTools).not.toContain("set_binding");

    const wiringTools = (await mcp(wiring.token, "tools/list")).body.result.tools.map((t) => t.name);
    expect(wiringTools).toContain("list_components");
    expect(wiringTools).toContain("add_unit");
    expect(wiringTools).toContain("export_dashboard");
    expect(wiringTools).not.toContain("task_create");
    expect(wiringTools).not.toContain("task_list");
  });

  test("tools/call enforces the same filter", async () => {
    const { cookie } = await login("alice", "alice-passcode-1");
    const task = await mint(cookie, "task");
    const { body } = await mcp(task.token, "tools/call", { name: "add_unit", arguments: { componentId: "task-list" } });
    expect(body.error).toBeTruthy();
  });

  test("wiring token can add/reorder/remove units and export/import", async () => {
    const { cookie } = await login("alice", "alice-passcode-1");
    const wiring = await mint(cookie, "wiring");
    const added = await mcp(wiring.token, "tools/call", { name: "add_unit", arguments: { componentId: "task-list", settings: { title: "things" } } });
    expect(added.body.result.isError).toBe(false);
    const unitId = added.body.result.structuredContent.unit.id;

    const bound = await mcp(wiring.token, "tools/call", { name: "set_binding", arguments: { unitId, binding: { source: "tasks", group: "tasks" } } });
    expect(bound.body.result.isError).toBe(false);

    const exported = await mcp(wiring.token, "tools/call", { name: "export_dashboard", arguments: {} });
    expect(JSON.stringify(exported.body.result.structuredContent)).toContain(unitId);

    const removed = await mcp(wiring.token, "tools/call", { name: "remove_unit", arguments: { unitId } });
    expect(removed.body.result.structuredContent.units.some((u) => u.id === unitId)).toBe(false);
  });

  test("diagnostics is own-instance only", async () => {
    const { cookie } = await login("alice", "alice-passcode-1");
    const task = await mint(cookie, "task");
    const { body } = await mcp(task.token, "tools/call", { name: "diagnostics", arguments: {} });
    expect(body.result.structuredContent.instanceId).toBe(alice.id);
    expect(body.result.structuredContent.username).toBe("alice");
  });

  test("docs_search finds built-in docs when kb file is absent", async () => {
    const { cookie } = await login("alice", "alice-passcode-1");
    const task = await mint(cookie, "task");
    const { body } = await mcp(task.token, "tools/call", { name: "docs_search", arguments: { query: "token" } });
    expect(body.result.structuredContent.hits.length).toBeGreaterThan(0);
  });
});

describe("audit", () => {
  test("mutations and logins are audited and tenant-readable", async () => {
    const { cookie } = await login("alice", "alice-passcode-1");
    await req("/api/tasks", { method: "POST", cookie, body: { title: "audit-check", group: "tasks" } });
    await mint(cookie, "task", "audit-check");
    const res = await req("/api/audit", { cookie });
    expect(res.status).toBe(200);
    const { audit } = await res.json();
    const actions = audit.map((a) => a.action);
    expect(actions).toContain("login.success");
    expect(actions).toContain("unlock.success");
    // failed logins audit at the IdP now, not per-tenant
    const loginAudit = audit.find((a) => a.action === "login.success");
    expect(loginAudit.detail.principalId).toBe("principal-alice");
    expect(actions).toContain("task.create");
    expect(actions).toContain("token.mint");
    // audit carries metadata only, never content
    expect(JSON.stringify(audit)).not.toContain(SECRET_TITLE);
  });
});

describe("public view + unencrypted path + demo seed", () => {
  test("public view is off by default, opt-in works, never decrypts", async () => {
    expect((await req(`/view/${alice.id}`)).status).toBe(404);
    const { cookie } = await login("alice", "alice-passcode-1");
    await req("/api/public-view", { method: "POST", cookie, body: { enabled: true } });
    const res = await req(`/view/${alice.id}`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(SECRET_TITLE);
    await req("/api/public-view", { method: "POST", cookie, body: { enabled: false } });
    expect((await req(`/view/${alice.id}`)).status).toBe(404);
  });

  test("demo seed: encrypted demo + unencrypted oz, same code path", async () => {
    const demoStore = new Store();
    const summary = await seedDemo(demoStore);
    expect(summary.demo.encrypted).toBe(true);
    expect(summary.oz.encrypted).toBe(false);
    expect(summary.demo.taskCount).toBeGreaterThan(8);

    const demoIdp = await makeSyntheticIdp();
    demoIdp.register("oz", demoIdp.memberScopes(demoStore, "oz"), ["member"]);
    const demoApp = await createApp({ store: demoStore,
      fetchImpl: demoIdp.fetchImpl, oidc: { ...TEST_CLIENT } });
    const { cookie } = await loginAs(demoApp, demoIdp, "oz");
    const tasksRes = await demoApp.fetch(new Request("http://localhost/api/tasks", { headers: { cookie } }));
    const { tasks } = await tasksRes.json();
    expect(tasks.some((t) => t.content?.title?.includes("example"))).toBe(true);

    // demo tenant content is ciphertext in the store
    expect(demoStore.serialize()).not.toContain("water the synthetic ferns");
    expect(demoStore.serialize()).not.toContain("project lighthouse");
  });

  test("per-host passkey ceremony is removed (410)", async () => {
    const res = await req("/api/passkey/options", { method: "POST", body: { username: "alice" } });
    expect(res.status).toBe(410);
    const enroll = await req("/api/passkey/enroll", { method: "POST", body: {} });
    expect(enroll.status).toBe(410);
  });
});
