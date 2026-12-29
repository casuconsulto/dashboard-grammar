// provider layer + prod flip tests: mapping, public-scope safety,
// binding validation, stale-marked failure, auth bridge, builder split,
// dispatch proxy, store hardening, forwarded-proto. synthetic data only.
import { describe, test, expect } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, provisionInstance } from "../src/store.js";
import { createApp } from "../src/server.js";
import {
  CONTENT_TYPES, PROVIDERS, mapDashboardPayload, providerForBinding,
  resolveBindings, scrubPublic, validateBindings, _clearProviderCache,
} from "../src/providers.js";
import { ozProdDoc, provisionOzProd, provisionOzPreview } from "../src/prod.js";

const PAYLOAD = {
  profile: { name: "oz", dateLabel: "Tuesday" },
  modules: [
    { kind: "streak", title: "days sober", soberStart: "2026-09-14", nicotineStart: "2026-11-03" },
    { kind: "weather", title: "Austin · 70°F", detail: "clear" },
  ],
  basics: ["70°F clear"],
  groups: [
    { area: "Systems", items: [
      { id: "task-a", headline: "needs decision", summary: "s", status: "needs_you",
        priority: "low", date: "2026-12-29", details: "d", request: "secret-request-text",
        dispatch_state: "running", dispatch_job_id: "job-1", dispatch_report: "r" },
      { id: "task-b", headline: "urgent decision", summary: "s", status: "needs_you",
        priority: "high", date: "2026-12-28" },
      { id: "task-c", headline: "in progress", summary: "s", status: "working",
        priority: "normal", date: "2026-12-27" },
    ] },
  ],
  projects: [{ id: "p1", title: "proj", where: "stalled here", status: "waiting",
    area: "Systems", date: "2026-12-20", stall: "waiting on input" }],
  agenda: { today: [{ time: "17:00", title: "IOP", detail: "place" }],
    upcoming: [{ date: "Jan 2", title: "thing", detail: "" }] },
  shared: [{ title: "space", detail: "shared thing" }],
  travel: { date: "2026-12-29", items: [{ name: "iop", start: "17:00", end: "21:00",
    place: "venue", note: "private travel note",
    out: { leave: "16:20", arrive: "16:50", route: "7" },
    back: { unverified: true }, fallback: "rideshare" }] },
  github: [{ name: "repo", description: "d", language: "JavaScript", branch: "main",
    commitHash: "abc1234", commitMessage: "msg", commitDate: "Dec 29, 2026",
    url: "https://example.invalid/repo" }],
  digest: { edition: { date: "2026-12-29", overview: "ov",
      stories: [{ title: "story", summary: "s", source: "wire", points: 3, comments: 1, url: "https://example.invalid/s" }],
      projects: [{ title: "dp", summary: "s", url: "https://example.invalid/p" }] },
    archive: [{ date: "2026-12-28", stories: 2, projects: 1 }] },
  cadpems: { entries: [
    { date: "2026-12-28", timestamp: "2026-12-28T12:00:00", note: "n",
      scores: { Cravings: 2, Anxiety: null, Depression: 1, Discontent: 3,
        Satisfaction: 6, Comfort: null, Inspiration: 5, Contentment: 7 } },
  ] },
  crossword: { grid: ["CARD", "AREA", "REAR", "DARE"], across: ["1. clue"], down: ["1. clue"] },
  affect: { available: true, mode: "shadow", shadow: true, stale: false,
    generatedAt: "2026-12-29T00:00:00Z",
    percentages: { uncertainty: 10, friction: 70, staleness: 5, load: 20,
      momentum: 30, unexamined_agreement: 40 },
    crossings: [{ dim: "friction", text: "friction 70%↑ ≥60% rule in force" }],
    rulesInForce: [], note: null, lastReadAt: "2026-12-29T00:00:00Z" },
};

describe("content types + providers registry", () => {
  test("parity bindings + affect/crossword are versioned content types", () => {
    expect(Object.keys(CONTENT_TYPES).length).toBe(18);
    expect(CONTENT_TYPES["blog:dailies"].scope).toBe("public");
    expect(providerForBinding("blog:dailies", "public").id).toBe("blog-api");
    expect(CONTENT_TYPES["affect:readout"].scope).toBe("authed");
    expect(CONTENT_TYPES["crossword:today"].scope).toBe("public");
    for (const p of Object.values(PROVIDERS)) {
      expect(p.produces.length).toBeGreaterThan(0);
      expect(["public", "authed", "tenant-private"]).toContain(p.scope);
      expect(["stale-marked", "empty-words", "fail-loud"]).toContain(p.failure);
    }
  });
  test("public audience has no provider for authed content", () => {
    expect(providerForBinding("affect:readout", "public")).toBeNull();
    expect(providerForBinding("affect:readout", "authed").id).toBe("dashboard-feed-authed");
    expect(providerForBinding("groups:needs-you", "public").id).toBe("dashboard-feed-public");
    expect(providerForBinding("tasks:all", "public").id).toBe("local-tasks");
  });
});

