// dashboard mcp usability tests (specs/dashboard-mcp-usability.md).
// covers: describe + initialize mental map/versions, class filtering,
// structured teaching errors, dry-run no-apply + diff/preview, revisions +
// rollback hash equivalence + retention, theme tools + validation parity
// with the editor api, provider describe + binding errors, catalogue
// enrichment, audit discipline (every call, refusals, dry-runs, no
// content/secrets), encryption boundary, cross-tenant refusal, demo
// trial reset + token mint.

import { describe, test, expect, beforeAll } from "bun:test";
import { Store, provisionInstance, docHash } from "../src/store.js";
import { createApp } from "../src/server.js";
import { MCP_TOOLS, ERROR_CATALOG } from "../src/mcp.js";
import { encryptContent } from "../src/crypto.js";
import { resetDemoTrial, mintDemoTrialTokens } from "../src/demo-trial.js";
import { seedDemo } from "../demo/seed.js";
import { makeSyntheticIdp, loginAs, TEST_CLIENT } from "./oidc-helper.js";
const csrfByCookie = new Map();
let idp;


let store, app, demo, other, demoKeyRaw, wiring, task;

function req(path, { method = "GET", body, cookie, token } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (cookie && csrfByCookie.has(cookie)) headers["x-csrf-token"] = csrfByCookie.get(cookie);
  if (token) headers.authorization = `Bearer ${token}`;
  return app.fetch(new Request(`http://localhost${path}`, {
    method, headers, body: body !== undefined ? JSON.stringify(body) : undefined,
  }));
}
async function login(username, passcode) {
  idp.register(username, idp.memberScopes(store, username), ["member"]);
  const { cookie, csrf } = await loginAs(app, idp, username,
    { unlockSecret: passcode });
  csrfByCookie.set(cookie, csrf);
  return cookie;
}
async function mint(cookie, cls) {
  const res = await req("/api/tokens", { method: "POST", cookie, body: { class: cls, label: "test" } });
  expect(res.status).toBe(201);
  return (await res.json()).token;
}
async function rpc(token, method, params) {
  const res = await req("/mcp", { method: "POST", token, body: { jsonrpc: "2.0", id: 1, method, params } });
  return { res, body: await res.json() };
}
async function call(token, name, args = {}) {
  const { body } = await rpc(token, "tools/call", { name, arguments: args });
  return body;
}
const ok = (body) => {
  expect(body.result.isError).toBe(false);
  return body.result.structuredContent;
};
const errOf = (body) => {
  const structured = body.result?.structuredContent?.error || body.error?.data;
  expect(structured).toBeTruthy();
  expect(typeof structured.code).toBe("string");
  expect(ERROR_CATALOG[structured.code]).toBeTruthy();
  expect(typeof structured.message).toBe("string");
  expect(typeof structured.hint).toBe("string");
  expect(structured.docsRef).toContain(structured.code);
  return structured;
};

beforeAll(async () => {
  store = new Store();
  const d = await provisionInstance(store, {
    username: "demo", passcode: "demo-passcode-1234", encrypted: true,
  });
  demo = d.instance;
  demoKeyRaw = d.instanceKeyRaw;
  const o = await provisionInstance(store, {
    username: "other", passcode: "other-passcode-1234", encrypted: true,
  });
  other = o.instance;
  idp = await makeSyntheticIdp();
  app = await createApp({ store, docsPath: "/nonexistent-support.md", fetchImpl: idp.fetchImpl, oidc: { ...TEST_CLIENT } });
  const cookie = await login("demo", "demo-passcode-1234");
  wiring = await mint(cookie, "wiring");
  task = await mint(cookie, "task");
});

