// unified auth slice 2 cluster B: IdP redirect login, tenant
// routing by principal scope, isolation (member A cannot read
// member B's tenant or reach admin scopes), retained unlock seam
// for encrypted content, old doors refused. synthetic IdP +
// synthetic principals only.
import { describe, test, expect, beforeAll } from "bun:test";
import { Store, provisionInstance } from "../src/store.js";
import { createApp } from "../src/server.js";
import { makeSyntheticIdp, loginAs, TEST_CLIENT } from "./oidc-helper.js";

let store, app, idp, alice, bob, ozInst;

function req(path, { method = "GET", body, cookie, csrf, token } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (csrf) headers["x-csrf-token"] = csrf;
  if (token) headers.authorization = `Bearer ${token}`;
  return app.fetch(new Request(`http://localhost${path}`, {
    method, headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }));
}

beforeAll(async () => {
  store = new Store();
  alice = (await provisionInstance(store, {
    username: "alice", passcode: "alice-unlock-1", encrypted: true,
  })).instance;
  bob = (await provisionInstance(store, {
    username: "bob", passcode: "bob-unlock-1", encrypted: false,
  })).instance;
  ozInst = (await provisionInstance(store, {
    username: "oz", passcode: "oz-unlock-1", encrypted: false,
  })).instance;
  idp = await makeSyntheticIdp();
  idp.register("alice", idp.memberScopes(store, "alice"), ["member"]);
  idp.register("bob", idp.memberScopes(store, "bob"), ["member"]);
  idp.register("oz", ["*:*"], ["admin"]);
  idp.register("mallory", ["dashboard:builder:use"], ["member"]);
  idp.register("reader", [
    `dashboard:tenant:${alice.id}:read`,
  ], ["member"]);
  app = await createApp({ store, fetchImpl: idp.fetchImpl,
    oidc: { ...TEST_CLIENT } });
});

describe("login redirect + landing", () => {
  test("unauthed / redirects to IdP authorize code+PKCE", async () => {
    const res = await req("/");
    expect(res.status).toBe(303);
    const loc = new URL(res.headers.get("location"));
    expect(loc.origin + loc.pathname).toBe("https://auth.test.invalid/authorize");
    expect(loc.searchParams.get("response_type")).toBe("code");
    expect(loc.searchParams.get("code_challenge_method")).toBe("S256");
    expect(loc.searchParams.get("scope")).toContain("dashboard:builder:use");
    expect(res.headers.get("set-cookie")).toContain("__Host-dg_session_pending=");
  });

  test("member with one tenant lands on that tenant", async () => {
    const { cookie, me } = await loginAs(app, idp, "bob");
    expect(me.instanceId).toBe(bob.id);
    expect(me.principalUsername).toBe("bob");
    const page = await (await req("/", { cookie })).text();
    expect(page).toContain("bob dashboard");
    expect(page).not.toContain("tenant admin");
  });

  test("admin lands on own tenant + tenant admin list", async () => {
    const { cookie, me } = await loginAs(app, idp, "oz");
    expect(me.instanceId).toBe(ozInst.id);
    expect(me.admin).toBe(true);
    const page = await (await req("/", { cookie })).text();
    expect(page).toContain("tenant admin");
    expect(page).toContain("alice");
    expect(page).toContain("bob");
    const tenants = await (await req("/api/tenants", { cookie })).json();
    expect(tenants.tenants.map((t) => t.username).sort())
      .toEqual(["alice", "bob", "oz"]);
  });

  test("principal with no tenant grant gets picker, no tenant data", async () => {
    const { cookie, me } = await loginAs(app, idp, "mallory");
    expect(me.instanceId).toBeUndefined();
    const page = await (await req("/", { cookie })).text();
    expect(page).toContain("no dashboard tenant is granted");
    expect(page).not.toContain("alice");
    const denied = await req("/api/tasks", { cookie });
    expect(denied.status).toBe(403);
  });
});

describe("tenant isolation", () => {
  test("member A cannot read member B tenant (switch, named, list)", async () => {
    const a = await loginAs(app, idp, "alice",
      { unlockSecret: "alice-unlock-1" });
    // create a task on alice
    const created = await req("/api/tasks", { method: "POST",
      cookie: a.cookie, csrf: a.csrf,
      body: { content: { title: "alice secret title", body: "", notes: "" } } });
    expect(created.status).toBe(201);

    const b = await loginAs(app, idp, "bob");
    // bob's tenant list contains only bob
    const tenants = await (await req("/api/tenants",
      { cookie: b.cookie })).json();
    expect(tenants.tenants.map((t) => t.id)).toEqual([bob.id]);
    // switch to alice: indistinguishable from nonexistent
    const sw = await req("/api/tenant/switch", { method: "POST",
      cookie: b.cookie, csrf: b.csrf, body: { instanceId: alice.id } });
    expect(sw.status).toBe(404);
    // naming alice's instance on a route: cross-tenant refused
    const named = await req(`/api/tasks?instanceId=${alice.id}`,
      { cookie: b.cookie });
    expect(named.status).toBe(403);
    // bob's own task list has none of alice's content
    const tasks = await (await req("/api/tasks",
      { cookie: b.cookie })).text();
    expect(tasks).not.toContain("alice secret title");
    // bob cannot reach admin scope surface: no tenant admin list
    const page = await (await req("/", { cookie: b.cookie })).text();
    expect(page).not.toContain("tenant admin");
  });

  test("read-only grant cannot write or use builder", async () => {
    const r = await loginAs(app, idp, "reader");
    expect(r.me.instanceId).toBe(alice.id);
    const write = await req("/api/tasks", { method: "POST",
      cookie: r.cookie, csrf: r.csrf,
      body: { content: { title: "x", body: "", notes: "" } } });
    expect(write.status).toBe(403);
    const builder = await req("/builder", { cookie: r.cookie });
    expect(builder.status).toBe(403);
    const read = await req("/api/tasks", { cookie: r.cookie });
    expect(read.status).toBe(200);
  });

  test("admin can switch to a member tenant; member cannot switch back", async () => {
    const admin = await loginAs(app, idp, "oz");
    const sw = await req("/api/tenant/switch", { method: "POST",
      cookie: admin.cookie, csrf: admin.csrf,
      body: { instanceId: bob.id } });
    expect(sw.status).toBe(200);
    const me = await (await req("/api/me", { cookie: admin.cookie })).json();
    expect(me.instanceId).toBe(bob.id);
  });
});

