// Renders the sample specs in test/fixtures/figures to /tmp/grill-figures/*.svg
// with the fixed light palette, for visual review.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderFigure, LIGHT_PALETTE } from "../figure.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, "fixtures", "figures");
const out = process.argv[2] || "/tmp/grill-figures";
fs.mkdirSync(out, { recursive: true });
for (const name of fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
  const spec = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
  const file = path.join(out, name.replace(/\.json$/, ".svg"));
  fs.writeFileSync(file, renderFigure(spec, { palette: LIGHT_PALETTE }));
  console.log(file);
}
