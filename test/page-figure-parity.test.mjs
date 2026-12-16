// The figure renderer in page.html is an inline copy of figure.mjs (without `export`).
// This test checks the copy is verbatim and renders the fixtures identically.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { renderFigure, validateFigure, LIGHT_PALETTE } from "../figure.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const pageHtml = fs.readFileSync(path.join(here, "..", "page.html"), "utf8");
const lib = fs.readFileSync(path.join(here, "..", "figure.mjs"), "utf8");
const begin = pageHtml.indexOf("// ---- figure BEGIN ----\n"), end = pageHtml.indexOf("// ---- figure END ----");
const snippet = pageHtml.slice(begin + "// ---- figure BEGIN ----\n".length, end);

test("page.html carries figure.mjs verbatim between the figure markers (export keywords dropped)", () => {
  assert.ok(begin !== -1 && end > begin, "figure markers missing in page.html");
  assert.equal(snippet.trimEnd(), lib.replace(/^export /gm, "").trimEnd());
});

test("page.html's inline figure renderer matches figure.mjs on the fixtures", () => {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(`${snippet}; globalThis.__f = { renderFigure, validateFigure, LIGHT_PALETTE };`, sandbox);
  const dir = path.join(here, "fixtures", "figures");
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const spec = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
    assert.equal(sandbox.__f.renderFigure(spec), renderFigure(spec), name);
    assert.equal(sandbox.__f.renderFigure(spec, { palette: LIGHT_PALETTE }), renderFigure(spec, { palette: LIGHT_PALETTE }), name);
  }
  assert.equal(sandbox.__f.validateFigure({ kind: "pie" }), validateFigure({ kind: "pie" }));
});
