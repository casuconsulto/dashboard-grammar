// static fallback: standalone render of the synthetic demo doc from
// the same renderer + data as the live demo. not deployed; committed
// so it survives the box. regenerate: bun scripts/static-fallback.js
import { execSync } from "node:child_process";
import { renderDashboard } from "../src/render.js";
import { demoDoc, demoData } from "../demo/seed.js";

export function staticFallbackHtml({ generatedAt = new Date().toISOString(), commit = "unknown" } = {}) {
  const fragment = renderDashboard(demoDoc(), demoData());
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>dashboard grammar — static fallback</title>
<style>*{box-sizing:border-box}body{margin:0;font-family:system-ui,sans-serif;line-height:1.45;background:#111;color:#f2f2f2}
main{max-width:720px;margin:0 auto;padding:16px}.banner{border:1px solid #888;border-radius:10px;padding:12px}</style>
</head><body><main>
<p class="banner">▸ static fallback — data as of ${generatedAt} · source commit ${commit} · synthetic demo data, no live service behind this page</p>
${fragment}
</main></body></html>
`;
}

if (import.meta.main) {
  let commit = "unknown";
  try { commit = execSync("git rev-parse --short HEAD").toString().trim(); } catch { /* not a checkout */ }
  const out = new URL("../static-fallback/index.html", import.meta.url).pathname;
  await Bun.write(out, staticFallbackHtml({ commit }));
  console.log(`wrote ${out} (commit ${commit})`);
}
