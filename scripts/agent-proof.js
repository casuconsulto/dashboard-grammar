// agent-maintains-demo proof: against a deployed (or local) instance,
// log in as the demo tenant, mint a wiring token, and over mcp:
// list components, add a unit, reorder it, remove it, export/import
// roundtrip, diagnostics. the original doc is restored and verified.
// token value is never printed; TOKEN_OUT=<path> saves it mode 600.
//
// env: BASE (default http://127.0.0.1:8787), USERNAME (demo),
//      PASSCODE or PASSCODE_FILE, TOKEN_OUT optional.

import { chmodSync } from "node:fs";

const base = (process.env.BASE || "http://127.0.0.1:8787").replace(/\/$/, "");
const username = process.env.USERNAME || "demo";
const passcode = process.env.PASSCODE ||
  (process.env.PASSCODE_FILE ? (await Bun.file(process.env.PASSCODE_FILE).text()).trim() : null);
if (!passcode) { console.error("PASSCODE or PASSCODE_FILE required"); process.exit(2); }

const log = (step, detail) => console.log(`● ${step}${detail ? " — " + detail : ""}`);
const fail = (step, detail) => { console.error(`▲ ${step} — ${detail}`); process.exit(1); };

const login = await fetch(`${base}/login`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ username, passcode }),
});
if (!login.ok) fail("login", `status ${login.status}`);
const cookie = (login.headers.get("set-cookie") || "").split(";")[0];
log("login", `${username} session established`);

const mint = await fetch(`${base}/api/tokens`, {
  method: "POST", headers: { "content-type": "application/json", cookie },
  body: JSON.stringify({ class: "wiring", label: "tacitus-support", ttlDays: 90 }),
});
if (!mint.ok) fail("mint wiring token", `status ${mint.status}`);
const minted = await mint.json();
log("mint wiring token", `id ${minted.id}, expires ${minted.expiresAt.slice(0, 10)}, value withheld`);
if (process.env.TOKEN_OUT) {
  await Bun.write(process.env.TOKEN_OUT, minted.token + "\n");
  chmodSync(process.env.TOKEN_OUT, 0o600);
  log("token saved", process.env.TOKEN_OUT + " (mode 600)");
}

let rpcId = 0;
async function mcp(name, args = {}) {
  const res = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${minted.token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call",
      params: { name, arguments: args } }),
  });
  const body = await res.json();
  if (body.error) fail(`mcp ${name}`, body.error.message);
  if (body.result?.isError) fail(`mcp ${name}`, body.result.content?.[0]?.text);
  return body.result.structuredContent;
}

const components = await mcp("list_components");
log("mcp list_components", `${components.components.length} components, overlay ${(components.overlay || []).length}`);

const before = await mcp("export_dashboard");
const beforeUnits = await mcp("list_units");
log("mcp export_dashboard", `${beforeUnits.units.length} units before`);

const added = await mcp("add_unit", {
  componentId: "count-card", title: "proof counter", binding: "counts:open",
  settings: { label: "proof counter" },
});
const proofUnitId = added.unit.id;
log("mcp add_unit", `added ${proofUnitId} (count-card)`);

const reordered = await mcp("reorder_unit", { unitId: proofUnitId, toIndex: 0 });
if (reordered.units[0]?.id !== proofUnitId) fail("mcp reorder_unit", "proof unit not first");
log("mcp reorder_unit", "proof unit moved to front");

const removed = await mcp("remove_unit", { unitId: proofUnitId });
if (removed.units.some((u) => u.id === proofUnitId)) fail("mcp remove_unit", "proof unit still present");
log("mcp remove_unit", "proof unit removed");

const exported = await mcp("export_dashboard");
const imported = await mcp("import_dashboard", {
  doc: JSON.parse(exported.export), overlay: exported.overlay,
});
log("mcp export/import roundtrip", `${imported.units.length} units after import`);

// restore the exact original doc + overlay and verify
await mcp("import_dashboard", { doc: JSON.parse(before.export), overlay: before.overlay });
const afterUnits = await mcp("list_units");
const same = JSON.stringify(afterUnits.units.map((u) => u.id)) ===
  JSON.stringify(beforeUnits.units.map((u) => u.id));
if (!same) fail("restore", "unit order differs from original");
log("restore", "demo doc restored to original unit order");

const diagnostics = await mcp("diagnostics");
log("mcp diagnostics", `own instance ${diagnostics.username}, units ${diagnostics.unitCount}, ` +
  `tasks ${diagnostics.taskCount}, actor ${diagnostics.actor}`);
console.log("● agent proof complete");