describe("initialize + describe", () => {
  test("initialize carries mental map, versions, token class", async () => {
    const { body } = await rpc(wiring, "initialize", {});
    const r = body.result;
    expect(r.grammarVersion).toBe(1);
    expect(r.themeVersion).toBe(1);
    expect(r.toolsetVersion).toBe(r.serverInfo.version);
    expect(r.tokenClass).toBe("wiring");
    for (const noun of ["instance", "unit", "component", "provider", "theme"]) {
      expect(r.instructions).toContain(noun);
    }
    expect(r.instructions).toContain("encryption boundary");
    expect(r.instructions).toContain("dryRun");
    expect(r.instructions).toContain("describe");
  });

  test("tool count: existing 24 stay, additions land", () => {
    expect(MCP_TOOLS.length).toBe(39);
    const names = MCP_TOOLS.map((t) => t.name);
    for (const name of ["describe", "list_audit", "describe_provider",
      "list_revisions", "rollback", "get_theme", "set_theme",
      "list_theme_tokens", "define_token_type", "set_token", "remove_token",
      "set_component_binding", "export_theme", "import_theme", "preview_theme"]) {
      expect(names).toContain(name);
    }
  });

  test("describe is class-filtered and teaches one tool", async () => {
    const taskIndex = ok(await call(task, "describe", {}));
    const taskNames = taskIndex.tools.map((t) => t.name);
    expect(taskNames).toContain("task_create");
    expect(taskNames).toContain("describe");
    expect(taskNames).toContain("list_audit");
    expect(taskNames).not.toContain("add_unit");
    expect(taskNames).not.toContain("get_theme");
    expect(taskIndex.otherClass).toContain("wiring");
    expect(taskIndex.mentalMap.encryptionBoundary).toContain("ciphertext");

    const wiringIndex = ok(await call(wiring, "describe", {}));
    expect(wiringIndex.tools.map((t) => t.name)).toContain("set_token");
    expect(wiringIndex.tools.map((t) => t.name)).not.toContain("task_create");

    const one = ok(await call(wiring, "describe", { tool: "add_unit" }));
    expect(one.purpose).toBeTruthy();
    expect(one.when).toBeTruthy();
    expect(one.exampleCall.componentId).toBeTruthy();
    expect(one.exampleResult).toBeTruthy();
    expect(one.errors.map((e) => e.code)).toContain("unknown-component");
    expect(one.dryRun).toContain("dryRun:true");

    const taskOne = ok(await call(task, "describe", { tool: "task_create" }));
    expect(taskOne.encryptionBoundary).toContain("contentCipher");
  });

  test("describe of another class's tool refuses without advertising it", async () => {
    const e = errOf(await call(task, "describe", { tool: "add_unit" }));
    expect(e.code).toBe("token-scope-refused");
    expect(JSON.stringify(e)).not.toContain("exampleCall");
    const unknown = errOf(await call(task, "describe", { tool: "nope" }));
    expect(unknown.code).toBe("unknown-tool");
  });
});

describe("structured errors", () => {
  test("unknown tool, wrong class, bad args all structured", async () => {
    expect(errOf(await call(wiring, "nope_tool", {})).code).toBe("unknown-tool");
    expect(errOf(await call(task, "add_unit", { componentId: "task-list" })).code)
      .toBe("token-scope-refused");
    expect(errOf(await call(wiring, "remove_unit", {})).code).toBe("unknown-unit");
    const badComponent = errOf(await call(wiring, "add_unit", { componentId: "nope-comp" }));
    expect(badComponent.code).toBe("unknown-component");
    expect(badComponent.message).toContain("nope-comp");
  });

  test("cross-tenant mcp call refused structured + audited", async () => {
    const before = demo.audit.length;
    const { res, body } = await rpc(wiring, "tools/call",
      { name: "diagnostics", arguments: { instanceId: other.id } });
    expect(res.status).toBe(403);
    expect(body.error.data.code).toBe("cross-tenant-refused");
    const entry = demo.audit.slice(before).find((a) => a.action === "mcp.call");
    expect(entry.detail.resultCode).toBe("cross-tenant-refused");
    expect(entry.detail.tool).toBe("diagnostics");
  });
});