describe("payload mapping", () => {
  const now = new Date("2026-12-29T18:00:00Z"); // chicago dec 29
  test("authed mapping: streak, priority sort, task ids, affect, crossword", () => {
    const data = mapDashboardPayload(PAYLOAD, { audience: "authed", now });
    expect(data["counter:streak"].value).toBe(107); // sep 14 day 1 -> dec 29
    expect(data["counter:streak"].secondary).toContain("nicotine-free day 57");
    expect(data["groups:needs-you"].map((r) => r.taskId)).toEqual(["task-b", "task-a"]);
    expect(data["groups:needs-you"][1].request).toBe("secret-request-text");
    expect(data["groups:still-on-board"].map((r) => r.taskId)).toEqual(["task-c"]);
    expect(data["checkins:axes"][0].values.anxiety).toBeNull(); // gap, never zero
    expect(data["checkins:axes"][0].values.cravings).toBe(2);
    expect(data["affect:readout"].friction).toBe("70%");
    expect(data["affect:readout"].agreement).toBe("40%");
    expect(data["crossword:today"].grid).toEqual(expect.arrayContaining([expect.stringContaining("CARD")]));
    expect(data["travel:today"][0].legs[0].text).toContain("bus 7");
    expect(data["travel:today"][0].legs[1].status).toBe("unverified");
    expect(data["digest:edition"].stories.length).toBe(1); expect(data["digest:edition"].editions.length).toBeGreaterThan(0);
    expect(data["digest:archive"][0].label).toContain("2026-12-28");
  });
  test("partial check-ins within 10 min join one entry; late stays separate (oz dec 29)", () => {
    const payload = { cadpems: { entries: [
      { date: "2027-01-01", timestamp: "2027-01-01T12:00:00",
        scores: { Cravings: 1, Anxiety: 2, Depression: 3, Discontent: 4 },
        PEMS: { Physical: "", Emotional: "", Mental: "", Spiritual: "" } },
      { date: "2027-01-01", timestamp: "2027-01-01T12:01:00",
        scores: { Satisfaction: 5, Comfort: 6, Inspiration: 7, Contentment: 8 },
        PEMS: { Physical: "p", Emotional: "e" }, process: "proc" },
      { date: "2027-01-01", timestamp: "2027-01-01T13:00:00",
        scores: { Anxiety: 1 } }, // outside window: separate
    ] } };
    const rows = mapDashboardPayload(payload, { audience: "authed", now })["checkins:axes"];
    expect(rows.length).toBe(2);
    expect(rows[0].mergedCount).toBe(2);
    expect(rows[0].values).toEqual({ cravings: 1, anxiety: 2, depression: 3,
      discontent: 4, satisfaction: 5, comfort: 6, inspiration: 7, contentment: 8 });
    expect(rows[0].pems).toEqual({ Physical: "p", Emotional: "e" });
    expect(rows[0].process).toBe("proc");
  });
  test("public mapping carries no authed material; scrub is second layer", () => {
    const data = mapDashboardPayload(PAYLOAD, { audience: "public", now });
    expect(data["affect:readout"]).toBeUndefined();
    const text = JSON.stringify(scrubPublic(data));
    for (const banned of ["secret-request-text", "dispatch_state", "dispatch_job_id",
      "private travel note", "affect", "\"request\""])
      expect(text).not.toContain(banned);
    expect(scrubPublic({ _x: 1, token: "t", nested: { dispatch_state: "s", keep: 2 } }))
      .toEqual({ nested: { keep: 2 } });
  });
});

