#!/usr/bin/env node
// Deterministic zero-dependency bundler that stitches `src/*.js` into a single,
// readable ES module `plugin.js` with zero runtime imports, ready for Buzz
// Desktop's blob-URL loader and `block/buzz-plugins` static audits.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const order = [
  "src/config.js",
  "src/attachments.js",
  "src/acp.js",
  "src/activity.js",
  "src/runtime.js",
  "src/ui.js",
  "src/index.js",
];

function stripImportsAndInternalExports(source, file) {
  const isEntry = file === "src/index.js";
  // Remove local relative `import ... from "./...";` statements (single or multi-line).
  let out = source.replace(/^import\s+[\s\S]*?\s+from\s+["']\.\/[^"']+["'];\s*\n?/gm, "");
  if (!isEntry) {
    // Turn top-level `export ` declarations in internal modules into module-local bindings.
    out = out.replace(/^export\s+(?=(?:const|let|var|function|async\s+function|class)\b)/gm, "");
  }
  return out.trim();
}

const chunks = [
  "// Built from src/*.js by `npm run build` — do not edit by hand.",
  "// Self-contained Buzz Desktop Plugin API v1 module (zero runtime imports).",
];

for (const rel of order) {
  const full = path.join(root, rel);
  const raw = fs.readFileSync(full, "utf8");
  chunks.push(`\n// === ${rel} ===\n` + stripImportsAndInternalExports(raw, rel));
}

const output = chunks.join("\n") + "\n";
const dest = path.join(root, "plugin.js");
fs.writeFileSync(dest, output, "utf8");
console.log(`Built plugin.js (${Buffer.byteLength(output, "utf8")} bytes)`);