describe("dry-run + revisions + rollback", () => {
  test("dry-run validates, diffs, previews, applies nothing", async () => {
    const before = ok(await call(wiring, "list_units", {}));
    const dry = ok(await call(wiring, "add_unit", {
      componentId: "task-list", id: "needs-you", binding: "tasks:needs-you",
      settings: { limit: 10 }, dryRun: true,
    }));
    expect(dry.dryRun).toBe(true);
    expect(dry.applied).toBe(false);
    expect(dry.diff.unitsAdded).toEqual(["needs-you"]);
    expect(dry.resultingRevision).toBe(before.revision + 1);
    expect(dry.currentRevision).toBe(before.revision);
    expect(dry.hash).toBeTruthy();
    expect(dry.preview.html).toContain("needs-you");
    const after = ok(await call(wiring, "list_units", {}));
    expect(after.units.length).toBe(before.units.length);
    expect(after.revision).toBe(before.revision);
    expect(after.hash).toBe(before.hash);
  });

  test("apply bumps revision; dry-run hash equals applied hash", async () => {
    const dry = ok(await call(wiring, "add_unit", {
      componentId: "task-list", id: "needs-you", binding: "tasks:needs-you", dryRun: true,
    }));
    const applied = ok(await call(wiring, "add_unit", {
      componentId: "task-list", id: "needs-you", binding: "tasks:needs-you",
    }));
    expect(applied.applied).toBe(true);
    expect(applied.revision).toBe(dry.resultingRevision);
    expect(applied.hash).toBe(dry.hash);
    expect(applied.diff.unitsAdded).toEqual(["needs-you"]);
    expect(Array.isArray(applied.warnings)).toBe(true);
  });

  test("rollback restores hash as a new revision, tasks untouched", async () => {
    const contentCipher = await encryptContent(demoKeyRaw,
      { title: "rollback-proof", body: "", notes: "" });
    const created = ok(await call(task, "task_create",
      { contentCipher, status: "open", group: "today" }));
    const revsBefore = ok(await call(wiring, "list_revisions", {}));
    const target = revsBefore.revisions[revsBefore.revisions.length - 1];
    const dry = ok(await call(wiring, "rollback", { revision: target.revision, dryRun: true }));
    expect(dry.hash).toBe(target.hash);
    expect(ok(await call(wiring, "list_units", {})).units.length).toBe(1);
    const rolled = ok(await call(wiring, "rollback", { revision: target.revision }));
    expect(rolled.rolledBackTo).toBe(target.revision);
    expect(rolled.hash).toBe(target.hash);
    expect(rolled.revision).toBe(revsBefore.currentRevision + 1);
    expect(ok(await call(wiring, "list_units", {})).units.length).toBe(0);
    // task survived rollback, still ciphertext
    const tasks = ok(await call(task, "task_list", {})).tasks;
    expect(tasks.some((t) => t.id === created.id && t.contentCipher)).toBe(true);
    const missing = errOf(await call(wiring, "rollback", { revision: 9999 }));
    expect(missing.code).toBe("revision-not-found");
  });

  test("retention keeps last 50 revisions", async () => {
    for (let i = 0; i < 55; i++) {
      ok(await call(wiring, "set_theme", { theme: i % 2 ? "default" : "hub" }));
    }
    const revs = ok(await call(wiring, "list_revisions", {}));
    expect(revs.total).toBeLessThanOrEqual(50);
    expect(revs.retention).toBe(50);
    ok(await call(wiring, "set_theme", { theme: "default" }));
  });
});

describe("catalogue enrichment + providers", () => {
  test("components/templates/units carry purpose/shape/provider state", async () => {
    const comps = ok(await call(wiring, "list_components", {}));
    const taskList = comps.components.find((c) => c.id === "task-list");
    expect(taskList.purpose).toBeTruthy();
    expect(taskList.dataShape).toBe("list-of-records");
    expect(taskList.settingsSchema.limit.type).toBe("number");
    expect(taskList.exampleBinding).toBe("tasks:needs-you");
    expect(taskList.exampleUnit.componentId).toBe("task-list");

    const templates = ok(await call(wiring, "list_templates", {}));
    const projects = templates.templates.find((t) => t.id === "projects");
    expect(projects.purpose).toBeTruthy();
    expect(projects.unitSummary.unitCount).toBeGreaterThan(0);
    expect(projects.unitSummary.components.length).toBeGreaterThan(0);

    ok(await call(wiring, "add_unit",
      { componentId: "count-card", id: "open-count", binding: "counts:open" }));
    const units = ok(await call(wiring, "list_units", {}));
    const unit = units.units.find((u) => u.id === "open-count");
    expect(unit.component).toBe("count-card");
    expect(unit.paneId).toBeTruthy();
    expect(unit.binding).toBe("counts:open");
    expect(unit.provider.id).toBe("local-tasks");
    expect(unit.provider.state).toBe("ready");
  });

  test("describe_provider + non-ready binding error names provider/state/setup", async () => {
    const described = ok(await call(wiring, "describe_provider",
      { providerId: "dashboard-feed-authed" }));
    expect(described.provider.authClass).toBe("server-env-bearer");
    expect(described.provider.instance.state).toBe("unconfigured");
    expect(described.provider.instance.credentialRefKind).toBeNull();
    expect(described.provider.setup).toContain("builder");
    expect(JSON.stringify(described)).not.toContain("credentialRef\":");
    expect(errOf(await call(wiring, "describe_provider", { providerId: "nope" })).code)
      .toBe("unknown-provider");

    const e = errOf(await call(wiring, "set_binding",
      { unitId: "open-count", binding: "groups:needs-you" }));
    expect(e.code).toBe("provider-not-ready");
    expect(e.message).toContain("dashboard-feed-authed");
    expect(e.message).toContain("unconfigured");
    expect(e.message).toContain("describe_provider");
    // failed binding changed nothing
    const units = ok(await call(wiring, "list_units", {}));
    expect(units.units.find((u) => u.id === "open-count").binding).toBe("counts:open");
  });
});