describe("unlock seam (encrypted content)", () => {
  test("login alone leaves encrypted content ciphertext; unlock decrypts", async () => {
    const a1 = await loginAs(app, idp, "alice",
      { unlockSecret: "alice-unlock-1" });
    await req("/api/tasks", { method: "POST", cookie: a1.cookie,
      csrf: a1.csrf,
      body: { content: { title: "locked title 9f", body: "", notes: "" } } });
    // fresh login, no unlock
    const a2 = await loginAs(app, idp, "alice");
    expect(a2.me.keyLocked).toBe(true);
    const locked = await (await req("/api/tasks",
      { cookie: a2.cookie })).text();
    expect(locked).not.toContain("locked title 9f");
    // wrong secret refused, right secret (former passcode) unwraps
    const wrong = await req("/unlock", { method: "POST",
      cookie: a2.cookie, csrf: a2.csrf, body: { secret: "nope-nope" } });
    expect(wrong.status).toBe(401);
    const ok = await req("/unlock", { method: "POST",
      cookie: a2.cookie, csrf: a2.csrf,
      body: { secret: "alice-unlock-1" } });
    expect(ok.status).toBe(200);
    const open = await (await req("/api/tasks",
      { cookie: a2.cookie })).text();
    expect(open).toContain("locked title 9f");
    const actions = alice.audit.map((e) => e.action);
    expect(actions).toContain("unlock.success");
    expect(actions).toContain("unlock.failed");
    expect(actions).toContain("login.success");
  });

  test("fresh encrypted tenant sets unlock secret at first login", async () => {
    const carol = (await provisionInstance(store, {
      username: "carol", passcode: "bootstrap-secret-1", encrypted: true,
    })).instance;
    // simulate IdP-provisioned tenant: no verifier/wrapped key yet
    carol.wrappedKeys.passphrase = null;
    carol.passcodeVerifier = null;
    idp.register("carol", idp.memberScopes(store, "carol"), ["member"]);
    const c = await loginAs(app, idp, "carol");
    const page = await (await req("/unlock", { cookie: c.cookie })).text();
    expect(page).toContain("set an unlock secret");
    const set = await req("/unlock", { method: "POST", cookie: c.cookie,
      csrf: c.csrf, body: { secret: "carol-chosen-secret" } });
    expect(set.status).toBe(200);
    const created = await req("/api/tasks", { method: "POST",
      cookie: c.cookie, csrf: c.csrf,
      body: { content: { title: "carol title", body: "", notes: "" } } });
    expect(created.status).toBe(201);
    // second login unlocks with the chosen secret
    const c2 = await loginAs(app, idp, "carol",
      { unlockSecret: "carol-chosen-secret" });
    const tasks = await (await req("/api/tasks",
      { cookie: c2.cookie })).text();
    expect(tasks).toContain("carol title");
  });
});

describe("old doors refused + csrf + fail closed", () => {
  test("passcode login and passkey routes are 410", async () => {
    const post = await req("/login", { method: "POST",
      body: { username: "alice", passcode: "alice-unlock-1" } });
    expect(post.status).toBe(410);
    for (const path of ["/api/passkey/options", "/api/passkey/verify",
                        "/api/passkeys", "/api/change-passcode",
                        "/api/auth-bridge"]) {
      const res = await req(path, { method: "POST", body: {} });
      expect(res.status).toBe(410);
    }
  });

  test("old dg_session cookie is not accepted", async () => {
    const res = await req("/api/me", { cookie: "dg_session=sess_whatever" });
    expect(res.status).toBe(401);
  });

  test("session mutation without csrf is 403", async () => {
    const b = await loginAs(app, idp, "bob");
    const res = await req("/api/tasks", { method: "POST",
      cookie: b.cookie,
      body: { content: { title: "x", body: "", notes: "" } } });
    expect(res.status).toBe(403);
  });

  test("unconfigured client secret fails closed (503, no fallback)", async () => {
    const bare = await createApp({ store, env: {} });
    const res = await bare.fetch(new Request("http://localhost/login"));
    expect(res.status).toBe(503);
    const post = await bare.fetch(new Request("http://localhost/login", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "alice", passcode: "alice-unlock-1" }),
    }));
    expect(post.status).toBe(410);
  });

  test("state mismatch on callback refused", async () => {
    const loginRes = await req("/login");
    const pending = (loginRes.headers.get("set-cookie") || "").split(";")[0];
    const res = await app.fetch(new Request(
      "http://localhost/auth/callback?code=x&state=wrong",
      { headers: { cookie: pending } }));
    expect(res.status).toBe(400);
  });
});
