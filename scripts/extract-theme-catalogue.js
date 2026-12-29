// dashboard grammar: extract the casu theme catalogue css.
// javascript/bun only.
//
// the catalogue (24 themes + palettes, structure tokens, font faces
// and stacks, material layer) is generated in ozmos343/themes and
// vendored into the original dashboard page; this script lifts those
// generated blocks verbatim into src/theme-catalogue.css, which the
// grammar server serves at /theme-catalogue.css on hub-structure
// pages only. regenerate, don't hand-edit the output:
//
//   bun scripts/extract-theme-catalogue.js [path-to-original-index.html]
//
// default source: ~/workspace/ts-spaces/your-muse-dash/index.html
// (the pre-grammar canonical dashboard, which carries the vendored
// catalogue). the selector component itself stays hosted at
// themes.casuconsulto.click; only the per-project vendored css the
// contract requires for first paint is extracted here.

import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const source = process.argv[2] ||
  join(homedir(), "workspace/ts-spaces/your-muse-dash/index.html");
const html = readFileSync(source, "utf8");

function sliceBetween(startMarker, endMarker, label) {
  const start = html.indexOf(startMarker);
  if (start === -1) throw new Error(`extract: start marker not found for ${label}: ${startMarker}`);
  const end = html.indexOf(endMarker, start);
  if (end === -1) throw new Error(`extract: end marker not found for ${label}: ${endMarker}`);
  return html.slice(start, end).trimEnd();
}

const fonts = sliceBetween(
  "/* ---- self-hosted fonts",
  "/* ============================================================\n   DASHBOARD THEMES",
  "font faces");
const fontStacks = sliceBetween(
  "/* ---- font stacks",
  "/* ---- shared themed behaviour",
  "font stacks");
const catalogue = sliceBetween(
  "/* dashboard themes — vendored from ozmos343/themes",
  "/* ==== material layer",
  "theme catalogue");
const material = sliceBetween(
  "/* ==== material layer",
  "/* ---- token-driven language layer",
  "material layer");

const header = `/* dashboard grammar theme catalogue — GENERATED, do not hand-edit.
   extracted verbatim from the pre-grammar canonical dashboard
   (ts-spaces/your-muse-dash/index.html), whose blocks are generated
   from ozmos343/themes definitions. regenerate with:
     bun scripts/extract-theme-catalogue.js
   served by the grammar server at /theme-catalogue.css on
   hub-structure pages only; default-structure tenants never load
   it. contents: self-hosted @font-face set, font stacks keyed by
   html[data-font], all catalogue theme/palette token blocks keyed
   by html[data-theme], and the shared material layer. */`;

const out = [header, fonts, fontStacks, catalogue, material].join("\n\n") + "\n";
const dest = new URL("../src/theme-catalogue.css", import.meta.url).pathname;
writeFileSync(dest, out);
console.log(`wrote ${dest} (${out.length} bytes) from ${source}`);
for (const needle of ['data-theme="hub"', "--paper: #050505", "GohuFont", 'data-font="gohu"']) {
  if (!out.includes(needle)) throw new Error(`extract: output missing ${needle}`);
}
console.log("checks: hub tokens, gohu font face + stack present");

// the pre-paint boot snippet (reads the casu-theme cookie, sets
// data-theme/data-palette/data-font on <html> before first paint).
// pasted inline in <head> on selector pages, per the contract.
const bootStart = html.indexOf('<script data-host="dashboard"');
if (bootStart === -1) throw new Error("extract: boot snippet script tag not found");
const bootEnd = html.indexOf("</script>", bootStart);
if (bootEnd === -1) throw new Error("extract: boot snippet end not found");
const boot = html.slice(bootStart, bootEnd + "</script>".length);
if (!boot.includes("casu-theme")) throw new Error("extract: boot snippet missing casu-theme cookie read");
const bootDest = new URL("../src/theme-boot.html", import.meta.url).pathname;
writeFileSync(bootDest,
  "<!-- dashboard grammar theme boot snippet — GENERATED, do not hand-edit.\n" +
  "     extracted verbatim from the pre-grammar canonical dashboard;\n" +
  "     regenerate with: bun scripts/extract-theme-catalogue.js -->\n" + boot + "\n");
console.log(`wrote ${bootDest} (${boot.length} bytes)`);