describe("theme tools", () => {
  test("custom type + token + slot binding + preview + export/import", async () => {
    const dryType = ok(await call(wiring, "define_token_type", {
      name: "demo:soft-shadow", valueType: "shadow", default: "none", dryRun: true,
    }));
    expect(dryType.diff.themeChanges.join(" ")).toContain("demo:soft-shadow");
    ok(await call(wiring, "define_token_type",
      { name: "demo:soft-shadow", valueType: "shadow", default: "none" }));
    ok(await call(wiring, "set_token",
      { name: "demo:glow", type: "demo:soft-shadow", value: "0 0 12px #00e5d0" }));
    const bound = ok(await call(wiring, "set_component_binding",
      { slot: "unit", property: "boxShadow", token: "demo:glow" }));
    expect(bound.diff.themeChanges).toContain("components.unit.boxShadow");

    const tokens = ok(await call(wiring, "list_theme_tokens", {}));
    const glow = tokens.tokens.find((t) => t.name === "demo:glow");
    expect(glow.source).toBe("custom");
    expect(glow.value).toContain("#00e5d0");
    expect(tokens.tokenTypes["demo:soft-shadow"].valueType).toBe("shadow");
    expect(tokens.componentSlots.unit.properties.boxShadow).toBe("shadow");

    const preview = ok(await call(wiring, "preview_theme", {}));
    expect(preview.css).toContain("--dg-demo-glow");
    const exported = ok(await call(wiring, "export_theme", {}));
    expect(exported.themeVersion).toBe(1);
    expect(exported.text).toContain("demo:glow");

    ok(await call(wiring, "set_theme", { theme: "default" }));
    const imported = ok(await call(wiring, "import_theme", { text: exported.text }));
    expect(imported.definition.tokens["demo:glow"]).toBeTruthy();
    const got = ok(await call(wiring, "get_theme", {}));
    expect(got.definition.name).toBe(imported.definition.name);
  });

  test("unknown loud, fallback warns, injection rejected, namespace enforced", async () => {
    const unknownToken = errOf(await call(wiring, "set_component_binding",
      { slot: "unit", property: "boxShadow", token: "demo:missing" }));
    expect(unknownToken.code).toBe("unknown-token");
    const withFallback = ok(await call(wiring, "set_component_binding",
      { slot: "unit", property: "boxShadow", token: "demo:missing", fallback: "none" }));
    expect(withFallback.warnings.join(" ")).toContain("demo:missing");

    const injection = errOf(await call(wiring, "set_token",
      { name: "paper", value: "red; } body{display:none}" }));
    expect(injection.code).toBe("theme-value-invalid");
    expect(injection.path).toBe("theme.tokens.paper.value");
    const urlInjection = errOf(await call(wiring, "set_token",
      { name: "demo:glow", type: "shadow", value: "url(javascript:alert(1))" }));
    expect(["theme-value-invalid", "theme-validation-failed"]).toContain(urlInjection.code);

    const foreign = errOf(await call(wiring, "set_token",
      { name: "joe:glow", type: "color", value: "#00e5d0" }));
    expect(foreign.message).toContain("demo:");
    const bare = errOf(await call(wiring, "set_token",
      { name: "glow", type: "color", value: "#00e5d0" }));
    expect(bare.code).toBe("unknown-token");
    expect(errOf(await call(wiring, "remove_token", { name: "demo:nope" })).code)
      .toBe("unknown-token");
    expect(errOf(await call(wiring, "set_component_binding",
      { slot: "nope", property: "color", token: "ink" })).code)
      .toBe("unknown-component-slot");
  });

  test("validation parity with editor api: same definition, same refusal", async () => {
    const cookie = await login("demo", "demo-passcode-1234");
    const bad = {
      version: 1, name: "bad-look", structure: "default",
      tokens: { paper: { type: "color", value: "red; } body{display:none}" } },
      tokenTypes: {}, typography: {}, components: {}, layout: {}, chrome: {},
    };
    const rest = await req("/api/theme", { method: "PUT", cookie, body: { definition: bad } });
    expect(rest.status).toBe(400);
    const restBody = await rest.json();
    expect(restBody.errorDetail.code).toBe("theme-value-invalid");
    const mcpErr = errOf(await call(wiring, "set_theme", { theme: bad }));
    expect(mcpErr.code).toBe(restBody.errorDetail.code);
    expect(mcpErr.message).toBe(restBody.error);
  });

  test("remove_token + theme dry-run apply nothing", async () => {
    const before = ok(await call(wiring, "get_theme", {}));
    const dry = ok(await call(wiring, "remove_token", { name: "demo:glow", dryRun: true }));
    expect(dry.applied).toBe(false);
    const after = ok(await call(wiring, "get_theme", {}));
    expect(after.hash).toBe(before.hash);
    expect(after.definition.tokens["demo:glow"]).toBeTruthy();
  });
});

