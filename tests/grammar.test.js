// dashboard grammar v1, slice b tests. run: bun test
import { describe, test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import {
  SHAPES, validateGrammarDoc, instantiateTemplate, exportDoc, importDoc,
  addUnit, removeUnit, reorderUnit, setBinding, setSettings,
} from "../src/grammar.js";
import { globalRegistry, mergeOverlay, renderComponent, componentDocs } from "../src/registry.js";
import { renderDashboard } from "../src/render.js";

const loadTemplate = (name) =>
  JSON.parse(readFileSync(new URL(`../templates/${name}.json`, import.meta.url), "utf8"));

const todayData = {
  "tasks:needs-you": [
    { id: "a", title: "call <script>alert(1)</script>", status: "blocked", due: "today" },
    { id: "b", title: "ship slice b", status: "doing" },
    { id: "c", title: "old thing", status: "done" },
  ],
  "counts:open": { value: 2, label: "open tasks", status: "warn" },
  "tasks:today": [{ id: "d", title: "walk", status: "todo" }],
  "series:week": [{ label: "mon", value: 3 }, { label: "tue", value: 5 }],
  "notes:digest": [{ title: "deploy finished", source: "infra", time: "09:00", status: "ok" }],
};

describe("shapes and registry", () => {
  test("primitive shapes are exactly the contract four", () => {
    expect(SHAPES).toEqual(["list-of-records", "series", "count", "record"]);
  });
  test("global registry covers every shape and documents every component", () => {
    const shapes = new Set(Object.values(globalRegistry).map((c) => c.dataShape));
    expect([...shapes].sort()).toEqual([...SHAPES].sort());
    for (const id of ["task-list", "catalog-reader", "count-card", "series-chart", "record-card", "unit-tabs", "digest-list"])
      expect(globalRegistry[id]).toBeDefined();
    for (const doc of componentDocs()) {
      expect(doc.purpose).toBeTruthy();
      expect(doc.when).toBeTruthy();
      expect(doc.how).toBeTruthy();
      expect(doc.shadow).toBeTruthy();
      expect(doc.render).toBeUndefined();
    }
  });
  test("renderComponent unknown id fails loud", () => {
    expect(() => renderComponent("nope", [])).toThrow(/unknown component "nope".*task-list/s);
  });
});

describe("validation", () => {
  test("all templates validate against the global registry", () => {
    for (const name of ["today", "projects", "minimal", "blank"])
      expect(validateGrammarDoc(loadTemplate(name), globalRegistry).name).toBe(name);
  });
  test("unknown component fails loud with the known set", () => {
    const doc = loadTemplate("minimal");
    doc.panes[0].units[0].component = "kanban-board";
    expect(() => validateGrammarDoc(doc, globalRegistry))
      .toThrow(/unknown component "kanban-board".*registered components:.*task-list/s);
  });
  test("shape mismatch, unknown setting, and wrong setting type teach", () => {
    const doc = loadTemplate("minimal");
    doc.panes[0].units[0].shape = "count";
    expect(() => validateGrammarDoc(doc, globalRegistry)).toThrow(/declares shape "count".*consumes "list-of-records"/);
    const doc2 = loadTemplate("minimal");
    doc2.panes[0].units[0].settings = { colour: "red" };
    expect(() => validateGrammarDoc(doc2, globalRegistry)).toThrow(/no setting "colour".*its settings are:/);
    const doc3 = loadTemplate("minimal");
    doc3.panes[0].units[0].settings = { limit: "ten" };
    expect(() => validateGrammarDoc(doc3, globalRegistry)).toThrow(/setting "limit" must be a number/);
  });
  test("duplicate unit ids and bad bindings fail loud", () => {
    const doc = loadTemplate("today");
    doc.panes[1].units[0].id = doc.panes[0].units[0].id;
    expect(() => validateGrammarDoc(doc, globalRegistry)).toThrow(/duplicate unit id/);
    const doc2 = loadTemplate("minimal");
    doc2.panes[0].units[0].binding = "Tasks Needs You";
    expect(() => validateGrammarDoc(doc2, globalRegistry)).toThrow(/not a valid source name/);
  });
});

describe("tenant overlay", () => {
  const overlayEntry = {
    id: "tenant:weather",
    purpose: "tenant weather line", when: "tenant wants weather",
    how: "record {summary, status}", shadow: "shadowing a global",
    dataShape: "record", settings: {},
    render: (data) => `<p>▸ ${String(data?.summary ?? "")}</p>`,
  };
  test("overlay adds components and they validate + render", () => {
    const merged = mergeOverlay(globalRegistry, { "tenant:weather": overlayEntry });
    expect(merged["tenant:weather"]).toBe(overlayEntry);
    expect(globalRegistry["tenant:weather"]).toBeUndefined();
    const doc = loadTemplate("blank");
    doc.panes[0].units.push({ id: "weather", component: "tenant:weather", binding: "weather:today" });
    expect(() => validateGrammarDoc(doc, { registry: globalRegistry, overlay: { "tenant:weather": overlayEntry } })).not.toThrow();
    const html = renderDashboard(doc, { "weather:today": { summary: "clear" } }, { "tenant:weather": overlayEntry });
    expect(html).toContain("clear");
  });
  test("overlay shadow of a global is refused", () => {
    expect(() => mergeOverlay(globalRegistry, { "task-list": overlayEntry }))
      .toThrow(/shadows the global component/);
    expect(() => renderDashboard(loadTemplate("minimal"), {}, { "task-list": overlayEntry }))
      .toThrow(/shadows the global component/);
  });
});

describe("templates, export, import", () => {
  test("template instantiation is copy-isolated", () => {
    const template = loadTemplate("today");
    const a = instantiateTemplate(template, { name: "mine", title: "mine", registry: globalRegistry });
    const b = instantiateTemplate(template);
    a.panes[0].units[0].settings.limit = 999;
    a.panes[0].label = "mutated";
    expect(template.panes[0].units[0].settings.limit).toBe(20);
    expect(b.panes[0].units[0].settings.limit).toBe(20);
    expect(b.panes[0].label).toBe("needs you");
    expect(a.name).toBe("mine");
  });
  test("export/import roundtrip preserves the doc", () => {
    const doc = instantiateTemplate(loadTemplate("projects"));
    const json = exportDoc(doc, globalRegistry);
    expect(typeof json).toBe("string");
    expect(importDoc(json, globalRegistry)).toEqual(doc);
  });
  test("import rejects unknown components and bad json, loud", () => {
    const doc = loadTemplate("minimal");
    doc.panes[0].units[0].component = "mystery";
    expect(() => importDoc(JSON.stringify(doc), globalRegistry)).toThrow(/unknown component "mystery"/);
    expect(() => importDoc("{not json", globalRegistry)).toThrow(/not valid json/);
  });
});

describe("unit operations are pure", () => {
  test("add/remove/reorder/setBinding/setSettings return new docs, input untouched", () => {
    const doc = instantiateTemplate(loadTemplate("today"));
    const snapshot = JSON.stringify(doc);

    const added = addUnit(doc, "digest", {
      id: "extra-count", component: "count-card", binding: "counts:extra", settings: { label: "extra" },
    });
    expect(added.panes[2].units.map((u) => u.id)).toEqual(["digest-list", "extra-count"]);

    const removed = removeUnit(added, "extra-count");
    expect(removed.panes[2].units.map((u) => u.id)).toEqual(["digest-list"]);

    const reordered = reorderUnit(doc, "open-count", 0);
    expect(reordered.panes[0].units.map((u) => u.id)).toEqual(["open-count", "needs-you-list"]);

    const rebound = setBinding(doc, "needs-you-list", "tasks:urgent");
    expect(rebound.panes[0].units[0].binding).toBe("tasks:urgent");

    const tuned = setSettings(doc, "needs-you-list", { limit: 5, showDone: false });
    expect(tuned.panes[0].units[0].settings).toEqual({ limit: 5, emptyText: "nothing needs you", showDone: false });
    const cleared = setSettings(tuned, "needs-you-list", { showDone: null });
    expect(cleared.panes[0].units[0].settings.showDone).toBeUndefined();

    expect(JSON.stringify(doc)).toBe(snapshot);
    for (const next of [added, removed, reordered, rebound, tuned])
      expect(() => validateGrammarDoc(next, globalRegistry)).not.toThrow();
  });
  test("operations on missing pane/unit fail loud with known ids", () => {
    const doc = loadTemplate("minimal");
    expect(() => addUnit(doc, "nope", { id: "x", component: "count-card", binding: "counts:x" }))
      .toThrow(/no pane with id "nope".*main/s);
    expect(() => removeUnit(doc, "nope")).toThrow(/no unit with id "nope".*main-list/s);
    expect(() => setBinding(doc, "main-list", "Bad Binding")).toThrow(/not a valid source name/);
  });
});

describe("rendering", () => {
  test("render escapes data html everywhere", () => {
    const html = renderDashboard(loadTemplate("today"), todayData);
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
  test("status is glyph + text, banner counts derived, search + tabs present", () => {
    const html = renderDashboard(loadTemplate("today"), todayData);
    expect(html).toContain("▲ blocked");           // glyph + text, not color alone
    expect(html).toContain("■ doing");
    expect(html).toContain("● done");
    expect(html).toContain("◆ 2 need attention");  // blocked record + warn count, derived
    expect(html).toContain("items");               // banner pill
    expect(html).toContain("data-search-input");
    expect(html).toContain("data-search-item");
    expect(html).toContain('data-pane-tab="needs-you"');
    expect(html).toContain('data-pane="digest"');
    expect(html).toContain("hidden");              // later panes in markup, hidden
  });
  test("missing binding degrades to glyph+text, wrong shape fails loud", () => {
    const html = renderDashboard(loadTemplate("minimal"), {});
    expect(html).toContain("◆ no data for binding tasks:needs-you");
    expect(() => renderDashboard(loadTemplate("minimal"), { "tasks:needs-you": 42 }))
      .toThrow(/consumes list-of-records, got number/);
  });
  test("series chart labels values in svg and caption; count and record render", () => {
    const html = renderDashboard(loadTemplate("today"), todayData);
    expect(html).toContain("<svg");
    expect(html).toContain("mon: 3, tue: 5");
    expect(html).toContain('fill="url(#dg-hatch)"');
    const projects = renderDashboard(loadTemplate("projects"), {
      "catalog:projects": [{ id: "p1", title: "casu", summary: "front gate", body: "details <b>here</b>", status: "live" }],
      "counts:projects-active": 7,
      "record:focus": { title: "dashboard grammar", status: "doing", slice: "b" },
      "tasks:projects": [],
    });
    expect(projects).toContain("● live");
    expect(projects).toContain("&lt;b&gt;here&lt;/b&gt;");
    expect(projects).toContain(">7<");
    expect(projects).toContain("■ doing");
  });
  test("blank template renders an honest empty pane; unit-tabs component renders", () => {
    expect(renderDashboard(loadTemplate("blank"), {})).toContain("▸ no units yet");
    const tabs = renderComponent("unit-tabs", [
      { id: "one", label: "one", text: "first" },
      { id: "two", label: "two", text: "second" },
    ]);
    expect(tabs).toContain('data-unit-tab="one"');
    expect(tabs).toContain('data-unit-pane="two" hidden');
  });
  test("mobile css is fluid: no fixed pixel widths on containers", () => {
    const html = renderDashboard(loadTemplate("today"), todayData);
    expect(html).toContain("max-width:100%");
    expect(html).toContain("flex-wrap:wrap");
    expect(html).not.toMatch(/\.dg\{[^}]*width:\d+px/);
  });
});
