// dashboard grammar v1, slice c: synthetic demo seed.
// javascript/bun. everything here is invented demo data, nothing personal.
//
// - demo tenant: encrypted, varied synthetic rows (tasks, projects, series,
//   counts, records) across groups/statuses/priorities.
// - oz tenant: unencrypted config on the same code path, generic
//   section-shaped structure only, no real personal data.
// passcodes below are demo-only and printed by the cli on purpose.
//
// run: bun demo/seed.js [storePath]   (default ./data/store.json)
// then: STORE_PATH=<same path> bun src/server.js

import { Store, provisionInstance } from "../src/store.js";
import { encryptContent, randomId } from "../src/crypto.js";

export const DEMO_CREDENTIALS = {
  demo: { username: "demo", passcode: "demo-passcode-1234" },
  oz: { username: "oz", passcode: "oz-demo-passcode-1234" },
};

// grammar doc shape (slice b): panes of units, unit = {id, component,
// binding: "tasks:<group>", title, settings}. component ids are the real
// registry ids; bindings resolve against the seeded task groups.
let unitSeq = 0;
function unit(component, title, binding, settings) {
  unitSeq += 1;
  const u = {
    id: "unit-" + unitSeq + "-" + title.replaceAll(" ", "-"),
    component,
    binding,
    title,
  };
  if (settings) u.settings = settings;
  return u;
}

function demoDoc() {
  return {
    version: 1,
    name: "demo",
    title: "demo dashboard",
    shell: { banner: true, search: true },
    panes: [
      {
        id: "main",
        label: "main",
        units: [
          unit("count-card", "open items", "counts:open", { label: "open items" }),
          unit("task-list", "tasks", "tasks:tasks", { limit: 20 }),
          unit("catalog-reader", "projects", "catalog:projects", { kind: "projects", limit: 50 }),
        ],
      },
      {
        id: "more",
        label: "more",
        units: [
          unit("series-chart", "series", "series:week", { showValues: true }),
          unit("digest-list", "records", "tasks:records", { limit: 20 }),
        ],
      },
    ],
  };
}

function ozDoc() {
  return {
    version: 1,
    name: "dashboard",
    title: "dashboard",
    shell: { banner: true, search: true },
    panes: [
      {
        id: "today",
        label: "today",
        units: [
          unit("count-card", "open", "counts:open", { label: "open" }),
          unit("task-list", "today", "tasks:today", { limit: 30 }),
        ],
      },
      {
        id: "projects",
        label: "projects",
        units: [
          unit("catalog-reader", "projects", "catalog:projects", { kind: "projects", limit: 50 }),
          unit("task-list", "later", "tasks:later", { limit: 20 }),
        ],
      },
      {
        id: "done",
        label: "done",
        units: [
          unit("digest-list", "done", "tasks:done", { limit: 20 }),
        ],
      },
    ],
  };
}

const DEMO_ROWS = [
  // group, status, priority, due, title, body, notes
  ["tasks", "open", "high", "2027-01-05", "water the synthetic ferns", "the demo ferns need demo water", "synthetic note: fern rota is invented"],
  ["tasks", "doing", "normal", "2027-01-06", "sort the example inbox", "triage forty imaginary messages", ""],
  ["tasks", "done", "low", "2026-12-20", "file the sample receipts", "all receipts are fictional", ""],
  ["tasks", "blocked", "high", null, "wait on the pretend vendor", "vendor is a placeholder", "blocked on nothing real"],
  ["projects", "doing", "high", "2027-02-01", "project lighthouse (demo)", "build a tiny lighthouse out of sample data", "milestone: lamp"],
  ["projects", "open", "normal", "2027-03-01", "project orchard (demo)", "plant rows of imaginary trees", ""],
  ["projects", "done", "normal", "2026-11-15", "project abacus (demo)", "counted all the demo beads", ""],
  ["series", "open", "normal", null, "series: weekly widget counts", "week 1: 12, week 2: 19, week 3: 17, week 4: 24", "synthetic series values"],
  ["series", "open", "low", null, "series: monthly gadget totals", "jan 40, feb 38, mar 52", ""],
  ["counts", "open", "normal", null, "count: open demo items", "derived from the rows around it", ""],
  ["counts", "open", "low", null, "count: finished demo items", "also derived", ""],
  ["records", "done", "normal", "2026-12-01", "record: demo inspection passed", "inspector was imaginary", "score 9/10 (invented)"],
  ["records", "done", "low", "2026-12-10", "record: sample calibration", "calibrated against a fictional ruler", ""],
  ["records", "open", "high", "2027-01-12", "record: upcoming demo review", "review the synthetic numbers", ""],
];

const OZ_ROWS = [
  ["today", "open", "normal", null, "example item for today", "generic placeholder body", ""],
  ["today", "doing", "high", null, "another example in progress", "", "placeholder note"],
  ["projects", "open", "normal", null, "example project placeholder", "section-shaped demo structure only", ""],
  ["later", "open", "low", null, "example item for later", "", ""],
  ["done", "done", "normal", null, "example finished item", "", ""],
];

export async function seedDemo(store) {
  const summary = {};

  if (!store.getByUsername(DEMO_CREDENTIALS.demo.username)) {
    const { instance, instanceKeyRaw, agentPrivateKeyJwk } = await provisionInstance(store, {
      ...DEMO_CREDENTIALS.demo,
      encrypted: true,
      publicView: false,
      generateAgentKey: true,
      grammarDoc: demoDoc(),
    });
    for (const [group, status, priority, due, title, body, notes] of DEMO_ROWS) {
      instance.tasks.push({
        id: randomId("task_"),
        status, priority, due, group,
        contentCipher: await encryptContent(instanceKeyRaw, { title, body, notes }),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
    store.save();
    summary.demo = {
      username: instance.username,
      passcode: DEMO_CREDENTIALS.demo.passcode,
      instanceId: instance.id,
      encrypted: true,
      taskCount: instance.tasks.length,
      // shown once by the cli so an agent demo can decrypt; never stored.
      agentPrivateKeyJwk,
    };
  }

  if (!store.getByUsername(DEMO_CREDENTIALS.oz.username)) {
    const { instance } = await provisionInstance(store, {
      ...DEMO_CREDENTIALS.oz,
      encrypted: false,
      publicView: false,
      grammarDoc: ozDoc(),
    });
    for (const [group, status, priority, due, title, body, notes] of OZ_ROWS) {
      instance.tasks.push({
        id: randomId("task_"),
        status, priority, due, group,
        content: { title, body, notes },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
    store.save();
    summary.oz = {
      username: instance.username,
      passcode: DEMO_CREDENTIALS.oz.passcode,
      instanceId: instance.id,
      encrypted: false,
      taskCount: instance.tasks.length,
    };
  }

  return summary;
}

if (import.meta.main) {
  const storePath = process.argv[2] || process.env.STORE_PATH || "./data/store.json";
  const store = new Store({ path: storePath });
  const summary = await seedDemo(store);
  console.log(`seeded demo store at ${storePath}`);
  console.log(JSON.stringify(summary, null, 2));
  console.log(`run: STORE_PATH=${storePath} bun src/server.js`);
}
