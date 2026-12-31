// dashboard grammar: rendered 390px audit as a test.
// headless chrome, tenant picker + demo dashboard + builder + oz
// parity dashboard + builder + unlock + public /view/oz at 390: overflow 0,
// autocomplete never off. skips (named) when no chrome binary exists;
// scripts/audit-390.js is the same audit as a cli.

import { describe, test, expect } from "bun:test";
import { findChrome, runAudit } from "../scripts/audit-390.js";

const chromeBin = findChrome();

describe("390px rendered audit", () => {
  test.skipIf(!chromeBin)("login/dash/builder overflow 0 at 390, glyph+text status", async () => {
    const result = await runAudit({ chromeBin });
    expect(result.pages.map((p) => p.name)).toEqual([
      "tenant picker (no grant)", "demo dashboard", "demo builder",
      "oz parity dashboard", "oz parity builder", "unlock",
      "public view oz",
    ]);
    for (const page of result.pages) {
      expect(page.innerWidth).toBe(390);
      expect(page.overflowX).toBe(0);
      expect(page.offenders).toEqual([]);
      expect(page.colorAlone).toEqual([]);
      expect(page.autocompleteOff).toBe(0);
      expect(page.findings).toEqual([]);
    }
    expect(result.ok).toBe(true);
  }, 60000);
});