describe("binding validation + resolution", () => {
  test("unconfigured provider fails loud naming provider + state", async () => {
    const store = new Store();
    const { instance } = await provisionInstance(store, {
      username: "np", passcode: "np-passcode-1", encrypted: false });
    expect(() => validateBindings(instance, ozProdDoc(), {}))
      .toThrow(/dashboard-feed-authed.*unconfigured/);
  });

  test("public resolve never fetches authed scope; failure is stale-marked words", async () => {
    _clearProviderCache();
    const store = new Store();
    const instance = await provisionOzProd(store, { passcode: "bootstrap-pass-1" });
    const scopes = [];
    let fail = false;
    const fetchImpl = async (url) => {
      if (String(url).includes("blog/posts.json")) {
        if (fail) throw new Error("upstream down");
        return new Response(JSON.stringify({ posts: [
          { slug: "2026-12-28-x", title: "daily x", date: "2026-12-28", author: "tacitus", kind: "daily", body: "daily body" },
          { slug: "topic-y", title: "topic y", date: "2026-12-27", author: "oz", kind: "topic", body: "topic body" },
        ] }), { headers: { "content-type": "application/json" } });
      }
      scopes.push(new URL(url).searchParams.get("scope"));
      if (fail) throw new Error("upstream down");
      return new Response(JSON.stringify({ ok: true, meta: { scope: scopes.at(-1) }, data: PAYLOAD }),
        { headers: { "content-type": "application/json" } });
    };
    const env = { DASHBOARD_PRODUCER_TOKEN: "test-token" };
    const pub = await resolveBindings(instance, ozProdDoc(),
      { audience: "public", env, fetchImpl, now: Date.now() });
    expect(scopes).toEqual(["public"]); // authed provider never fetched
    expect(pub.data["blog:dailies"].map((r) => r.title)).toEqual(["daily x"]);
    expect(pub.data["blog:dailies"][0].url).toContain("/posts/2026-12-28-x/");
    expect(pub.data["affect:readout"]).toBeUndefined();
    expect(JSON.stringify(pub.data)).not.toContain("secret-request-text");
    // expire cache, break upstream: last-good returns stale-marked
    fail = true;
    const later = await resolveBindings(instance, ozProdDoc(),
      { audience: "public", env, fetchImpl, now: Date.now() + 10 * 60 * 1000 });
    expect(later.data["groups:needs-you"].length).toBe(2);
    expect(later.meta["groups:needs-you"].stale).toBe(true);
    expect(later.meta["groups:needs-you"].error).toContain("last-good");
    _clearProviderCache();
  });
});

describe("preview oz tenant (parity signoff vs live data)", () => {
  test("same doc/providers/bridge, public view off, hub theme", async () => {
    const store = new Store();
    const instance = await provisionOzPreview(store, { passcode: "bootstrap-pass-1" });
    expect(instance.username).toBe("oz");
    expect(instance.publicView).toBe(false);
    expect(instance.encrypted).toBe(false);
    expect(instance.grammarDoc.shell.theme).toBe("hub");
    expect(instance.providers["dashboard-feed-authed"].state).toBe("ready");
    expect(instance.authBridge.enabled).toBe(true);
    expect(instance.tasks.length).toBe(0);
  });
});

