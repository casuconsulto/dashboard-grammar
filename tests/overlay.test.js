// dashboard grammar v1, slice c: server overlay hook.
// per-instance overlay components persist in the store (declarative,
// no functions), pass through render/validate/builder/mcp, and the
// seeded oz tenant renders its parity doc server-side.

import { describe, test, expect, beforeAll } from "bun:test";
import { Store, provisionInstance } from "../src/store.js";
import { createApp } from "../src/server.js";
import { seedDemo, DEMO_CREDENTIALS } from "../demo/seed.js";
import { normalizeOverlay, hydrateOverlay } from "../src/overlay.js";
import { globalRegistry } from "../src/registry.js";
import { makeSyntheticIdp, loginAs, TEST_CLIENT } from "./oidc-helper.js";
const csrfByCookie = new Map();
let idp;


const fernCounter = {
  id: "fern:fern-counter",
  purpose: "count the ferns this tenant waters",
  when: "the fern rota headline",
  how: "count data {value, label?}; delegate renders it",
  shadow: "a global counter with fern wording baked in",
  dataShape: "count",
  delegate: "count-card",
};

let store, app;

function req(path, { method = "GET", body, cookie, token } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (cookie && csrfByCookie.has(cookie)) headers["x-csrf-token"] = csrfByCookie.get(cookie);
  if (token) headers.authorization = `Bearer ${token}`;
  return app.fetch(new Request(`http://localhost${path}`, {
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

async function mcp(token, name, args = {}) {
  const res = await req("/mcp", {
    method: "POST", token,
    body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
  });
  return res.json();
}

beforeAll(async () => {
  store = new Store();
  await provisionInstance(store, {
    username: "fern", passcode: "fern-passcode-1", encrypted: false,
    overlay: [fernCounter],
  });
  await provisionInstance(store, {
    username: "moss", passcode: "moss-passcode-1", encrypted: false,
  });
  idp = await makeSyntheticIdp();
  app = await createApp({ store, fetchImpl: idp.fetchImpl, oidc: { ...TEST_CLIENT } });
});

describe("overlay persistence + validation rules", () => {
  test("stored form is declarative json: no render function survives", () => {
    const fern = store.getByUsername("fern");
    expect(fern.overlay).toHaveLength(1);
    expect(fern.overlay[0].delegate).toBe("count-card");
    expect("render" in fern.overlay[0]).toBe(false);
    expect(() => JSON.parse(store.serialize())).not.toThrow();
  });

  test("namespace, shadow, delegate, shape, and code are all refused", () => {
    expect(() => normalizeOverlay([{ ...fernCounter, id: "moss:fern-counter" }], "fern"))
      .toThrow(/not this tenant/);
    expect(() => normalizeOverlay([{ ...fernCounter, id: "count-card" }], "fern"))
      .toThrow(/not namespaced|shadows/);
    expect(() => normalizeOverlay([{ ...fernCounter, delegate: "nope" }], "fern"))
      .toThrow(/unknown global component/);
    expect(() => normalizeOverlay([{ ...fernCounter, dataShape: "record" }], "fern"))
      .toThrow(/must match/);
    expect(() => normalizeOverlay([{ ...fernCounter, script: "alert(1)" }], "fern"))
      .toThrow(/declarative data, never code/);
    expect(() => normalizeOverlay([{ ...fernCounter, purpose: "" }], "fern"))
      .toThrow(/purpose/);
  });

  test("hydration attaches the delegate render", () => {
    const map = hydrateOverlay([fernCounter], "fern", globalRegistry);
    expect(map["fern:fern-counter"].render({ value: 3 }, { label: "ferns" })).toContain("3");
  });
});

describe("overlay through builder/rest/mcp", () => {
  test("catalogue lists overlay with source, unit add validates + renders", async () => {
    const cookie = await login("fern", "fern-passcode-1");
    const catalogue = await (await req("/api/catalogue", { cookie })).json();
    const entry = catalogue.components.find((c) => c.id === "fern:fern-counter");
    expect(entry.source).toBe("overlay");
    expect(catalogue.components.find((c) => c.id === "count-card").source).toBe("global");

    const added = await req("/api/units", {
      method: "POST", cookie,
      body: { componentId: "fern:fern-counter", title: "ferns", binding: "counts:open", settings: { label: "ferns" } },
    });
    expect(added.status).toBe(201);

    const page = await (await req("/", { cookie })).text();
    expect(page).toContain('data-component="fern:fern-counter"');
    expect(page).not.toContain("overlay components"); // builder split: dashboard stays clean
    const builder = await (await req("/builder", { cookie })).text();
    expect(builder).toContain("overlay components");
  });

  test("another tenant cannot use or see fern's overlay component", async () => {
    const cookie = await login("moss", "moss-passcode-1");
    const catalogue = await (await req("/api/catalogue", { cookie })).json();
    expect(catalogue.components.some((c) => c.id === "fern:fern-counter")).toBe(false);
    const added = await req("/api/units", {
      method: "POST", cookie, body: { componentId: "fern:fern-counter" },
    });
    expect(added.status).toBe(400);
    expect((await added.json()).error).toContain("unknown component");
  });

  test("wiring token adds/removes overlay over mcp; in-use removal refused; task token refused", async () => {
    const cookie = await login("moss", "moss-passcode-1");
    const mint = async (cls) => (await (await req("/api/tokens", {
      method: "POST", cookie, body: { class: cls, label: "overlay-test" },
    })).json()).token;
    const wiring = await mint("wiring");
    const task = await mint("task");

    const denied = await mcp(task, "add_overlay_component", { component: { ...fernCounter, id: "moss:moss-counter" } });
    expect(denied.error.message).toContain("wiring token");

    const added = await mcp(wiring, "add_overlay_component", {
      component: { ...fernCounter, id: "moss:moss-counter", purpose: "count the moss" },
    });
    expect(added.result.isError).toBe(false);
    const listed = await mcp(wiring, "list_overlay");
    expect(listed.result.structuredContent.overlay.map((o) => o.id)).toEqual(["moss:moss-counter"]);

    const unit = await mcp(wiring, "add_unit", { componentId: "moss:moss-counter", binding: "counts:open" });
    expect(unit.result.isError).toBe(false);
    const unitId = unit.result.structuredContent.unit.id;

    const refused = await mcp(wiring, "remove_overlay_component", { componentId: "moss:moss-counter" });
    expect(refused.result.isError).toBe(true);
    expect(refused.result.content[0].text).toContain("in use");

    await mcp(wiring, "remove_unit", { unitId });
    const removed = await mcp(wiring, "remove_overlay_component", { componentId: "moss:moss-counter" });
    expect(removed.result.isError).toBe(false);
    expect(removed.result.structuredContent.overlay).toEqual([]);

    const audit = await (await req("/api/audit", { cookie })).json();
    const actions = audit.audit.map((a) => a.action);
    expect(actions).toContain("overlay.add");
    expect(actions).toContain("overlay.remove");
  });

  test("export carries overlay; import restores it all-or-nothing", async () => {
    const cookie = await login("fern", "fern-passcode-1");
    const exported = await (await req("/api/export", { cookie })).json();
    expect(exported.overlay.map((o) => o.id)).toEqual(["fern:fern-counter"]);

    // wipe overlay + doc via a plain import, then restore from the bundle
    const blank = { version: 1, name: "dashboard", title: "dashboard", panes: [{ id: "main", label: "main", units: [] }] };
    const wiped = await req("/api/import", { method: "POST", cookie, body: { doc: blank, overlay: [] } });
    expect(wiped.status).toBe(200);
    expect(store.getByUsername("fern").overlay).toEqual([]);

    const bad = await req("/api/import", {
      method: "POST", cookie,
      body: { doc: JSON.parse(exported.export), overlay: [{ ...fernCounter, delegate: "nope" }] },
    });
    expect(bad.status).toBe(400);
    expect(store.getByUsername("fern").overlay).toEqual([]); // nothing changed
    expect(store.getByUsername("fern").grammarDoc.panes[0].units).toEqual([]);

    const restored = await req("/api/import", {
      method: "POST", cookie,
      body: { doc: JSON.parse(exported.export), overlay: exported.overlay },
    });
    expect(restored.status).toBe(200);
    expect(store.getByUsername("fern").overlay.map((o) => o.id)).toEqual(["fern:fern-counter"]);
    const page = await (await req("/", { cookie })).text();
    expect(page).toContain('data-component="fern:fern-counter"');
  });
});

describe("seeded oz tenant renders parity server-side", () => {
  test("oz login page contains overlay units rendered through the grammar", async () => {
    const demoStore = new Store();
    await seedDemo(demoStore);
    const oz = demoStore.getByUsername("oz");
    expect(oz.overlay.map((o) => o.id).sort()).toEqual(["oz:counter-hero", "oz:multi-axis-series"]);
    const demoIdp = await makeSyntheticIdp();
    demoIdp.register("oz", demoIdp.memberScopes(demoStore, "oz"), ["member"]);
    const demoApp = await createApp({ store: demoStore,
      fetchImpl: demoIdp.fetchImpl, oidc: { ...TEST_CLIENT } });
    const { cookie } = await loginAs(demoApp, demoIdp, "oz");
    const page = await (await demoApp.fetch(new Request("http://localhost/", {
      headers: { cookie },
    }))).text();
    // rendered through renderDashboard with the overlay, not the listing fallback
    expect(page).toContain('data-component="oz:counter-hero"');
    expect(page).toContain('data-component="oz:multi-axis-series"');
    expect(page).toContain("needs you");
    expect(page).toContain("still on the board");
    expect(page).not.toContain("binding: counter:streak</span>");
  });
});

describe("deploy surface", () => {
  test("healthz, og tags + image, deploy-token 404 without file", async () => {
    const health = await (await req("/healthz")).json();
    expect(health).toMatchObject({ ok: true, service: "dashboard-grammar" });
    const login = await req("/login");
    expect(login.status).toBe(303); // IdP redirect, no local login page
    expect(login.headers.get("location")).toContain("/authorize?");
    const og = await req("/og.png");
    expect(og.status).toBe(200);
    expect(og.headers.get("content-type")).toBe("image/png");
    const bytes = new Uint8Array(await og.arrayBuffer());
    expect([...bytes.slice(1, 4)]).toEqual([0x50, 0x4e, 0x47]); // png
    const token = await req("/.deploy-token");
    expect([200, 404]).toContain(token.status); // file exists only when deployed
  });

  test("seedDemo demo-only with fresh passcode creates no oz tenant", async () => {
    const demoStore = new Store();
    const summary = await seedDemo(demoStore, { demoPasscode: "fresh-demo-passcode-9", includeOz: false });
    expect(Object.keys(summary)).toEqual(["demo"]);
    expect(demoStore.getByUsername("oz")).toBeNull();
    expect(demoStore.serialize()).not.toContain("fresh-demo-passcode-9");
    expect(demoStore.getByUsername("demo").publicView).toBe(false);
  });
});