describe("audit discipline + encryption boundary", () => {
  test("every call audited incl refusals/dry-runs; no content or secrets", async () => {
    const secretTitle = "audit-secret-title-zz9";
    const contentCipher = await encryptContent(demoKeyRaw,
      { title: secretTitle, body: "audit-secret-body", notes: "" });
    ok(await call(task, "task_create", { contentCipher, status: "open" }));
    errOf(await call(task, "task_create", { title: secretTitle, status: "open" }));
    ok(await call(wiring, "add_unit",
      { componentId: "task-list", id: "audit-dry", dryRun: true }));
    const auditPage = ok(await call(task, "list_audit", { limit: 200 }));
    const mcpCalls = auditPage.audit.filter((a) => a.action === "mcp.call");
    expect(mcpCalls.length).toBeGreaterThan(10);
    const dryEntry = mcpCalls.find((a) => a.detail.tool === "add_unit" && a.detail.dryRun);
    expect(dryEntry).toBeTruthy();
    expect(dryEntry.detail.resultCode).toBe("ok");
    expect(dryEntry.detail.revisionAfter).toBe(dryEntry.detail.revisionBefore);
    expect(dryEntry.detail.resultingHash).toBeTruthy();
    const refusal = mcpCalls.find((a) => a.detail.resultCode === "key-required");
    expect(refusal).toBeTruthy();
    for (const entry of mcpCalls) {
      expect(entry.detail.tokenClass).toBeTruthy();
      expect(entry.detail.argsSummary.keys).toBeTruthy();
    }
    const serialized = JSON.stringify(auditPage.audit);
    expect(serialized).not.toContain(secretTitle);
    expect(serialized).not.toContain("audit-secret-body");
    expect(serialized).not.toContain(wiring);
    expect(serialized).not.toContain(task);
    // paging
    const page1 = ok(await call(wiring, "list_audit", { limit: 5, offset: 0 }));
    expect(page1.audit.length).toBe(5);
    expect(page1.nextOffset).toBe(5);
    expect(page1.total).toBeGreaterThan(5);
  });

  test("wiring token reads no task content; task token gets ciphertext", async () => {
    expect(errOf(await call(wiring, "task_list", {})).code).toBe("token-scope-refused");
    const tasks = ok(await call(task, "task_list", {})).tasks;
    expect(tasks.length).toBeGreaterThan(0);
    expect(JSON.stringify(tasks)).not.toContain("audit-secret-title-zz9");
    expect(tasks[0].contentCipher).toBeTruthy();
    expect(tasks[0].content).toBeUndefined();
    const diag = ok(await call(task, "diagnostics", {}));
    expect(diag.revision).toBeGreaterThan(0);
    expect(diag.tokenScopes.wiring).toBeGreaterThan(0);
    expect(JSON.stringify(diag)).not.toContain("audit-secret");
  });

  test("export/import equivalence by hash; unknown component fails loud", async () => {
    const exported = ok(await call(wiring, "export_dashboard", {}));
    expect(exported.grammarVersion).toBe(1);
    const badDoc = JSON.parse(exported.export);
    badDoc.panes[0].units.push({
      id: "bogus", component: "nope-comp", binding: "tasks:all", title: "bogus",
    });
    const e = errOf(await call(wiring, "import_dashboard", { doc: badDoc, dryRun: true }));
    expect(e.code).toBe("unknown-component");
    const before = ok(await call(wiring, "list_units", {}));
    const reimported = ok(await call(wiring, "import_dashboard",
      { text: exported.export, overlay: exported.overlay }));
    expect(reimported.hash).toBe(exported.hash);
    expect(reimported.revision).toBe(before.revision); // identical doc: no bump
    expect(docHash(demo.grammarDoc, demo.overlay)).toBe(exported.hash);
  });
});