describe("prod app: bridge, builder split, public view, dispatch", () => {
  test("full surface on synthetic feed + mock old-api bridge", async () => {
    _clearProviderCache();
    const store = new Store();
    const instance = await provisionOzProd(store, { passcode: "bootstrap-pass-1" });
    expect(instance.publicView).toBe(true);
    expect(instance.tasks.length).toBe(0); // no synthetic rows
    const calls = [];
    const fetchImpl = async (url, init = {}) => {
      calls.push({ url: String(url), init });
      if (String(url).includes("/api/dashboard/auth")) {
        const body = JSON.parse(init.body);
        return new Response(JSON.stringify({ ok: body.passcode === "existing-passcode" }),
          { status: body.passcode === "existing-passcode" ? 200 : 401,
            headers: { "content-type": "application/json" } });
      }
      if (String(url).includes("/producer-feed")) {
        const scope = new URL(url).searchParams.get("scope");
        const data = structuredClone(PAYLOAD);
        if (scope === "public") delete data.affect;
        return new Response(JSON.stringify({ ok: true, meta: { scope }, data }),
          { headers: { "content-type": "application/json" } });
      }
      if (String(url).includes("/dispatch")) {
        return new Response(JSON.stringify({ ok: true, job_id: "job-9" }),
          { headers: { "content-type": "application/json" } });
      }
      if (String(url).includes("/tasks/")) {
        return new Response(JSON.stringify({ dispatch_state: "done", dispatch_report: "did it" }),
          { headers: { "content-type": "application/json" } });
      }
      throw new Error("unexpected fetch " + url);
    };
    const env = { DASHBOARD_PRODUCER_TOKEN: "feed-token",
      TASKS_BRIDGE_TOKEN: "bridge-token", TASKS_READ_TOKEN: "read-token" };
    const app = await createApp({ store, env, fetchImpl });
    const req = (path, { method = "GET", body, cookie, headers = {} } = {}) =>
      app.fetch(new Request(`http://127.0.0.1:8156${path}`, {
        method, headers: { ...(body ? { "content-type": "application/json" } : {}),
          ...(cookie ? { cookie } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined }));

    // wrong passcode refused by both local verifier and bridge
    let res = await req("/login", { method: "POST", body: { username: "oz", passcode: "wrong" } });
    expect(res.status).toBe(401);
    // existing passcode via bridge, forwarded https -> Secure cookie + og https
    res = await req("/login", { method: "POST",
      body: { username: "oz", passcode: "existing-passcode" },
      headers: { "x-forwarded-proto": "https", "x-forwarded-host": "dashboard.casuconsulto.click" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("Secure");
    const cookie = res.headers.get("set-cookie").split(";")[0];
    // bootstrap passcode also works locally
    res = await req("/login", { method: "POST", body: { username: "oz", passcode: "bootstrap-pass-1" } });
    expect(res.status).toBe(200);

    // dashboard clean of builder; builder session-gated with providers
    res = await req("/", { cookie, headers: { "x-forwarded-proto": "https", "x-forwarded-host": "dashboard.casuconsulto.click" } });
    const dash = await res.text();
    expect(dash).toContain("days sober");
    expect(dash).not.toContain("affect (shadow)");
    expect(dash).toContain("dispatch-form");
    expect(dash).not.toContain("mint token");
    expect(dash).toContain('content="https://dashboard.casuconsulto.click/og.png"');
    res = await req("/builder");
    expect(res.status).toBe(401);
    res = await req("/builder", { cookie });
    const builder = await res.text();
    expect(builder).toContain("providers");
    expect(builder).toContain("change passcode");
    expect(builder).toContain("enroll passkey");

    // public view: public-scope only, no affect/request/dispatch/private note
    res = await req("/view/oz");
    expect(res.status).toBe(200);
    const pub = await res.text();
    for (const banned of ["affect (shadow)", "secret-request-text", "dispatch-form",
      "private travel note", "friction"])
      expect(pub).not.toContain(banned);
    expect(pub).toContain("days sober");
    expect((await req("/view/demo")).status).toBe(404);
    expect((await req("/view/joe")).status).toBe(404);

    // providers api + setup refuses raw secrets
    res = await req("/api/providers", { cookie });
    const providers = (await res.json()).providers;
    expect(providers.find((p) => p.id === "dashboard-feed-authed").instance.state).toBe("ready");
    res = await req("/api/providers/dashboard-feed-authed/setup",
      { method: "POST", cookie, body: { password: "hunter2" } });
    expect(res.status).toBe(400);
    res = await req("/api/providers/dashboard-feed-authed/setup",
      { method: "POST", cookie, body: { credentialRef: { kind: "oauth", ref: "oz-oauth" } } });
    expect((await res.json()).state).toBe("needs-credentials"); // honest stub
    // restore ready state for later steps
    res = await req("/api/providers/dashboard-feed-authed/setup",
      { method: "POST", cookie, body: { credentialRef: { kind: "server-env", ref: "DASHBOARD_PRODUCER_TOKEN" } } });
    expect((await res.json()).state).toBe("ready");

    // dispatch proxy + status + audit
    res = await req("/api/dispatch", { method: "POST", cookie,
      body: { task_id: "task-a", instruction: "do the thing" } });
    expect(res.status).toBe(200);
    res = await req("/api/dispatch-status?task_id=task-a", { cookie });
    expect((await res.json()).dispatch.state).toBe("done");
    expect(instance.audit.some((a) => a.action === "dispatch.request")).toBe(true);
    expect(JSON.stringify(instance.audit)).not.toContain("do the thing");

    // change passcode sets local verifier; bridge can then be disabled
    res = await req("/api/change-passcode", { method: "POST", cookie,
      body: { passcode: "new-local-pass-1" } });
    expect(res.status).toBe(200);
    res = await req("/api/auth-bridge", { method: "POST", cookie, body: { enabled: false } });
    expect(res.status).toBe(200);
    res = await req("/login", { method: "POST", body: { username: "oz", passcode: "existing-passcode" } });
    expect(res.status).toBe(401); // bridge off, old passcode dead
    res = await req("/login", { method: "POST", body: { username: "oz", passcode: "new-local-pass-1" } });
    expect(res.status).toBe(200);
    _clearProviderCache();
  });
});

describe("store hardening", () => {
  test("atomic save + throttled backup rotation keep N", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dg-store-"));
    const path = join(dir, "store.json");
    const store = new Store({ path, backupKeep: 2, backupThrottleMs: 0 });
    await provisionInstance(store, { username: "u1", passcode: "u1-passcode-1", encrypted: false });
    for (let i = 0; i < 4; i++) {
      store.data.instances[Object.keys(store.data.instances)[0]].audit.push({ i });
      store.save();
      await Bun.sleep(2);
    }
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    expect(Object.keys(parsed.instances).length).toBe(1);
    const backups = readdirSync(join(dir, "backups")).filter((f) => f.endsWith(".bak"));
    expect(backups.length).toBeLessThanOrEqual(2);
    expect(existsSync(path + ".tmp-" + process.pid)).toBe(false);
  });
});