describe("remaining mutating tools dry-run", () => {
  test("apply_template/reorder/settings/overlay/import dry-runs apply nothing", async () => {
    const before = ok(await call(wiring, "list_units", {}));
    const dryTemplate = ok(await call(wiring, "apply_template",
      { templateId: "projects", dryRun: true }));
    expect(dryTemplate.applied).toBe(false);
    expect(dryTemplate.diff.unitsAdded.length).toBeGreaterThan(0);
    expect(ok(await call(wiring, "list_units", {})).hash).toBe(before.hash);

    const applied = ok(await call(wiring, "apply_template", { templateId: "projects" }));
    expect(applied.units.length).toBeGreaterThan(0);
    const units = ok(await call(wiring, "list_units", {})).units;
    const first = units[0];
    const drySettings = ok(await call(wiring, "set_settings",
      { unitId: first.id, settings: { limit: 3 }, dryRun: true }));
    expect(drySettings.diff.settingsChanges[0].unitId).toBe(first.id);
    const dryReorder = ok(await call(wiring, "reorder_unit",
      { order: [...units.map((u) => u.id)].reverse(), dryRun: true }));
    expect(dryReorder.applied).toBe(false);
    const dryRemove = ok(await call(wiring, "remove_unit",
      { unitId: first.id, dryRun: true }));
    expect(dryRemove.diff.unitsRemoved).toEqual([first.id]);
    expect(ok(await call(wiring, "list_units", {})).units.length).toBe(units.length);

    const overlayEntry = {
      id: "demo:dry-counter", purpose: "dry counter", when: "testing",
      how: "record {value}", shadow: "code", dataShape: "record",
      delegate: "counter-hero",
    };
    const dryOverlay = ok(await call(wiring, "add_overlay_component",
      { component: overlayEntry, dryRun: true }));
    expect(dryOverlay.diff.overlayAdded).toEqual(["demo:dry-counter"]);
    expect(ok(await call(wiring, "list_overlay", {})).overlay
      .some((o) => o.id === "demo:dry-counter")).toBe(false);
    ok(await call(wiring, "add_overlay_component", { component: overlayEntry }));
    const dryOverlayRemove = ok(await call(wiring, "remove_overlay_component",
      { componentId: "demo:dry-counter", dryRun: true }));
    expect(dryOverlayRemove.diff.overlayRemoved).toEqual(["demo:dry-counter"]);
    ok(await call(wiring, "remove_overlay_component", { componentId: "demo:dry-counter" }));
  });
});

describe("demo trial readiness", () => {
  test("reset blanks demo, public off, trial tokens mint + expire + revoke on reset", async () => {
    const trialStore = new Store();
    await seedDemo(trialStore, { includeOz: false });
    const demoInst = trialStore.getByUsername("demo");
    demoInst.publicView = true;
    const reset = resetDemoTrial(trialStore);
    expect(reset.publicView).toBe(false);
    expect(demoInst.grammarDoc.panes[0].units.length).toBe(0);
    expect(demoInst.tasks.length).toBe(0);
    expect(demoInst.encrypted).toBe(true);
    const minted = await mintDemoTrialTokens(trialStore, { ttlDays: 3 });
    expect(minted.wiring.token).toBeTruthy();
    expect(minted.task.token).toBeTruthy();
    expect(trialStore.serialize()).not.toContain(minted.wiring.token);
    expect(Date.parse(minted.wiring.expiresAt)).toBeGreaterThan(Date.now());
    // tokens work over mcp on the trial app
    const trialApp = await createApp({ store: trialStore, docsPath: "/nonexistent.md" });
    const res = await trialApp.fetch(new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${minted.wiring.token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call",
        params: { name: "describe", arguments: {} } }),
    }));
    expect((await res.json()).result.isError).toBe(false);
    // second reset revokes prior trial tokens
    const reset2 = resetDemoTrial(trialStore);
    expect(reset2.revokedTrialTokens).toBe(2);
    expect(() => resetDemoTrial(trialStore, { username: "joe" })).toThrow("demo-tenant only");
  });
});
